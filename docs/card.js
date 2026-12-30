// A player's trading card, drawn as a picture so the page and what people share are the same. Uses the helpers in app.js and team.js.
const CARD = { w: 1080, h: 1350, ink: "#ffffff", dim: "#c3c7cf", dark: "#0b0c0f", warn: "#ff5a36", cold: "#8fd0ff" };

// { p, games (newest first), look, rank, colors } in, a finished canvas out.
async function drawCard(canvas, { p, games, look, rank, colors }) {
  // Without the font it would draw in Arial. Don't hold the card up for long if it can't load.
  await Promise.race([Promise.all(["800 90px", "600 34px", "400 34px"].map((f) => document.fonts.load(`${f} 'Mona Sans'`))), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
  const { w, h, ink, dim, dark, warn, cold } = CARD, c = canvas.getContext("2d");
  Object.assign(canvas, { width: w, height: h });
  const { bg: main, edge: second, ink: number } = kit(p.team, colors), light = lit(main), other = farApart(main, second) ? second : main;
  const face = (weight, size) => `${weight} ${size}px 'Mona Sans', Arial`;
  const text = (words, x, y, font, { color = ink, max = 0, align = "left", width = "normal" } = {}) => {
    let [, before, size, after] = font.match(/^(\D*\d* )(\d+)(px.*)$/); size = Number(size);
    c.font = before + size + after;
    if ("fontStretch" in c) c.fontStretch = width;
    if (max && c.measureText(words).width > max) c.font = before + Math.floor((size * max) / c.measureText(words).width) + after;
    Object.assign(c, { fillStyle: color, textAlign: align }); c.fillText(words, x, y);
    return c.measureText(words).width;
  };
  const pane = (x, y, wide, tall, round, fill) => { c.beginPath(); c.roundRect(x, y, wide, tall, round); c.fillStyle = fill; c.fill(); };

  // The room: dark, with a light from each corner in the school's two colors.
  c.fillStyle = dark; c.fillRect(0, 0, w, h);
  const beam = (x, color, spread) => {
    const g = c.createLinearGradient(x, 0, x + spread * 0.75, 900);
    g.addColorStop(0, color + "e6"); g.addColorStop(1, color + "00");
    c.fillStyle = g; c.beginPath(); c.moveTo(x, -120); c.lineTo(x + spread * 0.45, 1000); c.lineTo(x + spread * 1.25, 760); c.closePath(); c.fill();
    const r = c.createRadialGradient(x, 0, 0, x, 0, 900);
    r.addColorStop(0, color + "b0"); r.addColorStop(1, color + "00"); c.fillStyle = r; c.fillRect(0, 0, w, 900);
  };
  beam(-40, glow(main), 760); beam(w + 40, glow(other), -760);

  // The jersey, glowing.
  c.save(); c.translate(265, 96); c.scale(13.75, 13.75); c.lineJoin = "round";
  const shirt = new Path2D(JERSEY);
  Object.assign(c, { shadowColor: light, shadowBlur: 90, fillStyle: main }); c.fill(shirt); c.shadowBlur = 0;
  Object.assign(c, { strokeStyle: second, lineWidth: 2.4 }); c.stroke(shirt); c.fill(shirt); c.restore();
  const mark = p.jersey || (p.name || "?").split(" ").map((x) => x[0]).join("").slice(0, 2);
  text(mark, 540, 540, face(800, mark.length > 1 ? 260 : 290), { color: number, align: "center" });

  const mean = (key) => games.reduce((n, g) => n + Number(g[key]), 0) / games.length;
  let y = 64;
  const chip = (words, fill, color) => { c.font = face(700, 34); if ("fontStretch" in c) c.fontStretch = "normal"; const wide = c.measureText(words).width + 48; pane(64, y, wide, 62, 31, fill); text(words, 88, y + 43, face(700, 34), { color }); y += 78; };
  if (look?.style) chip(look.style, ink, dark);
  if (look?.form) chip(look.form, look.form === "Hot" ? warn : cold, dark);
  if (games.length) {
    pane(816, 64, 200, 150, 28, "#0b0c0fc0");
    text(mean("fp").toFixed(1), 916, 142, face(800, 78), { color: light, align: "center", max: 176, width: "condensed" }); text("fantasy avg", 916, 186, face(600, 27), { align: "center" });
  }

  text(p.name, 64, 800, face(800, 104), { max: 952 });
  text([p.team, spotName(p.position), games.length && rank && rank <= 500 ? `No. ${rank} in projections` : ""].filter(Boolean).join("  \u2022  "), 66, 862, face(600, 34), { color: dim, max: 948 });

  pane(64, 908, 952, 160, 32, "#ffffff1c");
  const boxes = [["Points", "pts"], ["Rebounds", "reb"], ["Assists", "ast"], ["Steals", "stl"], ["Blocks", "blk"]], wide = 952 / 5;
  boxes.forEach(([label, key], i) => {
    const x = 64 + wide * (i + 0.5);
    text(games.length ? mean(key).toFixed(1) : "-", x, 990, face(800, 64), { align: "center", width: "condensed" }); text(label, x, 1036, face(500, 27), { color: dim, align: "center" });
  });

  const best = bestGame(games);
  pane(64, 1092, 952, 128, 32, "#ffffff1c");
  if (best) {
    text("Best game", 96, 1140, face(600, 27), { color: dim });
    const right = Math.max(290, 96 + text(Number(best.fp).toFixed(1), 96, 1200, face(800, 64), { color: light, width: "condensed" }) + 40);
    text(gameWords(best), right, 1150, face(700, 33), { max: 984 - right });
    text([best.opponent ? `${best.site === "away" ? "at" : "vs"} ${best.opponent}` : "", shortDate(day(best.game_date))].filter(Boolean).join(", "), right, 1194, face(400, 29), { color: dim, max: 984 - right });
  } else text("No games yet this season", 540, 1170, face(700, 38), { align: "center" });

  text("Heave", 64, 1296, face(800, 54), { width: "expanded" });
  text("heavehoops.app", 1016, 1293, face(600, 34), { color: dim, align: "right" });
}
const bestGame = (games) => games.reduce((a, g) => (!a || Number(g.fp) > Number(a.fp) ? g : a), null);
// The three things that earned the most fantasy points: "28 points, 12 rebounds, 5 blocks".
const gameWords = (g) => [["point", g.pts, 1], ["rebound", g.reb, 1.2], ["assist", g.ast, 1.5], ["steal", g.stl, 3], ["block", g.blk, 3]]
  .filter((x) => x[1]).sort((a, b) => b[1] * b[2] - a[1] * a[2]).slice(0, 3).map(([word, n]) => count(n, word)).join(", ");

// Puts the card on the page with its buttons. The picture is made ahead of time, because phones only allow sharing right after a tap.
async function showCard(box, card, me) {
  const { p, games } = card, canvas = document.createElement("canvas"), best = bestGame(games);
  await drawCard(canvas, card);
  if (me !== run) return;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `Trading card for ${p.name}, ${p.team}.${best ? ` Best game: ${Number(best.fp).toFixed(1)} fantasy points, with ${gameWords(best)}.` : ""}`);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  if (me !== run || !blob) return;
  const file = new File([blob], `${p.name.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-heave.png`, { type: "image/png" });
  const can = !!navigator.canShare?.({ files: [file] });
  box.replaceChildren(canvas);
  box.insertAdjacentHTML("beforeend", `<p class="actions">${can ? `<button type="button" id="share-card">Share card</button>` : ""}<button type="button" id="save-card"${can ? ` class="plain"` : ""}>Save picture</button></p>`);
  if (can) $("share-card").onclick = () => navigator.share({ files: [file], title: `${p.name} on Heave`, text: `${p.name} on Heave: ${location.origin}/#player-${Number(p.id)}` })
    .catch((err) => { if (err.name !== "AbortError") say("Sharing didn't work here. Save the picture instead."); });
  $("save-card").onclick = () => {
    const a = document.createElement("a"), url = URL.createObjectURL(blob);
    Object.assign(a, { href: url, download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}
