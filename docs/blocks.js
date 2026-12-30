// The block characters on trading cards. Anyone without a look, or hidden in the faces table, gets a plain gray one. Uses kit() in app.js and lights.js.
const SKINS = ["#f1ccb1", "#e7b596", "#d9a077", "#c98f68", "#b07650", "#94603f", "#7a4a30", "#5f3a28"];
const HAIRS = { black: "#1d1817", dark: "#2f221b", brown: "#4a3321", light: "#73502f", sandy: "#a37a49", blond: "#cfa765", red: "#9a4d2a", gray: "#7d7f85" };
const EYES = { dark: "#23170f", brown: "#4b3120", blue: "#5b86a6", green: "#5f7f5c" };
// The top three rows of the face are ten squares wide: H hair, S skin. `top` is how high the hair stands, and `sides` how far out and how far down it goes.
const CUTS = {
  bald: { rows: ["SSSSSSSSSS", "SSSSSSSSSS", "SSSSSSSSSS"], top: [], sides: [0, 0] },
  buzz: { rows: ["HHHHHHHHHH", "HSSSSSSSSH", "SSSSSSSSSS"], top: [0.5, 0.7, 0.8, 0.7, 0.5], sides: [0, 3] },
  waves: { rows: ["HHHHHHHHHH", "HSSSSSSSSH", "HSSSSSSSSH"], top: [1.2, 1.6, 1.8, 1.6, 1.2], sides: [0, 4] },
  fade: { rows: ["HHHHHHHHHH", "HSSSSSSSSH", "SSSSSSSSSS"], top: [2.6, 3.4, 4.2, 3.6, 3], sides: [1, 3] },
  curls: { rows: ["HHHHHHHHHH", "HSSHSSHSSH", "SSSSSSSSSS"], top: [2.8, 3.2, 3.8, 3.4, 2.8], sides: [2, 4] },
  afro: { rows: ["HHHHHHHHHH", "HHHSHHHSHH", "HHSSSHSSSH"], top: [4, 4.6, 5, 4.6, 4], sides: [3, 8] },
  twists: { rows: ["HHHHHHHHHH", "HHHHSSHHHH", "HSHSSSSHSH"], top: [1.6, 2, 2.2, 2, 1.6], sides: [1, 6] },
  locs: { rows: ["HHHHHHHHHH", "HHSHHHHSHH", "HHSSHHSSHH"], top: [2, 2.4, 2.8, 2.4, 2], sides: [2, 9] },
  braids: { rows: ["HHHSHHSHHH", "HSSSSSSSSH", "HSSSSSSSSH"], top: [0.8, 1.1, 1.2, 1.1, 0.8], sides: [0, 6] },
  crew: { rows: ["HHHHHHHHHH", "HSSSSSSSSH", "SSSSSSSSSS"], top: [1.3, 1.6, 1.9, 1.9, 1.5], sides: [0, 3] },
  short: { rows: ["HHHHHHHHHH", "HSSHHSHHHH", "SSSSSSSSSS"], top: [1.4, 2, 2.6, 3, 2], sides: [0, 3] },
  fringe: { rows: ["HHHHHHHHHH", "HHHHHHHHHH", "HSHHSHHSHH"], top: [1.4, 1.9, 2.2, 2, 1.5], sides: [0.6, 4] },
  swoop: { rows: ["HHHHHHHHHH", "HHHSSSSSHH", "HSSSSSSSSH"], top: [2.2, 3, 3.8, 4.2, 3.4], sides: [0.6, 4] },
  wavy: { rows: ["HHHHHHHHHH", "HHSHHSSHHH", "HSSSSSSSSH"], top: [3, 3.6, 4.2, 3.8, 3], sides: [2, 5] },
  long: { rows: ["HHHHHHHHHH", "HHHSSSSHHH", "HHSSSSSSHH"], top: [2, 2.6, 3, 2.6, 2], sides: [1.6, 10] },
  bun: { rows: ["HHHHHHHHHH", "HSSSSSSSSH", "HSSSSSSSSH"], top: [0.8, 1, 3.4, 1, 0.8], sides: [0, 4] },
};
// The four rows from the nose down: F beard, f light stubble. Smiles go on top.
const BEARDS = {
  none: ["SSSSDDSSSS", "SSSSSSSSSS", "SSSSSSSSSS", "SSSSSSSSSS"],
  stubble: ["SSSSDDSSSS", "SSSffffSSS", "SSSSSSSSSS", "SSSSffSSSS"],
  mustache: ["SSSSDDSSSS", "SSSFFFFSSS", "SSSSSSSSSS", "SSSSSSSSSS"],
  goatee: ["SSSSDDSSSS", "SSffffffSS", "SSSSSSSSSS", "SSSFFFFSSS"],
  short: ["SSSSDDSSSS", "fSffffffSf", "ffSSSSSSff", "ffffffffff"],
  full: ["FSSSDDSSSF", "FFSFFFFSFF", "FFFSSSSFFF", "FFFFFFFFFF"],
};

