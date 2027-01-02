// Home page and team customization. Uses the helpers in app.js.
const SWATCHES = ["#d7ff3e", "#ff5a36", "#1d6fe0", "#7a1230", "#0f7a4f", "#6b34c9", "#f2b705", "#e7398a", "#101820", "#f4f6f8"];
const LOGOS = ["🏀", "🔥", "⚡", "🐺", "🦅", "🐻", "🐯", "🦈", "🐐", "👑", "💀", "🚀"];
const inkOn = (bg) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#0b0d10" : "#ffffff";
};
const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join("").slice(0, 2).toUpperCase();

// A team's logo: its own colors and emblem, or a default based on its place in the league.
function teamStyle(t) {
  const bg = hex(t.color) || SWATCHES[[2, 3, 4, 5, 1, 7][t.slot % 6]];
  return { bg, edge: hex(t.accent) || "#ffffff", ink: inkOn(bg), mark: t.emblem || (t.is_bot ? "🤖" : initials(t.name)) };
}
function teamLogo(t, big) {
  const s = teamStyle(t);
  return `<span class="logo-badge${big ? " big" : ""}" style="background:${s.bg};border-color:${s.edge};color:${s.ink}" aria-hidden="true">${esc(s.mark)}</span>`;
}
const teamTag = (t) => `<span class="teamtag">${teamLogo(t)}<span>${esc(t.name)}</span></span>`;

// My place after each finished week, oldest first.
function climb(s, teams, own) {
  const weeks = new Map(teams.map((t) => [t, weekResults(s, t)]));
  return Array.from({ length: Math.min(s.w, s.regular) }, (_, k) => {
    const so = teams.map((t) => ({ t, wins: weeks.get(t).slice(0, k + 1).reduce((n, x) => n + (x === "w" ? 1 : x === "t" ? 0.01 : 0), 0), points: Array.from({ length: k + 1 }, (_, i) => s.pts(t, i)).reduce((n, x) => n + x, 0) }));
    return so.sort((a, b) => b.wins - a.wins || b.points - a.points).findIndex((x) => x.t === own) + 1;
  });
}

