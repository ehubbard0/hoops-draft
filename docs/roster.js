// The list on the My team tab, shared by both games. Uses the helpers in app.js, shell.js and lineup.js.
const gameDay = (g) => `${new Date(day(g.game_date)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })} ${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Players picked out on another tab: who to drop, or who to trade away.
const carry = { drop: null, trade: null };

// One player's card, with buttons for what you can do with them.
function memberSheet(p, { colors, tiles = [], notes = "", games = [], buttons = "", look, still }) {
  const box = openSheet(p.name, `<div class="hero">${still ? badge(p, colors, true) : cardSpot({ ...p, form: look?.form }, colors)}<div><h2>${esc(p.name)}</h2><p class="dim">${[esc(p.team), esc(spotName(p.position)), look?.style].filter(Boolean).join(" &middot; ")}${formTag(look)}</p>${still ? "" : hurtLine(p.id)}</div></div>
  <div class="tiles">${tiles.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join("")}</div>${notes}
  ${games.length ? `<ul class="lines">${games.map((g) => `<li>${gameDay(g)}</li>`).join("")}</ul>` : ""}
  <div class="sheet-buttons">${buttons}</div>${still ? "" : `<p class="plain-links"><a href="#player-${Number(p.id)}">Full season and game log</a></p>`}`);
  if (!still) peekCard(box, p);
  box.addEventListener("click", (e) => {
    const go = e.target.closest("[data-carry]");
    if (go) carry[go.dataset.carry] = Number(p.id);
    if (e.target.closest("a,button")) box.close();
  });
  return box;
}
const rosterButtons = (id) => `<a class="btn alt" href="#trades/${id}" data-carry="trade">Trade</a><a class="btn alt" href="#players/${id}" data-carry="drop">Drop</a>`;

// Their position in a small box, then their school. Some players have no position listed.
const fromLine = (p, style) => `<small class="from">${spotName(p.position) ? `<em class="at">${esc(spotName(p.position))}</em>` : ""}<b>${esc(p.team)}</b>${style ? `<span>${style}</span>` : ""}</small>`;

// The six basic stats under each player. A game shows whole numbers, and a season shows averages.
const STAT_ROW = [["minutes", "mins", "Min", "minutes"], ["pts", "pts", "Pts", "points"], ["reb", "reb", "Reb", "rebounds"], ["ast", "ast", "Ast", "assists"], ["stl", "stl", "Stl", "steals"], ["blk", "blk", "Blk", "blocks"]];
const statHead = `<li class="stat-row stat-head" aria-hidden="true"><i></i>${STAT_ROW.map(([, , short]) => `<b>${short}</b>`).join("")}</li>`;
// `game` is a row from game_stats and `when` says which game it was. Without one, `avg` is their season from scouting.
function statRow({ game, when, live, avg }) {
  const list = STAT_ROW.map(([g, a, , word]) => [game ? game[g] : avg?.[a], word]).map(([n, word]) => [n === null || n === undefined ? "-" : game ? Number(n) : Number(n).toFixed(1), word]);
  if (!game && !avg?.games) return `<p class="stat-row none"><i>Avg</i><span>No games yet this season</span></p>`;
  return `<p class="stat-row${game ? " real" : ""}" role="img" aria-label="${game ? esc(when) : "Season average"}: ${list.map(([n, word]) => `${n} ${word}`).join(", ")}"><i${live ? ` class="hot"` : ""}>${game ? esc(when) : "Avg"}</i>${list.map(([n], i) => `<b data-stat="${STAT_ROW[i][2]}">${n}</b>`).join("")}</p>`;
}
const seasonStats = (ids) => (ids.length ? q(sb.from("scouting").select("id, missed, games, mins, pts, reb, ast, stl, blk").in("id", ids)) : []);

// How long the snap of a fresh lock lasts, in ms. The list redraws while it saves, so the snap picks up where it was.
const SNAP = 500;

// Draws the five spots and the bench into `box` and handles the taps: tap a player, then who they trade places with.
//   five()            the five players starting now
//   ok(list)          whether a set of starters is allowed
//   status(p)         the last small line, about their game
//   brief(p)          that line on a phone, where a row stays short until it is tapped
//   look(p)           their style and form
//   value(p)          the number on the right, as [number, label]
//   swap(comes, sits) put one player in, and take one out unless a spot was open
//   sit(p)            take one out and leave the spot open, if that's allowed
//   spots, labels     the starting spots, if they aren't the usual five
//   stats(p)          their row of stats. With it, each spot also gets a position button that lists who can play there
//   under(p)          an extra line below a player, like a button
//   details(p)        opens their card, if it isn't the usual one
//   sealed(p)         a locked-in score, so the row stands out. Returns how long ago it was locked in ms, or null if it isn't
//   quiet()           true once they know the page: on a phone the tip at the top goes away, and notes float above the bottom bar
//   finder            a link to free agents, for an open spot nobody can fill
//   still             true for practice players, who have no page to open
//   setCaptain(p), canCaptain(p), captain()   only in games with a captain
function rosterList(box, o) {
  let pick = null; // the player waiting for a partner
  const spots = o.spots || SPOTS, labels = o.labels || FIVE_LABELS;
  const locked = (p) => !!o.locked?.(p), on = (p) => o.five().includes(p);
  const allowed = (comes, sits) => !locked(comes) && !(sits && locked(sits)) && o.ok([...o.five().filter((p) => p !== sits), comes]);
  const pairs = (p) => pick && p !== pick && on(p) !== on(pick) && (on(p) ? allowed(pick, p) : allowed(p, pick));
  // The button on the left of a row: the spot, and a tap to see who else could be in it.
  const position = (p, spot, at) => (p && locked(p) ? `<span class="pos shut">${icon("lock")}${spot || "Bench"}</span>`
    : `<button type="button" class="pos" ${p ? `data-spot="${Number(p.id)}"` : `data-open="${at}"`} aria-label="${p ? `${esc(p.name)}, ${spot || "bench"}. ${on(p) ? "See who could start here" : "See who they could replace"}` : `Open spot, ${spot}. See who could start here`}">${icon("swap")}${spot || "Bench"}</button>`);
  const seats = () => seat(o.five(), spots), plays = (p, i) => !spots[i][1] || !spotKind(p.position) || spotKind(p.position) === spots[i][1];
  // Who could trade places: for a starter or an open spot, the bench players who fit it. For a bench player, the starters whose spot they fit.
  const choose = (p, at) => {
    const now = seats(), starts = !p || on(p), i = p ? now.indexOf(p) : at, spare = o.players().filter((x) => !on(x));
    const list = starts ? spare.filter((x) => plays(x, i) && allowed(x, p)) : now.filter((x, k) => x && plays(p, k) && allowed(p, x));
    const free = !starts && o.five().length < spots.length && allowed(p, null);
    const title = starts ? (spots[i][1] ? `Pick a ${spots[i][0].toLowerCase()}` : "Pick anyone") : `Start ${lastName(p.name)}`;
    const line = (x) => { const [n, label] = o.value(x); return `<li class="${o.idle?.(x) ? "idle" : ""}"><button type="button" class="spot-row" data-take="${Number(x.id)}">${badge(x, o.colors)}<span><b>${esc(x.name)}</b>${o.captain?.() === x ? ` <em class="cap">Captain</em>` : ""}${formTag(o.look?.(x))}${o.still ? "" : hurtTag(x.id)}${fromLine(x)}<small class="when">${o.status(x)}</small></span><strong>${n}<small>${label}</small></strong></button>${o.stats(x)}</li>`; };
    const box = openSheet(title, `<h2>${esc(title)}</h2><p>${starts ? (list.length ? `Who should ${p ? `start instead of <b>${esc(p.name)}</b>` : "start here"}?` : "Nobody on your bench can start here right now.") : list.length ? "Who should they replace?" : free ? "You have an open spot for them." : "Nobody can trade places with them right now."}</p>
      ${list.length ? `<ul class="spots choose">${statHead}${list.map(line).join("")}</ul>` : ""}<div class="sheet-buttons">${!p && !list.length && o.finder ? o.finder : ""}${free ? `<button type="button" data-into>Use the open spot</button>` : ""}${p && starts && o.sit ? `<button type="button" class="plain" data-out>Just bench ${esc(lastName(p.name))}</button>` : ""}</div>`);
    box.addEventListener("click", (e) => {
      if (e.target.closest("a")) return box.close();
      const b = e.target.closest("[data-take],[data-into],[data-out]"); if (!b) return;
      const x = o.players().find((y) => y.id === Number(b.dataset.take));
      box.close(); pick = null;
      if ("out" in b.dataset) return o.sit(p);
      if ("into" in b.dataset) return o.swap(p, null);
      return starts ? o.swap(x, p || null) : o.swap(p, x);
    });
  };
  const row = (p, spot) => {
    const [n, label] = o.value(p), picked = p === pick, ready = pairs(p), since = o.sealed?.(p) ?? null, snap = since !== null && since < SNAP;
    return `<li class="${o.stats ? "with-pos " : ""}${picked ? "picked" : ready ? "ready" : pick ? "off" : ""}${o.idle?.(p) ? " idle" : ""}${since !== null ? " sealed" : ""}${snap ? " snap" : ""}"${snap ? ` style="--since:-${Math.round(since)}ms"` : ""}>${o.stats ? position(p, spot) : ""}<button type="button" class="spot-row" data-p="${Number(p.id)}" aria-pressed="${picked}">
      ${o.stats ? "" : `<i class="spot">${spot}</i>`}${badge({ ...p, form: o.look?.(p)?.form }, o.colors)}<span><b>${esc(p.name)}</b>${o.captain?.() === p ? ` <em class="cap">Captain</em>` : ""}${formTag(o.look?.(p))}${o.still ? "" : hurtTag(p.id)}${fromLine(p, !o.stats && o.look?.(p)?.style)}<small class="when">${o.brief ? `<span class="wide">${o.status(p)}</span><span class="brief">${picked ? o.status(p) : o.brief(p)}</span>` : o.status(p)}</small></span>
      ${ready ? `<strong class="go">Swap</strong>` : `<strong>${n}<small>${locked(p) ? o.lockedLabel || "Locked" : label}</small></strong>`}</button>${o.stats?.(p) || ""}${o.under?.(p) || ""}${picked ? `<div class="row-buttons">
      ${!on(p) && o.five().length < spots.length && allowed(p, null) ? `<button type="button" data-do="start">Start</button>` : ""}${on(p) && o.sit ? `<button type="button" class="plain" data-do="sit">Bench</button>` : ""}
      ${o.canCaptain?.(p) ? `<button type="button" class="plain" data-do="captain">Make captain</button>` : ""}<button type="button" class="plain" data-do="more">Details</button>${o.still ? "" : `<button type="button" class="plain" data-do="card">Card</button>`}</div>` : ""}</li>`;
  };
  const paint = (note = "") => {
    const five = o.five(), bench = o.players().filter((p) => !five.includes(p));
    if (pick && !o.players().includes(pick)) pick = null;
    const some = pick && o.players().some(pairs);
    box.innerHTML = `<p class="tip${o.quiet?.() ? ` quiet${pick ? " asking" : note ? " note" : ""}` : ""}" id="saved" role="status">${pick ? (some ? `Tap who trades places with <b>${esc(lastName(pick.name))}</b>.` : `Nobody can trade places with <b>${esc(lastName(pick.name))}</b> right now.`) : note || o.tip()}</p>
    <ul class="spots">${o.stats ? statHead : ""}${seat(five, spots).map((p, i) => { const spot = o.anyone ? i + 1 : labels[i];
      return p ? row(p, spot) : o.stats ? `<li class="with-pos">${o.shut?.() ? `<span class="pos shut">${icon("lock")}${spot}</span>` : position(null, spot, i)}<span class="spot-row"><span class="dim">Open spot</span></span></li>` : `<li class="open-spot"><span class="spot-row"><i class="spot">${spot}</i><span class="dim">Open spot</span></span></li>`; }).join("")}</ul>
    <h2 class="part">Bench</h2><ul class="spots">${o.stats && bench.length ? statHead : ""}${bench.map((p) => row(p, "")).join("") || `<li class="dim">${o.empty || "Nobody on the bench."}</li>`}</ul>`;
  };
  const details = (p) => (o.details ? o.details(p) : memberSheet(p, { colors: o.colors, tiles: o.tiles(p), notes: `${o.notes?.(p) || ""}${locked(p) ? `<p class="dim">${o.lockedText || "Locked, because their game has started."}</p>` : ""}`, games: o.games(p), buttons: o.buttons || "", look: o.look?.(p), still: o.still }));
  box.onclick = (e) => {
    const what = e.target.closest("[data-do]")?.dataset.do, b = e.target.closest("[data-p]"), was = pick;
    if (what) {
      if (what === "more") return details(was);
      if (what === "card") { const me = run; return quickCard(was).then((card) => { if (me === run) cardSheet(card, me); }).catch((err) => say(err.message)); }
      pick = null;
      return what === "start" ? o.swap(was, null) : what === "sit" ? o.sit(was) : o.setCaptain(was);
    }
    const at = e.target.closest("[data-spot],[data-open]");
    if (at) { if (pick) { pick = null; paint(); } say(""); return choose(o.players().find((x) => x.id === Number(at.dataset.spot)), Number(at.dataset.open)); }
    const p = b && o.players().find((x) => x.id === Number(b.dataset.p));
    if (!p) return;
    say("");
    if (pairs(p)) { pick = null; return on(p) ? o.swap(was, p) : o.swap(p, was); }
    if (locked(p) && !o.canCaptain?.(p)) { pick = null; paint(); return details(p); }
    pick = p === was ? null : p; paint();
    box.querySelector(`[data-p="${p.id}"]`)?.focus({ preventScroll: true });
  };
  paint();
  return paint;
}
