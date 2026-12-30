// Visit totals, and the owner page that shows them. Uses the helpers in app.js, shell.js and practice.js.
const SITES = { search: /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave)\./, instagram: /instagram\.com$/, tiktok: /tiktok\.com$/, x: /(^|\.)(t\.co|x\.com|twitter\.com)$/, facebook: /(facebook\.com|fb\.me|messenger\.com)$/, reddit: /reddit\.com$/, youtube: /(youtube\.com|youtu\.be)$/, discord: /discord(app)?\.com$/, snapchat: /snapchat\.com$/ };
const visit = { page: "", day: "", member: "", from: "" };

// What kind of place sent them. Only the kind is kept, never the address.
function cameFrom() {
  // The links in Heave's own Instagram and TikTok pages say so, because those apps don't always tell.
  const told = new URLSearchParams(location.search).get("from");
  if (told) { history.replaceState(null, "", location.pathname + location.hash); return told in SITES ? told : "other"; }
  let host = "";
  try { host = new URL(document.referrer).hostname; } catch { /* typed it in, or the app didn't say */ }
  const signingIn = /^(accounts\.google|appleid\.apple)\.|\.supabase\.co$/.test(host);
  if (!host || host === location.hostname || signingIn) return location.hash.startsWith("#league-") ? "invite" : "direct";
  return Object.keys(SITES).find((k) => SITES[k].test(host)) || "other";
}
visit.from = cameFrom();

// Add one to today's totals when someone opens a page. Nothing about who they are is sent.
async function countVisit(hash) {
  const at = place(hash), page = hash.includes("=") ? "home" : hash.startsWith("player-") ? "profile" : hash.startsWith("practice-") ? "practice" : at.tab || (hash === "takeover" ? hash : at.page) || "other";
  if (visit.page === hash || navigator.webdriver) return;
  visit.page = hash;
  await sb.auth.getSession(); // on a fresh load, wait to know if they're signed in
  if (recall("admin")) return; // the owner's own visits would only muddy the numbers
  const day = easternDay(), last = visit.day || recall("visit"), member = !!user && (visit.member || recall("visit-in")) !== day;
  visit.day = day;
  if (member) visit.member = day;
  const { error } = await sb.rpc("count_visit", { p_page: page, p_today: last !== day, p_new: !last, p_member: member, p_from: visit.from, p_on: matchMedia("(display-mode:standalone)").matches ? "app" : matchMedia("(max-width:767px)").matches ? "phone" : "computer" });
  if (error) return;
  remember("visit", day);
  if (member) remember("visit-in", day);
}

const OWNER_NAMES = {
  view: { home: "Home", season: "Find a league", takeover: "Takeover", practice: "Practice", mock: "Mock draft", start: "Getting started", signin: "Sign in", signup: "Create account", help: "How to play", privacy: "Privacy", "fair-play": "Fair play", account: "Account", matchup: "Matchup, lobby and draft", team: "My team", players: "Players", profile: "Player profile", table: "League", trades: "Trades", chat: "Chat", recap: "Monday recap", other: "Other pages" },
  from: { direct: "Typed it or a bookmark", invite: "League invite link", search: "Search", instagram: "Instagram", tiktok: "TikTok", x: "X", facebook: "Facebook", reddit: "Reddit", youtube: "YouTube", discord: "Discord", snapchat: "Snapchat", other: "Other sites" },
  on: { phone: "Phone", computer: "Computer or tablet", app: "Added to home screen" },
};
const bigNumber = (n) => Number(n).toLocaleString("en-US");

// A row of names with a bar and a number each.
function meters(rows, most = Math.max(...rows.map((r) => r[1]), 1)) {
  return `<ul class="meters tally${rows[0][2] ? " shares" : ""}">${rows.map(([name, n, note = ""]) => `<li><span>${esc(name)}</span><i aria-hidden="true"><b style="width:${(100 * n) / most}%"></b></i><small>${bigNumber(n)}${note}</small></li>`).join("")}</ul>`;
}

// One bar for each day. Point at a day, or drag across on a phone, to read it.
function dayChart(title, list, key, word, empty) {
  const top = Math.max(...list.map((d) => Number(d[key]))), total = list.reduce((s, d) => s + Number(d[key]), 0);
  const say = (d) => `<b>${bigNumber(d[key])}</b> ${Number(d[key]) === 1 ? word[0] : word[1]} on ${shortDate(day(d.day))}`;
  const box = document.createElement("section");
  box.innerHTML = `<h2>${title}</h2>${total ? `<p class="readout" aria-live="off"></p><div class="daybars${list.length > 31 ? " many" : ""}" role="img" aria-label="${title}: ${bigNumber(total)} in ${list.length} days, at most ${bigNumber(top)} in one day. Every day is in the table below.">${list.map((d) => `<span><i style="height:${(100 * d[key]) / top}%"></i></span>`).join("")}</div><p class="ends"><span>${shortDate(day(list[0].day))}</span><span>Today</span></p>` : `<p class="dim">${empty}</p>`}`;
  const chart = box.querySelector(".daybars"), out = box.querySelector(".readout");
  if (!chart) return box;
  const show = (i) => { out.innerHTML = say(list[i]); [...chart.children].forEach((x, j) => x.classList.toggle("on", i === j)); };
  const point = (e) => { const r = chart.getBoundingClientRect(); show(Math.min(list.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * list.length)))); };
  chart.addEventListener("pointermove", point); chart.addEventListener("pointerdown", point);
  show(list.length - 1);
  return box;
}

