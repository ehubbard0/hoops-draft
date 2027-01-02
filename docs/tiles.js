// Today, for someone with a game on: the score, the one thing to do, who plays today, and league news.
// Uses the helpers in app.js, team.js, lineup.js, plan.js and home.js.
const SOON = 2 * 36e5; // the countdown shows this long before a tip-off

// My starters with a game today, in tip-off order, and who plays next.
async function myDay(cards, main) {
  const today = easternDay(), opens = main.team.leagues.starts_on, early = opens > today, active = cards.filter((c) => c.team.leagues.status === "active").map((c) => c.team), ids = active.map((t) => t.id);
  const [spots, sevens] = await Promise.all([
    q(sb.from("roster_spots").select("team_id, player_id, from_date, to_date, players!roster_spots_player_id_fkey(name, team, position, jersey)").in("team_id", ids).is("to_date", null).order("id")),
    active.some((t) => t.leagues.lock_in) ? q(sb.from("stints").select("team_id, player_id").in("team_id", ids).is("left_at", null)) : [],
  ]);
  const schools = [...new Set(spots.map((s) => s.players.team))], players = [...new Set(spots.map((s) => s.player_id))];
  if (!players.length) return { list: [], colors: new Map(), ahead: [], seven: [] };
  const [games, stats, colors, coming] = await Promise.all([
    q(sb.from("today_games").select("*").in("team", schools)),
    q(sb.from("game_stats").select(`player_id, ${LINE}`).in("player_id", players).eq("game_date", today)),
    teamColors(spots.map((s) => s.players)),
    q(sb.from("team_games").select("team, opponent, site, game_date, starts_at").in("team", schools)[early ? "gte" : "gt"]("game_date", early ? opens : today).order("game_date").order("starts_at").limit(100)),
  ]);
  const list = [], seen = new Set();
  for (const team of active) {
    const own = spots.filter((s) => s.team_id === team.id), seven = sevens.filter((x) => x.team_id === team.id).map((x) => x.player_id);
    for (const s of own) {
      const g = games.find((x) => x.team === s.players.team);
      if (!g || team.leagues.starts_on > today || (team.leagues.mode === "season" && !seven.includes(s.player_id)) || seen.has(s.player_id) || s.from_date > today || /postpone|cancel|abandon/i.test(g.state || "")) continue;
      seen.add(s.player_id); // in two leagues, a player shows once
      const at = g.starts_at ? Date.parse(g.starts_at) : null, stat = stats.find((x) => x.player_id === s.player_id);
      const over = g.final || /^finished/i.test(g.state || "") || (at && Date.now() > at + 4 * 36e5);
      list.push({ id: s.player_id, p: s.players, g, at, over, on: !over && !!at && at <= Date.now(), league: team.league_id, fp: stat ? pointsIn(team.leagues, stat) : null });
    }
  }
  list.sort((a, b) => (a.at || Infinity) - (b.at || Infinity));
  // Who plays next after today, soonest first.
  const ahead = spots.filter((s) => s.team_id === main.team.id).map((s) => ({ id: s.player_id, p: s.players, g: coming.find((g) => g.team === s.players.team) })).filter((x) => x.g)
    .sort((x, y) => (x.g.starts_at || x.g.game_date).localeCompare(y.g.starts_at || y.g.game_date));
  return { list, colors, ahead, seven: sevens.filter((x) => x.team_id === main.team.id).map((x) => x.player_id) };
}

const nextTip = (list) => list.find((x) => !x.over && x.at && x.at > Date.now());

const tipTime = (x) => (x.at ? clockTime(x.at) : "Today");
const tileState = (x) => (x.over ? (x.fp === null ? "Final" : `${x.fp.toFixed(1)} pts`) : x.on ? `${x.fp === null ? "" : `${x.fp.toFixed(1)} pts, `}${x.g.period > 0 ? gameClock(x.g) : "Playing now"}` : tipTime(x));
const upDown = ({ game: { a, x, y }, own }) => (!x && !y ? "No scores yet" : x === y ? "All tied up" : `${a === own ? "You're" : "Your side is"} ${x > y ? "up" : "down"} ${Math.abs(x - y).toFixed(1)}`);

