// On phones, swipe sideways to move between a league's pages, in the order of the bottom bar. Uses the helpers in app.js and shell.js.
const swipe = { from: null, on: false, busy: false };
const EDGE = 26; // the phone's own swipe to go back starts at the edge, so leave that alone

// The pages next to this one: [the one on the left, the one on the right]. Null away from a league's pages.
function besides() {
  const tabs = [...document.querySelectorAll("#menu .bar-tabs a")].filter((a) => a.offsetParent), at = tabs.findIndex((a) => a.matches(".on,.under"));
  return at < 0 ? null : [tabs[at - 1], tabs[at + 1]];
}
// Lists that already move sideways, and anything being typed in or dragged, keep their own swipes.
function ownSwipe(el) {
  for (; el && el.id !== "app" && el !== document.body; el = el.parentElement) {
    if (el.matches("input,select,textarea,canvas,.daybars")) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}
const shift = (x, ms = 0) => { const s = $("app").style; s.transition = ms ? `transform ${ms}ms ease-out` : "none"; s.transform = x ? `translateX(${x}px)` : ""; };

// Slide this page out, then slide the next one in as soon as it's drawn.
function swipeTo(link, way) {
  const app = $("app"), href = link.getAttribute("href");
  if (calm) { location.hash = href; return; }
  swipe.busy = true;
  shift(-way * innerWidth, 150);
  setTimeout(() => {
    let done = false;
    const show = () => {
      if (done) return;
      done = true; look.disconnect(); clearTimeout(late);
      shift(way * innerWidth * 0.4); void app.offsetWidth; shift(0, 180);
      swipe.busy = false;
    };
    const look = new MutationObserver(show), late = setTimeout(show, 3000); // if it never comes, bring the old page back
    look.observe(app, { childList: true });
    location.hash = href;
  }, 150);
}

// Swipe a player left to right to lock in their score. It starts anywhere on their row, and once the track is full, a sheet asks if they're sure.
const slide = { on: null };
const slideBy = (s, x) => { s.bar.style.setProperty("--at", Math.max(0, Math.min(1, x / s.need))); return x >= s.need; };
function slideEnd(done) {
  const s = slide.on; slide.on = null;
  if (!s) return;
  s.bar.classList.remove("sliding");
  s.bar.style.removeProperty("--at");
  if (!done || !s.bar.isConnected) return;
  buzz();
  s.bar.dispatchEvent(new Event("slid", { bubbles: true }));
}
addEventListener("touchstart", (e) => {
  slideEnd(false);
  const t = e.touches[0], bar = e.target.closest?.(".spots li,.gp-step,.next-step,.try-one")?.querySelector(".slide");
  if (!bar || e.touches.length > 1 || t.clientX < EDGE || !bar.querySelector(".by-touch").offsetParent) return;
  slide.on = { bar, x: t.clientX, y: t.clientY, need: Math.min(bar.offsetWidth - 52, innerWidth * 0.55), going: false };
}, { passive: true });
addEventListener("touchmove", (e) => {
  const s = slide.on;
  if (!s) return;
  const x = e.touches[0].clientX - s.x, y = e.touches[0].clientY - s.y;
  if (!s.going) {
    if (Math.hypot(x, y) < 10) return;
    if (x < 1.5 * Math.abs(y)) { slide.on = null; return; } // scrolling, or a swipe to the next page
    s.going = true; s.bar.classList.add("sliding");
  }
  slideBy(s, x);
}, { passive: true });
addEventListener("touchend", (e) => { const s = slide.on; if (s) slideEnd(s.going && slideBy(s, e.changedTouches[0].clientX - s.x)); }, { passive: true });
addEventListener("touchcancel", () => slideEnd(false), { passive: true });

// The whole screen listens, so a swipe below a short page counts too.
addEventListener("touchstart", (e) => {
  const t = e.touches[0];
  if (swipe.on) shift(0, 150);
  swipe.on = false; swipe.from = null;
  if (e.touches.length > 1 || swipe.busy || wide.matches || t.clientX < EDGE || t.clientX > innerWidth - EDGE || e.target.closest("#menu,#top,#sheet") || ownSwipe(e.target)) return;
  const next = besides();
  if (next) swipe.from = { x: t.clientX, y: t.clientY, at: Date.now(), next };
}, { passive: true });
addEventListener("touchmove", (e) => {
  const f = swipe.from;
  if (!f || slide.on?.going) return;
  const x = e.touches[0].clientX - f.x, y = e.touches[0].clientY - f.y;
  if (!swipe.on) {
    if (Math.hypot(x, y) < 10) return;
    if (Math.abs(x) < 1.5 * Math.abs(y)) { swipe.from = null; return; } // scrolling up or down
    swipe.on = true;
  }
  if (!calm) shift(f.next[x < 0 ? 1 : 0] ? x : x * 0.2); // it barely gives at either end
}, { passive: true });
addEventListener("touchend", (e) => {
  const f = swipe.from;
  if (!f || !swipe.on) { swipe.from = null; return; }
  const x = e.changedTouches[0].clientX - f.x, next = f.next[x < 0 ? 1 : 0], quick = Date.now() - f.at < 250;
  swipe.from = null; swipe.on = false;
  if (next && Math.abs(x) > (quick ? 40 : innerWidth * 0.25)) swipeTo(next, x < 0 ? 1 : -1);
  else shift(0, 150);
}, { passive: true });
addEventListener("touchcancel", () => { if (swipe.on) shift(0, 150); swipe.from = null; swipe.on = false; }, { passive: true });
