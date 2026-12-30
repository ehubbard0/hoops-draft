// A player's trading card, drawn as a picture so the page and what people share are the same. Uses app.js, team.js, levels.js and blocks.js.
const CARD = { w: 1080, h: 1350, ink: "#ffffff", dim: "#c3c7cf", dark: "#0b0c0f", warn: "#ff5a36", cold: "#8fd0ff" };
const face = (weight, size) => `${weight} ${size}px 'Mona Sans', Arial`;
// Writes on a canvas, smaller when it has to fit in `max`. Gives back how wide the words came out.
const pen = (c) => (words, x, y, weight, size, { color = CARD.ink, max = 0, align = "left", width = "normal" } = {}) => {
  const set = (n) => { c.font = face(weight, n); if ("fontStretch" in c) c.fontStretch = width; return c.measureText(words).width; };
  let wide = set(size);
  if (max && wide > max) wide = set(Math.floor((size * max) / wide));
  Object.assign(c, { fillStyle: color, textAlign: align }); c.fillText(words, x, y);
  return wide;
};

// What a player does best, from supabase/cards.sql: "9.9 assists a game, No. 1 in the country".
const SIGNS = { pts: ["point", 0], reb: ["rebound", 1], ast: ["assist", 2], stl: ["steal", 3], blk: ["block", 4], tpm: ["three", -1] };
const signs = new Map(), faces = new Map();
// Both are extras, so a page still works without them.
async function known(map, table, ids) {
  const ask = [...new Set(ids.map(Number))].filter((id) => !map.has(id));
  if (!ask.length) return map;
  try {
    const rows = new Map((await q(sb.from(table).select("*").in("player_id", ask))).map((x) => [Number(x.player_id), x]));
    ask.forEach((id) => map.set(id, rows.get(id)));
  } catch { /* try again on the next page */ }
  return map;
}
const loadSigns = (ids) => known(signs, "signatures", ids), loadFaces = (ids) => known(faces, "faces", ids);
const signWord = (s) => `${SIGNS[s.stat][0]}${Number(s.value).toFixed(1) === "1.0" ? "" : "s"}`;
const signPlace = (s, team) => (s.ranked ? `${s.place === 1 ? "No. 1" : placed(s.place)} in the country` : s.leads ? `Leads ${team}` : "");
// The short one for lists: "9.9 assists, No. 1".
const signLine = (id) => { const s = signs.get(Number(id)); return s ? `<small class="sig">${Number(s.value).toFixed(1)} ${signWord(s)}${s.ranked ? ` &middot; No. ${s.place}` : ""}</small>` : ""; };
// The big one for a scouting report.
const signBig = (id, team) => { const s = signs.get(Number(id)); return s ? `<div class="big-sig"><strong>${Number(s.value).toFixed(1)}</strong><span><b>${signWord(s)} a game</b>${signPlace(s, esc(team))}</span></div>` : ""; };

const perGame = (games, key) => games.reduce((n, g) => n + Number(g[key]), 0) / games.length;
const bestGame = (games) => games.reduce((a, g) => (!a || Number(g.fp) > Number(a.fp) ? g : a), null);
// The three things that earned the most fantasy points: "28 points, 12 rebounds, 5 blocks".
const gameWords = (g) => [["point", g.pts, 1], ["rebound", g.reb, 1.2], ["assist", g.ast, 1.5], ["steal", g.stl, 3], ["block", g.blk, 3]]
  .filter((x) => x[1]).sort((a, b) => b[1] * b[2] - a[1] * a[2]).slice(0, 3).map(([word, n]) => count(n, word)).join(", ");
const gameFoe = (g) => (g.opponent ? `${g.site === "away" ? "at" : "vs"} ${g.opponent}` : "");
const gameWhen = (g) => [gameFoe(g), shortDate(day(g.game_date))].filter(Boolean).join(", ");
const weekOf = (g) => `Week of ${shortDate(day(mondayOf(g.game_date)))}`;
// Each week's best game that was good enough for a level, newest first.
function bigWeeks(games) {
  const best = new Map();
  for (const g of games) { const w = mondayOf(g.game_date), b = best.get(w); if (levelOf(g.fp) && (!b || Number(g.fp) > Number(b.fp))) best.set(w, g); }
  return [...best.values()].sort((a, b) => (a.game_date < b.game_date ? 1 : -1));
}

// The font has to be there first, or it would draw in Arial. Don't hold the card up for long if it can't load.
const cardFont = () => Promise.race([Promise.all(["800 90px", "600 34px", "400 34px"].map((f) => document.fonts.load(`${f} 'Mona Sans'`))), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});

