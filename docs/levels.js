// The five card levels, by a player's best game of the week, and how each one looks. Change the points here and in supabase/cards.sql.
const LEVELS = [["Holo", 60], ["Diamond", 55], ["Emerald", 50], ["Gold", 45], ["Silver", 40]];
const levelOf = (fp) => LEVELS.find(([, n]) => Number(fp) >= n)?.[0] || "";
const FOIL = {
  Silver: ["#8b93a1", "#f6f8fb", "#9aa3b2", "#ffffff", "#7d8594"],
  Gold: ["#a87413", "#ffe9a3", "#d79a1f", "#fff4c9", "#9a6508"],
  Emerald: ["#35b27c", "#b9ffd9", "#1fb573", "#e6fff2", "#08633c"],
  Diamond: ["#4fb4e8", "#e6faff", "#7fd6f7", "#ffffff", "#3b9bd6"],
  Holo: ["#ff7ac3", "#ffd36e", "#7dffb2", "#6ec8ff", "#b78bff", "#ff7ac3"],
};
const foil = (c, level, x0, y0, x1, y1) => { const g = c.createLinearGradient(x0, y0, x1, y1), s = FOIL[level]; s.forEach((k, i) => g.addColorStop(i / (s.length - 1), k)); return g; };
const BASE = { Silver: "#171b22", Gold: "#1c1402", Emerald: "#02200f", Diamond: "#04172b", Holo: "#150a2e" };

// Each level has its own background: brushed steel, a sunburst, an emerald cut stone, a round diamond, and a rainbow prism.
function levelRoom(c, level) {
  const { w, h } = CARD, cx = 540, cy = 330, base = BASE[level];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same every time
  const shape = (points, fill, stroke, wide) => { c.beginPath(); points.forEach((z, i) => (i ? c.lineTo(...z) : c.moveTo(...z))); c.closePath(); c.fillStyle = fill; c.fill(); if (stroke) { c.strokeStyle = stroke; c.lineWidth = wide; c.stroke(); } };
  const wash = (r0, r1, stops) => { const g = c.createRadialGradient(cx, cy, r0, cx, cy, r1); stops.forEach(([at, k]) => g.addColorStop(at, k)); c.fillStyle = g; c.fillRect(0, 0, w, h); };
  const spark = (x, y, r) => { c.fillStyle = "#ffffff"; c.beginPath(); c.moveTo(x, y - r); for (const [a, b] of [[r, 0], [0, r], [-r, 0], [0, -r]]) c.quadraticCurveTo(x, y, x + a, y + b); c.fill(); };
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  ({
    Silver() {
      const g = c.createLinearGradient(0, 0, w, 700); ["#59616e", "#dfe5ee", "#8f98a7", "#f7f9fc", "#6d7583", "#c9d0db", "#565e6b"].forEach((k, i) => g.addColorStop(i / 6, k)); c.fillStyle = g; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 420; i++) { c.fillStyle = rnd() > 0.5 ? "#ffffff22" : "#0000001c"; c.fillRect(rnd() * w - 200, rnd() * 720, 200 + rnd() * 500, 1.5 + rnd() * 2); }
      for (const m of [0, 1]) {
        c.save(); if (m) { c.translate(w, 0); c.scale(-1, 1); }
        for (let i = 0; i < 3; i++) { c.globalAlpha = 0.75 - i * 0.22; shape([[0, 130 + i * 150], [250 - i * 40, 330 + i * 110], [0, 215 + i * 150]], "#2b313c"); }
        c.restore();
      }
    },
    Gold() {
      const n = 32, at = (i) => [cx + Math.cos((i / n) * Math.PI * 2) * 1300, cy + Math.sin((i / n) * Math.PI * 2) * 1300];
      for (let i = 0; i < n; i++) shape([[cx, cy], at(i), at(i + 1)], i % 2 ? "#f6c02f" : "#b87a0a");
      wash(40, 680, [[0, "#fff6cfee"], [0.42, "#ffe58a55"], [1, "#5a350077"]]);
      for (let i = 0; i < 90; i++) { c.fillStyle = "#fffbe6"; c.globalAlpha = 0.35 + rnd() * 0.6; c.beginPath(); c.arc(rnd() * w, rnd() * 620, 1.5 + rnd() * 4.5, 0, 7); c.fill(); }
      c.globalAlpha = 1;
    },
    Emerald() { // a tall stone cut in steps, like looking down into it
      const step = (k) => { const a = 90 + k * 118, b = 120 + k * 128, r = 60 + k * 46; return [[cx - a + r, cy - b], [cx + a - r, cy - b], [cx + a, cy - b + r], [cx + a, cy + b - r], [cx + a - r, cy + b], [cx - a + r, cy + b], [cx - a, cy + b - r], [cx - a, cy - b + r]]; };
      const greens = ["#0a5c38", "#0f8a54", "#17b06c", "#3ed391", "#8cf2c1", "#0c7446", "#074a2c", "#26c17d"];
      for (let k = 8; k > 0; k--) { const out = step(k), inn = step(k - 1); for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; shape([out[i], out[j], inn[j], inn[i]], greens[(i * 3 + k * 5) % 8], "#d5ffe866", 3); } }
      shape(step(0), "#c9ffe2"); wash(120, 820, [[0, "#eafff440"], [0.45, "#02200f00"], [1, "#02200fb0"]]);
      c.save(); c.globalAlpha = 0.16; for (const x of [120, 700, 860]) shape([[x, -20], [x + 90, -20], [x - 260, 760], [x - 350, 760]], "#ffffff"); c.restore();
      for (const z of [[190, 420, 40], [880, 110, 54], [935, 400, 30], [330, 70, 26]]) spark(...z);
    },
    Diamond() { // one big diamond, seen from above
      const n = 16, ring = (r, o) => Array.from({ length: n }, (_, i) => { const a = ((i + o) / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
      const A = ring(190, 0), B = ring(330, 0.5), D = ring(540, 0), E = ring(1250, 0.5), ice = ["#0b4f86", "#1f7fc0", "#58b7e6", "#9adcf6", "#d8f5ff", "#2f94d2", "#0f659f", "#7accef"];
      const cut = (...z) => shape(z, ice[Math.floor(rnd() * ice.length)], "#ffffff99", 2.5);
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; cut(D[i], D[j], E[i]); cut(E[i], E[j], D[j]); cut(B[i], B[j], D[j]); cut(D[i], D[j], B[i]); cut(A[i], A[j], B[i]); cut(B[i], B[j], A[j]); }
      shape(A, "#e9fbff"); wash(150, 800, [[0, "#ffffff40"], [0.5, "#04172b00"], [1, "#04172baa"]]);
      for (const z of [[165, 300, 46], [900, 130, 60], [930, 430, 38], [300, 90, 30], [130, 470, 30], [760, 60, 26]]) spark(...z);
    },
    Holo() {
      const s = 135, color = ([x, y]) => `hsl(${((x + 60) * 0.32 + (y + 60) * 0.42 + rnd() * 46) % 360} 95% ${60 + rnd() * 18}%)`;
      const pt = Array.from({ length: 12 }, (_, r) => Array.from({ length: 10 }, (_, k) => [k * s - 60 + rnd() * 60, r * s - 60 + rnd() * 60]));
      for (let r = 0; r < 11; r++) for (let k = 0; k < 9; k++) for (const z of [[pt[r][k], pt[r][k + 1], pt[r + 1][k]], [pt[r][k + 1], pt[r + 1][k + 1], pt[r + 1][k]]]) shape(z, color(z[0]), "#ffffff55", 2);
      for (let i = 0; i < 46; i++) { c.globalAlpha = 0.55 + rnd() * 0.45; spark(rnd() * w, rnd() * 600, 6 + rnd() * 22); }
      c.globalAlpha = 1;
    },
  })[level]();
  // Dark below the player so the words are easy to read. A little of the holo still shows through.
  const solid = base + (level === "Holo" ? "d6" : "f2"), g = c.createLinearGradient(0, 430, 0, 570);
  g.addColorStop(0, base + "00"); g.addColorStop(1, solid); c.fillStyle = g; c.fillRect(0, 430, w, 140); c.fillStyle = solid; c.fillRect(0, 570, w, h);
}

