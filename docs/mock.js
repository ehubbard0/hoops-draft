// Mock draft: the real draft room, against robots. It all happens in this browser, so it needs no account and nothing counts.
// Uses the helpers in app.js, draft.js, lineup.js, practice.js and shell.js.
const MOCK_ROUNDS = 11, MOCK_SIZES = [4, 6, 8, 10, 12];
const mock = { on: false, near: null, colors: new Map() };
const mockNames = [...TEAM_NAMES, "Splash Zone", "Box Out", "Alley Oops"];
const mockCard = () => `<section><h2>Mock draft</h2><p>Practice drafting against robots. It takes about five minutes and doesn't count.</p><a class="btn alt" href="#mock">Try a mock draft</a></section>`;

const saveMock = () => { const { on, teams, me, secs, picks, list } = mock; remember("mock", on ? JSON.stringify({ on, teams, me, secs, picks, list }) : ""); };
const mockTurn = () => mock.teams[slotFor(mock.picks.length, mock.teams.length)];
const mockDone = () => mock.picks.length >= mock.teams.length * MOCK_ROUNDS;
const byProj = (a, b) => b.proj - a.proj || a.id - b.id;

// The players anyone would draft: the best few hundred by each way the list can be sorted.
async function loadMock() {
  if (mock.near) return;
  const best = (key, n) => q(sb.from("draft_pool").select("*").order(key, { ascending: false }).order("id").limit(n));
  const rows = (await Promise.all([best("proj", 500), best("fp_avg", 200), best("ppg", 200)])).flat();
  mock.near = [...new Map(rows.map((p) => [Number(p.id), { ...p, id: Number(p.id), proj: Number(p.proj) }])).values()].sort(byProj);
  mock.near.forEach((p, i) => (p.rank = i + 1));
}
const mockLeft = () => { const gone = new Set(mock.picks.map((p) => p.player_id)); return mock.near.filter((p) => !gone.has(p.id)); };

function mockPick(p) {
  const { id, name, team, position, jersey, proj, rank } = p;
  mock.picks.push({ player_id: id, pick_number: mock.picks.length, team_id: mockTurn().id, players: { name, team, position, jersey, proj, rank } });
  mock.until = null; saveMock();
}
// Robots mostly take the best player left. Now and then they like someone a little further down, so every draft is different.
function robotPick() {
  const team = mockTurn(), have = mock.picks.filter((p) => p.team_id === team.id).map((p) => spotKind(p.players.position));
  const full = (k) => k && have.filter((x) => x === k).length >= 7;
  const options = mockLeft().filter((p) => !full(spotKind(p.position))).slice(0, 6);
  let luck = Math.random();
  mockPick(options.find((_, i) => (luck -= [0.5, 0.2, 0.13, 0.08, 0.05, 0.04][i]) < 0) || options[0]);
}

const MOCK_TIPS = [
  "The best players left are at the top. The big number is the fantasy points we expect in each game. Tap a name to see more.",
  "Between picks, tap a star to line up players you want. If your clock runs out, you get the first one left on your list.",
  "You start 3 guards, 3 forwards or centers, and 1 more of any position. Draft a mix so you can fill every spot.",
];

