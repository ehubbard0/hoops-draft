// Takeover, the March game: 8 teams, three weekends, and the winner takes the loser's players.
// Uses the helpers in app.js, team.js, lineup.js and home.js.
const WEEKENDS = [["First weekend", "2027-03-18", "2027-03-21"], ["Second weekend", "2027-03-25", "2027-03-28"], ["Final weekend", "2027-04-03", "2027-04-05"]]
  .map(([name, start, end]) => ({ name, start, end, dates: [start, end].map((d) => shortDate(Date.parse(d))).join(" to ") }));
const bracketSpot = (slot) => [0, 7, 3, 4, 1, 6, 2, 5].indexOf(slot);
const easternDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// Where the game stands: which weekend it is, who's left, and who plays whom.
function takeover(teams, scores, results) {
  const k = new Set(results.map((r) => r.week)).size, get = (id) => teams.find((t) => t.id === id);
  const standing = teams.filter((t) => !t.side_of).sort((a, b) => bracketSpot(a.slot) - bracketSpot(b.slot));
  const pts = (t, i) => Number(scores.find((s) => s.team_id === t.id && s.week === WEEKENDS[i].start)?.points || 0);
  const pairs = (i) => {
    if (i < k) return results.filter((r) => r.week === WEEKENDS[i].start).map((r) => [get(r.winner), get(r.loser)]);
    if (i > k) return [];
    return standing.filter((_, n) => n % 2 === 0).map((t, n) => [t, standing[2 * n + 1]]);
  };
  const helpers = (t) => teams.filter((x) => x.side_of === t.id).sort((a, b) => a.side_rank - b.side_rank);
  // A robot's side is run by the first person who joined it.
  const captain = (t) => [t, ...helpers(t)].find((x) => !x.is_bot);
  const side = (t) => t && (get(t.side_of) || t);
  return { k, get, standing, pts, pairs, helpers, captain, side, champion: k === 3 ? standing[0] : null };
}

async function takeoverData(id) {
  const [scores, results, bracket] = await Promise.all([
    q(sb.from("team_week_scores").select("*").eq("league_id", id)),
    q(sb.from("takeovers").select("*").eq("league_id", id).order("week")),
    q(sb.from("tourney_teams").select("*")),
  ]);
  return { scores, results, bracket: new Map(bracket.map((t) => [t.team, t])) };
}
const seedText = (bracket, team) => (bracket.get(team)?.seed ? `${bracket.get(team).seed} seed` : "");
const firstNames = (list) => list.map((t) => esc(t.name)).join(", ").replace(/, ([^,]*)$/, " and $1");