// And its own frame, thicker and fancier the higher the level.
function levelFrame(c, level) {
  const { w, h } = CARD, t = { Silver: 20, Gold: 26, Emerald: 30, Diamond: 32, Holo: 34 }[level];
  const edge = (gap, round, wide, stroke) => { Object.assign(c, { lineWidth: wide, strokeStyle: stroke }); c.beginPath(); c.roundRect(gap, gap, w - 2 * gap, h - 2 * gap, round); c.stroke(); };
  edge(t / 2, 30, t, foil(c, level, 0, 0, w, h));
  edge(t + 8, 16, 3, level === "Silver" ? "#ffffffaa" : foil(c, level, w, 0, 0, h));
  const points = level === "Silver" ? [[0, 0], [74, 0], [0, 74]] : [[0, 0], [108, 0], [84, 30], [48, 48], [30, 84], [0, 108]];
  for (const [x, y, a, b] of [[0, 0, 0.62, 0.62], [w, 0, -0.62, 0.62], [0, h, 0.62, -0.62], [w, h, -0.62, -0.62]]) {
    c.save(); c.translate(x, y); c.scale(a, b); c.beginPath(); points.forEach((z, i) => (i ? c.lineTo(...z) : c.moveTo(...z))); c.closePath();
    Object.assign(c, { fillStyle: { Silver: "#eef2f8", Gold: "#ffe07a", Emerald: "#a5ffd0", Diamond: "#d9f6ff", Holo: "#ffffff" }[level], strokeStyle: BASE[level], lineWidth: 5 }); c.fill(); if (level !== "Silver") c.stroke();
    c.restore();
  }
}
