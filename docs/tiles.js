// Home for someone with a game on: a board of tiles, or Tonight when one of their players is about to tip off.
// Uses the helpers in app.js, team.js, lineup.js and home.js.
const SOON = 2 * 36e5; // Tonight takes over this long before a tip-off
const tiles = { board: false }; // someone on Tonight asked for the tiles instead

// My players with a game today, in tip-off order, plus this week's best player in one league.
async function myDay(cards, main) {
  const today = easternDay(), active = cards.filter((c) => c.team.leagues.status === "active").map((c) => c.team), ids = active.map((t) => t.id);
  const monday = mondayOf(today), weekly = main.team.leagues.mode === "season", foe = weekly ? main.game.b : null;
  const [spots, lineups, captains, week, sevens] = await Promise.all([
    q(sb.from("roster_spots").select("team_id, player_id, from_date, to_date, players!roster_spots_player_id_fkey(name, team, position, jersey)").in("team_id", ids).is("to_date", null).order("id")),
    q(sb.from("lineups").select("team_id, week, starters").in("team_id", ids).lte("week", today).order("week", { ascending: false }).limit(200)),
    q(sb.from("captains").select("team_id, week, player_id").in("team_id", foe ? [...ids, foe.id] : ids).lte("week", today).order("week", { ascending: false }).limit(100)),
    weekly ? q(sb.from("player_week_scores").select("team_id, player_id, points").eq("league_id", main.team.league_id).in("team_id", [main.team.id, foe.id]).eq("week", monday)) : [],
    active.some((t) => t.leagues.lock_in) ? q(sb.from("stints").select("team_id, player_id").in("team_id", ids).is("left_at", null)) : [],
  ]);
  const schools = [...new Set(spots.map((s) => s.players.team))], players = [...new Set(spots.map((s) => s.player_id))];
  if (!players.length) return { list: [], best: null, rival: null, colors: new Map(), next: null, ahead: [] };
  const [games, stats, colors, coming] = await Promise.all([
    q(sb.from("today_games").select("*").in("team", schools)),
    q(sb.from("game_stats").select("player_id, fp").in("player_id", players).eq("game_date", today)),
    teamColors(spots.map((s) => s.players)),
    q(sb.from("team_games").select("team, opponent, site, game_date, starts_at").in("team", schools).gt("game_date", today).order("game_date").order("starts_at").limit(100)),
  ]);
  const captain = (team) => captainOn(captains.filter((c) => c.team_id === team), monday);
  const list = [], seen = new Set();
  for (const team of active) {
    const own = spots.filter((s) => s.team_id === team.id), five = team.leagues.lock_in ? sevens.filter((x) => x.team_id === team.id).map((x) => x.player_id) : fiveOn(lineups.filter((x) => x.team_id === team.id), own, today);
    for (const s of own) {
      const g = games.find((x) => x.team === s.players.team);
      if (!g || seen.has(s.player_id) || s.from_date > today || /postpone|cancel|abandon/i.test(g.state || "")) continue;
      seen.add(s.player_id); // in two leagues, a player shows once
      const at = g.starts_at ? Date.parse(g.starts_at) : null, stat = stats.find((x) => x.player_id === s.player_id);
      const over = g.final || /^finished/i.test(g.state || "") || (at && Date.now() > at + 4 * 36e5);
      list.push({ id: s.player_id, p: s.players, g, at, over, on: !over && !!at && at <= Date.now(), league: team.league_id, bench: !!team.leagues.lineup && !five.includes(s.player_id), fp: stat ? Number(stat.fp) : null });
    }
  }
  list.sort((a, b) => (a.at || Infinity) - (b.at || Infinity) || a.bench - b.bench);
  // Each side's best player this week. Theirs isn't on my roster, so look up who it is.
  const top = (team) => week.filter((x) => x.team_id === team).map((x) => ({ id: x.player_id, points: Number(x.points) * (main.team.leagues.lineup && x.player_id === captain(team) ? 1.5 : 1) })).filter((x) => x.points > 0).sort((x, y) => y.points - x.points)[0];
  const mine = top(main.team.id), theirs = foe && top(foe.id), star = mine && spots.find((s) => s.player_id === mine.id);
  const them = theirs ? await q(sb.from("players").select("id, name, team, position, jersey").eq("id", theirs.id).maybeSingle()).catch(() => null) : null;
  if (them && !colors.has(them.team)) (await teamColors([them])).forEach((v, k) => colors.set(k, v));
  // Who plays next after today, soonest first.
  const ahead = spots.filter((s) => s.team_id === main.team.id).map((s) => ({ id: s.player_id, p: s.players, g: coming.find((g) => g.team === s.players.team) })).filter((x) => x.g)
    .sort((x, y) => (x.g.starts_at || x.g.game_date).localeCompare(y.g.starts_at || y.g.game_date));
  return { list, colors, ahead, best: star ? { ...mine, p: star.players, next: coming.find((g) => g.team === star.players.team) } : null, rival: them ? { ...theirs, p: them } : null, next: coming[0] || null };
}