// Two kinds of card. The season card: { p, games (newest first), look (form and style), colors, home }.
// A leveled one for a single week: the same with { game, by (who started them) } and no games.
async function drawCard(canvas, { p, games = [], look, colors, home, game, by }) {
  await cardFont();
  const { w, h, ink, dim, dark, warn, cold } = CARD, c = canvas.getContext("2d");
  Object.assign(canvas, { width: w, height: h });
  const text = pen(c), level = game ? levelOf(game.fp) : "", { bg: main, edge: second } = kit(p.team, colors), light = lit(main), other = farApart(main, second) ? second : main;
  const pane = (x, y, wide, tall, round, fill) => { c.beginPath(); c.roundRect(x, y, wide, tall, round); c.fillStyle = fill; c.fill(); };

  if (level) { c.beginPath(); c.roundRect(0, 0, w, h, 40); c.clip(); levelRoom(c, level); }
  else {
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
  }

  // The player is the backdrop and the stats are the point, so the player stays in the top third.
  c.save(); c.translate(108, 14); c.scale(0.8, 0.8);
  drawBlock(c, { p, colors, style: look?.style, home: game ? game.site === "home" : home, hot: !game && look?.form === "Hot", look: faces.get(Number(p.id)) });
  c.restore();
  const base = level ? BASE[level] : dark, fade = c.createLinearGradient(0, 440, 0, 860);
  [[0, "00"], [0.2, "fa"], [0.86, "fa"], [1, "00"]].forEach(([at, a]) => fade.addColorStop(at, base + a)); c.fillStyle = fade; c.fillRect(0, 440, w, 420);

  let y = 64;
  const chip = (words, fill, color) => { c.font = face(700, 34); if ("fontStretch" in c) c.fontStretch = "normal"; const wide = c.measureText(words).width + 48; pane(64, y, wide, 62, 31, fill); text(words, 88, y + 43, 700, 34, { color }); y += 78; };
  if (level) { chip(level, "#0b0c0fe6", foil(c, level, 64, 0, 260, 60)); chip(weekOf(game), "#0b0c0fd0", ink); }
  else {
    if (look?.style) chip(look.style, ink, dark);
    if (look?.form) chip(look.form, look.form === "Hot" ? warn : cold, dark);
    if (games.length) { pane(816, 64, 200, 150, 28, "#0b0c0fc0"); text(perGame(games, "fp").toFixed(1), 916, 142, 800, 78, { color: light, align: "center", max: 176, width: "condensed" }); text("fantasy avg", 916, 186, 600, 27, { align: "center" }); }
  }

  text(p.name, 64, 572, 800, 68, { max: 952, color: level && level !== "Silver" ? foil(c, level, 64, 500, 720, 560) : ink });
  text([p.team, spotName(p.position)].filter(Boolean).join("  \u2022  "), 66, 616, 600, 30, { color: dim, max: 948 });

  // The number to remember: that week's best game, or what they do best.
  const s = signs.get(Number(p.id)), sign = game ? [Number(game.fp).toFixed(1), "fantasy points", "Best game that week"]
    : s ? [Number(s.value).toFixed(1), `${signWord(s)} a game`, signPlace(s, p.team)] : games.length ? [perGame(games, "pts").toFixed(1), "points a game", ""] : null;
  if (sign) {
    const n = 92 + text(sign[0], 60, 798, 800, 212, { color: level ? foil(c, level, 64, 640, 460, 790) : ink, width: "condensed" });
    text(sign[1], n, sign[2] ? 722 : 750, 700, 54, { max: 1016 - n }); if (sign[2]) text(sign[2], n, 780, 600, 40, { color: dim, max: 1016 - n });
  }

  const glass = { Silver: "#dfe6f02e", Gold: "#ffd86a2b", Emerald: "#5df0a82b", Diamond: "#9be4ff2b", Holo: "#ffffff2e" }[level] || "#ffffff1c";
  pane(64, 830, 952, 234, 32, glass);
  const mark = game ? -1 : s ? SIGNS[s.stat][1] : 0, wide = 952 / 5;
  [["Points", "pts"], ["Rebounds", "reb"], ["Assists", "ast"], ["Steals", "stl"], ["Blocks", "blk"]].forEach(([label, key], i) => {
    const x = 64 + wide * (i + 0.5), on = i === mark;
    text(game ? String(game[key]) : games.length ? perGame(games, key).toFixed(1) : "-", x, 966, 800, game ? 118 : 100, { align: "center", max: wide - 24, width: "condensed" });
    text(label, x, 1028, on ? 700 : 600, 35, { color: on ? ink : dim, align: "center" });
  });

  pane(64, 1094, 952, 128, 32, glass);
  const best = game || bestGame(games);
  if (game && by) {
    text("Started by", 96, 1142, 600, 27, { color: dim }); text(by, 96, 1192, 800, 44, { max: 380 });
    text(shortDate(day(game.game_date)), 984, 1142, 600, 27, { color: dim, align: "right" }); text(gameFoe(game), 984, 1192, 800, 44, { align: "right", max: 480 });
  } else if (game) { text(shortDate(day(game.game_date)), 540, 1142, 600, 27, { color: dim, align: "center" }); text(gameFoe(game), 540, 1192, 800, 44, { align: "center", max: 880 }); }
  else if (best) {
    text("Best game", 96, 1142, 600, 27, { color: dim });
    const right = Math.max(290, 136 + text(Number(best.fp).toFixed(1), 96, 1202, 800, 64, { color: light, width: "condensed" }));
    text(gameWords(best), right, 1152, 700, 33, { max: 984 - right }); text(gameWhen(best), right, 1196, 400, 29, { color: dim, max: 984 - right });
  } else text("No games yet this season", 540, 1172, 700, 38, { align: "center" });

  text("Heave", 64, 1296, 800, 54, { width: "expanded" });
  text("heavehoops.app", 1016, 1293, 600, 34, { color: dim, align: "right" });
  if (level) levelFrame(c, level);
}

