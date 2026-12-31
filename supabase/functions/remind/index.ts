// Sends reminders that are due. Only the database can call this, with its own password. See reminders.sql.
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeKeys, seal, signature } from "./push.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const LASTS: Record<string, number> = { draft: 1200, lineup: 5400, trades: 86400, big: 3600, morning: 14400, hello: 300 }; // seconds a phone that's off can still get it

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

Deno.serve(async (req) => {
  try {
    const key = req.headers.get("x-remind-key") ?? "";
    const due = await rpc("reminders_claim", { p_key: key });
    if (!due) return new Response("Not allowed", { status: 403 });
    if (!due.keys.public) {
      const made = await makeKeys();
      await rpc("push_save_keys", { p_key: key, p_public: made.public, p_private: made.private });
      return Response.json({ ready: true });
    }
    const gone: string[] = [], failed: string[] = [];
    let sent = 0;
    const send = async (x: { endpoint: string; p256dh: string; auth: string; kind: string; message: unknown }) => {
      const host = new URL(x.endpoint).host;
      try {
        const res = await fetch(x.endpoint, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
          headers: { "Authorization": await signature(x.endpoint, due.keys, "https://heavehoops.app"), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": String(LASTS[x.kind] ?? 3600), "Urgency": "high" },
          body: await seal(JSON.stringify(x.message), x.p256dh, x.auth),
        });
        await res.body?.cancel();
        if (res.ok) sent++;
        else if (res.status === 404 || res.status === 410) gone.push(x.endpoint);
        else failed.push(`${host} ${res.status}`);
      } catch (e) { failed.push(`${host} ${(e as Error).name}`); }
    };
    for (let i = 0; i < due.send.length; i += 20) await Promise.all(due.send.slice(i, i + 20).map(send));
    if (gone.length) await rpc("push_gone", { p_key: key, p_endpoints: gone });
    if (failed.length) console.error(failed.join("; "));
    return Response.json({ sent, gone: gone.length, failed });
  } catch (e) {
    console.error(e);
    return new Response("Something went wrong", { status: 500 });
  }
});
