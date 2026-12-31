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
  const held = l.mode === "season" ? q(sb.from("roster_spots").select("player_id, team_id").eq("league_id", l.id).is("to_date", null)) : null;
  // The best games in the country on the last day anyone played, and who has those players here.
  const best = async () => {
    if (!held) return [];
    const today = easternDay(), rows = await q(sb.from("game_stats").select("player_id, game_date, fp, players(id, name, team, position, jersey)").gte("game_date", isoDay(day(today) - 6 * DAY)).lt("game_date", today).order("game_date", { ascending: false }).order("fp", { ascending: false }).limit(12));
    const schools = await teamColors(rows.map((x) => x.players)), taken = await held;
    return rows.filter((x) => x.game_date === rows[0].game_date && schools.has(x.players.team)).slice(0, 3).map((x) => ({ ...x.players, fp: Number(x.fp), date: x.game_date, holder: all.find((t) => t.id === taken.find((y) => y.player_id === x.player_id)?.team_id) }));
  };
  const hot = async () => {
    if (!held) return [];
    const taken = await held;
    let query = sb.from("scouting").select("*").eq("missed", 0).gte("games", 5).gt("heat", 0);
    if (taken.length) query = query.not("id", "in", `(${taken.map((x) => Number(x.player_id)).join(",")})`);
    // The best 40 still out there, then whoever is hottest among them.
    return (await q(query.order("proj", { ascending: false }).order("id").limit(40))).filter((p) => hurtNow(p.id)?.status !== "out").sort((a, b) => b.heat - a.heat).slice(0, 3);
  };
  const [news, free, top] = await Promise.all([leagueNews(l, all, 2).catch(() => []), hot().catch(() => []), best().catch(() => [])]), everyone = [...free, ...top];
  return { news, free, top, colors: everyone.length ? await teamColors(everyone).catch(() => new Map()) : new Map() };
}

// Tonight shows from two hours before a tip-off until those games end.
const nextTip = (list) => list.find((x) => !x.over && x.at && x.at > Date.now());
const isTonight = (list) => list.some((x) => x.on) || (nextTip(list)?.at ?? Infinity) - Date.now() <= SOON;

const tipTime = (x) => (x.at ? clockTime(x.at) : "Today");
const tileState = (x) => (x.over ? (x.fp === null ? "Final" : `${x.fp.toFixed(1)} pts`) : x.on ? `${x.fp === null ? "" : `${x.fp.toFixed(1)} pts, `}${x.g.period > 0 ? gameClock(x.g) : "Playing now"}` : tipTime(x));
const upDown = ({ game: { a, x, y }, own }) => (!x && !y ? "No scores yet" : x === y ? "All tied up" : `${a === own ? "You're" : "Your side is"} ${x > y ? "up" : "down"} ${Math.abs(x - y).toFixed(1)}`);

// The two halves of the score, lit by both teams, used by both screens. `wide` is the scoreboard across the top of the tiles.
function scoreTile(c, wide) {
  const { a, b, x, y, when, under } = c.game, [glowA, litA, glowB, litB] = matchLights(a, b);
  const side = (t, n, note) => `<span><i>${teamLogo(t)}<b>${esc(t.name)}${note && !/^0-0/.test(note) ? `<small>${note}</small>` : ""}</b></i><strong>${n.toFixed(1)}</strong></span>`;
  return `<a class="tile t-score${wide ? " wide" : ""}" href="#league-${c.team.league_id}" style="--glow:${glowA};--lit:${litA};--glow2:${glowB};--lit2:${litB}"><span class="tile-top"><b>${esc(c.team.leagues.name)}</b><small>${when}</small></span><span class="sides">${side(a, x, under[0])}${side(b, y, under[1])}</span>
  ${x + y ? `<span class="odds-bar" aria-hidden="true"><i style="width:${(100 * x / (x + y)).toFixed(1)}%"></i></span>` : ""}${wide ? `<span class="t-odds" id="chance">${chanceHtml()}</span>` : ""}
  <span class="tile-top"><b>${upDown(c)}</b><small>${gameTime(c.game)}</small></span></a>`;
}
// The same odds as the Matchup page.
const chanceHtml = () => { const o = night.odds; return o?.open ? `<span><b>${Math.round(o.win[0] * 100)}% to win</b><small>On pace for ${o.proj[0].toFixed(0)}</small></span><span><b>${Math.round(o.win[1] * 100)}% to win</b><small>On pace for ${o.proj[1].toFixed(0)}</small></span>` : ""; };

