// Matchups, add/drop, and how to play. Uses the helpers in app.js.
const DAY = 864e5, WEEK = 7 * DAY;
const shortDate = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const currentRoster = (league) => q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", league).is("to_date", null).order("id"));

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const mondayOf = (date) => isoDay(day(date) - ((new Date(day(date)).getUTCDay() + 6) % 7) * DAY);

// What a player's team is doing today: tip-off time, or how far along the game is.
async function loadToday() {
  const [games, behind] = await Promise.all([q(sb.from("today_games").select("*").eq("final", false)), q(sb.rpc("live_behind")).catch(() => false)]);
  return Object.assign(new Map(games.map((g) => [g.team, g])), { behind });
}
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
  const at = last ? new Date(last).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  if (today.behind) return `<p class="dim behind" role="status">Scores are running behind.${at ? ` Last update ${at}.` : ""} Final scores still come in after each game.</p>`;
  return at ? `<p class="dim">Live scores updated ${at}.</p>` : "";
};
// Pick up new scores while the page is open, unless someone is in the middle of something.
function refreshSoon(today) {
  if (today.size) timer = setTimeout(() => (document.hidden || $("sheet") || document.querySelector(".spots .picked") ? refreshSoon(today) : render()), [...today.values()].some((g) => g.starts_at && new Date(g.starts_at) < Date.now()) ? 60000 : 300000);
}

// When there are no set spots, line up guards with guards and big men with big men, best first. Whoever is left over faces each other.
function pairUp(left, right = []) {
  const out = [], rest = [[], []], kind = (r) => spotKind(r.p.position);
  for (const k of ["G", "B"]) {
    const [x, y] = [left, right].map((list) => list.filter((r) => r && kind(r) === k)), n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) out.push([x[i], y[i], KIND_NAME[k]]);
    rest[0].push(...x.slice(n)); rest[1].push(...y.slice(n));
  }
  [left, right].forEach((list, i) => rest[i].push(...list.filter((r) => r && !kind(r))));
  for (let i = 0; i < Math.max(rest[0].length, rest[1].length); i++) {
    const x = rest[0][i], y = rest[1][i];
    out.push([x, y, (x && y ? "" : KIND_NAME[kind(x || y)]) || "Any"]);
  }
  return out;
}
const KIND_NAME = { G: "G", B: "F/C" };

