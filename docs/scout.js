// The Players tab: finding a free agent, a scouting report on anyone, and adding them. The numbers come from supabase/scout.sql.
const BOARD = { // column: [name, short name, what it means]
  proj: ["Projected", "PROJ", "Fantasy points a game we expect"], fp5: ["Last 5 games", "L5", "Fantasy points a game over the last 5"], fp: ["Season average", "AVG", "Fantasy points a game this season"],
  out_now: ["Rest of this week", "WEEK", "Fantasy points we expect over the games left this week"], out_next: ["Next week", "NEXT", "Fantasy points we expect next week"],
  heat: ["Heating up", "TREND", "Last 5 games next to the season average"], mins: ["Minutes", "MIN", "Minutes a game"], role: ["Minutes going up", "MIN +/-", "Minutes over the last 5 games next to the season average"],
  pts: ["Points", "PTS", "Points a game"], reb: ["Rebounds", "REB", "Rebounds a game"], ast: ["Assists", "AST", "Assists a game"], stl: ["Steals", "STL", "Steals a game"], blk: ["Blocks", "BLK", "Blocks a game"],
  tpm: ["Threes", "3PM", "Three-pointers made a game"], tov: ["Turnovers", "TO", "Turnovers a game"], fg_pct: ["Shooting", "FG%", "Share of shots made"], best: ["Best game", "BEST", "Most fantasy points in a game"], worst: ["Worst game", "WORST", "Fewest fantasy points in a game"],
};
const LOWER = ["tov"];
const ONLY = {
  all: ["Everyone"], fit: ["Played in their team's last game", (q) => q.eq("missed", 0).gt("games", 0)], soon: ["Plays tomorrow", (q) => q.eq("next_on", plusDays(1))], hot: ["Hot", (q) => q.eq("form", "Hot")],
  more: ["Getting more minutes", (q) => q.gte("role", 3)], soft: ["Good matchup next", (q) => q.gte("next_ease", GOOD)],
  ...Object.fromEntries(["Scorer", "Rebounder", "Playmaker", "Ball hawk", "Shot blocker", "All-around"].map((s) => [s, [s === "All-around" ? "All-around players" : s + "s", (q) => q.eq("style", s)]])),
};
const GOOD = 1.04, TOUGH = 0.94;
const etToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const plusDays = (n) => new Date(day(etToday()) + n * 864e5).toISOString().slice(0, 10);
// A pickup counts from tomorrow, so on a Sunday the first week they can help is next week.
// Before a league's first week, only the games in that week count, so this week is skipped the same way.
let early = false;
const setEarly = (league) => { early = league.mode !== "takeover" && league.starts_on > etToday() && new Date(day(etToday())).getUTCDay() !== 0; };
const weekWords = () => (early || new Date(day(etToday())).getUTCDay() === 0 ? ["next week", "the week after"] : ["this week", "next week"]);
const one = (x) => (x == null ? "-" : Number(x).toFixed(1));
const signed = (x) => (x == null ? "-" : `${x > 0 ? "+" : ""}${Number(x).toFixed(1)}`);
const shown = (p, k) => (k === "heat" || k === "role" ? signed(p[k]) : k === "fg_pct" && p[k] != null ? `${Math.round(p[k])}%` : one(p[k]));
const kind = (p) => ({ G: "guards", B: "forwards and centers" })[p.grp] || "players with no listed position";
const placed = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
const easeTag = (ease) => (ease == null ? "" : ease >= GOOD ? ` <em class="ease good">Good matchup</em>` : ease <= TOUGH ? ` <em class="ease tough">Tough matchup</em>` : "");
const dayWord = (d) => (d === etToday() ? "today" : d === plusDays(1) ? "tomorrow" : new Date(day(d)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }));
const versus = (site, opponent) => `${site === "away" ? "at" : "vs"} ${esc(opponent)}`;
const nextGame = (p) => (p.early ? "" : p.next_on ? `Next: ${dayWord(p.next_on)} ${versus(p.next_site, p.next_opp)}` : "No games scheduled soon");
const away = (p) => (!p.games ? "Hasn't played this season" : p.missed ? `Missed ${p.missed === 1 ? "the last game" : `the last ${p.missed} games`}` : "");

const browse = { scale: 1, league: "", text: "", pos: "all", sort: "proj", down: true, only: "all", free: true, limit: 30, table: false };
try { browse.table = localStorage.getItem("players-table") === "1"; } catch { /* private browsing */ }