function mockDesk() {
  const mine = mock.teams[mock.me];
  return {
    mine,
    list: () => mock.list,
    // Answers from the players already here, or returns nothing when the database has to look deeper.
    pool(taken) {
      const all = mock.near.filter((p) => !taken.has(p.id) && (draft.pos === "all" || POSITIONS[draft.pos][1].includes(p.position)) && (!search || p.name.toLowerCase().includes(search.toLowerCase())));
      return all.length >= draft.limit ? all.sort((a, b) => b[draft.sort] - a[draft.sort] || a.id - b.id).slice(0, draft.limit) : null;
    },
    // Remembers the schools it has seen, because robots pick quickly.
    async colors(players) {
      const ask = players.filter((p) => !mock.colors.has(p.team));
      if (ask.length) { const found = await teamColors(ask); ask.forEach((p) => mock.colors.set(p.team, found.get(p.team))); }
      return mock.colors;
    },
    // The clock only runs on your own picks. Coming back after a break starts it over.
    seconds() {
      if (!mock.secs || mockTurn() !== mine) return null;
      if (!mock.until || mock.until < Date.now()) mock.until = Date.now() + mock.secs * 1000;
      return (mock.until - Date.now()) / 1000;
    },
    tip: (picked, myTurn) => (myTurn && MOCK_TIPS[picked] && !recall("expert") ? `<p class="tip first"><span>${MOCK_TIPS[picked]}</span></p>` : ""),
    async save(list) { mock.list = list; saveMock(); },
    async take(id) {
      if (mockDone() || mockTurn() !== mine) return;
      const left = mockLeft(), want = id ? [id] : mock.list;
      const chosen = want.map((x) => left.find((p) => p.id === x) || draft.info.get(x)).find((p) => p && !mock.picks.some((k) => k.player_id === Number(p.id))) || (id ? null : left[0]);
      if (!chosen) throw new Error("That player is already taken");
      mockPick({ ...chosen, id: Number(chosen.id), proj: Number(chosen.proj), rank: chosen.rank || mock.near.length + 1 });
      mock.list = mock.list.filter((x) => x !== Number(chosen.id)); saveMock();
    },
    skip() { while (!mockDone() && mockTurn() !== mine) robotPick(); render(); },
    next(myTurn) { if (!myTurn) timer = setTimeout(() => { robotPick(); render(); }, 900); },
  };
}

async function mockView(me) {
  if (!mock.on && !mock.looked) {
    mock.looked = true;
    try { const old = JSON.parse(recall("mock") || "null"); if (old?.on && old.picks.length) Object.assign(mock, old, old.picks.length < old.teams.length * MOCK_ROUNDS ? { on: false, waiting: old } : {}); } catch { /* start fresh */ }
  }
  if (!mock.on) { leaveDraft(); return mockSetup(me); }
  await loadMock();
  if (me !== run) return;
  if (mockDone()) { leaveDraft(); return mockRecap(me); }
  await draftRoom({ id: "mock", name: "Mock draft", mode: "season", lineup: true, lock_in: true, roster_size: MOCK_ROUNDS, pick_number: mock.picks.length }, mock.teams, mock.picks, me, mockDesk());
}

