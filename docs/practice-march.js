// Practice Takeover: the whole March game in a few minutes, played with last year's real tournament.
// Everything happens in this browser, so it needs no account and never touches the database.
// Uses the helpers in app.js, team.js, takeover.js, roster.js and practice.js.
const MARCH_TIPS = [
  ["Pick your first player", "The big number is fantasy points per game. The seed is their team's ranking. 1 is the best and 16 is the lowest."],
  ["Now your second", "When a team loses, its players are done. Good seeds usually last longer."],
  ["Pick your third", "A star on a low seed can score a lot, but could be gone after one game."],
  ["Pick your fourth", "A mix works well: some big scorers now, and some who could last until April."],
  ["Pick your fifth", "Five players start each weekend. After this pick, you have enough to start."],
  ["Pick your sixth", "These last three are your bench. You'll need them when other players get knocked out."],
  ["Pick your seventh", "Think about who could still be playing in the second weekend."],
  ["Last pick", "Take whoever you like best."],
];
const clash = { step: "intro", me: 0 };
const marchSeed = (team) => Number(clash.teams.get(team)?.seed) || 0;
const sideNow = () => takeover(clash.sides, clash.scores, clash.results);
const byAvg = (a, b) => b.avg - a.avg || a.id - b.id;

async function loadMarch() {
  if (clash.players) return;
  const res = await fetch("last-march.json");
  if (!res.ok) throw new Error("Last year's tournament didn't load. Try again.");
  const d = await res.json(), schedule = new Map();
  for (const p of d.players) for (const [date, opponent] of p.games) {
    if (!schedule.has(p.team)) schedule.set(p.team, new Map());
    schedule.get(p.team).set(date, { game_date: date, opponent });
  }
  const all = [...new Set(d.players.flatMap((p) => p.games.map((g) => g[0])))].sort(), after = (n) => day(all[0]) + n * 864e5;
  Object.assign(clash, {
    year: d.year, teams: new Map(d.teams.map((t) => [t.team, t])), schedule,
    players: new Map(d.players.map((p) => [p.id, p])),
    // Each weekend's days: Thursday to Sunday twice, then the Saturday and Monday of the final weekend.
    days: [all.filter((x) => day(x) < after(5)), all.filter((x) => day(x) >= after(5) && day(x) < after(12)), all.filter((x) => day(x) >= after(12))],
  });
}

function newMarch() {
  const names = shuffle(TEAM_NAMES), colors = shuffle(TRY_COLORS.filter((c) => c !== practice.color)), me = Math.floor(Math.random() * 8);
  Object.assign(clash, {
    me, k: 0, day: -1, turn: 0, taken: [], results: [], scores: [], fives: new Map(), opened: false,
    sides: Array.from({ length: 8 }, (_, i) => ({ id: i + 1, slot: i, side_of: null, side_rank: null, is_bot: i !== me, accent: "#ffffff", roster: [],
      name: i === me ? "Your team" : names.pop(), color: i === me ? practice.color : colors.pop(), emblem: i === me ? "ME" : "🤖" })),
  });
}