// The two halves of the score, lit by both teams, with the odds underneath.
function scoreTile(c) {
  const { a, b, x, y, when, under } = c.game, [glowA, litA, glowB, litB] = matchLights(a, b);
  const side = (t, n, note) => `<span><i>${teamLogo(t)}<b>${esc(t.name)}${note && !/^0-0/.test(note) ? `<small>${note}</small>` : ""}</b></i><strong>${n.toFixed(1)}</strong></span>`;
  return `<a class="tile t-score w4" href="#league-${c.team.league_id}" style="--glow:${glowA};--lit:${litA};--glow2:${glowB};--lit2:${litB}"><span class="tile-top"><b>${esc(c.team.leagues.name)}</b><small>${when}</small></span><span class="sides">${side(a, x, under[0])}${side(b, y, under[1])}</span>
  ${x + y ? `<span class="odds-bar" aria-hidden="true"><i style="width:${(100 * x / (x + y)).toFixed(1)}%"></i></span>` : ""}${easternDay() < c.game.from ? "" : `<span class="t-odds" id="chance">${chanceHtml()}</span>`}
  <span class="tile-top">${easternDay() < c.team.leagues.starts_on ? `<b>Scoring starts ${startDay(c.team.leagues)}</b>` : `<b>${upDown(c)}</b><small>${gameTime(c.game)}</small>`}</span></a>`;
}
// The same odds as the Matchup page.
const chanceHtml = () => { const o = night.odds; return o?.open ? `<span><b>${Math.round(o.win[0] * 100)}% to win</b><small>On pace for ${o.proj[0].toFixed(0)}</small></span><span><b>${Math.round(o.win[1] * 100)}% to win</b><small>On pace for ${o.proj[1].toFixed(0)}</small></span>` : ""; };

