// Account page. Uses the helpers in app.js and auth.js.
async function accountView(me) {
  const [{ user: u }, profile, teams, ways, admin] = await Promise.all([
    q(sb.auth.getUser()),
    q(sb.from("profiles").select("username").eq("id", user.id).single()),
    q(sb.from("teams").select("id, leagues(name, status)").eq("user_id", user.id)),
    signInWays(),
    checkAdmin(),
  ]);
  if (me !== run) return;
  const has = (provider) => (u.identities || []).some((x) => x.provider === provider);
  const secret = has("email"), linked = Object.keys(WAYS).filter(has);
  const outside = linked.map((k) => WAYS[k][0]).join(" or ");
  const started = teams.filter((t) => t.leagues.status !== "open").length;
  const field = (label, name, type, auto, extra = "") => `<label>${label}<input name="${name}" type="${type}" autocomplete="${auto}" ${extra} required></label>`;
  const note = `<p class="note" role="status" hidden></p>`;
  $("app").innerHTML = `<h1 class="small">Account</h1>
  <section class="who"><span class="avatar" aria-hidden="true">${esc(Array.from(profile.username)[0].toUpperCase())}</span><div><h2>${esc(profile.username)}</h2><p class="dim">${esc(u.email)}</p></div><button class="plain" id="out">Sign out</button></section>
  ${admin ? `<section><h2>Owner</h2><p>See how many people visit and sign up, and review what people have reported.</p><div class="ctas"><a class="btn" href="#owner">Open owner page</a><a class="btn alt" href="#reports">Open reports</a></div></section>` : ""}
  <section id="cards" hidden></section>
  <section id="reminders"></section>
  <section><h2>Username</h2><form id="username" class="stack">${field("Username", "username", "text", "nickname", `maxlength="24" value="${esc(profile.username)}"`)}${note}<button>Save username</button></form></section>
  <section><h2>Email</h2>${secret ? `<form id="email" class="stack">${field("New email", "email", "email", "email")}<p class="dim">We'll send a link to confirm the change. Your email stays the same until then.</p>${note}<button>Change email</button></form>`
    : `<p>You sign in with ${outside} as <b>${esc(u.email)}</b>. To change your email, add a password first.</p>`}</section>
  <section><h2>Password</h2><form id="pass" class="stack">${secret ? field("Current password", "current", "password", "current-password") : `<p class="dim">Add a password so you can also sign in without ${outside}.</p>`}
    ${field("New password (8+ characters)", "password", "password", "new-password", 'minlength="8"')}${note}<button>${secret ? "Change password" : "Add password"}</button></form></section>
  ${Object.entries(WAYS).filter(([k]) => ways.includes(k) || has(k)).map(([k, [name]]) => `<section><h2>${name}</h2><p>${has(k) ? `Connected. You can use Continue with ${name} to sign in.` : `Not connected. Sign out, then choose Continue with ${name} and ${k === "apple" ? `share <b>${esc(u.email)}</b>. If you hide your email, Apple makes a separate account` : `pick <b>${esc(u.email)}</b> to connect it`}.`}</p></section>`).join("")}
  <section><h2>Other devices</h2><p class="dim">Used a shared computer? This signs you out everywhere, including here.</p><button class="plain" id="everywhere">Sign out everywhere</button></section>
  <section class="danger"><h2>Delete account</h2><p>This permanently deletes your account and can't be undone.</p>
    <ul>${started ? `<li>A robot takes over your team in ${started === 1 ? "1 league" : `${started} leagues`} that already started.</li>` : ""}<li>You're removed from leagues that haven't drafted yet.</li><li>Leagues you run pass to another player, or are deleted if nobody else is in them.</li></ul>
    <form id="delete" class="stack"><label>Type DELETE to confirm<input name="sure" autocomplete="off" autocapitalize="characters" required></label>${note}<button>Delete my account</button></form></section>${SAFE_LINKS}`;

  collectionBox($("cards"), me).catch(() => {});
  reminderBox($("reminders"));

  // Each form reports next to its own button.
  const wire = (id, fn) => {
    const form = $(id); if (!form) return;
    const out = form.querySelector(".note"), button = form.querySelector("button");
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); out.hidden = true; button.disabled = true;
      let text, bad = false;
      try { text = await fn(Object.fromEntries(new FormData(form)), form); } catch (err) { text = plainError(err); bad = true; }
      button.disabled = false;
      if (text) { out.textContent = text; out.classList.toggle("bad", bad); out.hidden = false; }
    });
  };
  wire("username", async ({ username }) => {
    await q(sb.rpc("set_username", { p_name: username }));
    document.querySelector(".who h2").textContent = username.trim();
    document.querySelector(".avatar").textContent = Array.from(username.trim())[0].toUpperCase();
    return "Username saved.";
  });
  wire("email", async ({ email }, form) => {
    if (email.trim().toLowerCase() === u.email) return "That's already your email.";
    await q(sb.auth.updateUser({ email: email.trim() }, { emailRedirectTo: location.origin + location.pathname }));
    form.reset();
    return "Check your inbox and spam folder. If links went to both your old and new email, open both.";
  });
  wire("pass", async ({ current, password }, form) => {
    if (secret) {
      const { error } = await sb.auth.signInWithPassword({ email: u.email, password: current });
      if (error) throw error.code === "invalid_credentials" ? new Error("Your current password isn't right.") : error;
    }
    await q(sb.auth.updateUser(secret ? { password, current_password: current } : { password }));
    if (secret) form.reset(); else setTimeout(render, 1500);
    return secret ? "Password changed." : "Password added.";
  });
  wire("delete", async ({ sure }) => {
    if (sure.trim().toUpperCase() !== "DELETE") throw new Error("Type DELETE to confirm.");
    await q(sb.rpc("delete_account"));
    lastPage = "home";
    await sb.auth.signOut({ scope: "local" });
    location.hash = "home";
    setTimeout(() => say("Your account is deleted."), 600);
  });
  $("out").onclick = async () => { await remindersOff().catch(() => {}); await sb.auth.signOut({ scope: "local" }); location.hash = "home"; };
  $("everywhere").onclick = async () => {
    await sb.rpc("drop_push");
    await remindersOff().catch(() => {});
    const { error } = await sb.auth.signOut({ scope: "global" });
    if (error) return say(error.message);
    location.hash = "home";
  };
}