// What's going on around my league: the latest moves, and free agents playing better than usual. Home still works without either.
async function myLeagueNow({ team, all }) {
  const l = team.leagues;
  const hot = async () => {
    if (l.mode !== "season") return [];
    const taken = await q(sb.from("roster_spots").select("player_id").eq("league_id", l.id).is("to_date", null));
    let query = sb.from("scouting").select("*").eq("missed", 0).gte("games", 5).gt("heat", 0);
    if (taken.length) query = query.not("id", "in", `(${taken.map((x) => Number(x.player_id)).join(",")})`);
    // The best 40 still out there, then whoever is hottest among them.
    return (await q(query.order("proj", { ascending: false }).order("id").limit(40))).sort((a, b) => b.heat - a.heat).slice(0, 3);
  };
  const [news, free] = await Promise.all([leagueNews(l, all, 2).catch(() => []), hot().catch(() => [])]);
  return { news, free, colors: free.length ? await teamColors(free).catch(() => new Map()) : new Map() };
}

// Tonight shows from two hours before a tip-off until those games end.
const nextTip = (list) => list.find((x) => !x.over && x.at && x.at > Date.now());
const isTonight = (list) => list.some((x) => x.on) || (nextTip(list)?.at ?? Infinity) - Date.now() <= SOON;

const tipTime = (x) => (x.at ? clockTime(x.at) : "Today");
const tileState = (x) => (x.over ? (x.fp === null ? "Final" : `${x.fp.toFixed(1)} pts`) : x.on ? `${x.fp === null ? "" : `${x.fp.toFixed(1)} pts, `}${x.g.period > 0 ? gameClock(x.g) : "Playing now"}` : tipTime(x));
const upDown = ({ game: { a, x, y }, own }) => (!x && !y ? "No scores yet" : x === y ? "All tied up" : `${a === own ? "You're" : "Your side is"} ${x > y ? "up" : "down"} ${Math.abs(x - y).toFixed(1)}`);

// The two halves of the score, lit by both teams, used by both screens. `day` adds each side's best player.
function scoreTile(c, day) {
  const { a, b, x, y, when, under } = c.game, [glowA, litA, glowB, litB] = matchLights(a, b);
  const star = (s) => (s ? `<span class="s-star">${badge(s.p, day.colors)}<span>${esc(lastName(s.p.name))}<small>${s.points.toFixed(1)} pts</small></span></span>` : "<span></span>");
  const side = (t, n, note) => `<span><i>${teamLogo(t)}<b>${esc(t.name)}${note && !/^0-0/.test(note) ? `<small>${note}</small>` : ""}</b></i><strong>${n.toFixed(1)}</strong></span>`;
  return `<a class="tile t-score" href="#league-${c.team.league_id}" style="--glow:${glowA};--lit:${litA};--glow2:${glowB};--lit2:${litB}"><span class="tile-top"><b>${esc(c.team.leagues.name)}</b><small>${when}</small></span><span class="sides">${side(a, x, under[0])}${side(b, y, under[1])}</span>
  ${x + y ? `<span class="odds-bar" aria-hidden="true"><i style="width:${(100 * x / (x + y)).toFixed(1)}%"></i></span>` : ""}${day?.best || day?.rival ? `<span class="s-stars">${star(day.best)}${star(day.rival)}</span>` : ""}
  <span class="tile-top"><b>${upDown(c)}</b><small>${gameTime(c.game)}</small></span></a>`;
}

