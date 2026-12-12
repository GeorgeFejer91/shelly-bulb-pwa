const byId = id => document.getElementById(id);
const defaults = { name: "Gentle wave", low: 4, high: 64, period: 10, cycles: 3 };
const storageKey = "lamplight.sineProfiles.v1";

function describe(profile) {
  return `${profile.low}–${profile.high}% · ${profile.period} s × ${profile.cycles}`;
}

export function setupProfiles(command) {
  const dialog = byId("profile-dialog");
  const form = byId("profile-form");
  const fields = form.elements;
  const list = byId("profile-list");
  const canvas = byId("wave-preview");
  let saved = [];
  let selected = "";
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "{}");
    if (Array.isArray(data.profiles)) saved = data.profiles.filter(p => p && typeof p.name === "string");
    selected = data.selected;
  } catch { /* A fresh editor also works when storage is unavailable. */ }

  function displayProfiles() {
    list.replaceChildren(new Option("New profile", ""));
    for (const p of saved) list.add(new Option(p.name, p.name));
    list.value = selected || "";
    byId("saved-profiles").hidden = !saved.length;
  }

  function read() {
    return { name: fields.namedItem("name").value.trim(), low: fields.low.valueAsNumber,
      high: fields.high.valueAsNumber, period: fields.period.valueAsNumber, cycles: fields.cycles.valueAsNumber };
  }

  function preview() {
    const p = read();
    fields.high.setCustomValidity(p.high <= p.low ? "Maximum must be greater than minimum." : "");
    fields.namedItem("name").setCustomValidity(p.name ? "" : "Enter a profile name.");
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    byId("profile-duration").textContent = "";
    if (![fields.low, fields.high, fields.period, fields.cycles].every(f => f.validity.valid)) return;
    const total = p.period * p.cycles;
    byId("profile-duration").textContent = `${describe(p)} · ${total} s total`;
    ctx.strokeStyle = "#874a1d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= canvas.width; x += 2) {
      const level = p.low + (p.high - p.low) * (1 - Math.cos(2 * Math.PI * x / canvas.width)) / 2;
      const y = 4 + (canvas.height - 8) * (1 - level / 100);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function load(p) {
    for (const key of Object.keys(defaults)) fields.namedItem(key).value = p[key];
    byId("profile-error").hidden = true;
    byId("profile-notice").textContent = "";
    preview();
  }

  displayProfiles();
  load(saved.find(p => p.name === selected) || defaults);
  list.addEventListener("change", () => load(saved.find(p => p.name === list.value) || defaults));
  byId("edit-profile").addEventListener("click", () => {
    byId("profile-error").hidden = true;
    byId("profile-notice").textContent = "";
    dialog.showModal();
  });
  form.addEventListener("input", () => {
    byId("profile-notice").textContent = "";
    byId("profile-error").hidden = true;
    preview();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const profile = read();
    const error = byId("profile-error");
    error.hidden = true;
    if (event.submitter !== byId("run-profile")) {
      const next = [...saved.filter(p => p.name !== profile.name), profile];
      try {
        localStorage.setItem(storageKey, JSON.stringify({ profiles: next, selected: profile.name }));
        saved = next;
        selected = profile.name;
        displayProfiles();
        byId("profile-notice").textContent = "Profile saved on this device.";
      } catch {
        error.textContent = "This browser could not save the profile. You can still run it.";
        error.hidden = false;
      }
      return;
    }
    try {
      await command(profile);
      dialog.close();
      byId("stop-profile").focus();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    }
  });
  byId("stop-profile").addEventListener("click", async () => {
    const error = byId("sine-error");
    error.hidden = true;
    try {
      await command({ stop: true });
      byId("edit-profile").focus();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    }
  });

  return (status, canRun, busy, demo) => {
    const active = status?.state === "running";
    byId("run-profile").disabled = !canRun || active;
    byId("run-profile").textContent = demo ? "Run on demo" : "Run on lamp";
    byId("edit-profile").hidden = active;
    byId("stop-profile").hidden = !active;
    byId("stop-profile").disabled = busy;
    let message = describe(saved.find(p => p.name === selected) || defaults);
    if (status?.profile) {
      const label = { running: "Playing", complete: "Completed", stopped: "Stopped" }[status.state];
      message = status.message || `${label} · ${status.profile.name} · ${describe(status.profile)}`;
    }
    const node = byId("sine-status");
    if (node.textContent !== message) node.textContent = message;
  };
}
