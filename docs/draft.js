// The draft room. Uses the helpers in app.js.
const POSITIONS = { all: ["All"], g: ["Guards", ["G", "PG", "SG"]], f: ["Forwards", ["F", "SF", "PF"]], c: ["Centers", ["C"]] };
const SORTS = { proj: "Projected", fp_avg: "Fantasy avg", ppg: "Points per game" };
const PACES = [["", "No clock"], [30, "30 seconds"], [60, "1 minute"], [90, "90 seconds"], [120, "2 minutes"], [300, "5 minutes"], [3600, "1 hour"], [28800, "8 hours"]];
const paceSelect = (value) => `<select name="pace" aria-label="Time per pick">${PACES.map(([v, l]) => `<option value="${v}"${String(v) === String(value ?? "") ? " selected" : ""}>${v ? l + " per pick" : l}</option>`).join("")}</select>`;
const clockText = (s) => {
  const t = Math.ceil(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const setPace = (id, v) => q(sb.rpc("set_pace", { p_league: id, p_seconds: v ? Number(v) : null }));

const draft = { tab: "players", pos: "all", sort: "proj", key: "", pool: [] };

const slotFor = (pick, n) => (Math.floor(pick / n) % 2 ? n - 1 - (pick % n) : pick % n);

async function draftRoom(league, teams, picks, me) {
  const n = teams.length, total = n * league.roster_size, now = league.pick_number;
  const onClock = teams[slotFor(now, n)];
  const myTeam = teams.find((t) => t.user_id === user?.id), boss = user?.id === league.owner;
  const myTurn = myTeam && onClock === myTeam;

  // Only reload the player list when a pick is made or a filter changes.
  const key = [league.id, now, draft.pos, draft.sort, search].join("|");
  if (key !== draft.key) {
    let query = sb.from("draft_pool").select("*").order(draft.sort, { ascending: false }).order("id").limit(40);
    if (league.mode === "madness") query = query.eq("in_tournament", true);
    if (picks.length) query = query.not("id", "in", `(${picks.map((p) => p.player_id).join(",")})`);
    if (draft.pos !== "all") query = query.in("position", POSITIONS[draft.pos][1]);
    if (search) query = query.ilike("name", `%${search}%`);
    draft.pool = await q(query);
    draft.key = key;
  }
  const colors = await teamColors([...draft.pool, ...picks.map((p) => p.players)]);
  const left = league.pick_deadline ? Number(await q(sb.rpc("draft_clock", { p_league: league.id }))) : null;
  if (me !== run) return;

  let wait = 0;
  while (myTeam && now + wait < total && teams[slotFor(now + wait, n)] !== myTeam) wait++;
  const turnText = myTurn ? "You're on the clock" : `${esc(onClock.name)} is picking`;
  const subText = !myTeam || myTurn ? "" : now + wait >= total ? "Your team is complete" : `You're up in ${wait} pick${wait === 1 ? "" : "s"}`;
  const upNext = Array.from({ length: Math.min(6, total - now) }, (_, i) => {
    const t = teams[slotFor(now + i, n)];
    return `<li class="${i ? "" : "now"}${t === myTeam ? " me" : ""}"><small>Pick ${now + i + 1}</small>${esc(t.name)}</li>`;
  }).join("");

  const mine = picks.filter((p) => p.team_id === myTeam?.id);
  const lastMine = mine.length ? mine[mine.length - 1].pick_number : -1;
  const recent = picks.filter((p) => p.pick_number > lastMine).slice(-8).reverse();
  const teamName = (id) => esc(teams.find((t) => t.id === id)?.name);
  const rows = draft.pool.map((p) => `<li>${playerLink(p, p.id, colors, false)}
    <span class="meta">${esc(p.team)}${p.position && p.position !== "NA" ? " &middot; " + esc(p.position) : ""}</span>
    <span class="num"><b>${Number(p.proj).toFixed(1)}</b>Proj</span><span class="num"><b>${Number(p.fp_avg).toFixed(1)}</b>Avg</span><span class="num"><b>${Number(p.ppg).toFixed(1)}</b>PPG</span>
    ${myTurn ? `<button name="player" value="${Number(p.id)}">Draft</button>` : ""}</li>`).join("");

  const players = `<form id="find"><input name="s" placeholder="Search players" aria-label="Search players" value="${esc(search)}"><button class="plain">Search</button></form>
    <div class="chips">${Object.entries(POSITIONS).map(([k, v]) => `<button class="chip${draft.pos === k ? " on" : ""}" data-pos="${k}">${v[0]}</button>`).join("")}
    <select id="sort" aria-label="Sort players">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${draft.sort === k ? " selected" : ""}>Sort: ${v}</option>`).join("")}</select></div>
    <form id="pick"><ul class="pool">${rows || `<li class="dim">No players match.</li>`}</ul></form>`;
  const roster = `<h2>My team <span class="dim">${mine.length}/${league.roster_size}</span></h2><ol class="slots">${Array.from({ length: league.roster_size }, (_, i) =>
    mine[i] ? `<li>${playerLink(mine[i].players, mine[i].player_id, colors, true)}</li>` : `<li class="empty">Open spot</li>`).join("")}</ol>`;
  const board = `<div class="scroll"><table class="board"><tr><th>Rd</th>${teams.map((t) => `<th>${esc(t.name)}</th>`).join("")}</tr>${Array.from({ length: league.roster_size }, (_, r) =>
    `<tr><th>${r + 1}</th>${teams.map((t) => {
      const p = picks.find((x) => Math.floor(x.pick_number / n) === r && x.team_id === t.id);
      const next = !p && Math.floor(now / n) === r && t === onClock;
      return `<td class="${next ? "now" : ""}">${p ? `<a href="#player-${Number(p.player_id)}">${esc(p.players.name)}</a><small>${esc(p.players.team)}</small>` : next ? "Picking" : ""}</td>`;
    }).join("")}</tr>`).join("")}</table></div>`;

  document.body.classList.add("drafting");
  $("app").innerHTML = `<h1 class="small">${esc(league.name)}</h1>
  <div class="status${myTurn ? " mine" : ""}"><div><b>${turnText}</b><span>Round ${Math.floor(now / n) + 1} of ${league.roster_size} &middot; Pick ${now + 1} of ${total}${subText ? " &middot; " + subText : ""}</span></div>
    ${left === null ? "" : `<time id="clock" role="timer">${clockText(left)}</time>`}
    ${myTurn || boss ? `<form id="auto"><button class="plain">${myTurn ? "Autopick for me" : "Autopick for them"}</button></form>` : ""}</div>
  ${boss ? `<form id="pace">${paceSelect(league.pick_seconds)}<button class="plain">Set pace</button></form>` : ""}
  <ol class="order">${upNext}</ol>
  ${recent.length ? `<p class="ticker">${recent.map((p) => `<span><b>${teamName(p.team_id)}</b> took ${esc(p.players.name)}</span>`).join("")}</p>` : ""}
  <div class="tabs">${[["players", "Players"], ["team", "My team"], ["board", "Draft board"]].map(([k, v]) => `<button data-tab="${k}" class="${draft.tab === k ? "on" : ""}">${v}</button>`).join("")}</div>
  <div class="room" data-tab="${draft.tab}"><section class="p-players">${players}</section><section class="p-team">${roster}</section><section class="p-board">${board}</section></div>`;

  const redraw = () => render();
  $("app").querySelectorAll("[data-pos]").forEach((b) => (b.onclick = () => { draft.pos = b.dataset.pos; redraw(); }));
  $("app").querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { draft.tab = b.dataset.tab; redraw(); }));
  $("sort").onchange = (e) => { draft.sort = e.target.value; redraw(); };
  const pick = async (p_player) => {
    await q(sb.rpc("make_pick", { p_league: league.id, ...(p_player ? { p_player } : {}) }));
    search = ""; render();
  };
  onSubmit("pace", async (v) => { await setPace(league.id, v.pace); render(); });
  if (left !== null) {
    const end = Date.now() + left * 1000, member = myTeam || boss;
    draft.tick = setInterval(() => {
      const s = Math.max(0, (end - Date.now()) / 1000), el = $("clock");
      if (el) { el.textContent = clockText(s); el.classList.toggle("low", s <= 10); }
      if (s > 0 || !member) return;
      clearInterval(draft.tick);
      q(sb.rpc("expire_pick", { p_league: league.id })).then(render, (err) => say(err.message));
    }, 500);
  }
  onSubmit("auto", () => pick());
  onSubmit("pick", (v) => pick(Number(v.player)));
  onSubmit("find", async (v) => { search = v.s.trim(); render(); });
  if (!myTurn) timer = setTimeout(() => (["INPUT", "SELECT"].includes(document.activeElement?.tagName) ? render.later() : render()), 8000);
}