// Where I stand in each league, and what's waiting on me. Home and the league switcher both use it.
// Returns { teams: [{ team, own, all, line, game, place, needs }], needs }. `game` is this week's matchup, for the scoreboard on Home.
// The menu and the page often ask at the same moment, so they share one answer.
function myLeagues() {
  const ask = (shell.busy ||= loadLeagues().finally(() => { if (shell.busy === ask) shell.busy = null; }));
  return ask;
}
async function loadLeagues() {
  const who = user.id;
  const mine = sortTeams(await q(sb.from("teams").select("*, leagues(*)").eq("user_id", user.id)));
  const ids = mine.map((t) => t.league_id), today = easternDay();
  const [teams, scores, results, offers, locks] = ids.length ? await Promise.all([
    q(sb.from("teams").select("*").in("league_id", ids).order("slot")),
    Promise.all(ids.map((id) => q(sb.from("team_week_scores").select("*").eq("league_id", id)))).then((x) => x.flat()), // one league at a time, or the database adds up every league
    q(sb.from("takeovers").select("*").in("league_id", ids)),
    waitingFor(mine.map((t) => t.id)),
    mine.some((t) => t.leagues.lock_in) ? q(sb.rpc("lock_check")) : [],
  ]) : [[], [], [], [], []];
  const cards = mine.map((t) => {
    let so = null;
    const l = t.leagues, all = teams.filter((x) => x.league_id === l.id), own = all.find((x) => x.id === t.id) || t, needs = [];
    const need = (text, href, button) => needs.push({ league: l, text, href, button });
    const versus = (a, b, x, y) => (!x && !y ? `vs ${esc(b.name)}, no scores yet` : `${x === y ? "tied" : x > y ? "winning" : "losing"} ${x.toFixed(1)} to ${y.toFixed(1)} vs ${esc(b.name)}`);
    let line = "", game = null, place = null;
    if (l.status === "drafting") { line = "Drafting now"; need("The draft is on now", `league-${l.id}`, "Go"); }
    else if (l.status === "open") {
      line = `${all.length} of ${l.max_teams} teams in`;
      if (l.owner === user.id) all.length < l.max_teams ? need(`Invite ${count(l.max_teams - all.length, "more team")}`, `league-${l.id}`, "Invite") : l.mode === "season" && !l.drafts_at && need("Everyone's in. Start the draft", `league-${l.id}`, "Start");
      if (l.drafts_at) line = `Drafts ${draftTime(l.drafts_at)}, ${line}`;
    } else if (l.mode === "takeover") {
      const s = takeover(all, scores, results.filter((r) => r.league_id === l.id)), side = s.side(own);
      const foe = s.champion ? null : s.pairs(s.k).find((m) => m.includes(side))?.find((x) => x !== side);
      line = s.champion ? (side === own ? "You took over everything" : `${esc(side.name)}'s side won, with you on it`)
        : `${side === own ? "" : `On ${esc(side.name)}'s side. `}${WEEKENDS[s.k].name}${foe ? `: ${versus(side, foe, s.pts(side, s.k), s.pts(foe, s.k))}` : ""}`;
      place = { n: `Top ${s.standing.length}`, note: `${count(s.standing.length, "side")} left` };
      if (foe) game = { a: side, b: foe, x: s.pts(side, s.k), y: s.pts(foe, s.k), when: WEEKENDS[s.k].name, under: side === own ? ["", ""] : ["Your side", ""], from: WEEKENDS[s.k].start };
      if (!s.champion && today <= WEEKENDS[s.k].start) s.captain(side).id === own.id ? need(`Check your five for the ${WEEKENDS[s.k].name.toLowerCase()}`, `squad/${l.id}`, "Check") : need(`Suggest a five to ${esc(s.captain(side).name)}`, `squad/${l.id}`, "Help");
    } else {
      const s = season(l, all, scores.filter((x) => x.league_id === l.id)), r = recordText(s.rec.get(t.id));
      const pair = s.over ? null : s.pairs(s.w).find((m) => m.some((x) => x?.id === t.id)), opp = pair?.slice(0, 2).find((x) => x && x.id !== t.id);
      const round = ["Consolation", "Third place"].includes(pair?.[2]) ? `${pair[2]} game` : weekName(s, s.w);
      line = s.champion?.id === t.id ? "You won the title" : s.over ? `Season complete, ${r}` : `${r}. ${round}: ${opp ? versus(own, opp, s.pts(own, s.w), s.pts(opp, s.w)) : "bye week"}`;
      if (all.some((x) => s.pts(x, 0))) place = { n: nth(s.seeds.indexOf(own) + 1), note: `of ${all.length} teams${s.w ? "" : ", by points so far"}`,
        table: s.seeds.map((x, i) => ({ n: i + 1, team: x, me: x === own, has: s.w ? recordText(s.rec.get(x.id)) : s.pts(x, 0).toFixed(1) })) };
      so = { record: r, run: weekResults(s, own).slice(0, s.regular).filter(Boolean) };
      if (opp) game = { a: own, b: opp, x: s.pts(own, s.w), y: s.pts(opp, s.w), when: round, w: s.w, under: [own, opp].map((x) => recordText(s.rec.get(x.id))), from: isoDay(s.first + s.w * WEEK), to: isoDay(s.first + s.w * WEEK + 6 * DAY) };
      const worth = locks.filter((x) => x.team_id === t.id && x.kind === "lock").sort((a, b) => (a.next_at < b.next_at ? -1 : 1)), spare = locks.find((x) => x.team_id === t.id && x.kind === "spot");
      if (worth.length === 1) need(`Lock in ${esc(lastName(worth[0].name))}'s ${Number(worth[0].fp).toFixed(1)}? They play again ${whenNext(worth[0].next_at)}`, `plan/${l.id}`, "Decide");
      else if (worth.length) need(`${worth.length} scores worth locking in. The first runs out ${whenNext(worth[0].next_at)}`, `plan/${l.id}`, "Decide");
      if (spare) need(`${esc(lastName(spare.name))} could fill a spot in your starters`, `plan/${l.id}`, "Set it");
      // Monday and Tuesday, until they've opened it.
      const wk0 = isoDay(s.first + s.w * WEEK);
      if (l.lock_in && !s.over && today >= wk0 && today <= isoDay(day(wk0) + DAY) && !recall(planSeen(l.id, wk0))) need(`Your ${planName(s).toLowerCase()} is ready`, `plan/${l.id}`, "See it");
    }
    const waiting = offers.filter((o) => o.to_team === t.id).length;
    if (waiting) needs.unshift({ league: l, text: waiting === 1 ? "You have a trade offer" : `You have ${waiting} trade offers`, href: `trades/${l.id}`, button: "Look" });
    return { team: t, own, all, line, game, place, so, needs };
  });
  if (who === user?.id) Object.assign(shell, { mine, offers, cards, at: Date.now() });
  return { teams: cards, needs: cards.flatMap((c) => c.needs) };
}