function mockSetup() {
  const left = mock.waiting, size = mock.teams?.length || 8;
  const pick = (name, label, options, on) => `<label>${label}<select name="${name}">${options.map(([v, text]) => `<option value="${v}"${String(v) === String(on) ? " selected" : ""}>${text}</option>`).join("")}</select></label>`;
  $("app").innerHTML = `<h1>Mock draft</h1><p class="dim">Practice drafting against robots with this season's real players. It doesn't count, and you don't need an account.</p>
  ${left ? `<section><h2>You have one going</h2><p>You've got ${left.teams.length} teams and ${count(left.picks.length, "pick")} made so far.</p><button type="button" class="cta wide-btn" id="resume">Keep drafting</button></section>` : ""}
  <section><h2>${left ? "Start a new one" : "Set it up"}</h2><form id="mock-new" class="stack">
    ${pick("size", "Teams", MOCK_SIZES.map((n) => [n, `${n} teams`]), size)}
    ${pick("spot", "Your spot in the order", [["any", "Surprise me"], ["first", "First"], ["middle", "Middle"], ["last", "Last"]], "any")}
    ${pick("secs", "Time for each of your picks", [["", "No clock"], [30, "30 seconds"], [60, "1 minute, like public leagues"], [90, "90 seconds"]], mock.secs ?? 60)}
    <button class="${left ? "plain" : "cta wide-btn"}">Start drafting</button></form></section>
  <section><h2>How it works</h2><p>You pick 11 players. Teams take turns, and the order reverses each round, so whoever picks last in one round picks first in the next.</p></section>`;
  if (left) $("resume").onclick = () => { Object.assign(mock, { on: true, waiting: null, until: null }); draft.league = ""; search = ""; render(); };
  onSubmit("mock-new", async (v) => {
    const n = Number(v.size), names = shuffle(mockNames), paint = shuffle(TRY_COLORS.filter((c) => c !== practice.color)), at = { first: 0, middle: Math.floor(n / 2), last: n - 1 }[v.spot] ?? Math.floor(Math.random() * n);
    Object.assign(mock, {
      on: true, waiting: null, me: at, secs: Number(v.secs) || 0, picks: [], list: [], until: null,
      teams: Array.from({ length: n }, (_, i) => i === at ? { id: "mock-me", name: "Your team", color: hex(recall("color")) || practice.color, accent: "#ffffff", emblem: "ME" }
        : { id: `mock-${i}`, name: names.pop(), color: paint[i % paint.length], accent: "#ffffff", emblem: "🤖", is_bot: true }),
    });
    draft.league = ""; search = ""; saveMock(); await render();
  });
}

// The best seven that fit the spots: 3 guards, 3 forwards or centers, and 1 more.
const mockFive = (picks) => [...picks].sort((a, b) => b.players.proj - a.players.proj).reduce((five, p) => (fitsSeven([...five, p].map((x) => x.players)) ? [...five, p] : five), []);

async function mockRecap(me) {
  const n = mock.teams.length, mine = mock.teams[mock.me], squad = (t) => mock.picks.filter((p) => p.team_id === t.id), roster = squad(mine);
  const ranks = mock.teams.map((t) => [t, mockFive(squad(t)).reduce((sum, p) => sum + p.players.proj, 0)]).sort((a, b) => b[1] - a[1]), place = ranks.findIndex(([t]) => t === mine) + 1;
  const colors = await mockDesk().colors(roster.map((p) => p.players));
  if (me !== run) return;
  const five = new Set(mockFive(roster)), wait = (p) => p.pick_number + 1 - p.players.rank;
  const steal = roster.reduce((a, b) => (wait(b) > wait(a) ? b : a)), reach = roster.reduce((a, b) => (wait(b) < wait(a) ? b : a));
  const kinds = roster.map((p) => spotKind(p.players.position)), any = kinds.filter((k) => !k).length, short = (k) => kinds.filter((x) => x === k).length + any < 3;
  const notes = [
    wait(steal) >= 3 && ["yes", `<b>Best value: ${esc(steal.players.name)}.</b> You got them at pick ${steal.pick_number + 1}, and we rank them ${nth(steal.players.rank)}.`],
    wait(reach) <= -10 && ["no", `<b>Could have waited: ${esc(reach.players.name)}.</b> You took them at pick ${reach.pick_number + 1}, and we rank them ${nth(reach.players.rank)}.`],
    short("G") && ["no", "<b>Not enough guards.</b> You need at least 3 to fill your starting spots."],
    short("B") && ["no", "<b>Not enough forwards and centers.</b> You need at least 3 to fill your starting spots."],
    !short("G") && !short("B") && ["yes", "<b>Good mix.</b> You can fill all seven starting spots."],
  ].filter(Boolean);
  const rows = (list) => `<ul class="mock-team">${list.map((p) => `<li>${badge(p.players, colors)}<span><b>${esc(p.players.name)}</b><small>${[p.players.team, spotName(p.players.position)].filter(Boolean).map(esc).join(" &middot; ")} &middot; Pick ${p.pick_number + 1}</small></span><strong>${p.players.proj.toFixed(1)}</strong></li>`).join("")}</ul>`;
  $("shout")?.remove();
  $("app").innerHTML = `<h1>Your team ranks <em>${nth(place)} of ${n}</em></h1><p class="dim">That's by projected points for each team's best seven.</p>
  <div class="ctas"><a class="cta" href="#${user ? "season" : "signup"}">Play for real</a><button type="button" class="plain" id="mock-again">Draft again</button></div>
  <section><h2>How you did</h2><ul class="why">${notes.map(([k, text]) => `<li class="${k}">${text}</li>`).join("")}</ul></section>
  <section><h2>Your team</h2><h3>Best seven</h3>${rows(roster.filter((p) => five.has(p)))}<h3>Bench</h3>${rows(roster.filter((p) => !five.has(p)))}</section>
  <section><h2>All the teams</h2><ol class="mock-ranks">${ranks.map(([t, total], i) => `<li${t === mine ? ' class="me"' : ""}><i>${i + 1}</i>${teamTag(t)}<b>${total.toFixed(1)}</b></li>`).join("")}</ol></section>`;
  $("mock-again").onclick = () => { mock.on = false; saveMock(); render(); };
}
