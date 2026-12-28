// The half court on the My team tab, shared by both games. Uses the helpers in app.js, shell.js and lineup.js.
// Where each of the five spots sits, in percent, in the same order as SPOTS.
const COURT = [[27, 73], [73, 73], [16, 34], [84, 34], [50, 27]];
const COURT_ART = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M35 0V40H65V0M40 40a10 9 0 0 0 20 0M6 0V22Q12 74 50 75T94 22V0M44 5H56"/></svg><i class="hoop"></i>`;

const gameDay = (g) => `${new Date(day(g.game_date)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })} ${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Players picked out on another tab: who to drop, or who to trade away.
const carry = { drop: null, trade: null };

// One player's card, with buttons for what you can do with them.
function memberSheet(p, { colors, tiles = [], notes = "", games = [], buttons = "" }) {
  const box = openSheet(p.name, `<div class="hero">${badge(p, colors, true)}<div><h2>${esc(p.name)}</h2><p class="dim">${[esc(p.team), esc(spotName(p.position))].filter(Boolean).join(" &middot; ")}</p></div></div>
  <div class="tiles">${tiles.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join("")}</div>${notes}
  ${games.length ? `<ul class="lines">${games.map((g) => `<li>${gameDay(g)}</li>`).join("")}</ul>` : ""}
  <div class="sheet-buttons">${buttons}</div><p class="plain-links"><a href="#player-${Number(p.id)}">Full profile</a></p>`);
  box.addEventListener("click", (e) => {
    const go = e.target.closest("[data-carry]");
    if (go) carry[go.dataset.carry] = Number(p.id);
    if (e.target.closest("a,button")) box.close();
  });
  return box;
}
const rosterButtons = (id) => `<a class="btn alt" href="#trades/${id}" data-carry="trade">Trade</a><a class="btn alt" href="#players/${id}" data-carry="drop">Drop</a>`;

const benchCard = (p, colors, value, small, extra = "") => `<button type="button" class="sub-card${extra}" data-p="${Number(p.id)}">${badge(p, colors)}<b>${esc(lastName(p.name))}</b><strong>${value}</strong><small>${small}</small></button>`;

// Draws the court and bench into `box` and handles the taps. The caller keeps the five and saves changes.
//   five()            the five players starting now
//   ok(list)          whether a set of starters is allowed
//   idle(p)           whether to warn that a player has no games
//   swap(comes, sits) put one player in, and take one out unless a spot was open
function courtBoard(box, o) {
  let pick = null; // half of a swap: { comes } waits for who sits, { sits } waits for who comes in
  const find = (x) => o.players.find((p) => p.id === Number(x));
  const locked = (p) => !!o.locked?.(p);
  const allowed = (comes, sits) => !locked(comes) && !(sits && locked(sits)) && o.ok([...o.five().filter((p) => p !== sits), comes]);
  const state = (p, on) => {
    if (!pick) return "";
    if (p === pick.comes || p === pick.sits) return " picked";
    return (pick.comes ? on && allowed(pick.comes, p) : !on && allowed(p, pick.sits)) ? " ready" : " off";
  };
  const paint = (note = "") => {
    const five = o.five(), bench = o.players.filter((p) => !five.includes(p));
    const tip = pick ? `${pick.comes ? `Tap who sits for <b>${esc(pick.comes.name)}</b>.` : pick.sits ? `Tap who comes in for <b>${esc(pick.sits.name)}</b>.` : "Tap who to start."} <button type="button" class="link" data-cancel>Cancel</button>` : note || o.tip();
    box.innerHTML = `<p class="tip" id="saved" role="status">${tip}</p>
    <div class="court">${COURT_ART}${seat(five).map((p, i) => {
      const at = `style="left:${COURT[i][0]}%;top:${COURT[i][1]}%"`;
      if (!p) return i < 5 && bench.length ? `<button type="button" class="on-court empty" ${at} data-empty><span class="badge">+</span><span class="plate">${o.anyone ? "Open spot" : SPOTS[i][0]}</span></button>` : "";
      return `<button type="button" class="on-court${state(p, true)}" ${at} data-p="${p.id}">${badge(p, o.colors)}${p === o.captain?.() ? `<i class="x15" title="Captain">1.5&times;</i>` : locked(p) ? `<i class="x15 lock">Locked</i>` : ""}<span class="plate"><b>${esc(lastName(p.name))}</b><strong>${o.value(p)}</strong>${o.idle?.(p) ? "<small>No games</small>" : ""}</span></button>`;
    }).join("")}</div>
    <div class="bench-side"><h2 class="bench-title">Bench</h2><div class="bench-grid">${bench.map((p) => benchCard(p, o.colors, o.value(p), locked(p) ? "Locked" : o.small(p), state(p, false))).join("") || `<p class="dim">${o.empty || "Nobody on the bench."}</p>`}</div></div>`;
  };
  const toCourt = () => box.scrollIntoView({ block: "start", behavior: "smooth" });
  const start = (p) => {
    if (o.five().length < 5 && allowed(p, null)) return o.swap(p, null);
    if (!o.five().some((out) => allowed(p, out))) return say(`${p.name} doesn't fit your five right now.`);
    pick = { comes: p }; paint(); toCourt();
  };
  const sit = (p) => {
    if (!o.players.some((x) => !o.five().includes(x) && allowed(x, p))) return say(`Nobody on your bench can take ${p.name}'s spot.`);
    pick = { sits: p }; paint();
    box.querySelector(".bench-title").scrollIntoView({ block: "center", behavior: "smooth" });
  };
  box.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    say("");
    if ("cancel" in b.dataset) { pick = null; return paint(); }
    if ("empty" in b.dataset) { pick = { sits: null }; paint(); return box.querySelector(".bench-title").scrollIntoView({ block: "center", behavior: "smooth" }); }
    const p = find(b.dataset.p); if (!p) return;
    const on = o.five().includes(p);
    if (pick) {
      if (b.classList.contains("ready")) {
        const [comes, sits] = pick.comes ? [pick.comes, p] : [p, pick.sits];
        pick = null;
        return o.swap(comes, sits);
      }
      if (b.classList.contains("picked")) { pick = null; paint(); }
      return;
    }
    const cap = on && o.captain && p !== o.captain();
    const sheet = memberSheet(p, {
      colors: o.colors, tiles: o.tiles(p), notes: o.notes?.(p) || "", games: o.games(p),
      buttons: `${locked(p) ? `<p class="dim">Locked for this weekend.</p>` : `<button type="button" data-do="${on ? "sit" : "start"}">${on ? "Swap out" : "Start"}</button>`}${cap ? `<button type="button" class="plain" data-do="captain">Make captain</button>` : ""}${o.buttons || ""}`,
    });
    sheet.addEventListener("click", (ev) => {
      const what = ev.target.closest("[data-do]")?.dataset.do;
      if (what) ({ sit, start, captain: o.setCaptain })[what](p);
    });
  };
  paint();
  return paint;
}
