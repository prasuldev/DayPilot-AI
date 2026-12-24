import {clockReply, command, listReply, normalizeSpeech, reminderDialogue} from "./voice-dialogue.js";
import {memoryIntent, recalledText} from "./memory.js";
import {needsCredits} from "./voice-sample.js";

const byId = (id) => document.getElementById(id);

export function setupChat(api, run, preferences, connections) {
  let reminder = reminderDialogue();
  const composer = byId("question");
  const prompt = byId("prompt");
  const sendButton = byId("send-message");
  const status = byId("chat-status");
  const messages = byId("chat-messages");
  const sidebarToggle = byId("toggle-sidebar");
  const mobileOpener = byId("open-sidebar");
  const searchButton = byId("search-toggle");
  const searchField = byId("chat-search");
  let conversations = [];
  let current = null;
  let turns = [];
  let before = null;
  let pending = null;
  let accountVersion = 0;
  let selectionVersion = 0;

  const smallScreen = matchMedia("(max-width: 760px)");
  let desktopOpen = true;
  function setSearch(open) {
    searchField.hidden = !open;
    searchButton.setAttribute("aria-expanded", String(open));
    byId("chat-history-label").textContent = open ? "Search results" : "Recent chats";
    if (open) searchField.focus();
    else if (searchField.value) {
      searchField.value = "";
      showList();
    }
  }
  function setSidebar(open) {
    const mobile = smallScreen.matches;
    if (!mobile) desktopOpen = open;
    if (!open) setSearch(false);
    byId("workspace").dataset.sidebar = open ? "open" : "closed";
    sidebarToggle.setAttribute("aria-expanded", String(open));
    mobileOpener.setAttribute("aria-expanded", String(open));
    sidebarToggle.title = mobile ? "Close sidebar" : open ? "Collapse sidebar" : "Expand sidebar";
    sidebarToggle.setAttribute("aria-label", sidebarToggle.title);
    byId("chat-sidebar").inert = mobile && !open;
    byId("chat-main").inert = mobile && open;
    if (mobile && open) sidebarToggle.focus();
  }
  function dismissSidebar() {
    if (smallScreen.matches && byId("workspace").dataset.sidebar === "open") {
      setSidebar(false);
      mobileOpener.focus();
    }
  }
  smallScreen.addEventListener("change", () => setSidebar(!smallScreen.matches && desktopOpen));
  setSidebar(!smallScreen.matches);
  mobileOpener.onclick = () => setSidebar(true);
  byId("sidebar-scrim").onclick = dismissSidebar;
  sidebarToggle.onclick = () => {
    if (smallScreen.matches) dismissSidebar();
    else setSidebar(!desktopOpen);
  };

  const tools = byId("tools-dialog");
  const nav = byId("tools-nav");
  const back = byId("open-tools");
  function heading() {
    const selected = !tools.hidden;
    const title = conversations.find(item => item.id === current)?.title;
    byId("chat-title").hidden = selected || !current;
    byId("chat-title").textContent = current ? title || "New chat" : "";
    byId("overview").setAttribute("aria-current", !selected && !current ? "page" : "false");
    byId("chat-menu").hidden = !current || selected;
  }
  function panel(key) {
    connections.stopDictation?.();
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
      dismissSidebar();
      document.dispatchEvent(new Event("refresh-tools"));
    }
    heading();
  }
  byId("overview").onclick = run(() => open());
  byId("notifications").onclick = () => panel("reminder");
  byId("agenda-more").onclick = () => panel("plan");
  byId("agenda-list").onclick = event => {
    const row = event.target.closest("button[data-tool]");
    if (row) panel(row.dataset.tool);
  };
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
      if (item.id === current && tools.hidden) button.setAttribute("aria-current", "true");
      button.addEventListener("click", run(() => open(item.id)));
      li.append(button);
      return li;
    }));
    if (!byId("chat-list").children.length) {
      const empty = document.createElement("li");
      empty.className = "empty-list";
      empty.textContent = filter ? "No matching chats" : "No conversations yet";
      byId("chat-list").append(empty);
    }
  }

  function message(role, body, sources = [], isError = false, topic = null, retryText = null, provider = null) {
    const li = document.createElement("li");
    li.className = `message message-${role}${isError ? " message-error" : ""}`;
    const name = document.createElement("strong");
    name.className = "speaker";
    name.textContent = role === "user" ? "You" : provider ? "Dave · " + provider : "Dave";
    const content = document.createElement("p");
    content.className = "message-body";
    content.textContent = topic ? "I can check Wikipedia. Only the topic below will be sent." : body;
    li.append(name, content);
    if (retryText && !topic) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "subtle lookup-topic";
      retry.textContent = "Edit and retry";
      retry.disabled = Boolean(pending);
      retry.onclick = () => {
        if (pending || !li.isConnected) return;
        if (prompt.value.trim() && prompt.value !== retryText) {
          status.textContent = "Finish or clear your current draft before restoring this question.";
        } else {
          prompt.value = retryText;
          status.textContent = "Review your question, Search web and Memory settings, then press Send.";
        }
        prompt.focus();
      };
      li.append(retry);
      if (needsCredits(body) && !preferences?.get().toolsOnly) {
        const basic = document.createElement("button");
        basic.type = "button";
        basic.className = "subtle lookup-topic";
        basic.textContent = "Use basic tools only";
        basic.onclick = () => {
          if (!li.isConnected || pending) return;
          const input = byId("setting-toolsOnly");
          input.checked = true;
          input.dispatchEvent(new Event("input", {bubbles:true}));
          status.textContent = "Basic tools on. Change this in Settings → Apps. Your question wasn’t resent.";
          showConversation();
        };
        li.append(basic);
      }
    }
    if (topic) {
      const lookup = document.createElement("button");
      lookup.type = "button";
      lookup.className = "subtle lookup-topic";
      lookup.textContent = "Look up “" + topic + "” on Wikipedia";
      lookup.disabled = Boolean(pending);
      lookup.onclick = run(() => sendMessage(null, topic));
      li.append(lookup);
    }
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
    const waiting = pending && pending.id === current;
    heading();
    byId("empty-chat").hidden = Boolean(turns.length || waiting);
    byId("older-messages").hidden = !before;
    messages.replaceChildren(...turns.flatMap((turn) => [
      message("user", turn.prompt),
      message("assistant", turn.answer ?? turn.error ?? "A reply has not been saved.", turn.sources, !turn.answer,
        turn.suggested_topic, turn.error ? turn.prompt : null, turn.provider),
    ]));
    const latest = turns.at(-1);
    if (waiting && !(latest?.prompt === pending.text && !latest.answer && !latest.error)) {
      messages.append(message("user", pending.text), message("assistant", "Waiting for Dave…", [], true));
    }
    if (scroll) {
      const viewport = byId("chat-scroll");
      viewport.scrollTop = byId("empty-chat").hidden ? viewport.scrollHeight : 0;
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
    reminder = reminderDialogue();
    setSearch(false);
    if (composer.dataset.lookup === "wikipedia") {
      composer.elements.search.checked = false;
      composer.elements.search.dispatchEvent(new Event("change"));
    }
    panel(null);
    const version = ++selectionVersion;
    current = id;
    turns = [];
    before = null;
    status.textContent = "";
    byId("chat-menu").open = false;
    dismissSidebar();
    showConversation();
    if (!id) return;
    const result = await api(`/conversations/${id}`);
    if (version !== selectionVersion) return;
    turns = result.turns;
    before = result.before;
    showConversation();
  }

  function reset() {
    reminder = reminderDialogue();
    byId("memory").reset();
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
    setSearch(false);
    byId("chat-menu").open = false;
    for (const id of ["rename-dialog", "delete-dialog"]) byId(id).close();
    dismissSidebar();
    showConversation();
  }

  composer.addEventListener("submit", run(sendMessage));
  async function sendMessage(event, topic = null) {
    event?.preventDefault();
    if (pending) return;
    connections.stopDictation?.();
    const data = new FormData(composer);
    const text = topic ?? data.get("message").trim();
    if (!text) return;
    const wiki = Boolean(topic || (data.has("search") && composer.dataset.lookup === "wikipedia"));
    if (wiki && composer.dataset.lookup === "wikipedia") {
      composer.elements.search.checked = false;
      composer.elements.search.dispatchEvent(new Event("change"));
    }

    panel(null);
    const version = accountVersion;
    const selection = selectionVersion;
    let id = current;
    const fresh = !id;
    sendButton.disabled = true;
    pending = { id, text };
    if (!topic) prompt.value = "";
    status.textContent = "";
    showConversation();
    try {
      // Private actions and lookups never enter saved chats or future AI requests.
      const query = normalizeSpeech(text);
      const mode = preferences?.get() || {};
      const stillHere = () => version === accountVersion && selection === selectionVersion;
      const temporary = (answer, extras = {}) => {
        if (!stillHere()) return;
        turns.push({id: Symbol(), prompt:text, answer, temporary:true, ...extras});
        status.textContent = "This reply is only visible in this tab.";
      };
      const note = !topic && memoryIntent(query, mode.suggestMemory && !text.includes("?"));
      if (note) {
        if (note.prompt) return temporary(note.prompt);
        if ("topic" in note) return temporary(recalledText(await api("/memories/recall", "POST", {topic:note.topic})));
        const draft = byId("memory").elements.text;
        if (draft.value.trim() && draft.value !== note.body.text) {
          prompt.value = text;
          status.textContent = "Save or discard your existing memory draft first.";
          return;
        }
        draft.value = note.body.text;
        panel("memory");
        draft.focus();
        return;
      }
      if (!topic) {
        const action = reminder(query) || command(query);
        if (action?.prompt) return temporary(action.prompt.replace("Say review", "Type review"));
        if (action?.path) {
          const name = action.path === "/tasks" ? "task" : "reminder";
          connections.review("Save this " + name + "?", action.label, async () => {
            if (!stillHere()) return;
            await api(action.path, "POST", action.body);
            if (!stillHere()) return;
            status.textContent = name === "task" ? "Task saved." : "Reminder saved.";
            document.dispatchEvent(new Event("refresh-tools"));
          }, () => {
            if (stillHere()) status.textContent = "Cancelled. Nothing was saved.";
          }, "Save " + name);
          return;
        }
        const list = action?.list;
        const clock = clockReply(query);
        if (list || clock) {
          const answer = clock || listReply(list, await api("/workspace"));
          return temporary(answer);
        }
      }
      if (mode.toolsOnly) {
        const previous = turns.at(-1);
        const history = !wiki && previous?.basic && previous.answer
          ? [[previous.prompt.slice(0, 2000), previous.answer.slice(0, 2000)]] : [];
        const result = await api("/intelligence/ask", "POST", {
          message:text, tools_only:true, lookup_wikipedia:wiki, history,
        });
        return temporary(result.answer, {basic:!wiki, sources:result.sources});
      }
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
        message: text, search_web: !wiki && data.has("search"), include_saved_memory: !wiki && data.has("memory"),
        lookup_wikipedia: wiki, provider: mode.provider || "openai",
      });
      if (version !== accountVersion) return;
      if (id === current) {
        const position = turns.findIndex((turn) => turn.id === result.id);
        if (position === -1) turns.push(result);
        else turns[position] = result;
        // The response already displays the provider's error and any recovery action.
        status.textContent = "";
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
  }

  byId("new-chat").addEventListener("click", run(async () => {
    prompt.value = "";
    await open();
    prompt.focus();
  }));
  searchField.addEventListener("input", showList);
  searchButton.onclick = () => {
    if (!smallScreen.matches && !desktopOpen) setSidebar(true);
    setSearch(searchField.hidden);
  };
  document.addEventListener("keydown", (event) => {
    if (byId("workspace").hidden || document.querySelector("dialog[open]")) return;
    if (event.altKey && event.key.toLowerCase() === "n" && !event.repeat) {
      event.preventDefault();
      byId("new-chat").click();
    }
    if (event.key === "Escape") {
      if (!searchField.hidden) {
        setSearch(false);
        searchButton.focus();
      }
      else if (smallScreen.matches && byId("workspace").dataset.sidebar === "open") dismissSidebar();
      else if (!tools.hidden) panel(null);
    }
  });
  prompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && preferences.get().enter) {
      event.preventDefault();
      if (!sendButton.disabled) composer.requestSubmit();
    }
  });
  for (const button of document.querySelectorAll("[data-prompt]")) {
    button.addEventListener("click", () => {
      connections.stopDictation?.();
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


  function searchChats() {
    setSidebar(true);
    setSearch(true);
  }
  return { reset, refreshSidebar, panel, searchChats };
}
