// The manager view: what an admin sees instead of the game. Admins run Heave and never have a team.
// Uses the helpers in app.js, home.js, owner.js, safety.js and shell.js. The numbers come from supabase/manager.sql, which checks again who's asking.
const MANAGER_PAGES = { home: homeDesk, "manage-leagues": leaguesDesk, "manage-players": playersDesk, "manage-people": peopleDesk, "manage-scores": scoresDesk, feedback: (me) => feedbackDesk(me) };
// Pages for people with a team. A manager who lands on one goes to the front page.
const GAME_ONLY = /^(season|takeover|teams|start|mock|practice.*|collection|squad\/.*|lineup\/.*|five\/.*|team\/.*|chat\/.*|trades\/.*|moves\/.*|rules\/.*)$/;
const desk = { reports: 0, at: 0, show: "owned", find: "", who: "" };

// Which part of the menu is lit.
function deskTab(hash) {
  if (/^(manage-league|league-|match\/|clash\/|players\/|table\/|recap\/)/.test(hash)) return "manage-leagues";
  if (/^(manage-people|player-)/.test(hash)) return "manage-players";
  return hash === "feedback" ? "reports" : hash.split("/")[0];
}
function paintDesk(hash) {
  const tab = deskTab(hash), n = desk.reports, inside = /^(league-|match\/|clash\/|players\/|table\/|recap\/)/.test(hash);
  pageLights();
  document.body.classList.add("side", "manager");
  document.body.classList.remove("in-league");
  const link = (href, k, text, note = "", cls = "") => `<a href="#${href}" class="${cls}${tab === href ? " on" : ""}"${tab === href ? ' aria-current="page"' : ""}>${icon(k)}<span>${text}</span>${note}</a>`;
  const dot = n ? `<i class="dot">${n > 9 ? "9+" : n}<span class="sr"> to review</span></i>` : "";
  const top = inside ? `<a href="#manage-league/${esc(place(hash).league || "")}" class="desk-back">&larr; Back to managing</a>`
    : `<a href="#home" class="logo">Heave</a><span class="tag">Manager</span><nav class="top-extras" aria-label="Numbers and account">${link("owner", "chart", "Numbers", "", "home")}${link("account", "person", "Account", "", "home")}</nav>`;
  const menu = `<div class="menu-head"><a href="#home" class="logo">Heave</a><span class="tag">Manager</span></div>${link("home", "home", "Overview")}${link("manage-leagues", "cup", "Leagues")}${link("manage-players", "team", "Players")}${link("manage-scores", "clock", "Scores")}${link("reports", "flag", "Reports", dot)}${link("owner", "chart", "Numbers", "", "wide-only")}<div class="menu-foot">${link("account", "person", "Account")}</div>`;
  const key = `manager${top}${menu}`;
  if (key === shell.key) return;
  shell.key = key;
  $("top").innerHTML = top; $("menu").innerHTML = menu;
}
// The number on Reports, at most once a minute.
async function refreshDesk() {
  if (Date.now() - desk.at < 60000) return;
  desk.at = Date.now();
  try { desk.reports = (await Promise.all([q(sb.rpc("open_reports")).then((x) => x.length), q(sb.rpc("open_chat_reports")).then((x) => x.length), q(sb.rpc("feedback_count"))])).reduce((a, b) => a + b); } catch { desk.at = 0; return; }
  if (isManager()) paintDesk(location.hash.slice(1) || "home");
}

const ago = (at) => { // "5 minutes ago"
  if (!at) return "Never";
  const m = Math.max(0, Math.round((Date.now() - new Date(at)) / 6e4));
  return m < 1 ? "Just now" : m < 60 ? `${count(m, "minute")} ago` : m < 1440 ? `${count(Math.round(m / 60), "hour")} ago` : `${count(Math.round(m / 1440), "day")} ago`;
};
const seenText = (d) => (!d ? "Hasn't come back" : d === easternDay() ? "Here today" : `Last here ${shortDate(day(d))}`);
const people = (n) => (n === 1 ? "1 person" : `${bigNumber(n)} people`);
const deskTile = (n, label) => `<div><b>${bigNumber(n)}</b>${label}</div>`;