// Reasons to add someone, and reasons not to, in plain words.
function scoutNotes(p) {
  const good = [], bad = [], [now] = weekWords(), who = kind(p), foes = p.grp ? who : "players";
  if (!p.games) return { good, bad: ["Hasn't played this season."] };
  if (p.missed) bad.push(`Didn't play in their team's last ${p.missed === 1 ? "game" : `${p.missed} games`}. Look for injury news before you add them.`);
  if (p.games < 5) bad.push(`Only ${count(p.games, "game")} so far, so these numbers could change a lot.`);
  else {
    if (p.heat >= 3 * browse.scale) good.push(`On a run: ${one(p.fp5)} fantasy points a game over the last 5, up from ${one(p.fp)} for the season.`);
    if (p.heat <= -3 * browse.scale) bad.push(`Cooling off: ${one(p.fp5)} fantasy points a game over the last 5, down from ${one(p.fp)} for the season.`);
    if (p.role >= 3) good.push(`Playing more: ${Math.round(p.mins5)} minutes a game lately, up from ${Math.round(p.mins)}.`);
    if (p.role <= -3) bad.push(`Playing less: ${Math.round(p.mins5)} minutes a game lately, down from ${Math.round(p.mins)}.`);
  }
  if (!p.left_now) bad.push(`No more games ${now}.`);
  else if (p.left_now >= 3) good.push(`A busy schedule: ${p.left_now} games ${now === "this week" ? "left this week" : now}.`);
  if (p.next_ease >= GOOD) good.push(`Good matchup next: ${foes} score ${Math.round((p.next_ease - 1) * 100)}% more than usual against ${esc(p.next_opp)}.`);
  if (p.next_ease != null && p.next_ease <= TOUGH) bad.push(`Tough matchup next: ${foes} score ${Math.round((1 - p.next_ease) * 100)}% less than usual against ${esc(p.next_opp)}.`);
  const top = [["scoring", p.better_pts], ["rebounding", p.better_reb], ["passing", p.better_ast], ["steals and blocks", p.better_stocks]].sort((a, b) => b[1] - a[1])[0];
  if (top[1] >= 85) good.push(`Better than ${Math.min(99, top[1])}% of ${who} at ${top[0]}.`);
  if (p.regular && p.mins < 18) bad.push(`Only plays ${Math.round(p.mins)} minutes a game.`);
  return { good, bad };
}
// How a swap would change your team, in a sentence or two.
function swapWords(p, mine) {
  const d = Number(p.proj) - Number(mine.proj), a = esc(lastName(p.name)), b = esc(lastName(mine.name)), g = p.left_now - mine.left_now, [now] = weekWords();
  const first = Math.abs(d) < browse.scale ? `<b>${a}</b> and <b>${b}</b> project about the same.` : `<b>${a}</b> projects for <b>${Math.abs(d).toFixed(1)} ${d > 0 ? "more" : "fewer"}</b> fantasy points a game than <b>${b}</b>.`;
  return `${first}${g ? ` ${a} has ${Math.abs(g)} ${g > 0 ? "more" : "fewer"} ${Math.abs(g) === 1 ? "game" : "games"} ${now}.` : ""}${p.missed ? ` But ${a} missed ${p.missed === 1 ? "the last game" : `the last ${p.missed} games`}.` : ""}`;
}
const sideBySide = (p, m) => {
  const [now, next] = weekWords(), rows = [["proj"], ["fp5"], ["fp"], ["mins"], ["pts"], ["reb"], ["ast"], ["stl"], ["blk"], ["tpm"], ["tov"], ["fg_pct"], ["left_now", `Games ${now === "this week" ? "left this week" : now}`], ...(early ? [] : [["left_next", `Games ${next}`]])];
  return `<table class="stacked"><tr><th></th><th>${esc(lastName(p.name))}</th><th>${esc(lastName(m.name))}</th></tr>${rows.map(([k, name]) => {
    const a = p[k] == null ? null : Number(p[k]), b = m[k] == null ? null : Number(m[k]), win = a === null || b === null || a === b ? 0 : (a > b) === !LOWER.includes(k) ? 1 : 2, text = (x) => (k.startsWith("left") ? x[k] : shown(x, k));
    return `<tr><td>${name || BOARD[k][0]}</td><td${win === 1 ? ' class="win"' : ""}>${text(p)}</td><td${win === 2 ? ' class="win"' : ""}>${text(m)}</td></tr>`;
  }).join("")}</table>`;
};

