// Matchups, add/drop, and how to play. Uses the helpers in app.js.
const DAY = 864e5, WEEK = 7 * DAY;
const shortDate = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const currentRoster = (league) => q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", league).is("to_date", null).order("id"));

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const mondayOf = (date) => isoDay(day(date) - ((new Date(day(date)).getUTCDay() + 6) % 7) * DAY);

// What a player's team is doing today: tip-off time, or how far along the game is.
const loadToday = async () => new Map((await q(sb.from("today_games").select("*").eq("final", false))).map((g) => [g.team, g]));
function todayNote(g) {
  if (!g?.starts_at) return g ? "Plays today" : "";
  const start = new Date(g.starts_at);
  if (/postpone|cancel|abandon/i.test(g.state || "")) return esc(g.state);
  if (g.period > 0) return `<b class="now-playing">${gameClock(g)}</b>`;
  return start > Date.now() ? `${start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : `<b class="now-playing">Playing now</b>`;
}
// "2nd half 8:05", from the period and the seconds left in it.
function gameClock({ state, period, clock }) {
  if (/^finished/i.test(state)) return "Final";
  if (/half ?time/i.test(state) || (period === 1 && !clock)) return "Halftime";
  const part = period === 1 ? "1st half" : period === 2 ? "2nd half" : period === 3 ? "Overtime" : `${period - 2}OT`;
  return clock ? `${part} ${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, "0")}` : part;
}
// "Updated 7:42 PM", so people know how fresh the live scores are.
const liveStamp = (today) => {
  const last = Math.max(0, ...[...today.values()].filter((g) => g.period > 0).map((g) => new Date(g.checked_at).getTime()));
  return last ? `<p class="dim">Live scores updated ${new Date(last).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>` : "";
};
// Pick up new scores while the page is open, unless someone is in the middle of something.
function refreshSoon(today) {
  if (today.size) timer = setTimeout(() => (document.hidden || $("sheet") || document.querySelector(".spots .picked") ? refreshSoon(today) : render()), [...today.values()].some((g) => g.starts_at && new Date(g.starts_at) < Date.now()) ? 60000 : 300000);
}

// Two teams face to face: the score on top, then their players in pairs.
// Each side is { team, total, five, bench, hidden }, with players as { id, p, points, games, captain, note }.
// "Kentucky · C": the school first, since a jersey's colors don't always give it away.
const schoolSpot = (p) => [esc(p.team), esc(spotName(p.position))].filter(Boolean).join(" &middot; ");
function faceOff(a, b, colors, days = "") {
  const head = (x, o) => (x ? `<div>${teamLogo(x.team)}<b>${esc(x.team.name)}</b><strong class="${o && x.total > o.total ? "up" : ""}">${x.total.toFixed(1)}</strong>${x.used === undefined ? "" : `<small>${x.used} of ${STARTS} starts used</small>`}</div>` : `<div class="dim"><b>Bye week</b></div>`);
  const half = (r, x) => (r ? `<a class="half" href="#player-${Number(r.id)}">${badge(r.p, colors)}<span><b>${esc(lastName(r.p.name))}</b><small>${schoolSpot(r.p)}</small><small>${r.note || count(r.games, "game")}${r.captain ? ` <i class="cap">Captain</i>` : ""}</small></span></a><strong>${r.played === false ? "-" : r.points.toFixed(1)}</strong>`
    : `<span class="half dim">${x ? (x.hidden ? "Hidden" : x.blank ? "" : "Open spot") : ""}</span><strong class="dim">${x && !x.blank ? "-" : ""}</strong>`);
  const rows = (key, n) => Array.from({ length: n }, (_, i) => `<div class="duel">${half(a[key][i], a)}${half(b?.[key][i], b)}</div>`).join("");
  const size = (key) => Math.max(a[key].length, b?.[key].length || 0), sat = size("bench");
  const starters = a.hidden && (!b || b.hidden) ? 0 : size("five");
  return `<section class="face"><div class="face-top">${head(a, b)}<i>vs</i>${head(b, a)}</div>${b && (days || (!a.hidden && !b.hidden)) ? `<div id="odds"></div>` : ""}${days}${rows("five", starters)}</section>
  ${[a, b].filter((x) => x?.hidden).map((x) => `<p class="dim">${esc(x.team.name)}: ${x.hidden}</p>`).slice(0, a.hidden && a.hidden === b?.hidden ? 0 : 2).join("")}${a.hidden && a.hidden === b?.hidden ? `<p class="dim">Both teams: ${a.hidden}</p>` : ""}
  ${sat ? `<details class="sat"${document.querySelector(".sat")?.open ? " open" : ""}><summary>Bench</summary>${Array.from({ length: sat }, (_, i) => `<div class="duel">${half(a.bench[i], null)}${half(b?.bench[i], null)}</div>`).join("")}</details>` : ""}`;
}
// The rest of the league's games, smaller.
const miniMatch = (href, a, b, pts, label) => {
  const side = (t, o) => (t ? `<div class="${o && pts(t) > pts(o) ? "up" : ""}">${teamTag(t)} <b>${pts(t).toFixed(1)}</b></div>` : `<div class="dim">Bye</div>`);
  return `<a class="match" href="${href}">${label ? `<small>${label}</small>` : ""}${side(a, b)}${side(b, a)}</a>`;
};

// The Matchup tab for a season league: one week, my game first.
async function matchView(league, teams, w, teamId, me) {
  const id = league.id;
  const [spots, scores, totals, extras, today] = await Promise.all([
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", id).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id)),
    q(sb.from("team_week_scores").select("*").eq("league_id", id)),
    sidebar.matches ? leagueNews(league, teams, 4) : null,
    loadToday(),
  ]);
  const plan = season(league, teams, totals), first = plan.first, last = plan.total - 1, myTeam = teams.find((t) => t.user_id === user?.id);
  if (last < 0) { if (me === run) $("app").innerHTML = `<section><h2>This season is over</h2></section>`; return; }
  const now = Math.min(plan.w, last), front = w === null;
  w = Math.min(Math.max(front || Number.isNaN(w) ? now : w, 0), last);
  const start = first + w * WEEK, stop = start + 6 * DAY;
  const team = teams.find((t) => t.id === teamId) || myTeam || teams[0];
  const pairs = plan.pairs(w), pair = pairs?.find((m) => m.includes(team)) || [team];
  const sides = pair.slice(0, 2).filter(Boolean).sort((a, b) => (b === myTeam) - (a === myTeam));
  const days = weekDays(isoDay(start)), current = easternDay(), daily = league.lineup, pairIds = sides.map((t) => t.id);
  const names = [...new Set(spots.filter((s) => pairIds.includes(s.team_id)).map((s) => s.players.team))];
  const [lineups, captains, lines, games] = daily ? await Promise.all([
    q(sb.from("lineups").select("*").in("team_id", pairIds).lte("week", days.at(-1)).order("week", { ascending: false }).limit(200)),
    q(sb.from("captains").select("*").in("team_id", pairIds).lte("week", days[0])),
    q(sb.from("day_scores").select("*").eq("league_id", id).in("team_id", pairIds).eq("week", days[0])),
    q(sb.from("team_games").select("*").in("team", names).gte("game_date", days[0]).lte("game_date", days.at(-1)).order("starts_at")),
  ]) : [[], [], [], []];
  // One day of a daily league, or "" for the whole week.
  const key = `${id}-${w}`;
  if (daily && night.look !== key) Object.assign(night, { look: key, day: days.includes(current) ? current : "" });
  const colors = await teamColors(spots.map((s) => s.players));
  if (me !== run) return;
  const live = Date.now() > start - DAY / 2 && w === now && !plan.over;

  const column = (t) => {
    // Everyone who was on the team at some point during this week.
    const rows = new Map();
    for (const s of spots) {
      if (s.team_id !== t.id || day(s.from_date) > stop) continue;
      if (s.to_date && (day(s.to_date) <= start || s.to_date <= s.from_date)) continue;
      const score = scores.find((x) => x.team_id === t.id && x.player_id === s.player_id && day(x.week) === start);
      rows.set(s.player_id, { id: s.player_id, from: s.from_date, to: s.to_date, p: s.players, position: s.players.position, points: Number(score?.points || 0), games: score?.games || 0, note: live ? todayNote(today.get(s.players.team)) : "" });
    }
    const list = [...rows.values()].sort((a, b) => b.points - a.points);
    if (!league.lineup) {
      const five = list.filter((x) => x.games > 0).slice(0, 5);
      return { team: t, five, bench: list.filter((x) => !five.includes(x)), total: plan.pts(t, w), crew: list };
    }
    const d = night.day, sets = lineups.filter((x) => x.team_id === t.id), own = lines.filter((s) => s.team_id === t.id), all = spots.filter((s) => s.team_id === t.id);
    const leader = captainOn(captains.filter((x) => x.team_id === t.id), days[0]), used = own.filter((s) => s.counts).length;
    const plays = (x, on) => games.find((g) => g.team === x.p.team && g.game_date === on && on >= x.from && (!x.to || on < x.to));
    for (const x of list) {
      x.captain = x.id === leader;
      x.on = new Set(own.filter((s) => s.player_id === x.id && s.counts).map((s) => s.game_date));
      if (x.captain) x.points *= 1.5;
    }
    // Today's starters who haven't played yet, up to the 10 that count.
    const tonight = fiveOn(sets, all, current), waiting = days.includes(current) ? list.filter((x) => tonight.includes(x.id) && plays(x, current) && !own.some((s) => s.player_id === x.id && s.game_date === current)) : [];
    waiting.sort((a, b) => ((plays(a, current).starts_at || "") < (plays(b, current).starts_at || "") ? -1 : 1)).slice(0, Math.max(0, STARTS - used)).forEach((x) => x.on.add(current));
    const base = { team: t, total: plan.pts(t, w), crew: list, used };
    if (!d) { const seen = list.map((x) => ({ ...x, note: "" })); return { ...base, blank: true, five: seen.filter((x) => x.games), bench: seen.filter((x) => !x.games) }; }
    if (d > current && t !== myTeam) return { ...base, five: [], bench: [], hidden: `this five shows up on ${weekday(d, "long")}.` };
    const five = fiveOn(sets, all, d), show = list.filter((x) => d >= x.from && (!x.to || d < x.to)).map((x) => {
      const s = own.find((y) => y.player_id === x.id && y.game_date === d), g = plays(x, d);
      return { ...x, played: !!s, points: Number(s?.fp || 0) * (x.captain ? 1.5 : 1), note: `${gameLine(g, current, today.get(x.p.team))}${s?.started && !s.counts ? `, past the 10` : ""}` };
    });
    return { ...base, five: seat(five.map((x) => show.find((y) => y.id === x)).filter(Boolean)), bench: show.filter((x) => !five.includes(x.id) && (x.played || plays(x, d))) };
  };

  const nav = (k, label, text) => (k >= 0 && k <= last ? `<a href="#match/${id}/${k}/${team.id}" aria-label="${text}">${label}</a>` : `<span aria-hidden="true">${label}</span>`);
  const offers = front ? shell.offers.filter((o) => o.league_id === id).length : 0;
  const cols = sides.map(column), strip = (pairs || []).map((m) => ({ on: m === pair, a: m[0] || m[1], b: m[0] ? m[1] : null, href: `#match/${id}/${w}/${(m[0] || m[1]).id}`, pts: [plan.pts(m[0] || m[1], w), m[0] && m[1] ? plan.pts(m[1], w) : 0] }));
  nightKey(`${id}-${w}-${sides.map((t) => t.id)}`);
  teamLights(...sides);
  const dayTabs = daily ? dayStrip(days, night.day, current, (d) => (d > current ? "" : `${[...new Set(cols.map((c) => lines.filter((s) => s.team_id === c.team.id && s.game_date === d && s.counts).reduce((n, s) => n + Number(s.fp) * (s.captain ? 1.5 : 1), 0)))].slice(0, 2).map((x) => x.toFixed(0)).join("-")}`), `<button type="button" data-day="" aria-pressed="${!night.day}"><small>All</small><b>Week</b><small></small></button>`) : "";
  $("app").innerHTML = `${front && plan.champion ? `<section class="champ"><h2>${esc(plan.champion.name)} won the title</h2><p>Season complete.</p></section>` : front && plan.over ? `<section class="champ"><h2>Season complete</h2></section>` : ""}
  ${offers ? `<a class="alert" href="#trades/${id}">${offers === 1 ? "You have a trade offer" : `You have ${offers} trade offers`} &rarr;</a>` : ""}
  <div class="week-head"><h1>${weekName(plan, w)}</h1><p>${pair[2] ? `${pair[2]}<br>` : ""}${shortDate(start)} to ${shortDate(stop)}</p><div class="arrows">${nav(w - 1, "&larr;", "Week before")}${nav(w + 1, "&rarr;", "Week after")}</div></div>
  ${plan.w > 0 && front && !plan.over && new Date(day(current)).getUTCDay() % 6 < 3 && new Date(day(current)).getUTCDay() ? `<a class="alert calm" href="#recap/${id}/${plan.w - 1}">${weekName(plan, plan.w - 1)} recap is in &rarr;</a>` : w < plan.w ? `<p><a href="#recap/${id}/${w}">Read the recap</a></p>` : ""}
  ${myTeam && front ? firstTip("match", "This is your game for the week. The team with more points on Sunday night wins.") : ""}${gameStrip(strip)}
  ${faceOff(cols[0], cols[1] || null, colors, dayTabs)}
  <div id="moments"${night.all ? ` class="all"` : ""}>${night.feed}</div>
  ${pairs ? "" : `<p class="dim">Playoff matchups are set when the week before ends.</p>`}
  ${myTeam && league.lineup && !plan.over ? `<a class="cta" href="#squad/${id}">Set your lineup</a>` : ""}
  <p class="dim">${league.lineup ? "Each team's first 10 starts of the week count, and the captain earns 1.5 times." : "Each team's best 5 count."} Scores update during games.</p>
  ${live ? liveStamp(today) : ""}`;
  if (extras) {
    $("aside").innerHTML = `<h2>Standings</h2>${standingsTable(league, teams, totals, plan, true)}<p><a href="#table/${id}">See the league</a></p>${extras.length ? `<h2>Just happened</h2>${extras.join("")}` : ""}`;
    $("aside").hidden = false;
  }
  if (live) refreshSoon(today);
  swipeGames(strip);
  paintOdds(cols);
  const box = $("app").querySelector(".days");
  if (box) {
    showDay(box);
    // The page is already loaded, so changing the day redraws it without a spinner.
    box.onclick = (e) => { const b = e.target.closest("[data-day]"); if (b) { night.day = b.dataset.day; render(); } };
  }
  if (days[0] <= current && (daily || !cols.some((c) => c.hidden))) gameNight(league, daily ? "daily" : "best5", cols, isoDay(start), isoDay(stop), !!myTeam, me).catch((err) => say(err.message));
}