// The whole game in one choice, on the front page: a made-up player has a score, and you lock it in or wait for their next game.
const tryOne = { now: 31.4, usual: 27, next: [18.2, 24.6, 36.8, 41.3][Math.floor(Math.random() * 4)], did: "" };
function tryOneHtml() {
  const { now, usual, next, did } = tryOne, locked = did === "lock", better = next > now, half = (title, n, on) => `<div class="${on ? "won" : ""}"><small>${title}</small><strong>${n.toFixed(1)}</strong><small>${on ? "This one counts" : "Doesn't count"}</small></div>`;
  if (!did) return `<section class="try-one"><p class="try-k">Try it. Your guard just played Monday.</p><div class="try-who">${badge({ name: "Jay Moss", team: "North State", jersey: "11", position: "G" }, new Map([["North State", { color: "e0202b" }]]))}<div><b>J. Moss</b><small>Usually gets about ${usual}.<br>Plays again Thursday.</small></div><strong>${now.toFixed(1)}</strong></div>
    <div class="try-two">${slideLock(now.toFixed(1), `data-try="lock"`, "cta")}<button type="button" class="plain" data-try="wait">Let it fly: wait for Thursday</button></div></section>`;
  const head = locked ? (better ? "You locked in Monday. Thursday was even better." : "You locked in Monday. Good call.") : better ? "You let it fly, and it paid off." : "You let it fly. Thursday came up short.";
  return `<section class="try-one" role="status"><p class="try-k">${head}</p><div class="try-vs">${half(locked ? "Monday, locked in" : "Monday", now, locked)}${half("Thursday", next, !locked)}</div>
    <p>That's the game. Do it with 7 players, and outscore one other team each week.</p><div class="try-two"><a class="cta" href="#start">Get my team</a><a class="btn alt" href="#practice">Play a practice week</a></div></section>`;
}
function tryOneOn() {
  const box = $("try-one");
  box.innerHTML = tryOneHtml();
  box.querySelectorAll("[data-try]").forEach((b) => { b.onclick = () => { tryOne.did = b.dataset.try; tryOneOn(); }; b.addEventListener("slid", b.onclick); });
}

// "Ends Sunday", or when a game that hasn't begun starts.
function gameTime({ from, to }) {
  const today = easternDay();
  return today < from ? `Starts ${day(from) - day(today) < WEEK ? weekday(from, "long") : shortDate(day(from))}` : !to ? "" : today < to ? `Ends ${weekday(to, "long")}` : "Ends tonight";
}

// One of my leagues on Home. A game shows as a scoreboard, and a league still filling up shows who's in.
function leagueCard({ team, own, all, line, game }) {
  const l = team.leagues, top = (note) => `<span class="lc-top"><b>${esc(l.name)}</b><small>${note}</small></span>`;
  const card = (body, foot) => `<a class="league-card" href="#league-${l.id}">${body}<span class="lc-foot"><span>${foot}</span>${icon("next")}</span></a>`;
  if (game) {
    const { a, b, x, y, when, under } = game;
    const side = (t, pts, note) => `<span class="lc-side">${teamLogo(t, true)}<b>${esc(t.name)}</b>${note ? `<small>${note}</small>` : ""}</span><strong>${pts.toFixed(1)}</strong>`;
    return card(`${top(when)}<span class="lc-face">${side(a, x, under[0])}<i>vs</i>${side(b, y, under[1])}</span>`, [`<b>${upDown({ game, own })}</b>`, gameTime(game)].filter(Boolean).join(" &middot; "));
  }
  if (l.status === "active") return card(`${top(rules(l)[0])}<span class="lc-mine">${teamLogo(own, true)}<b>${esc(own.name)}</b></span>`, line);
  const spots = Array.from({ length: Math.max(0, l.max_teams - all.length) }, () => `<i class="empty"></i>`).join("");
  return card(`${top(rules(l)[0])}<span class="lc-mine">${teamLogo(own, true)}<b>${esc(own.name)}</b></span><span class="lc-spots" aria-hidden="true">${all.map((t) => teamLogo(t)).join("")}${spots}</span>`, line);
}

