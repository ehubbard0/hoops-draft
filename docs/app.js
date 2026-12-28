const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MODES = {
  season: ["Season Draft", "Snake-draft 8 players. Each Monday to Sunday, your best 5 count. Head-to-head matchups weekly through March 14."],
  madness: ["Tourney Pool", "Snake-draft 8 tournament players. Every point they score in the NCAA tournament counts. Drafts open after Selection Sunday, March 14."],
};
const cfg = window.CONFIG || {};
const sb = cfg.url && cfg.key ? supabase.createClient(cfg.url, cfg.key) : null;
let user = null, search = "", timer = null, run = 0;

function say(text) { $("msg").textContent = text || ""; $("msg").hidden = !text; }
async function q(promise) { const { data, error } = await promise; if (error) throw error; return data; }
function table(head, rows) {
  return `<div class="scroll"><table><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>`;
}
function onSubmit(id, fn) {
  const f = $(id); if (!f) return;
  f.addEventListener("submit", async (e) => {
    e.preventDefault(); say("");
    try { await fn(Object.fromEntries(new FormData(f, e.submitter))); } catch (err) { say(err.message); }
  });
}

function renderAccount() {
  if (!user) { $("account").innerHTML = `<a href="#signin">Sign in</a>`; return; }
  $("account").innerHTML = `<button class="plain" id="out">Sign out</button>`;
  $("out").onclick = () => sb.auth.signOut();
}

function signInView() {
  $("app").innerHTML = `<section><h2>Sign in or create an account</h2>
  <form id="auth"><input name="email" type="email" placeholder="Email" required>
  <input name="password" type="password" placeholder="Password (8+ characters)" minlength="8" required>
  <input name="username" placeholder="Username (new accounts)" maxlength="24">
  <button name="act" value="in">Sign in</button><button name="act" value="up" class="plain">Create account</button></form></section>`;
  onSubmit("auth", async ({ email, password, username, act }) => {
    await q(act === "up"
      ? sb.auth.signUp({ email, password, options: { data: { username } } })
      : sb.auth.signInWithPassword({ email, password }));
    location.hash = "season";
  });
}

async function lobby(mode, me) {
  const leagues = await q(sb.from("leagues").select("*, teams(user_id)").eq("mode", mode).order("created_at", { ascending: false }).limit(50));
  if (me !== run) return;
  const mine = (l) => l.teams.some((t) => t.user_id === user?.id);
  leagues.sort((a, b) => mine(b) - mine(a));
  const hero = mode === "season" ? `<h1>Draft it. Sweat it. <em>Win the week.</em></h1><p class="dim">College hoops fantasy with your friends. Free to play.</p>` : `<h1>Survive and <em>advance.</em></h1>`;
  $("app").innerHTML = `${hero}${user ? "" : `<a class="cta" href="#signin">Start a league</a>`}<h2>${MODES[mode][0]}</h2><p class="dim">${MODES[mode][1]}</p>
  <section><h2>Start a league</h2>${user ? `<form id="new">
    <input name="name" placeholder="League name" minlength="3" maxlength="40" required>
    <input name="team" placeholder="Your team name" minlength="2" maxlength="30" required>
    <select name="max">${[4, 6, 8, 10, 12, 2].map((n) => `<option value="${n}">${n} teams</option>`).join("")}</select>
    <button>Create</button></form>` : `<a href="#signin">Sign in</a> to create or join a league.`}</section>
  <section><h2>Leagues</h2>${leagues.length ? table(["League", "Teams", "Status", ""], leagues.map((l) => [
    esc(l.name), `${l.teams.length}/${l.max_teams}`, esc(l.status),
    `<a href="#league-${l.id}">${mine(l) ? "Open (yours)" : "View"}</a>`])) : `<p class="dim">No leagues yet. Start the first one.</p>`}</section>`;
  onSubmit("new", async (v) => {
    const id = await q(sb.rpc("create_league", { p_name: v.name, p_mode: mode, p_max: Number(v.max), p_team: v.team }));
    location.hash = "league-" + id;
  });
}

