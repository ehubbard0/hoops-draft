// Movement: a shot to take while Heave loads, and a matchup's opening. This file runs first, so it can't use the others.
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches; // people who turned animations off get none of it

const buzz = () => navigator.vibrate?.(30); // a light tap on phones that allow it. iPhones don't let websites do this

// While the first page loads, the ball slides along and a tap shoots it. It never holds the page back: the page replaces it.
function shootAround(box) {
  box.innerHTML = `<button type="button" class="shoot" aria-label="Shoot the ball"><svg viewBox="0 0 320 300" aria-hidden="true">
    <rect x="98" y="16" width="124" height="82" rx="8" fill="none" stroke="var(--edge)" stroke-width="4"/><rect x="137" y="48" width="46" height="34" rx="3" fill="none" stroke="var(--edge)" stroke-width="3"/>
    <path class="net" d="M134 98L144 134H176L186 98M147 98L154 134M160 98V134M173 98L166 134M138 112H182M141 124H179" fill="none" stroke="var(--dim)" stroke-width="2"/>
    <g class="ball"><circle r="21" fill="var(--go)"/><path d="M-21 0H21M0-21V21M-15-15Q-4 0-15 15M15-15Q4 0 15 15" fill="none" stroke="var(--on)" stroke-width="2"/></g>
    <path class="rim" d="M130 98H190" stroke="var(--go)" stroke-width="6" stroke-linecap="round"/></svg>
    <b role="status">Loading</b><small>Tap to shoot</small></button>`;
  const at = (s) => box.querySelector(s), ball = at(".ball"), net = at(".net"), rim = at(".rim"), words = at("small");
  let shot = null, x = 60, way = 1, last = performance.now(), made = 0;
  at("button").onclick = () => { if (!shot) shot = { from: performance.now(), x, good: Math.abs(x - 160) < 20 }; };
  const step = (now) => {
    if (!box.isConnected) return;
    const gap = Math.min(40, now - last); last = now;
    let y = 262, size = 1;
    if (shot) {
      // Up over the rim, then down through it, or off to the side.
      const t = (now - shot.from) / 620, up = Math.min(1, t / 0.6), down = Math.max(0, (t - 0.6) / 0.4);
      y = down ? 62 + down * down * 110 : 262 - 200 * (1 - (1 - up) ** 2); size = 1 - 0.32 * up;
      x = shot.x + (shot.good ? (160 - shot.x) * up : Math.sign(shot.x - 160) * down * 46);
      if (down && shot.good && !shot.in) { shot.in = true; made++; net.classList.remove("swish"); void net.getBoundingClientRect(); net.classList.add("swish"); words.textContent = made === 1 ? "Swish!" : `${made} made`; }
      if (down && !shot.good) words.textContent = "Off the mark. Shoot again";
      if (t >= 1) { shot = null; x = 60; way = 1; y = 262; size = 1; }
    } else {
      x += way * gap * 0.17; if (x > 262 || x < 58) { way = -way; x = Math.max(58, Math.min(262, x)); }
    }
    ball.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${size.toFixed(2)})`);
    const front = shot && now - shot.from > 372; // on the way down, the rim is in front of the ball
    if (front !== step.front) { step.front = front; (front ? rim : ball).parentNode.append(front ? rim : ball); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// Most loads are too quick to need it, so it waits a moment before showing up.
setTimeout(() => { const box = document.getElementById("loading"); if (box && !calm) shootAround(box); }, 450);

// Walking into the game: the lights come up, the teams come in from each side and the scores run up. Under a second, once a visit for each matchup.
function walkIn(key) {
  const name = `heave-seen-${key}`;
  try { if (calm || sessionStorage.getItem(name)) return; sessionStorage.setItem(name, 1); } catch { return; }
  const body = document.body.classList, from = performance.now();
  body.add("walk-in"); setTimeout(() => body.remove("walk-in"), 900);
  document.querySelectorAll(".face-top strong").forEach((el) => runUp(el, from));
}
// A score counting up from zero to where it is now.
function runUp(el, from = performance.now()) {
  const end = el.textContent, total = Number(end);
  let shown = end;
  const run = (now) => {
    if (!el.isConnected || el.textContent !== shown) return; // a new score arrived, so leave it alone
    const t = Math.min(1, Math.max(0, now - from) / 700);
    el.textContent = shown = t < 1 ? (total * (1 - (1 - t) ** 3)).toFixed(1) : end;
    if (t < 1) requestAnimationFrame(run);
  };
  if (total) requestAnimationFrame(run);
}
// Today's tiles come up one after another and the scores run up. Under a second, once a visit.
function tilesIn(board) {
  try { if (!board || calm || sessionStorage.getItem("heave-seen-tiles")) return; sessionStorage.setItem("heave-seen-tiles", 1); } catch { return; }
  board.classList.add("rise"); setTimeout(() => board.classList.remove("rise"), 1000);
  board.querySelectorAll(".t-score .sides strong,.t-duel strong").forEach((el) => runUp(el));
}
