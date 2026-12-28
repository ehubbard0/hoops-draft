const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MODES = {
  season: ["Starting Five", "Draft 10 players. Each week, start 5 and pick a captain, then face another team. Playoffs end March 14, during conference tournament week."],
  takeover: ["Takeover", "The March game. 8 teams draft 8 tournament players each. Beat a friend over a weekend and you take their players, and they join your side."],
};
// Leagues made before lineups keep the rules they started with.
const rules = (l) => (l.mode === "season" && !l.lineup ? ["Season Draft", "Draft 8 players. Each Monday to Sunday, your best 5 count. Weekly matchups through March 14."] : MODES[l.mode]);
const cfg = window.CONFIG || {};
const sb = cfg.url && cfg.key ? supabase.createClient(cfg.url, cfg.key) : null;
let user = null, search = "", timer = null, run = 0, lastPage = "home";

function say(text) { $("msg").textContent = text || ""; $("msg").hidden = !text; if (text) $("msg").scrollIntoView({ block: "nearest" }); }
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

// Jersey number on the team's color. Colors come from outside, so only plain hex is used.
const hex = (c) => (/^#?[0-9a-f]{6}$/i.test(c || "") ? "#" + c.replace("#", "") : null);
function badge(p, colors, big) {
  const c = colors.get(p.team), bg = hex(c?.color) || "#3a424d", edge = hex(c?.secondary) || "#ffffff";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const ink = r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#0b0d10" : "#ffffff";
  return `<span class="badge${big ? " big" : ""}" style="background:${bg};border-color:${edge};color:${ink}" aria-hidden="true">${esc(p.jersey || (p.name || "?").split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>`;
}
async function teamColors(players) {
  const names = [...new Set(players.map((p) => p.team))];
  if (!names.length) return new Map();
  return new Map((await q(sb.from("team_colors").select("*").in("team", names))).map((c) => [c.team, c]));
}
const playerLink = (p, id, colors, showTeam) => `<a class="player" href="#player-${Number(id)}">${badge(p, colors)}<span>${esc(p.name)}${showTeam ? `<small>${esc(p.team)}</small>` : ""}</span></a>`;

async function playerView(id, me) {
  const [p, games, projection] = await Promise.all([
    q(sb.from("players").select("*").eq("id", id).single()),
    q(sb.from("game_stats").select("*").eq("player_id", id).order("game_date", { ascending: false })),
    q(sb.from("player_projections").select("proj").eq("player_id", id).single()),
  ]);
  const colors = await teamColors([p]);
  if (me !== run) return;
  const avg = (rows, key) => (rows.length ? (rows.reduce((n, g) => n + Number(g[key]), 0) / rows.length).toFixed(1) : "-");
  const tile = (label, value) => `<div><b>${value}</b>${label}</div>`;
  const date = (s) => new Date(day(s)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const shots = (m, a) => (a == null ? "-" : `${Number(m)}-${Number(a)}`);
  const facts = [p.team, p.position, p.height ? `${Math.floor(p.height / 12)}'${p.height % 12}"` : "", p.hometown].filter(Boolean);
  $("app").innerHTML = `<button class="plain" id="back">Back</button>
  <div class="hero">${badge(p, colors, true)}<div><h1>${esc(p.name)}</h1><p class="dim">${facts.map(esc).join(" &middot; ")}</p></div></div>
  <div class="tiles">${tile("Projected", Number(projection.proj).toFixed(1))}${tile("Fantasy avg", avg(games, "fp"))}${tile("Last 5", avg(games.slice(0, 5), "fp"))}${tile("Points", avg(games, "pts"))}${tile("Rebounds", avg(games, "reb"))}${tile("Assists", avg(games, "ast"))}${tile("Steals + blocks", games.length ? (games.reduce((n, g) => n + g.stl + g.blk, 0) / games.length).toFixed(1) : "-")}${tile("Games", games.length)}</div>
  <section><h2>Game log</h2>${games.length ? `<div class="log">${table(["Date", "Opponent", "FPTS", "MIN", "PTS", "REB", "AST", "STL", "BLK", "TO", "FG", "3PT", "FT"],
    games.map((g) => [date(g.game_date), g.opponent ? `${g.site === "away" ? "@" : "vs"} ${esc(g.opponent)}` : "-",
      `<b>${Number(g.fp).toFixed(1)}</b>`, g.minutes ?? "-", g.pts, g.reb, g.ast, g.stl, g.blk, g.tov,
      shots(g.fgm, g.fga), shots(g.tpm, g.tpa), shots(g.ftm, g.fta)]))}</div>` : `<p class="dim">No games recorded yet.</p>`}</section>`;
  $("back").onclick = () => (history.length > 1 ? history.back() : (location.hash = "season"));
}

function renderAccount() {
  if (!user) { $("account").innerHTML = `<a href="#signin">Sign in</a>`; return; }
  $("account").innerHTML = `<a href="#account" class="mine">Account</a>`;
}

async function lobby(mode, me) {
  const leagues = await q(sb.from("leagues").select("*, teams(user_id)").eq("mode", mode).order("created_at", { ascending: false }).limit(50));
  if (me !== run) return;
  const mine = (l) => l.teams.some((t) => t.user_id === user?.id);
  leagues.sort((a, b) => mine(b) - mine(a));
  $("app").innerHTML = `<h1 class="small">Leagues</h1><div class="segment">${Object.entries(MODES).map(([k, v]) => `<a href="#${k}" class="${k === mode ? "on" : ""}">${v[0]}</a>`).join("")}</div>
  <p class="dim">${MODES[mode][1]}</p>
  <section><h2>Start a league</h2>${user ? `<form id="new">
    <input name="name" placeholder="League name" minlength="3" maxlength="40" required>
    <input name="team" placeholder="Your team name" minlength="2" maxlength="30" required>
    ${mode === "takeover" ? "" : `<select name="max" aria-label="Teams">${[4, 6, 8, 10, 12, 2].map((n) => `<option value="${n}">${n} teams</option>`).join("")}</select>`}
    <select name="opp" aria-label="Opponents"><option value="people">Play friends</option><option value="bots">Play robots</option></select>
    ${paceSelect(90)}
    <button>Create</button></form>${mode === "takeover" ? `<p class="dim">Invite friends now. The draft opens after the bracket comes out on March 14, and has to start by March 17.</p>` : ""}` : `<a href="#signin">Sign in</a> to create or join a league.`}</section>
  <section><h2>Leagues</h2>${leagues.length ? table(["League", "Teams", "Status", ""], leagues.map((l) => [
    esc(l.name), `${l.teams.length}/${l.max_teams}`, esc(l.status),
    `<a href="#league-${l.id}">${mine(l) ? "Open (yours)" : "View"}</a>`])) : `<p class="dim">No leagues yet. Start the first one.</p>`}</section>`;
  onSubmit("new", async (v) => {
    const id = await q(sb.rpc("create_league", { p_name: v.name, p_mode: mode, p_max: Number(v.max || 8), p_team: v.team }));
    if (v.pace) await setPace(id, v.pace);
    if (v.opp === "bots") await q(sb.rpc("add_bots", { p_league: id }));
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

// Records so far, the week being played, and who plays whom. Lineup leagues end with playoffs:
// the top 4 over two weeks, or just the top 2 in a small league or a short season.
function season(league, teams, scores) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const WEEK = 7 * 864e5, first = day(league.starts_on), end = day("2027-03-14");
  const total = Math.max(0, Math.floor((end - first) / WEEK) + 1);
  const rounds = !league.lineup || total < 2 ? 0 : teams.length >= 4 && total >= 3 ? 2 : 1, regular = total - rounds;
  const pts = (t, w) => Number(scores.find((s) => s.team_id === t.id && day(s.week) === first + w * WEEK)?.points || 0);
  const all = (t) => scores.filter((s) => s.team_id === t.id && day(s.week) < first + regular * WEEK).reduce((n, s) => n + Number(s.points), 0);
  const rec = new Map(teams.map((t) => [t.id, { w: 0, l: 0, t: 0 }]));
  let w = 0;
  for (; w < total && first + w * WEEK + 6 * 864e5 < day(today); w++) {
    if (w >= regular) continue;
    for (const [a, b] of matchups(teams, w)) {
      if (!a || !b) continue;
      const d = pts(a, w) - pts(b, w);
      rec.get(a.id)[d > 0 ? "w" : d < 0 ? "l" : "t"]++;
      rec.get(b.id)[d < 0 ? "w" : d > 0 ? "l" : "t"]++;
    }
  }
  const seeds = teams.slice().sort((a, b) => rec.get(b.id).w - rec.get(a.id).w || (league.lineup ? rec.get(b.id).t - rec.get(a.id).t : 0) || all(b) - all(a));
  // The better seed comes first and wins a tie.
  const ranked = (list) => list.sort((a, b) => seeds.indexOf(a) - seeds.indexOf(b));
  const winner = ([a, b], k) => (pts(b, k) > pts(a, k) ? b : a);
  const rest = (from) => { const out = []; for (let i = from; i < seeds.length; i += 2) out.push([seeds[i], seeds[i + 1], "Consolation"]); return out; };
  const semis = [[seeds[0], seeds[3], "Semifinal"], [seeds[1], seeds[2], "Semifinal"]];
  // Null until the games that decide it are finished.
  const pairs = (k) => {
    if (k < regular) return matchups(teams, k);
    if (w < k) return null;
    if (rounds === 1) return [[seeds[0], seeds[1], "Championship"], ...rest(2)];
    if (k === regular) return [...semis, ...rest(4)];
    const won = semis.map((m) => winner(m, regular)), lost = semis.map((m) => (winner(m, regular) === m[0] ? m[1] : m[0]));
    return [[...ranked(won), "Championship"], [...ranked(lost), "Third place"], ...rest(4)];
  };
  const over = w >= total;
  return { first, end, w, rec, pts, seeds, rounds, regular, total, pairs, over, champion: over && rounds ? winner(pairs(total - 1)[0], total - 1) : null };
}
const weekName = (s, k) => (k < s.regular ? `Week ${k + 1}` : k < s.total - 1 ? "Semifinals" : "Championship week");

function standings(league, teams, scores) {
  const total = (t) => scores.filter((s) => s.team_id === t.id).reduce((n, s) => n + Number(s.points), 0);
  const s = season(league, teams, scores), { first, w, rec, pts } = s;
  const WEEK = 7 * 864e5, date = (k) => new Date(first + k * WEEK).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const side = (t, o) => (t ? `<div class="${o && pts(t, w) > pts(o, w) ? "up" : ""}">${teamTag(t)} <b>${pts(t, w).toFixed(1)}</b></div>` : `<div>Bye</div>`);
  const current = !s.over
    ? `<section><h2>${weekName(s, w)}${w < s.regular ? " matchups" : ""}</h2><p class="dim">Starts ${date(w)}</p>${s.pairs(w).map(([a, b, label]) => `<a class="match" href="#match/${league.id}/${w}/${(a || b).id}">${label ? `<small>${label}</small>` : ""}${side(a, b)}${side(b, a)}<small>See player scores &rarr;</small></a>`).join("")}</section>`
    : s.champion ? `<section class="champ"><h2>${esc(s.champion.name)} won the title</h2><p>Season complete.</p></section>` : `<section><h2>Season complete</h2></section>`;
  const cut = s.rounds === 2 ? 4 : 2;
  return current + `<section><h2>Standings</h2>${s.rounds && !s.over ? `<p class="dim">The top ${cut} make the playoffs, starting ${date(s.regular)}.</p>` : ""}${table(["Team", "W-L-T", "Points"], s.seeds.map((t, i) => {
    const r = rec.get(t.id); return [`<a href="#match/${league.id}/${Math.max(0, w - 1)}/${t.id}">${s.rounds ? `<span class="seed${i < cut ? " in" : ""}">${i + 1}</span>` : ""}${teamTag(t)}</a>`, `${r.w}-${r.l}-${r.t}`, total(t).toFixed(1)];
  }))}</section>`;
}

async function leagueView(id, me) {
  const [league, teams, picks] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    q(sb.from("picks").select("*, players(name, team, position, jersey)").eq("league_id", id).order("pick_number")),
  ]);
  const myTeam = teams.find((t) => t.user_id === user?.id), boss = user?.id === league.owner;
  const n = teams.length, round = Math.floor(league.pick_number / n), i = league.pick_number % n;
  if (league.status === "drafting") return draftRoom(league, teams, picks, me);
  leaveDraft();
  if (league.mode === "takeover" && league.status === "active") return takeoverView(league, teams, me);
  let top = "", scores = [], spots = [], moves = [], trades = [], traded = new Map();
  if (league.status === "open") {
    top = `<section><h2>Waiting for teams (${n}/${league.max_teams})</h2><p>Invite friends with this league's link.${league.mode === "takeover" ? " The draft opens after the bracket comes out on March 14, and has to start by March 17. Robots fill any empty spots when it starts." : ""}</p><button id="invite">Copy invite link</button>
    ${!myTeam && user && n < league.max_teams ? `<form id="join"><input name="team" placeholder="Your team name" minlength="2" maxlength="30" required><button>Join</button></form>` : ""}
    ${!user ? `<a href="#signup">Create an account</a> or <a href="#signin">sign in</a> to join.` : ""}
    ${boss && n < league.max_teams ? `<form id="bot"><button class="plain" name="count" value="1">Add a robot</button><button class="plain" name="count" value="">Fill with robots</button></form>` : ""}
    ${boss && teams.some((t) => t.is_bot) ? `<form id="unbot"><button class="plain">Remove robots</button></form>` : ""}
    ${boss ? `<form id="pace">${paceSelect(league.pick_seconds)}<button class="plain">Set pace</button></form>` : league.pick_seconds ? `<p class="dim">Pick clock: ${clockText(league.pick_seconds)} per pick</p>` : ""}
    ${boss ? `<form id="start"><button>Start the draft</button></form>` : ""}</section>`;
  } else {
    scores = await q(sb.from("team_week_scores").select("*").eq("league_id", id));
    top = standings(league, teams, scores);
    spots = await currentRoster(id);
    moves = await q(sb.from("roster_spots").select("team_id, players!roster_spots_player_id_fkey(name), dropped:players!roster_spots_dropped_id_fkey(name)").eq("league_id", id).not("added_at", "is", null).order("id", { ascending: false }).limit(10));
    if (league.mode === "season") {
      trades = await q(sb.from("trades").select("*").eq("league_id", id).eq("status", "accepted").order("id", { ascending: false }).limit(10));
      traded = await tradePlayers(tradeIds(trades));
    }
    if (league.mode === "season" && myTeam) {
      const offers = (await waitingFor([myTeam.id])).length;
      top = `${offers ? `<a class="alert" href="#trades/${id}">${offers === 1 ? "You have a trade offer" : `You have ${offers} trade offers`} &rarr;</a>` : ""}
      ${league.lineup ? `<a class="cta" href="#lineup/${id}">Set your lineup</a>` : ""}<div class="ctas"><a class="cta${league.lineup ? " alt" : ""}" href="#moves/${id}">Add / drop</a><a class="cta alt" href="#trades/${id}">Trade</a></div>` + top;
    }
  }
  const roster = league.status === "active" ? spots : picks;
  const colors = await teamColors(roster.map((p) => p.players));
  if (me !== run) return;
  $("app").innerHTML = `<h1>${esc(league.name)}</h1><p class="dim">${rules(league)[0]}. ${rules(league)[1]}</p>${top}
  <section><h2>${league.status === "open" ? "Teams" : "Rosters"}</h2>${teams.map((t) => `<h3 class="teamhead">${teamTag(t)}${t === myTeam ? ` <a href="#team/${t.id}">Customize</a>` : myTeam && league.mode === "season" && league.status === "active" ? ` <a href="#trades/${id}/${t.id}">Trade</a>` : ""}${t.is_bot ? ' <span class="tag">Robot</span>' : ""}</h3>${league.status === "open" ? "" : table(["Player", "Team"],
    roster.filter((p) => p.team_id === t.id).map((p) => [playerLink(p.players, p.player_id, colors), esc(p.players.team)]))}`).join("")}</section>
  ${trades.length ? `<section><h2>Recent trades</h2>${trades.map((t) => tradeLine(t, (x) => teams.find((y) => y.id === x), traded)).join("")}</section>` : ""}
  ${moves.length ? `<section><h2>Recent moves</h2>${moves.map((m) => `<p><b>${esc(teams.find((t) => t.id === m.team_id)?.name)}</b> added ${esc(m.players.name)}, dropped ${esc(m.dropped?.name)}</p>`).join("")}</section>` : ""}`;
  if ($("invite")) $("invite").onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $("invite").textContent = "Link copied"; }
    catch { prompt("Copy this invite link", location.href); }
  };
  const act = (fn, args) => async () => { await q(sb.rpc(fn, args)); search = ""; render(); };
  onSubmit("join", (v) => act("join_league", { p_league: id, p_team: v.team })());
  onSubmit("bot", (v) => act("add_bots", { p_league: id, p_count: v.count ? Number(v.count) : null })());
  onSubmit("unbot", act("remove_bots", { p_league: id }));
  onSubmit("pace", async (v) => { await setPace(id, v.pace); render(); });
  onSubmit("start", act("start_draft", { p_league: id }));
  // Refresh while waiting on other people, without wiping anything being typed.
  if (league.status !== "active") timer = setTimeout(() => {
    if (document.activeElement?.tagName === "INPUT") return render.later();
    render();
  }, 8000);
}

