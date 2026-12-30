// Home for someone with a game on: a board of tiles, or Tonight when one of their players is about to tip off.
// Uses the helpers in app.js, team.js, lineup.js and home.js.
const SOON = 2 * 36e5; // Tonight takes over this long before a tip-off
const tiles = { board: false }; // someone on Tonight asked for the tiles instead

// My players with a game today, in tip-off order, plus this week's best player in one league.
async function myDay(cards, main) {
  const today = easternDay(), active = cards.filter((c) => c.team.leagues.status === "active").map((c) => c.team), ids = active.map((t) => t.id);
  const monday = mondayOf(today), weekly = main.team.leagues.mode === "season";
  const [spots, lineups, captains, week, sevens] = await Promise.all([
    q(sb.from("roster_spots").select("team_id, player_id, from_date, to_date, players!roster_spots_player_id_fkey(name, team, position, jersey)").in("team_id", ids).is("to_date", null).order("id")),
    q(sb.from("lineups").select("team_id, week, starters").in("team_id", ids).lte("week", today).order("week", { ascending: false }).limit(200)),
    q(sb.from("captains").select("team_id, week, player_id").in("team_id", ids).lte("week", today).order("week", { ascending: false }).limit(100)),
    weekly ? q(sb.from("player_week_scores").select("player_id, points").eq("league_id", main.team.league_id).eq("team_id", main.team.id).eq("week", monday)) : [],
    active.some((t) => t.leagues.lock_in) ? q(sb.from("stints").select("team_id, player_id").in("team_id", ids).is("left_at", null)) : [],
  ]);
  const schools = [...new Set(spots.map((s) => s.players.team))], players = [...new Set(spots.map((s) => s.player_id))];
  if (!players.length) return { list: [], best: null, colors: new Map(), next: null };
  const [games, stats, colors, coming] = await Promise.all([
    q(sb.from("today_games").select("*").in("team", schools)),
    q(sb.from("game_stats").select("player_id, fp").in("player_id", players).eq("game_date", today)),
    teamColors(spots.map((s) => s.players)),
    q(sb.from("team_games").select("team, game_date, starts_at").in("team", schools).gt("game_date", today).order("game_date").order("starts_at").limit(1)),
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
  const top = week.map((x) => ({ ...x, points: Number(x.points) * (main.team.leagues.lineup && x.player_id === captain(main.team.id) ? 1.5 : 1) })).filter((x) => x.points > 0).sort((a, b) => b.points - a.points)[0];
  const star = top && spots.find((s) => s.player_id === top.player_id);
  return { list, colors, best: star ? { id: top.player_id, p: star.players, points: top.points } : null, next: coming[0] || null };
}

// Tonight shows from two hours before a tip-off until those games end.
const nextTip = (list) => list.find((x) => !x.over && x.at && x.at > Date.now());
const isTonight = (list) => list.some((x) => x.on) || (nextTip(list)?.at ?? Infinity) - Date.now() <= SOON;

const tipTime = (x) => (x.at ? clockTime(x.at) : "Today");
const tileState = (x) => (x.over ? (x.fp === null ? "Final" : `${x.fp.toFixed(1)} pts`) : x.on ? `${x.fp === null ? "" : `${x.fp.toFixed(1)} pts, `}${x.g.period > 0 ? gameClock(x.g) : "Playing now"}` : tipTime(x));
const upDown = ({ game: { a, x, y }, own }) => (!x && !y ? "No scores yet" : x === y ? "All tied up" : `${a === own ? "You're" : "Your side is"} ${x > y ? "up" : "down"} ${Math.abs(x - y).toFixed(1)}`);

// The two halves of the score, used by both screens.
function scoreTile(c) {
  const { a, b, x, y, when } = c.game, side = (t, n) => `<span><i>${teamLogo(t)}<b>${esc(t.name)}</b></i><strong>${n.toFixed(1)}</strong></span>`;
  return `<a class="tile t-score" href="#league-${c.team.league_id}"><span class="tile-top"><b>${esc(c.team.leagues.name)}</b><small>${when}</small></span><span class="sides">${side(a, x)}${side(b, y)}</span><span class="tile-top"><b>${upDown(c)}</b><small>${gameTime(c.game)}</small></span></a>`;
}

function boardHtml(main, day, next) {
  const l = main.team.leagues, id = l.id, { best, list, colors } = day, unread = shell.unread.get(id) || 0, spot = main.place;
  const tile = (href, kind, title, big, note, more = "") => `<a class="tile ${kind}" href="#${href}"${more}><b>${title}</b>${big ? `<strong>${big}</strong>` : ""}<span>${note}</span></a>`;
  const shown = list.slice(0, 3);
  const star = best ? `<a class="tile t-star" href="#player-${Number(best.id)}"><b>Your best this week</b>${badge(best.p, colors)}<span><b>${esc(best.p.name)}</b>${best.points.toFixed(1)} points</span></a>`
    : tile(`squad/${id}`, "t-star", "Your best this week", "", "Shows up after your first game.");
  const playing = `<a class="tile t-playing" href="#squad/${id}"><b>Playing today</b>${shown.length ? `<ul>${shown.map((x) => `<li><span>${esc(lastName(x.p.name))}</span><small>${tileState(x)}</small></li>`).join("")}</ul>${list.length > 3 ? `<span>and ${list.length - 3} more</span>` : ""}`
    : `<span>None of your players${day.next ? `. Next games are ${day.next.game_date === isoDay(Date.parse(easternDay() + "T12:00:00Z") + DAY) ? "tomorrow" : weekday(day.next.game_date, "long")}.` : "."}</span>`}</a>`;
  const draft = next.mine ? tile(`league-${next.mine}`, "draft", "Your public draft", clockTime(next.at), `Drafts ${draftDay(next.at)}`)
    : next.at ? tile("start", "draft", "Public draft", clockTime(next.at), `<u>Join for ${draftDay(next.at)}</u>`) : "";
  return `<div class="tiles-board${draft ? "" : " no-draft"}">${scoreTile(main)}${star}${draft}
  ${tile(`table/${id}`, "t-place", "Your place", spot ? spot.n : "-", spot ? spot.note : "Shows up after your first game.")}
  ${playing}${tile(`chat/${id}`, "t-chat", "League chat", unread ? (unread > 99 ? "99+" : unread) : "", unread ? `new message${unread === 1 ? "" : "s"}` : "You're all caught up.")}
  <a class="tile t-start" href="#start"><span><b>Start or join a league</b>Friends or robots</span><i class="btn">Start</i></a></div>`;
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
  <p class="plain-links"><button type="button" class="link" id="tiles">Show my tiles</button><a href="#start">Start or join a league</a></p></div>`;
}

// Picks the screen and keeps it fresh: it switches by itself when a tip-off gets close.
async function dayView(mine, next, me) {
  const main = mine.teams.find((c) => c.game), day = await myDay(mine.teams, main);
  if (me !== run) return null;
  const tonight = isTonight(day.list), tip = nextTip(day.list), show = tonight && !tiles.board;
  if (!tonight) tiles.board = false;
  return {
    main, html: show ? tonightHtml(main, day, next) : boardHtml(main, day, next) + (tonight ? `<p class="plain-links"><button type="button" class="link" id="tiles">Show tonight's games</button></p>` : ""),
    wake() {
      const again = () => (document.hidden || $("sheet") ? (timer = setTimeout(again, 5000)) : render());
      const waits = [day.list.some((x) => x.on) ? 6e4 : 3e5];
      if (tip) waits.push(tip.at - Date.now() + 1000, ...(tonight ? [] : [tip.at - SOON - Date.now() + 1000]));
      timer = setTimeout(again, Math.max(1000, Math.min(...waits)));
      $("tiles")?.addEventListener("click", () => { tiles.board = !tiles.board; scrollTo(0, 0); render(); });
      const box = $("count");
      if (box) { const tick = setInterval(() => (me === run && box.isConnected ? (box.textContent = countdown(tip.at - Date.now())) : clearInterval(tick)), 1000); }
    },
  };
}
