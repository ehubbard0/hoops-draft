// A first visit: a one minute practice round, and a simple way into a first league. Uses the helpers in app.js.
// The practice round never touches the database's leagues. It uses real players and games they've already played.
const PLAIN_STATS = [["pts", "Points", 1], ["reb", "Rebounds", 1.2], ["ast", "Assists", 1.5], ["stl", "Steals", 3], ["blk", "Blocks", 3], ["tov", "Turnovers", -1]];
const TRY_COLORS = ["#1d6fe0", "#e0202b", "#0f7a4f", "#6b34c9", "#ff5a36", "#f2b705", "#e7398a", "#d7ff3e"];
const TRY_ROUNDS = [
  ["g", "Pick your first guard", "In a draft, teams take turns. Once you pick a player, nobody else in your league can have them."],
  ["g", "Pick another guard", "The big number is fantasy points per game. Higher is better."],
  ["big", "Now a forward or center", "Taller players usually get more rebounds and blocks, and those count too."],
  ["big", "One more forward or center", "You don't need to know the names. Go by what they do well."],
  ["any", "Last pick, any position", "Take whoever you like best."],
];
// Every way to practice, in one place. None of them needs an account.
function practiceGames() {
  const card = (title, text, href, button, alt) => `<section><h2>${title}</h2><p>${text}</p><a class="btn${alt ? " alt" : ""}" href="#${href}">${button}</a></section>`;
  $("app").innerHTML = `<h1 class="small">Practice</h1><p class="dim">Play against robots. Nothing here counts.</p><div class="modes">
  ${card("Practice week", "New to fantasy? Draft five players and play a week. It takes about a minute.", "practice", "Learn by playing", recall("practiced"))}
  ${card("Mock draft", "Try out your picks in a full draft. It takes about five minutes.", "mock", "Start a mock draft", !recall("practiced"))}
  ${card("Practice Takeover", "Play the March game with last year's tournament. It takes about three minutes.", "practice-takeover", "Play Takeover", true)}</div>`;
}
const TRY_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TRY_WHEN = [[0, 3], [1, 4], [0, 2], [2, 5], [1, 3]]; // the two days each of the five plays
const TEAM_NAMES = ["Net Gains", "Bank Shots", "Glass Eaters", "Full Court", "Nothing But Net", "Buckets Inc", "Rim City", "Triple Threat", "Fast Break", "Sixth Man"];
const practice = { step: "color", color: TRY_COLORS[0] };

// Small notes on this device only: who has finished practice, and which tips they've seen.
const recall = (k) => { try { return localStorage.getItem("heave-" + k); } catch { return null; } };
const remember = (k, v = "1") => { try { localStorage.setItem("heave-" + k, v); } catch { /* private browsing */ } };
// A one-time tip for someone new. People who say they know fantasy never see them.
const firstTip = (k, text) => (!user || recall("expert") || recall("tip-" + k) ? "" : `<p class="tip first" data-tip="${k}"><span>${text}</span><button type="button" class="plain">Got it</button></p>`);
addEventListener("click", (e) => {
  const tip = e.target.closest?.(".tip[data-tip] button")?.parentElement;
  if (tip) { remember("tip-" + tip.dataset.tip); tip.remove(); }
  if (e.target.closest?.("[data-expert]")) remember("expert");
});

