// The League tab: where everyone stands, the schedule, the teams and what just happened. Uses the helpers in app.js and team.js.
const LEAGUE_PARTS = { "": "Standings", schedule: "Schedule", teams: "Teams", cards: "Cards", news: "News" };
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

async function tableView(id, me, part = "", who = "") {
  const [league, teams] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
  ]);
  if (league.status !== "active") { location.hash = "league-" + id; return; }
  if (league.mode === "takeover") { const spots = await currentRoster(id); return me === run && bracketView(league, teams, spots, me); }
  if (!(part in LEAGUE_PARTS)) part = "";
  const scores = await q(sb.from("team_week_scores").select("*").eq("league_id", id));
  if (me !== run) return;
  const myTeam = teams.find((t) => t.user_id === user?.id), s = season(league, teams, scores);
  const cards = part === "cards" && (await leagueCards(league, teams, myTeam, who));
  const body = cards ? cards.html : await { "": leagueHome, schedule: leagueSchedule, teams: leagueTeams, news: leagueLately }[part](league, teams, s, myTeam, who);
  if (me !== run) return;
  $("app").innerHTML = `<h1 class="small">League</h1>
  <nav class="segment five" aria-label="League pages">${Object.entries(LEAGUE_PARTS).map(([k, v]) => `<a href="#table/${id}${k && "/" + k}"${k === part ? ' class="on" aria-current="page"' : ""}>${v}</a>`).join("")}</nav>${body}`;
  if ($("who")) $("who").onchange = (e) => { location.hash = `table/${id}/${part}/${e.target.value}`; };
  if (cards) cards.paint(me);
}

// "Dec 7 to 13", or "Dec 28 to Jan 3".
const dates = (start) => { const a = shortDate(start), b = shortDate(start + 6 * DAY); return `${a} to ${a.split(" ")[0] === b.split(" ")[0] ? b.split(" ")[1] : b}`; };

// How each finished week went for a team, oldest first: "w", "l" or "t".
function weekResults(s, t) {
  return Array.from({ length: Math.min(s.w, s.total) }, (_, k) => {
    const m = s.pairs(k)?.find((x) => x[0] === t || x[1] === t), foe = m && (m[0] === t ? m[1] : m[0]);
    if (!foe) return null;
    const d = s.pts(t, k) - s.pts(foe, k);
    return d > 0 ? "w" : d < 0 ? "l" : "t";
  });
}
const STREAK = { w: "Won", l: "Lost", t: "Tied" };
function streak(s, t) {
  const all = weekResults(s, t).slice(0, s.regular).filter(Boolean), last = all.at(-1);
  if (!last) return "-";
  let n = 0;
  while (all.at(-1 - n) === last) n++;
  return `<span class="${last}">${STREAK[last]} ${n}</span>`;
}

// My place after each week as a line, once there are two weeks to connect.
function climbLine(places, size) {
  if (places.length < 2) return "";
  const path = places.map((n, i) => `${i ? "L" : "M"}${(4 + 192 * i / (places.length - 1)).toFixed(1)} ${(6 + 48 * (n - 1) / Math.max(1, size - 1)).toFixed(1)}`).join("");
  return `<div class="climb"><svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg><p><span>Week 1: ${nth(places[0])}</span><span>Week ${places.length}: ${nth(places.at(-1))}</span></p></div>`;
}

