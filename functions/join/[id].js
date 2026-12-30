// heavehoops.app/join/<league id>: the address people share. Texts and social apps read the title and picture here, then people go to the league.
// Cloudflare runs this by itself, because it's in the functions folder. The key is the site's public one, the same as in docs/config.js.
const API = "https://xqgdfaobgkbdhpdrboia.supabase.co/rest/v1", KEY = "sb_publishable_sF6HFVH_5HpD9Oyxb1L8zw_2_XHFmTe";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function find(id, api) {
  try {
    const r = await fetch(`${api}/leagues?id=eq.${id}&select=name,mode,status,max_teams,teams(id)`, { headers: { apikey: KEY }, signal: AbortSignal.timeout(2500) });
    return r.ok ? (await r.json())[0] : null;
  } catch { return null; } // the link still works, with a plain title
}

export function words(l) {
  if (!l) return ["Join my league on Heave", "College basketball fantasy with your friends. Free to play."];
  const left = l.max_teams - l.teams.length, march = l.mode === "takeover";
  if (l.status !== "open") return [`${l.name} on Heave`, "See the matchups, the standings and every team."];
  return [`Join ${l.name} on Heave`, `${left > 1 ? `${left} spots left. ` : left === 1 ? "1 spot left. " : ""}${march ? "Draft tournament players and take over your friends' teams in March." : "Draft real college players and beat your friends every week."} Free to play.`];
}

export async function onRequestGet({ params, request, env }) {
  const id = String(params.id).toLowerCase(), { origin } = new URL(request.url);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return Response.redirect(origin + "/", 302);
  const league = await find(id, env?.API || API), [title, about] = words(league).map(esc), to = `/#league-${id}`;
  const picture = `${origin}/${league?.mode === "takeover" ? "invite-march" : "invite"}.jpg`;
  return new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<meta name="description" content="${about}"><meta name="robots" content="noindex">
<meta property="og:type" content="website"><meta property="og:site_name" content="Heave"><meta property="og:url" content="${origin}/join/${id}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${about}">
<meta property="og:image" content="${picture}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Heave, college basketball fantasy">
<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#08090e">
<script>location.replace(${JSON.stringify(to)})</script>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;background:#08090e;color:#fff;font:18px/1.5 Arial,sans-serif}a{color:#fff}</style></head>
<body><p><a href="${to}">Open the league</a></p></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}
