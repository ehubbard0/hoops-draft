// My collection: every card saved to an account, from supabase/collection.sql. Uses card.js and levels.js.
const album = { level: "", school: "", shown: 40 };

// The five levels with how many of each. With `pick`, they're buttons that show one level at a time.
const levelTiles = (cards, pick) => `<ul class="levels">${LEVELS.map(([level, n]) => {
  const inside = `<b>${cards.filter((x) => levelOf(x.game.fp) === level).length}</b><span>${level}<small>${n}+ points</small></span>`;
  return `<li class="lv-${level.toLowerCase()}">${pick ? `<button type="button" data-level="${level}" aria-pressed="${album.level === level}">${inside}</button>` : inside}</li>`;
}).join("")}</ul>`;

// Cards ready to draw. Each keeps the school and number the player had that week.
async function albumCards(rows) {
  const ids = [...new Set(rows.map((x) => Number(x.player_id)))], schools = [...new Set(rows.map((x) => x.school))].map((team) => ({ team }));
  const [colors, looks] = await Promise.all([teamColors(schools), playerLooks(ids), loadFaces(ids)]);
  return rows.map((game) => ({ p: { id: game.player_id, name: game.name, team: game.school, position: game.position, jersey: game.jersey }, look: looks.get(game.player_id), colors, game, by: game.team_name }));
}

async function collectionView(code, me) {
  let rows, link = null, owner = "";
  if (code) {
    const found = await q(sb.rpc("shared_collection", { p_code: code }));
    if (me !== run) return;
    if (!found) { $("app").innerHTML = `<h1 class="small">Collection</h1><section><h2>This link is off</h2><p>Whoever shared it stopped sharing, or part of the link is missing.</p></section>`; return; }
    owner = found.username; rows = found.cards;
  } else [rows, link] = await Promise.all([
    q(sb.from("collected").select("*").order("fp", { ascending: false }).order("game_date", { ascending: false }).limit(1000)),
    q(sb.from("collection_links").select("code").maybeSingle()),
  ]);
  const cards = await albumCards(rows);
  if (me !== run) return;
  Object.assign(album, { level: "", school: "", shown: 40 });
  const schools = [...new Set(cards.map((x) => x.p.team))].sort(), players = new Set(cards.map((x) => x.p.id)).size;
  $("app").innerHTML = `<h1 class="small">${code ? `${esc(owner)}'s collection` : "My collection"}</h1>
  <p class="dim">${cards.length ? `${count(cards.length, "card")} of ${count(players, "player")}, best first.` : code ? "No cards yet." : "Every card you earn is saved here."}</p>
  <div id="tiles"></div>
  ${cards.length ? `${schools.length > 1 ? `<label class="sorter">School <select id="school"><option value="">All schools</option>${schools.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}</select></label>` : ""}<div id="album"></div>`
    : code ? "" : `<section><h2>Your first card is coming</h2><p>Start a player in a week they have a 40 point game, in any of your leagues, and their card shows up here.</p><p>They're yours for good, even if you trade the player or the league ends.</p></section>`}
  ${code ? (user ? "" : `<section><h2>Start your own</h2><p>Draft real college players and earn a card when they go off.</p><div class="ctas"><a class="cta" href="#signup">Start playing</a></div></section>`) : cards.length ? `<section id="sharing"></section>` : ""}`;

  const match = () => cards.map((x, i) => [x, i]).filter(([x]) => (!album.level || levelOf(x.game.fp) === album.level) && (!album.school || x.p.team === album.school));
  const paint = () => {
    $("tiles").innerHTML = levelTiles(cards.filter((x) => !album.school || x.p.team === album.school), cards.length > 0);
    if (!$("album")) return;
    const list = match(), some = list.slice(0, album.shown);
    $("album").innerHTML = `${some.length ? `<div class="minis">${some.map(([x, i]) => miniCard(x, i, `<b>${esc(x.p.name)}</b><small>${weekOf(x.game)}</small>`)).join("")}</div>` : `<p class="dim">No ${album.level} cards${album.school ? ` from ${esc(album.school)}` : ""} yet.</p>`}${list.length > some.length ? `<button type="button" class="plain" id="more">Show more</button>` : ""}`;
    paintMinis($("album"), cards, me).catch(() => {});
    if ($("more")) $("more").onclick = () => { album.shown += 40; paint(); };
  };
  paint();
  $("tiles").onclick = (e) => { const b = e.target.closest("[data-level]"); if (!b) return; const level = b.dataset.level; Object.assign(album, { level: album.level === level ? "" : level, shown: 40 }); paint(); document.querySelector(`[data-level="${level}"]`).focus(); };
  if ($("school")) $("school").onchange = (e) => { Object.assign(album, { school: e.target.value, shown: 40 }); paint(); };
  if ($("album")) $("album").onclick = (e) => { const b = e.target.closest("[data-card]"); if (b) cardSheet(cards[Number(b.dataset.card)], me); };
  if ($("sharing")) sharingBox($("sharing"), link?.code || "");
}

// The link is off until they ask for one.
function sharingBox(box, code) {
  const address = `${location.origin}/#collection/${code}`;
  box.innerHTML = code ? `<h2>Share your collection</h2><p>Anyone with this link can see your username and your cards.</p><p class="link-text">${esc(address)}</p><p class="actions"><button type="button" data-do="copy">${navigator.share ? "Share link" : "Copy link"}</button><button type="button" class="plain" data-do="off">Stop sharing</button></p>`
    : `<h2>Share your collection</h2><p>Make a link to show off your cards. People who open it see your username and your cards, and nothing else.</p><p class="actions"><button type="button" data-do="on">Make a link</button></p>`;
  box.onclick = async (e) => {
    const b = e.target.closest("[data-do]"); if (!b) return;
    if (b.dataset.do === "copy") {
      if (navigator.share) return navigator.share({ title: "My Heave collection", url: address }).catch((err) => { if (err.name !== "AbortError") say("Sharing didn't work here. Copy the link above instead."); });
      try { await navigator.clipboard.writeText(address); b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy link"; }, 2000); } catch { say("Copying didn't work here. Select the link above instead."); }
      return;
    }
    b.disabled = true;
    try { sharingBox(box, (await q(sb.rpc("share_collection", { p_on: b.dataset.do === "on" }))) || ""); } catch (err) { b.disabled = false; say(err.message); }
  };
}

// The box on the Account page: how many cards, and the three best.
async function collectionBox(box, me) {
  const { data, count: total, error } = await sb.from("collected").select("*", { count: "exact" }).order("fp", { ascending: false }).limit(3);
  if (error || me !== run) return;
  const cards = await albumCards(data);
  if (me !== run) return;
  box.innerHTML = `<h2>My collection</h2><p>${total ? `You have ${count(total, "card")}. ${total > 3 ? "These are your best." : ""}` : "Start a player who has a 40 point game, and their card is yours for good."}</p>${cards.length ? `<div class="minis row">${cards.map((x, i) => miniCard(x, i, `<b>${esc(lastName(x.p.name))}</b>`)).join("")}</div>` : ""}<div class="ctas"><a class="btn" href="#collection">Open my collection</a></div>`;
  box.hidden = false;
  box.onclick = (e) => { const b = e.target.closest("[data-card]"); if (b) cardSheet(cards[Number(b.dataset.card)], me); };
  paintMinis(box, cards, me).catch(() => {});
}