// What a screen reader says for a card.
const cardWords = ({ p, games, game, by }) => {
  const best = game || bestGame(games);
  return `${game ? `${levelOf(game.fp)} card` : "Trading card"} for ${p.name}, ${p.team}.${best ? ` ${game ? weekOf(game) : "Best game"}: ${Number(best.fp).toFixed(1)} fantasy points, with ${gameWords(best)}.` : ""}${by ? ` Started by ${by}.` : ""}`;
};

// Puts the card on the page with its buttons. The picture is made ahead of time, because phones only allow sharing right after a tap.
async function showCard(box, card, me) {
  const { p, game } = card, canvas = document.createElement("canvas"), turn = (box.turn = (box.turn || 0) + 1), stale = () => me !== run || box.turn !== turn;
  await drawCard(canvas, card);
  if (stale()) return;
  canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", cardWords(card));
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  if (stale() || !blob) return;
  const file = new File([blob], `${p.name.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}${game ? `-${levelOf(game.fp).toLowerCase()}` : ""}-heave.png`, { type: "image/png" });
  const can = !!navigator.canShare?.({ files: [file] });
  box.replaceChildren(canvas);
  box.insertAdjacentHTML("beforeend", `<p class="actions">${can ? `<button type="button" class="share-card">Share card</button>` : ""}<button type="button" class="save-card${can ? " plain" : ""}">Save picture</button></p>`);
  if (can) box.querySelector(".share-card").onclick = () => navigator.share({ files: [file], title: `${p.name} on Heave`, text: `${p.name} on Heave: ${location.origin}/#player-${Number(p.id)}` })
    .catch((err) => { if (err.name !== "AbortError") say("Sharing didn't work here. Save the picture instead."); });
  box.querySelector(".save-card").onclick = () => {
    const a = document.createElement("a"), url = URL.createObjectURL(blob);
    Object.assign(a, { href: url, download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}

// A player's season card, then one for each big week. A big week comes first while it's still going.
const playerCards = (p, games, { look, colors, kept }) => [{ p, games, look, colors, home: colors.get(p.team)?.home }, ...bigWeeks(games).map((game) => ({ p, look, colors, game, by: kept.get(game.game_id) }))];
const firstCard = (cards) => (cards[1] && mondayOf(cards[1].game.game_date) === mondayOf(etToday()) ? 1 : 0);
// Which of my teams started this player, by game.
const startedBy = (id) => (user ? myLeagues().then(({ teams }) => (teams.length ? q(sb.from("earned_cards").select("team_id, game_id").eq("player_id", id).in("team_id", teams.map((x) => x.team.id)))
  .then((rows) => new Map(rows.map((x) => [x.game_id, teams.find((t) => t.team.id === x.team_id).team.name]))) : new Map())).catch(() => new Map()) : new Map());

// The card at the top of a player's box. Their jersey holds the place until it's drawn, and a tap opens the card full size.
const cardSpot = (p, colors) => `<button type="button" class="peek" aria-label="Open ${esc(p.name)}'s card">${badge(p, colors, true)}<span>See card</span></button>`;
async function quickCard(p) {
  const id = Number(p.id), [games, colors, looks, kept] = await Promise.all([q(sb.from("game_stats").select("*").eq("player_id", id).order("game_date", { ascending: false })), teamColors([p]), playerLooks([id]), startedBy(id), loadSigns([id]), loadFaces([id])]);
  const cards = playerCards(p, games, { look: looks.get(id), colors, kept });
  return cards[firstCard(cards)];
}
function peekCard(box, p) {
  const me = run, spot = box.querySelector(".peek"), ready = quickCard(p), here = () => me === run && spot.isConnected;
  ready.then(async (card) => {
    const canvas = document.createElement("canvas"); await drawCard(canvas, card);
    if (here()) spot.firstElementChild.replaceWith(canvas);
  }).catch(() => {}); // the jersey stays
  spot.onclick = async (e) => { e.stopPropagation(); try { const card = await ready; if (here()) cardSheet(card, me); } catch (err) { say(err.message); } };
}

// Small cards to tap, in order. Each is drawn full size and shrunk, one at a time so the page never freezes.
async function paintMinis(box, cards, me) {
  const spots = [...box.querySelectorAll("[data-card] canvas")], big = document.createElement("canvas");
  for (const canvas of spots) {
    if (me !== run || !canvas.isConnected) return;
    await drawCard(big, cards[Number(canvas.parentElement.dataset.card)]);
    Object.assign(canvas, { width: 432, height: 540 });
    const c = canvas.getContext("2d"); c.imageSmoothingQuality = "high"; c.drawImage(big, 0, 0, 432, 540);
    await new Promise((r) => setTimeout(r));
  }
}
const miniCard = (card, i, under) => `<button type="button" data-card="${i}" aria-label="${esc(cardWords(card))}"><canvas width="432" height="540"></canvas>${under}</button>`;

// The League tab's Cards page: every card a team has earned, best first.
async function leagueCards(league, teams, myTeam, who) {
  const team = teams.find((t) => t.id === who) || myTeam || teams[0];
  const earned = await q(sb.from("earned_cards").select("*").eq("team_id", team.id).order("fp", { ascending: false }).order("game_date", { ascending: false }).limit(200));
  const ids = [...new Set(earned.map((g) => g.player_id))];
  const [people, looks] = await Promise.all([ids.length ? q(sb.from("players").select("id, name, team, position, jersey").in("id", ids)) : [], playerLooks(ids), loadFaces(ids)]);
  const colors = await teamColors(people), found = new Map(people.map((p) => [Number(p.id), p]));
  const cards = earned.filter((g) => found.has(Number(g.player_id))).map((game) => ({ p: found.get(Number(game.player_id)), look: looks.get(game.player_id), colors, game, by: team.name }));
  const mine = team === myTeam;
  const html = `<label class="sorter">Team <select id="who">${teams.map((t) => `<option value="${esc(t.id)}"${t === team ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label>
  ${levelTiles(cards)}
  ${cards.length ? `<div class="minis">${cards.map((x, i) => miniCard(x, i, `<b>${esc(x.p.name)}</b><small>${weekOf(x.game)}</small>`)).join("")}</div>` : `<section><h2>${mine ? "Your first card is coming" : "No cards yet"}</h2><p>${mine ? "Start a player in a week they have a 40 point game, and you keep a card of it." : `${esc(team.name)} hasn't started anyone with a 40 point game yet.`}</p></section>`}
  <p class="dim">A card is made from ${league.lineup ? "a starter's" : "a player's"} best game of the week, in fantasy points. It's yours for good, even if you trade them.${mine ? ` <a href="#collection">See your cards from every league</a>` : ""}</p>`;
  return { html, paint(me) {
    const box = document.querySelector(".minis"); if (!box) return;
    box.onclick = (e) => { const b = e.target.closest("[data-card]"); if (b) cardSheet(cards[Number(b.dataset.card)], me); };
    paintMinis(box, cards, me).catch(() => {});
  } };
}
function cardSheet(card, me) {
  const box = openSheet(cardWords(card), `<div class="card-box"><div class="card-wait"></div></div><p class="plain-links"><a href="#player-${Number(card.p.id)}">See ${esc(card.p.name)}'s season</a></p>`);
  box.classList.add("card-sheet"); box.querySelector("a").onclick = () => box.close();
  showCard(box.querySelector(".card-box"), card, me).catch((err) => say(err.message));
}