// An away jersey is the school's color. A home one is white with the school's color on it.
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, r) => r - p); return (x + 0.05) / (y + 0.05); };
function strip(team, colors, home) {
  const k = kit(team, colors), second = hex(colors.get(team)?.secondary);
  if (!home) return { ...k, side: k.edge };
  const main = contrast(k.bg, "#ffffff") > 2.6 ? k.bg : second && contrast(second, "#ffffff") > 2.6 ? second : "#0b0d10";
  return { bg: "#f7f8fa", edge: main, ink: main, side: second && contrast(second, "#ffffff") > 1.4 && farApart(second, main) ? second : main };
}

// Each arm's angle, and where the ball goes, for what the player does best.
const HIGH = ["Shot blocker", "Rebounder", "Scorer"];
const ARMS = { "Shot blocker": [0.8, Math.PI + 0.1], Rebounder: [Math.PI + 0.12, Math.PI - 0.12], Scorer: [Math.PI + 0.12, Math.PI + 0.16], Playmaker: [0.35, -1.45], "Ball hawk": [1.2, -1.15], "All-around": [0.3, -0.35] };

// Draws on the top 760 of a 1080 wide card.
function drawBlock(c, { p, colors, style, home, hot, look }) {
  const s = strip(p.team, colors, home), layer = document.createElement("canvas"), g = layer.getContext("2d");
  Object.assign(layer, { width: 1080, height: 760 }); g.lineJoin = "round";
  const body = look ? SKINS[look.skin] || SKINS[4] : "#8d95a3", line = "#0b0c0f";
  // One block, with a lighter top and a darker side.
  const box = (x, y, w, h, color, { a = 0, px = 0, py = 0, front, lw = 5, tint = 0.3, D = 34 } = {}) => {
    g.save(); g.translate(px, py); g.rotate(a); g.translate(-px, -py);
    const side = (points, fill) => { g.beginPath(); points.forEach(([m, n], i) => (i ? g.lineTo(m, n) : g.moveTo(m, n))); g.closePath(); Object.assign(g, { fillStyle: fill, strokeStyle: line, lineWidth: lw }); g.fill(); g.stroke(); };
    const up = D * 0.6;
    side([[x, y], [x + D, y - up], [x + w + D, y - up], [x + w, y]], blend(color, "#ffffff", tint));
    side([[x + w, y], [x + w + D, y - up], [x + w + D, y + h - up], [x + w, y + h]], blend(color, "#000000", 0.38));
    side([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color);
    front?.(); g.restore();
  };
  const fill = (color, x, y, w, h) => { g.fillStyle = color; g.fillRect(x, y, w, h); };
  const angles = ARMS[style] || ARMS["All-around"], high = HIGH.includes(style), X = 430, Y = style === "Rebounder" ? 390 : high ? 368 : 318, long = high ? 236 : 190;
  const arm = (right) => {
    const x = right ? X + 220 : X - 78;
    box(x, Y, 74, long, body, { a: angles[right], px: x + 37, py: Y + 34, front() { fill(s.bg, x + 3, Y + 3, 68, 50); fill(s.edge, x + 3, Y + 44, 68, 12); } });
  };
  const hand = (right) => { const a = angles[right]; return [(right ? X + 257 : X - 41) - Math.sin(a) * (long - 34), Y + 34 + Math.cos(a) * (long - 34)]; };

  for (const x of [X + 4, X + 112]) box(x, Y + 286, 102, 210, body); // legs
  box(X + 2, Y + 236, 106, 96, s.bg); box(X + 110, Y + 236, 108, 96, s.bg); // shorts
  const behind = style === "Ball hawk"; // so the arm doesn't cover the school's name
  arm(1); if (behind) arm(0);
  box(X, Y, 218, 240, s.bg, { front() {
    fill(s.side, X + 3, Y + 70, 20, 168); fill(s.side, X + 195, Y + 70, 20, 168); fill(s.edge, X + 3, Y + 226, 212, 11);
    g.beginPath(); g.moveTo(X + 66, Y + 3); g.lineTo(X + 152, Y + 3); g.lineTo(X + 109, Y + 46); g.closePath();
    Object.assign(g, { fillStyle: body, strokeStyle: s.edge, lineWidth: 9 }); g.fill(); g.stroke();
    const name = chestWords(p.team);
    name.forEach((words, i) => pen(g)(words, X + 109, Y + (name.length > 1 ? 72 + i * 23 : 86), 800, name.length > 1 ? 24 : 34, { color: s.ink, align: "center", max: 152, width: "expanded" }));
    pen(g)(shirtMark(p), X + 109, Y + 192, 800, 122, { color: s.ink, align: "center", max: 164 });
  } });
  if (!behind) arm(0);
  drawHead(g, box, X + 19, Y - 172, look, s.edge);

  const [a, b] = hand(1), [a2, b2] = hand(0);
  const [bx, by] = style === "Rebounder" ? [(a + a2) / 2 + 14, 88] : style === "Shot blocker" ? [a + 16, b - 66] : style === "Scorer" ? [a + 20, b - 66] : style === "Playmaker" ? [a + 66, b - 16] : style === "Ball hawk" ? [a2 - 34, b2 + 18] : [a + 34, b + 4];
  const r = 48, shine = g.createRadialGradient(bx - 18, by - 20, 6, bx, by, r);
  shine.addColorStop(0, "#ffa06b"); shine.addColorStop(0.6, "#ff5a36"); shine.addColorStop(1, "#b73a1b");
  g.beginPath(); g.arc(bx, by, r, 0, 7); Object.assign(g, { strokeStyle: line, lineWidth: 12, fillStyle: shine }); g.stroke(); g.fill();
  g.save(); g.clip(); g.translate(bx, by); g.rotate(-0.5); g.lineWidth = 4.5; g.beginPath();
  g.moveTo(-r, 0); g.lineTo(r, 0); g.moveTo(0, -r); g.lineTo(0, r);
  for (const m of [-1, 1]) { g.moveTo(m * 34, -r); g.quadraticCurveTo(m * 7, 0, m * 34, r); }
  g.stroke(); g.restore();

  // The whole character glows, orange when they're hot.
  c.save(); Object.assign(c, { shadowColor: hot ? CARD.warn : home ? "#ffffff" : lit(kit(p.team, colors).bg), shadowBlur: hot ? 70 : 44 });
  c.drawImage(layer, 0, 0); c.shadowBlur = 22; c.drawImage(layer, 0, 0); c.restore();
}
// The school's name across the chest, on two lines when it's long.
function chestWords(team) {
  const words = String(team || "").toUpperCase().split(" "), all = words.join(" ");
  if (all.length < 11 || words.length < 2) return all ? [all] : [];
  const cut = words.map((_, i) => i).slice(1).reduce((a, i) => { const uneven = (k) => Math.abs(words.slice(0, k).join(" ").length - words.slice(k).join(" ").length); return uneven(i) < uneven(a) ? i : a; }, 1);
  return [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
}
const shirtMark = (p) => String(p.jersey || (p.name || "?").split(" ").map((x) => x[0]).join("").slice(0, 2));

// The head is ten squares wide and nine tall. x, y is its top left corner.
function drawHead(g, box, x, y, look, trim) {
  const u = 18, w = 10 * u, h = 9 * u;
  if (!look) return box(x, y, w, h, "#8d95a3", { front() {
    g.fillStyle = trim; g.fillRect(x + 3, y + 26, w - 6, 24);
    g.fillStyle = "#0b0c0f"; g.fillRect(x + 36, y + 74, 20, 28); g.fillRect(x + 124, y + 74, 20, 28); g.fillRect(x + 58, y + 126, 64, 10);
  } });
  const skin = SKINS[look.skin] || SKINS[4], hair = HAIRS[look.hair] || HAIRS.black, cut = CUTS[look.cut] || CUTS.buzz, beard = BEARDS[look.beard] || BEARDS.none, [out, down] = cut.sides;
  const lips = blend(skin, "#5a2320", 0.2), dark = blend(hair, "#000000", 0.25), shade = (k) => (k % 2 ? hair : blend(hair, "#ffffff", 0.07));
  const rows = [...cut.rows, "SSBBSSBBSS", "SSESSSSESS", ...beard].map((row) => [...row]);
  const mouth = (r, from, words) => [...words].forEach((k, i) => { rows[r][from + i] = k; });
  if (look.smile) mouth(7, 2, "LTTTTL"); else mouth(7, 3, "LLLL");
  const paint = { B: dark, E: EYES[look.eyes] || EYES.dark, D: blend(skin, "#000000", 0.16), L: lips, T: "#fbfbf8", F: dark, f: blend(skin, hair, 0.5) };

  const n = Math.ceil(down / 2), far = (i) => out - (i % 2 ? 0 : 0.5) - (i === n - 1 ? 0.4 : 0), soft = { lw: 2.5, tint: 0.14 };
  if (out > 0.5) for (let i = n - 1; i >= 0; i--) if (far(i) > 0) box(x - far(i) * u, y - u + i * 2 * u, far(i) * u + 4, 2 * u + 1, shade(i), soft);
  box(x, y, w, h, skin, { front() {
    rows.forEach((row, r) => row.forEach((k, i) => {
      const fill = k === "H" ? shade(r + i) : paint[k];
      if (!fill) return;
      g.fillStyle = fill; g.fillRect(x + i * u, y + r * u + (k === "B" ? 5 : 0), k === "E" ? u + 3 : u + 0.6, k === "B" ? 9 : u + 0.6);
      if (k === "E") { g.fillStyle = "#ffffffd0"; g.fillRect(x + i * u + 10, y + r * u + 3, 5, 5); }
    }));
    if (look.band) { g.fillStyle = "#f7f8fa"; g.fillRect(x + 3, y + 12, w - 6, 27); g.fillStyle = trim; g.fillRect(x + 3, y + 33, w - 6, 6); }
    if (look.smile) { g.fillStyle = lips; for (const i of [2, 7]) g.fillRect(x + i * u, y + 7 * u - 7, u, 9); g.fillRect(x + 3 * u, y + 8 * u - 3, 4 * u, 5); }
    Object.assign(g, { strokeStyle: "#0b0c0f", lineWidth: 5 }); g.strokeRect(x, y, w, h);
    // Hair down the side of the head.
    if (!down) return;
    const deep = Math.min(down, 9) * u, D = 34, up = D * 0.6;
    g.beginPath(); g.moveTo(x + w, y); g.lineTo(x + w + D, y - up); g.lineTo(x + w + D, y - up + deep); g.lineTo(x + w, y + deep); g.closePath();
    Object.assign(g, { fillStyle: blend(hair, "#000000", 0.38), lineWidth: 3 }); g.fill(); g.stroke();
  } });
  if (out > 0.5) for (let i = n - 1; i >= 0; i--) if (far(i) > 0) box(x + w, y - u + i * 2 * u, far(i) * u, 2 * u + 1, shade(i + 1), soft);
  // Two rows on top, the back one taller, so the hair has some shape.
  cut.top.forEach((t, i) => box(x + i * 2 * u + 12, y - t * u - 8, 2 * u + 0.5, t * u, shade(i + 1), { ...soft, D: 22 }));
  cut.top.forEach((t, i) => box(x + i * 2 * u, y - t * u * 0.72, 2 * u + 0.5, t * u * 0.72 + 2, shade(i), { ...soft, D: 14 }));
}