const versusText = (g) => `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const nextDay = (d) => (d === isoDay(Date.parse(easternDay() + "T12:00:00Z") + DAY) ? "Tomorrow" : weekday(d, "short"));

// What the odds need: both rosters and this week's points and games. Season leagues only.
async function myWeek(main) {
  const l = main.team.leagues, { a: own, b: foe, from } = main.game, id = l.id, ids = [own.id, foe.id];
  if (l.mode !== "season" || easternDay() < from) return null;
  const [spots, points, lines, captains, standing] = await Promise.all([
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(id, name, team, position, jersey)").in("team_id", ids).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id).in("team_id", ids).eq("week", from)),
    q(sb.from("day_scores").select("*").eq("league_id", id).in("team_id", ids).eq("week", from)),
    q(sb.from("captains").select("*").in("team_id", ids).lte("week", from)),
    q(sb.rpc("spots_now", { p_league: id })),
  ]);
  return { spots, points, lines, captains, standing };
}

// Works out the odds the way the Matchup page does, then puts them on the scoreboard.
async function weekOdds(main, week, me) {
  const l = main.team.leagues, { a, b, from, to, w } = main.game;
  if (easternDay() < from) return;
  nightKey(`${l.id}-${w}-${[a.id, b.id]}`);
  $("chance").innerHTML = chanceHtml();
  const crew = (t) => {
    const rows = new Map(), of = (list) => list.filter((x) => x.team_id === t.id), all = of(week.spots), lines = of(week.lines), leader = captainOn(of(week.captains), from);
    for (const s of all) if (s.from_date <= to && !(s.to_date && (s.to_date <= from || s.to_date <= s.from_date))) {
      const score = of(week.points).find((x) => x.player_id === s.player_id);
      rows.set(s.player_id, { id: s.player_id, from: s.from_date, to: s.to_date, p: s.players, position: s.players.position, points: Number(score?.points || 0), games: score?.games || 0, note: "" });
    }
    const list = [...rows.values()].sort((x, y) => y.points - x.points);
    return lockColumn(l, t, list, of(week.standing), lines, leader, 0, true);
  };
  const rule = "lock", plan = await weekPlans(l, rule, [crew(a), crew(b)], from, to);
  if (!plan || me !== run || !$("chance")) return;
  night.odds = playOut(rule, plan.plans, 3000, scaleOf(l));
  $("chance").innerHTML = chanceHtml();
}

function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), two = (n) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

// What's waiting on me, most urgent first. In a Lock-In league it's the game plan's own list, so the two never disagree.
function todoList(needs, main, plan) {
  const l = main.team.leagues, own = plan ? plan.moves.map((m) => ({ league: l, ...planWords(plan, m), href: `plan/${l.id}`, button: "See the plan", by: plan.by(m) })) : [];
  const rest = needs.filter((x) => !plan || x.league.id !== l.id || !/^(plan|squad)\//.test(x.href)), soon = Date.now() + DAY;
  // Drafts can't wait. Trade offers and the like go after anything that runs out within a day, and invites go last.
  const rank = (x) => (x.button === "Go" ? 0 : x.by < soon ? 1 : x.button === "Invite" ? 4 : x.by === undefined ? 2 : 3);
  return [...rest, ...own].sort((a, b) => rank(a) - rank(b) || (a.by === b.by ? 0 : (a.by ?? 0) - (b.by ?? 0)));
}

const startDay = (l) => `${weekday(l.starts_on, "long")}, ${shortDate(day(l.starts_on))}`;
// Between the draft and Week 1: what's done, when it starts, and what to do then.
function firstSteps(l, { ahead, seven }, set) {
  const starts = starterCount(l), first = ahead.find((x) => seven.includes(x.id)), opens = weekday(l.starts_on, "long"), full = seven.length >= starts;
  const step = (n, title, text) => `<li><i>${n}</i><span><b>${title}</b><span>${text}</span></span></li>`;
  return `<section class="tile t-steps w4"><span class="t-first"><b>${set ? "You're set. Here's your week" : "Here's your first week"}</b></span><ol>
    ${step(full ? icon("check") : 1, full ? `Your ${starts} starters are in` : `${seven.length} of ${starts} starters are in`, `Change them any time on <a href="#squad/${l.id}">My team</a>.`)}
    ${first ? step(2, `${weekday(first.g.game_date, "long")}: your first player plays`, `${esc(lastName(first.p.name))}${first.g.starts_at ? `, ${clockTime(Date.parse(first.g.starts_at))}` : ""}. Games before ${opens} don't count.`) : step(2, `${opens}: games start to count`, "Anything before then doesn't.")}
    ${step(3, "After each game, you choose", "Lock that score in, or wait for their next game. Today shows you when.")}</ol>${set ? `<a class="cta" href="#squad/${l.id}">See my team</a>` : ""}</section>`;
}

function todayHtml(main, day, news, todo) {
  const id = main.team.league_id, { list, colors, ahead } = day, unread = shell.unread.get(id) || 0, spot = main.place, many = shell.mine?.length > 1;
  const top = (title, side = "") => `<span class="tile-top"><b>${title}</b>${side}</span>`, league = (x) => (many ? `<small>${esc(x.league.name)}</small>` : "");
  const [first, ...more] = todo;
  const act = first ? `<section class="tile t-do w4"><span class="t-first"><b>${first.title || first.text}</b>${first.note ? `<span>${first.note}</span>` : ""}${league(first)}</span><a class="cta" href="#${first.href}">${first.button}</a>
    ${more.length ? `<details><summary>${count(more.length, "more thing")} to do${icon("down")}</summary>${more.map((x) => `<a href="#${x.href}"><span><b>${x.title || x.text}</b>${league(x)}</span>${icon("next")}</a>`).join("")}</details>` : ""}</section>`
    : `<section class="tile t-do set w4"><b>${icon("check")}Nothing to do right now</b></section>`;

  // Today's starters, or whoever plays next. Close to a tip-off, this box counts down to it.
  const tip = nextTip(list), live = list.filter((x) => x.on).length, soon = tip && !live && tip.at - Date.now() <= SOON;
  const row = (x, when, on) => `<li>${badge(x.p, colors)}<span><b>${esc(lastName(x.p.name))}</b><small>${versusText(x.g)}</small></span><small class="${on ? "live" : ""}">${when}</small></li>`;
  const rows = list.length ? list.slice(0, 5).map((x) => row(x, tileState(x), x.on)) : ahead.slice(0, 3).map((x) => row(x, nextDay(x.g.game_date)));
  const playing = `<a class="tile t-playing w2" href="#squad/${id}">${soon ? `<span class="t-tip"><span><b>${esc(lastName(tip.p.name))}</b> tips off in</span><strong id="count" role="timer">${countdown(tip.at - Date.now())}</strong></span>` : top(list.length ? "Playing today" : "Up next", live ? `<small class="live">${live} live</small>` : list.length > 5 ? `<small>${list.length - 5} more</small>` : "")}
    ${rows.length ? `<ul>${rows.join("")}</ul>` : "<span>None of your players have a game coming up.</span>"}</a>`;

  const lines = news.map((x) => x.replace(/<\/?a\b[^>]*>/g, "")).join(""); // the whole tile is one link already
  const chat = `<a class="tile t-news w2" href="#${unread ? "chat" : "table"}/${id}">${top("League news", unread ? `<em>${unread > 99 ? "99+" : unread} in chat</em>` : "")}
    <div>${spot ? `<p>${/^Top/.test(spot.n) ? `<b>${spot.n}</b>, ${spot.note}` : `<b>You're ${spot.n}</b> ${spot.note}`}${main.so?.run.length ? `, ${main.so.record}` : ""}</p>` : ""}${lines || (spot ? "" : "<p>No trades or pickups yet. Say hello in the chat.</p>")}</div></a>`;
  const l = main.team.leagues;
  if (l.mode === "season" && l.starts_on > easternDay()) return `<div class="tiles-board">${scoreTile(main)}${first ? act : ""}${firstSteps(l, day, !first)}${chat.replace(" w2", " w4")}</div>`;
  return `<div class="tiles-board">${scoreTile(main)}${act}${playing}${chat}</div>`;
}