async function leagueHome(league, teams, s, myTeam) {
  const id = league.id, now = Math.min(s.w, s.total - 1), offers = shell.offers.filter((o) => o.league_id === id).length, cut = s.rounds === 2 ? 4 : 2;
  const rows = await q(sb.from("player_week_scores").select("team_id, player_id, points, games").eq("league_id", id));
  const sums = new Map();
  for (const x of rows) { const k = `${x.team_id}-${x.player_id}`, y = sums.get(k) || { ...x, points: 0, games: 0 }; y.points += Number(x.points); y.games += x.games; sums.set(k, y); }
  const leaders = [...sums.values()].filter((x) => x.points > 0).sort((a, b) => b.points - a.points).slice(0, 5);
  const people = new Map((leaders.length ? await q(sb.from("players").select("id, name, team, position, jersey").in("id", leaders.map((x) => x.player_id))) : []).map((p) => [p.id, p])), colors = await teamColors([...people.values()]);

  // My spot, in words anyone can follow.
  let mine = "";
  if (myTeam && !s.over) {
    const place = s.seeds.indexOf(myTeam) + 1, r = s.rec.get(myTeam.id), pair = s.pairs(now)?.find((m) => m.includes(myTeam)), foe = pair && (pair[0] === myTeam ? pair[1] : pair[0]);
    const edge = s.seeds[cut - 1], behind = edge ? s.rec.get(edge.id).w - r.w : 0;
    const chase = !s.rounds || s.w >= s.regular || !s.w ? "" : place <= cut ? "You're in a playoff spot right now." : behind > 0 ? `You're ${count(behind, "win")} behind the last playoff spot.` : "You're tied for the last playoff spot, but behind on points.";
    const a = s.pts(myTeam, now), b = foe ? s.pts(foe, now) : 0;
    mine = `<section class="spot"><h2>Your team</h2><div class="tiles three"><div><b>${s.w ? nth(place) : "-"}</b>of ${teams.length} teams</div><div><b>${recordText(r)}</b>record</div><div><b>${streak(s, myTeam)}</b>streak</div></div>${climbLine(climb(s, teams, myTeam), teams.length)}
      ${chase ? `<p>${chase}</p>` : ""}<p>${foe ? `This week: ${a === b ? "tied" : a > b ? "winning" : "losing"} ${a.toFixed(1)} to ${b.toFixed(1)} against <b>${esc(foe.name)}</b>. <a href="#league-${id}">See the matchup</a>` : pair ? "You have this week off." : ""}</p></section>`;
  }
  const line = (t, i) => `<tr class="${t === myTeam ? "me" : ""}${s.rounds && i === cut - 1 && i < teams.length - 1 ? " cut" : ""}"><td><a href="#table/${id}/schedule/${t.id}"><span class="seed${s.rounds && i < cut ? " in" : ""}">${i + 1}</span>${teamTag(t)}</a></td><td>${recordText(s.rec.get(t.id))}</td><td class="run">${streak(s, t)}</td><td>${s.w || s.pts(t, 0) ? s.all(t).toFixed(1) : "-"}</td></tr>`;
  const pairs = (s.pairs(now) || []).filter((m) => m[0] || m[1]);
  return `${offers ? `<a class="alert" href="#trades/${id}">${offers === 1 ? "You have a trade offer" : `You have ${offers} trade offers`} &rarr;</a>` : ""}
  ${s.champion ? `<section class="champ"><h2>${esc(s.champion.name)} won the title</h2></section>` : ""}${mine}
  <section><h2>Standings</h2><div class="ranks full"><table><tr><th>Team</th><th>${s.seeds.some((t) => s.rec.get(t.id).t) ? "W-L-T" : "W-L"}</th><th class="run">Streak</th><th>Points</th></tr>${s.seeds.map(line).join("")}</table></div>
  <p class="dim">${s.rounds && !s.over ? `The top ${cut} make the playoffs, starting ${shortDate(s.first + s.regular * WEEK)}. ` : ""}W-L is wins and losses. If teams are even, more points goes first.</p></section>
  ${myTeam ? `<div class="ctas"><a class="cta" href="#trades/${id}">Trades</a><a class="cta alt" href="#players/${id}">Free agents</a></div>` : ""}
  ${pairs.length && !s.over ? `<section><h2>This week's games</h2><div class="minis">${pairs.map((m) => miniMatch(`#match/${id}/${now}/${(m[0] || m[1]).id}`, m[0] || m[1], m[0] ? m[1] : null, (t) => s.pts(t, now), m[2])).join("")}</div></section>` : ""}
  ${s.w ? `<a class="recap-row" href="#recap/${id}"><span><b>${weekName(s, Math.min(s.w, s.total) - 1)} recap</b><small>Who won, who starred and who sat the wrong player</small></span>${icon("next")}</a>` : ""}
  ${leaders.length ? `<section><h2>Top players</h2><p class="dim">Points earned for their team here this season.</p><ol class="stars">${leaders.map((x) => { const p = people.get(x.player_id); return `<li>${playerLink(p, x.player_id, colors, `<small>${schoolSpot(p)}</small><small>${esc(teams.find((t) => t.id === x.team_id)?.name)}, ${count(x.games, "game")}</small>`)}<strong>${x.points.toFixed(1)}</strong></li>`; }).join("")}</ol></section>` : ""}
  <details class="fold rules"><summary>How this league works</summary><ul>${leagueRules(league, teams, s, cut).map((x) => `<li>${x}</li>`).join("")}</ul><p><a class="pill" href="#help">How to play</a></p>${reportLeague(league)}</details>${league.owner === user?.id && !league.is_public ? `<a class="recap-row" href="#rules/${id}"><span><b>Run the league</b><small>Pickups, trades, and who's in it</small></span>${icon("next")}</a>` : ""}`;
}
function leagueRules(l, teams, s, cut) {
  const boss = teams.find((t) => t.user_id && t.user_id === l.owner);
  if (customizable(l)) return [...lockInRules(l, teams.length, s.rounds ? cut : 0), boss ? `${esc(boss.name)} runs this league.` : ""].filter(Boolean);
  return [
    `${teams.length} teams, ${l.roster_size} players each.`,
    ...(l.lock_in ? ["Start 3 guards, 3 forwards or centers, and 1 of any position.", "One game from each starter counts: the one you lock in, or the last one they played.", "Your captain's score is worth 1.5 times.", "4 adds a week. Dropped players wait a day for claims.", "One IR spot, for someone who missed their team's last two games."] : l.lineup ? [`Pick five starters a day. Your first ${STARTS} starts each week count.`, "Your captain earns 1.5 times the points."] : ["Your best 5 players each week count."]),
    "Weeks run Monday to Sunday. The team with more points wins.",
    s.rounds ? `The top ${cut} play for the title, ending ${shortDate(s.end)}.` : `The season ends ${shortDate(s.end)}.`,
    l.is_public ? "Heave runs this league. Trades have to be close in value." : boss ? `${esc(boss.name)} runs this league.` : "",
  ].filter(Boolean);
}

// One team's season, week by week.
async function leagueSchedule(league, teams, s, myTeam, who) {
  const t = teams.find((x) => x.id === who) || myTeam || teams[0], results = weekResults(s, t);
  const row = (k) => {
    const pairs = s.pairs(k), m = pairs?.find((x) => x[0] === t || x[1] === t), foe = m && (m[0] === t ? m[1] : m[0]), start = s.first + k * WEEK, now = k === s.w, r = results[k];
    const a = s.pts(t, k), b = foe ? s.pts(foe, k) : 0;
    const right = r ? `<b class="${r}">${STREAK[r]}</b><small>${a.toFixed(1)} to ${b.toFixed(1)}</small>` : now && foe ? `<b>Now</b><small>${a.toFixed(1)} to ${b.toFixed(1)}</small>` : "";
    const text = `<span class="wk"><b>${k < s.regular ? `Week ${k + 1}` : weekName(s, k)}</b><small>${dates(start)}</small></span><span class="foe">${foe ? teamTag(foe) : `<span class="dim">${m ? "Week off" : "Set after the week before"}</span>`}${m?.[2] ? `<small>${m[2]}</small>` : ""}</span><span class="res">${right}</span>`;
    return `<li class="${now ? "now" : ""}">${m ? `<a href="#match/${league.id}/${k}/${t.id}">${text}</a>` : `<div>${text}</div>`}</li>`;
  };
  return `<label class="who">Team<select id="who">${teams.map((x) => `<option value="${x.id}"${x === t ? " selected" : ""}>${esc(x.name)}${x === myTeam ? " (you)" : ""}</option>`).join("")}</select></label>
  <section><ol class="weeks">${Array.from({ length: Math.max(0, s.total) }, (_, k) => row(k)).join("")}</ol></section>`;
}

// Everyone's players.
async function leagueTeams(league, teams, s, myTeam) {
  const id = league.id, spots = await currentRoster(id), colors = await teamColors(spots.map((x) => x.players));
  const order = [myTeam, ...s.seeds.filter((t) => t !== myTeam)].filter(Boolean);
  return `<section class="folds"><p class="dim">Tap a team to see its players.</p>${order.map((t) => rosterFold(t, myTeam, spots.filter((p) => p.team_id === t.id).map((p) => `<li>${playerLink(p.players, p.player_id, colors, `<small>${schoolSpot(p.players)}</small>`)}</li>`).join(""),
    `<p class="plain-links"><a href="#table/${id}/cards/${t.id}">See ${t === myTeam ? "your" : "their"} cards</a>${t !== myTeam && myTeam ? `<a href="#trades/${id}/${t.id}">Trade with ${esc(t.name)}</a>` : ""}</p>`, ` <span class="num">${s.w ? `${nth(s.seeds.indexOf(t) + 1)}, ` : ""}${recordText(s.rec.get(t.id))}</span>`)).join("")}</section>`;
}
async function leagueLately(league, teams) {
  const news = await leagueNews(league, teams, 30);
  return `<section>${news.length ? news.join("") : `<p>Nothing yet. Pickups and trades show up here.</p>`}</section>`;
}
