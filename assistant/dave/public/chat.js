const byId = (id) => document.getElementById(id);

export function setupChat(api, run) {
  const composer = byId("question");
  const prompt = byId("prompt");
  const sendButton = byId("send-message");
  const status = byId("chat-status");
  const messages = byId("chat-messages");
  const sidebarToggle = byId("toggle-sidebar");
  let conversations = [];
  let current = null;
  let turns = [];
  let before = null;
  let pending = null;
  let accountVersion = 0;
  let selectionVersion = 0;

  function toggleSidebar(open) {
    byId("workspace").dataset.sidebar = open ? "open" : "closed";
    sidebarToggle.setAttribute("aria-expanded", String(open));
  }

  const tools = byId("tools-dialog");
  const nav = byId("tools-nav");
  const back = byId("open-tools");
  function panel(key) {
    const selected = key && byId(key).closest("section");
    tools.hidden = back.hidden = !selected;
    byId("chat-scroll").hidden = Boolean(selected);
    for (const button of nav.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.panel === key));
      if (button.dataset.panel === "admin") continue;
      byId(button.dataset.panel).closest("section").hidden = button.dataset.panel !== key;
    }
    tools.classList.toggle("show-admin", key === "admin");
    if (selected) {
      byId("tools-heading").textContent = selected.querySelector("h2").textContent;
      tools.scrollTop = 0;
      toggleSidebar(false);
      document.dispatchEvent(new Event("refresh-tools"));
    }
  }
  nav.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button) panel(button.getAttribute("aria-pressed") === "true" ? null : button.dataset.panel);
  });
  back.onclick = () => panel(null);
  function showList() {
    const filter = byId("chat-search").value.trim().toLowerCase();
    byId("chat-list").replaceChildren(...conversations.filter((item) => item.title.toLowerCase().includes(filter)).map((item) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.title;
      button.title = item.title;
      if (item.id === current) button.setAttribute("aria-current", "true");
      button.addEventListener("click", run(() => open(item.id)));
      li.append(button);
      return li;
    }));
  }

  function message(role, body, sources = [], isError = false) {
    const li = document.createElement("li");
    li.className = `message message-${role}${isError ? " message-error" : ""}`;
    const name = document.createElement("strong");
    name.className = "speaker";
    name.textContent = role === "user" ? "You" : "Dave";
    const content = document.createElement("p");
    content.className = "message-body";
    content.textContent = body;
    li.append(name, content);
    if (sources.length) {
      const links = document.createElement("ul");
      links.className = "citations";
      for (const source of sources) {
        const url = new URL(source.url);
        if (!["https:", "http:"].includes(url.protocol)) continue;
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = url.href;
        link.textContent = source.title;
        item.append(link);
        links.append(item);
      }
      li.append(links);
    }
    if (role === "assistant" && !isError) {
      const actions = document.createElement("div");
      actions.className = "message-tools";
      if (navigator.clipboard?.writeText) {
        const copy = document.createElement("button");
        copy.className = "subtle";
        copy.textContent = "Copy";
        copy.addEventListener("click", run(async () => {
          await navigator.clipboard.writeText(body);
          copy.textContent = "Copied";
        }));
        actions.append(copy);
      }
      if ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window) {
        const speak = document.createElement("button");
        speak.className = "subtle";
        speak.textContent = "Read aloud";
        speak.addEventListener("click", () => {
          if (window.speechSynthesis.speaking) {
            window.speechSynthesis.cancel();
          } else {
            const speech = new SpeechSynthesisUtterance(body);
            if (!document.dispatchEvent(new CustomEvent("dave-voice", {detail: speech, cancelable: true}))) return;
            window.speechSynthesis.speak(speech);
          }
        });
        actions.append(speak);
      }
      li.append(actions);
    }
    return li;
  }

  function showConversation({ scroll = true } = {}) {
    const active = conversations.find((item) => item.id === current);
    const waiting = pending && pending.id === current;
    byId("chat-title").textContent = active?.title || "New chat";
    byId("chat-menu").hidden = !current;
    byId("empty-chat").hidden = Boolean(turns.length || waiting);
    byId("older-messages").hidden = !before;
    messages.replaceChildren(...turns.flatMap((turn) => [
      message("user", turn.prompt),
      message("assistant", turn.answer ?? turn.error ?? "A reply has not been saved.", turn.sources, !turn.answer),
    ]));
    const latest = turns.at(-1);
    if (waiting && !(latest?.prompt === pending.text && !latest.answer && !latest.error)) {
      messages.append(message("user", pending.text), message("assistant", "Waiting for Dave…", [], true));
    }
    if (scroll) {
      const viewport = byId("chat-scroll");
      viewport.scrollTop = viewport.scrollHeight;
    }
    showList();
  }

  async function refreshSidebar(version = accountVersion) {
    const list = await api("/conversations");
    if (version !== accountVersion) return;
    conversations = list;
    showList();
  }

  async function open(id = null) {
    panel(null);
    const version = ++selectionVersion;
    current = id;
    turns = [];
    before = null;
    status.textContent = "";
    byId("chat-menu").open = false;
    toggleSidebar(false);
    showConversation();
    if (!id) return;
    const result = await api(`/conversations/${id}`);
    if (version !== selectionVersion) return;
    turns = result.turns;
    before = result.before;
    showConversation();
  }

  function reset() {
    panel(null);
    accountVersion += 1;
    selectionVersion += 1;
    conversations = [];
    current = null;
    turns = [];
    before = null;
    pending = null;
    status.textContent = "";
    sendButton.disabled = false;
    composer.reset();
    byId("chat-search").value = "";
    byId("chat-menu").open = false;
    for (const id of ["rename-dialog", "delete-dialog"]) byId(id).close();
    toggleSidebar(false);
    showConversation();
  }

  composer.addEventListener("submit", run(async (event) => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(composer);
    const text = data.get("message").trim();
    if (!text) return;

    panel(null);
    const version = accountVersion;
    const selection = selectionVersion;
    let id = current;
    const fresh = !id;
    sendButton.disabled = true;
    pending = { id, text };
    prompt.value = "";
    status.textContent = "";
    showConversation();
    try {
      if (!id) {
        const created = await api("/conversations", "POST");
        if (version !== accountVersion) return;
        id = created.id;
        pending.id = id;
        conversations.unshift(created);
        if (selection === selectionVersion) {
          current = id;
          showConversation();
        }
      }
      const result = await api(`/conversations/${id}/turns`, "POST", {
        message: text, search_web: data.has("search"), include_saved_memory: data.has("memory"),
      });
      if (version !== accountVersion) return;
      if (id === current) {
        const position = turns.findIndex((turn) => turn.id === result.id);
        if (position === -1) turns.push(result);
        else turns[position] = result;
        status.textContent = result.error ?? "";
      }
      const item = conversations.find(entry => entry.id === id);
      if (item) {
        if (fresh) item.title = text.replace(/\s+/g, " ").slice(0,95);
        conversations = [item, ...conversations.filter(entry => entry.id !== id)];
      }
    } catch (error) {
      if (version === accountVersion && (id === current || selection === selectionVersion)) {
        if (!prompt.value) prompt.value = text;
        status.textContent = error.message;
      }
    } finally {
      if (version === accountVersion) {
        pending = null;
        sendButton.disabled = false;
        showConversation();
      }
    }
  }));

  byId("new-chat").addEventListener("click", run(async () => {
    prompt.value = "";
    await open();
    prompt.focus();
  }));
  byId("chat-search").addEventListener("input", showList);
  sidebarToggle.addEventListener("click", () => toggleSidebar(sidebarToggle.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sidebarToggle.getAttribute("aria-expanded") === "true") {
      toggleSidebar(false);
      sidebarToggle.focus();
    }
  });
  prompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!sendButton.disabled) composer.requestSubmit();
    }
  });
  for (const button of document.querySelectorAll("[data-prompt]")) {
    button.addEventListener("click", () => {
      prompt.value = button.dataset.prompt;
      prompt.focus();
    });
  }
  byId("older-messages").addEventListener("click", run(async () => {
    if (!before || !current) return;
    const version = selectionVersion;
    const viewport = byId("chat-scroll");
    const originalHeight = viewport.scrollHeight;
    const result = await api(`/conversations/${current}?before=${before}`);
    if (version !== selectionVersion) return;
    const existing = new Set(turns.map((turn) => turn.id));
    turns = [...result.turns.filter((turn) => !existing.has(turn.id)), ...turns];
    before = result.before;
    showConversation({ scroll: false });
    viewport.scrollTop += viewport.scrollHeight - originalHeight;
  }));
  byId("rename-chat").addEventListener("click", () => {
    byId("rename-form").elements.title.value = byId("chat-title").textContent;
    byId("chat-menu").open = false;
    byId("rename-dialog").showModal();
  });
  byId("delete-chat").addEventListener("click", () => {
    byId("chat-menu").open = false;
    byId("delete-dialog").showModal();
  });
  for (const button of document.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => byId(button.dataset.close).close());
  }
  byId("rename-form").addEventListener("submit", run(async (event) => {
    event.preventDefault();
    if (!current) return;
    const dialog = byId("rename-dialog");
    const form = event.currentTarget;
    await api(`/conversations/${current}`, "PATCH", { title: form.elements.title.value });
    dialog.close();
    await refreshSidebar();
    showConversation({ scroll: false });
  }));
  byId("delete-form").addEventListener("submit", run(async (event) => {
    event.preventDefault();
    if (!current) return;
    const id = current;
    await api(`/conversations/${id}`, "DELETE");
    byId("delete-dialog").close();
    if (id === current) await open();
    await refreshSidebar();
  }));


  return { reset, refreshSidebar };
}
