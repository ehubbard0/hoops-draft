// The list on the My team tab, shared by both games. Uses the helpers in app.js, shell.js and lineup.js.
const gameDay = (g) => `${new Date(day(g.game_date)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })} ${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Players picked out on another tab: who to drop, or who to trade away.
const carry = { drop: null, trade: null };

// One player's card, with buttons for what you can do with them.
function memberSheet(p, { colors, tiles = [], notes = "", games = [], buttons = "", look, still }) {
  const box = openSheet(p.name, `<div class="hero">${badge(p, colors, true)}<div><h2>${esc(p.name)}</h2><p class="dim">${[esc(p.team), esc(spotName(p.position)), look?.style].filter(Boolean).join(" &middot; ")}${formTag(look)}</p></div></div>
  <div class="tiles">${tiles.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join("")}</div>${notes}
  ${games.length ? `<ul class="lines">${games.map((g) => `<li>${gameDay(g)}</li>`).join("")}</ul>` : ""}
  <div class="sheet-buttons">${buttons}</div>${still ? "" : `<p class="plain-links"><a href="#player-${Number(p.id)}">Trading card and game log</a></p>`}`);
  box.addEventListener("click", (e) => {
    const go = e.target.closest("[data-carry]");
    if (go) carry[go.dataset.carry] = Number(p.id);
    if (e.target.closest("a,button")) box.close();
  });
  return box;
}
const rosterButtons = (id) => `<a class="btn alt" href="#trades/${id}" data-carry="trade">Trade</a><a class="btn alt" href="#players/${id}" data-carry="drop">Drop</a>`;

// Draws the five spots and the bench into `box` and handles the taps: tap a player, then who they trade places with.
//   five()            the five players starting now
//   ok(list)          whether a set of starters is allowed
//   status(p)         the last small line, about their game
//   look(p)           their style and form
//   value(p)          the number on the right, as [number, label]
//   swap(comes, sits) put one player in, and take one out unless a spot was open
//   sit(p)            take one out and leave the spot open, if that's allowed
//   spots, labels     the starting spots, if they aren't the usual five
//   under(p)          an extra line below a player, like a button
//   details(p)        opens their card, if it isn't the usual one
//   still             true for practice players, who have no page to open
//   setCaptain(p), canCaptain(p), captain()   only in games with a captain
function rosterList(box, o) {
  let pick = null; // the player waiting for a partner
  const spots = o.spots || SPOTS, labels = o.labels || ["G", "G", "F/C", "F/C", "Any"];
  const locked = (p) => !!o.locked?.(p), on = (p) => o.five().includes(p);
  const allowed = (comes, sits) => !locked(comes) && !(sits && locked(sits)) && o.ok([...o.five().filter((p) => p !== sits), comes]);
  const pairs = (p) => pick && p !== pick && on(p) !== on(pick) && (on(p) ? allowed(pick, p) : allowed(p, pick));
  const row = (p, spot) => {
    const [n, label] = o.value(p), picked = p === pick, ready = pairs(p);
    return `<li class="${picked ? "picked" : ready ? "ready" : pick ? "off" : ""}${o.idle?.(p) ? " idle" : ""}"><button type="button" class="spot-row" data-p="${Number(p.id)}" aria-pressed="${picked}">
      <i class="spot">${spot}</i>${badge(p, o.colors)}<span><b>${esc(p.name)}</b>${o.captain?.() === p ? ` <em class="cap">Captain</em>` : ""}${formTag(o.look?.(p))}<small>${[esc(p.team), esc(spotName(p.position)), o.look?.(p)?.style].filter(Boolean).join(" &middot; ")}</small><small class="when">${o.status(p)}</small></span>
      ${ready ? `<strong class="go">Swap</strong>` : `<strong>${n}<small>${locked(p) ? o.lockedLabel || "Locked" : label}</small></strong>`}</button>${o.under?.(p) || ""}${picked ? `<div class="row-buttons">
      ${!on(p) && o.five().length < spots.length && allowed(p, null) ? `<button type="button" data-do="start">Start</button>` : ""}${on(p) && o.sit ? `<button type="button" class="plain" data-do="sit">Bench</button>` : ""}
      ${o.canCaptain?.(p) ? `<button type="button" class="plain" data-do="captain">Make captain</button>` : ""}<button type="button" class="plain" data-do="more">Details</button></div>` : ""}</li>`;
  };
  const paint = (note = "") => {
    const five = o.five(), bench = o.players().filter((p) => !five.includes(p));
    if (pick && !o.players().includes(pick)) pick = null;
    const some = pick && o.players().some(pairs);
    box.innerHTML = `<p class="tip" id="saved" role="status">${pick ? (some ? `Tap who trades places with <b>${esc(lastName(pick.name))}</b>.` : `Nobody can trade places with <b>${esc(lastName(pick.name))}</b> right now.`) : note || o.tip()}</p>
    <ul class="spots">${seat(five, spots).map((p, i) => { const spot = o.anyone ? i + 1 : labels[i];
      return p ? row(p, spot) : `<li class="open-spot"><span class="spot-row"><i class="spot">${spot}</i><span class="dim">Open spot</span></span></li>`; }).join("")}</ul>
    <h2 class="part">Bench</h2><ul class="spots">${bench.map((p) => row(p, "")).join("") || `<li class="dim">${o.empty || "Nobody on the bench."}</li>`}</ul>`;
  };
  const details = (p) => (o.details ? o.details(p) : memberSheet(p, { colors: o.colors, tiles: o.tiles(p), notes: `${o.notes?.(p) || ""}${locked(p) ? `<p class="dim">${o.lockedText || "Locked, because their game has started."}</p>` : ""}`, games: o.games(p), buttons: o.buttons || "", look: o.look?.(p), still: o.still }));
  box.onclick = (e) => {
    const what = e.target.closest("[data-do]")?.dataset.do, b = e.target.closest("[data-p]"), was = pick;
    if (what) {
      if (what === "more") return details(was);
      pick = null;
      return what === "start" ? o.swap(was, null) : what === "sit" ? o.sit(was) : o.setCaptain(was);
    }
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