async function homeDesk(me) {
  const [s, notes] = await Promise.all([q(sb.rpc("manager_home")), q(sb.rpc("feedback_count")).catch(() => 0)]);
  if (me !== run) return;
  const look = [], need = (text, note, href, button) => look.push(`<a href="#${href}"><span></span><span><b>${text}</b><small>${note}</small></span><i class="btn">${button}</i></a>`);
  if (s.reports) need(`${count(s.reports, "report")} to review`, "Someone reported a name, a message or unfair play", "reports", "Review");
  if (notes) need(`${count(notes, "new note")} from players`, "Feedback about what confused or bugged them", "feedback", "Read");
  if (s.missing) need(`${count(s.missing, "game")} with no scores`, "They should be over, and people own players in them", "manage-scores", "Look");
  if (s.behind) need("Live scores are running behind", "Scores still come in after each game ends", "manage-scores", "Look");
  if (day(s.today) - day(s.stats_to || s.today) > 2 * DAY) need("No new stats lately", `The newest game stats are from ${shortDate(day(s.stats_to))}`, "manage-scores", "Look");
  if (s.stuck) need(`${count(s.stuck, "draft")} stopped moving`, "A pick is more than an hour late", "manage-leagues", "Look");
  if (s.gaps) need(`${count(s.gaps, "player")} missing a position`, "They're on a team, and can fill any spot until it's fixed", "manage-players", "Look");
  $("app").innerHTML = `<h1 class="small">Overview</h1>
  <section class="needs"><h2>Needs a look</h2>${look.join("") || `<p class="dim">Nothing right now. Scores are coming in and there are no reports or feedback.</p>`}</section>
  <div class="tiles">${deskTile(s.accounts, "Accounts")}${deskTile(s.here, "People here today")}${deskTile(s.playing, "Leagues playing")}${deskTile(s.waiting, "Leagues waiting to draft")}</div>
  <div class="pair"><section><h2>Newest leagues</h2><div id="new-leagues"><p class="dim">Loading…</p></div></section><section><h2>Visits and sign ups</h2><p>See how many people open Heave, where they come from and who's new.</p><a class="btn" href="#owner">See the numbers</a></section></div>`;
  const gaps = document.querySelector('.needs a[href="#manage-players"]');
  if (gaps) gaps.onclick = () => { desk.show = "gaps"; desk.find = ""; };
  const list = await q(sb.rpc("manager_leagues"));
  if (me === run) $("new-leagues").innerHTML = list.length ? `<ul class="sums">${list.slice(0, 5).map((l) => `<li><span><a href="#manage-league/${l.id}">${esc(l.name)}</a></span><small>${leagueState(l)}</small></li>`).join("")}</ul>` : `<p class="dim">No leagues yet.</p>`;
}

const leagueState = (l) => (l.status === "drafting" ? "Drafting now" : l.status === "open" ? "Waiting to draft" : l.starts_on > easternDay() ? `Starts ${shortDate(day(l.starts_on))}` : "Playing");
async function leaguesDesk(me) {
  const list = await q(sb.rpc("manager_leagues"));
  if (me !== run) return;
  const kinds = { all: ["All", () => true], active: ["Playing", (l) => l.status === "active"], waiting: ["Waiting", (l) => l.status !== "active"] };
  $("app").innerHTML = `<h1 class="small">Leagues</h1><nav class="chips" aria-label="Which leagues">${Object.entries(kinds).map(([k, [name, is]]) => `<button type="button" class="chip" data-kind="${k}">${name} (${list.filter(is).length})</button>`).join("")}</nav><div class="desk-list" id="list"></div>`;
  const show = (kind) => {
    document.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
    const rows = list.filter(kinds[kind][1]);
    $("list").innerHTML = rows.map((l) => `<a href="#manage-league/${l.id}">${leagueLogo(l)}<span><b>${esc(l.name)}</b><small>${rules(l)[0]}, ${l.is_public ? "public league" : `run by ${esc(l.owner)}`}</small></span>
      <span class="desk-facts"><b>${leagueState(l)}</b><small>${l.status === "open" ? `${l.teams} of ${l.max_teams} teams in` : `${people(l.people)}, ${count(l.teams - l.people, "robot")}`}</small></span>${icon("next")}</a>`).join("") || `<section><p class="dim">No leagues here.</p></section>`;
  };
  document.querySelector(".chips").onclick = (e) => { const b = e.target.closest("[data-kind]"); if (b) show(b.dataset.kind); };
  show("all");
}

