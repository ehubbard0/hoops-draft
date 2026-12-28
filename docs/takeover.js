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

async function takeoverView(league, teams, me) {
  const id = league.id;
  const [{ scores, results, bracket }, spots] = await Promise.all([
    takeoverData(id),
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", id).order("id")),
  ]);
  const colors = await teamColors(spots.map((s) => s.players));
  if (me !== run) return;
  const s = takeover(teams, scores, results), myTeam = teams.find((t) => t.user_id === user?.id), mySide = s.side(myTeam);
  const alive = (p) => !bracket.get(p.players.team)?.out_on, today = easternDay();

  // What happened last weekend, from my side of it.
  const last = s.k ? results.filter((r) => r.week === WEEKENDS[s.k - 1].start) : [];
  const mine = mySide && last.find((r) => r.winner === mySide.id);
  let news = "";
  if (s.champion) {
    const crew = s.helpers(s.champion).filter((t) => !t.is_bot);
    news = `<section class="champ"><h2>${esc(s.champion.name)} took over everything</h2><p>${crew.length ? `Won with help from ${firstNames(crew)}.` : "All eight teams ended up on one side."}</p></section>`;
  } else if (mine) {
    const beat = s.get(mine.loser), won = Number(mine.winner_points).toFixed(1), lost = Number(mine.loser_points).toFixed(1), joined = beat.id === myTeam.id;
    const theirs = spots.filter((p) => p.team_id === beat.id && (!p.to_date || p.to_date > mine.week) && p.from_date <= mine.week);
    const got = mine.players.map(Number), key = `took-${id}-${s.k}`, open = !joined && got.length && !localStorage.getItem(key);
    news = `<section class="took${open ? " shut" : ""}" id="took"><h2>${joined ? `${esc(mySide.name)} took over your team` : `You took over ${esc(beat.name)}`}</h2>
      <p>${joined ? `They won ${won} to ${lost}. You're on their side now, so help them win it all.` : `You won ${won} to ${lost}. ${got.length ? "Their players who are still in the tournament are yours." : "None of their players are still in the tournament."}`}</p>
      ${open ? `<button type="button" id="grab" data-key="${key}">Take them all</button>` : ""}
      <ul class="lineup">${theirs.sort((a, b) => got.includes(b.player_id) - got.includes(a.player_id)).map((p) => `<li class="${got.includes(p.player_id) ? "yours" : "bench"}">${playerLink(p.players, p.player_id, colors, true)}<b class="stamp">${got.includes(p.player_id) ? (joined ? "Moved" : "Yours") : "Knocked out"}</b></li>`).join("")}</ul></section>`;
  }

  const wk = WEEKENDS[s.k], boss = mySide && s.captain(mySide);
  const cta = !mySide || s.champion ? "" : `<a class="cta" href="#five/${id}">${boss?.id === myTeam.id ? "Set your five" : "Help pick the five"}</a>`;
  const row = (t, o, i) => (t ? `<div class="${o && s.pts(t, i) > s.pts(o, i) ? "up" : ""}">${teamTag(t)} <b>${s.pts(t, i).toFixed(1)}</b></div>` : "");
  const clash = ([a, b], i) => `<a class="match" href="#clash/${id}/${i}/${a.id}">${row(a, b, i)}${row(b, a, i)}<small>See player scores &rarr;</small></a>`;
  const now = s.pairs(s.k).sort((a, b) => b.includes(mySide) - a.includes(mySide));
  const status = wk && (today < wk.start ? "Starts" : today > wk.end ? "Counting scores" : "On now");
  const current = wk ? `<section><h2>${wk.name}</h2><p class="dim">${status === "Starts" ? wk.dates : `${status}. ${wk.dates}`}. Win and you take their players.</p>${now.map((m) => clash(m, s.k)).join("")}</section>` : "";
  const past = WEEKENDS.slice(0, s.k).map((w, i) => `<section><h2>${w.name}</h2>${s.pairs(i).map((m) => clash(m, i)).join("")}</section>`).reverse().join("");

  const sides = s.standing.slice().sort((a, b) => (b === mySide) - (a === mySide)).map((t) => {
    const all = spots.filter((p) => p.team_id === t.id && !p.to_date), left = all.filter(alive), crew = s.helpers(t);
    return `<h3 class="teamhead">${teamTag(t)}${t === myTeam ? ` <a href="#team/${t.id}">Customize</a>` : ""}${t.is_bot ? ' <span class="tag">Robot</span>' : ""}</h3>
      <p class="dim">${left.length} player${left.length === 1 ? "" : "s"} still in.${crew.length ? ` Joined by ${firstNames(crew)}.` : ""}${t.is_bot && s.captain(t) ? ` ${esc(s.captain(t).name)} runs this side.` : ""}</p>
      ${left.length ? table(["Player", "Team"], left.map((p) => [playerLink(p.players, p.player_id, colors), `${esc(p.players.team)}${seedText(bracket, p.players.team) ? `<br><small class="dim">${seedText(bracket, p.players.team)}</small>` : ""}`])) : ""}`;
  }).join("");
  $("app").innerHTML = `<h1>${esc(league.name)}</h1><p class="dim">${rules(league)[0]}. ${rules(league)[1]}</p>${news}${cta}${current}${past}
  <section><h2>${s.champion ? "The last side" : "Sides"}</h2>${sides}</section>`;
  if ($("grab")) $("grab").onclick = (e) => { localStorage.setItem(e.target.dataset.key, 1); $("took").classList.replace("shut", "open"); e.target.remove(); };
}

// One matchup, player by player.
async function clashView(id, i, teamId, me) {
  const [league, teams, spots, points, data] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", id).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id)),
    takeoverData(id),
  ]);
  if (league.mode !== "takeover" || league.status !== "active") { location.hash = "league-" + id; return; }
  const s = takeover(teams, data.scores, data.results);
  i = Math.min(Math.max(i || 0, 0), Math.min(s.k, 2));
  const w = WEEKENDS[i], team = s.get(teamId) || s.standing[0];
  const pair = s.pairs(i).find((m) => m.includes(team)) || s.pairs(i)[0];
  const [fives, colors] = await Promise.all([
    q(sb.from("lineups").select("*").in("team_id", pair.map((t) => t.id)).eq("week", w.start)),
    teamColors(spots.map((x) => x.players)),
  ]);
  if (me !== run) return;
  const column = (t) => {
    const five = fives.find((x) => x.team_id === t.id)?.starters.map(Number);
    const rows = spots.filter((p) => p.team_id === t.id && p.from_date <= w.start && (!p.to_date || p.to_date > w.start))
      .filter((p) => !(data.bracket.get(p.players.team)?.out_on < w.start))
      .map((p) => { const x = points.find((y) => y.team_id === t.id && y.player_id === p.player_id && y.week === w.start); return { p, on: five?.includes(p.player_id), points: Number(x?.points || 0), games: x?.games || 0 }; })
      .sort((a, b) => (b.on || 0) - (a.on || 0) || b.points - a.points);
    return `<section><h2 class="total">${teamTag(t)} <b>${s.pts(t, i).toFixed(1)}</b></h2>${five ? "" : `<p class="dim">Their five is hidden until Thursday or Saturday, when the weekend starts.</p>`}
      <ul class="lineup">${rows.map((r) => `<li class="${five && !r.on ? "bench" : ""}">${playerLink(r.p.players, r.p.player_id, colors, true)}<span class="num"><b>${r.points.toFixed(1)}</b>${r.games} game${r.games === 1 ? "" : "s"}</span></li>`).join("")}</ul></section>`;
  };
  $("app").innerHTML = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p><h1 class="small">${w.name}</h1><p class="dim">${w.dates}. ${i < s.k ? `${esc(pair[0].name)} took over ${esc(pair[1].name)}.` : "Winner takes the other side's players who are still in the tournament."}</p>
  <div class="versus">${pair.map(column).join("")}</div>
  <p class="dim">Every point your five score this weekend counts. Faded players sat out, so they don't add to the total.</p>`;
}

// Pick the five. The captain's choice counts, and helpers' choices show up as suggestions.
async function fiveView(id, me) {
  const [league, teams, spots, data] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
    takeoverData(id),
  ]);
  const myTeam = teams.find((t) => t.user_id === user?.id), s = takeover(teams, data.scores, data.results), side = s.side(myTeam);
  if (!side || league.mode !== "takeover" || league.status !== "active" || s.champion) { location.hash = "league-" + id; return; }
  const w = WEEKENDS[s.k], boss = s.captain(side), leading = boss.id === myTeam.id, crew = [side, ...s.helpers(side)];
  const ids = spots.filter((p) => p.team_id === side.id && !data.bracket.get(p.players.team)?.out_on).map((p) => p.player_id);
  const [players, saved, ideas] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id")),
    q(sb.from("lineups").select("*").eq("team_id", side.id).eq("week", w.start).maybeSingle()),
    q(sb.from("suggestions").select("*").in("team_id", crew.map((t) => t.id)).eq("week", w.start)),
  ]);
  const names = [...new Set(players.map((p) => p.team))];
  const [games, locks, colors] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", names).gte("game_date", w.start).lte("game_date", w.end).order("game_date")),
    Promise.all(names.map(async (t) => [t, await q(sb.rpc("is_locked", { p_team: t, p_week: w.start }))])),
    teamColors(players),
  ]);
  if (me !== run) return;

  const locked = new Map(locks), find = (x) => players.find((p) => p.id === Number(x));
  const real = (saved?.starters || []).map(find).filter(Boolean);
  const idea = ideas.find((x) => x.team_id === myTeam.id);
  let five = leading || !idea ? real.slice() : idea.starters.map(find).filter(Boolean), swap = null, note = "";
  const tips = ideas.filter((x) => x.team_id !== boss.id).map((x) => ({ team: s.get(x.team_id), five: x.starters.map(Number) }));
  const isLocked = (p) => leading && locked.get(p.team);
  const when = (p) => {
    const g = games.filter((x) => x.team === p.team);
    const said = leading ? tips.filter((t) => t.five.includes(p.id)).map((t) => t.team) : [];
    return `${[seedText(data.bracket, p.team), ...g.map((x) => `${new Date(day(x.game_date)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} vs ${esc(x.opponent)}`)].filter(Boolean).join(" &middot; ")}${said.length ? `<br><b class="hot">${firstNames(said)} would start them</b>` : ""}`;
  };
  const row = (p, button) => `<li>${playerLink(p, p.id, colors, true)}<span class="num"><b>${Number(p.proj).toFixed(1)}</b>Proj</span><small class="when">${when(p)}</small>${isLocked(p) ? `<span class="act">Locked</span>` : button}</li>`;
  $("app").innerHTML = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p><h1 class="small">${leading ? "Your five" : "Help pick the five"}</h1>
  <p class="dim">${w.name}, ${w.dates}. ${leading ? "Each player locks at noon Eastern on the day of their first game, so you can still swap players who haven't played." : `${esc(boss.name)} sets the five${boss === side ? "" : ` for ${esc(side.name)}`}. Pick who you'd start, and they'll see it.`}</p><div id="five"></div>`;
  const paint = () => {
    const bench = players.filter((p) => !five.includes(p)), differs = !leading && (five.length !== real.length || five.some((p) => !real.includes(p)));
    $("five").innerHTML = `<section class="starters"><h2 class="total">${leading ? "Starters" : "Your picks"} <b>${five.length}/5</b></h2><p class="dim" id="saved" role="status">${note || (swap ? `Tap who sits for <b>${esc(swap.name)}</b>. <button type="button" class="link" data-cancel>Cancel</button>` : leading ? "Every game they play this weekend counts" : differs ? `${esc(boss.name)} can see your picks` : `This is what ${esc(boss.name)} has now`)}</p>
      <ul class="lineup">${five.map((p) => row(p, swap ? `<button type="button" data-out="${p.id}">Sit</button>` : `<span class="act">Starting</span>`)).join("")}${five.length < Math.min(5, players.length) ? `<li class="dim">Open spot. Start someone from your bench.</li>` : ""}</ul></section>
      <section><h2>Bench</h2><ul class="lineup">${bench.map((p) => row(p, `<button type="button" class="${p === swap ? "" : "plain"}" data-in="${p.id}">Start</button>`)).join("") || `<li class="dim">Everyone still in the tournament is starting.</li>`}</ul></section>
      ${leading && tips.length ? `<section><h2>From your side</h2>${tips.map((t, i) => `<p>${teamTag(t.team)}</p><p class="dim">${t.five.map(find).filter(Boolean).map((p) => esc(lastName(p.name))).join(", ")}</p><p><button type="button" class="plain" data-use="${i}">Use this five</button></p>`).join("")}</section>` : ""}`;
  };
  const save = async (next) => {
    const before = five;
    five = next; swap = null; note = "Saving..."; paint();
    try { await q(sb.rpc("set_five", { p_league: id, p_starters: five.map((p) => p.id) })); note = leading ? "Saved." : `Sent to ${esc(boss.name)}.`; }
    catch (err) { five = before; note = ""; say(err.message); }
    if (me === run) paint();
    note = "";
  };
  $("five").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    say("");
    if (d.in) {
      if (five.length < 5) return save([...five, find(d.in)]);
      swap = find(d.in); paint();
      document.querySelector(".starters").scrollIntoView({ block: "start", behavior: "smooth" });
    } else if (d.out) save(five.map((p) => (p === find(d.out) ? swap : p)));
    else if (d.use) save(tips[d.use].five.map(find).filter(Boolean));
    else if ("cancel" in d) { swap = null; paint(); }
  };
  paint();
}
