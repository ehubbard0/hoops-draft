// A player's trading card, drawn as a picture so the page and what people share are the same. Uses the helpers in app.js and team.js.
const CARD = { w: 1080, h: 1350, ink: "#1b1b1d", paper: "#fbfbf9", red: "#e0202b", sign: "#cf9a5f" };

// { p, games (newest first), look, rank, colors } in, a finished canvas out.
async function drawCard(canvas, { p, games, look, rank, colors }) {
  // Without the fonts it would draw in Arial. Don't hold the card up for long if they can't load.
  await Promise.race([Promise.all(["400 90px 'Permanent Marker'", "800 90px Rubik", "600 34px Rubik", "400 34px Rubik"].map((f) => document.fonts.load(f))), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
  const { w, h, ink, paper, red, sign } = CARD, c = canvas.getContext("2d");
  Object.assign(canvas, { width: w, height: h });
  const { bg: main, edge: second, ink: number } = kit(p.team, colors), back = brightness(second) < 235 && brightness(second) > 40 ? second : "#dcdcd6";
  const text = (words, x, y, font, { color = ink, max = 0, align = "left" } = {}) => {
    let [, before, size, after] = font.match(/^(\D*\d* )(\d+)(px.*)$/); size = Number(size);
    c.font = before + size + after;
    if (max && c.measureText(words).width > max) c.font = before + Math.floor((size * max) / c.measureText(words).width) + after;
    Object.assign(c, { fillStyle: color, textAlign: align }); c.fillText(words, x, y);
    return c.measureText(words).width;
  };
  const tilted = (x, y, angle, draw) => { c.save(); c.translate(x, y); c.rotate((angle * Math.PI) / 180); draw(); c.restore(); };
  const marker = (size) => `400 ${size}px 'Permanent Marker'`, plain = (weight, size) => `${weight} ${size}px Rubik`;

  c.fillStyle = paper; c.fillRect(0, 0, w, h);
  c.strokeStyle = ink; c.lineWidth = 16; c.strokeRect(30, 30, w - 60, h - 60);

  // The picture: rays behind a big jersey.
  c.save(); c.beginPath(); c.rect(62, 62, 956, 700); c.clip();
  c.fillStyle = back; c.fillRect(62, 62, 956, 700);
  c.fillStyle = main; c.globalAlpha = 0.28;
  for (let i = 0; i < 12; i++) { c.beginPath(); c.moveTo(540, 440); c.arc(540, 440, 900, (i * Math.PI) / 6, (i * Math.PI) / 6 + Math.PI / 12); c.fill(); }
  c.restore();
  c.lineWidth = 6; c.strokeRect(62, 62, 956, 700);
  c.save(); c.translate(250, 124); c.scale(14.5, 14.5); c.lineJoin = "round";
  const shirt = new Path2D(JERSEY);
  for (const [color, width] of [[ink, 3.6], [second, 2.4]]) { c.strokeStyle = color; c.lineWidth = width; c.stroke(shirt); }
  c.fillStyle = main; c.fill(shirt); c.restore();
  const mark = p.jersey || (p.name || "?").split(" ").map((x) => x[0]).join("").slice(0, 2);
  text(mark, 540, 590, plain(800, mark.length > 1 ? 270 : 300), { color: number, align: "center" });

  const mean = (key) => games.reduce((n, g) => n + Number(g[key]), 0) / games.length;
  if (look?.style) tilted(84, 128, -5, () => {
    c.font = marker(50); const wide = c.measureText(look.style).width + 48;
    c.fillStyle = sign; c.fillRect(-14, 0, wide, 84); c.lineWidth = 5; c.strokeRect(-14, 0, wide, 84); text(look.style, 10, 60, marker(50));
  });
  if (look?.form) tilted(90, 244, -3, () => { c.fillStyle = look.form === "Hot" ? red : "#2f6690"; c.fillRect(0, 0, 150, 66); text(look.form, 75, 50, marker(44), { color: "#fff", align: "center" }); });
  if (games.length) tilted(800, 92, 4, () => {
    c.fillStyle = paper; c.fillRect(0, 0, 196, 150); c.lineWidth = 6; c.strokeRect(0, 0, 196, 150);
    text(mean("fp").toFixed(1), 98, 84, plain(800, 74), { color: red, align: "center", max: 176 }); text("fantasy avg", 98, 126, plain(600, 28), { align: "center" });
  });

  text(p.name, 66, 872, marker(104), { max: 946 });
  text([p.team, spotName(p.position), games.length && rank && rank <= 500 ? `No. ${rank} in projections` : ""].filter(Boolean).join("  \u2022  "), 68, 928, plain(600, 34), { color: "#5b5b61", max: 940 });

  const boxes = [["Points", "pts"], ["Rebounds", "reb"], ["Assists", "ast"], ["Steals", "stl"], ["Blocks", "blk"]], wide = 956 / 5;
  c.lineWidth = 5; c.strokeRect(62, 956, 956, 128);
  boxes.forEach(([label, key], i) => {
    const x = 62 + wide * i;
    if (i) { c.beginPath(); c.moveTo(x, 956); c.lineTo(x, 1084); c.stroke(); }
    text(games.length ? mean(key).toFixed(1) : "-", x + wide / 2, 1026, plain(800, 58), { align: "center" }); text(label, x + wide / 2, 1064, plain(400, 27), { color: "#5b5b61", align: "center" });
  });

  const best = bestGame(games);
  c.fillStyle = ink; c.fillRect(62, 1108, 956, 112);
  if (best) {
    text("Best game", 88, 1177, marker(40), { color: "#fff" });
    const right = text(Number(best.fp).toFixed(1), 310, 1186, plain(800, 64), { color: "#fff" }) + 336;
    text(gameWords(best), right, 1156, plain(600, 31), { color: "#fff", max: 996 - right });
    text([best.opponent ? `${best.site === "away" ? "at" : "vs"} ${best.opponent}` : "", shortDate(day(best.game_date))].filter(Boolean).join(", "), right, 1196, plain(400, 29), { color: "#d5d5d1", max: 996 - right });
  } else text("No games yet this season", 540, 1179, marker(42), { color: "#fff", align: "center" });

  text("Heave", 64, 1298, marker(62), { color: red });
  text("heavehoops.app", 1016, 1290, plain(600, 34), { align: "right" });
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
