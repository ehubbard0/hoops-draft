// Moving between pages: a short slide, and each page opens where you left it. Uses the helpers in app.js, shell.js, motion.js and swipe.js.
const nav = { n: 0, y: 0, spots: new Map(), tabs: new Map(), hash: location.hash, to: null, tap: null, waiting: null };
history.scrollRestoration = "manual"; // the page isn't drawn yet when the browser would try
nav.n = history.state?.n || 0;
history.replaceState({ ...history.state, n: nav.n }, "");
addEventListener("scroll", () => { if (!nav.to) nav.y = scrollY; }, { passive: true });

const leagueTab = (hash) => { const { league, tab } = place(hash.replace(/^#/, "")); return league && tab ? `${league}/${tab}` : ""; };
// Remember how the page was opened. A tap on the tab you're already on goes back to the top.
addEventListener("click", (e) => {
  const a = e.target.closest?.('a[href^="#"]');
  nav.tap = { at: Date.now(), bar: !!a?.closest("#menu") };
  if (a && a.closest(".bar-tabs") && a.getAttribute("href") === location.hash) scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
}, true);
let ownSlide = false; // the phone already slid the page itself
addEventListener("popstate", (e) => { ownSlide = !!e.hasUAVisualTransition; });

// Runs as soon as the address changes, before the new page is drawn.
function navStart() {
  const from = nav.hash, hash = location.hash, was = nav.n, seen = history.state?.n, tapped = Date.now() - (nav.tap?.at || 0) < 700, y = nav.y;
  if (!nav.to) nav.spots.set(was, y); // a page that never got drawn has no spot to keep
  if (!nav.to && leagueTab(from)) nav.tabs.set(leagueTab(from), [from, y]);
  const old = Number.isInteger(seen), back = old && seen < was;
  if (old) nav.n = seen;
  else { nav.n = was + 1; for (const k of nav.spots.keys()) if (k >= nav.n) nav.spots.delete(k); history.replaceState({ ...history.state, n: nav.n }, ""); }
  const bar = (tapped && nav.tap.bar) || swipe.busy, [left, kept] = nav.tabs.get(leagueTab(hash)) || [];
  const at = (h) => ["team", "matchup", "players", "table", "trades", "chat"].indexOf(place(h.replace(/^#/, "")).tab), a = at(from), b = at(hash);
  // Next door in the bar slides that way. Going back, or home, comes from the left. Everything else comes from the right.
  const way = bar && a >= 0 && b >= 0 ? Math.sign(b - a) : back || /^(#home)?$/.test(hash) ? -1 : 1;
  nav.to = { y: old ? nav.spots.get(nav.n) || 0 : bar && left === hash ? kept : 0, way, still: swipe.busy || ownSlide || (old && !tapped) };
  nav.hash = hash; nav.tap = null; ownSlide = false;
  clearTimeout(nav.waiting);
  nav.waiting = setTimeout(() => $("app").classList.add("waiting"), 120); // a page we don't have yet: show that the tap worked
}
// The new page is in place. This runs before the browser paints it.
function navShow() {
  const to = nav.to;
  if (!to) return;
  nav.to = null; clearTimeout(nav.waiting);
  const app = $("app");
  app.classList.remove("waiting");
  nav.y = to.y; scrollTo(0, to.y);
  if (to.y && scrollY < to.y - 2) growTo(to.y);
  if (to.still || calm || document.body.matches(".drafting") || (document.body.matches(".walk-in") && app.querySelector(".face-top")) || app.querySelector(".rise")) return;
  const x = matchMedia("(min-width:960px)").matches ? 0 : to.way * 36; // computers only fade
  app.animate([{ opacity: 0.15, transform: x ? `translateX(${x}px)` : "none" }, { opacity: 1, transform: "none" }], { duration: 170, easing: "cubic-bezier(.2,.8,.3,1)" });
}
// Some pages fill in below after they're drawn, so keep trying for a moment to get back to the same spot.
function growTo(y) {
  const stop = () => { size.disconnect(); clearTimeout(late); for (const x of ["touchstart", "wheel", "keydown"]) removeEventListener(x, stop); };
  const size = new ResizeObserver(() => { if (nav.to) return stop(); scrollTo(0, y); if (scrollY >= y - 2) stop(); }), late = setTimeout(stop, 1500);
  for (const x of ["touchstart", "wheel", "keydown"]) addEventListener(x, stop, { passive: true });
  size.observe($("app"));
}
new MutationObserver(navShow).observe(document.getElementById("app"), { childList: true });