// The Players tab: everyone in college basketball, who has them, and adding a free agent.
const browse = { league: "", text: "", pos: "all", sort: "proj", free: true, limit: 30 };
async function playersView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  if (league.status !== "active") { location.hash = "league-" + id; return; }
  const myTeam = teams.find((t) => t.user_id === user?.id), march = league.mode === "takeover", adding = !!myTeam && !march;
  if (browse.league !== id) Object.assign(browse, { league: id, text: "", pos: "all", sort: "proj", free: adding, limit: 30 });
  if (carry.drop) browse.free = true;
  const owner = new Map(spots.map((s) => [Number(s.player_id), teams.find((t) => t.id === s.team_id)]));
  const [bracket, used, mine] = await Promise.all([
    march ? q(sb.from("tourney_teams").select("*")) : [],
    adding ? q(sb.rpc("moves_this_week", { p_team: myTeam.id })) : 0,
    adding ? q(sb.from("draft_pool").select("*").in("id", spots.filter((s) => s.team_id === myTeam.id).map((s) => s.player_id)).order("proj")) : [],
  ]);
  const left = Math.max(0, 2 - used), seeds = new Map(bracket.map((t) => [t.team, t]));
  let rows = [], colors = new Map(), asked = 0;
  const load = async () => {
    const turn = ++asked;
    let query = sb.from("draft_pool").select("*").order(browse.sort, { ascending: false }).order("id").limit(browse.limit);
    if (march) query = query.eq("in_tournament", true);
    if (browse.free && spots.length) query = query.not("id", "in", `(${[...owner.keys()].join(",")})`);
    if (browse.pos !== "all") query = query.in("position", POSITIONS[browse.pos][1]);
    if (browse.text) query = query.ilike("name", `%${browse.text}%`);
    const found = await q(query), more = await teamColors([...found, ...mine]);
    if (turn !== asked || me !== run) return false;
    rows = found; colors = more;
    return true;
  };
  const where = (p) => [esc(p.team), esc(spotName(p.position)), seeds.get(p.team)?.seed ? `${Number(seeds.get(p.team).seed)} seed` : "", seeds.get(p.team)?.out_on ? "Knocked out" : ""].filter(Boolean).join(" &middot; ");
  const list = () => rows.map((p) => {
    const t = owner.get(Number(p.id)), is = Number(p.id);
    const end = t ? (t === myTeam ? `<a class="own" href="#squad/${id}">Yours</a>` : adding ? `<a class="own" href="#trades/${id}/${t.id}">Trade</a>` : "")
      : adding ? `<button type="button" data-add="${is}"${left ? "" : " disabled"}>Add</button>` : "";
    return `<li>${playerLink(p, is, colors, `<small>${where(p)}</small>${t ? `<small><b>${esc(t.name)}</b></small>` : march ? "" : `<small>Free agent</small>`}`)}<strong>${Number(p[browse.sort]).toFixed(1)}</strong>${end}</li>`;
  }).join("") || `<li class="dim">No players match.</li>`;
  if (!(await load())) return;

  const dropping = mine.find((p) => Number(p.id) === carry.drop);
  $("app").innerHTML = `<h1 class="small">Players</h1>
  ${dropping ? `<p class="tip">Pick who replaces <b>${esc(dropping.name)}</b>. <button type="button" class="link" id="keep">Cancel</button></p>` : ""}
  ${adding ? `<p class="dim">${left} of 2 adds left this week. ${league.lineup ? "You can start a new player the next day." : "A new player starts counting the next day."}</p>` : march ? `<p class="dim">Everyone in the tournament. You get new players by winning a weekend.</p>` : ""}
  <div class="finder"><input id="seek" type="search" placeholder="Search players" aria-label="Search players" value="${esc(browse.text)}" autocomplete="off">
  <div class="chips">${march ? "" : `<button type="button" class="chip" data-free>Free agents only</button>`}${Object.entries(POSITIONS).map(([k, v]) => `<button type="button" class="chip" data-pos="${k}">${v[0]}</button>`).join("")}</div>
  <label class="sorter">Sort by <select id="sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${k === browse.sort ? " selected" : ""}>${v}</option>`).join("")}</select></label></div>
  <ul class="people" id="people"></ul><button type="button" class="plain" id="more">Show more</button>`;
  const paint = () => {
    $("people").innerHTML = list();
    $("more").hidden = rows.length < browse.limit;
    document.querySelectorAll("[data-pos]").forEach((b) => { b.classList.toggle("on", b.dataset.pos === browse.pos); b.setAttribute("aria-pressed", String(b.dataset.pos === browse.pos)); });
    const free = document.querySelector("[data-free]");
    if (free) { free.classList.toggle("on", browse.free); free.setAttribute("aria-pressed", String(browse.free)); }
  };
  const again = (change) => { Object.assign(browse, { limit: 30 }, change); load().then((ok) => ok && paint(), (err) => say(err.message)); };
  paint();
  if ($("keep")) $("keep").onclick = () => { carry.drop = null; $("keep").parentElement.remove(); };
  $("seek").oninput = (e) => { const text = e.target.value.trim(); clearTimeout(browse.typing); browse.typing = setTimeout(() => again({ text }), 250); };
  $("sort").onchange = (e) => again({ sort: e.target.value });
  $("more").onclick = () => again({ limit: browse.limit + 30 });
  document.querySelector(".chips").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    again(b.dataset.pos ? { pos: b.dataset.pos } : { free: !browse.free });
  };
  $("people").onclick = (e) => {
    const add = rows.find((p) => Number(p.id) === Number(e.target.closest("[data-add]")?.dataset.add));
    if (!add) return;
    const box = openSheet(`Add ${add.name}`, `<h2>Add ${esc(add.name)}</h2><p>Who are you dropping?</p><form id="swap">${mine.map((p) =>
      `<label class="choice"><input type="radio" name="drop" value="${Number(p.id)}"${Number(p.id) === carry.drop ? " checked" : ""} required>${badge(p, colors)}<span>${esc(p.name)}<small>${where(p)}</small></span><b>${Number(p.proj).toFixed(1)}</b></label>`).join("")}
      <p class="note bad" role="alert" hidden></p><button>Add and drop</button></form>`);
    $("swap").onsubmit = async (ev) => {
      ev.preventDefault();
      const form = ev.target, out = mine.find((p) => Number(p.id) === Number(form.elements.drop.value)), go = form.querySelector("button");
      go.disabled = true;
      try {
        await q(sb.rpc("add_drop", { p_league: id, p_add: Number(add.id), p_drop: Number(out.id) }));
        carry.drop = null; box.close(); location.hash = "squad/" + id;
        setTimeout(() => say(`You added ${add.name} and dropped ${out.name}.`), 300);
      } catch (err) { go.disabled = false; const note = form.querySelector(".note"); note.textContent = err.message; note.hidden = false; }
    };
  };
}

function helpView() {
  const card = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
  $("app").innerHTML = `<h1>How to play</h1>
  <section><h2>Learn by playing</h2><p>Draft five players and play a week against a robot. It takes about a minute.</p><a class="btn" href="#practice">Try it</a></section>
  ${card("Start", "<p>Create an account, then start a league or open a friend's invite link. You can fill empty spots with robots. The commissioner (whoever made the league) starts the draft.</p>")}
  ${card("Public leagues", "<p>No friends to play with? Join a public league. Eight teams draft together at 9 PM Eastern every night, and robots take any empty spots. You get 60 seconds a pick. If you miss one, Heave makes it for you. Miss two in a row, and it keeps picking until you're back.</p><p>Nobody runs a public league. Trades have to be close in projected points, and a robot takes over for anyone who hasn't opened Heave in two weeks.</p>")}
  ${card("Finding your way", "<p>Pick a league, and its tabs show up. <b>Matchup</b> is this week's game, player by player. <b>My team</b> is your five for each day. <b>Players</b> is everyone you can look up or add. <b>League</b> has the standings, rosters and trades.</p>")}
  ${card("Draft", "<p>Teams take turns picking 10 players, or 8 in Takeover. The order reverses each round. Tap a star to save players you want to My list.</p><p>If the pick clock runs out, you get the first player left on your list, or the highest projected player if it's empty.</p>")}
  ${card("Scoring", table(["Stat", "Fantasy points"], [["Point", "1"], ["Rebound", "1.2"], ["Assist", "1.5"], ["Steal", "3"], ["Block", "3"], ["Turnover", "-1"]]))}
  ${card("Starting Five", "<p>Each Monday to Sunday you play one other team. Set a five for each day: 2 guards, 2 forwards or centers, and 1 player of any position. A player locks when their game tips off.</p><p>Each team's first 10 starts of the week count, so nobody wins just by playing more games. A start is one game played by one of your five. Pick one captain a week, who earns 1.5 times.</p><p>If you forget a day, your last five carries over. <b>Fill my week</b> picks your best games for you. Nobody else can see your five for a day until that day comes. Scores update during games, and get a second check the next morning.</p><p>You get 2 add/drops a week. A new player can start the next day.</p>")}
  ${card("Playoffs", "<p>The top 4 teams play off in the last two weeks, and the final ends March 14, during conference tournament week. Leagues with 2 or 3 teams go straight to a final. The better record wins a tie.</p>")}
  ${card("Older leagues", "<p>Leagues that started before lineups keep their rules: 8 players, and your best 5 of the week count.</p>")}
  ${card("Trades", "<p>During the season, offer another team 1, 2 or 3 players for the same number of theirs. If they accept, the trade is final and counts from the next day. If a player in an offer leaves their team first, the offer is called off.</p><p>Robots answer right away, based on projections.</p>")}
  ${card("Takeover", "<p>The March game, for 8 teams. After the bracket comes out on March 14, everyone drafts 8 tournament players. Robots fill empty spots.</p><p>There are three weekends. Each one, you play one other team. Start 5 players, and every fantasy point they score that weekend counts. Players lock at noon Eastern on the day of their first game.</p><p>If you win, you take all of their players who are still in the tournament. If you lose, you join the winner's side and suggest who they should start. If a robot beats you, you run its side.</p><p>Players move the morning after each weekend. The last side standing on April 5 wins.</p><p><a class=\"btn\" href=\"#practice-takeover\">Practice Takeover</a></p>")}
  ${card("Chat", "<p>Every league has a chat that only its people can see. Leagues that anyone can join use ready-made lines. Tap a message to report it or hide that person.</p><p>Each Monday, a recap says who won and who starred.</p>")}
  ${card("Reminders", `<p>Heave can remind you before a draft, when you have an open spot, and when you get a trade offer. ${user ? `Turn them on in <a href="#account">Account</a>.` : "Turn them on in Account once you've signed in."}</p>`)}
  ${card("Add Heave to your phone", "<p><b>iPhone:</b> open this site in Safari, tap Share, then Add to Home Screen.</p><p><b>Android:</b> open it in Chrome, tap the three dots, then Add to Home screen.</p>")}${SAFE_LINKS}`;
}
