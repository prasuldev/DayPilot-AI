function instant(value) {
  const date = new Date(value);
  // Date silently advances skipped local times during spring-forward.
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  if (!Number.isFinite(date.getTime()) || local.toISOString().slice(0, 16) !== value.slice(0, 16)) {
    throw new Error("Choose a time that exists in your local time zone.");
  }
  return date.toISOString();
}

export function planRequest(data) {
  const ends = data.getAll("end");
  return {
    windows: data.getAll("start").map((value, i) => ({
      start: instant(value), end: instant(ends[i]),
    })),
    break_minutes: Number(data.get("break")),
    use_calendar: data.has("use_calendar"),
  };
}

export function planSource(plan) {
  if (!plan) return "";
  return plan.calendar_checked === true
    ? "Primary Google Calendar checked when this plan was built."
    : "Manual plan · Calendar not checked.";
}

export function slotTime(slot) {
  const start = new Date(slot.start);
  const end = new Date(slot.end);
  const time = { hour: "numeric", minute: "2-digit" };
  // An hour of work can start and finish at the same wall time when clocks fall back.
  if (start.getTimezoneOffset() !== end.getTimezoneOffset()) time.timeZoneName = "shortOffset";
  const day = { year: "numeric", month: "short", day: "numeric" };
  const from = start.toLocaleString([], { ...day, ...time });
  const until = start.toDateString() === end.toDateString()
    ? end.toLocaleTimeString([], time) : end.toLocaleString([], { ...day, ...time });
  return from + " – " + until;
}

export function setupPlanning(api, submit, reload) {
  const el = (id) => document.getElementById(id);
  const form = el("plan");
  const windows = el("plan-windows");
  const add = el("add-window");
  const build = el("build-plan");
  const manual = el("manual-plan");
  const message = el("plan-error");
  el("plan-zone").textContent = "Local time · " + Intl.DateTimeFormat().resolvedOptions().timeZone;

  function clearWarning() {
    message.textContent = "";
    manual.hidden = true;
  }
  form.addEventListener("input", clearWarning);
  add.onclick = () => {
    clearWarning();
    const row = windows.firstElementChild.cloneNode(true);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "subtle";
    remove.textContent = "Remove window";
    remove.onclick = () => {
      row.remove();
      add.disabled = false;
      clearWarning();
      add.focus();
    };
    row.lastElementChild.replaceWith(remove);
    for (const input of row.querySelectorAll("input")) input.value = "";
    windows.append(row);
    add.disabled = windows.childElementCount >= 12;
    row.querySelector("input").focus();
  };
  manual.onclick = () => {
    form.elements.use_calendar.checked = false;
    form.requestSubmit(build);
  };
  let version = 0;
  submit("plan", async (data) => {
    const current = version;
    clearWarning();
    try {
      const payload = planRequest(data);
      build.textContent = payload.use_calendar ? "Checking Calendar…" : "Building…";
      await api("/plans", "POST", payload);
    } catch (error) {
      if (current !== version) return;
      message.textContent = error.message;
      if (data.has("use_calendar") && [403, 409, 429, 503].includes(error.status)) {
        if (error.status === 409) message.textContent = "Connect Google under Reminders or build a manual plan.";
        message.textContent += " No new plan was saved.";
        manual.hidden = false;
      }
      message.scrollIntoView({ block: "nearest" });
      return;
    } finally {
      build.textContent = "Build plan";
    }
    if (current === version) {
      await reload();
      if (current === version) el("plan-source").scrollIntoView({ block: "center" });
    }
  });
  return function resetPlanning() {
    version++;
    clearWarning();
    form.reset();
    windows.replaceChildren(windows.firstElementChild);
    add.disabled = false;
    el("plan-source").textContent = "";
    el("slots").removeAttribute("data-empty");
  };
}