// Two ways into another league, side by side.
function moreLeagues(next) {
  const crew = [[2, 0], [1, 1], [4, 4], [5, 9], [6, 6]].map(([c, m]) => teamLogo({ name: "", color: SWATCHES[c], emblem: LOGOS[m] })).join("");
  const fresh = next.at && !next.mine ? `<section><h2>Play new people</h2><p class="big-time"><strong>${clockTime(next.at)}</strong><span>Drafts ${draftDay(next.at)}</span></p><p>A public league of 8 teams. Robots take any empty spots. ${peopleIn(next.people)}</p><a class="btn" href="#start">Join a public league</a></section>` : "";
  return `<h2 class="part">Play more</h2><div class="modes more-leagues">${fresh}<section><h2>Play friends or robots</h2><p class="crew" aria-hidden="true">${crew}</p><p>Send friends a link to your own league, or take on robots right now.</p><a class="btn${fresh ? " alt" : ""}" href="#start">Start or join a league</a></section></div>`;
}

// Someone with no team yet. New people can learn first, and everyone else goes straight to a team.
function welcome(joins) {
  const learn = `<section><h3>New to fantasy?</h3><p>Play a one minute practice week against a robot. You'll learn as you go, even if you don't know any players.</p><a class="btn" href="#practice">Learn by playing</a></section>`;
  const team = `<section><h3>${recall("practiced") ? "You're ready" : "Played before?"}</h3><p>Name a team, then play robots right now or make a league with friends.</p><a class="btn" href="#start"${recall("practiced") ? "" : " data-expert"}>Get a team</a></section>`;
  return `<h1>Welcome to <em>Heave</em></h1><p>Pick college players, earn points from their real games, and beat a new team every week.</p><div class="modes">${recall("practiced") ? team + learn : learn + team}</div>${joins}
  <p class="plain-links"><a href="#season">All league options</a><a href="#takeover">Takeover, the March game</a></p>`;
}

async function homeView(me) {
  const [mine, open, next, alert] = await Promise.all([
    user ? myLeagues() : null,
    q(sb.from("leagues").select("*, teams(user_id)").eq("status", "open").eq("listed", true).order("created_at", { ascending: false }).limit(30)),
    publicNext(),
    reportAlert(),
  ]);
  if (me !== run) return;
  if (mine) paintShell(location.hash.slice(1) || "home");
  const joinable = open.filter((l) => l.teams.length < l.max_teams && !l.teams.some((t) => t.user_id === user?.id)).slice(0, 5);
  const modes = `<div class="modes">${Object.entries(MODES).map(([k, v]) => `<section><h3>${v[0]}</h3><p class="dim">${v[1]}</p><a class="btn" href="#${k}">Start or join</a></section>`).join("")}</div>`;
  const strangers = next.mine ? "" : publicCard(next);
  const openTable = joinable.length ? `<section><h2>Open to join</h2>${table(["League", "Game", "Teams", ""], joinable.map((l) => [esc(l.name), rules(l)[0], `${l.teams.length}/${l.max_teams}`, `<a class="pill small" href="#league-${l.id}">View</a>`]))}</section>` : "", joins = strangers + openTable;
  if (!mine) {
    $("app").innerHTML = `<div class="front"><div><h1>Lock it in <em>or let it fly.</em></h1><p>Fantasy college basketball. Each of your starters gets <b>one score a week</b>. You decide which one.</p></div>
    <div><div id="try-one"></div><p class="front-foot">Free to play. Ready now? <a href="#start">Start playing</a></p></div></div>${modes}${joins}${SAFE_LINKS}`;
    tryOneOn();
    return;
  }
  if (!mine.teams.length) { $("app").innerHTML = alert + welcome(joins); return; }
  // Today's four boxes are about one league. Any others keep their scoreboards underneath.
  const now = mine.teams.some((c) => c.game) ? await dayView(mine, me) : null;
  if (me !== run) return;
  const rest = mine.teams.filter((c) => c !== now?.main);
  $("app").innerHTML = `${alert}<div id="week-spot">${weekHtml()}</div>${!now && mine.needs.length ? `<section class="needs"><h1 class="small">Needs you</h1>${mine.needs.map((x) => `<a href="#${x.href}">${leagueLogo(x.league)}<span><b>${x.text}</b><small>${esc(x.league.name)}</small></span><i class="btn">${x.button}</i></a>`).join("")}</section>` : ""}
  ${now ? now.html : ""}
  ${rest.length ? `<h2 class="part">${now ? "Your other leagues" : "Your leagues"}</h2><div class="league-cards${rest.length > 1 ? " many" : ""}">${rest.map(leagueCard).join("")}</div>` : ""}
  ${now ? "" : moreLeagues(next) + openTable}`;
  now?.wake();
  weekAsk(mine.teams, me).catch(() => {}); // it can wait for the next visit
}