const versusText = (g) => `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const nextDay = (d) => (d === isoDay(Date.parse(easternDay() + "T12:00:00Z") + DAY) ? "Tomorrow" : weekday(d, "short"));
function untilText(at) {
  const min = Math.max(0, Math.round((new Date(at) - Date.now()) / 6e4));
  return min >= 1440 ? `in ${count(Math.round(min / 1440), "day")}` : min >= 60 ? `in ${Math.floor(min / 60)}h ${min % 60}m` : `in ${min}m`;
}

// This week for me and my opponent: both rosters, each day's points, who's hot, and any trade waiting on me. Season leagues only.
async function myWeek(main) {
  const l = main.team.leagues, { a: own, b: foe, from, to } = main.game, id = l.id, ids = [own.id, foe.id], today = easternDay(), daily = l.lineup && !l.lock_in;
  if (l.mode !== "season") return null;
  const offer = shell.offers.find((o) => o.league_id === id && o.to_team === own.id);
  const [spots, points, lines, captains, lineups, standing, used, trade] = await Promise.all([
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(id, name, team, position, jersey)").in("team_id", ids).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id).in("team_id", ids).eq("week", from)),
    l.lineup ? q(sb.from("day_scores").select("*").eq("league_id", id).in("team_id", ids).eq("week", from)) : [],
    l.lineup ? q(sb.from("captains").select("*").in("team_id", ids).lte("week", from)) : [],
    daily ? q(sb.from("lineups").select("*").in("team_id", ids).lte("week", to).order("week", { ascending: false }).limit(200)) : [],
    l.lock_in ? q(sb.rpc("spots_now", { p_league: id })) : [],
    q(sb.rpc("moves_this_week", { p_team: own.id })).catch(() => null),
    offer ? q(sb.from("trades").select("*").eq("id", offer.id).maybeSingle()).catch(() => null) : null,
  ]);
  const on = spots.filter((s) => !s.to_date), mine = on.filter((s) => s.team_id === own.id).map((s) => s.player_id);
  const [games, proj, form, swap, colors] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(spots.filter((s) => !s.to_date || s.to_date > from).map((s) => s.players.team))]).gte("game_date", from).lte("game_date", to).order("starts_at")),
    on.length ? q(sb.from("player_projections").select("*").in("player_id", on.map((s) => s.player_id))) : [],
    mine.length ? q(sb.from("scouting").select("id, heat, games, missed, proj").in("id", mine).gte("games", 3).eq("missed", 0)).catch(() => []) : [],
    trade ? tradePlayers(tradeIds([trade])) : null,
    teamColors(on.map((s) => s.players)),
  ]);
  // Whoever is furthest above their season average, or my best player if nobody is.
  const fit = form.filter((p) => hurtNow(p.id)?.status !== "out"), hot = fit.filter((p) => p.games >= 5 && p.heat > 0).sort((a, b) => b.heat - a.heat)[0] || fit.sort((a, b) => b.proj - a.proj)[0];
  const [last, looks] = await Promise.all([
    hot ? q(sb.from("game_stats").select("game_date, opponent, fp").eq("player_id", hot.id).lt("game_date", today).order("game_date", { ascending: false }).limit(5)).catch(() => []) : [],
    trade ? teamColors([...swap.values()]).catch(() => new Map()) : null,
  ]);
  looks?.forEach((v, k) => colors.set(k, v));
  const who = (x) => on.find((s) => s.player_id === x)?.players, expect = (x) => Number(proj.find((p) => p.player_id === x)?.proj || 0);
  const lead = captainOn(captains.filter((c) => c.team_id === own.id), from);
  const earned = (t, d) => lines.filter((s) => s.team_id === t.id && s.counts && s.game_date === d).reduce((n, s) => n + Number(s.fp) * (s.captain ? 1.5 : 1), 0);
  return {
    spots, points, lines, captains, lineups, standing, games, colors, trade: trade && { ...trade, players: swap }, left: used === null ? null : Math.max(0, (l.lock_in ? 4 : 2) - used), adds: l.lock_in ? 4 : 2,
    days: !l.lineup ? null : weekDays(from).map((d) => ({ d, mine: earned(own, d), theirs: earned(foe, d), games: games.filter((g) => g.game_date === d && on.some((s) => s.team_id === own.id && s.players.team === g.team)).length ? on.filter((s) => s.team_id === own.id && games.some((g) => g.game_date === d && g.team === s.players.team)).length : 0 })),
    captain: !l.lineup ? undefined : who(lead) ? { p: who(lead), bonus: lines.filter((s) => s.team_id === own.id && s.captain && s.counts).reduce((n, s) => n + Number(s.fp) / 2, 0) } : null,
    heat: hot && last.length > 1 ? { p: who(hot.id), up: hot.heat > 0 && hot.games >= 5, last: last.reverse() } : null,
    // The top three on each side: points this week, and projections for before anyone has scored.
    scorers: [own, foe].map((t) => points.filter((s) => s.team_id === t.id && Number(s.points) > 0).map((s) => ({ id: s.player_id, p: spots.find((x) => x.player_id === s.player_id)?.players, points: Number(s.points) })).filter((s) => s.p).sort((x, y) => y.points - x.points).slice(0, 3)),
    stars: [own, foe].map((t) => on.filter((s) => s.team_id === t.id && hurtNow(s.player_id)?.status !== "out").map((s) => ({ id: s.player_id, p: s.players, points: expect(s.player_id) })).sort((x, y) => y.points - x.points).slice(0, 3)),
  };
}

// Works out the odds the way the Matchup page does, then puts them on the scoreboard.
async function weekOdds(main, week, me) {
  const l = main.team.leagues, { a, b, from, to, w } = main.game, today = easternDay(), daily = l.lineup && !l.lock_in;
  if (today < from) return;
  nightKey(`${l.id}-${w}-${[a.id, b.id]}`);
  $("chance").innerHTML = chanceHtml();
  const crew = (t) => {
    const rows = new Map(), of = (list) => list.filter((x) => x.team_id === t.id), all = of(week.spots), lines = of(week.lines), leader = captainOn(of(week.captains), from);
    for (const s of all) if (s.from_date <= to && !(s.to_date && (s.to_date <= from || s.to_date <= s.from_date))) {
      const score = of(week.points).find((x) => x.player_id === s.player_id);
      rows.set(s.player_id, { id: s.player_id, from: s.from_date, to: s.to_date, p: s.players, position: s.players.position, points: Number(score?.points || 0), games: score?.games || 0, note: "" });
    }
    const list = [...rows.values()].sort((x, y) => y.points - x.points);
    if (l.lock_in) return lockColumn(t, list, of(week.standing), lines, leader, 0, true);
    if (!daily) return { team: t, crew: list };
    for (const x of list) { x.captain = x.id === leader; x.on = new Set(lines.filter((s) => s.player_id === x.id && s.counts).map((s) => s.game_date)); }
    // Today's starters who haven't played yet, up to the 10 that count.
    const tonight = fiveOn(of(week.lineups), all, today), plays = (x) => week.games.find((g) => g.team === x.p.team && g.game_date === today && today >= x.from && (!x.to || today < x.to));
    list.filter((x) => tonight.includes(x.id) && plays(x) && !lines.some((s) => s.player_id === x.id && s.game_date === today)).sort((x, y) => ((plays(x).starts_at || "") < (plays(y).starts_at || "") ? -1 : 1))
      .slice(0, Math.max(0, STARTS - lines.filter((s) => s.counts).length)).forEach((x) => x.on.add(today));
    return { team: t, crew: list };
  };
  const rule = l.lock_in ? "lock" : daily ? "daily" : "best5", plan = await weekPlans(l, rule, [crew(a), crew(b)], from, to);
  if (!plan || me !== run || !$("chance")) return;
  night.odds = playOut(rule, plan.plans);
  $("chance").innerHTML = chanceHtml();
}

// The tiles, in rows of four. A tile with nothing to show is left out, and the others in its row spread out.
function boardHtml(main, day, next, around, week) {
  const l = main.team.leagues, id = l.id, { list, colors, ahead } = day, unread = shell.unread.get(id) || 0, spot = main.place, so = main.so;
  if (week) week.colors.forEach((v, k) => colors.set(k, v));
  around.colors.forEach((v, k) => colors.set(k, v));
  const tile = (href, kind, body, style = "") => ({ kind, html: (cls) => `<a class="tile ${kind} ${cls}" href="#${href}"${style ? ` style="${style}"` : ""}>${body}</a>` });
  const top = (title, side = "") => `<span class="tile-top"><b>${title}</b>${side}</span>`, small = (x) => `<small>${x}</small>`;
  const shine = (p) => `--glow:${glow(hex(colors.get(p.team)?.color) || "#3a424d")}`;
  const before = easternDay() < main.game.from, starts = before ? `Starts ${weekday(main.game.from, "long")}` : "";

  // My top three against theirs, with bars that meet in the middle.
  const [glowA, litA, glowB, litB] = matchLights(main.game.a, main.game.b), one = [day.best, day.rival].map((s) => (s ? [s] : []));
  const scored = !!(week?.scorers.some((x) => x.length) || day.best || day.rival), [ours, theirs] = !scored ? week?.stars || [[], []] : week?.scorers.some((x) => x.length) ? week.scorers : one;
  const high3 = Math.max(1, ...[...ours, ...theirs].map((s) => s.points)), rowsUp = Math.max(ours.length, theirs.length);
  const side3 = (s) => (s ? `<span>${badge(s.p, colors)}<span><b>${esc(lastName(s.p.name))}</b><strong>${s.points.toFixed(1)}</strong></span><i style="width:${Math.max(3, 100 * s.points / high3).toFixed(0)}%"></i></span>` : "<span></span>");
  const total = (x) => x.reduce((n, s) => n + s.points, 0), edge = total(ours) - total(theirs), many = `top ${scored ? "scorer" : "player"}${rowsUp > 1 ? "s" : ""}`;
  const verdict = Math.abs(edge) < 0.05 ? "Dead even." : `${edge > 0 ? "Your" : "Their"} ${many} ${rowsUp > 1 ? "are" : "is"} ${scored ? "" : "projected "}${Math.abs(edge).toFixed(1)} ahead.`;
  const duel = rowsUp ? tile(`league-${id}`, "t-duel", `${top(scored ? "Top scorers" : "Players to watch", small(scored ? "Points this week" : "Projected a game"))}<span class="names3"><b>${esc(main.game.a.name)}</b><b>${esc(main.game.b.name)}</b></span><span class="duel3">${Array.from({ length: rowsUp }, (_, i) => side3(ours[i]) + side3(theirs[i])).join("")}</span><span>${verdict}</span>`, `--glow:${glowA};--lit:${litA};--glow2:${glowB};--lit2:${litB}`) : null;

  // Each day's points for both teams, and how many of my players have a game on the days to come.
  const today = easternDay(), most = Math.max(1, ...(week?.days || []).flatMap((x) => [x.mine, x.theirs])), tall = (n) => `<i style="height:${Math.max(4, 100 * n / most).toFixed(0)}%"></i>`;
  const race = week?.days ? tile(`league-${id}`, "t-race", `${top("Day by day", small(starts || "You and them"))}<span class="race">${week.days.map((x) => `<span class="${x.d === today ? "now" : ""}">${x.d < today || x.mine || x.theirs ? `<span class="two">${tall(x.mine)}${tall(x.theirs)}</span>` : `<span class="soon"><b>${x.games}</b></span>`}<small>${x.d === today ? "Today" : weekday(x.d)}</small></span>`).join("")}</span><span>${week.days.some((x) => x.d >= today) ? "The numbers are how many of your players have a game." : ""}</span>`, `--lit:${litA};--lit2:${litB}`) : null;

  const h = week?.heat, high = h && Math.max(...h.last.map((g) => Number(g.fp)), 1);
  const heat = h ? tile(`player-${Number(h.p.id)}`, "t-heat", `${top(h.up ? `${esc(lastName(h.p.name))} is heating up` : `${esc(lastName(h.p.name))} lately`, small(`Last ${h.last.length} games`))}<span class="heat">${badge(h.p, colors)}<span class="hbars">${h.last.map((g) => `<span><small>${Number(g.fp).toFixed(0)}</small><i style="height:${Math.max(4, 78 * Number(g.fp) / high).toFixed(0)}px"></i><small>${shortDate(Date.parse(g.game_date + "T12:00:00Z"))}</small></span>`).join("")}</span></span>`, shine(h.p)) : null;

  // The top of the standings. If I'm further down, my row takes the last line.
  const near = spot?.table?.slice(0, 4) || [], me = spot?.table?.find((x) => x.me);
  if (me && !near.includes(me)) near[near.length - 1] = me;
  const place = tile(`table/${id}`, "t-place", near.length ? `${top("Your place", `<strong>${spot.n}</strong>`)}<ol>${near.map((x) => `<li${x.me ? ' class="me"' : ""}><i>${x.n}</i><span>${esc(x.team.name)}</span><b>${x.has}</b></li>`).join("")}</ol>` : `<b>Your place</b>${spot ? `<strong>${spot.n}</strong><span>${spot.note}</span>` : `<span>Shows up after your first game.</span>`}`);

  // My record, and my place after each week once there are enough to draw a line.
  const line = so?.climb?.length > 1 ? so.climb : null, size = main.all.length;
  const path = line?.map((n, i) => `${i ? "L" : "M"}${(4 + 192 * i / (line.length - 1)).toFixed(1)} ${(6 + 48 * (n - 1) / Math.max(1, size - 1)).toFixed(1)}`).join("");
  const record = so ? tile(`table/${id}`, "t-season", `${top("Your season", `<strong>${so.record}</strong>`)}${line ? `<svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg><span class="ends"><small>Week 1: ${nth(line[0])}</small><small>Now: ${nth(line.at(-1))}</small></span>` : ""}
    ${so.run.length ? `<span class="wl">${so.run.slice(-5).map((x) => `<i class="${x}">${x.toUpperCase()}</i>`).join("")}</span>` : `<span>${so.starts > today ? `Your first game starts ${weekday(so.starts, "long")}.` : "Your first result comes in Monday."}</span>`}`) : null;

  const cap = week?.captain, captain = cap ? tile(`squad/${id}`, "t-cap", `<b>Your captain</b><span class="cap-who">${badge(cap.p, colors)}<span><b>${esc(lastName(cap.p.name))}</b><small>1.5x points</small></span></span>${cap.bonus > 0 ? `<span class="star-pts"><strong>+${cap.bonus.toFixed(1)}</strong><small>bonus points<br>this week</small></span>` : `<span>No bonus points yet${before ? `, week starts ${weekday(main.game.from, "long")}` : " this week"}.</span>`}`, shine(cap.p))
    : cap === null ? tile(`squad/${id}`, "t-cap", `<b>Your captain</b><span>Nobody yet. Your captain's points count 1.5 times.</span><i class="btn">Pick one</i>`, "--glow:#3a3f48") : null;
  const moves = week && week.left !== null ? tile(`players/${id}`, "t-moves", `<b>Pickups left</b><strong>${week.left}</strong><span class="dots" aria-hidden="true">${Array.from({ length: week.adds }, (_, i) => `<i${i < week.left ? ' class="in"' : ""}></i>`).join("")}</span><span>You get ${week.adds} a week, new every Monday.</span>`) : null;

  // Today's players, then whoever plays next, so there's always something to look forward to.
  const row = (x, sub, when, live) => `<li>${badge(x.p, colors)}<span><b>${esc(lastName(x.p.name))}</b><small>${sub}</small></span><small class="${live ? "live" : ""}">${when}</small></li>`;
  const rows = [...list.slice(0, 3).map((x) => row(x, x.bench ? "On your bench" : versusText(x.g), tileState(x), x.on)),
    ...ahead.filter((x) => !list.some((y) => y.id === x.id)).slice(0, Math.max(0, 3 - list.length)).map((x) => row(x, versusText(x.g), nextDay(x.g.game_date)))];
  const playing = tile(`squad/${id}`, "t-playing", `${top(list.length ? "Playing today" : "Up next", list.length > 3 ? small(`${list.length - 3} more`) : "")}${rows.length ? `<ul>${rows.join("")}</ul>` : "<span>None of your players have a game coming up.</span>"}`);

  const seats = Array.from({ length: 8 }, (_, i) => `<i${i < next.people ? ' class="in"' : ""}></i>`).join("");
  const draft = next.at ? tile(next.mine ? `league-${next.mine}` : "start", "draft", `<span class="tile-top"><b>${next.mine ? "Your public draft" : "Public draft"}</b><small id="until">${untilText(next.at)}</small></span><strong>${clockTime(next.at)}</strong>
    <span class="seats"><span aria-hidden="true">${seats}</span><small>${Math.min(8, next.people || 0)} of 8 in</small></span><span>${next.mine ? `Drafts ${draftDay(next.at)}` : `<i class="btn">Join for ${draftDay(next.at)}</i>`}</span>`) : null;

  const news = around.news.map((x) => x.replace(/<\/?a\b[^>]*>/g, "")).join(""); // the whole tile is one link already
  const chat = tile(`${unread || !news ? "chat" : "table"}/${id}`, "t-news", `${top("League news", unread ? `<em>${unread > 99 ? "99+" : unread} in chat</em>` : "")}${news ? `<div>${news}</div>` : `<span>${unread ? "Your league is talking." : "No trades or pickups yet. Say hello in the chat."}</span>`}`);
  const three = (kind, title, side, players, words) => (players.length ? { kind, html: (cls) => `<section class="tile t-hot ${kind} ${cls}">${top(title, side)}<div>${players.map((p) => `<a href="#player-${Number(p.id)}">${badge(p, colors)}<span><b>${esc(p.name)}</b><small>${schoolSpot(p)}</small><em>${words(p)}</em></span></a>`).join("")}</div></section>` } : null);
  const hot = three("t-free", "Hot free agents", `<a href="#players/${id}">See all</a>`, around.free, (p) => `${signed(p.heat)} a game lately`);
  const when = around.top[0]?.date, best = three("t-top", `Best in college ${when === isoDay(Date.parse(today + "T12:00:00Z") - DAY) ? "last night" : when ? `on ${weekday(when, "long")}` : ""}`, small("Fantasy points"), around.top, (p) => `${p.fp.toFixed(1)}, ${p.holder ? (p.holder === main.own ? "yours" : "taken") : "still free"}`);
  const start = !hot && !best ? tile("start", "t-start", `<span><b>Start or join a league</b>Friends or robots</span><i class="btn">Start</i>`) : null;

  // A trade someone sent me. Their `give` is what I'd get.
  const t = week?.trade, sum = (ids) => ids.reduce((n, x) => n + Number(t.players.get(x)?.proj || 0), 0), gain = t ? sum(t.give) - sum(t.get) : 0, face = (ids) => { const p = t.players.get(ids[0]); return p ? badge(p, colors) : ""; };
  const trade = t ? tile(`trades/${id}`, "t-trade", `<b>${esc(main.all.find((x) => x.id === t.from_team)?.name || "Someone")} sent you a trade</b><span class="swap"><span>${face(t.give)}<span><small>You get</small><b>${namesOf(t.give, t.players)}</b></span></span><span>${face(t.get)}<span><small>You give</small><b>${namesOf(t.get, t.players)}</b></span></span></span><span>${Math.abs(gain) < 0.05 ? "Even" : `${signed(gain)} projected points a game`}</span><i class="btn">Look at it</i>`) : null;

  // How wide each tile in a row is, out of four.
  const WIDE = { 1: [4], 2: [2, 2], 3: [2, 1, 1], 4: [1, 1, 1, 1] };
  const lay = (tiles, sizes) => { const on = tiles.filter(Boolean), wide = sizes || WIDE[on.length]; return on.map((x, i) => x.html(`w${wide?.[i] || 1}${on.length % 2 && on.length > 1 && !i ? " full" : ""}`)).join(""); };
  const score = { html: (cls) => scoreTile(main, true).replace("t-score wide", `t-score wide ${cls}`) }, side = [race, heat].filter(Boolean);
  const middle = duel && side.length ? duel.html("w2 tall") + side.map((x) => x.html(`w2${side.length < 2 ? " tall" : ""}`)).join("") : lay([duel, ...side]);
  return `<div class="tiles-board">${lay([score, draft], draft ? [3, 1] : [4])}${trade ? trade.html("w4") : ""}${middle}${lay([place, record, captain, moves].filter(Boolean).concat(record || captain || moves ? [] : start))}${lay([playing, chat])}${lay([hot, best, record || captain || moves ? start : null])}</div>`;
}