const mean = (games, k) => games.reduce((n, g) => n + Number(g[k]), 0) / games.length;
// What a player is good at, in words anyone can follow.
function plainly(games) {
  const [pts, reb, ast, stl, blk] = ["pts", "reb", "ast", "stl", "blk"].map((k) => mean(games, k)), n = (x) => x.toFixed(1);
  const traits = [
    [pts / 17, `Scores a lot, with ${n(pts)} points a game`],
    [reb / 8, `Grabs ${n(reb)} rebounds a game`],
    [ast / 4.8, `Sets up teammates, with ${n(ast)} assists a game`],
    [stl / 2, `Takes the ball away, with ${n(stl)} steals a game`],
    [blk / 1.7, `Blocks ${n(blk)} shots a game`],
  ].sort((a, b) => b[0] - a[0]);
  return traits[0][1] + (traits[1][0] >= 1 ? `. ${traits[1][1]}` : "");
}
const shuffle = (list) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Three players to choose from in each round, all among the best in the country.
async function dealPractice() {
  const best = (keys, n) => q(sb.from("draft_pool").select("*").in("position", keys.flatMap((k) => POSITIONS[k][1])).order("proj", { ascending: false }).order("id").limit(n));
  const [guards, bigs] = await Promise.all([best(["g"], 24), best(["f", "c"], 24)]);
  const few = [...shuffle(guards).slice(0, 11), ...shuffle(bigs).slice(0, 11)];
  const [stats, colors] = await Promise.all([
    q(sb.from("game_stats").select("*").in("player_id", few.map((p) => p.id)).order("game_date", { ascending: false })),
    teamColors(few),
  ]);
  const ready = few.map((p) => ({ p, id: Number(p.id), games: stats.filter((s) => s.player_id === p.id) })).filter((x) => x.games.length > 1).map((x) => ({ ...x, avg: mean(x.games, "fp") }));
  const isGuard = (x) => POSITIONS.g[1].includes(x.p.position), g = ready.filter(isGuard), b = ready.filter((x) => !isGuard(x));
  if (g.length < 7 || b.length < 8) throw new Error("Practice needs players with a few games behind them. Try again later in the season.");
  const rounds = [g.slice(0, 3), g.slice(3, 6), b.slice(0, 3), b.slice(3, 6), [g[6], b[6], b[7]]].map((r) => r.sort((x, y) => y.avg - x.avg));
  Object.assign(practice, { rounds, colors, mine: [], theirs: [], note: "" });
}

const tryTeams = () => ({
  me: { name: "Your team", color: practice.color, accent: "#ffffff", emblem: "ME" },
  foe: { name: "The robot", color: farApart(practice.color, "#e0202b") && farApart(practice.color, "#ff5a36") ? "#e0202b" : "#1d6fe0", accent: "#ffffff", emblem: "🤖" },
});