// The Matchup tab in March: what just happened, then one weekend, my game first.
async function clashView(league, teams, i, teamId, me) {
  const id = league.id;
  const [{ scores, results, bracket }, spots, points, playing] = await Promise.all([
    takeoverData(id),
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", id).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id)),
    loadToday(),
  ]);
  const s = takeover(teams, scores, results), myTeam = teams.find((t) => t.user_id === user?.id), mySide = s.side(myTeam);
  const front = i === null, now = Math.min(s.k, 2);
  i = Math.min(Math.max(front || Number.isNaN(i) ? now : i, 0), now);
  const w = WEEKENDS[i], games = s.pairs(i), has = (t) => t && games.find((m) => m.includes(t));
  const pair = has(s.get(teamId)) || has(mySide) || has(myTeam) || games[0], sides = pair.slice().sort((a, b) => (b === mySide) - (a === mySide));
  const [fives, colors] = await Promise.all([
    q(sb.from("lineups").select("*").in("team_id", pair.map((t) => t.id)).eq("week", w.start)),
    teamColors(spots.map((x) => x.players)),
  ]);
  if (me !== run) return;

  // What happened last weekend, from my side of it.
  const mine = front && mySide && s.k ? results.find((r) => r.week === WEEKENDS[s.k - 1].start && r.winner === mySide.id) : null;
  let news = "";
  if (front && s.champion) {
    const crew = s.helpers(s.champion).filter((t) => !t.is_bot);
    news = `<section class="champ"><h2>${esc(s.champion.name)} took over everything</h2><p>${crew.length ? `Won with help from ${firstNames(crew)}.` : "All eight teams ended up on one side."}</p></section>`;
  } else if (mine) {
    const beat = s.get(mine.loser), won = Number(mine.winner_points).toFixed(1), lost = Number(mine.loser_points).toFixed(1), joined = beat.id === myTeam.id;
    const theirs = spots.filter((p) => p.team_id === beat.id && (!p.to_date || p.to_date > mine.week) && p.from_date <= mine.week);
    const got = mine.players.map(Number), key = `took-${id}-${s.k}`, open = !joined && got.length && !localStorage.getItem(key);
    news = `<section class="took${open ? " shut" : ""}" id="took"><h2>${joined ? `${esc(mySide.name)} took over your team` : `You took over ${esc(beat.name)}`}</h2>
      <p>${joined ? `They won ${won} to ${lost}. You're on their side now, so help them win it all.` : `You won ${won} to ${lost}. ${got.length ? "Their players who are still in the tournament are yours." : "None of their players are still in the tournament."}`}</p>
      ${open ? `<button type="button" id="grab" data-key="${key}">Take them all</button>` : ""}
      <details${open ? " open" : ""}><summary>Their players</summary><ul class="lineup">${theirs.sort((a, b) => got.includes(b.player_id) - got.includes(a.player_id)).map((p) => `<li class="${got.includes(p.player_id) ? "yours" : "bench"}">${playerLink(p.players, p.player_id, colors, true)}<b class="stamp">${got.includes(p.player_id) ? (joined ? "Moved" : "Yours") : "Knocked out"}</b></li>`).join("")}</ul></details></section>`;
  }

  const column = (t) => {
    const five = fives.find((x) => x.team_id === t.id)?.starters.map(Number);
    const rows = spots.filter((p) => p.team_id === t.id && p.from_date <= w.start && (!p.to_date || p.to_date > w.start))
      .filter((p) => !(bracket.get(p.players.team)?.out_on < w.start))
      .map((p) => { const x = points.find((y) => y.team_id === t.id && y.player_id === p.player_id && y.week === w.start); return { id: p.player_id, from: p.from_date, to: p.to_date, p: p.players, points: Number(x?.points || 0), games: x?.games || 0, note: i === s.k ? todayNote(playing.get(p.players.team)) : "" }; })
      .sort((a, b) => b.points - a.points);
    return { team: t, total: s.pts(t, i), crew: rows.filter((r) => five?.includes(r.id)), five: rows.filter((r) => five?.includes(r.id)), bench: five ? rows.filter((r) => !five.includes(r.id)) : [], hidden: five ? "" : "this five is hidden until the weekend starts." };
  };
  const today = easternDay(), status = i < s.k ? `${esc(pair[0].name)} took over ${esc(pair[1].name)}` : today < w.start ? "Not started" : today > w.end ? "Counting scores" : "On now";
  const nav = (k, label, text) => (k >= 0 && k <= now ? `<a href="#clash/${id}/${k}/${(mySide || pair[0]).id}" aria-label="${text}">${label}</a>` : `<span aria-hidden="true">${label}</span>`);
  const cols = sides.map(column), strip = games.map((m) => ({ on: m === pair, a: m[0], b: m[1], href: `#clash/${id}/${i}/${m[0].id}`, pts: m.map((t) => s.pts(t, i)) }));
  nightKey(`${id}-${i}-${sides.map((t) => t.id)}`);
  teamLights(...sides);
  const leading = mySide && s.captain(mySide)?.id === myTeam.id;
  $("app").innerHTML = `${news}<div class="week-head"><h1>${w.name}</h1><p>${status}<br>${w.dates}</p><div class="arrows">${nav(i - 1, "&larr;", "Weekend before")}${nav(i + 1, "&rarr;", "Weekend after")}</div></div>
  ${gameStrip(strip)}
  ${faceOff(cols[0], cols[1], colors)}
  <div id="moments"${night.all ? ` class="all"` : ""}>${night.feed}</div>
  ${mySide && !s.champion && i === s.k ? `<a class="cta" href="#squad/${id}">${leading ? "Set your five" : "Help pick the five"}</a>` : ""}
  <p class="dim">Every point your five score counts, and scores update during games. ${i < s.k ? "" : "Win, and you take their players who are still in the tournament."}</p>
  ${i === s.k ? liveStamp(playing) : ""}`;
  if ($("grab")) $("grab").onclick = (e) => { localStorage.setItem(e.target.dataset.key, 1); $("took").classList.replace("shut", "open"); e.target.remove(); };
  if (i === s.k) refreshSoon(playing);
  swipeGames(strip);
  paintOdds(cols);
  walkIn(`${id}-${i}-${sides[0].id}`);
  if (today >= w.start && !cols.some((c) => c.hidden)) gameNight(league, "all", cols, w.start, w.end, !!myTeam, me).catch((err) => say(err.message));
}

// The League tab in March: every weekend's games, and who's on which side.
async function bracketView(league, teams, spots, me) {
  const id = league.id, [{ scores, results, bracket }, colors] = await Promise.all([takeoverData(id), teamColors(spots.map((s) => s.players))]);
  if (me !== run) return;
  const s = takeover(teams, scores, results), myTeam = teams.find((t) => t.user_id === user?.id), mySide = s.side(myTeam);
  const alive = (p) => !bracket.get(p.players.team)?.out_on;
  const weekend = (w, i) => `<div><h3>${w.name} <small>${w.dates}</small></h3>${s.pairs(i).map(([a, b]) => miniMatch(`#clash/${id}/${i}/${a.id}`, a, b, (t) => s.pts(t, i))).join("") || `<p class="dim">${i === 1 ? "4 sides left" : "The last 2 sides"}</p>`}</div>`;
  const sides = s.standing.slice().sort((a, b) => (b === mySide) - (a === mySide)).map((t) => {
    const left = spots.filter((p) => p.team_id === t.id && alive(p)), crew = s.helpers(t), boss = t.is_bot && s.captain(t);
    return rosterFold(t, myTeam, left.map((p) => `<li>${playerLink(p.players, p.player_id, colors, true)}<span class="num">${seedText(bracket, p.players.team)}</span></li>`).join(""),
      crew.length || boss ? `<p class="dim">${crew.length ? `Joined by ${firstNames(crew)}.` : ""}${boss ? ` ${esc(boss.name)} runs this side.` : ""}</p>` : "", ` <small>${left.length} still in</small>`);
  }).join("");
  $("app").innerHTML = `<h1 class="small">${esc(league.name)}</h1>
  <section><h2>The bracket</h2><div class="rounds">${WEEKENDS.map(weekend).join("")}</div></section>
  <section><h2>${s.champion ? "The last side" : "Sides"}</h2>${sides}</section>
  <section><h2>Rules</h2><p>${rules(league)[1]}</p><p><a href="#help">How to play</a></p></section>`;
}

// My team in March. The captain's choice counts, and helpers' choices show up as suggestions.
async function fiveView(league, teams, spots, me) {
  const id = league.id, data = await takeoverData(id);
  const myTeam = teams.find((t) => t.user_id === user?.id), s = takeover(teams, data.scores, data.results), side = s.side(myTeam);
  if (s.champion) {
    if (me === run) $("app").innerHTML = squadHead(myTeam, side === myTeam ? "You took over everything. There are no more fives to set." : `The game is over. ${esc(side.name)}'s side won, with you on it.`);
    return;
  }
  const w = WEEKENDS[s.k], boss = s.captain(side), leading = boss.id === myTeam.id, crew = [side, ...s.helpers(side)];
  const ids = spots.filter((p) => p.team_id === side.id && !data.bracket.get(p.players.team)?.out_on).map((p) => p.player_id);
  const [players, saved, ideas] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id")),
    q(sb.from("lineups").select("*").eq("team_id", side.id).eq("week", w.start).maybeSingle()),
    q(sb.from("suggestions").select("*").in("team_id", crew.map((t) => t.id)).eq("week", w.start)),
  ]);
  const names = [...new Set(players.map((p) => p.team))];
  const [looks, games, locks, colors] = await Promise.all([
    playerLooks(ids),
    q(sb.from("team_games").select("*").in("team", names).gte("game_date", w.start).lte("game_date", w.end).order("game_date")),
    Promise.all(names.map(async (t) => [t, await q(sb.rpc("is_locked", { p_team: t, p_week: w.start }))])),
    teamColors(players),
  ]);
  if (me !== run) return;

  const locked = new Map(locks), find = (x) => players.find((p) => p.id === Number(x));
  const real = (saved?.starters || []).map(find).filter(Boolean);
  const idea = ideas.find((x) => x.team_id === myTeam.id);
  let five = leading || !idea ? real.slice() : idea.starters.map(find).filter(Boolean);
  const tips = ideas.filter((x) => x.team_id !== boss.id).map((x) => ({ team: s.get(x.team_id), five: x.starters.map(Number) }));
  const playing = (p) => games.filter((x) => x.team === p.team);
  const fans = (p) => (leading ? tips.filter((t) => t.five.includes(p.id)).map((t) => t.team) : []);
  const status = (p) => `${[seedText(data.bracket, p.team), playing(p)[0] && gameDay(playing(p)[0])].filter(Boolean).join(", ")}${fans(p).length ? ` <b class="hot">Suggested</b>` : ""}`;
  $("app").innerHTML = `${squadHead(leading ? myTeam : side, `${w.name}, ${w.dates}. ${leading ? "Each player locks at noon Eastern on the day of their first game." : `${esc(boss.name)} sets the five${boss === side ? "" : ` for ${esc(side.name)}`}. Pick who you'd start, and they'll see it.`}`)}
  <div id="five"></div>
  ${leading && tips.length ? `<section id="tips"><h2>From your side</h2>${tips.map((t, i) => `<p>${teamTag(t.team)}</p><p class="dim">${t.five.map(find).filter(Boolean).map((p) => esc(lastName(p.name))).join(", ")}</p><p><button type="button" class="plain" data-use="${i}">Use this five</button></p>`).join("")}</section>` : ""}
  <p class="dim">Every game they play this weekend counts. Tap a player, then who they trade places with.</p>`;
  const save = async (next) => {
    const before = five;
    let note = "";
    five = next; paint("Saving...");
    try { await q(sb.rpc("set_five", { p_league: id, p_starters: five.map((p) => p.id) })); note = leading ? "Saved." : `Sent to ${esc(boss.name)}.`; }
    catch (err) { five = before; say(err.message); }
    if (me === run) paint(note);
  };
  const paint = rosterList($("five"), {
    players: () => players, colors, look: (p) => looks.get(p.id), anyone: true, lockedText: "Locked for this weekend.", five: () => five, ok: (list) => list.length <= 5, locked: (p) => leading && locked.get(p.team),
    tip: () => (leading ? `<b>${five.length} of 5</b> starting` : five.length !== real.length || five.some((p) => !real.includes(p)) ? `${esc(boss.name)} can see your picks` : `This is what ${esc(boss.name)} has now`),
    empty: "Everyone still in the tournament is starting.",
    value: (p) => [Number(p.proj).toFixed(1), "proj"], status, games: playing,
    tiles: (p) => [["Projected", Number(p.proj).toFixed(1)], ["Average", Number(p.fp_avg).toFixed(1)], ["Points", Number(p.ppg).toFixed(1)], ["Seed", Number(data.bracket.get(p.team)?.seed) || "-"]],
    notes: (p) => (fans(p).length ? `<p class="hot"><b>${firstNames(fans(p))} would start them</b></p>` : ""),
    swap: (comes, sits) => save([...five.filter((p) => p !== sits), comes]),
  });
  if ($("tips")) $("tips").onclick = (e) => { const i = e.target.dataset.use; if (i) save(tips[i].five.map(find).filter(Boolean)); };
}