// Today: four boxes. The score, the one thing to do, who plays today, and league news. Everything else has a page of its own.
function todayHtml(main, day, around, needs) {
  const l = main.team.leagues, id = l.id, { list, colors, ahead } = day, unread = shell.unread.get(id) || 0, spot = main.place, so = main.so;
  const top = (title, side = "") => `<span class="tile-top"><b>${title}</b>${side}</span>`, small = (x) => `<small>${x}</small>`;
  // What runs out first goes on top, and the rest wait behind it.
  const [first, ...more] = needs, next = list.find((x) => !x.over && !x.on && !x.bench) || ahead[0];
  const link = (x) => `<a href="#${x.href}"><span><b>${x.text}</b>${shell.mine.length > 1 ? small(esc(x.league.name)) : ""}</span>${icon("next")}</a>`;
  const todo = first ? `<section class="tile t-do w4"><span class="tile-top"><b>${first.title || first.text}</b></span>${first.note ? `<span>${first.note}</span>` : ""}<a class="cta" href="#${first.href}">${first.button}</a>${more.length ? `<details><summary>${count(more.length, "more thing")} to do</summary>${more.map(link).join("")}</details>` : ""}</section>`
    : `<section class="tile t-do set w4"><span class="tile-top"><b>${icon("check")}Nothing to do right now</b></span></section>`;
  // Close to a tip-off this box counts down to it.
  const tip = nextTip(list), soon = tip && tip.at - Date.now() <= SOON, live = list.filter((x) => x.on && !x.bench).length;
  const row = (x, sub, when, on) => `<li>${badge(x.p, colors)}<span><b>${esc(lastName(x.p.name))}</b><small>${sub}</small></span><small class="${on ? "live" : ""}">${when}</small></li>`;
  const starts = list.filter((x) => !x.bench), rows = starts.length ? starts.map((x) => row(x, versusText(x.g), tileState(x), x.on)) : ahead.slice(0, 3).map((x) => row(x, versusText(x.g), nextDay(x.g.game_date)));
  const playing = `<a class="tile t-playing w2" href="#squad/${id}">${soon ? `<span class="t-tip"><span><b>${esc(lastName(tip.p.name))}</b> tips off in</span><strong id="count" role="timer">${countdown(tip.at - Date.now())}</strong></span>` : top(starts.length ? "Playing today" : "Up next", live ? `<small class="live">${live} live</small>` : "")}${rows.length ? `<ul>${rows.join("")}</ul>` : "<span>None of your players have a game coming up.</span>"}</a>`;
  const news = around.news.map((x) => x.replace(/<\/?a\b[^>]*>/g, "")).join("");
  const chat = `<a class="tile t-news w2" href="#${unread ? "chat" : "table"}/${id}">${top("League news", unread ? `<em>${unread > 99 ? "99+" : unread} in chat</em>` : "")}<div>${spot ? `<p><b>You're ${spot.n}</b> ${spot.note}${so && so.record !== "0-0" ? `, ${so.record}` : ""}</p>` : ""}${news}</div></a>`;
  const score = scoreTile(main, true).replace("t-score wide", "t-score wide w4");
  return `<div class="tiles-board four">${score}${todo}${playing}${chat}</div>`;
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
  return `<div class="tonight"><div class="tip-off">${head}</div>${scoreTile(main)}
  <section class="t-games"><h2>Your players today</h2><div class="time-track">${ticks}<i class="now" style="left:${at(Date.now()).toFixed(2)}%"><b>Now</b></i><ol>${rows}</ol></div></section>
  ${next.at ? `<a class="tile t-start" href="#${next.mine ? `league-${next.mine}` : "start"}"><span><b>${next.mine ? "Your public draft" : "Public draft"}, ${clockTime(next.at)}</b>${next.mine ? `Drafts ${draftDay(next.at)}` : `Drafts ${draftDay(next.at)}. Robots take any empty spots.`}</span><i class="btn">${next.mine ? "Open" : "Join"}</i></a>` : ""}
  <p class="plain-links"><button type="button" class="plain" id="tiles">Show my tiles</button><a href="#start">Start or join a league</a></p></div>`;
}