// Two teams face to face: the score on top, then their players in pairs.
// Each side is { team, total, five, bench, hidden, labels }, with `labels` naming the spots when `five` is in spot order, and players as { id, p, points, games, captain, note }.
// "Kentucky · C": the school first, since a jersey's colors don't always give it away.
const schoolSpot = (p) => [esc(p.team), esc(spotName(p.position))].filter(Boolean).join(" &middot; ");
function faceOff(a, b, colors, days = "") {
  const head = (x, o) => (x ? `<div>${teamLogo(x.team)}<b>${esc(x.team.name)}</b><strong class="${o && x.total > o.total ? "up" : ""}">${x.total.toFixed(1)}</strong>${x.used === undefined ? "" : `<small>${x.usedText || `${x.used} of ${STARTS} starts used`}</small>`}</div>` : `<div class="dim"><b>Bye week</b></div>`);
  const half = (r, x) => (r ? `<a class="half" href="#player-${Number(r.id)}">${badge(r.p, colors)}<span><b>${esc(lastName(r.p.name))}${hurtTag(r.id)}</b><small>${esc(r.p.team)}${spotName(r.p.position) ? `<span class="own"> &middot; ${esc(spotName(r.p.position))}</span>` : ""}</small><small>${r.note || count(r.games, "game")}${r.captain ? ` <i class="cap">Captain</i>` : ""}</small></span></a>`
    : `<span class="half dim">${x ? (x.hidden ? "Hidden" : x.blank ? "" : "Open spot") : ""}</span>`);
  const score = (r, x) => (r ? `<strong>${r.played === false ? "-" : r.points.toFixed(1)}</strong>` : `<strong class="dim">${x && !x.blank ? "-" : ""}</strong>`);
  // The position goes in the middle, between the two scores.
  const duel = ([r, o, spot], x, y) => `<div class="duel${spot === "Any" ? " any" : ""}">${half(r, x)}${score(r, x)}<i class="at">${spot}</i>${score(o, y)}${half(o, y)}</div>`;
  const rows = (n) => (a.labels ? Array.from({ length: n }, (_, i) => [a.five[i], b?.five[i], a.labels[i]]) : pairUp(a.five, b?.five)).map((r) => duel(r, a, b)).join("");
  const size = (key) => Math.max(a[key].length, b?.[key].length || 0), sat = size("bench");
  const starters = a.hidden && (!b || b.hidden) ? 0 : size("five");
  return `<section class="face"><div class="face-top">${head(a, b)}<i>vs</i>${head(b, a)}</div>${b && (days || (!a.hidden && !b.hidden)) ? `<div id="odds"></div>` : ""}${days}${starters ? rows(starters) : ""}</section>
  ${[a, b].filter((x) => x?.hidden).map((x) => `<p class="dim">${esc(x.team.name)}: ${x.hidden}</p>`).slice(0, a.hidden && a.hidden === b?.hidden ? 0 : 2).join("")}${a.hidden && a.hidden === b?.hidden ? `<p class="dim">Both teams: ${a.hidden}</p>` : ""}
  ${sat ? `<details class="sat"${document.querySelector(".sat")?.open ? " open" : ""}><summary>Bench</summary>${pairUp(a.bench, b?.bench).map((r) => duel(r, null, null)).join("")}</details>` : ""}`;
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
  const days = weekDays(isoDay(start)), current = easternDay(), lock = !!league.lock_in, daily = league.lineup && !lock, pairIds = sides.map((t) => t.id);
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
  const nowWeek = w === now && !plan.over;
  const [standing, counted, leads] = lock ? await Promise.all([
    nowWeek ? q(sb.rpc("spots_now", { p_league: id })) : [],
    q(sb.from("day_scores").select("*").eq("league_id", id).in("team_id", pairIds).eq("week", days[0])),
    q(sb.from("captains").select("*").in("team_id", pairIds).lte("week", days[0])),
  ]) : [[], [], []];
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
    if (lock) return lockColumn(league, t, list, standing.filter((s) => s.team_id === t.id), counted.filter((s) => s.team_id === t.id), captainOn(leads.filter((x) => x.team_id === t.id), days[0]), plan.pts(t, w), nowWeek);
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
    if (d > current && t !== myTeam) return { ...base, labels: FIVE_LABELS, five: [], bench: [], hidden: `this five shows up on ${weekday(d, "long")}.` };
    const five = fiveOn(sets, all, d), show = list.filter((x) => d >= x.from && (!x.to || d < x.to)).map((x) => {
      const s = own.find((y) => y.player_id === x.id && y.game_date === d), g = plays(x, d);
      return { ...x, played: !!s, points: Number(s?.fp || 0) * (x.captain ? 1.5 : 1), note: `${gameLine(g, current, today.get(x.p.team))}${s?.started && !s.counts ? `, past the 10` : ""}` };
    });
    return { ...base, labels: FIVE_LABELS, five: seat(five.map((x) => show.find((y) => y.id === x)).filter(Boolean)), bench: show.filter((x) => !five.includes(x.id) && (x.played || plays(x, d))) };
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
  ${plan.w > 0 && front && !plan.over && new Date(day(current)).getUTCDay() % 6 < 3 && new Date(day(current)).getUTCDay() ? `<a class="alert calm" href="#recap/${id}/${plan.w - 1}">${weekName(plan, plan.w - 1)} recap is in &rarr;</a>` : w < plan.w ? `<p><a class="pill" href="#recap/${id}/${w}">Read the recap</a></p>` : ""}
  ${myTeam && front ? firstTip("match", "This is your game for the week. The team with more points on Sunday night wins.") : ""}${gameStrip(strip)}
  ${faceOff(cols[0], cols[1] || null, colors, dayTabs)}
  <div id="moments"${night.all ? ` class="all"` : ""}>${night.feed}</div>
  ${pairs ? "" : `<p class="dim">Playoff matchups are set when the week before ends.</p>`}
  ${myTeam && league.lineup && !plan.over ? `<a class="cta" href="#squad/${id}">Set your lineup</a>` : ""}
  <p class="dim">${lock ? "One game from each starter counts: the one their manager locks in, or their last one. The captain earns 1.5 times." : league.lineup ? "Each team's first 10 starts of the week count, and the captain earns 1.5 times." : "Each team's best 5 count."} Scores update during games.</p>
  ${live ? liveStamp(today) : ""}`;
  if (extras) {
    $("aside").innerHTML = `<h2>Standings</h2>${standingsTable(league, teams, totals, plan, true)}<p><a class="pill" href="#table/${id}">See the league</a></p>${extras.length ? `<h2>Just happened</h2>${extras.join("")}` : ""}`;
    $("aside").hidden = false;
  }
  if (live) refreshSoon(today);
  showGame();
  paintOdds(cols);
  if (pair[0] && pair[1]) walkIn(`${id}-${w}-${team.id}`);
  const box = $("app").querySelector(".days");
  if (box) {
    showDay(box);
    // The page is already loaded, so changing the day redraws it without a spinner.
    box.onclick = (e) => { const b = e.target.closest("[data-day]"); if (b) { night.day = b.dataset.day; render(); } };
  }
  if (days[0] <= current && (daily || !cols.some((c) => c.hidden))) gameNight(league, lock ? "lock" : daily ? "daily" : "best5", cols, isoDay(start), isoDay(stop), !!myTeam, me).catch((err) => say(err.message));
}

function helpView() {
  const card = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
  $("app").innerHTML = `<h1>How to play</h1>
  <section><h2>Learn by playing</h2><p>Draft five players and play a week against a robot. It takes about a minute.</p><a class="btn" href="#practice">Try it</a></section>
  ${card("Start", "<p>Create an account, then start a league or open a friend's invite link. You can fill empty spots with robots. The commissioner (whoever made the league) starts the draft, or sets a time and it starts by itself.</p>")}
  ${card("Public leagues", "<p>No friends to play with? Join a public league. Eight teams draft together at 9 PM Eastern every night, and robots take any empty spots. You get 60 seconds a pick. If you miss one, Heave makes it for you. Miss two in a row, and it keeps picking until you're back.</p><p>Nobody runs a public league. Trades have to be close in projected points, and a robot takes over for anyone who hasn't opened Heave in two weeks.</p>")}
  ${card("Finding your way", "<p>Pick a league, and its tabs show up. <b>My team</b> is your starters and bench. <b>Matchup</b> is this week's game, player by player. <b>Players</b> is everyone you can look up or add. <b>League</b> has the standings, rosters and trades. On a phone, swipe sideways to move between them.</p>")}
  ${card("Draft", "<p>Teams take turns picking 11 players, or 8 in Takeover. The order reverses each round. Tap a star to save players you want to My list.</p><p>If the pick clock runs out, you get the first player left on your list, or the highest projected player if it's empty.</p><p><a href=\"#mock\">Try a mock draft</a> against robots first. It doesn't count, and you don't need an account.</p>")}
  ${card("Scoring", table(["Stat", "Fantasy points"], [["Point", "1"], ["Rebound", "1.2"], ["Assist", "1.5"], ["Steal", "3"], ["Block", "3"], ["Turnover", "-1"]]))}
  ${card("Running a league", "<p>If you make a league for friends, you run it. Open <b>Run the league</b> to change the scoring and roster spots before the draft, the playoffs before Week 1, and pickups, trades and who's in it any time. Everyone gets told in the league chat. The rules on this page are the usual ones. Your league's own are under <b>How this league works</b> on its League tab.</p>")}
  ${card("Your week", `<p>Each Monday to Sunday you play one other team. You start 7 players: 3 guards, 3 forwards or centers, and 1 of any position. <b>One game from each starter counts.</b></p>
  <p>After a starter's game ends, you choose. <b>Lock it in</b>, and that score is safe for the week. On a phone, swipe left to right across the player. Or wait for their next game and hope for better. Once their next game tips off, it's too late to go back.</p>
  <p>A lock can't be undone or moved, and that player stays in your starters until Monday. If you never lock anyone in, the last game they played for you counts. A game they sit out doesn't.</p>
  <p>A player has to be starting before their game tips off for it to count. You can swap starters and bench players any time, unless one is locked in. If you bench someone who already played, you lose that score.</p>
  <p>Pick one captain a week, before their first game. Their score is worth 1.5 times.</p>`)}
  ${card("Adding players", "<p>You get 4 adds a week. Free agents join right away, and can start any game that hasn't tipped off. A player someone just dropped waits one day. Put in a claim, and they go to the team that has waited longest since its last claim.</p><p>You have one IR spot, for a player who missed their team's last two games. It opens up room for one more.</p><p>On <b>Players</b>, tap anyone for a scouting report: how they're playing, who they face next, and how they compare with your team.</p>")}
  ${card("Playoffs", "<p>The top 4 teams play off in the last two weeks, and the final ends March 14, during conference tournament week. Leagues with 2 or 3 teams go straight to a final. The better record wins a tie.</p>")}
  ${card("Older leagues", "<p>Leagues keep the rules they started with. In Starting Five leagues, you set 5 starters for each day and your first 10 starts of the week count. In the oldest leagues, your best 5 players of the week count.</p>")}
  ${card("Trades", "<p>During the season, offer another team 1, 2 or 3 players for the same number of theirs. If they accept, the trade is final and counts right away. Players who are locked in can't be traded until Monday. If a player in an offer leaves their team first, the offer is called off.</p><p>Robots answer right away, based on projections.</p>")}
  ${card("Takeover", "<p>The March game, for 8 teams. After the bracket comes out on March 14, everyone drafts 8 tournament players. Robots fill empty spots.</p><p>There are three weekends. Each one, you play one other team. Start 5 players, and every fantasy point they score that weekend counts. Players lock at noon Eastern on the day of their first game.</p><p>If you win, you take all of their players who are still in the tournament. If you lose, you join the winner's side and suggest who they should start. If a robot beats you, you run its side.</p><p>Players move the morning after each weekend. The last side standing on April 5 wins.</p><p><a class=\"btn\" href=\"#practice-takeover\">Practice Takeover</a></p>")}
  ${card("Chat", "<p>Every league has a chat that only its people can see. Leagues that anyone can join use ready-made lines. Tap a message to report it or hide that person.</p><p>Each Monday, a recap says who won and who starred.</p>")}
  ${card("Reminders", `<p>Heave can remind you before a draft, when you have a score worth locking in or an open spot, and when you get a trade offer. ${user ? `Turn them on in <a href="#account">Account</a>.` : "Turn them on in Account once you've signed in."}</p>`)}
  ${card("Add Heave to your phone", "<p><b>iPhone:</b> open this site in Safari, tap Share, then Add to Home Screen.</p><p><b>Android:</b> open it in Chrome, tap the three dots, then Add to Home screen.</p>")}${SAFE_LINKS}`;
}