// Still playing when weekend `k` starts. Before the first weekend, that's everyone.
const aliveAt = (p, k) => { const out = clash.teams.get(p.team).out_on; return !out || out >= clash.days[k][0]; };
// Someone who was hurt and missed the whole weekend goes to the end of the list, so nobody starts them by accident.
const missing = (p, k) => !gamesIn(p, k).length;
const crewOf = (side, k) => side.roster.map((id) => clash.players.get(id)).filter((p) => aliveAt(p, k)).sort((a, b) => missing(a, k) - missing(b, k) || byAvg(a, b));
const fiveOf = (side) => clash.fives.get(side.id) || crewOf(side, clash.k).slice(0, 5);
const gamesIn = (p, k, upto = Infinity) => p.games.filter(([date]) => { const i = clash.days[k].indexOf(date); return i >= 0 && i <= upto; });
const earned = (p, k, upto) => gamesIn(p, k, upto).reduce((n, g) => n + g[2], 0);
const teamGames = (p, k) => clash.days[k].map((date) => clash.schedule.get(p.team)?.get(date)).filter(Boolean);
const fullDay = (date) => new Date(day(date)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

// Robots like good players on teams that should last. The bit of luck keeps every draft different.
const marchValue = (p) => p.avg * (1 + Math.max(0, 9 - marchSeed(p.team)) * 0.06);
const undrafted = () => { const gone = new Set(clash.sides.flatMap((s) => s.roster)); return [...clash.players.values()].filter((p) => !gone.has(p.id)).sort(byAvg); };
const onClock = () => { const round = Math.floor(clash.turn / 8), n = clash.turn % 8; return clash.sides[round % 2 ? 7 - n : n]; };
function robotsPick() {
  clash.taken = [];
  while (clash.turn < 64 && onClock() !== clash.sides[clash.me]) {
    const p = undrafted().map((x) => [marchValue(x) * (0.9 + Math.random() * 0.2), x]).sort((a, b) => b[0] - a[0])[0][1];
    onClock().roster.push(p.id); clash.taken.push(p); clash.turn++;
  }
}
// Three different kinds of choice: a favorite, a team in the middle, and a star who might not last.
function marchChoices() {
  const left = undrafted(), kinds = [[1, 2], [3, 5], [6, 16]];
  const some = kinds.map(([lo, hi]) => left.find((p) => marchSeed(p.team) >= lo && marchSeed(p.team) <= hi)).filter(Boolean);
  for (const p of left) if (some.length < 3 && !some.includes(p)) some.push(p);
  return some;
}
const seedNote = (n) => (n <= 2 ? "A favorite, so they should last" : n <= 5 ? "A good team that could go far" : n <= 9 ? "Could go either way" : "Big underdog, so this could be a short stay");

// The weekend is over: count it up, and the winners take the losers' players who are still in.
function settleWeekend() {
  const { k } = clash, week = WEEKENDS[k].start, pairs = sideNow().pairs(k);
  const total = (s, list) => list.reduce((n, p) => n + earned(p, k), 0);
  for (const pair of pairs) {
    const pts = new Map(pair.map((s) => [s, total(s, fiveOf(s))])), all = new Map(pair.map((s) => [s, total(s, crewOf(s, k))]));
    const [won, lost] = pair.slice().sort((a, b) => pts.get(b) - pts.get(a) || all.get(b) - all.get(a) || a.slot - b.slot);
    const theirs = crewOf(lost, k), moved = k < 2 ? theirs.filter((p) => aliveAt(p, k + 1)).map((p) => p.id) : [];
    won.roster.push(...moved); lost.roster = lost.roster.filter((id) => !moved.includes(id));
    for (const s of pair) clash.scores.push({ team_id: s.id, week, points: pts.get(s) });
    clash.results.push({ week, winner: won.id, loser: lost.id, winner_points: pts.get(won), loser_points: pts.get(lost), players: moved, theirs });
    const behind = Math.max(0, ...clash.sides.filter((s) => s.side_of === won.id).map((s) => s.side_rank));
    for (const s of clash.sides) if (s === lost || s.side_of === lost.id) Object.assign(s, { side_rank: behind + 1 + (s === lost ? 0 : s.side_rank), side_of: won.id });
  }
  Object.assign(clash, { k: k + 1, fives: new Map(), day: -1, opened: false });
}

async function marchPracticeView(me) {
  clearTimeout(practice.timer);
  if (!clash.players) clash.step = "intro";
  const mine = clash.sides?.[clash.me], colors = clash.teams, stops = ["Draft", ...WEEKENDS.map((w) => w.name)];
  const go = (step) => { clash.step = step; scrollTo(0, 0); render(); };
  const at = { intro: -1, draft: 0, done: 3 }[clash.step] ?? 1 + clash.k - (clash.step === "result" ? 1 : 0);
  const page = (html) => {
    $("app").innerHTML = `<div class="try"><div class="try-top">${at < 0 ? "<span></span>" : `<span class="pips" role="img" aria-label="${stops[at]}, step ${at + 1} of 4">${stops.map((_, i) => `<i class="${i <= at ? "used" : ""}"></i>`).join("")}</span>`}<a href="#takeover">${at < 0 ? "Back to Takeover" : "Leave practice"}</a></div>${html}</div>`;
  };
  const jersey = (p) => badge(p, colors), seedOf = (p) => `${marchSeed(p.team)} seed`;

  if (clash.step === "intro") {
    teamLights({ name: "Your team", color: practice.color, slot: 0 });
    page(`<h1>Play all of March in <em>three minutes</em></h1><p>Takeover starts in March. Practice it now with last year's tournament, using real players and what they really scored. No account needed.</p>
    <section><h2>How it works</h2><ul class="adds"><li>Eight teams draft 8 players each. You play against seven robots.</li><li>Each weekend, your five starters face another team's five.</li><li>Win, and you take their players who are still in the tournament.</li><li>Lose, and you join the team that beat you, so you're never out.</li></ul></section>
    <section><h2>Pick your team color</h2><div class="swatches">${TRY_COLORS.map((c) => `<button type="button" data-color="${c}" style="background:${c}" aria-label="${c}" aria-pressed="${c === practice.color}"></button>`).join("")}</div></section>
    <button type="button" class="cta wide-btn" id="next">Start the draft</button>`);
    $("app").querySelector(".swatches").onclick = (e) => {
      const c = e.target.dataset.color; if (!c) return;
      practice.color = c; remember("color", c); render();
    };
    $("next").onclick = async () => {
      $("next").disabled = true; $("next").textContent = "Loading last March…";
      try { await loadMarch(); newMarch(); robotsPick(); if (me === run) go("draft"); }
      catch (err) { say(err.message); if (me === run) { $("next").disabled = false; $("next").textContent = "Try again"; } }
    };
    return;
  }

  if (clash.step === "draft") {
    teamLights(mine);
    const n = mine.roster.length, [title, tip] = MARCH_TIPS[n], choices = marchChoices(), gone = clash.taken.slice(-3).map((p) => esc(lastName(p.name))).join(", ").replace(/, ([^,]*)$/, " and $1");
    page(`<p class="kicker">Pick ${n + 1} of 8</p><h1 class="small">${title}</h1><p>${tip}</p>${gone ? `<p class="dim">Robots just took ${gone}.</p>` : ""}
    <div class="choices">${choices.map((p) => `<button type="button" data-id="${Number(p.id)}">${badge(p, colors, true)}<span><b>${esc(p.name)}</b><small>${esc(p.team)} &middot; ${esc(plainSpot(p.position))}</small><span><b class="seed-line">${seedOf(p)}.</b> ${seedNote(marchSeed(p.team))}</span></span><strong>${p.avg.toFixed(1)}<small>a game</small></strong></button>`).join("")}</div>
    <button type="button" class="plain" id="any">${n ? "Pick the rest for me" : "Pick for me"}</button>
    ${n ? `<h2 class="part">Your team so far</h2><p class="so-far">${mine.roster.map((id) => clash.players.get(id)).map((p) => `<span>${jersey(p)}<b>${esc(lastName(p.name))}<small>${esc(p.team)}, ${seedOf(p)}</small></b></span>`).join("")}</p>` : ""}`);
    const pick = (p) => { mine.roster.push(p.id); clash.turn++; robotsPick(); };
    const move = () => go(mine.roster.length < 8 ? "draft" : "five");
    $("app").querySelector(".choices").onclick = (e) => { const id = Number(e.target.closest("[data-id]")?.dataset.id); if (id) { pick(clash.players.get(id)); move(); } };
    $("any").onclick = () => { do pick(marchChoices().sort((a, b) => marchValue(b) - marchValue(a))[0]); while (n && mine.roster.length < 8); move(); };
    return;
  }

  const s = sideNow(), side = s.side(mine);

  if (clash.step === "five") {
    const { k } = clash, foe = s.pairs(k).find((m) => m.includes(side)).find((x) => x !== side), players = crewOf(side, k), first = (p) => teamGames(p, k)[0];
    teamLights(side, foe);
    let five = players.slice(0, 5);
    clash.fives.set(side.id, five);
    page(`<p class="kicker">${WEEKENDS[k].name}</p><h1 class="small">Set your five</h1><p>${side === mine ? "You" : `You run ${esc(side.name)}'s side now. You`} play <b>${esc(foe.name)}</b> next. ${k ? "" : "Your best scorers are in already. Tap a player to swap them with someone on the bench."}</p>
    ${players.length < 5 ? `<p class="tip">${players.length ? `Only ${count(players.length, "player")} left on your side, so you start with open spots.` : "Everyone on your side has been knocked out. It would take a miracle."}</p>` : ""}
    <button type="button" class="cta wide-btn" id="play">Play the weekend</button><div id="five"></div>
    <p class="dim">In the real game, each player locks at noon Eastern on the day of their first game.</p>`);
    const paint = rosterList($("five"), {
      players: () => players, colors, anyone: true, still: true, five: () => five, ok: (list) => list.length <= 5,
      tip: () => `<b>${five.length} of 5</b> starting. Every game they play this weekend counts.`,
      empty: "Everyone still in the tournament is starting.",
      value: (p) => [p.avg.toFixed(1), "a game"],
      status: (p) => missing(p, k) ? `${seedOf(p)}, out this weekend` : `${seedOf(p)}${first(p) ? `, ${fullDay(first(p).game_date)} vs ${esc(first(p).opponent)}${marchSeed(first(p).opponent) ? ` (${marchSeed(first(p).opponent)} seed)` : ""}` : ""}`,
      games: () => [],
      tiles: (p) => [["Fantasy average", p.avg.toFixed(1)], ["Points", p.ppg.toFixed(1)], ["Rebounds", p.rpg.toFixed(1)], ["Assists", p.apg.toFixed(1)], ["Seed", marchSeed(p.team)]],
      swap: (comes, sits) => { five = [...five.filter((p) => p !== sits), comes]; clash.fives.set(side.id, five); paint(); },
    });
    $("play").onclick = () => { clash.day = -1; go("weekend"); };
    return;
  }

  // One side of the matchup, with scores up to day `upto`. A player's next game only shows once they've won the last one.
  const column = (team, five, k, upto) => {
    const days = clash.days[k], rows = five.map((p) => {
      const plan = teamGames(p, k), past = plan.filter((g) => days.indexOf(g.game_date) <= upto), out = clash.teams.get(p.team).out_on;
      const lost = past.some((g) => g.game_date === out), next = lost ? null : plan[past.length], done = gamesIn(p, k, upto).map((g) => g[2]);
      const note = lost ? "Knocked out" : next && upto < days.length - 1 ? `${past.length ? "Won, plays" : "Plays"} ${fullDay(next.game_date).slice(0, 3)}` : k === 2 ? "Champion" : "Still in";
      return { p, done, lost, fresh: past.at(-1)?.game_date === days[upto], ahead: next && upto < days.length - 1 ? 1 : 0, row: { id: 0, p, points: done.reduce((a, b) => a + b, 0), played: past.length > 0, note } };
    });
    return { team, rows, total: rows.reduce((n, r) => n + r.row.points, 0), five: rows.map((r) => r.row), bench: [] };
  };

  if (clash.step === "weekend") {
    const { k, day: today } = clash, days = clash.days[k], games = s.pairs(k), pair = games.find((m) => m.includes(side)), foe = pair.find((x) => x !== side);
    const a = column(side, fiveOf(side), k, today), b = column(foe, fiveOf(foe), k, today), live = [...a.rows, ...b.rows].filter((r) => r.fresh);
    teamLights(side, foe);
    const star = live.filter((r) => r.done.length).sort((x, y) => y.done.at(-1) - x.done.at(-1))[0], bye = a.rows.filter((r) => r.fresh && r.lost).map((r) => esc(lastName(r.p.name)));
    const line = today < 0 ? "Here come the games." : [star && `${esc(lastName(star.p.name))} earned ${star.done.at(-1).toFixed(1)} for ${a.rows.includes(star) ? "you" : esc(foe.name)}.`,
      bye.length && `${bye.join(", ").replace(/, ([^,]*)$/, " and $1")} got knocked out.`].filter(Boolean).join(" ") || "None of these players had a game today.";
    nightKey(`march-${k}`); night.odds = playOut("all", [a, b].map((x) => x.rows.map((r) => ({ done: r.done, live: [], ahead: r.ahead, proj: r.p.avg }))), 800);
    const mini = (m) => { const sum = (t) => column(t, fiveOf(t), k, today).total; return miniMatch("", m[0], m[1], sum); };
    page(`<p class="kicker">${WEEKENDS[k].name}</p><h1 class="small">${today < 0 ? "Tip-off" : fullDay(days[today])}</h1><p class="day-line" role="status">${line}</p><p><button type="button" class="plain" id="end">Skip to the end</button></p>
    ${stillGame(faceOff(a, b, colors))}
    ${games.length > 1 ? `<h2 class="part">Other games</h2><div class="week-games">${stillMatch(games.filter((m) => m !== pair).map(mini).join(""))}</div>` : ""}`);
    paintOdds([a, b]);
    const finish = () => {
      const fives = new Map(pair.map((t) => [t.id, fiveOf(t)]));
      settleWeekend();
      const now = sideNow().side(mine), beaten = pair.find((t) => t !== now);
      Object.assign(clash, { joined: now !== side, last: [fives.get(now.id), fives.get(beaten.id)] });
      if (clash.k === 3) remember("practiced-march"); go(clash.k === 3 ? "done" : "result");
    };
    $("end").onclick = finish;
    practice.timer = setTimeout(() => { if (me !== run) return; if (clash.day >= days.length - 1) finish(); else { clash.day++; render(); } }, today < 0 ? 900 : today === days.length - 1 ? 3000 : 2400);
    return;
  }

  // What just happened, from my side of it.
  const last = clash.k - 1, r = clash.results.find((x) => x.week === WEEKENDS[last].start && x.winner === side.id), beat = s.get(r.loser), won = r.winner_points.toFixed(1), lost = r.loser_points.toFixed(1);
  const { joined } = clash; // my side lost, so I'm on the winner's now
  teamLights(side);

  if (clash.step === "result") {
    const open = !joined && r.players.length && !clash.opened;
    const others = clash.results.filter((x) => x.week === r.week && x !== r).map((x) => miniMatch("", s.get(x.winner), s.get(x.loser), (t) => (t.id === x.winner ? x.winner_points : x.loser_points))).join("");
    const left = crewOf(side, clash.k).length;
    page(`<p class="kicker">${WEEKENDS[last].name} is over</p>
    <section class="took${open ? " shut" : ""}" id="took"><h1 class="small">${joined ? `${esc(side.name)} took over your side` : `You took over ${esc(beat.name)}`}</h1>
      <p>${joined ? `They won ${won} to ${lost}. You're on their side now, and because a robot led it, you run it. You can still win it all.` : `You won ${won} to ${lost}. ${r.players.length ? "Their players who are still in the tournament are yours." : "None of their players are still in the tournament."}`}</p>
      ${open ? `<button type="button" id="grab">Take them all</button>` : ""}
      <ul class="lineup">${r.theirs.slice().sort((a, b) => r.players.includes(b.id) - r.players.includes(a.id)).map((p) => { const got = r.players.includes(p.id); return `<li class="${got ? "yours" : "bench"}"><span class="player">${jersey(p)}<span>${esc(p.name)}<small>${esc(p.team)}, ${seedOf(p)}</small></span></span><b class="stamp">${got ? (joined ? "Moved" : "Yours") : "Knocked out"}</b></li>`; }).join("")}</ul></section>
    <p>Your side now has <b>${count(left, "player")}</b> still in the tournament. ${clash.k === 1 ? "Four sides are left." : "Two sides are left."}</p>
    <button type="button" class="cta wide-btn" id="next">Go to the ${WEEKENDS[clash.k].name.toLowerCase()}</button>
    <h2 class="part">Other games</h2><div class="week-games">${stillMatch(others)}</div>`);
    if ($("grab")) $("grab").onclick = (e) => { clash.opened = true; $("took").classList.replace("shut", "open"); e.target.remove(); };
    $("next").onclick = () => go("five");
    return;
  }

  const solo = side === mine;
  page(`<h1>${solo ? "You took over <em>everything</em>" : joined ? `${esc(side.name)} took over <em>everything</em>` : "Your side took over <em>everything</em>"}</h1>
  <p>The final was ${won} to ${lost}. ${solo ? "You beat every team you faced, and all eight ended up on your side." : joined ? "They won the last game, and you joined them at the very end." : `You lost along the way, joined ${esc(side.name)}, and helped win it all.`} That's the whole game.</p>
  <a class="cta" href="#takeover">Set up a league for March</a><p class="center"><button type="button" class="plain" id="again">Practice again</button></p>
  ${stillGame(faceOff(column(side, clash.last[0], 2, 9), column(beat, clash.last[1], 2, 9), colors))}
  <section><h2>What's different in March</h2><ul class="adds"><li>You draft live with friends between March 14 and 17. Robots fill empty spots.</li><li>The games are real, so each weekend takes a weekend.</li><li>If a friend beats you, they set the five, and you suggest who should start.</li></ul></section>`);
  $("again").onclick = () => go("intro");
}
// Small matchups to look at, with nothing to tap.
const stillMatch = (html) => html.replaceAll(/<a class="match" href=""/g, '<div class="match"').replaceAll("</a>", "</div>");
// The way in, for pages about Takeover.
const marchCard = (title) => `<section><h2>${title}</h2><p>Play all three weekends against robots, using last year's tournament. It takes about three minutes.</p><a class="btn" href="#practice-takeover">Practice Takeover</a></section>`;