// The last 10 games as bars, with the season average as a line. Tap or point at a bar to read it.
function gameBars(p, games) {
  if (!games.length) return "";
  const list = games.slice(0, 10).reverse(), top = Math.max(...list.map((g) => Number(g.fp)), Number(p.fp) || 0, 1), high = (x) => Math.max(1.5, (Math.max(0, Number(x)) / top) * 100);
  const best = list.reduce((a, g) => (Number(g.fp) > Number(a.fp) ? g : a));
  return `<h3>Last ${list.length === 1 ? "game" : `${list.length} games`}</h3><div class="bars" role="group" aria-label="Fantasy points in each game, oldest first">
    ${list.map((g, i) => `<button type="button" data-game="${i}" aria-label="${esc(barWords(g))}"><i style="height:${high(g.fp).toFixed(1)}%">${g === best || i === list.length - 1 ? `<b>${Math.round(g.fp)}</b>` : ""}</i></button>`).join("")}
    ${p.fp == null ? "" : `<span class="avg" style="bottom:${high(p.fp).toFixed(1)}%"></span>`}</div><p class="readout" role="status">${esc(barWords(list.at(-1)))}</p>${p.fp == null ? "" : `<p class="key"><span></span>Season average, ${one(p.fp)}</p>`}`;
}
const barWords = (g) => `${shortDate(day(g.game_date))}${g.opponent ? ` ${g.site === "away" ? "at" : "vs"} ${g.opponent}` : ""}: ${Number(g.fp).toFixed(1)} fantasy points${g.minutes == null ? "" : ` in ${count(g.minutes, "minute")}`} (${count(g.pts, "point")}, ${count(g.reb, "rebound")}, ${count(g.ast, "assist")})`;

