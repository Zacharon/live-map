import { openAccount, accountRequest } from "../lib/impact-engine/account.js";
import { loadPlaceWatches } from "../alerts/place-watch.js";
import { hasProfile, unlock } from "../lib/impact-engine/vault.js";
import { pairing } from "../lib/impact-engine/connector.js";
import { calendar, profile } from "../lib/impact-engine/index.js";
import { feeds, readFeed } from "../lib/feeds/index.js";

export function setupVault(change, localFires, viewImpact) {
  const $ = (id) => document.getElementById(id);
  const local = location.hostname === "127.0.0.1" || location.hostname === "localhost";
  const path = "/api/ingest/personal-context";
  let watchPoint = null;
  let action,
    session,
    pair,
    proposal,
    epoch = 0,
    busy = false,
    timer;
  const say = (text) => {
    $("message").textContent = text;
  };
  function run(task) {
    return async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      try {
        say("");
        await task(event);
      } catch (err) {
        say(err instanceof TypeError ? "Check profile fields and local connection." : err.message);
      } finally {
        busy = false;
      }
    };
  }
  function assetRow(parent, label, remove) {
    const row = document.createElement("div"),
      btn = document.createElement("button");
    row.className = "row asset";
    row.textContent = label;
    btn.textContent = "Remove";
    btn.onclick = run(remove);
    row.append(btn);
    $(parent).append(row);
  }
  function render() {
    const { profile: raw, keys, receipts } = session.value,
      p = profile(raw);
    $("vaultTitle").textContent = session.value.name || "My profile";
    $("revision").textContent = session.guest
      ? "Temporary · this tab only"
      : "Encrypted · revision " + receipts.at(-1).revision;
    $("backup").hidden =
      $("backupHelp").hidden =
      $("byok").closest("details").hidden =
        !local || !!session.guest;
    $("lock").textContent = session.guest ? "Clear guest profile" : local ? "Lock & hide" : "Sign out";
    $("hours").value = p.lookahead;
    $("assets").replaceChildren();
    $("keys").replaceChildren();
    for (const group of ["zones", "flights", "dependencies", "notices"]) {
      p[group].forEach((item, i) =>
        assetRow(
          "assets",
          [
            item.name || item.title,
            item.entity,
            item.from,
            item.to,
            item.radius && item.radius + " km",
            item.start && new Date(item.start).toLocaleString(),
          ]
            .filter(Boolean)
            .join(" · "),
          () =>
            save((v) => {
              v.profile[group].splice(i, 1);
            }, "remove " + group),
        ),
      );
    }
    for (const name of Object.keys(keys))
      assetRow("keys", name, () =>
        save((v) => {
          delete v.keys[name];
        }, "remove key"),
      );
    $("useKey").hidden = !local || !keys.FIRMS;
    $("bridge").hidden = !local || !!session.guest;
    change(p);
    if (watchPoint) {
      const form = document.querySelector('[data-add="zones"]');
      form.closest("details").open = true;
      form.elements.lon.value = watchPoint[0].toFixed(5);
      form.elements.lat.value = watchPoint[1].toFixed(5);
      form.elements.radius.value = 100;
      watchPoint = null;
      form.elements.name.focus();
      form.scrollIntoView({ block: "center" });
    }
  }
  async function save(edit, operation) {
    const owner = session;
    const next = owner.value;
    next.profile = profile(next.profile);
    edit(next);
    next.profile = profile(next.profile);
    const receipt = await owner.save(next, operation);
    if (session !== owner) return;
    render();
    say(
      (session.guest ? "Updated in this tab" : local ? "Saved locally" : "Saved to your account") +
        " · revision " +
        receipt.revision,
    );
  }
  function discard() {
    proposal = null;
    $("proposed").textContent = "";
    $("accept").hidden = $("cancel").hidden = true;
    if (pair)
      fetch(path, { method: "DELETE", headers: pair.headers }).catch(() => {
        /* expires on server */
      });
    pair = null;
    $("code").textContent = "";
    $("receive").hidden = true;
  }
  function lock() {
    watchPoint = null;
    epoch++;
    session = null;
    discard();
    clearTimeout(timer);
    $("settings").hidden = true;
    $("unlock").hidden = true;
    $("vaultTitle").textContent = "My profile";
    $("vault")
      .querySelectorAll("form")
      .forEach((f) => f.reset());
    $("upload").value = "";
    $("assets").replaceChildren();
    $("keys").replaceChildren();
    $("revision").textContent = "";
    $("profile").textContent = local ? "My profile" : "Sign in";
    change(null);
    localFires([]);
    say("Locked.");
    if ($("vault").open) {
      if (local) $("profile").click();
      else {
        $("vaultTitle").textContent = "Sign in";
        $("account").hidden = false;
      }
    }
  }
  if (!local) {
    $("backup").hidden =
      $("backupHelp").hidden =
      $("byok").closest("details").hidden =
      $("bridge").hidden =
        true;
    $("lock").textContent = "Sign out";
    $("profile").textContent = "Sign in";
  }
  $("lock").onclick = local
    ? lock
    : run(async () => {
        const guest = session?.guest;
        lock();
        if (guest) {
          $("vault").close();
          return;
        }
        $("profile").textContent = "Sign in";
        try {
          await accountRequest("logout", {});
          $("vault").close();
        } catch {
          say("Hidden on this page. Sign-out could not be confirmed. Reopen your account to retry.");
        }
      });
  $("guest").onclick = $("guestLocal").onclick = () => {
    if (busy || session) return;
    epoch++;
    let data = profile(),
      revision = 0;
    session = {
      guest: true,
      get value() {
        return { name: "Guest profile", profile: structuredClone(data), keys: {}, receipts: [{ revision }] };
      },
      async save(next) {
        data = profile(next.profile);
        return { revision: ++revision };
      },
    };
    $("account").hidden = $("unlock").hidden = true;
    $("unlock").reset();
    $("settings").hidden = false;
    $("profile").textContent = "Guest profile";
    $("vault").scrollTop = 0;
    render();
    say("These details stay in memory. Reloading or closing this tab clears them.");
  };
  async function hosted(generation) {
    $("account").hidden = false;
    $("signInOptions").replaceChildren();
    $("vaultTitle").textContent = "Optional sign-in";
    say("Checking sign-in options…");
    try {
      const owner = await openAccount();
      if (generation !== epoch) return;
      if (owner.options) {
        say(owner.options.length ? "" : "Sign-in is not configured on this site. Guest search is available.");
        for (const [id, label] of owner.options) {
          const button = document.createElement("button");
          button.textContent = "Continue with " + label;
          button.onclick = run(async () => {
            const { url } = await accountRequest("login", { provider: id });
            if (generation === epoch) location.assign(url);
          });
          $("signInOptions").append(button);
        }
        return;
      }
      session = owner;
      $("account").hidden = true;
      $("settings").hidden = false;
      $("profile").textContent = "My account";
      timer = setTimeout(lock, 15 * 60000);
      render();
      say("Signed in. Changes are saved to your account.");
    } catch {
      say("Sign-in unavailable. Guest search is available.");
    }
  }
  window.addEventListener("pagehide", lock);
  function configure(mode) {
    action = mode;
    const create = mode === "create",
      restore = mode === "restore";
    $("unlock").reset();
    $("unlock").hidden = false;
    $("nameField").hidden = $("profileName").disabled = !create;
    $("confirmField").hidden = $("confirmPass").disabled = !create;
    $("restoreField").hidden = $("restoreFile").disabled = !restore;
    $("restoreFile").required = restore;
    $("pass").autocomplete = create ? "new-password" : "current-password";
    $("switchProfile").hidden = mode === "unlock";
    $("switchProfile").textContent = create ? "Restore from backup" : "Create a new profile";
    $("submitProfile").textContent = create
      ? "Create profile"
      : restore
        ? "Restore profile"
        : "Unlock profile";
    $("vaultTitle").textContent = create
      ? "Create your profile"
      : restore
        ? "Restore your profile"
        : "Welcome back";
    $("profileHelp").textContent = create
      ? "Track places, flights and services you rely on. No email or cloud account required."
      : restore
        ? "Select your encrypted .livemap file and enter its original passphrase."
        : "Unlock your saved places, flights and services for 15 minutes.";
    if ($("vault").open) $(create ? "profileName" : "pass").focus();
  }
  $("switchProfile").onclick = () => {
    if (!busy) {
      say("");
      configure(action === "create" ? "restore" : "create");
    }
  };
  $("profile").onclick = async () => {
    if (!$("vault").open) $("vault").showModal();
    if (session) return;
    const generation = ++epoch;
    $("unlock").hidden = true;
    if (!local) return hosted(generation);
    say("Checking this browser…");
    try {
      const exists = await hasProfile();
      if (generation !== epoch) return;
      say("");
      configure(exists ? "unlock" : "create");
    } catch {
      say("Private storage unavailable. Use HTTPS or localhost and allow site data, then reopen My profile.");
    }
  };
  $("dismiss").onclick = () => $("vault").close();
  $("vault").onclose = () => {
    watchPoint = null;
    $("unlock").reset();
    $("key").value = "";
    if (!session) epoch++;
  };
  $("viewImpact").onclick = () => {
    $("vault").close();
    viewImpact();
  };
  if (!local && ["#profile", "#signin-failed"].includes(location.hash)) {
    const failed = location.hash === "#signin-failed";
    history.replaceState(null, "", location.pathname);
    if (failed) {
      $("vault").showModal();
      $("account").hidden = false;
      say("Sign-in was cancelled or failed. Close this panel to try again.");
    } else $("profile").click();
  }
  $("backup").onclick = run(async () => {
    const owner = session;
    const content = await owner.backup();
    if (session !== owner) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
    link.download = "private-profile.livemap";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    say("Encrypted backup prepared. Keep the file and passphrase separate.");
  });
  $("unlock").onsubmit = run(async () => {
    const generation = epoch,
      pass = $("pass").value,
      file = $("restoreFile").files[0];
    if (action === "create" && pass !== $("confirmPass").value) {
      $("confirmPass").focus();
      throw Error("Passphrases do not match. Try again.");
    }
    if (action === "restore" && (!file || file.size > 4000000))
      throw Error("Select a .livemap backup under 4 MB.");
    $("pass").value = $("confirmPass").value = "";
    say("Opening encrypted profile…");
    if (!local) return;
    const owner = await unlock(pass, {
      action,
      name: $("profileName").value,
      backup: file && (await file.text()),
    });
    if (generation !== epoch) return;
    session = owner;
    $("settings").hidden = false;
    $("unlock").hidden = true;
    $("profile").textContent = "Profile open";
    timer = setTimeout(lock, 15 * 60 * 1000);
    render();
    say(
      action === "create"
        ? "Profile created. Add a place or service below."
        : "Unlocked for 15 minutes. Lock to hide your data.",
    );
    $("vault").scrollTop = 0;
  });
  for (const form of document.querySelectorAll("[data-add]"))
    form.onsubmit = run(async () => {
      const row = Object.fromEntries(new FormData(form)),
        group = form.dataset.add;
      if (group === "zones") {
        row.point = [Number(row.lon), Number(row.lat)];
        row.radius = Number(row.radius);
      }
      if (group === "flights") {
        row.start = Date.parse(row.start);
        row.end = Date.parse(row.end);
      }
      await save((v) => v.profile[group].push(row), "add " + group);
      form.reset();
    });
  $("look").onsubmit = run(() =>
    save((v) => {
      v.profile.lookahead = Number($("hours").value);
    }, "flight window"),
  );
  $("byok").onsubmit = run(async () => {
    if (!local || session?.guest) return;
    const key = $("key").value.trim();
    $("key").value = "";
    if (!key || key.length > 2048) throw Error("Check the key length.");
    await save((v) => {
      v.keys[$("provider").value] = key;
    }, "save key");
  });
  $("useKey").onclick = run(async () => {
    const owner = session;
    const result = await readFeed({ ...feeds.extra, url: "/api/impact-firms" }, "", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: owner.value.keys.FIRMS }),
    });
    if (session === owner) {
      localFires(result.events);
      say("FIRMS returned " + result.events.length + " detections.");
    }
  });
  function preview(data) {
    if (!session) return;
    proposal = data;
    $("proposed").textContent = JSON.stringify(data, null, 2);
    $("accept").hidden = $("cancel").hidden = false;
  }
  $("importWatches").onclick = run(() => {
    discard();
    const zones = loadPlaceWatches().map(({ name, lat, lon, radiusKm }) => ({
      name,
      point: [lon, lat],
      radius: radiusKm,
    }));
    if (!zones.length) throw Error("No places saved on the Watch map in this browser.");
    preview(profile({ zones }));
    say("Review " + zones.length + " saved places. Select Save additions to copy them.");
  });
  $("upload").onchange = run(async () => {
    discard();
    const file = $("upload").files[0];
    $("upload").value = "";
    if (!file || file.size > 256000) throw Error("Choose a file up to 256 KB.");
    const input = await file.text();
    try {
      preview(file.name.toLowerCase().endsWith(".ics") ? calendar(input) : profile(JSON.parse(input)));
    } catch (err) {
      throw Error(err instanceof SyntaxError ? "Invalid JSON." : err.message);
    }
  });
  $("pair").onclick = run(async () => {
    discard();
    if (!local || session?.guest) return;
    const next = await pairing();
    const res = await fetch(path, { method: "PUT", headers: next.headers });
    if (!res.ok) throw Error("Local pairing unavailable.");
    if (!session) return;
    pair = next;
    $("code").textContent = "Private pairing code · 5 min · keep secret\n" + pair.code;
    $("receive").hidden = $("cancel").hidden = false;
  });
  $("receive").onclick = run(async () => {
    const active = pair,
      res = await fetch(path, { headers: active.headers });
    if (!res.ok) throw Error("Pair again. The inbox expired or is unavailable.");
    const { message } = await res.json();
    if (!message) throw Error("No proposal yet.");
    preview(await active.decode(message));
  });
  $("cancel").onclick = discard;
  $("accept").onclick = run(async () => {
    if (!proposal) return;
    await save((v) => {
      for (const group of ["zones", "flights", "dependencies", "notices"]) {
        const rows = [...v.profile[group], ...proposal[group]];
        v.profile[group] = [...new Map(rows.map((r) => [JSON.stringify(r), r])).values()];
      }
    }, "import additions");
    discard();
  });
  return function watch(point) {
    if (busy) return;
    watchPoint = point;
    if (session) {
      $("profile").click();
      render();
    } else {
      // Start a temporary watch without requiring authentication or saving a profile.
      $("vault").showModal();
      $("guest").click();
    }
  };
}