async function leagueDesk(id, me) {
  const [league, teams, who, list, scores] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()), q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    q(sb.rpc("manager_league", { p_league: id })), q(sb.rpc("manager_leagues")), q(sb.from("team_week_scores").select("*").eq("league_id", id)),
  ]);
  const news = league.status === "active" ? await leagueNews(league, teams, 8) : [];
  if (me !== run) return;
  const l = list.find((x) => x.id === id) || { ...league, people: who.length, teams: teams.length }, by = new Map(who.map((x) => [x.team, x])), playing = league.status === "active";
  const plan = playing && league.mode === "season" ? season(league, teams, scores) : null;
  const order = plan ? plan.seeds : teams.filter((t) => !t.side_of);
  const row = (t) => {
    const p = by.get(t.id), pts = scores.filter((x) => x.team_id === t.id).reduce((n, x) => n + Number(x.points), 0);
    const note = p ? `${esc(p.username)}${p.runs ? ", runs the league" : ""}. ${seenText(p.seen)}${p.auto ? ". A robot is filling in" : ""}` : "Robot";
    return `<li><span class="teamtag">${teamLogo(t)}<span><b>${esc(t.name)}</b><small>${note}</small></span></span>${playing ? `<small>${plan ? `<b>${recordText(plan.rec.get(t.id))}</b><br>` : ""}${pts.toFixed(1)} points</small>` : ""}</li>`;
  };
  $("app").innerHTML = `<p><a href="#manage-leagues">&larr; All leagues</a></p><h1 class="small">${esc(league.name)}</h1><p class="dim">${rules(league)[0]}. ${leagueState(league)}. ${league.is_public ? "A public league, run by Heave." : l.owner ? `Run by ${esc(l.owner)}.` : ""} Made ${shortDate(Date.parse(league.created_at))}.</p>
  <div class="tiles">${deskTile(l.people, "People")}${deskTile(teams.length - who.length, "Robots")}${deskTile(l.adds || 0, "Pickups")}${deskTile(l.trades || 0, "Trades")}</div>
  <section><h2>Teams</h2>${order.length ? `<ul class="sums newest desk-teams">${order.map(row).join("")}</ul>` : `<p class="dim">No teams yet.</p>`}</section>
  ${news.length ? `<section><h2>Latest moves</h2>${news.join("")}</section>` : ""}
  <section><h2>See what they see</h2><p class="dim">These are the league's own pages. You can look, but you can't change anything.</p><div class="ctas"><a class="btn alt" href="#league-${id}">${playing ? "Matchups" : league.status === "drafting" ? "Draft room" : "Lobby"}</a>${playing ? `<a class="btn alt" href="#table/${id}">Standings</a><a class="btn alt" href="#players/${id}">Free agents</a>` : ""}</div></section>`;
}

