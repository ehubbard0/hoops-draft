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

const draft = { league: "", tab: "players", pos: "all", sort: "proj", limit: 50, pool: [], list: [], info: new Map(), seen: null, sure: 0, seeds: new Map() };

const slotFor = (pick, n) => (Math.floor(pick / n) % 2 ? n - 1 - (pick % n) : pick % n);
const spotName = (p) => (p && p !== "NA" ? p : "");
const lastName = (name) => { const w = String(name || "").split(" "); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : name; };

// A mock draft hands in `desk`, which answers from this browser instead of the database.
async function draftRoom(league, teams, picks, me, desk = null) {
  const n = teams.length, total = n * league.roster_size, now = league.pick_number;
  const onClock = teams[slotFor(now, n)], round = Math.floor(now / n) + 1;
  const myTeam = desk ? desk.mine : teams.find((t) => t.user_id === user?.id), boss = !desk && user?.id === league.owner;
  const myTurn = !!myTeam && onClock === myTeam;
  if (draft.league !== league.id) Object.assign(draft, { league: league.id, tab: "players", pos: "all", limit: 50, list: [], seen: null });
  const taken = new Map(picks.map((p) => [Number(p.player_id), p]));

  const findPool = () => {
    const near = desk?.pool(taken); if (near) return near;
    let query = sb.from("draft_pool").select("*").order(draft.sort, { ascending: false }).order("id").limit(draft.limit);
    if (league.mode === "takeover") query = query.eq("in_tournament", true);
    if (picks.length) query = query.not("id", "in", `(${[...taken.keys()].join(",")})`);
    if (draft.pos !== "all") query = query.in("position", POSITIONS[draft.pos][1]);
    if (search) query = query.ilike("name", `%${search}%`);
    return q(query);
  };
  const [pool, saved, seconds] = await Promise.all([
    findPool(),
    desk ? { players: desk.list() } : myTeam ? q(sb.from("draft_queues").select("players").eq("team_id", myTeam.id).maybeSingle()) : null,
    desk ? desk.seconds() : league.pick_deadline ? q(sb.rpc("draft_clock", { p_league: league.id })) : null,
  ]);
  if (league.mode === "takeover" && !draft.seeds.size) draft.seeds = new Map((await q(sb.from("tourney_teams").select("team, seed"))).map((t) => [t.team, t.seed]));
  const end = seconds === null ? null : Date.now() + Number(seconds) * 1000;
  draft.pool = pool;
  if (!draft.saving) draft.list = (saved?.players || []).map(Number);
  draft.list = draft.list.filter((id) => !taken.has(id));
  const remember = (rows) => rows.forEach((p) => draft.info.set(Number(p.id), p));
  remember(pool);
  const missing = draft.list.filter((id) => !draft.info.has(id));
  if (missing.length) remember(await q(sb.from("draft_pool").select("*").in("id", missing)));
  await loadSigns([...pool.map((p) => p.id), ...draft.list]);
  let colors = await (desk?.colors || teamColors)([...pool, ...draft.list.map((id) => draft.info.get(id)).filter(Boolean), ...picks.map((p) => p.players)]);
  if (me !== run) return;

  // Missed a pick in a public league? Coming back to the room takes over again.
  const cover = !!myTeam?.auto;
  if (cover && draft.back !== league.id) { draft.back = league.id; q(sb.rpc("im_back", { p_league: league.id })).then(render, () => {}); }
  let wait = 0;
  while (myTeam && now + wait < total && teams[slotFor(now + wait, n)] !== myTeam) wait++;
  const subText = !myTeam ? "You're watching" : myTurn ? "Pick a player below" : now + wait >= total ? "Your team is full" : wait === 1 ? "You're next" : `You're up in ${wait} picks`;
  const mine = picks.filter((p) => p.team_id === myTeam?.id);
  const teamName = (id) => teams.find((t) => t.id === id)?.name;

  // Three picks back, the one happening now, and what's coming.
  const strip = Array.from({ length: Math.min(total, now + 2 * n) - Math.max(0, now - 3) }, (_, i) => {
    const k = Math.max(0, now - 3) + i, t = teams[slotFor(k, n)], p = picks.find((x) => x.pick_number === k);
    return `<li class="${k === now ? "now" : k < now ? "past" : ""}${t === myTeam ? " me" : ""}"><small>${k === now ? "Now" : `Pick ${k + 1}`}</small>${teamTag(t)}${p ? `<small>${esc(lastName(p.players.name))}</small>` : ""}</li>`;
  }).join("");

  const star = (id) => {
    const on = draft.list.includes(id);
    return `<button type="button" class="star" data-star="${id}" aria-pressed="${on}" aria-label="${on ? "Remove from" : "Add to"} my list">${on ? "&#9733;" : "&#9734;"}</button>`;
  };
  const draftButton = (id) => (myTurn ? `<button type="button" class="take" data-take="${id}">${draft.sure === id ? "Sure?" : "Draft"}</button>` : "");
  const who = (p, id, small, sig) => `<button type="button" class="who-btn" data-info="${id}">${badge(p, colors)}<span><b>${esc(p.name)}</b>${hurtTag(id)}<small>${small}</small>${sig ? signLine(id) : ""}</span></button>`;
  const where = (p) => [esc(p.team), draft.seeds.get(p.team) && league.mode === "takeover" ? `${Number(draft.seeds.get(p.team))} seed` : "", esc(spotName(p.position))].filter(Boolean).join(" &middot; ");
  const poolRows = () => draft.pool.map((p) => {
    const id = Number(p.id);
    return `<li>${who(p, id, where(p), true)}${Object.keys(SORTS).map((k) => `<span${k === draft.sort ? ' class="big"' : ""}>${Number(p[k]).toFixed(1)}</span>`).join("")}${myTeam ? star(id) : ""}${draftButton(id)}</li>`;
  }).join("") || `<li class="none">No players match.</li>`;
  const listRows = () => draft.list.map((id, i) => {
    const p = draft.info.get(id);
    return p ? `<li><i>${i + 1}</i>${who(p, id, `${where(p)} &middot; ${Number(p.proj).toFixed(1)}`)}<span class="move"><button type="button" data-up="${id}" aria-label="Move ${esc(p.name)} up"${i ? "" : " disabled"}>&uarr;</button><button type="button" data-star="${id}" aria-label="Remove ${esc(p.name)}">&times;</button></span>${draftButton(id)}</li>` : "";
  }).join("");
  const listHtml = () => `<h2>My list <small>${draft.list.length}</small></h2>${draft.list.length ? `<ol class="mylist">${listRows()}</ol><p class="dim">If your clock runs out, you get the first player left on this list.</p>`
    : `<p class="dim">Tap a star to line up players you want. If your clock runs out, you get the first one left.</p>`}`;

  const count = (k) => mine.filter((p) => POSITIONS[k][1].includes(p.players.position)).length;
  const teamHtml = `<h2>My team <small>${mine.length}/${league.roster_size}</small></h2><p class="dim">Guards ${count("g")}, forwards ${count("f")}, centers ${count("c")}.${league.lock_in ? " You start 3 guards, 3 forwards or centers, and 1 of any position." : league.lineup ? " Each day you start 2 guards, 2 forwards or centers, and 1 of any position." : " Each weekend you start 5, at any position."}</p>
    <ol class="squad">${Array.from({ length: league.roster_size }, (_, i) => (mine[i] ? `<li>${who(mine[i].players, Number(mine[i].player_id), where(mine[i].players))}</li>` : `<li class="open"><span>${i + 1}</span>Open spot</li>`)).join("")}</ol>`;

  const board = `<div class="scroll"><table class="wall"><tr><th>Rd</th>${teams.map((t) => `<th class="${t === myTeam ? "me" : ""}">${teamTag(t)}</th>`).join("")}</tr>${Array.from({ length: league.roster_size }, (_, r) =>
    `<tr><th>${r + 1} ${r % 2 ? "&larr;" : "&rarr;"}</th>${teams.map((t) => {
      const p = picks.find((x) => Math.floor(x.pick_number / n) === r && x.team_id === t.id);
      const live = !p && r === round - 1 && t === onClock;
      return p ? `<td><button type="button" class="slip" data-info="${Number(p.player_id)}" style="border-color:${hex(colors.get(p.players.team)?.color) || "#b9bcc0"}"><b>${esc(lastName(p.players.name))}</b><small>${where(p.players)}</small></button></td>` : `<td class="${live ? "live" : ""}">${live ? "Picking" : ""}</td>`;
    }).join("")}</tr>`).join("")}</table></div>`;

  const tabs = [["players", "Players"], ...(myTeam ? [["list", "My list"], ["team", "My team"]] : []), ["board", "Board"]];
  if (!tabs.some(([k]) => k === draft.tab)) draft.tab = "players";

  // Keep the reader's place when a new pick redraws the room.
  const typing = document.activeElement?.id === "search" ? $("search").selectionStart : null, place = scrollY;
  document.body.classList.add("drafting");
  $("app").innerHTML = `<div class="dr${myTurn ? " mine" : ""}" id="dr" data-tab="${draft.tab}">
  <div class="dr-top"><a class="leave" href="#home" aria-label="Leave the draft room">&larr;</a>
    <div class="dr-now"><small><span class="wide">${esc(league.name)} &middot; </span>Round ${round} of ${league.roster_size}, pick ${(now % n) + 1}</small><h1>${myTurn ? "Your pick" : `${esc(onClock.name)} <i>is picking</i>`}</h1><span>${subText}</span></div>
    ${end === null ? "" : `<time id="clock" role="timer">${clockText((end - Date.now()) / 1000)}</time>`}</div>
  <ol class="strip" id="strip">${strip}</ol>
  ${desk ? desk.tip(mine.length, myTurn) : myTurn ? firstTip("draft", `The best players left are at the top. Tap a name to see more about them, or ${matchMedia("(max-width:719px)").matches ? "open My list and let Autopick choose" : "let Autopick choose for you"}.`) : ""}
  ${cover ? `<p class="tip first"><span>You missed two picks, so Heave is picking for you.</span><button type="button" id="back-in">I'm here</button></p>` : ""}
  <div class="dr-tools"><div class="dr-tabs">${tabs.map(([k, v]) => `<button type="button" data-tab="${k}" class="${draft.tab === k ? "on" : ""}">${v}${k === "list" ? ` <small>${draft.list.length}</small>` : k === "team" ? ` <small>${mine.length}/${league.roster_size}</small>` : ""}</button>`).join("")}</div>
    ${myTurn || boss ? `<button type="button" class="plain" id="auto">${myTurn ? "Autopick for me" : "Autopick for them"}</button>` : ""}
    ${desk && !myTurn ? `<button type="button" class="plain" id="skip">Skip to my pick</button>` : ""}
    ${boss ? `<form id="pace">${paceSelect(league.pick_seconds)}<button class="plain">Set clock</button></form>` : ""}</div>
  <div class="dr-body"><section class="p-players"><div class="finder"><input id="search" type="search" placeholder="Search players" aria-label="Search players" value="${esc(search)}" autocomplete="off">
      <div class="chips">${Object.entries(POSITIONS).map(([k, v]) => `<button type="button" class="chip${draft.pos === k ? " on" : ""}" data-pos="${k}">${v[0]}</button>`).join("")}</div></div>
      <div class="cols${myTurn ? " turn" : ""}"><div class="heads"><span>Best available</span>${Object.entries(SORTS).map(([k, v]) => `<button type="button" data-sort="${k}" aria-pressed="${draft.sort === k}" title="Sort by ${v.toLowerCase()}">${{ proj: "Proj", fp_avg: "Avg", ppg: "PPG" }[k]}</button>`).join("")}</div>
      <ul id="pool">${poolRows()}</ul></div><button type="button" class="plain" id="more"${pool.length < draft.limit ? " hidden" : ""}>Show more</button></section>
    ${myTeam ? `<aside><section class="p-list" id="list">${listHtml()}</section><section class="p-team">${teamHtml}</section></aside>` : ""}
    <section class="p-board">${board}</section></div></div>`;
  scrollTo(0, place);
  const nowChip = document.querySelector("#strip .now");
  $("strip").scrollLeft = nowChip ? nowChip.offsetLeft - $("strip").offsetLeft - 90 : 0;
  if (typing !== null) { $("search").focus(); $("search").setSelectionRange(typing, typing); }

  // Tell people what just happened.
  if (draft.seen !== null && now > draft.seen) {
    const news = picks.filter((p) => p.pick_number >= draft.seen);
    const last = news[news.length - 1];
    if (last) shout(news.length > 1 ? `${news.length} picks made. ${teamName(last.team_id)} took ${last.players.name}.` : `${last.team_id === myTeam?.id ? "You" : teamName(last.team_id)} took ${last.players.name}.`);
    if (myTurn) navigator.vibrate?.(200);
  }
  draft.seen = now;
  document.title = myTurn ? "Your pick! Heave" : "Draft room, Heave";

  const repaint = () => {
    $("pool").innerHTML = poolRows();
    if (!myTeam) return;
    $("list").innerHTML = listHtml();
    document.querySelector('[data-tab="list"] small').textContent = draft.list.length;
  };
  const saveList = async (list) => {
    draft.list = list; draft.saving = (draft.saving || 0) + 1; repaint();
    try { await (desk ? desk.save(list) : q(sb.rpc("set_queue", { p_league: league.id, p_players: list }))); } catch (err) { shout(err.message); } finally { draft.saving--; }
  };
  const reload = async () => {
    const rows = await findPool();
    if (me !== run) return;
    draft.pool = rows; remember(rows);
    await loadSigns(rows.map((p) => p.id));
    colors = new Map([...colors, ...(await teamColors(rows))]);
    if (me !== run) return;
    $("pool").innerHTML = poolRows();
    $("more").hidden = rows.length < draft.limit;
  };
  const take = async (id) => {
    draft.sure = 0;
    $("dr").classList.add("busy");
    try { await (desk ? desk.take(id) : q(sb.rpc("make_pick", { p_league: league.id, ...(id ? { p_player: id } : {}) }))); search = ""; if (id) buzz(); } catch (err) { shout(err.message); }
    $("sheet")?.close();
    render();
  };
  const toggle = (id) => saveList(draft.list.includes(id) ? draft.list.filter((x) => x !== id) : [...draft.list, id]);
  const fail = (err) => shout(err.message);

  $("dr").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.tab) {
      draft.tab = d.tab; $("dr").dataset.tab = d.tab;
      document.querySelectorAll(".dr-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    } else if (d.pos) {
      draft.pos = d.pos; draft.limit = 50;
      document.querySelectorAll("[data-pos]").forEach((x) => x.classList.toggle("on", x === b));
      reload().catch(fail);
    } else if (d.sort) {
      draft.sort = d.sort;
      document.querySelectorAll("[data-sort]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      reload().catch(fail);
    } else if (d.star) toggle(Number(d.star));
    else if (d.up) {
      const list = draft.list.slice(), i = list.indexOf(Number(d.up));
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      saveList(list);
    } else if (d.take) {
      // The first tap asks, the second one drafts.
      const id = Number(d.take);
      if (draft.sure === id) return take(id);
      draft.sure = id; repaint();
      clearTimeout(draft.calm);
      draft.calm = setTimeout(() => { draft.sure = 0; if (me === run) repaint(); }, 4000);
    } else if (d.info) playerSheet(Number(d.info), { myTeam, myTurn, taken: taken.get(Number(d.info)), teamName, toggle, take, colors }).catch(fail);
    else if (b.id === "back-in") q(sb.rpc("im_back", { p_league: league.id })).then(render, fail);
    else if (b.id === "skip") desk.skip();
    else if (b.id === "more") { draft.limit += 50; reload().catch(fail); }
    else if (b.id === "auto") {
      if (b.dataset.sure) return take();
      const label = b.textContent;
      b.dataset.sure = 1; b.textContent = "Sure?";
      setTimeout(() => { delete b.dataset.sure; b.textContent = label; }, 4000);
    }
  };
  $("search").oninput = (e) => {
    search = e.target.value.trim(); draft.limit = 50;
    clearTimeout(draft.typing);
    draft.typing = setTimeout(() => { if (me === run) reload().catch(fail); }, 250);
  };
  onSubmit("pace", async (v) => { await setPace(league.id, v.pace); render(); });

  if (end !== null) {
    draft.tick = setInterval(() => {
      const s = Math.max(0, (end - Date.now()) / 1000), el = $("clock");
      if (el) { el.textContent = clockText(s); el.classList.toggle("low", s <= 10); }
      if (s > 0 || !(myTeam || boss)) return;
      clearInterval(draft.tick);
      (desk ? desk.take() : q(sb.rpc("expire_pick", { p_league: league.id }))).then(render, fail);
    }, 250);
  }
  if (desk) return desk.next(myTurn);
  // Check for new picks, and only redraw when something changed.
  const watch = () => { timer = setTimeout(async () => {
    try {
      const l = await q(sb.from("leagues").select("pick_number, status, pick_seconds").eq("id", league.id).single());
      if (me !== run) return;
      if (l.pick_number !== now || l.status !== league.status || l.pick_seconds !== league.pick_seconds) return render();
    } catch { /* offline for a moment; try again */ }
    if (me === run) watch();
  }, 3000); };
  watch();
}

function leaveDraft() {
  if (!document.body.classList.contains("drafting")) return;
  document.body.classList.remove("drafting");
  document.title = "Heave: college hoops fantasy";
  $("sheet")?.close();
}

function shout(text) {
  $("shout")?.remove();
  const el = document.createElement("p");
  el.id = "shout"; el.setAttribute("role", "status"); el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 4500);
}

// A player's numbers, without leaving the draft.
async function playerSheet(id, { myTeam, myTurn, taken, teamName, toggle, take, colors }) {
  const [p, games] = await Promise.all([
    q(sb.from("draft_pool").select("*").eq("id", id).single()),
    q(sb.from("game_stats").select("game_date, opponent, site, fp, pts, reb, ast").eq("player_id", id).order("game_date", { ascending: false })),
    loadSigns([id]),
  ]);
  const avg = (rows, key) => (rows.length ? (rows.reduce((n, g) => n + Number(g[key]), 0) / rows.length).toFixed(1) : "-");
  const tile = (label, value) => `<div><b>${value}</b>${label}</div>`;
  const box = openSheet(p.name, `<div class="hero">${cardSpot(p, colors.has(p.team) ? colors : await teamColors([p]))}<div><h2>${esc(p.name)}</h2><p class="dim">${[esc(p.team), esc(spotName(p.position))].filter(Boolean).join(" &middot; ")}</p>${hurtLine(id)}</div></div>${signBig(id, p.team)}
  <div class="tiles">${tile("Projected", Number(p.proj).toFixed(1))}${tile("Last 5", avg(games.slice(0, 5), "fp"))}${tile("Fantasy avg", avg(games, "fp"))}${tile("Games", games.length)}${tile("Points", avg(games, "pts"))}${tile("Rebounds", avg(games, "reb"))}${tile("Assists", avg(games, "ast"))}</div>
  ${games.length ? table(["Last games", "Fantasy", "Pts", "Reb", "Ast"], games.slice(0, 5).map((g) => [`${shortDate(day(g.game_date))}${g.opponent ? ` ${g.site === "away" ? "@" : "vs"} ${esc(g.opponent)}` : ""}`, `<b>${Number(g.fp).toFixed(1)}</b>`, g.pts, g.reb, g.ast])) : `<p class="dim">No games recorded yet.</p>`}
  <p class="actions">${taken ? `Drafted by <b>${esc(teamName(taken.team_id))}</b>, pick ${taken.pick_number + 1}` : `${myTurn ? `<button type="button" id="sheet-take">Draft ${esc(lastName(p.name))}</button>` : ""}${myTeam ? `<button type="button" class="plain" id="sheet-star">${draft.list.includes(id) ? "Remove from my list" : "Add to my list"}</button>` : ""}`}</p>`);
  peekCard(box, p);
  if ($("sheet-take")) $("sheet-take").onclick = (e) => { e.currentTarget.disabled = true; take(id); };
  if ($("sheet-star")) $("sheet-star").onclick = () => { toggle(id); box.close(); };
}