// Circle method: who plays whom in week w.
function matchups(teams, w) {
  const a = teams.slice(); if (a.length % 2) a.push(null);
  const rest = a.slice(1), r = w % rest.length;
  const order = [a[0], ...rest.slice(r), ...rest.slice(0, r)];
  return Array.from({ length: order.length / 2 }, (_, i) => [order[i], order[order.length - 1 - i]]);
}
const day = (s) => Date.parse(s + "T12:00:00Z");

function standings(league, teams, scores) {
  const total = (t) => scores.filter((s) => s.team_id === t.id).reduce((n, s) => n + Number(s.points), 0);
  if (league.mode === "madness") {
    return `<section><h2>Standings</h2>${table(["Team", "Points"], teams.map((t) => [t, total(t)])
      .sort((a, b) => b[1] - a[1]).map(([t, p]) => [esc(t.name), p.toFixed(1)]))}</section>`;
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const WEEK = 7 * 864e5, first = day(league.starts_on), end = day("2027-03-14");
  const pts = (t, w) => Number(scores.find((s) => s.team_id === t.id && day(s.week) === first + w * WEEK)?.points || 0);
  const rec = new Map(teams.map((t) => [t.id, { w: 0, l: 0, t: 0 }]));
  let w = 0;
  for (; first + w * WEEK <= end && first + w * WEEK + 6 * 864e5 < day(today); w++) {
    for (const [a, b] of matchups(teams, w)) {
      if (!a || !b) continue;
      const d = pts(a, w) - pts(b, w);
      rec.get(a.id)[d > 0 ? "w" : d < 0 ? "l" : "t"]++;
      rec.get(b.id)[d < 0 ? "w" : d > 0 ? "l" : "t"]++;
    }
  }
  const sorted = teams.slice().sort((a, b) => rec.get(b.id).w - rec.get(a.id).w || total(b) - total(a));
  const side = (t, o) => (t ? `<div class="${o && pts(t, w) > pts(o, w) ? "up" : ""}">${esc(t.name)} <b>${pts(t, w).toFixed(1)}</b></div>` : `<div>Bye</div>`);
  const current = first + w * WEEK <= end
    ? `<section><h2>Week ${w + 1} matchups</h2><p class="dim">Starts ${new Date(first + w * WEEK).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>${matchups(teams, w).map(([a, b]) => `<div class="match">${side(a, b)}${side(b, a)}</div>`).join("")}</section>`
    : `<section><h2>Season complete</h2></section>`;
  return current + `<section><h2>Standings</h2>${table(["Team", "W-L-T", "Points"], sorted.map((t) => {
    const r = rec.get(t.id); return [esc(t.name), `${r.w}-${r.l}-${r.t}`, total(t).toFixed(1)];
  }))}</section>`;
}

async function leagueView(id, me) {
  const [league, teams, picks] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    q(sb.from("picks").select("*, players(name, team, position)").eq("league_id", id).order("pick_number")),
  ]);
  const myTeam = teams.find((t) => t.user_id === user?.id), boss = user?.id === league.owner;
  const n = teams.length, round = Math.floor(league.pick_number / n), i = league.pick_number % n;
  const onClock = league.status === "drafting" ? teams[round % 2 ? n - 1 - i : i] : null;
  const myTurn = onClock && onClock.user_id === user?.id;
  let top = "", pool = [], scores = [];
  if (league.status === "open") {
    top = `<section><h2>Waiting for teams (${n}/${league.max_teams})</h2><p>Share this page's link to invite people.</p>
    ${!myTeam && user && n < league.max_teams ? `<form id="join"><input name="team" placeholder="Your team name" minlength="2" maxlength="30" required><button>Join</button></form>` : ""}
    ${!user ? `<a href="#signin">Sign in</a> to join.` : ""}
    ${boss ? `<form id="start"><button>Start the draft</button></form>` : ""}</section>`;
  } else if (league.status === "drafting") {
    if (myTurn) {
      let query = sb.from("players").select("*").order("fp_avg", { ascending: false }).limit(25);
      if (league.mode === "madness") query = query.eq("in_tournament", true);
      if (picks.length) query = query.not("id", "in", `(${picks.map((p) => p.player_id).join(",")})`);
      if (search) query = query.ilike("name", `%${search}%`);
      pool = await q(query);
    }
    top = `<section class="clock"><h2>${myTurn ? "You're on the clock" : "On the clock: " + esc(onClock.name)}</h2>
    <p class="dim">Round ${round + 1} of ${league.roster_size}, pick ${league.pick_number + 1}</p>
    ${myTurn ? `<form id="find"><input name="s" placeholder="Search players" value="${esc(search)}"><button class="plain">Search</button></form>
      <form id="pick">${table(["", "Player", "PPG", "Fantasy avg"], pool.map((p) => [
        `<button name="player" value="${Number(p.id)}">Draft</button>`,
        `${esc(p.name)}<br><span class="dim">${esc(p.team)}</span>`, Number(p.ppg).toFixed(1), Number(p.fp_avg).toFixed(1)]))}</form>` : ""}
    ${boss || myTurn ? `<form id="auto"><button class="plain">Autopick best available</button></form>` : ""}</section>`;
  } else {
    scores = await q(sb.from("team_week_scores").select("*").eq("league_id", id));
    top = standings(league, teams, scores);
  }
  if (me !== run) return;
  $("app").innerHTML = `<h1>${esc(league.name)}</h1><p class="dim">${MODES[league.mode][0]}. ${MODES[league.mode][1]}</p>${top}
  <section><h2>Rosters</h2>${teams.map((t) => `<h3>${esc(t.name)}${t === myTeam ? " (you)" : ""}</h3>${table(["Pick", "Player", "Team"],
    picks.filter((p) => p.team_id === t.id).map((p) => [p.pick_number + 1, esc(p.players.name), esc(p.players.team)]))}`).join("")}</section>`;
  const act = (fn, args) => async () => { await q(sb.rpc(fn, args)); search = ""; render(); };
  onSubmit("join", (v) => act("join_league", { p_league: id, p_team: v.team })());
  onSubmit("start", act("start_draft", { p_league: id }));
  onSubmit("auto", act("make_pick", { p_league: id }));
  onSubmit("pick", (v) => act("make_pick", { p_league: id, p_player: Number(v.player) })());
  onSubmit("find", async (v) => { search = v.s; render(); });
  // Refresh while waiting on other people, without wiping anything being typed.
  if (league.status !== "active" && !myTurn) timer = setTimeout(() => {
    if (document.activeElement?.tagName === "INPUT") return render.later();
    render();
  }, 8000);
}

async function render() {
  clearTimeout(timer);
  const me = ++run, hash = location.hash.slice(1) || "season";
  for (const m in MODES) $("nav-" + m).className = hash === m ? "on" : "";
  if (!sb) { $("app").innerHTML = `<section><h2>Almost there</h2><p>Add your Supabase URL and publishable key to <code>config.js</code>. The README has the steps.</p></section>`; return; }
  renderAccount();
  try {
    if (hash === "signin") signInView();
    else if (hash.startsWith("league-")) await leagueView(hash.slice(7), me);
    else await lobby(hash in MODES ? hash : "season", me);
  } catch (err) { say(err.message); }
}
render.later = () => { timer = setTimeout(() => (document.activeElement?.tagName === "INPUT" ? render.later() : render()), 8000); };

addEventListener("hashchange", () => { say(""); search = ""; render(); });
if (sb) sb.auth.onAuthStateChange((_e, session) => {
  const next = session?.user || null, changed = next?.id !== user?.id;
  user = next;
  if (changed) setTimeout(render, 0);
});
render();
