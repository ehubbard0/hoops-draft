// The colored light behind every page. A matchup is lit by both teams, and everything else by your own team.
const HEAVE_LIGHTS = ["#e0202b", "#2f5bff"];
const lum = (x) => { const [r, g, b] = rgb(x).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const blend = (x, y, k) => "#" + rgb(x).map((v, i) => Math.round(v + (rgb(y)[i] - v) * k).toString(16).padStart(2, "0")).join("");
// The light itself: dark enough for white words on top, but never so dark that it disappears.
function glow(c) {
  let k = 0, x = c;
  while (1.05 / (lum(x) + 0.05) < 5) x = blend(c, "#000000", (k += 0.04));
  for (k = 0; lum(x) < 0.025; ) x = blend(c, "#ffffff", (k += 0.04));
  return x;
}
// The same color for scores and highlights, pale enough to read on black.
function lit(c) { let k = 0, x = c; while (lum(x) < 0.36) x = blend(c, "#ffffff", (k += 0.04)); return x; }
const farApart = (a, b) => rgb(a).reduce((n, x, i) => n + Math.abs(x - rgb(b)[i]), 0) > 120;

// One color pours down from the top. Two shine in from the corners.
let litFor = "";
function lights(a, b) {
  const root = document.documentElement.style;
  root.setProperty("--glow", glow(a)); root.setProperty("--lit", lit(a));
  root.setProperty("--glow2", glow(b || a)); root.setProperty("--lit2", lit(b || a));
  document.body.classList.toggle("duo", !!b);
  document.querySelector('meta[name="theme-color"]').content = b ? "#08090e" : glow(a);
}
// If both teams picked nearly the same color, the second one wears its trim color, or white.
function twoColors(a, b) {
  const one = teamStyle(a), two = b && teamStyle(b);
  return [one.bg, two && (farApart(one.bg, two.bg) ? two.bg : farApart(one.bg, two.edge) ? two.edge : "#dfe3ee")];
}
function teamLights(a, b) { litFor = location.hash; lights(...twoColors(a, b)); }
// The same two lights for one card, such as a matchup on Home. Black, white and gray teams get white scores, since gray looks switched off.
function cardLights(a, b) {
  const [one, two] = twoColors(a, b), score = (c) => (Math.max(...rgb(c)) - Math.min(...rgb(c)) < 30 ? "#ffffff" : lit(c));
  return `--glow:${glow(one)};--lit:${score(one)};--glow2:${glow(two || one)};--lit2:${score(two || one)}`;
}
// What a page gets until it asks for something else: your team here, or your first team, or Heave's own two lights.
function pageLights(at) {
  if (litFor === location.hash) return;
  const mine = shell.mine || [], team = at.league ? mine.find((t) => t.league_id === at.league) : mine[0];
  if (team) lights(teamStyle(team).bg); else if (!user) lights(...HEAVE_LIGHTS); else lights(hex(recall("color")) || HEAVE_LIGHTS[1]);
}