async function practiceView(me) {
  clearTimeout(practice.timer);
  if (practice.step !== "color" && !practice.rounds) practice.step = "color";
  const { me: mine, foe } = tryTeams(), steps = ["draft", "score", "captain", "week"], at = steps.indexOf(practice.step);
  if (practice.step === "week") teamLights(mine, foe); else teamLights(mine);
  const go = (step) => { practice.step = step; scrollTo(0, 0); render(); };
  const page = (html) => {
    $("app").innerHTML = `<div class="try"><div class="try-top">${at < 0 ? "<span></span>" : `<span class="pips" role="img" aria-label="Step ${at + 1} of 4">${steps.map((_, i) => `<i class="${i <= at ? "used" : ""}"></i>`).join("")}</span>`}${practice.step === "week" && practice.day >= TRY_DAYS.length - 1 ? "" : `<a href="#start" data-expert>${at < 0 ? "I already know fantasy" : "Skip practice"}</a>`}</div>${html}</div>`;
  };

  if (practice.step === "color") {
    page(`<h1>Learn it in <em>one minute</em></h1><p>Draft five college players, see how they earn points, and play a week against a robot. No account needed.</p>
    <section><h2>Pick your team color</h2><div class="swatches">${TRY_COLORS.map((c) => `<button type="button" data-color="${c}" style="background:${c}" aria-label="${c}" aria-pressed="${c === practice.color}"></button>`).join("")}</div><p class="dim">In Heave, your matchups light up in your color.</p></section>
    <button type="button" class="cta wide-btn" id="next">Start the draft</button>`);
    $("app").querySelector(".swatches").onclick = (e) => {
      const c = e.target.dataset.color; if (!c) return;
      practice.color = c; remember("color", c); teamLights(tryTeams().me);
      $("app").querySelectorAll("[data-color]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.color === c)));
    };
    $("next").onclick = async () => {
      $("next").disabled = true; $("next").textContent = "Finding players…";
      try { await dealPractice(); if (me === run) go("draft"); } catch (err) { say(err.message); if (me === run) { $("next").disabled = false; $("next").textContent = "Try again"; } }
    };
  }

  if (practice.step === "draft") {
    const k = practice.mine.length, [, title, tip] = TRY_ROUNDS[k], choices = practice.rounds[k];
    page(`<p class="kicker">Pick ${k + 1} of 5</p><h1 class="small">${title}</h1><p>${practice.note ? `<b>${esc(practice.note)}</b> ` : ""}${tip}</p>
    <div class="choices">${choices.map((x, i) => `<button type="button" data-pick="${i}">${badge(x.p, practice.colors, true)}<span><b>${esc(x.p.name)}</b><small>${esc(x.p.team)} &middot; ${esc(plainSpot(x.p.position))}</small><span>${plainly(x.games)}</span></span><strong>${x.avg.toFixed(1)}<small>a game</small></strong></button>`).join("")}</div>
    <button type="button" class="plain" id="any">Pick for me</button>
    ${k ? `<h2 class="part">Your team so far</h2><p class="so-far">${practice.mine.map((x) => `<span>${badge(x.p, practice.colors)}<b>${esc(lastName(x.p.name))}<small>${schoolSpot(x.p)}</small></b></span>`).join("")}</p>` : ""}`);
    const pick = (i) => {
      const left = choices.filter((_, j) => j !== i), other = left[Math.floor(Math.random() * left.length)];
      practice.mine.push(choices[i]); practice.theirs.push(other);
      practice.note = `You took ${lastName(choices[i].p.name)}, and the robot took ${lastName(other.p.name)}.`;
      go(practice.mine.length < 5 ? "draft" : "score");
    };
    $("app").querySelector(".choices").onclick = (e) => { const b = e.target.closest("[data-pick]"); if (b) pick(Number(b.dataset.pick)); };
    $("any").onclick = () => pick(0);
  }

  if (practice.step === "score") {
    // Someone who shows off more than points makes the clearest example.
    const x = practice.mine.slice().sort((a, b) => Number(b.games[0].fp) - Number(a.games[0].fp))[0], g = x.games[0], good = practice.guess === "blk";
    page(`<h1 class="small">How players earn points</h1><p>Players earn fantasy points for what they do in real games.</p>
    <section><h2>Quick guess: which is worth more?</h2><div class="ctas guess"><button type="button" data-guess="pts" class="plain">Scoring 2 points</button><button type="button" data-guess="blk" class="${practice.guess ? "" : "plain"}">Blocking a shot</button></div>
    ${practice.guess ? `<p role="status"><b>${good ? "You got it." : "It's the block."}</b> A block or a steal is worth 3. Every point scored is worth 1.</p>` : ""}</section>
    ${practice.guess ? `<section class="math"><h2>${esc(lastName(x.p.name))}'s last game</h2>${table(["", "Did", "Worth", "Earned"], PLAIN_STATS.map(([s, label, worth]) => [label, Number(g[s]), `&times; ${worth}`, `<b>${(g[s] * worth).toFixed(1)}</b>`]))}<p class="sum"><span>Fantasy points</span><strong>${Number(g.fp).toFixed(1)}</strong></p></section>
    <button type="button" class="cta wide-btn" id="next">Next: choose a captain</button>` : ""}`);
    $("app").querySelector(".guess").onclick = (e) => { const v = e.target.dataset.guess; if (v && !practice.guess) { practice.guess = v; render(); } };
    if ($("next")) $("next").onclick = () => go("captain");
  }

  if (practice.step === "captain") {
    page(`<h1 class="small">Choose your captain</h1><p>Each week, one player is your captain and earns <b>1.5 times</b> the points. Most people go with their best player.</p>
    <div class="choices">${practice.mine.slice().sort((a, b) => b.avg - a.avg).map((x) => `<button type="button" data-id="${x.id}">${badge(x.p, practice.colors, true)}<span><b>${esc(x.p.name)}</b><small>${esc(x.p.team)} &middot; ${esc(plainSpot(x.p.position))}</small><span>${x.avg.toFixed(1)} a game, or ${(x.avg * 1.5).toFixed(1)} as captain</span></span></button>`).join("")}</div>`);
    $("app").querySelector(".choices").onclick = (e) => {
      const id = Number(e.target.closest("[data-id]")?.dataset.id); if (!id) return;
      Object.assign(practice, { captain: id, saved: {}, foeCaptain: practice.theirs.slice().sort((a, b) => b.avg - a.avg)[0].id, day: -1 });
      go("week");
    };
  }

  if (practice.step === "week") {
    const today = practice.day, over = today >= TRY_DAYS.length - 1;
    // Each player's last two real games, spread over the week. One of them counts: the one that's locked in, or the last one played.
    const saved = practice.saved, robotLocks = (x) => Number(x.games[0].fp) >= rideValue(x.avg, 1);
    const column = (team, five, captain) => {
      const rows = five.map((x, i) => {
        const boost = x.id === captain ? 1.5 : 1, [first, second] = TRY_WHEN[i], done = x.games.slice(0, 2).filter((_, j) => TRY_WHEN[i][j] <= today).map((g) => Number(g.fp));
        const locked = done.length > 0 && (five === practice.mine ? saved[x.id] === "lock" : robotLocks(x)), counts = locked ? done[0] : done.at(-1);
        const note = locked ? "Locked in" : done.length > 1 ? "Final" : done.length ? `So far, plays ${TRY_DAYS[second].slice(0, 3)}` : `Plays ${TRY_DAYS[first].slice(0, 3)}`;
        return { x, boost, first, second, counts, fresh: TRY_WHEN[i].includes(today), done, locked, row: { id: 0, p: x.p, captain: boost > 1, points: (counts || 0) * boost, played: done.length > 0, note } };
      });
      return { team, rows, total: rows.reduce((n, r) => n + r.row.points, 0), five: rows.map((r) => r.row), bench: [] };
    };
    const a = column(mine, practice.mine, practice.captain), b = column(foe, practice.theirs, practice.foeCaptain), won = a.total >= b.total;
    const star = over ? null : [...a.rows, ...b.rows].filter((r) => r.fresh).sort((x, y) => y.boost * y.done.at(-1) - x.boost * x.done.at(-1))[0];
    // After a first game you decide: lock it in, or wait for the second. Then you see how it turned out.
    const ask = over ? null : a.rows.find((r) => r.done.length === 1 && !saved[r.x.id]), pts = (n, r) => (n * r.boost).toFixed(1);
    const news = a.rows.filter((r) => r.second === today).map((r) => {
      const who = esc(lastName(r.x.p.name)), [was, is] = r.done, more = Math.abs(was - is) * r.boost;
      return r.locked ? (was >= is ? `${who} only got ${pts(is, r)} this time. Locking in ${pts(was, r)} was a good call.` : `${who} got ${pts(is, r)} this time, but you locked in ${pts(was, r)}.`)
        : is >= was ? `Waiting on ${who} paid off: ${pts(is, r)}, up from ${pts(was, r)}.` : `Waiting on ${who} cost you ${more.toFixed(1)}: ${pts(is, r)}, down from ${pts(was, r)}.`;
    }).join(" ");
    const line = today < 0 ? "One game from each player counts. After a game, lock that score in, or wait and hope the next one is better. These are real games your players already had this season." : news ? news
      : star ? `${esc(lastName(star.x.p.name))} earned ${(star.done.at(-1) * star.boost).toFixed(1)}${star.boost > 1 ? " as captain" : ""} for ${a.rows.includes(star) ? "you" : "the robot"}.` : "";
    nightKey("practice"); night.odds = playOut("lock", [a, b].map((s) => s.rows.map((r) => ({ captain: r.boost > 1, now: r.counts ?? null, sealed: r.locked, live: [], ahead: 2 - r.done.length, proj: r.x.avg }))), 800);
    if (over) remember("practiced");
    page(`${over ? `<h1>${won ? "You won <em>the week</em>" : "The robot won <em>this one</em>"}</h1><p>${a.total.toFixed(1)} to ${b.total.toFixed(1)}. ${won ? "That's the whole game." : "It happens to everyone, and next week starts fresh."} Now you know how to draft, lock in a score and win a week.</p>
      <a class="cta" href="#start">Play in a real league</a><p class="center"><button type="button" class="plain" id="again">Practice again</button></p>`
      : `<h1 class="small">${today < 0 ? "Now play the week" : TRY_DAYS[today]}</h1><p class="day-line" role="status">${line}</p>${today < 0 ? `<button type="button" class="cta wide-btn" id="play">Play the week</button>` : ask ? `<div class="next-step"><p><b>${esc(lastName(ask.x.p.name))} scored ${pts(ask.done[0], ask)}${ask.boost > 1 ? " as captain" : ""}</b><span>They usually get about ${pts(ask.x.avg, ask)}, and play again ${TRY_DAYS[ask.second]}. Keep this score, or try for a better one?</span></p><span class="actions">${slideLock(pts(ask.done[0], ask), `data-keep="lock"`, "cta")}<button type="button" class="plain" data-keep="wait">Wait</button></span></div>` : ""}
      ${today >= 0 ? `<p><button type="button" class="plain" id="end">Skip to the end</button></p>` : ""}`}
    ${stillGame(faceOff(a, b, practice.colors))}
    ${over ? `<section><h2>What a real league adds</h2><ul class="adds"><li>You draft 11 players and start 7, and you can swap in someone from your bench.</li><li>You play a new team every week, and the best teams make the playoffs.</li><li>You can trade, and swap out players who aren't helping.</li></ul><p class="dim">Busy? If you never lock a score in, the last game each starter played counts.</p></section>` : ""}`);
    paintOdds([a, b]);
    if ($("play")) $("play").onclick = () => { practice.day = 0; render(); };
    $("app").querySelectorAll("[data-keep]").forEach((b) => {
      const keep = () => { saved[ask.x.id] = b.dataset.keep; render(); };
      b.onclick = b.dataset.keep === "wait" ? keep : () => askSure(`Lock in ${lastName(ask.x.p.name)}'s ${pts(ask.done[0], ask)}?`, "<p>This can't be undone, and their next game won't count.</p>", "Lock it in", keep, "Not yet", true);
      b.addEventListener("slid", b.onclick);
    });
    if ($("end")) $("end").onclick = () => { practice.day = TRY_DAYS.length - 1; scrollTo(0, 0); render(); };
    if ($("again")) $("again").onclick = () => { Object.assign(practice, { rounds: null, guess: "", note: "" }); go("color"); };
    if (today >= 0 && !over && !ask) practice.timer = setTimeout(() => { if (me === run) { practice.day++; if (practice.day === TRY_DAYS.length - 1) scrollTo(0, 0); render(); } }, news ? 4000 : 2200);
  }
}
const plainSpot = (p) => (POSITIONS.g[1].includes(p) ? "Guard" : POSITIONS.f[1].includes(p) ? "Forward" : "Center");
// A matchup to look at, with nothing to tap.
const stillGame = (html) => html.replaceAll(/<a class="half" href="[^"]*"/g, '<span class="half"').replaceAll("</a>", "</span>");

// The shortest way into a league: name a team, then play robots or friends.
async function startView(me) {
  const [listed, next] = await Promise.all([q(sb.from("leagues").select("*, teams(user_id)").eq("status", "open").eq("mode", "season").eq("listed", true).order("created_at", { ascending: false }).limit(30)), publicNext()]);
  const open = listed.filter((l) => l.teams.length < l.max_teams && !l.teams.some((t) => t.user_id === user.id)).slice(0, 5);
  if (me !== run) return;
  let name = TEAM_NAMES[Math.floor(Math.random() * TEAM_NAMES.length)];
  $("app").innerHTML = `<h1>Get your <em>team</em></h1>
  <form id="first"><section><h2>Name your team</h2><div class="name-row"><input name="team" value="${name}" minlength="2" maxlength="30" aria-label="Team name" autocomplete="off" required><button type="button" class="plain" id="other">New idea</button></div></section>
  <section><h2>Play robots</h2><p>Good for a first season. You and five robots, ready right now.</p><div class="ctas"><button name="how" value="quick">Pick my players for me</button><button name="how" value="draft" class="plain">Draft my own</button></div></section>
  ${publicCard(next, `<button name="how" value="public" class="plain">Join a public league</button>`)}
  <section><h2>Play friends</h2><p>We'll make a league and give you a link to send them.</p><div class="ctas"><select name="max" aria-label="How many teams">${[4, 6, 8, 10, 12].map((n) => `<option value="${n}"${n === 8 ? " selected" : ""}>${n} teams</option>`).join("")}</select><button name="how" value="friends" class="plain">Make a league</button></div><p class="dim">Did a friend send you a link? Open it to join their league.</p></section></form>
  ${open.length ? `<section><h2>Open to join</h2>${table(["League", "Teams", ""], open.map((l) => [esc(l.name), `${l.teams.length}/${l.max_teams}`, `<a class="pill small" href="#league-${l.id}">View</a>`]))}</section>` : ""}
  <p class="plain-links"><a href="#season">All league options</a><a href="#takeover">Takeover, the March game</a>${recall("practiced") ? "" : `<a href="#practice">Practice first</a>`}</p>`;
  const form = $("first"), field = form.elements.team;
  $("other").onclick = () => { name = TEAM_NAMES[(TEAM_NAMES.indexOf(name) + 1) % TEAM_NAMES.length]; field.value = name; };
  form.onsubmit = async (e) => {
    e.preventDefault(); say("");
    const how = e.submitter?.value || "quick", b = e.submitter, team = field.value.trim(), color = recall("color"), label = b?.textContent;
    const buttons = form.querySelectorAll("button"), busy = (on) => buttons.forEach((x) => { x.disabled = on; });
    const max = Number(form.elements.max.value);
    busy(true); if (b) b.textContent = how === "quick" ? "Drafting your team…" : "One second…";
    let id;
    try {
      id = how === "public" ? await q(sb.rpc("join_public", { p_team: team })) : await q(sb.rpc("create_league", { p_name: `${team} ${how === "friends" ? "and friends" : "vs robots"}`, p_mode: "season", p_max: how === "friends" ? max : 6, p_team: team }));
      if (color) {
        const t = await q(sb.from("teams").select("id").eq("league_id", id).eq("user_id", user.id).single());
        await q(sb.rpc("update_team", { p_team: t.id, p_name: team, p_color: color, p_accent: "#ffffff", p_emblem: null }));
      }
      if (how === "friends") await setPace(id, 90);
      else if (how !== "public") {
        await q(sb.rpc("add_bots", { p_league: id })); await q(sb.rpc("start_draft", { p_league: id }));
        // Robots pick as soon as you do, so this goes around once per pick.
        for (let i = 0; how === "quick" && i < 20; i++) {
          await q(sb.rpc("make_pick", { p_league: id }));
          if ((await q(sb.from("leagues").select("status").eq("id", id).single())).status !== "drafting") break;
        }
      }
      forgetShell();
      location.hash = how === "quick" ? `squad/${id}` : `league-${id}`;
    } catch (err) {
      // Once the league exists, the league page is the best place to carry on.
      if (id) { forgetShell(); location.hash = `league-${id}`; setTimeout(() => say(err.message), 300); return; }
      say(err.message); busy(false); if (b) b.textContent = label;
    }
  };
}