// Everything we know about one player. `o` says what this person can do about it.
async function scoutReport(p, o) {
  const me = run, id = Number(p.id);
  const [games, ahead, was] = await Promise.all([
    q(sb.from("game_stats").select("*").eq("player_id", id).lt("game_date", etToday()).order("game_date", { ascending: false }).order("game_id", { ascending: false }).limit(10)),
    q(sb.from("team_games").select("*").eq("team", p.team).gte("game_date", etToday()).order("game_date").limit(6)),
    q(sb.from("roster_spots").select("team_id, to_date, left_at").eq("league_id", o.league.id).eq("player_id", id).not("to_date", "is", null).order("to_date", { ascending: false }).limit(1)),
    loadSigns([id]),
  ]);
  if (o.league.scoring) for (const g of games) g.fp = pointsIn(o.league, g);
  const eases = ahead.length ? await q(sb.from("matchups").select("*").in("team", [...new Set(ahead.map((g) => g.opponent))])) : [];
  if (me !== run) return;
  const ease = (g) => { const x = eases.filter((e) => e.team === g.opponent && (!p.grp || e.grp === p.grp)); return x.length ? x.reduce((n, e) => n + Number(e.ease), 0) / x.length : null; };
  const { good, bad } = scoutNotes(p), others = o.mine.filter((m) => Number(m.id) !== id), rival = others.find((m) => Number(m.id) === carry.drop) || others[0];
  const holder = o.owner.get(id), yours = holder && holder === o.myTeam, before = was[0] && o.teams.find((t) => t.id === was[0].team_id);
  const up = !holder && rival && !p.missed && hurtNow(id)?.status !== "out" && p.games >= 5 ? Number(p.proj) - Number(others[0].proj) : 0;
  const meter = (label, n) => (n == null ? "" : `<li><span>${label}</span><i><b style="width:${Math.max(2, n)}%"></b></i><small>${n >= 50 ? `Top ${Math.max(1, 100 - n)}%` : `Bottom ${Math.max(1, n)}%`}</small></li>`);
  const tiles = [["Projected", one(p.proj)], ["Last 5", one(p.fp5)], ["Average", one(p.fp)], ["Minutes", p.mins == null ? "-" : Math.round(p.mins)], ["Points", one(p.pts)], ["Rebounds", one(p.reb)], ["Assists", one(p.ast)], ["Steals + blocks", one(p.stocks)], ["Threes", one(p.tpm)], ["Shooting", shown(p, "fg_pct")], ["Best game", one(p.best)], ["Worst game", one(p.worst)]];
  const facts = [p.spot_rank && `${placed(p.spot_rank)} of all ${kind(p)} in projected points`, p.mins_rank && `${placed(p.mins_rank)} in minutes for ${esc(p.team)}`, p.height && `${Math.floor(p.height / 12)}'${p.height % 12}" tall`].filter(Boolean);
  const buttons = yours ? rosterButtons(o.league.id) : holder ? (o.adding ? `<a class="btn" href="#trades/${o.league.id}/${holder.id}">Trade for ${esc(lastName(p.name))}</a>` : "") : o.adding ? `<button type="button" id="report-add"${o.left ? "" : " disabled"}>${o.waits.has(id) ? "Claim" : "Add"} ${esc(lastName(p.name))}</button>` : "";
  const box = openSheet(p.name, `<div class="hero">${cardSpot(p, o.colors)}<div><h2>${esc(p.name)}</h2><p class="dim">${[esc(p.team), esc(spotName(p.position)), p.style].filter(Boolean).join(" &middot; ")}${formTag(p)}</p>${hurtLine(id)}</div></div>${signBig(id, p.team)}
  ${up >= 3 * browse.scale ? `<p class="verdict">Would help your team</p>` : ""}
  ${holder ? `<p>${yours ? "On your team." : `On <b>${esc(holder.name)}</b>.`}</p>` : before ? `<p class="dim">Dropped by ${esc(before.name)} on ${was[0].left_at ? new Date(was[0].left_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : shortDate(day(was[0].to_date) - 864e5)}.</p>` : ""}
  ${good.length || bad.length ? `<ul class="why">${good.map((x) => `<li class="yes">${x}</li>`).join("")}${bad.map((x) => `<li class="no">${x}</li>`).join("")}</ul>` : ""}
  ${buttons ? `<div class="sheet-buttons">${buttons}</div>${!holder && o.adding && !o.left ? `<p class="dim">${o.adds ? `You've used all ${o.adds} adds this week.` : "This league doesn't have adds."}${o.fresh ? ` You get ${o.fresh}${o.adds ? " more" : ""} on Monday.` : ""}</p>` : ""}` : ""}
  <div class="tiles">${tiles.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join("")}</div>
  ${gameBars(p, games)}
  ${ahead.length ? `<h3>Coming up</h3><ul class="ahead">${ahead.map((g) => { const e = ease(g); return `<li><span><b>${shortDate(day(g.game_date))}</b> ${dayWord(g.game_date)}</span><span>${versus(g.site, g.opponent)}</span>${easeTag(e) || `<em class="ease">${e == null ? "" : "Average"}</em>`}</li>`; }).join("")}</ul>` : ""}
  ${p.regular ? `<h3>Next to other ${kind(p)}</h3><ul class="meters">${meter("Scoring", p.better_pts)}${meter("Rebounds", p.better_reb)}${meter("Passing", p.better_ast)}${meter("Steals, blocks", p.better_stocks)}${meter("Shooting", p.better_shot)}${meter("Minutes", p.better_mins)}</ul>` : ""}
  ${facts.length ? `<p class="dim">${facts.join(". ")}.</p>` : ""}
  ${rival ? `<h3>Next to your team</h3><label class="sorter">Compare with <select id="rival">${others.map((m) => `<option value="${Number(m.id)}"${m === rival ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label><div id="versus"></div>` : ""}
  <p class="plain-links"><a href="#player-${id}">Full season and game log</a></p>`);
  peekCard(box, p);
  const compare = () => { const m = others.find((x) => Number(x.id) === Number($("rival").value)); $("versus").innerHTML = `<p>${swapWords(p, m)}</p>${sideBySide(p, m)}`; return m; };
  if (rival) { compare(); $("rival").onchange = compare; }
  const list = games.slice().reverse(), read = (e) => { const b = e.target.closest("[data-game]"); if (b) box.querySelector(".readout").textContent = barWords(list[b.dataset.game]); };
  for (const type of ["pointerover", "focusin", "click"]) box.addEventListener(type, read);
  box.addEventListener("click", (e) => {
    const go = e.target.closest("[data-carry]");
    if (go) carry[go.dataset.carry] = id;
    if (e.target.closest("#report-add")) { const pick = Number($("rival")?.value); box.close(); return addSheet(p, o, pick); }
    if (e.target.closest("a")) box.close();
  });
}

// Choosing who to drop.
function addSheet(add, o, pick = carry.drop) {
  const [now] = weekWords(), until = o.waits.get(Number(add.id)), verb = until ? "Claim" : "Add";
  const box = openSheet(`${verb} ${add.name}`, `<h2>${verb} ${esc(add.name)}</h2>${until ? `<p>They were just dropped, so other teams can ask for them too. The team that has waited longest since its last claim gets them ${whenNext(until)}.</p>` : ""}<p>Who are you dropping?</p><form id="swap">${o.room > 0 ? `<label class="choice"><input type="radio" name="drop" value="0" checked required><span>Nobody<small>You have room for ${o.room} more</small></span></label>` : ""}${o.mine.filter((p) => !o.stuck.has(Number(p.id))).map((p) =>
    `<label class="choice"><input type="radio" name="drop" value="${Number(p.id)}"${Number(p.id) === pick ? " checked" : ""} required>${badge(p, o.colors)}<span>${esc(p.name)}${formTag(p)}${hurtTag(p.id)}<small>${o.where(p)}</small><small>${away(p) || `${count(p.left_now, "game")} ${now === "this week" ? "left this week" : now}`}</small></span><b>${one(p.proj)}</b></label>`).join("")}
    <div class="settle"><p id="swap-words" role="status" hidden></p><p class="note bad" role="alert" hidden></p><button>${until ? "Put in the claim" : o.room > 0 ? "Add" : "Add and drop"}</button></div></form>`);
  const form = $("swap"), chosen = () => o.mine.find((p) => Number(p.id) === Number(form.elements.drop.value));
  const words = () => { const out = chosen(); $("swap-words").hidden = !out; if (out) $("swap-words").innerHTML = `${o.lost(out) ? `<b class="hot">${esc(o.lost(out))}</b> ` : ""}${swapWords(add, out)}`; };
  form.onchange = words; words();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = chosen(), go = form.querySelector("button");
    go.disabled = true;
    try {
      await q(sb.rpc(until ? "claim_player" : "add_drop", { p_league: o.league.id, p_add: Number(add.id), p_drop: out ? Number(out.id) : null }));
      carry.drop = null; box.close(); if (o.done) await o.done(); else location.hash = "squad/" + o.league.id;
      setTimeout(() => say(until ? `Your claim for ${add.name} is in.` : `You added ${add.name}${out ? ` and dropped ${out.name}` : ""}.`), 300);
    } catch (err) { go.disabled = false; const note = form.querySelector(".bad"); note.textContent = err.message; note.hidden = false; }
  };
}

async function playersView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  if (league.status !== "active") { location.hash = "league-" + id; return; }
  const myTeam = teams.find((t) => t.user_id === user?.id), march = league.mode === "takeover", over = !march && etToday() >= lastDayOf(league), adding = !!myTeam && !march && !over;
  setEarly(league);
  browse.scale = scaleOf(league);
  if (browse.league !== id) Object.assign(browse, { league: id, text: "", pos: "all", sort: "proj", down: true, only: "all", free: adding, limit: 30 });
  if (carry.drop) browse.free = true;
  const owner = new Map(spots.map((s) => [Number(s.player_id), teams.find((t) => t.id === s.team_id)])), board = () => scoutingOf(league);
  const free = (query) => (spots.length ? query.not("id", "in", `(${[...owner.keys()].join(",")})`) : query);
  let [bracket, used, mine] = await Promise.all([
    march ? q(sb.from("tourney_teams").select("*")) : [],
    adding ? q(sb.rpc("moves_this_week", { p_team: myTeam.id })) : 0,
    adding ? q(board().in("id", spots.filter((s) => s.team_id === myTeam.id).map((s) => s.player_id)).order("proj")) : [],
  ]);
  const lock = !!league.lock_in && adding, adds = addsOf(league), fresh = addsOf(league, nextMonday());
  // Players someone just dropped wait a day for claims. Locked in players can't be dropped, and one on IR doesn't take up room.
  const [waiting, claims, locks, standing, captains] = lock ? await Promise.all([
    q(sb.from("on_claims").select("*").eq("league_id", id)), claimList(myTeam.id),
    q(sb.from("locks").select("player_id").eq("team_id", myTeam.id).eq("week", mondayOf(etToday()))),
    q(sb.rpc("spots_now", { p_league: id })), q(sb.from("captains").select("week, player_id").eq("team_id", myTeam.id).lte("week", mondayOf(etToday())).order("week", { ascending: false }).limit(1)),
  ]) : [[], [], [], [], []];
  // Pickups can play the same day here, so a game later today counts too. The scouting numbers start tomorrow.
  const tonight = lock && !early && weekWords()[0] === "this week" ? await loadToday() : new Map();
  const withToday = (list) => list.map((p) => {
    if (early) return { ...p, early, left_now: p.left_next, out_now: p.out_next, out_next: null, next_on: null, next_ease: null };
    const g = tonight.get(p.team);
    return !g || g.state || !(new Date(g.starts_at) > Date.now()) ? p : { ...p, left_now: p.left_now + 1, out_now: Number(p.out_now || 0) + Number(p.proj), next_on: etToday(), next_opp: g.opponent, next_site: g.site, next_ease: null };
  });
  mine = withToday(mine);
  const waits = new Map(waiting.map((x) => [Number(x.player_id), x.until])), held = spots.filter((s) => s.team_id === myTeam?.id);
  const stuck = new Set([...locks.map((x) => Number(x.player_id)), ...held.filter((s) => s.ir).map((s) => Number(s.player_id))]);
  // What dropping a starter who has already played costs.
  const lost = (p) => pointsLost(standing, [Number(p.id)], () => p.name, (x) => (x === Number(captains[0]?.player_id) ? 1.5 : 1));
  const room = lock ? league.roster_size - held.filter((s) => !s.ir).length : 0;
  const left = Math.max(0, adds - used), seeds = new Map(bracket.map((t) => [t.team, t])), [now, next] = weekWords();
  // Before the first week, the numbers for next week stand in for this week, and there are none for the week after.
  const column = (k) => (early && k === "out_now" ? "out_next" : k), has = (k) => !(march && k.startsWith("out")) && !(early && k === "out_next");
  // Four different reasons to add someone, and the best free agent for each. Lock-In leagues have the game plan for that.
  const bar = mine.length ? Number(mine[Math.min(2, mine.length - 1)].proj) * 0.7 : 0;
  const ideas = !adding || lock ? [] : [["Best long term", "proj", (p) => `${one(p.proj)} projected`], [`Best ${now === "this week" ? "this week" : "for next week"}`, "out_now", (p) => `${count(p.left_now, "game")}, about ${Math.round(p.out_now)} points`],
    ["On a run", "heat", (p) => `${signed(p.heat)} a game lately`], ["Playing more", "role", (p) => `${signed(p.role)} minutes lately`]];
  const found = await Promise.all(ideas.map(([, k]) => q(free(board()).eq("missed", 0).gte("games", 5).gte("proj", bar).gt(column(k), 0).order(column(k), { ascending: false }).order("id").limit(4))));
  if (tonight.size || early) found.forEach((x, i) => { found[i] = withToday(x); });
  const taken = new Set(), shelf = ideas.map(([title, , words], i) => { const p = found[i].find((x) => !taken.has(x.id) && hurtNow(x.id)?.status !== "out"); if (p) taken.add(p.id); return p && { title, p, words: words(p) }; }).filter(Boolean);
  let rows = [], colors = new Map(), asked = 0;
  const load = async () => {
    const turn = ++asked, text = browse.text.replace(/[\\"%*]/g, " ").trim();
    let query = board().order(column(browse.sort), { ascending: !browse.down, nullsFirst: false }).order("id").limit(browse.limit);
    if (march) query = query.eq("in_tournament", true);
    if (browse.free) query = free(query);
    if (browse.pos !== "all") query = query.in("position", POSITIONS[browse.pos][1]);
    if (ONLY[browse.only][1]) query = ONLY[browse.only][1](query);
    if (["fg_pct", "tov", "worst"].includes(browse.sort)) query = query.eq("regular", true); // someone with one shot isn't the best shooter
    if (text) query = query.or(`name.ilike."%${text}%",team.ilike."%${text}%"`);
    const list = await q(query), more = await teamColors([...list, ...mine, ...shelf.map((x) => x.p)]);
    await loadSigns(list.map((p) => p.id));
    if (turn !== asked || me !== run) return false;
    rows = withToday(list); colors = more;
    return true;
  };
  const where = (p) => [esc(p.team), esc(spotName(p.position)), p.style === "All-around" ? "" : p.style, seeds.get(p.team)?.seed ? `${Number(seeds.get(p.team).seed)} seed` : "", seeds.get(p.team)?.out_on ? "Knocked out" : ""].filter(Boolean).join(" &middot; ");
  const end = (p) => {
    const t = owner.get(Number(p.id));
    return t ? (t === myTeam ? `<a class="own" href="#squad/${id}">Yours</a>` : adding ? `<a class="own" href="#trades/${id}/${t.id}">Trade</a>` : "") : adding ? `<button type="button" data-add="${Number(p.id)}"${left ? "" : " disabled"} aria-label="${waits.has(Number(p.id)) ? "Claim" : "Add"} ${esc(p.name)}">${waits.has(Number(p.id)) ? "Claim" : "Add"}</button>` : "";
  };
  const holds = (p) => { const t = owner.get(Number(p.id)); return t ? `<small><b>${esc(t.name)}</b></small>` : march || browse.free ? "" : `<small>Free agent</small>`; };
  const cards = () => `<ul class="people scouts">${rows.map((p) => `<li>${playerLink(p, p.id, colors, `${formTag(p)}<small>${where(p)}</small>${signLine(p.id)}${holds(p)}${away(p) ? `<small class="warn">${away(p)}</small>` : ""}`)}
    <strong>${shown(p, browse.sort)}<small>${BOARD[browse.sort][1].toLowerCase()}</small></strong>${end(p)}${march ? "" : `<p>${[`${count(p.left_now, "game")} ${now === "this week" ? "left this week" : now}`, nextGame(p)].filter(Boolean).join(" &middot; ")}${easeTag(p.next_ease)}</p>`}<dl>${["mins", "pts", "reb", "ast", "stl", "blk"].map((k) => `<div><dt>${BOARD[k][1]}</dt><dd>${one(p[k])}</dd></div>`).join("")}</dl></li>`).join("") || `<li class="dim">No players match.</li>`}</ul>`;
  const grid = () => `<div class="scroll board"><table><tr><th>Player</th>${adding ? "<th></th>" : ""}${march ? "" : `<th title="Games ${now === "this week" ? "left this week" : now}">GMS</th>`}${Object.entries(BOARD).filter(([k]) => has(k)).map(([k, v]) => `<th aria-sort="${browse.sort === k ? (browse.down ? "descending" : "ascending") : "none"}"><button type="button" data-sort="${k}" title="${v[2]}">${v[1]}${browse.sort === k ? (browse.down ? " &darr;" : " &uarr;") : ""}</button></th>`).join("")}</tr>
    ${rows.map((p) => `<tr><td>${playerLink(p, p.id, colors, `${formTag(p)}<small>${where(p)}</small>${holds(p)}${away(p) ? `<small class="warn">${away(p)}</small>` : ""}`)}</td>${adding ? `<td>${end(p)}</td>` : ""}${march ? "" : `<td>${p.left_now}</td>`}${Object.keys(BOARD).filter((k) => has(k)).map((k) => `<td${k === browse.sort ? ' class="by"' : ""}>${shown(p, k)}</td>`).join("")}</tr>`).join("")}</table></div>${rows.length ? "" : `<p class="dim">No players match.</p>`}`;
  if (!(await load())) return;

  const dropping = mine.find((p) => Number(p.id) === carry.drop), o = { league, teams, mine, myTeam, owner, adding, left, adds, fresh, waits, stuck, room, lost, where, get colors() { return colors; } };
  $("app").innerHTML = `<h1 class="small">Players</h1>
  ${dropping ? `<p class="tip">Pick who replaces <b>${esc(dropping.name)}</b>. <button type="button" class="link" id="keep">Cancel</button></p>` : ""}
  ${over ? `<p class="dim">The season is over, so nobody can be added or dropped.</p>` : ""}${adding ? `<p class="dim">${early ? `Your first week starts ${shortDate(day(league.starts_on))}. ` : ""}${adds ? `${left} of ${adds} adds left this week.` : `No adds this week${fresh ? `. You get ${fresh} on Monday` : ", because this league keeps the teams it drafted"}.`} ${!adds ? "" : lock ? `New players can start right away.${room > 0 ? ` You have room for ${room} more.` : ""}` : league.lineup ? "You can start a new player the next day." : "A new player starts counting the next day."}</p>` : march ? `<p class="dim">Everyone in the tournament. You get new players by winning a weekend.</p>` : ""}
  ${lock ? `<p class="plain-links"><a href="#plan/${id}">See if your game plan has a pickup</a></p>` : ""}${claimBox(claims, lock && room < 1)}${shelf.length ? `<h2 class="part">Worth a look</h2><div class="shelf">${shelf.map(({ title, p, words }) => `<button type="button" data-look="${Number(p.id)}"><small>${title}</small>${badge(p, colors)}<b>${esc(p.name)}${hurtTag(p.id)}</b><span>${[esc(p.team), esc(spotName(p.position))].filter(Boolean).join(" &middot; ")}</span><strong>${words}</strong></button>`).join("")}</div>` : ""}
  <div class="finder"><input id="seek" type="search" placeholder="Search players or schools" aria-label="Search players or schools" value="${esc(browse.text)}" autocomplete="off">
  <div class="chips">${march ? "" : `<button type="button" class="chip" data-free>Free agents only</button>`}${Object.entries(POSITIONS).map(([k, v]) => `<button type="button" class="chip" data-pos="${k}">${v[0]}</button>`).join("")}</div>
  <div class="sorts"><label>Sort by <select id="sort">${Object.entries(BOARD).filter(([k]) => has(k)).map(([k, v]) => `<option value="${k}">${k === "out_now" && now !== "this week" ? "Next week" : k === "out_next" && now !== "this week" ? "The week after" : v[0]}</option>`).join("")}</select></label>
  <label>Show <select id="only">${Object.entries(ONLY).filter(([k]) => !march || !["soon", "soft"].includes(k)).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join("")}</select></label>
  <div class="segment" role="group" aria-label="Layout"><button type="button" data-table="">List</button><button type="button" data-table="1">Stats</button></div></div></div>
  <div id="people"></div><button type="button" class="plain" id="more">Show more</button>
  <details class="fold help"><summary>What do these numbers mean?</summary><ul>
    <li><b>Projected</b> is the fantasy points we expect in one game. It mixes the season average with the last 5 games.</li>
    ${march ? "" : `<li><b>Rest of this week</b> adds up every game they have left, so a good player with 3 games can beat a great one with 1. ${lock ? "Only one game from each starter counts, but more games means more chances at a big one." : "Your first 10 starts of the week count."}</li>`}
    <li><b>Minutes</b> are the best early clue. A player getting more of them usually scores more soon after.</li>
    <li><b>Good matchup</b> means players at that position score more than usual against the next opponent.</li>
    <li><b>Hot</b> and <b>Cold</b> compare the last 3 games with the season.</li>
    <li><b>Missed games</b> can mean an injury, so check the news first.</li>
    <li><b>Out</b> and <b>Questionable</b> are injuries we know about. We add them by hand, so some will be missing. <b>Inactive</b> means they missed their team's last two games.</li></ul></details>`;
  const paint = () => {
    $("people").innerHTML = browse.table ? grid() : cards();
    $("more").hidden = rows.length < browse.limit;
    $("sort").value = browse.sort; $("only").value = browse.only;
    const mark = (all, on) => document.querySelectorAll(all).forEach((b) => { b.classList.toggle("on", on(b)); b.setAttribute("aria-pressed", String(on(b))); });
    mark(".chip[data-pos]", (b) => b.dataset.pos === browse.pos); mark(".chip[data-free]", () => browse.free); mark("[data-table]", (b) => !!b.dataset.table === browse.table);
  };
  const again = (change) => { Object.assign(browse, { limit: 30 }, change); load().then((ok) => ok && paint(), (err) => say(err.message)); };
  paint();
  if ($("keep")) $("keep").onclick = () => { carry.drop = null; $("keep").parentElement.remove(); };
  $("seek").oninput = (e) => { const text = e.target.value.trim(); clearTimeout(browse.typing); browse.typing = setTimeout(() => again({ text }), 250); };
  $("sort").onchange = (e) => again({ sort: e.target.value, down: !LOWER.includes(e.target.value) });
  $("only").onchange = (e) => again({ only: e.target.value });
  $("more").onclick = () => again({ limit: browse.limit + 30 });
  document.querySelector(".finder").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("table" in b.dataset) { browse.table = !!b.dataset.table; try { localStorage.setItem("players-table", b.dataset.table); } catch { /* private browsing */ } return paint(); }
    again(b.dataset.pos ? { pos: b.dataset.pos } : { free: !browse.free });
  };
  const report = (p) => scoutReport(p, o).catch((err) => say(err.message));
  if (shelf.length) document.querySelector(".shelf").onclick = (e) => { const b = e.target.closest("[data-look]"); if (b) report(shelf.find((x) => Number(x.p.id) === Number(b.dataset.look)).p); };
  $("people").onclick = (e) => {
    const sort = e.target.closest("[data-sort]")?.dataset.sort, link = e.target.closest("a.player"), add = rows.find((p) => Number(p.id) === Number(e.target.closest("[data-add]")?.dataset.add));
    if (sort) return again({ sort, down: sort === browse.sort ? !browse.down : !LOWER.includes(sort) });
    if (add) return addSheet(add, o);
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); report(rows.find((p) => `#player-${Number(p.id)}` === link.getAttribute("href")));
  };
}