const deskSwitch = (on) => `<nav class="segment" aria-label="Players or people">${[["manage-players", "College players"], ["manage-people", "People on Heave"]].map(([k, t]) => `<a href="#${k}"${k === on ? ' class="on" aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
// A search box that waits for a pause in the typing, then shows only the newest answer.
function deskSearch(id, load, first) {
  let wait, turn = 0;
  const go = async () => { const mine = ++turn; try { await load(() => mine === turn && $(id)); } catch (err) { if (mine === turn) say(err.message); } };
  $(id).oninput = () => { clearTimeout(wait); wait = setTimeout(go, 250); };
  $(id).form.onsubmit = (e) => { e.preventDefault(); clearTimeout(wait); go(); };
  return go;
}

async function playersDesk(me) {
  $("app").innerHTML = `<h1 class="small">Players</h1>${deskSwitch("manage-players")}<section id="injuries"><h2>Injuries</h2></section><h2 class="part">Look up a player</h2>
  <form class="desk-find"><input id="find" type="search" placeholder="Search by name or school" aria-label="Search by name or school" value="${esc(desk.find)}" autocomplete="off">
  <select id="show" aria-label="Which players"><option value="owned">On someone's team</option><option value="all">All players</option><option value="gaps">Missing a position</option></select></form><p class="dim" id="total" role="status"></p><div class="desk-list" id="list"></div>`;
  injuryDesk($("injuries")).catch((err) => say(err.message));
  $("show").value = desk.show;
  const go = deskSearch("find", async (fresh) => {
    desk.find = $("find").value; desk.show = $("show").value;
    const { total, rows } = await q(sb.rpc("manager_players", { p_search: desk.find, p_show: desk.show })), [colors] = await Promise.all([teamColors(rows), hurtReady()]);
    if (me !== run || !fresh()) return;
    $("total").textContent = total > rows.length ? `${bigNumber(total)} players. Showing the top ${rows.length}.` : count(total, "player");
    $("list").innerHTML = rows.map((p) => `<a href="#player-${Number(p.id)}">${badge(p, colors)}<span><b>${esc(p.name)}${hurtTag(p.id)}</b><small>${esc(p.team)}, ${spotName(p.position) ? esc(p.position) : "no position"}</small></span>
      <span class="desk-facts"><b>${Number(p.fp_avg).toFixed(1)} a game</b><small>${p.owned ? `On ${count(p.owned, "team")}` : "Not on a team"}${p.last_game ? `, last played ${shortDate(day(p.last_game))}` : ", no games yet"}</small></span>${icon("next")}</a>`).join("");
  });
  $("show").onchange = go;
  await go();
}

async function peopleDesk(me) {
  $("app").innerHTML = `<h1 class="small">Players</h1>${deskSwitch("manage-people")}<form class="desk-find"><input id="find" type="search" placeholder="Search by username" aria-label="Search by username" value="${esc(desk.who)}" autocomplete="off"></form><p class="dim" id="total" role="status"></p><div id="list"></div>`;
  await deskSearch("find", async (fresh) => {
    desk.who = $("find").value;
    const rows = await q(sb.rpc("manager_people", { p_search: desk.who }));
    if (me !== run || !fresh()) return;
    $("total").textContent = rows.length === 200 ? "Showing 200 people. Search to find someone else." : people(rows.length);
    $("list").innerHTML = rows.length ? `<section><ul class="sums newest">${rows.map((p) => `<li><span><b>${esc(p.username)}</b>${p.manager ? ' <span class="tag">Manager</span>' : ""}${p.blocked ? ' <span class="tag">Kept out of public leagues</span>' : ""}
      <small>${p.teams.length ? p.teams.map((t) => `${esc(t.team)} in <a href="#manage-league/${t.id}">${esc(t.name)}</a>`).join("<br>") : p.manager ? "Runs Heave" : "No leagues yet"}</small>${p.upheld ? `<small>${count(p.upheld, "report")} upheld</small>` : ""}</span><small>${seenText(p.seen)}<br>Joined ${shortDate(day(p.made))}${p.confirmed ? "" : "<br>Email not confirmed"}</small></li>`).join("")}</ul></section>` : "";
  })();
}

async function scoresDesk(me) {
  const s = await q(sb.rpc("manager_scores"));
  if (me !== run) return;
  const live = s.live || {}, today = new Date(live.ran_at || 0) >= new Date().setUTCHours(0, 0, 0, 0), dry = today && live.calls_left !== null && live.calls_left <= 3; // the count starts over at midnight UTC
  const off = (g) => /postpone|cancel|abandon/i.test(g.state || ""), over = (g) => g.final || /^finished/i.test(g.state || ""), late = (g) => !g.final && !off(g) && Date.now() - new Date(g.starts_at) > 3 * 36e5;
  const stage = (g) => (off(g) ? esc(g.state) : g.final ? "Final" : g.period > 0 && !late(g) ? `<b class="now-playing">${gameClock(g)}</b>` : !g.starts_at ? "Time not set" : new Date(g.starts_at) > Date.now() ? clockTime(g.starts_at) : late(g) ? "Waiting for final scores" : "Being played, no live scores");
  const line = (name, value, note = "") => `<li><span>${name}${note ? `<small>${note}</small>` : ""}</span><b>${value}</b></li>`;
  const next = live.next_at && new Date(live.next_at) > Date.now() ? `Next one at ${clockTime(live.next_at)}` : "";
  const done = s.games.filter(over).length, on = s.games.filter((g) => !over(g) && g.period > 0 && !late(g)).length;
  $("app").innerHTML = `<h1 class="small">Scores</h1>
  ${dry ? `<section><h2>Live scores are out of updates</h2><p>The live score service allows a set number of updates a day, and ${live.calls_left ? `only ${live.calls_left} are` : "none are"} left. The count starts over at ${clockTime(new Date().setUTCHours(24, 0, 0, 0))}. Scores still load after each game ends.</p></section>` : s.behind ? `<section><h2>Live scores are running behind</h2><p>A game is on and no live scores have come in for a while. Scores still load after each game ends.</p></section>` : ""}
  <section><h2>How scores are coming in</h2><ul class="sums newest">${line("Last live update", ago(live.ran_at), s.due ? next : "No games being played need one")}${line("Live updates left today", today ? live.calls_left ?? "Not known" : "Starting fresh")}${line("Last final score", ago(s.loaded_at))}${line("Player stats run through", s.stats_to ? shortDate(day(s.stats_to)) : "None yet")}${line("Games scheduled through", s.schedule_to ? shortDate(day(s.schedule_to)) : "None yet")}</ul>
  <div class="ctas"><button type="button" id="get" class="plain">Get final scores now</button></div><p class="dim" id="got" role="status">Final scores load by themselves every half hour in the afternoon and evening. Every morning, all games from the last three days are checked again.</p></section>
  ${s.missing.length ? `<section><h2>Games with no scores</h2><p class="dim">These should be over. If they're still here after the next morning check, something is wrong.</p><ul class="sums">${s.missing.map((g) => `<li><span>${esc(g.away)} at ${esc(g.home)}</span><small>${shortDate(Date.parse(g.starts_at) - 5 * 36e5)}</small></li>`).join("")}</ul></section>` : ""}
  <section><h2>Today's games</h2>${s.games.length ? `<p class="dim">Only games with a player on someone's team. ${done} finished, ${on} being played, ${s.games.length - done - on} to go.</p><ul class="sums newest">${s.games.map((g) => `<li><span>${esc(g.away)} at ${esc(g.home)}<small>${count(g.owned, "player")} on teams</small></span><small>${stage(g)}</small></li>`).join("")}</ul>` : `<p class="dim">Nobody on a team plays today.</p>`}</section>`;
  $("get").onclick = async (e) => {
    e.target.disabled = true;
    try { await q(sb.rpc("manager_get_scores")); $("got").textContent = "Asked for them. New scores show up here in a minute or two."; }
    catch (err) { $("got").textContent = err.message; }
    setTimeout(() => { if (e.target.isConnected) e.target.disabled = false; }, 5000);
  };
  if (on || s.due) timer = setTimeout(() => { if (me === run) render(); }, 60000);
}
