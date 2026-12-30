// Inviting friends: a link that shows a picture when it's shared, and a picture with a QR code to post. Uses the helpers in app.js, shell.js and lights.js.
const joinLink = (id) => `${location.hostname.endsWith("github.io") ? "https://heavehoops.app" : location.origin}/join/${id}`;

// The QR code maker is only fetched when someone opens an invite.
const loadQr = () => window.qrcode ? Promise.resolve() : new Promise((yes, no) => { document.head.append(Object.assign(document.createElement("script"), { src: "qrcode.js?v=2.0.4", onload: yes, onerror: no })); });

// A tall picture, the size of an Instagram story or a TikTok. The top and bottom stay clear, since those apps put buttons there.
async function drawInvite(canvas, league, colors) {
  await Promise.all([loadQr(), Promise.race([Promise.all(["800 90px", "600 34px"].map((f) => document.fonts.load(`${f} 'Mona Sans'`))), new Promise((r) => setTimeout(r, 4000))]).catch(() => {})]);
  const w = 1080, h = 1920, c = canvas.getContext("2d"), pale = lit(colors[0]);
  Object.assign(canvas, { width: w, height: h });
  c.fillStyle = "#07080d"; c.fillRect(0, 0, w, h);
  for (const [x, color, way] of [[-60, colors[0], 1], [w + 60, colors[1], -1]]) {
    const g = c.createLinearGradient(x, 0, x + way * 640, 1300), r = c.createRadialGradient(x, 0, 0, x, 0, 1200);
    g.addColorStop(0, glow(color) + "e6"); g.addColorStop(1, glow(color) + "00"); r.addColorStop(0, glow(color) + "c0"); r.addColorStop(1, glow(color) + "00");
    c.fillStyle = g; c.beginPath(); c.moveTo(x, -140); c.lineTo(x + way * 380, 1500); c.lineTo(x + way * 1060, 1080); c.closePath(); c.fill();
    c.fillStyle = r; c.fillRect(0, 0, w, 1200);
  }
  const font = (weight, size, wide = "normal") => { c.font = `${weight} ${size}px 'Mona Sans', Arial`; if ("fontStretch" in c) c.fontStretch = wide; };
  const put = (text, y, color = "#fff") => { c.fillStyle = color; c.fillText(text, w / 2, y); };
  c.textAlign = "center";
  font(700, 46); put("You're invited to", 330, "#ced3e1");
  // The league's name, as big as fits on two lines.
  let size = 132, lines;
  do {
    size -= 6; font(800, size, "expanded"); lines = [""];
    for (const word of league.name.trim().split(/\s+/)) { const longer = `${lines.at(-1)} ${word}`.trim(); if (lines.at(-1) && c.measureText(longer).width > 940) lines.push(word); else lines[lines.length - 1] = longer; }
  } while (size > 48 && (lines.length > 2 || lines.some((x) => c.measureText(x).width > 940)));
  const top = 512 - (lines.length - 1) * size * 0.54 + size * 0.36; // centered between the line above and the one below
  lines.forEach((x, i) => put(x, top + i * size * 1.08));
  font(600, 40); put(league.mode === "takeover" ? "March college basketball fantasy" : "College basketball fantasy", 712, "#ced3e1");

  const code = qrcode(0, "M"); code.addData(joinLink(league.id)); code.make();
  const n = code.getModuleCount(), dot = Math.floor(600 / (n + 8)), side = dot * (n + 8), x0 = (w - side) / 2, y0 = 776;
  c.fillStyle = "#fff"; c.beginPath(); c.roundRect(x0, y0, side, side, 40); c.fill();
  c.fillStyle = "#07080d";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) c.fillRect(x0 + (x + 4) * dot, y0 + (y + 4) * dot, dot, dot);
  font(800, 60); put("Scan to join", y0 + side + 92, pale);
  font(800, 58, "expanded"); put("Heave", 1552);
  font(600, 36); put("heavehoops.app \u2022 Free to play", 1610, "#ced3e1");
}

async function inviteSheet(league, team) {
  const link = joinLink(league.id), bg = hex(team?.color) || HEAVE_LIGHTS[1], trim = hex(team?.accent), other = trim && farApart(bg, trim) && brightness(trim) > 40 ? trim : farApart(bg, HEAVE_LIGHTS[0]) ? HEAVE_LIGHTS[0] : HEAVE_LIGHTS[1];
  const box = openSheet("Invite friends", `<h2>Invite friends</h2><div class="invite"><div class="poster"><p class="dim">Making your picture</p></div><div>
    <p>Send the link, or let someone next to you scan the code.</p>
    <div class="linkbox"><span>${esc(link.replace(/^https?:\/\//, ""))}</span></div>
    <p class="ways">${navigator.share ? `<button type="button" id="send">Share link</button>` : ""}<button type="button" id="copy"${navigator.share ? ` class="plain"` : ""}>Copy link</button><button type="button" id="save-invite" class="plain" disabled>Save picture</button></p>
    <p class="dim">For Instagram or TikTok, save the picture and post it. In an Instagram story, add a link sticker with your link so people can tap it.</p></div></div>`);
  const on = (id, fn) => { const b = box.querySelector(id); if (b) b.onclick = () => fn(b); };
  on("#copy", async (b) => { try { await navigator.clipboard.writeText(link); b.textContent = "Link copied"; } catch { prompt("Copy this invite link", link); } });
  // One link and a few words. The picture comes from the link itself.
  on("#send", (b) => navigator.share({ title: `Join ${league.name} on Heave`, text: `Join my college basketball fantasy league, ${league.name}.`, url: link }).catch((err) => { if (err.name !== "AbortError") b.textContent = "Copy the link instead"; }));
  const canvas = document.createElement("canvas"), save = box.querySelector("#save-invite"), poster = box.querySelector(".poster");
  try {
    await drawInvite(canvas, league, [bg, other]);
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", `Invite to ${league.name} with a QR code that opens the league.`);
    poster.replaceChildren(canvas);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
    const file = new File([blob], "heave-invite.png", { type: "image/png" }), can = matchMedia("(pointer:coarse)").matches && !!navigator.canShare?.({ files: [file] });
    if (can) save.textContent = "Share picture"; // on phones, the share menu can save it or send it straight to an app
    save.disabled = false;
    save.onclick = () => {
      if (can) return navigator.share({ files: [file], text: `Join ${league.name} on Heave: ${link}` }).catch((err) => { if (err.name !== "AbortError") save.textContent = "Copy the link instead"; });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: file.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  } catch { poster.innerHTML = `<p class="dim">The picture didn't load. The link still works.</p>`; }
}
