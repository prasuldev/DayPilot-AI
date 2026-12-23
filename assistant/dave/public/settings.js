import { profileLabel } from "./overview.js";
import { normalize, speeds } from "./preferences.js";

const el = id => document.getElementById(id);
const aliases = {
  general: "theme dark light colors violet blue teal rose amber shortcuts font text accessibility",
  personalization: "name answer style profile custom instructions language memory",
  voice: "audio microphone mic speaker sound voice speech rate speed soft delivery volume read aloud",
  notifications: "reminder delivery alarm email sms sound campaigns marketing",
  apps: "connections integrations google gmail calendar twilio whatsapp calls phone ai provider model gpt chatgpt openai claude anthropic muse meta gemini grok groq deepseek mistral ollama openrouter",
  data: "privacy export download history delete forget memory reset",
  security: "sign out logout sessions devices verification phone",
  account: "email profile name sign out logout timezone",
};

export function matchesCategory(category, label, query) {
  const index = [category, label, aliases[category]].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => index.includes(word));
}

export function setupSettings(api, preferences, chat, connections) {
  const dialog = el("settings"), feedback = el("settings-status");
  const search = el("find-setting"), mobile = el("settings-mobile");
  const buttons = Array.from(el("settings-nav").querySelectorAll("button"));
  const profileForm = el("profile-form"), fields = profileForm.elements;
  const notifications = el("preferences"), original = notifications.parentNode;
  const anchor = notifications.nextSibling;
  const memory = el("question").elements.memory;
  const accents = dialog.querySelectorAll("[name=accent]");
  let email = "", profile, version = 0, page = "", sessionRequest = 0;

  function applyDevice() {
    const values = preferences.get();
    const root = document.documentElement;
    root.dataset.accent = values.accent;
    root.dataset.messageSize = values.size;
    root.toggleAttribute("data-reduce-motion", values.motion);
    for (const accent of accents) accent.checked = accent.value === values.accent;
    for (const key of ["size", "delivery", "speed", "volume", "locale"]) {
      el("setting-" + key).value = values[key];
    }
    for (const key of ["motion", "enter", "suggestMemory", "toolsOnly"]) el("setting-" + key).checked = values[key];
    el("volume-value").value = values.volume + "%";
    el("speed-value").value = (values.speed / 100).toFixed(2) + "×";
    el("voice-audio").volume = values.volume / 100;
  }

  function update(values) {
    feedback.textContent = preferences.update(values) ? "" : "Browser storage is unavailable. Changes apply to this session.";
    applyDevice();
  }
  for (const accent of accents) accent.onchange = () => update({accent: accent.value});
  for (const key of ["size", "motion", "enter", "delivery", "speed", "volume", "locale", "suggestMemory", "toolsOnly"]) {
    const input = el("setting-" + key);
    input.oninput = () => {
      if (key === "delivery") {
        update({delivery: input.value, speed: speeds[input.value]});
        connections.refreshDelivery();
        return;
      }
      const value = input.type === "checkbox" ? input.checked : input.type === "range" ? input.valueAsNumber : input.value;
      update({[key]: value});
      if (key === "toolsOnly") {
        connections.applyMode();
        describeProvider();
      }
    };
  }
  el("setting-memory").onchange = () => {
    memory.checked = el("setting-memory").checked;
    memory.dispatchEvent(new Event("change", {bubbles:true}));
  };

  function showIdentity() {
    const fallback = profileLabel(email);
    const name = profile.display_name || fallback.name;
    const initials = profile.display_name
      ? name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase()
      : fallback.initials;
    el("settings-email").textContent = email;
    el("settings-name").textContent = el("profile-name").textContent = name;
    el("settings-avatar").textContent = el("initial").textContent = initials;
  }
  function populateProfile() {
    for (const key of ["display_name", "style", "language", "instructions"]) fields[key].value = profile[key];
    fields.enabled.checked = profile.enabled;
  }
  function load(data, entering) {
    if (entering) {
      version++;
      email = data.email;
      preferences.load(email);
      applyDevice();
      connections.loadVoice();
    }
    profile = data.profile;
    showIdentity();
  }
  function clear() {
    version++;
    sessionRequest++;
    dialog.close();
    email = "";
    profile = null;
    profileForm.reset();
    notifications.reset();
    preferences.load(null);
    applyDevice();
    for (const id of ["settings-email", "settings-name", "settings-avatar", "session-info", "settings-status"]) {
      el(id).textContent = "";
    }
    search.value = "";
  }

  async function countSessions() {
    const request = ++sessionRequest;
    el("revoke-others").disabled = true;
    el("session-info").textContent = "Checking sessions…";
    try {
      const {active} = await api("/account/sessions");
      if (request !== sessionRequest) return;
      el("session-info").textContent = active === 1 ? "Only this session is active." : active + " sessions, including this one.";
      el("revoke-others").disabled = active <= 1;
    } catch (error) {
      if (request === sessionRequest) el("session-info").textContent = error.message;
    }
  }

  const choice = el("ai-choice"), use = el("ai-use"), detail = el("ai-detail");
  function describeProvider() {
    const item = connections.providers().find(p => p.id === choice.value);
    const active = item?.id === preferences.get().provider && !preferences.get().toolsOnly;
    use.disabled = !item?.configured || active;
    use.textContent = active && item?.configured ? "Selected" : "Use provider";
    if (!item) {
      detail.textContent = "Provider list unavailable. Reload Dave to check the server.";
    } else if (!item.configured) {
      const setup = item.id === "ollama" ? "Run Ollama on Dave’s server and set " : "Ask the server owner to set ";
      detail.textContent = setup + item.variables.join(", ") + ". Keep API keys out of chat.";
    } else {
      const scope = item.id === "openai" ? "Supports web search. Realtime voice is separate." :
        item.id === "ollama" ? "Runs on Dave’s server. Browser speech may use another service." :
        item.id === "openrouter" ? "OpenRouter forwards questions to the server’s chosen model host." :
        "Uses browser voice and optional Wikipedia lookup.";
      detail.textContent = "Configured on the server. Access and credits are unverified. " + scope;
    }
  }
  function populateProviders() {
    const items = connections.providers();
    choice.replaceChildren(...items.map(item => new Option(
      item.label + (item.configured ? "" : " · Setup needed"), item.id)));
    choice.value = preferences.get().provider;
    describeProvider();
  }
  choice.onchange = describeProvider;
  use.onclick = () => {
    const item = connections.providers().find(p => p.id === choice.value);
    if (!item?.configured || use.disabled) return;
    memory.checked = el("setting-memory").checked = false;
    el("question").elements.search.checked = false;
    update({provider: item.id, toolsOnly:false});
    connections.applyMode();
    describeProvider();
    if (!feedback.textContent) feedback.textContent = item.label + " selected on this device. No question was sent.";
  };
  function select(key) {
    if (page === "voice" && key !== page) connections.leaveVoiceSettings();
    page = key;
    sessionRequest++;
    feedback.textContent = "";
    el("settings-empty").hidden = Boolean(key);
    el("settings-title").textContent = "Search settings";
    for (const button of buttons) {
      const id = button.dataset.category;
      el("settings-" + id).hidden = id !== key;
      button.setAttribute("aria-current", id === key ? "page" : "false");
      if (id === key) el("settings-title").textContent = button.textContent;
    }
    el("settings-scroll").scrollTop = 0;
    mobile.value = key;
    if (key === "apps") populateProviders();
    if (key === "security") void countSessions();
  }
  function filter(preferred) {
    const matches = buttons.filter(button => {
      const id = button.dataset.category;
      const labels = Array.from(el("settings-" + id).querySelectorAll(".setting-row, label, button"))
        .map(row => row.textContent).join(" ");
      button.hidden = !matchesCategory(id, button.textContent + " " + labels, search.value);
      return !button.hidden;
    });
    mobile.replaceChildren(...matches.map(button => new Option(button.textContent, button.dataset.category)));
    mobile.disabled = !matches.length;
    const active = matches.find(button => button.dataset.category === preferred) || matches[0];
    select(active?.dataset.category || "");
  }
  for (const button of buttons) button.onclick = () => select(button.dataset.category);
  mobile.onchange = () => select(mobile.value);
  search.oninput = () => filter();
  search.onkeydown = event => {
    if (event.key === "Escape" && search.value) {
      event.preventDefault();
      search.value = "";
      filter(page);
    }
    if (event.key === "Enter" && page) el("settings-title").focus();
  };
  function openSettings(category) {
    if (!profile) return;
    search.value = "";
    populateProfile();
    el("setting-memory").checked = memory.checked;
    el("settings-zone").textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
    el("settings-delivery").append(notifications);
    filter(category);
    dialog.showModal();
    el("settings-title").focus();
  }
  el("settings-open").onclick = () => openSettings("general");
  el("ai-picker").onclick = () => openSettings("apps");
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    sessionRequest++;
    connections.resetNotifications();
    original.insertBefore(notifications, anchor);
    profileForm.reset();
    search.value = "";
  });

  for (const button of dialog.querySelectorAll("[data-manage]")) {
    button.onclick = () => {
      const target = button.dataset.manage;
      dialog.close();
      chat.panel(target === "memory" ? "memory" : "reminder");
      const node = el(target);
      const details = node.closest("details");
      if (details) details.open = true;
      const destination = details?.querySelector("summary") || node;
      destination.scrollIntoView({block:"center"});
      destination.focus({preventScroll:true});
    };
  }
  el("find-chat").onclick = () => {
    dialog.close();
    chat.searchChats();
  };
  el("edit-profile").onclick = () => {
    search.value = "";
    filter("personalization");
    fields.display_name.focus();
  };
  function action(button, perform) {
    return async event => {
      event.preventDefault();
      if (button.disabled) return;
      const owner = version, category = page;
      button.disabled = true;
      feedback.textContent = "";
      const current = () => owner === version && email;
      try {
        const message = await perform(current);
        if (current() && page === category && message) feedback.textContent = message;
      } catch (error) {
        if (current()) feedback.textContent = error.message;
      } finally {
        if (button !== el("revoke-others")) button.disabled = false;
        else if (current() && page === "security") void countSessions();
      }
    };
  }
  profileForm.onsubmit = action(profileForm.querySelector("button"), async current => {
    const data = Object.fromEntries(new FormData(profileForm));
    data.enabled = fields.enabled.checked;
    const saved = await api("/account/profile", "PUT", data);
    if (!current()) return;
    profile = saved;
    showIdentity();
    return "Personalization saved.";
  });
  el("revoke-others").onclick = action(el("revoke-others"), async current => {
    if (!window.confirm("Sign out every other Dave session? This session will stay open.")) return;
    await api("/account/sessions/others", "DELETE");
    if (current()) return "Other sessions signed out.";
  });
  el("export-data").onclick = action(el("export-data"), async current => {
    if (!window.confirm("Download a file containing private chats, notes and profile information to this device?")) return;
    const data = await api("/account/export", "POST");
    if (!current() || !dialog.open) return;
    if (data.email !== email) throw new Error("Your signed-in account changed. Refresh Dave.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
    link.download = "dave-workspace-" + new Date().toISOString().slice(0, 10) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return "Export prepared. Check your browser downloads.";
  });
  el("reset-local").onclick = () => {
    if (!window.confirm("Reset appearance, typing and voice settings in this browser?")) return;
    const {toolsOnly, suggestMemory, provider} = preferences.get();
    update({...normalize(), toolsOnly, suggestMemory, provider});
    el("theme").value = "System";
    el("theme").dispatchEvent(new Event("change"));
    const stored = connections.loadVoice(true);
    if (!feedback.textContent) feedback.textContent = stored ? "Browser settings reset." : "Reset for this session only.";
  };
  return {load, clear};
}