async function render() {
  clearTimeout(timer);
  clearInterval(draft.tick);
  const me = ++run, hash = location.hash.slice(1) || "home";
  if (!sb) { $("app").innerHTML = `<section><h2>Almost there</h2><p>Add your Supabase URL and publishable key to <code>config.js</code>. The README has the steps.</p></section>`; return; }
  renderAccount();
  if (!(hash in AUTH) && !hash.includes("=")) lastPage = hash;
  // Help stands alone; everything else sits under Home, in My Teams or Leagues.
  const section = hash === "help" ? "help" : hash === "account" ? "" : "home";
  const part = hash === "teams" || hash.startsWith("team/") ? "teams" : hash in MODES || /^(league-|match\/|moves\/|trades\/|lineup\/|five\/|clash\/)/.test(hash) ? "leagues" : "";
  for (const x of ["home", "help"]) $("nav-" + x).className = section === x ? "on" : "";
  for (const x of ["teams", "leagues"]) $("nav-" + x).className = part === x ? "on" : "";
  $("subnav").hidden = section !== "home" || hash in AUTH;
  if (!hash.startsWith("league-")) leaveDraft();
  try {
    if (hash in AUTH) { if (user && hash !== "newpassword") location.hash = lastPage; else authView(hash); }
    else if (hash === "help") helpView();
    else if (hash === "account") { if (user) await accountView(me); else authView("signin"); }
    else if (hash === "teams") { if (user) await teamsView(me); else authView("signin"); }
    else if (hash.startsWith("team/")) { if (user) await teamView(hash.slice(5), me); else authView("signin"); }
    else if (hash.startsWith("match/")) { const [, l, w, t] = hash.split("/"); await matchView(l, Number(w), t, me); }
    else if (hash.startsWith("moves/")) await movesView(hash.slice(6), me);
    else if (hash.startsWith("lineup/")) { if (user) await lineupView(hash.slice(7), me); else authView("signin"); }
    else if (hash.startsWith("five/")) { if (user) await fiveView(hash.slice(5), me); else authView("signin"); }
    else if (hash.startsWith("clash/")) { const [, l, i, t] = hash.split("/"); await clashView(l, Number(i), t, me); }
    else if (hash.startsWith("trades/")) { const [, l, t] = hash.split("/"); await tradesView(l, t, me); }
    else if (hash.startsWith("league-")) await leagueView(hash.slice(7), me);
    else if (hash.startsWith("player-")) await playerView(Number(hash.slice(7)), me);
    else if (hash in MODES) await lobby(hash, me);
    else await homeView(me);
  } catch (err) { say(err.message); }
}
render.later = () => { timer = setTimeout(() => (document.activeElement?.tagName === "INPUT" ? render.later() : render()), 8000); };

addEventListener("hashchange", (e) => {
  say("");
  if (!(e.oldURL + e.newURL).includes("#player-")) search = ""; // keep a draft search across a profile visit
  render();
});
const linkNote = new URLSearchParams(location.hash.slice(1)).get("message");
if (linkNote) setTimeout(() => say(linkNote), 500);
if (location.hash.includes("error_code=")) setTimeout(() => say("That link has expired. Ask for a new one with Forgot password."), 500);
if (sb) sb.auth.onAuthStateChange((event, session) => {
  if (event === "PASSWORD_RECOVERY") setTimeout(() => (location.hash = "newpassword"), 0);
  const next = session?.user || null, changed = next?.id !== user?.id;
  user = next;
  if (user) setTimeout(afterGoogle, 0);
  if (changed) setTimeout(render, 0);
});
render();