async function dayView(mine, me) {
  const main = mine.teams.find((c) => c.game), l = main.team.leagues, week = myWeek(main).catch(() => null);
  const [day, news, plan] = await Promise.all([myDay(mine.teams, main), leagueNews(l, main.all, 2).catch(() => []), l.lock_in && easternDay() <= lastDayOf(l) ? loadPlan(l, main.all, main.own).catch(() => null) : null]);
  if (me !== run) return null;
  const tip = nextTip(day.list);
  return {
    main, html: todayHtml(main, day, news, todoList(mine.needs, main, plan)),
    wake() {
      const again = () => (document.hidden || $("sheet") ? (timer = setTimeout(again, 5000)) : render());
      const waits = [day.list.some((x) => x.on) ? 6e4 : 3e5];
      if (tip) waits.push(tip.at - Date.now() + 1000, ...(tip.at - Date.now() > SOON ? [tip.at - SOON - Date.now() + 1000] : []));
      timer = setTimeout(again, Math.max(1000, Math.min(...waits)));
      tilesIn(document.querySelector(".tiles-board"));
      week.then((x) => x && me === run && weekOdds(main, x, me)).catch(() => {}); // the page is fine without the odds
      const box = $("count");
      if (box) { const tick = setInterval(() => (me === run && box.isConnected ? (box.textContent = countdown(tip.at - Date.now())) : clearInterval(tick)), 1000); }
    },
  };
}
