// Heave itself is gray, white and one orange. Team and school colors stay on logos, jerseys, trading cards and matchups.
const lum = (x) => { const [r, g, b] = rgb(x).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const blend = (x, y, k) => "#" + rgb(x).map((v, i) => Math.round(v + (rgb(y)[i] - v) * k).toString(16).padStart(2, "0")).join("");
// A light in a school's color: dark enough for white words on top, but never so dark that it disappears.
function glow(c) {
  let k = 0, x = c;
  while (1.05 / (lum(x) + 0.05) < 5) x = blend(c, "#000000", (k += 0.04));
  for (k = 0; lum(x) < 0.025; ) x = blend(c, "#ffffff", (k += 0.04));
  return x;
}
// The same color for scores and highlights, pale enough to read on black.
function lit(c) { let k = 0, x = c; while (lum(x) < 0.36) x = blend(c, "#ffffff", (k += 0.04)); return x; }
const farApart = (a, b) => rgb(a).reduce((n, x, i) => n + Math.abs(x - rgb(b)[i]), 0) > 120;

// Every page is lit in gray, set in styles.css. Only a matchup is lit by its two teams, one from each corner.
const TEAM_LIGHTS = ["--glow", "--lit", "--glow2", "--lit2", "--beam", "--beam2"];
let litFor = "";
function lights(...colors) {
  const root = document.documentElement.style;
  TEAM_LIGHTS.forEach((name, i) => (colors.length ? root.setProperty(name, colors[i]) : root.removeProperty(name)));
}
// The six colors of a matchup, in the order of TEAM_LIGHTS.
function matchLights(a, b) {
  // If both teams picked nearly the same color, the second one wears its trim color, or white.
  const one = teamStyle(a), two = teamStyle(b), far = [two.bg, two.edge].find((c) => farApart(one.bg, c)) || "#dfe3ee";
  return [glow(one.bg), lit(one.bg), glow(far), lit(far), lit(one.bg), lit(far)];
}
function teamLights(a, b) {
  litFor = location.hash; document.body.classList.toggle("duo", !!b);
  lights(...(b ? matchLights(a, b) : []));
}
// What a page gets until it asks for something else. The front page has a light from each corner too, in gray.
function pageLights() { if (litFor === location.hash) return; lights(); document.body.classList.toggle("duo", !user); }