async function ownerView(days, me) {
  if (!(await checkAdmin())) {
    if (me === run) $("app").innerHTML = `<section><h2>This page is private</h2><p>Only Heave's owner can open it.</p><a class="btn" href="#home">Go home</a></section>`;
    return;
  }
  const range = [7, 30, 90].includes(days) ? days : 7, s = await q(sb.rpc("owner_stats", { p_days: range }));
  if (me !== run) return;
  const sum = (kind) => s.visits[kind] || [0, 0], [visitors, visitorsBefore] = sum("visitor"), [views, viewsBefore] = sum("view");
  const change = (now, before, ok) => { const n = now - before; return !ok ? "" : `<small>${n ? `${bigNumber(Math.abs(n))} ${n > 0 ? "more" : "fewer"} than` : "Same as"} the ${range} days before</small>`; };
  const tile = (n, label, note = "") => `<div><b>${bigNumber(n)}</b>${label}${note}</div>`;
  const named = (kind) => s.names.filter((x) => x.kind === kind).map((x) => [OWNER_NAMES[kind][x.name] || x.name, Number(x.n)]);
  const share = (n) => (s.accounts ? ` (${Math.round((100 * n) / s.accounts)}%)` : ""), waiting = `<p class="dim">Nothing yet. This fills in as people visit.</p>`;
  const how = (p) => { const w = p.ways.filter((x) => x !== "email").map((x) => WAYS[x]?.[0] || x); return w.length ? `with ${w.join(" and ")}` : "with email"; };
  const seen = (p) => (!p.seen ? "Hasn't come back" : p.seen === easternDay() ? "Here today" : `Last here ${shortDate(day(p.seen))}`);
  const part = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
  $("app").innerHTML = `<h1 class="small">Owner page</h1><p class="dim">Only you can see this. ${s.since ? `Visits are counted from ${shortDate(day(s.since))}, and yours are left out.` : "Visits start counting now, and yours are left out."}</p>
  <nav class="segment" aria-label="How far back">${[7, 30, 90].map((n) => `<a href="#owner/${n}"${n === range ? ' class="on" aria-current="page"' : ""}>${n} days</a>`).join("")}</nav>
  <div class="tiles owner">${tile(s.accounts, "Accounts in all")}${tile(s.signups, "New accounts", change(s.signups, s.signups_before, true))}${tile(visitors, "Visitors", change(visitors, visitorsBefore, s.whole))}${tile(views, "Page views", change(views, viewsBefore, s.whole))}</div>
  <div class="pair" id="charts"></div>
  <details class="fold"><summary>See every day</summary><div class="scroll">${table(["Day", "Visitors", "Page views", "New accounts"], [...s.daily].reverse().map((d) => [shortDate(day(d.day)), bigNumber(d.visitors), bigNumber(d.views), bigNumber(d.signups)]))}</div></details>
  <div class="pair">
  ${part("From sign up to playing", `<p class="dim">Of everyone with an account:</p>${meters([["Confirmed email", s.steps.confirmed, share(s.steps.confirmed)], ["Joined a league", s.steps.joined, share(s.steps.joined)], ["Came back another day", s.steps.back, share(s.steps.back)], ["Turned on reminders", s.steps.reminders, share(s.steps.reminders)]], Math.max(s.accounts, 1))}`)}
  ${part("Still playing", `<p class="dim">People with an account who opened Heave:</p>${meters([["Today", s.active[0], share(s.active[0])], ["Last 7 days", s.active[1], share(s.active[1])], ["Last 30 days", s.active[2], share(s.active[2])]], Math.max(s.accounts, 1))}`)}
  ${part("Where visitors come from", named("from").length ? meters(named("from")) : waiting)}
  ${part("What they use", named("on").length ? meters(named("on")) : waiting)}
  ${part("Most opened pages", named("view").length ? meters(named("view").slice(0, 10)) : waiting)}
  ${part("Leagues", `<ul class="sums"><li><span>Playing now</span><b>${bigNumber(s.leagues.running)}</b></li><li><span>Waiting to draft</span><b>${bigNumber(s.leagues.waiting)}</b></li><li><span>Teams run by people</span><b>${bigNumber(s.leagues.teams)}</b></li><li><span>Teams run by robots</span><b>${bigNumber(s.leagues.robots)}</b></li><li><span>Leagues people made, ${range} days</span><b>${bigNumber(s.leagues.made)}</b></li><li><span>Chat messages, ${range} days</span><b>${bigNumber(s.leagues.chats)}</b></li><li><span>Trades made, ${range} days</span><b>${bigNumber(s.leagues.trades)}</b></li></ul>`)}
  </div>
  <section id="injuries"></section>
  ${part("Newest accounts", `<ul class="sums newest">${s.newest.map((p) => `<li><span><b>${esc(p.username)}</b><small>Joined ${shortDate(day(p.made))} ${esc(how(p))}${p.confirmed ? "" : ", email not confirmed"}</small></span><small>${seen(p)}<br>${p.leagues ? count(p.leagues, "league") : "No leagues yet"}</small></li>`).join("")}</ul>`)}
  <details class="fold help"><summary>What these numbers mean</summary><ul><li><b>Visitors</b> counts each phone or computer once a day. Someone who comes three days in a row adds three.</li><li><b>Page views</b> counts every page opened.</li><li>One person with a phone and a laptop counts as two visitors.</li><li>Deleted accounts drop out of the account numbers.</li></ul></details>
  <p class="plain-links"><a href="#reports">Open reports</a><a href="#account">Account</a></p>`;
  injuryDesk($("injuries"));
  $("charts").append(dayChart("Visitors each day", s.daily, "visitors", ["visitor", "visitors"], "No visitors counted yet. This fills in as people visit."), dayChart("New accounts each day", s.daily, "signups", ["new account", "new accounts"], `No new accounts in the last ${range} days.`));
}
