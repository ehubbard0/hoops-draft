// Loads live player stats from Highlightly. Only the database's timer can call this, with its own password.
// Needs the HIGHLIGHTLY_KEY secret. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are built in.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
let left: number | null = null;

async function rpc(name: string, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

async function feed(path: string) {
  const res = await fetch("https://nba.highlightly.net" + path, {
    headers: { "x-rapidapi-key": Deno.env.get("HIGHLIGHTLY_KEY")!.trim() },
    signal: AbortSignal.timeout(20000),
  });
  const header = res.headers.get("x-ratelimit-requests-remaining");
  if (header !== null) left = left === null ? Number(header) : Math.min(left, Number(header));
  if (!res.ok) throw new Error(`Highlightly ${res.status} for ${path.split("?")[0]}`);
  return await res.json();
}

Deno.serve(async (req) => {
  try {
    if ((await rpc("live_key_ok", { p_key: req.headers.get("x-live-key") ?? "" })) !== true) return new Response("Not allowed", { status: 403 });
    left = null;
    const body = await req.json().catch(() => ({}));
    if (body.teams) return Response.json({ teams: await rpc("live_load_teams", { p_teams: await feed("/teams?league=NCAA") }) });
    if (!(await rpc("live_due")).length) return Response.json({ games: 0 });

    const errors: string[] = [], saved: Record<string, number> = {};
    try {
      // Late games run past midnight, so the day changes at 5am Eastern.
      const date = new Date(Date.now() - 5 * 36e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const matches = [];
      for (let offset = 0, total = 1; offset < total; offset += 100) {
        const page = await feed(`/matches?league=NCAA&date=${date}&timezone=America%2FNew_York&limit=100&offset=${offset}`);
        matches.push(...page.data);
        total = page.pagination.totalCount;
      }
      const wanted: number[] = await rpc("live_matches", { p_matches: matches });
      for (let i = 0; i < wanted.length; i += 8) {
        // The feed allows 12 calls a second.
        const second = new Promise((r) => setTimeout(r, i + 8 < wanted.length ? 1000 : 0));
        await Promise.all(wanted.slice(i, i + 8).map(async (id) => {
          try { saved[id] = await rpc("live_box", { p_feed: id, p_box: await feed(`/box-score/${id}`) }); }
          catch (e) { errors.push(String(e)); } // one bad game shouldn't stop the rest
        }));
        await second;
      }
    } catch (e) { errors.push(String(e)); }
    if (errors.length) console.error(errors.join("; "));
    return Response.json({ saved, errors, left, next: await rpc("live_done", { p_left: left }) });
  } catch (e) {
    console.error(e);
    return new Response("Something went wrong", { status: 500 });
  }
});
