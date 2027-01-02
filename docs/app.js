const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MODES = {
  season: ["Lock-In", "Draft 11 players and start 7. One game from each starter counts, and you choose when to lock it in. Face a new team every week. Playoffs end March 14, during conference tournament week."],
  takeover: ["Takeover", "The March game. 8 teams draft 8 tournament players each. Beat a friend over a weekend and you take their players, and they join your side."],
};
// What a league is called and how it works. Season leagues can have their own sizes and dates.
const rules = (l) => (l.mode === "season" ? ["Lock-In", `Draft ${l.roster_size} players and start ${starterCount(l)}. One game from each starter counts, and you choose when to lock it in. Face a new team every week. The season ends ${shortDate(day(lastDayOf(l)))}.`] : MODES[l.mode]);
const cfg = window.CONFIG || {};
const sb = cfg.url && cfg.key ? supabase.createClient(cfg.url, cfg.key) : null;
let user = null, search = "", timer = null, run = 0, lastPage = "home";

function say(text) { $("msg").textContent = text || ""; $("msg").hidden = !text; if (text) $("msg").scrollIntoView({ block: "nearest" }); }
// Reads may answer from what we already have (see quick.js). Changes always go to the database.
async function q(promise) {
  const kind = quickKind(promise);
  if (kind === "read") return quickRead(promise);
  const { data, error } = await (kind === "change" ? quickChange(promise) : promise);
  if (error) throw error;
  return data;
}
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