const versusText = (g) => `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const nextDay = (d) => (d === isoDay(Date.parse(easternDay() + "T12:00:00Z") + DAY) ? "Tomorrow" : weekday(d, "short"));
function untilText(at) {
  const min = Math.max(0, Math.round((new Date(at) - Date.now()) / 6e4));
  return min >= 1440 ? `in ${count(Math.round(min / 1440), "day")}` : min >= 60 ? `in ${Math.floor(min / 60)}h ${min % 60}m` : `in ${min}m`;
}

function boardHtml(main, day, next, around) {
  const l = main.team.leagues, id = l.id, { best, list, colors, ahead } = day, unread = shell.unread.get(id) || 0, spot = main.place;
  const tile = (href, kind, title, big, note) => `<a class="tile ${kind}" href="#${href}"><b>${title}</b>${big ? `<strong>${big}</strong>` : ""}<span>${note}</span></a>`;
  const share = main.game.a === main.own && main.game.x ? Math.round(100 * (best?.points || 0) / main.game.x) : 0;
  // Before anyone has scored, look ahead to the next of my players to take the floor.
  const shine = (p) => glow(hex(colors.get(p.team)?.color) || "#3a424d"), watch = list.find((x) => !x.over && !x.bench) || ahead[0];
  const star = best ? `<a class="tile t-star" href="#player-${Number(best.id)}" style="--glow:${shine(best.p)}"><b>Your best this week</b>${badge(best.p, colors)}<span><b>${esc(best.p.name)}</b><small>${schoolSpot(best.p)}</small></span>
    <span class="star-pts"><strong>${best.points.toFixed(1)}</strong><small>points${share ? `<br>${share}% of your score` : ""}</small></span>${best.next ? `<small>Next: ${nextDay(best.next.game_date)} ${versusText(best.next)}</small>` : ""}</a>`
    : watch ? `<a class="tile t-star" href="#player-${Number(watch.id)}" style="--glow:${shine(watch.p)}"><b>Player to watch</b>${badge(watch.p, colors)}<span><b>${esc(watch.p.name)}</b><small>${schoolSpot(watch.p)}</small></span><small>${list.includes(watch) ? (watch.on ? "Playing now" : tipTime(watch)) : nextDay(watch.g.game_date)} ${versusText(watch.g)}</small></a>`
    : tile(`squad/${id}`, "t-star", "Your best this week", "", "Shows up after your first game.");

  // Today's players, then whoever plays next, so there's always something to look forward to.
  const line = (x, sub, when, live) => `<li>${badge(x.p, colors)}<span><b>${esc(lastName(x.p.name))}</b><small>${sub}</small></span><small class="${live ? "live" : ""}">${when}</small></li>`;
  const rows = [...list.slice(0, 3).map((x) => line(x, x.bench ? "On your bench" : versusText(x.g), tileState(x), x.on)),
    ...ahead.filter((x) => !list.some((y) => y.id === x.id)).slice(0, Math.max(0, 3 - list.length)).map((x) => line(x, versusText(x.g), nextDay(x.g.game_date)))];
  const playing = `<a class="tile t-playing" href="#squad/${id}"><span class="tile-top"><b>${list.length ? "Playing today" : "Up next"}</b>${list.length > 3 ? `<small>${list.length - 3} more</small>` : ""}</span>${rows.length ? `<ul>${rows.join("")}</ul>` : "<span>None of your players have a game coming up.</span>"}</a>`;

  const seats = Array.from({ length: 8 }, (_, i) => `<i${i < next.people ? ' class="in"' : ""}></i>`).join("");
  const draft = next.at ? `<a class="tile draft" href="#${next.mine ? `league-${next.mine}` : "start"}"><span class="tile-top"><b>${next.mine ? "Your public draft" : "Public draft"}</b><small id="until">${untilText(next.at)}</small></span><strong>${clockTime(next.at)}</strong>
    <span class="seats"><span aria-hidden="true">${seats}</span><small>${Math.min(8, next.people || 0)} of 8 in</small></span><span>${next.mine ? `Drafts ${draftDay(next.at)}` : `<u>Join for ${draftDay(next.at)}</u>`}</span></a>` : "";

  // The top of the standings. If I'm further down, my row takes the last line.
  const near = spot?.table?.slice(0, draft ? 4 : 8) || [], me = spot?.table?.find((x) => x.me);
  if (me && !near.includes(me)) near[near.length - 1] = me;
  const place = near.length ? `<a class="tile t-place" href="#table/${id}"><span class="tile-top"><b>Your place</b><strong>${spot.n}</strong></span><ol>${near.map((x) => `<li${x.me ? ' class="me"' : ""}><i>${x.n}</i><span>${esc(x.team.name)}</span><b>${x.has}</b></li>`).join("")}</ol></a>`
    : tile(`table/${id}`, "t-place", "Your place", spot ? spot.n : "-", spot ? spot.note : "Shows up after your first game.");

  const news = around.news.map((x) => x.replace(/<\/?a\b[^>]*>/g, "")).join(""); // the whole tile is one link already
  const chat = `<a class="tile t-news" href="#${unread || !news ? "chat" : "table"}/${id}"><span class="tile-top"><b>League news</b>${unread ? `<em>${unread > 99 ? "99+" : unread} in chat</em>` : ""}</span>${news ? `<div>${news}</div>` : `<span>${unread ? "Your league is talking." : "No trades or pickups yet. Say hello in the chat."}</span>`}</a>`;
  const hot = around.free.length ? `<section class="tile t-hot"><span class="tile-top"><b>Hot free agents</b><a href="#players/${id}">See all</a></span><div>${around.free.map((p) => `<a href="#player-${Number(p.id)}">${badge(p, around.colors)}<span><b>${esc(p.name)}</b><small>${schoolSpot(p)}</small><em>${signed(p.heat)} a game lately</em></span></a>`).join("")}</div></section>`
    : `<a class="tile t-start" href="#start"><span><b>Start or join a league</b>Friends or robots</span><i class="btn">Start</i></a>`;
  return `<div class="tiles-board${draft ? "" : " no-draft"}">${scoreTile(main, day)}${star}${draft}${place}${playing}${chat}${hot}</div>`;
}

function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), two = (n) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

function tonightHtml(main, day, next) {
  const HOUR = 36e5, { list, colors } = day, tip = nextTip(list), live = list.filter((x) => x.on);
  const timed = list.filter((x) => x.at), LONG = 2.1 * HOUR;
  // Start at the hour of the first game still worth seeing, and end when the last one should.
  const from = Math.floor(Math.min(Date.now(), ...timed.filter((x) => !x.over || x.at > Date.now() - 4 * HOUR).map((x) => x.at)) / HOUR) * HOUR;
  const to = Math.max(from + 5 * HOUR, Math.ceil(Math.max(...timed.map((x) => x.at + LONG)) / HOUR) * HOUR), at = (t) => (Math.min(Math.max(t, from), to) - from) / (to - from) * 100;
  const hours = Math.round((to - from) / HOUR), step = hours > 7 ? 2 : 1;
  const ticks = Array.from({ length: Math.ceil(hours / step) }, (_, i) => from + i * step * HOUR).filter((t) => Math.abs(at(t) - at(Date.now())) > 5).map((t) => `<i class="tick" style="left:${at(t).toFixed(2)}%">${new Date(t).toLocaleTimeString([], { hour: "numeric" })}</i>`).join("");
  const rows = timed.map((x) => `<li><a class="${x.over ? "over" : x.on ? "live" : ""}" href="#player-${Number(x.id)}" style="--at:${at(x.at).toFixed(2)}%;--long:${(LONG / (to - from) * 100).toFixed(2)}%">${badge(x.p, colors)}<span><b>${esc(lastName(x.p.name))}</b><small>${tileState(x)}${x.bench ? ", on your bench" : ""}</small></span></a></li>`).join("");
  const head = tip ? `<p><b>${esc(tip.p.name)}</b> tips off in</p><strong id="count" role="timer">${countdown(tip.at - Date.now())}</strong><p>${tip.g.site === "away" ? "at" : "vs"} ${esc(tip.g.opponent)}, ${clockTime(tip.at)}${tip.bench ? `. On your bench. <a href="#squad/${tip.league}">Set your starters</a>` : ""}</p>`
    : `<p>Playing now</p><strong>${live.length === 1 ? esc(lastName(live[0].p.name)) : `${live.length} players`}</strong><p>Scores update during games.</p>`;
  return `<div class="tonight"><div class="tip-off">${head}</div>${scoreTile(main, day)}
  <section class="t-games"><h2>Your players today</h2><div class="time-track">${ticks}<i class="now" style="left:${at(Date.now()).toFixed(2)}%"><b>Now</b></i><ol>${rows}</ol></div></section>
  ${next.at ? `<a class="tile t-start" href="#${next.mine ? `league-${next.mine}` : "start"}"><span><b>${next.mine ? "Your public draft" : "Public draft"}, ${clockTime(next.at)}</b>${next.mine ? `Drafts ${draftDay(next.at)}` : `Drafts ${draftDay(next.at)}. Robots take any empty spots.`}</span><i class="btn">${next.mine ? "Open" : "Join"}</i></a>` : ""}
  <p class="plain-links"><button type="button" class="link" id="tiles">Show my tiles</button><a href="#start">Start or join a league</a></p></div>`;
}

// Picks the screen and keeps it fresh: it switches by itself when a tip-off gets close.
async function dayView(mine, next, me) {
  const main = mine.teams.find((c) => c.game), [day, around] = await Promise.all([myDay(mine.teams, main), myLeagueNow(main)]);
  if (me !== run) return null;
  const tonight = isTonight(day.list), tip = nextTip(day.list), show = tonight && !tiles.board;
  if (!tonight) tiles.board = false;
  return {
    main, html: show ? tonightHtml(main, day, next) : boardHtml(main, day, next, around) + (tonight ? `<p class="plain-links"><button type="button" class="link" id="tiles">Show tonight's games</button></p>` : ""),
    wake() {
      const again = () => (document.hidden || $("sheet") ? (timer = setTimeout(again, 5000)) : render());
      const waits = [day.list.some((x) => x.on) ? 6e4 : 3e5];
      if (tip) waits.push(tip.at - Date.now() + 1000, ...(tonight ? [] : [tip.at - SOON - Date.now() + 1000]));
      timer = setTimeout(again, Math.max(1000, Math.min(...waits)));
      $("tiles")?.addEventListener("click", () => { tiles.board = !tiles.board; scrollTo(0, 0); render(); });
      tilesIn(document.querySelector(".tiles-board"));
      if ($("until")) { const tick = setInterval(() => (me === run && $("until") ? ($("until").textContent = untilText(next.at)) : clearInterval(tick)), 3e4); }
      const box = $("count");
      if (box) { const tick = setInterval(() => (me === run && box.isConnected ? (box.textContent = countdown(tip.at - Date.now())) : clearInterval(tick)), 1000); }
    },
  };
}
