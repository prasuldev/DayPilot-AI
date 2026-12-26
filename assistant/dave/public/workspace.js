import { setupChat } from "./chat.js";
import { setupConnections } from "./connections.js?v=voice4";
import { buildAgenda } from "./overview.js";
import { setupSettings } from "./settings.js";
import { devicePreferences } from "./preferences.js?v=voice3";
import { voiceLaunch, showVoiceCheck } from "./voice-check.js?v=voice4";
import { planSource, setupPlanning, slotTime } from "./planning.js";
import { readStartup } from "./startup.js";

const byId = (id) => document.getElementById(id);
const notice = byId("notice");
let workspaceVersion = 0;
let workspaceID, savedNotes = [];
const voiceEntry = voiceLaunch(location);
const preferences = devicePreferences({freeOnEntry:!!voiceEntry});
const connections = setupConnections(api, run, submit, preferences, voiceEntry === "talk");
const chat = setupChat(api, run, preferences, connections);
const settings = setupSettings(api, preferences, chat, connections);
const resetPlanning = setupPlanning(api, submit, load);

async function api(path, method = "GET", data, signal) {
  const headers = data ? { "Content-Type": "application/json" } : {};
  if (workspaceID && path !== "/workspace" && !path.startsWith("/auth/")) {
    headers["X-Dave-Workspace"] = workspaceID;
  }
  const response = await fetch("." + path, {
    method, signal,
    headers,
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(typeof result?.detail === "string" ? result.detail : "Dave could not complete that request.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function run(action) {
  return async (...args) => {
    notice.textContent = "";
    try {
      await action(...args);
    } catch (error) {
      notice.textContent = error.message;
    }
  };
}

function submit(id, handler) {
  byId(id).addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const button = event.submitter;
    if (button) button.disabled = true;
    void run(async () => {
      try {
        await handler(data, button);
      } finally {
        if (button) button.disabled = false;
      }
    })();
  });
}

function items(id, records, describe, action) {
  byId(id).replaceChildren(...records.map((record) => {
    const item = document.createElement("li");
    const title = document.createElement("span");
    if (record.title) {
      title.textContent = record.title;
      const small = document.createElement("small");
      small.textContent = describe(record);
      title.append(small);
    } else title.textContent = describe(record);
    if (id === "tasks") item.dataset.status = record.status;
    item.append(title);
    if (id === "reminders" && !record.calendar_alert && Date.parse(record.due_at) > Date.now()) {
      const alert = document.createElement("button");
      alert.type = "button";
      alert.className = "subtle";
      alert.textContent = "Add Calendar alert";
      alert.onclick = () => {
        const version = workspaceVersion;
        connections.review("Add a Google Calendar alert?",
          record.title + "\n" + localTime(record.due_at) +
          "\n\nGoogle will receive the reminder title and time. It will add a private five-minute event, marked free, with a popup at the start. No guests or invitation emails. Manage or remove the event separately in Google Calendar.",
          async () => {
            if (version !== workspaceVersion || alert.disabled) return;
            alert.disabled = true;
            try {
              await api("/reminders/" + record.id + "/calendar-alert", "POST");
              if (version !== workspaceVersion) return;
              await load();
              notice.textContent = "Calendar alert added. Allow notifications in Google Calendar to see the popup.";
            } finally { alert.disabled = false; }
          }, null, "Add Calendar alert");
      };
      item.append(alert);
    }
    if (action) {
      const button = document.createElement("button");
      button.textContent = action.label(record);
      button.addEventListener("click", run(async () => {
        await action.execute(record);
        await load();
      }));
      item.append(button);
    }
    return item;
  }));
}

function localTime(value) {
  return new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function showNotes(rows) {
  savedNotes = rows;
  items("memories", rows, (memory) => memory.text, {
    label: () => "Forget",
    execute: (memory) => api(`/memories/${memory.id}`, "DELETE"),
  });
  byId("older-memories").hidden = !rows.length || rows.length % 100 !== 0;
}
byId("older-memories").onclick = run(async () => {
  const button = byId("older-memories"), current = savedNotes;
  if (!current.length || button.disabled) return;
  button.disabled = true;
  try {
    const rows = await api("/memories?before=" + current.at(-1).id);
    if (current !== savedNotes) return;
    showNotes([...current, ...rows]);
    if (rows.length < 100) button.hidden = true;
  } finally { button.disabled = false; }
});

let schedule = [];
function displayToday() {
  const now = new Date();
  byId("day-date").textContent = now.toLocaleDateString(undefined, {weekday:"long",month:"long",day:"numeric"});
  byId("greeting").textContent = now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  const upcoming = schedule.filter(item => item.until > now).slice(0, 3);
  byId("agenda").hidden = !upcoming.length;
  byId("agenda-list").replaceChildren(...upcoming.map(item => {
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.dataset.tool = item.tool;
    const time = document.createElement("time");
    time.dateTime = item.at.toISOString();
    const today = item.at.toDateString() === now.toDateString();
    time.textContent = item.at <= now ? "Now" : item.at.toLocaleString([], {
      ...(!today && {month:"short",day:"numeric"}),hour:"numeric",minute:"2-digit"
    });
    const title = document.createElement("span");
    title.textContent = item.title;
    const label = document.createElement("small");
    label.textContent = item.tool === "reminder" ? "Reminder" : "Daily plan";
    row.append(time, title, label);
    li.append(row);
    return li;
  }));
}

function overview(data, plan) {
  schedule = buildAgenda(data.tasks, data.reminders, plan?.slots);
  displayToday();
}

async function load(initialConfig) {
  const version = workspaceVersion;
  let data;
  try {
    data = initialConfig instanceof Promise ? await initialRead("/workspace") : await api("/workspace");
    if (version !== workspaceVersion) return;
  } catch (error) {
    if (version !== workspaceVersion) return;
    if (error.status !== 401) throw error;
    if (initialConfig instanceof Promise) await initialConfig;
    byId("workspace").hidden = true;
    byId("auth-shell").hidden = false;
    workspaceVersion += 1;
    workspaceID = undefined;
    savedNotes = [];
    resetPlanning();
    chat.reset();
    settings.clear();
    connections.stop();
    schedule = [];
    byId("notifications").removeAttribute("data-due");
    for (const id of ["account", "initial", "profile-name", "agenda-list", "open-count", "slot-count", "reminder-count", "tasks", "memories", "reminders", "slots", "due", "unscheduled", "counts"]) {
      byId(id).replaceChildren();
    }
    byId("admin").hidden = true;
    document.querySelector('[data-panel="admin"]').hidden = true;
    return;
  }

  const switched = !byId("workspace").hidden && byId("account").textContent !== data.email;
  if (switched) {
    workspaceVersion++;
    chat.reset();
    connections.stop();
    resetPlanning();
    settings.clear();
  }
  const entering = byId("workspace").hidden || switched;
  byId("auth-shell").hidden = true;
  byId("workspace").hidden = false;
  byId("account").textContent = data.email;
  workspaceID = data.workspace_id;
  if (entering) {
    for (const button of document.querySelectorAll("[data-free-prompt]")) {
      button.dataset.standardPrompt ??= button.dataset.prompt;
      button.dataset.standardLabel ??= button.lastChild.textContent;
      button.dataset.prompt = data.free_account ? button.dataset.freePrompt : button.dataset.standardPrompt;
      button.lastChild.textContent = data.free_account ? button.dataset.freeLabel : button.dataset.standardLabel;
    }
  }
  settings.load(data, entering);
  items("tasks", data.tasks, (task) => `${task.minutes} min · ${task.priority} priority · ${task.status}`, {
    label: (task) => task.status === "pending" ? "Complete" : "Reopen",
    execute: (task) => api(`/tasks/${task.id}`, "PATCH", { status: task.status === "pending" ? "completed" : "pending" }),
  });
  showNotes(data.memories);
  items("reminders", data.reminders.filter((record) => !record.acknowledged), (record) => {
    const info = record.delivery;
    const state = {accepted:"accepted by provider", queued:"queued", sending:"sending",
      failed_or_unknown:"delivery unconfirmed", skipped:"skipped"}[info?.status];
    return localTime(record.due_at) + (record.calendar_alert ? " · Added to Google Calendar" : "")
      + (state ? " · " + (info.channel === "sms" ? "SMS" : "Email") + " " + state : "");
  }, {
    label: () => "Acknowledge",
    execute: (record) => api(`/reminders/${record.id}/acknowledge`, "POST"),
  });
  const plan = data.plans[0];
  byId("plan-source").textContent = planSource(plan);
  const slots = byId("slots");
  const missing = plan?.unscheduled_task_ids.length ?? 0;
  const summary = `${missing} ${missing === 1 ? "task" : "tasks"} did not fit.`;
  if (plan && !plan.slots.length) {
    slots.dataset.empty = missing
      ? summary + " Try a longer window or add another one."
      : "There were no pending tasks when this plan was built.";
  } else slots.removeAttribute("data-empty");
  overview(data, plan);
  byId("open-count").textContent = data.open_count;
  byId("reminder-count").textContent = data.reminder_count;
  byId("slot-count").textContent = plan?.slots.length ?? 0;
  items("slots", plan?.slots ?? [], slotTime);
  byId("unscheduled").textContent = plan?.slots.length && missing ? summary : "";
  await Promise.all([showDue(), loadAdmin(), connections.load(), entering ? chat.refreshSidebar() : undefined]);
}

document.addEventListener("refresh-tools", run(load));
async function showDue() {
  if (byId("workspace").hidden) return;
  const version = workspaceVersion;
  const due = await api("/reminders/due");
  if (version !== workspaceVersion || byId("workspace").hidden) return;
  byId("notifications").toggleAttribute("data-due", !!due.length);
  byId("notifications").setAttribute("aria-label", due.length ? `${due.length} reminders due` : "Open reminders");
  connections.alarm(due);
  byId("due").textContent = due.length ? `Due now: ${due.map((item) => item.title).join(", ")}` : "";
}

async function loadAdmin() {
  byId("admin").hidden = true;
    document.querySelector('[data-panel="admin"]').hidden = true;
  try {
    const counts = await api("/admin/analytics");
    const elements = Object.entries(counts).flatMap(([label, value]) => {
      const term = document.createElement("dt");
      const count = document.createElement("dd");
      term.textContent = label.replaceAll("_"," ");
      count.textContent = value;
      return [term, count];
    });
    byId("counts").replaceChildren(...elements);
    byId("admin").hidden = false;
    document.querySelector('[data-panel="admin"]').hidden = false;
  } catch (error) {
    if (error.status !== 403) throw error;
  }
}

for (const card of document.querySelectorAll("[data-open]")) {
  const target = document.querySelector('[data-panel="' + card.dataset.open + '"]');
  card.prepend(target.querySelector("svg").cloneNode(true));
  card.onclick = () => target.click();
}
function revealPassword(show) {
  byId("password").type = show ? "text" : "password";
  byId("reveal").setAttribute("aria-pressed", String(show));
  byId("reveal").setAttribute("aria-label", show ? "Hide password" : "Show password");
}
byId("reveal").onclick = () => revealPassword(byId("password").type === "password");
let registering = false;
let inviteRequired = false;
let publicRegistration = false;
function setRegistration(enabled) {
  registering = enabled;
  revealPassword(false);
  byId("password").placeholder = enabled ? "At least 12 characters" : "Enter your password";
  byId("auth-intro").textContent = enabled ? "Set up your personal workspace." : "Sign in to your Dave workspace.";
  if (enabled && publicRegistration) {
    byId("auth-intro").textContent = "Free browser voice, planning and built-in tools. Save your password. Free accounts don’t include cloud AI or email recovery.";
  }
  byId("switch-copy").textContent = enabled ? "Already have an account?" : "New to Dave?";
  byId("forgot").hidden = enabled;
  const form = byId("auth");
  const invite = form.elements.invite_code;
  invite.required = enabled && inviteRequired;
  invite.disabled = byId("invite-label").hidden = !invite.required;
  invite.value = form.elements.password.value = "";
  form.elements.password.autocomplete = enabled ? "new-password" : "current-password";
  byId("auth-title").textContent = enabled ? "Create your Dave account" : "Welcome back";
  byId("auth-submit").textContent = enabled ? "Create account" : "Sign in";
  byId("auth-switch").textContent = enabled ? "Back to sign in" : "Create account";
  notice.textContent = "";
}
let resetToken = new URLSearchParams(location.hash.slice(1)).get("reset");
if (resetToken) history.replaceState(null, "", location.pathname + location.search);

function showRecovery() {
  notice.textContent = "";
  const form = byId("recovery");
  const change = Boolean(resetToken);
  byId("auth").elements.password.value = "";
  byId("auth").hidden = true;
  byId("auth-shell").hidden = form.hidden = false;
  byId("recovery-email").hidden = form.elements.email.disabled = change;
  form.elements.email.value = byId("auth").elements.email.value;
  byId("recovery-new").hidden = form.elements.password.disabled = !change;
  byId("recovery-repeat").hidden = form.elements.confirm.disabled = !change;
  byId("recovery-submit").textContent = change ? "Save new password" : "Send reset link";
  byId("recovery-help").textContent = change
    ? "Changing your password signs you out on all devices."
    : "Enter your account email to request a link valid for 15 minutes. Email recovery isn’t available for free accounts.";
  (change ? form.elements.password : form.elements.email).focus();
}
function returnToLogin() {
  resetToken = null;
  byId("recovery").reset();
  byId("recovery").hidden = true;
  byId("auth").hidden = false;
  setRegistration(false);
}
byId("forgot").onclick = showRecovery;
byId("recovery-back").onclick = returnToLogin;
submit("recovery", async data => {
  const back = byId("recovery-back");
  back.disabled = true;
  try {
    if (!resetToken) {
      await api("/auth/forgot-password", "POST", {email:data.get("email")});
      byId("recovery-help").textContent = "If the account exists, check your inbox and spam folder for a reset link.";
      return;
    }
    if (data.get("password") !== data.get("confirm")) throw new Error("Passwords do not match.");
    await api("/auth/reset-password", "POST", {token:resetToken, password:data.get("password")});
    returnToLogin();
    notice.textContent = "Password updated. Sign in with your new password.";
  } finally {
    back.disabled = false;
  }
});
byId("auth-switch").onclick = () => setRegistration(!registering);
submit("auth", async (data) => {
  const action = registering ? "register" : "login";
  byId("auth-switch").disabled = true;
  try {
    await api(`/auth/${action}`, "POST", Object.fromEntries(data));
  } finally {
    revealPassword(false);
    byId("auth-switch").disabled = false;
    byId("auth").elements.password.value = "";
    byId("auth").elements.invite_code.value = "";
  }
  await load();
});

byId("logout").addEventListener("click", run(async () => {
  byId("settings").close();
  connections.stop();
  await api("/auth/logout", "POST");
  setRegistration(false);
  for (const form of document.forms) form.reset();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  await load();
}));

submit("task", async (data) => {
  await api("/tasks", "POST", { ...Object.fromEntries(data), minutes: Number(data.get("minutes")) });
  byId("task").reset();
  await load();
});

submit("memory", async (data) => {
  await api("/memories", "POST", Object.fromEntries(data));
  byId("memory").reset();
  await load();
  notice.textContent = "Saved to your memory.";
});

submit("reminder", async (data) => {
  await api("/reminders", "POST", {
    title: data.get("title"), due_at: new Date(data.get("due_at")).toISOString(),
  });
  byId("reminder").reset();
  await load();
});

const theme = byId("theme");
function applyTheme(value) {
  theme.value = value;
  if (value === "System") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value.toLowerCase();
}

try {
  const savedTheme = localStorage.getItem("dave-workspace-theme");
  if (["System", "Light", "Dark"].includes(savedTheme)) applyTheme(savedTheme);
} catch {
  applyTheme("System");
}

theme.addEventListener("change", () => {
  applyTheme(theme.value);
  try { localStorage.setItem("dave-workspace-theme", theme.value); } catch {}
});

byId("toggle-theme").onclick = () => {
  const dark = theme.value === "Dark" || (theme.value === "System" && matchMedia("(prefers-color-scheme: dark)").matches);
  theme.value = dark ? "Light" : "Dark";
  theme.dispatchEvent(new Event("change"));
};
window.setInterval(() => {
  if (!document.hidden && !byId("workspace").hidden && !byId("agenda-list").contains(document.activeElement)) displayToday();
}, 60000);

const startup = byId("startup");
const initialRead = path => readStartup(path, api, () => {
  byId("startup-message").textContent = "Dave is waking up. Reconnecting…";
});
byId("reload-workspace").onclick = () => location.reload();
async function start() {
  if (voiceEntry === "check") await showVoiceCheck();
  const config = initialRead("/preview/config").then(settings => {
    inviteRequired = settings.invite_required;
    publicRegistration = settings.public_registration === true;
    if (registering) setRegistration(true);
    byId("auth-preview").hidden = !settings.temporary_storage;
    byId("temporary-preview").hidden = !settings.temporary_storage;
  });
  if (resetToken) { showRecovery(); await config; }
  else {
    const results = await Promise.allSettled([config, load(config)]);
    const failure = results.find(item => item.status === "rejected");
    if (failure) throw failure.reason;
  }
}
start().then(() => {
  startup.hidden = true;
}).catch(error => {
  if (!byId("workspace").hidden || !byId("auth-shell").hidden) {
    startup.hidden = true;
    notice.textContent = error.message + " Refresh to try again.";
    return;
  }
  byId("startup-message").textContent = "Dave couldn’t open your workspace. Check your connection and try again.";
  byId("reload-workspace").hidden = false;
});
async function checkSessionAndReminders() {
  const version = workspaceVersion;
  try {
    await showDue();
  } catch (error) {
    if (error.status === 401 && version === workspaceVersion) await run(load)();
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void checkSessionAndReminders();
});
window.setInterval(() => { if (!document.hidden || connections.armed()) void checkSessionAndReminders(); }, 15000);