// A drawn jersey in the team's colors, with the player's number. Colors come from outside, so only plain hex is used.
const hex = (c) => (/^#?[0-9a-f]{6}$/i.test(c || "") ? "#" + c.replace("#", "") : null);
const JERSEY = "M12 3Q14 11 20 11Q26 11 28 3H33Q32 13 37 17V38H3V17Q8 13 7 3Z";
const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const brightness = (x) => { const [r, g, b] = rgb(x); return r * 0.299 + g * 0.587 + b * 0.114; };
// A school's jersey: its color, a trim that stands out from it, and a number that's easy to read.
function kit(team, colors) {
  const c = colors.get(team), bg = hex(c?.color) || "#3a424d", ink = brightness(bg) > 150 ? "#0b0d10" : "#ffffff", second = hex(c?.secondary) || ink;
  return { bg, ink, edge: rgb(bg).reduce((n, x, i) => n + Math.abs(x - rgb(second)[i]), 0) < 110 ? ink : second };
}
// White when their next game is at home, the school's color when it's away. Hot players glow.
function badge(p, colors, big) {
  const { bg, edge, ink, side } = strip(p.team, colors, colors.get(p.team)?.home), name = chestWords(p.team), two = name.length > 1;
  // Wide capitals take about 0.85 of their size each, and there are 25 units between the side panels.
  const school = name.map((words, i) => `<text class="school" x="20" y="${two ? 16.2 + i * 3.7 : 18.6}" fill="${ink}" style="font-size:${Math.min(two ? 3.6 : 5.4, 25 / (words.length * 0.85)).toFixed(2)}px">${esc(words)}</text>`).join("");
  return `<span class="badge${big ? " big" : ""}${p.form === "Hot" ? " is-lit" : ""}" aria-hidden="true"><svg viewBox="0 0 40 41"><path d="${JERSEY}" fill="${bg}"/><path d="M3 17Q6.6 26 5.4 38H3ZM37 17Q33.4 26 34.6 38H37Z" fill="${side}"/><path d="${JERSEY}" fill="none" stroke="${edge}" stroke-width="2.4"/>${school}<text x="20" y="34.2" fill="${ink}">${esc(shirtMark(p))}</text></svg></span>`;
}
// Each school's colors, and whether its next game is at home.
const homeNext = new Map();
async function teamColors(players) {
  const names = [...new Set(players.map((p) => p.team))].filter(Boolean), ask = names.filter((t) => !homeNext.has(t));
  if (!names.length) return new Map();
  const today = etToday(), [colors, games] = await Promise.all([
    q(sb.from("team_colors").select("*").in("team", names)),
    ask.length ? q(sb.from("team_games").select("team, site").in("team", ask).gte("game_date", today).lte("game_date", plusDays(8)).order("game_date", { ascending: false })).catch(() => []) : [],
  ]);
  for (const g of games) homeNext.set(g.team, g.site === "home"); // soonest last, so it's the one that stays
  return new Map(colors.map((c) => [c.team, { ...c, home: !!homeNext.get(c.team) }]));
}
// Hot or cold, and what a player does best. Not every player has enough games for either.
const playerLooks = async (ids) => new Map(ids.length ? (await q(sb.from("player_looks").select("*").in("player_id", ids))).map((x) => [x.player_id, x]) : []);
const formTag = (look) => (look?.form ? ` <em class="form is-${look.form.toLowerCase()}" title="Last 3 games against their season average">${look.form}</em>` : "");
// `under` is extra lines below the name, or true for just the team.
const playerLink = (p, id, colors, under) => `<a class="player" href="#player-${Number(id)}">${badge(p, colors)}<span>${esc(p.name)}${hurtTag(id)}${under === true ? `<small>${esc(p.team)}</small>` : under || ""}</span></a>`;

async function playerView(id, me) {
  const [p, games, projection] = await Promise.all([
    q(sb.from("players").select("*").eq("id", id).single()),
    q(sb.from("game_stats").select("*").eq("player_id", id).order("game_date", { ascending: false })),
    q(sb.from("player_projections").select("proj").eq("player_id", id).single()),
  ]);
  // Coming from a league with its own scoring, show what these games are worth there.
  const place = shell.mine?.find((t) => t.league_id === shell.last.league)?.leagues || shell.guests.get(shell.last.league), home = place?.scoring ? place : null;
  const [colors, looks, , , kept, there] = await Promise.all([teamColors([p]), playerLooks([id]), loadSigns([id]), loadFaces([id]),
    startedBy(id), home ? q(poolOf(home, "id, proj").eq("id", id).maybeSingle()).catch(() => null) : null]);
  if (me !== run) return;
  const avg = (rows, key) => (rows.length ? (rows.reduce((n, g) => n + (key === "fp" ? pointsIn(home, g) : Number(g[key])), 0) / rows.length).toFixed(1) : "-");
  const tile = (label, value) => `<div><b>${value}</b>${label}</div>`;
  const date = (s) => new Date(day(s)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const shots = (m, a) => (a == null ? "-" : `${Number(m)}-${Number(a)}`);
  const facts = [p.team, spotName(p.position), p.height ? `${Math.floor(p.height / 12)}'${p.height % 12}"` : "", p.hometown].filter(Boolean);
  $("app").innerHTML = `<button class="plain" id="back">Back</button>
  <div class="profile"><div><div id="card" class="card-box"><div class="card-wait"></div></div><div id="weeks"></div></div><div><div class="hero"><div><h1>${esc(p.name)}</h1><p class="dim">${facts.map(esc).join(" &middot; ")}</p>${hurtLine(id)}</div></div>
  <div class="tiles">${tile("Projected", Number((there || projection).proj).toFixed(1))}${tile("Fantasy avg", avg(games, "fp"))}${tile("Last 5", avg(games.slice(0, 5), "fp"))}${tile("Points", avg(games, "pts"))}${tile("Rebounds", avg(games, "reb"))}${tile("Assists", avg(games, "ast"))}${tile("Steals + blocks", games.length ? (games.reduce((n, g) => n + g.stl + g.blk, 0) / games.length).toFixed(1) : "-")}${tile("Games", games.length)}</div></div></div>
  <section><h2>Game log</h2>${home ? `<p class="dim">Fantasy points here use the scoring in ${esc(home.name)}. Card levels are the same everywhere.</p>` : ""}${games.length ? `<div class="log">${table(["Date", "Opponent", "FPTS", "MIN", "PTS", "REB", "AST", "STL", "BLK", "TO", "FG", "3PT", "FT"],
    games.map((g) => [date(g.game_date), g.opponent ? `${g.site === "away" ? "@" : "vs"} ${esc(g.opponent)}` : "-",
      `<b>${pointsIn(home, g).toFixed(1)}</b>`, g.minutes ?? "-", g.pts, g.reb, g.ast, g.stl, g.blk, g.tov,
      shots(g.fgm, g.fga), shots(g.tpm, g.tpa), shots(g.ftm, g.fta)]))}</div>` : `<p class="dim">No games recorded yet.</p>`}</section>`;
  $("back").onclick = () => (history.length > 1 ? history.back() : (location.hash = "season"));
  const cards = playerCards(p, games, { look: looks.get(id), colors, kept }), weeks = cards.length > 1;
  const show = (i) => {
    document.querySelectorAll("#weeks [data-card]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.card) === i)));
    showCard($("card"), cards[i], me).catch(() => { if (me === run) $("card").replaceChildren(); });
  };
  if (weeks) {
    $("weeks").innerHTML = `<h2 class="part">Big weeks</h2><div class="minis row">${cards.map((x, i) => miniCard(x, i, x.game ? `<b>${levelOf(x.game.fp)}</b><small>${shortDate(day(x.game.game_date))}</small>` : `<b>Season</b><small>So far</small>`)).join("")}</div>`;
    $("weeks").onclick = (e) => { const b = e.target.closest("[data-card]"); if (b) show(Number(b.dataset.card)); };
  }
  show(firstCard(cards));
  if (weeks) paintMinis($("weeks"), cards, me).catch(() => {});
}

async function lobby(mode, me) {
  const [found, next] = await Promise.all([q(sb.from("leagues").select("*, teams(user_id)").eq("mode", mode).order("created_at", { ascending: false }).limit(200)), mode === "season" ? publicNext() : {}]);
  if (me !== run) return;
  const mine = (l) => l.teams.some((t) => t.user_id === user?.id), open = (l) => l.status === "open" && l.teams.length < l.max_teams;
  // Friends' leagues stay out of sight unless the commissioner opened them up.
  const leagues = found.filter((l) => mine(l) || (l.listed && open(l)));
  leagues.sort((a, b) => open(b) - open(a) || mine(b) - mine(a));
  $("app").innerHTML = `<h1 class="small">Find a league</h1><div class="segment">${Object.entries(MODES).map(([k, v]) => `<a href="#${k}" class="${k === mode ? "on" : ""}">${v[0]}</a>`).join("")}</div>
  <p class="dim">${MODES[mode][1]}</p>
  ${mode === "takeover" ? marchCard("Try it before March") : publicCard(next)}
  ${mode === "season" ? mockCard() : ""}
  <section><h2>Start a league</h2>${user ? `<form id="new">
    <input name="name" placeholder="League name" minlength="3" maxlength="40" required>
    <input name="team" placeholder="Your team name" minlength="2" maxlength="30" required>
    ${mode === "takeover" ? "" : `<select name="max" aria-label="Teams">${[4, 6, 8, 10, 12].map((n) => `<option value="${n}">${n} teams</option>`).join("")}</select>`}
    <select name="opp" aria-label="Opponents"><option value="people">Play friends</option><option value="bots">Play robots</option></select>
    ${paceSelect(90)}
    <button>Create</button></form>${mode === "season" ? `<p class="dim">Next, you can set a draft time and change the scoring, roster spots and schedule.</p>` : ""}${mode === "takeover" ? `<p class="dim">Invite friends now. The draft opens after the bracket comes out on March 14, and has to start by March 17.</p>` : ""}` : `<a href="#signin">Sign in</a> to create or join a league.`}</section>
  <section><h2>Leagues</h2>${leagues.length ? table(["League", "Teams", "Status", ""], leagues.map((l) => [
    esc(l.name), `${l.teams.length}/${l.max_teams}`, { open: "Open", drafting: "Drafting", active: "Playing" }[l.status] || esc(l.status),
    `<a href="#league-${l.id}">${mine(l) ? "Yours" : open(l) ? "Join" : "View"}</a>`])) : `<p class="dim">No open leagues right now. If a friend invited you, open their link.</p>`}</section>`;
  onSubmit("new", async (v) => {
    const id = await q(sb.rpc("create_league", { p_name: v.name, p_mode: mode, p_max: Number(v.max || 8), p_team: v.team }));
    if (v.pace) await setPace(id, v.pace);
    if (v.opp === "bots") await q(sb.rpc("add_bots", { p_league: id }));
    forgetShell();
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

// Records so far, the week being played, and who plays whom. Seasons end with playoffs:
// the top 4 over two weeks, or just the top 2 in a small league, a short season or a league that picked that.
function season(league, teams, scores) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const WEEK = 7 * 864e5, first = day(league.starts_on), end = day(lastDayOf(league));
  const total = Math.max(0, Math.floor((end - first) / WEEK) + 1);
  const rounds = total < 2 ? 0 : teams.length >= 4 && total >= 3 && playoffTeams(league) === 4 ? 2 : 1, regular = total - rounds;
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
  const seeds = teams.slice().sort((a, b) => rec.get(b.id).w - rec.get(a.id).w || rec.get(b.id).t - rec.get(a.id).t || all(b) - all(a));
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
  return { first, end, w, rec, pts, all, seeds, rounds, regular, total, pairs, over, champion: over && rounds ? winner(pairs(total - 1)[0], total - 1) : null };
}
const weekName = (s, k) => (k < s.regular ? `Week ${k + 1}` : k < s.total - 1 ? "Semifinals" : "Championship week");

const recordText = (r) => `${r.w}-${r.l}${r.t ? `-${r.t}` : ""}`;
// Everyone's record. The small one goes beside a matchup.
function standingsTable(league, teams, scores, s, small) {
  const total = (t) => scores.filter((x) => x.team_id === t.id).reduce((n, x) => n + Number(x.points), 0), cut = s.rounds === 2 ? 4 : 2;
  const row = (t, i) => {
    const r = s.rec.get(t.id), name = `<a href="#match/${league.id}/${Math.min(s.w, s.total - 1)}/${t.id}"><span class="seed${s.rounds && i < cut ? " in" : ""}">${i + 1}</span>${teamTag(t)}</a>`;
    return [name, recordText(r), ...(small ? [] : [total(t).toFixed(1)])];
  };
  return `<div class="ranks">${table(["Team", s.seeds.some((t) => s.rec.get(t.id).t) ? "W-L-T" : "W-L", ...(small ? [] : ["Points"])], s.seeds.map(row))}</div>`;
}

// The latest trades and pickups, one line each.
async function leagueNews(league, teams, limit) {
  const id = league.id, name = (x) => esc(teams.find((t) => t.id === x)?.name);
  const [moves, trades] = await Promise.all([
    q(sb.from("roster_spots").select("team_id, added_at, players!roster_spots_player_id_fkey(name, team), dropped:players!roster_spots_dropped_id_fkey(name, team)").eq("league_id", id).not("added_at", "is", null).order("id", { ascending: false }).limit(limit)),
    q(sb.from("trades").select("*").eq("league_id", id).eq("status", "accepted").order("closed_at", { ascending: false }).limit(limit)),
  ]);
  const players = await tradePlayers(tradeIds(trades));
  return [...moves.map((m) => [m.added_at, `<p class="news"><b>${name(m.team_id)}</b> added ${esc(m.players.name)} (${esc(m.players.team)})${m.dropped ? `, dropped ${esc(m.dropped.name)} (${esc(m.dropped.team)})` : ""}</p>`]),
    ...trades.map((t) => [t.closed_at || t.created_at, tradeLine(t, (x) => teams.find((y) => y.id === x), players)])]
    .sort((a, b) => Date.parse(b[0]) - Date.parse(a[0])).slice(0, limit).map((x) => x[1]);
}

// A team that opens to show its players.
const rosterFold = (t, myTeam, players, extra = "", note = "") => `<details class="fold"><summary>${teamTag(t)}${t === myTeam ? ' <span class="tag">You</span>' : t.is_bot ? ' <span class="tag">Robot</span>' : ""}${note}</summary>${extra}<ul class="lineup">${players}</ul>${reportTeam(t)}</details>`;

// A league's front page: the lobby before the draft, the draft room during it, and the Matchup tab after.
async function leagueView(id, me, w = null, teamId = "") {
  const [league, teams] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
  ]);
  if (me !== run) return;
  const myTeam = teams.find((t) => t.user_id === user?.id), boss = user?.id === league.owner, n = teams.length, full = n >= league.max_teams;
  knowLeague(league, myTeam);
  if (league.status === "drafting") {
    const picks = await q(sb.from("picks").select("*, players(name, team, position, jersey)").eq("league_id", id).order("pick_number"));
    return draftRoom(league, teams, picks, me);
  }
  leaveDraft();
  if (await finishJoin(league, teams, myTeam, me)) return;
  if (league.status === "active") return league.mode === "takeover" ? clashView(league, teams, w, teamId, me) : matchView(league, teams, w, teamId, me);
  if (league.is_public) { publicRoom(league, teams, myTeam); render.later(); return; }
  const own = customizable(league), at = own && league.drafts_at, late = at && new Date(at) <= new Date(), plan = own && playoffPlan(league, league.max_teams, firstWeek(league));
  const joins = !myTeam && n < league.max_teams && league.status === "open" && !isManager();
  if (own && !boss && (joins || myTeam)) { myTeam ? waitingRoom(league, teams, myTeam, plan.cut) : inviteRoom(league, teams, plan.cut); render.later(); return; }
  $("app").innerHTML = `${user ? "" : `<p class="eyebrow">You're invited to</p>`}<h1>${esc(league.name)}</h1><p class="dim">${rules(league)[0]}. ${rules(league)[1]}</p>
  <section><h2>${full ? `All ${n} teams are in` : `Waiting for teams (${n}/${league.max_teams})`}</h2>${at ? `<p>${late ? "The draft is about to start" : `The draft starts by itself <b>${draftTime(at)}</b>`}. ${full ? "" : "Robots take any empty spots."}</p><strong id="until" class="until" role="timer"></strong>` : ""}<p>${at ? (myTeam ? "Come back to this page a few minutes early." : "") : full ? (boss ? "Start the draft whenever everyone is ready." : "The draft begins when the commissioner starts it.") : myTeam ? "Send friends the link, or post a picture they can scan." : "This league is waiting for more people."}${league.mode === "takeover" ? " The draft opens after the bracket comes out on March 14, and has to start by March 17. Robots fill any empty spots when it starts." : ""}</p><div class="room-buttons">${user && !full ? `<button id="invite">Invite friends</button>` : ""}${myTeam ? `<a class="btn alt" href="#chat/${id}">League chat${shell.unread.get(id) ? ` (${shell.unread.get(id)})` : ""}</a>` : ""}${myTeam && league.mode === "season" ? `<a class="btn alt" href="#mock">Mock draft</a>` : ""}${myTeam && at && !late ? `<button type="button" class="plain" id="remind">Add to my calendar</button>` : ""}${boss ? `<a class="btn alt" href="#rules/${id}">Run the league</a>` : ""}</div>${myTeam && !boss ? `<div id="nudge"></div>` : ""}
    ${!myTeam && user && !isManager() && n < league.max_teams ? `<form id="join"><input name="team" placeholder="Your team name" minlength="2" maxlength="30" required><button>Join</button></form>` : ""}
    ${!user ? `${n < league.max_teams ? `<a class="cta" href="#signup">Join this league</a>` : `<p>This league is full right now.</p>`}<p>It's free. Have an account? <a href="#signin">Sign in</a>. New to fantasy? <a href="#practice">Try it in one minute</a>.</p>` : ""}
    ${boss && n < league.max_teams ? `<form id="bot"><button class="plain" name="count" value="1">Add a robot</button><button class="plain" name="count" value="">Fill with robots</button></form>` : ""}
    ${boss && teams.some((t) => t.is_bot) ? `<form id="unbot"><button class="plain">Remove robots</button></form>` : ""}
    ${boss ? `<form id="pace">${paceSelect(league.pick_seconds)}<button class="plain">Set pace</button></form>` : league.pick_seconds ? `<p class="dim">Pick clock: ${clockText(league.pick_seconds)} per pick</p>` : ""}
    ${boss && n < league.max_teams ? `<label class="check"><input type="checkbox" id="listed"${league.listed ? " checked" : ""}>Let anyone on Heave find and join this league</label>` : ""}
    ${boss ? `<form id="start"><button${at ? ` class="plain"` : ""}>${at ? "Start the draft now" : "Start the draft"}</button></form>` : ""}</section>
  ${own ? `<section><h2>How this league works</h2><ul class="rule-list">${lockInRules(league, league.max_teams, plan.cut).map((x) => `<li>${x}</li>`).join("")}</ul></section>` : ""}
  ${league.mode === "takeover" ? marchCard("Practice while you wait") : ""}
  <section><h2>Teams</h2>${teams.map((t) => `<h3 class="teamhead">${teamTag(t)}${t === myTeam ? ` <a class="pill small" href="#team/${t.id}">Customize</a>` : ""}${t.is_bot ? ' <span class="tag">Robot</span>' : ""}${reportTeam(t)}</h3>`).join("")}${reportLeague(league)}</section>`;
  if ($("nudge")) remindMe($("nudge"), at ? "We'll remind you 15 minutes before." : "We'll tell you when the draft starts.");
  if ($("remind")) $("remind").onclick = () => calendarFile(league);
  if ($("until")) countTo(league.drafts_at);
  if ($("invite")) $("invite").onclick = () => inviteSheet(league);
  const act = (fn, args) => async () => { await q(sb.rpc(fn, args)); search = ""; render(); };
  if ($("listed")) $("listed").onchange = async (e) => {
    try { await q(sb.rpc("set_listed", { p_league: id, p_on: e.target.checked })); } catch (err) { e.target.checked = !e.target.checked; say(err.message); }
  };
  onSubmit("join", (v) => act("join_league", { p_league: id, p_team: v.team })());
  onSubmit("bot", (v) => act("add_bots", { p_league: id, p_count: v.count ? Number(v.count) : null })());
  onSubmit("unbot", act("remove_bots", { p_league: id }));
  onSubmit("pace", async (v) => { await setPace(id, v.pace); render(); });
  onSubmit("start", act("start_draft", { p_league: id }));
  // Refresh while waiting on other people, without wiping anything being typed.
  render.later();
}

// Computers with room to spare show standings beside the matchup.
const sidebar = matchMedia("(min-width:1180px)");
sidebar.addEventListener("change", () => { if (place(location.hash.slice(1)).tab === "matchup" && !document.body.classList.contains("drafting")) render(); });

async function render() {
  clearTimeout(timer);
  clearInterval(draft.tick);
  const me = ++run, hash = location.hash.slice(1) || "home";
  if (!sb) { $("app").innerHTML = `<section><h2>Almost there</h2><p>Add your Supabase URL and publishable key to <code>config.js</code>. The README has the steps.</p></section>`; return; }
  if (!(hash in AUTH) && !hash.includes("=")) lastPage = hash;
  trailAdd(hash);
  paintShell(hash);
  refreshShell(hash);
  countVisit(hash).catch(() => {});
  const { league: inside } = place(hash);
  if (inside && !hurt.at) leagueFirst(inside).catch(() => {}); // the first page asks for its league while the injury list loads
  await hurtReady();
  if (me !== run) return;
  const { tab } = place(hash);
  if (tab !== "matchup") $("aside").hidden = true;
  if (!hash.startsWith("league-") && hash !== "mock") leaveDraft();
  const [head, id, a, b] = hash.split("/");
  const mine = (view) => (user ? view() : authView("signin")); // pages that need an account
  try {
    if (isManager() && GAME_ONLY.test(hash)) location.replace("#home");
    else if (isManager() && MANAGER_PAGES[hash]) await MANAGER_PAGES[hash](me);
    else if (head === "manage-league" && isManager()) await leagueDesk(id, me);
    else if (hash in AUTH) { if (user && hash !== "newpassword") location.hash = lastPage; else authView(hash); }
    else if (hash === "help") helpView();
    else if (hash === "privacy") privacyView();
    else if (hash === "fair-play") fairPlayView();
    else if (hash === "reports") await mine(() => reportsView(me));
    else if (head === "owner") await mine(() => ownerView(Number(id), me));
    else if (head === "rules") await mine(() => rulesView(id, a || "", me));
    else if (hash === "practice-games") practiceGames();
    else if (hash === "mock") await mockView(me);
    else if (hash === "practice") await practiceView(me);
    else if (hash === "practice-takeover") await marchPracticeView(me);
    else if (hash === "start") await (user ? startView(me) : authView("signup"));
    else if (head === "collection") await (id ? collectionView(id, me) : mine(() => collectionView("", me)));
    else if (hash === "account") await mine(() => accountView(me));
    else if (head === "team") await mine(() => teamView(id, me));
    else if (head === "match" || head === "clash") await leagueView(id, me, Number(a), b);
    else if (hash.startsWith("league-")) await leagueView(hash.slice(7), me);
    else if (head === "plan") await mine(() => planView(id, me));
    else if (tab === "team") await mine(() => squadView(id, me));
    else if (tab === "players") await playersView(id, me);
    else if (tab === "table") await tableView(id, me, a, b);
    else if (tab === "trades") await tradesView(id, a, me);
    else if (tab === "chat") await mine(() => chatView(id, me));
    else if (tab === "recap") await recapView(id, a === undefined ? NaN : Number(a), me);
    else if (hash.startsWith("player-")) await playerView(Number(hash.slice(7)), me);
    else if (hash in MODES) await lobby(hash, me);
    else await homeView(me);
  } catch (err) { if (me === run) say(err.message); }
  if (me === run) { navShow(); quickAhead(); }
}
render.later = () => { timer = setTimeout(() => (document.activeElement?.tagName === "INPUT" || $("sheet") ? render.later() : render()), 8000); };

addEventListener("hashchange", (e) => {
  say("");
  $("sheet")?.close();
  navStart();
  const { tab } = place(location.hash.slice(1));
  if (tab !== "players") carry.drop = null;
  if (tab !== "trades") carry.trade = null;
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
  if (changed) quickFor(user?.id || "");
  if (changed) Object.assign(shell, { mine: null, cards: null, busy: null, offers: [], unread: new Map(), at: 0 });
  if (user) setTimeout(() => { afterSignIn(); stillHere(); findManager(); }, 0);
  if (changed) setTimeout(render, 0);
});
user = lastUser();
quickLoad(user?.id || "");
render();
// If the first page never arrives, say so instead of loading forever.
setTimeout(() => {
  if (!$("loading")) return;
  $("app").innerHTML = `<section><h2>This is taking too long</h2><p>Heave can't reach its server. Check your connection and try again. If you have Heave open in other tabs, close them first.</p><button id="again">Try again</button></section>`;
  $("again").onclick = () => location.reload();
}, 8000);
