const endpoint = "/api/sunrise";
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function nextStart(value) {
  const [hours, minutes] = value.split(":").map(Number);
  const now = new Date();
  const day = now.getDate();
  const today = new Date(now.getFullYear(), now.getMonth(), day, hours, minutes);
  const next = today > now ? today : new Date(now.getFullYear(), now.getMonth(), day + 1, hours, minutes);
  return next.getTime() / 1000;
}

async function measureButtons(actions, buttons) {
  if (!("ResizeObserver" in window) || !Intl.Segmenter) return;
  await document.fonts.ready;
  const { measureNaturalWidth, prepareWithSegments } = await import("./pretext.js");
  const widths = new Map();
  const measure = () => {
    const visible = buttons.filter((button) => !button.hidden);
    const gap = parseFloat(getComputedStyle(actions).columnGap);
    let required = gap * Math.max(0, visible.length - 1);
    for (const button of visible) {
      const style = getComputedStyle(button);
      const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const spacing = parseFloat(style.letterSpacing) || 0;
      const label = button.textContent.trim();
      const key = JSON.stringify([label, font, spacing]);
      if (!widths.has(key)) {
        const prepared = prepareWithSegments(label, font, { letterSpacing: spacing });
        if (widths.size >= 16) widths.clear();
        widths.set(key, measureNaturalWidth(prepared));
      }
      required += widths.get(key) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      const icon = button.querySelector("img");
      if (icon) required += icon.width + parseFloat(style.columnGap);
    }
    actions.classList.toggle("sunrise-stacked", Math.ceil(required) + 2 > actions.clientWidth);
  };
  new ResizeObserver(measure).observe(actions);
  new MutationObserver(measure).observe(actions, {
    attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true,
  });
  measure();
}

export function setupSunrise(api, effectChanged) {
  const form = document.getElementById("sunrise-form");
  const status = document.getElementById("sunrise-status");
  const input = document.getElementById("sunrise-time");
  const submit = document.getElementById("set-sunrise");
  const cancel = document.getElementById("cancel-sunrise");
  const error = document.getElementById("sunrise-error");
  const daylight = document.getElementById("daylight-effects");
  const daylightStatus = document.getElementById("daylight-status");
  const daylightError = document.getElementById("daylight-error");
  const sunriseButton = document.getElementById("play-sunrise");
  const sunsetButton = document.getElementById("play-sunset");
  const stopEffect = document.getElementById("stop-daylight");
  let current = null;
  let reading = false;
  let sending = false;
  let revision = 0;

  void measureButtons(form.querySelector(".sunrise-actions"), [submit, cancel]).catch(() => {});

  void measureButtons(daylight.querySelector(".sunrise-actions"), [sunriseButton, sunsetButton]).catch(() => {});

  function updateEffect(next, timedSunrise) {
    const effect = next?.effect;
    const active = effect?.state === "running";
    const mode = effect?.kind === "sunset" ? "Sunset" : "Sunrise to sunset";
    const labels = {
      idle: "",
      running: `${mode} in progress`,
      complete: `${mode} complete`,
      canceled: `${mode} stopped`,
      error: effect?.message,
    };
    const unavailable = next ? "Update and restart the local relay to use these effects." : "Lamplight relay unavailable.";
    const label = effect ? labels[effect.state] : unavailable;
    if (daylightStatus.textContent !== label) daylightStatus.textContent = label;
    const restoreFocus = document.activeElement === stopEffect;
    sunriseButton.disabled = sunsetButton.disabled = !effect || active || timedSunrise;
    stopEffect.hidden = !active;
    if (restoreFocus && !active && effect && !timedSunrise) {
      (effect.kind === "sunset" ? sunsetButton : sunriseButton).focus();
    }
  }

  function update(next) {
    const wasPlaying = current?.effect?.state === "running";
    const running = next?.state === "running";
    const scheduled = next?.state === "scheduled";
    if (scheduled && next.at !== current?.at) {
      const start = new Date(next.at * 1000);
      input.value = [start.getHours(), start.getMinutes()]
        .map((value) => String(value).padStart(2, "0")).join(":");
    }
    current = next;
    const labels = {
      idle: "No timer set",
      scheduled: scheduled ? `Starts ${dateTime.format(next.at * 1000)}` : "",
      running: "Sunrise in progress",
      complete: "Sunrise complete",
      canceled: "Sunrise canceled",
      error: next?.message,
    };
    const label = labels[next?.state] || "Timer unavailable. Check the Lamplight relay.";
    if (status.textContent !== label) status.textContent = label;
    const submitLabel = scheduled ? "Update timer" : "Set timer";
    if (submit.textContent !== submitLabel) submit.textContent = submitLabel;
    input.disabled = submit.disabled = !next || running;
    cancel.hidden = !(running || scheduled);
    const cancelLabel = running ? "Stop sunrise" : "Cancel timer";
    if (cancel.textContent !== cancelLabel) cancel.textContent = cancelLabel;
    updateEffect(next, running);
    if (wasPlaying !== (next?.effect?.state === "running")) effectChanged();
  }

  async function refresh() {
    if (reading || sending) return;
    reading = true;
    const started = revision;
    try {
      const next = await api(endpoint);
      if (started === revision) update(next);
    } catch {
      if (started === revision) update(null);
    } finally {
      reading = false;
    }
  }

  async function command(body, button) {
    if (sending) return;
    sending = true;
    revision += 1;
    const controls = daylight.contains(button) ? daylight : form;
    const notice = controls === daylight ? daylightError : error;
    notice.hidden = true;
    controls.setAttribute("aria-busy", "true");
    try {
      const restoreFocus = document.activeElement === button;
      update(await api(endpoint, body));
      if (restoreFocus && cancel.hidden && button === cancel && !submit.disabled) submit.focus();
      if (restoreFocus && body.play && !stopEffect.hidden) stopEffect.focus();
    } catch (failure) {
      notice.textContent = failure.message;
      notice.hidden = false;
    } finally {
      sending = false;
      controls.removeAttribute("aria-busy");
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void command({ at: nextStart(input.value) }, submit);
  });
  cancel.addEventListener("click", () => { void command({ cancel: true }, cancel); });
  sunriseButton.addEventListener("click", () => { void command({ play: "sunrise" }, sunriseButton); });
  sunsetButton.addEventListener("click", () => { void command({ play: "sunset" }, sunsetButton); });
  stopEffect.addEventListener("click", () => { void command({ stopEffect: true }, stopEffect); });
  void refresh();
  return {
    refresh,
    isRunning: () => current?.state === "running",
    isEffectRunning: () => current?.effect?.state === "running",
  };
}