// Picks the screen and keeps it fresh: it switches by itself when a tip-off gets close.
async function dayView(mine, next, me) {
  const main = mine.teams.find((c) => c.game), [day, around, week] = await Promise.all([myDay(mine.teams, main), myLeagueNow(main), myWeek(main).catch(() => null)]);
  if (me !== run) return null;
  const tonight = isTonight(day.list), tip = nextTip(day.list), show = tonight && !tiles.board;
  if (!tonight) tiles.board = false;
  return {
    main, trade: !show && !!week?.trade, html: todayHtml(main, day, around, mine.needs),
    wake() {
      const again = () => (document.hidden || $("sheet") ? (timer = setTimeout(again, 5000)) : render());
      const waits = [day.list.some((x) => x.on) ? 6e4 : 3e5];
      if (tip) waits.push(tip.at - Date.now() + 1000, ...(tonight ? [] : [tip.at - SOON - Date.now() + 1000]));
      timer = setTimeout(again, Math.max(1000, Math.min(...waits)));
      $("tiles")?.addEventListener("click", () => { tiles.board = !tiles.board; scrollTo(0, 0); render(); });
      tilesIn(document.querySelector(".tiles-board"));
      if ($("chance") && week) weekOdds(main, week, me).catch(() => {}); // the page is fine without them
      if ($("until")) { const tick = setInterval(() => (me === run && $("until") ? ($("until").textContent = untilText(next.at)) : clearInterval(tick)), 3e4); }
      const box = $("count");
      if (box) { const tick = setInterval(() => (me === run && box.isConnected ? (box.textContent = countdown(tip.at - Date.now())) : clearInterval(tick)), 1000); }
    },
  };
}
