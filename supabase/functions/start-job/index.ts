// Starts one of our GitHub jobs on time. Only the database can call this, with its own password. See job-timer.sql.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SITE = "ehubbard0/hoops-draft", BACKUPS = "ehubbard0/heave-backups";
// The only things this can start.
const JOBS: Record<string, { repo: string; file: string; inputs?: Record<string, string> }> = {
  finals: { repo: SITE, file: "sync.yml", inputs: { job: "finals" } },
  morning: { repo: SITE, file: "sync.yml", inputs: { job: "games", days: "3" } },
  backup: { repo: BACKUPS, file: "backup.yml" },
};
const github = (path: string, body?: unknown) => fetch(`https://api.github.com/repos/${path}`, {
  method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(15000),
  headers: { "Authorization": `Bearer ${(Deno.env.get("GITHUB_KEY") ?? "").trim()}`, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "heave-timer" },
});

Deno.serve(async (req) => {
  try {
    const { data: ok, error } = await sb.rpc("timer_key_ok", { p_key: req.headers.get("x-timer-key") ?? "" });
    if (error) throw new Error(error.message);
    if (!ok) return new Response("Not allowed", { status: 403 });
    if (!Deno.env.get("GITHUB_KEY")?.trim()) return Response.json({ error: "GITHUB_KEY isn't set" }, { status: 503 });
    const name = (await req.json().catch(() => ({}))).job;
    // Looks at both repositories without starting anything.
    if (name === "check") {
      const seen = await Promise.all([JOBS.finals, JOBS.backup].map(async (j) => { const r = await github(`${j.repo}/actions/workflows/${j.file}`); await r.body?.cancel(); return [j.repo, r.status]; }));
      return Response.json(Object.fromEntries(seen));
    }
    const job = Object.hasOwn(JOBS, String(name)) ? JOBS[name] : null;
    if (!job) return Response.json({ error: "Unknown job" }, { status: 400 });
    const res = await github(`${job.repo}/actions/workflows/${job.file}/dispatches`, { ref: "main", ...(job.inputs ? { inputs: job.inputs } : {}) });
    await res.body?.cancel();
    if (!res.ok) console.error(`${name}: GitHub said ${res.status}`);
    return Response.json({ job: name, github: res.status }, { status: res.ok ? 200 : 502 });
  } catch (e) {
    console.error(e);
    return new Response("Something went wrong", { status: 500 });
  }
});
