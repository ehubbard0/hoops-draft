// Who is hurt: the tags beside names, and the box where Heave's admins mark players by hand. Uses the helpers in app.js, shell.js and auth.js.
// Players who missed their team's last two games are tagged Inactive without anyone marking them.
// The lists are short, so every page shares one copy. They come from supabase/injuries.sql.
const HURT = { out: ["Out", "Not expected to play"], questionable: ["Questionable", "Might not play"] };
const hurt = { list: new Map(), inactive: new Set(), at: 0, asking: null };
function loadHurt() {
  hurt.asking ||= Promise.allSettled([ // no tags is better than no page
    q(sb.from("injuries_now").select("*")).then((rows) => { hurt.list = new Map(rows.map((x) => [Number(x.player_id), x])); }),
    q(sb.rpc("inactive_players")).then((ids) => { hurt.inactive = new Set(ids); }),
  ])
    .then(() => { hurt.at = Date.now(); hurt.asking = null; });
  return hurt.asking;
}
// The first page waits a moment for the list. After that it's refreshed in the background.
async function hurtReady() {
  if (Date.now() - hurt.at < 6e4) return;
  const first = !hurt.at, asked = loadHurt();
  if (first) await Promise.race([asked, new Promise((done) => setTimeout(done, 1500))]);
}
const hurtNow = (id) => hurt.list.get(Number(id));
const isInactive = (id) => hurt.inactive.has(Number(id)); // the same rule IR uses
const hurtTag = (id) => { const kind = hurtNow(id)?.status || (isInactive(id) ? "inactive" : ""), [name, means] = HURT[kind] || ["Inactive", "Missed their team's last two games"]; return kind ? ` <em class="hurt is-${kind}" title="${means}">${name}</em>` : ""; };
// The tag with what's wrong and when we heard, for a player's own page or sheet.
const hurtLine = (id) => { const x = hurtNow(id); return x ? `<p class="hurt-line">${hurtTag(id)} ${x.note ? `${esc(x.note)}. ` : ""}<span>Updated ${new Date(x.marked_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></p>` : isInactive(id) ? `<p class="hurt-line">${hurtTag(id)} <span>Missed their team's last two games</span></p>` : ""; };

// Marking players by hand. Fills `box` with a search and everyone marked now. The database only lets admins save.
async function injuryDesk(box) {
  await loadHurt();
  const ids = [...hurt.list.keys()], marked = ids.length ? await q(sb.from("players").select("id, name, team, position, jersey").in("id", ids).order("name")) : [], colors = await teamColors(marked);
  if (!box.isConnected) return;
  const row = (p, look, button) => `<li><button type="button" data-hurt="${Number(p.id)}">${badge(p, look)}<span><b>${esc(p.name)}</b>${hurtTag(p.id)}<small>${schoolSpot(p)}</small>${hurtNow(p.id)?.note ? `<small>${esc(hurtNow(p.id).note)}</small>` : ""}</span><i>${button}</i></button></li>`;
  box.innerHTML = `<h2>Injuries</h2><p class="dim">Everyone on Heave sees these tags. A tag comes off by itself once the player is back in a game.</p>
  <input type="search" placeholder="Search players or schools" aria-label="Search for a player to mark hurt" autocomplete="off"><ul class="hurt-list" data-found></ul>
  <h3>Marked now</h3>${marked.length ? `<ul class="hurt-list">${marked.map((p) => row(p, colors, "Change")).join("")}</ul>` : `<p class="dim">Nobody is marked hurt.</p>`}`;
  const seek = box.querySelector("input"), found = box.querySelector("[data-found]"), known = new Map(marked.map((p) => [Number(p.id), p]));
  let asked = 0, wait;
  seek.oninput = () => {
    clearTimeout(wait);
    const turn = ++asked, text = seek.value.replace(/[\\"%*]/g, " ").trim();
    if (text.length < 2) { found.innerHTML = ""; return; }
    wait = setTimeout(async () => {
      try {
        const list = await q(sb.from("players").select("id, name, team, position, jersey").or(`name.ilike."%${text}%",team.ilike."%${text}%"`).order("fp_avg", { ascending: false }).order("id").limit(8)), look = await teamColors(list);
        if (turn !== asked) return;
        for (const p of list) known.set(Number(p.id), p);
        found.innerHTML = list.map((p) => row(p, look, hurtNow(p.id) ? "Change" : "Mark")).join("") || `<li class="dim">No players match.</li>`;
      } catch (err) { say(err.message); }
    }, 250);
  };
  box.onclick = (e) => {
    const b = e.target.closest("[data-hurt]");
    if (b) markSheet(known.get(Number(b.dataset.hurt)), () => injuryDesk(box).catch((err) => say(err.message)));
  };
}
function markSheet(p, done) {
  const now = hurtNow(p.id);
  const box = openSheet(p.name, `<h2>${esc(p.name)}</h2><p class="dim">${schoolSpot(p)}</p><form id="mark">${Object.entries(HURT).map(([k, [name, means]]) => `<label class="choice"><input type="radio" name="status" value="${k}"${now?.status === k ? " checked" : ""} required><span>${name}<small>${means}</small></span></label>`).join("")}
  <label class="mark-note">What's wrong? <small>You can leave this empty. Everyone can read it.</small><input name="note" maxlength="80" placeholder="Ankle, back in January" value="${esc(now?.note)}" autocomplete="off"></label><p class="note bad" role="alert" hidden></p><div class="sheet-buttons"><button>Save</button>${now ? `<button type="button" class="plain" id="healthy">Remove the tag</button>` : ""}</div></form>`);
  const save = async (status, note) => {
    const bad = box.querySelector(".note.bad"), buttons = box.querySelectorAll(".sheet-buttons button");
    buttons.forEach((b) => (b.disabled = true));
    try { await q(sb.rpc("set_injury", { p_player: Number(p.id), p_status: status, p_note: note })); box.close(); done(); }
    catch (err) { bad.textContent = err.message; bad.hidden = false; buttons.forEach((b) => (b.disabled = false)); }
  };
  $("mark").onsubmit = (e) => { e.preventDefault(); const v = new FormData($("mark")); save(v.get("status"), v.get("note")); };
  if (now) $("healthy").onclick = () => save(null, "");
}