async function teamView(id, me) {
  const t = await q(sb.from("teams").select("*").eq("id", id).single());
  if (me !== run) return;
  if (t.user_id !== user?.id) { location.hash = "home"; return; }
  const style = teamStyle(t);
  const pick = { color: style.bg, accent: style.edge, emblem: t.emblem || "" };
  const swatches = (key) => `<div class="swatches" role="group">${SWATCHES.map((c) => `<button type="button" data-${key}="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}<input type="color" data-custom="${key}" value="${pick[key]}" aria-label="Any color"></div>`;
  $("app").innerHTML = `<h1 class="small">Customize team</h1>
  <form id="edit"><div class="preview" id="preview"></div>
  <section><h2>Team name</h2><input name="name" value="${esc(t.name)}" minlength="2" maxlength="30" required></section>
  <section><h2>Main color</h2>${swatches("color")}<h2>Trim color</h2>${swatches("accent")}</section>
  <section><h2>Logo</h2><div class="swatches">${LOGOS.map((l) => `<button type="button" class="chip" data-logo="${l}">${l}</button>`).join("")}</div>
  <label class="drop">Or type up to 3 letters<input id="letters" maxlength="3" value="${LOGOS.includes(pick.emblem) ? "" : esc(pick.emblem)}" autocomplete="off"></label></section>
  <button>Save team</button> <a href="#squad/${t.league_id}">Cancel</a></form>`;
  const form = $("edit");
  const paint = () => {
    const name = form.elements.name.value;
    $("preview").innerHTML = `${teamLogo({ ...t, name, color: pick.color, accent: pick.accent, emblem: pick.emblem }, true)}<b>${esc(name)}</b>`;
    form.querySelectorAll("[data-color],[data-accent],[data-logo]").forEach((b) => {
      const [key, value] = Object.entries(b.dataset)[0];
      b.setAttribute("aria-pressed", String(pick[key === "logo" ? "emblem" : key] === value));
    });
  };
  form.onclick = (e) => {
    const d = e.target.dataset;
    if (d.color) pick.color = d.color;
    else if (d.accent) pick.accent = d.accent;
    else if (d.logo) { pick.emblem = d.logo; $("letters").value = ""; }
    else return;
    paint();
  };
  form.oninput = (e) => {
    if (e.target.dataset.custom) pick[e.target.dataset.custom] = e.target.value;
    if (e.target.id === "letters") pick.emblem = e.target.value.trim().toUpperCase();
    paint();
  };
  paint();
  onSubmit("edit", async (v) => {
    await q(sb.rpc("update_team", { p_team: id, p_name: v.name, p_color: pick.color, p_accent: pick.accent, p_emblem: pick.emblem || null }));
    forgetShell();
    location.hash = "squad/" + t.league_id;
  });
}
