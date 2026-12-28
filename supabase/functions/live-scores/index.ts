// Copies ESPN's box scores for games being played into the database. The database decides which games and calls this on a timer.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const BOX = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event=";

const whole = (s?: string) => Number.parseInt(s ?? "", 10) || 0;
const shots = (s?: string) => (s ?? "").split("-").map(whole);

// ESPN lists each stat's name once, then a plain list of values per player.
// deno-lint-ignore no-explicit-any
export function lines(summary: any) {
  // deno-lint-ignore no-explicit-any
  return (summary.boxscore?.players ?? []).flatMap((team: any) => (team.statistics ?? []).flatMap((s: any) => (s.athletes ?? []).map((a: any) => {
    const stat = (name: string) => a.stats?.[s.names.indexOf(name)];
    const [fgm, fga = 0] = shots(stat("FG")), [tpm, tpa = 0] = shots(stat("3PT")), [ftm, fta = 0] = shots(stat("FT"));
    return { id: Number(a.athlete.id), minutes: whole(stat("MIN")), pts: whole(stat("PTS")), reb: whole(stat("REB")), ast: whole(stat("AST")),
      stl: whole(stat("STL")), blk: whole(stat("BLK")), tov: whole(stat("TO")), fgm, fga, tpm, tpa, ftm, fta };
    // The first minute can have points before it has minutes.
  }))).filter((p: { id: number; minutes: number; pts: number; reb: number; ast: number }) => p.id && (p.minutes || p.pts || p.reb || p.ast));
}

async function update(game: { game_id: number; espn_id: number }) {
  const res = await fetch(BOX + game.espn_id, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`game ${game.espn_id}: ${res.status}`);
  const summary = await res.json(), type = summary.header.competitions[0].status.type;
  const { data, error } = await db.rpc("save_live", { p_game: game.game_id, p_state: type.state, p_detail: type.shortDetail, p_lines: lines(summary) });
  if (error) throw error;
  return data as number;
}

if (import.meta.main) Deno.serve(async (req) => {
  const { data: games, error } = await db.rpc("claim_live", { p_key: req.headers.get("x-live-key") ?? "" });
  if (error) return new Response("Not allowed", { status: 403 });
  let saved = 0;
  const failed: string[] = [], queue = [...games];
  // Six at a time is quick enough for a full Saturday and easy on ESPN.
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let game; (game = queue.shift()); ) {
      try { saved += await update(game); } catch (err) { failed.push(String((err as Error)?.message ?? err)); }
    }
  }));
  if (failed.length) console.error(failed.join("; "));
  return Response.json({ games: games.length, saved, failed: failed.length });
});
