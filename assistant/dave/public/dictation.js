// One click starts one draft. Nothing in this module sends a message or requests an AI session.
const failures = {
  "not-allowed": "Microphone blocked. Allow the microphone for this site and check your device’s microphone privacy settings.",
  "service-not-allowed": "Your browser blocked speech recognition. Check its speech permissions.",
  "audio-capture": "Can’t access your microphone. Check the selected input and mute switch, then try Settings → Voice → Check microphone.",
  "no-speech": "No speech detected. Check your microphone in Settings → Voice, then try again.",
  "language-not-supported": "Choose another speech language in Settings → Voice and try again.",
  "network": "The browser speech service couldn’t connect.",
  "aborted": "Dictation stopped. Tap the microphone to try again.",
  "timeout": "Microphone start timed out. Check site permissions and try again.",
};
const errorNames = {
  NotAllowedError: "not-allowed", SecurityError: "not-allowed", NotReadableError: "audio-capture",
  NotFoundError: "audio-capture", NetworkError: "network", AbortError: "aborted", NotSupportedError: "unsupported",
};

export function setupDictation({button, prompt, status, locale, beforeStart, canWrite, choices, browser = window}) {
  let session;
  const nav = browser.navigator || {};
  const appleMobile = /iPhone|iPad|iPod/.test([nav.platform,nav.userAgent].join(" ")) ||
    (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const windows = !appleMobile && /Win/i.test(nav.userAgentData?.platform || nav.platform || "");
  const home = nav.standalone === true || browser.matchMedia?.("(display-mode: standalone)")?.matches;
  const alternative = windows
    ? "Click the message box and press Win + H for Windows online voice typing."
    : "Tap the keyboard mic, speak, then tap Send.";
  const safari = appleMobile && home ? " For voice chat, try Dave in Safari." : "";
  const show = text => {
    status.textContent = text;
    status.hidden = !text;
  };
  function toggle(active) {
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", active ? "Stop dictation" : "Dictate");
    button.title = active ? "Stop dictation" : "Dictate a message using your browser’s speech service";
  }
  function release(s) {
    clearTimeout(s.timer);
    const input = s.input;
    s.input = null;
    if (!input) return;
    input.onstart = input.onaudiostart = input.onresult = input.onnomatch = null;
    input.onend = input.onerror = null;
    try { input.abort(); } catch { /* Already ended. */ }
  }
  function cancel(text = "") {
    const s = session;
    session = null;
    if (s) release(s);
    if (choices) {
      choices.panel.hidden = choices.speech.hidden = true;
      choices.speech.onclick = choices.keyboard.onclick = null;
    }
    toggle(false);
    show(text);
  }
  // Keep focus in the tap handler. iOS may ignore keyboard requests after an await.
  function offerInput(reason, {startSpeech, focus = false} = {}) {
    cancel();
    if (!canWrite()) return;
    const tip = reason + " " + alternative + safari;
    const keyboard = () => {
      if (!canWrite()) return;
      cancel(tip);
      prompt.focus();
    };
    if (!choices) return keyboard();
    show(startSpeech ? reason + " Your browser may process speech." : tip);
    choices.panel.hidden = false;
    choices.speech.hidden = !startSpeech;
    choices.speech.onclick = startSpeech || null;
    choices.keyboard.onclick = keyboard;
    if (focus) prompt.focus();
  }
  function fail(s, code) {
    if (s !== session) return;
    const fallback = ["network", "service-not-allowed", "unsupported"].includes(code);
    const reason = code === "unsupported" ? "Speech recognition is unavailable here." :
      failures[code] || "Couldn’t start dictation. Try the microphone again.";
    if (appleMobile && (fallback || ["not-allowed", "audio-capture", "timeout", "aborted"].includes(code))) {
      const message = ({
        "not-allowed":"Microphone access is blocked.",
        "service-not-allowed":"Speech recognition is blocked.",
        "audio-capture":"Can’t access the microphone.",
        "aborted":"Dictation stopped.",
      })[code] || reason;
      return offerInput(message, {focus:code === "unsupported"});
    }
    cancel(fallback ? reason + " " + alternative : reason);
    if (fallback && windows && canWrite()) prompt.focus();
  }
  function finish(s, provisional = false) {
    if (s !== session) return;
    if (!canWrite() || prompt.value !== s.draft) return cancel();
    const words = s.text.trim();
    if (!words) return fail(s, "no-speech");
    const prefix = s.draft && !/\s$/.test(s.draft) ? " " : "";
    const draft = s.draft + prefix + words;
    if (prompt.maxLength > 0 && draft.length > prompt.maxLength) {
      cancel("Your draft is full. Shorten it and dictate a shorter phrase.");
      return;
    }
    // Keep existing text intact. The user always reviews the draft before pressing Send.
    cancel();
    prompt.value = draft;
    prompt.setSelectionRange(draft.length, draft.length);
    prompt.dispatchEvent(new Event("input", {bubbles:true}));
    prompt.focus();
    if (provisional) show("Only partial speech was available. Review the draft before sending.");
  }
  function deadline(s, ms, fn) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => { if (s === session) fn(); }, ms);
  }
  async function recover(s, Recognition) {
    // Keep the retry inside this gesture's session and never download a language pack.
    const canCheck = Recognition.available && "processLocally" in s.input;
    release(s);
    show("Reconnecting to speech recognition…");
    deadline(s, 4000, () => fail(s, "network"));
    let local = false;
    if (canCheck) {
      try {
        local = await Recognition.available({langs:[s.lang], processLocally:true}) === "available";
      } catch { /* The browser may block language-pack queries. */ }
    }
    if (s !== session) return;
    deadline(s, local ? 0 : 450, () => listen(s, Recognition, true, local));
  }
  function listen(s, Recognition, retry = false, local = false) {
    if (s !== session || !canWrite()) return cancel();
    try {
      const input = s.input = new Recognition();
      const current = () => session === s && s.input === input;
      input.lang = s.lang;
      input.continuous = false;
      input.interimResults = true;
      if (local) input.processLocally = true;
      const listening = () => {
        if (!current() || s.stopping || s.listening) return;
        s.listening = true;
        show(local ? "Listening on this device… Speak now." : "Listening… Speak now. Tap the mic to finish.");
        deadline(s, 60000, () => finish(s, true));
      };
      input.onstart = input.onaudiostart = listening;
      input.onresult = event => {
        if (!current()) return;
        listening();
        const results = Array.from(event.results);
        const words = results.map(r => r[0]?.transcript?.trim()).filter(Boolean).join(" ");
        if (!words) return;
        s.text = words;
        if (results.every(r => r.isFinal !== false)) finish(s);
        else show("Hearing… " + words);
      };
      input.onnomatch = () => { if (current()) fail(s, "no-speech"); };
      input.onend = () => {
        if (!current()) return;
        if (appleMobile && !s.listening && !s.text) return fail(s, "unsupported");
        finish(s, true);
      };
      input.onerror = ({error}) => {
        if (!current()) return;
        if (s.text && ["network", "no-speech", "aborted"].includes(error)) return finish(s, true);
        if (error === "network" && !retry && !s.stopping) {
          s.listening = false;
          void recover(s, Recognition);
        } else fail(s, error);
      };
      show(local ? "Starting on-device dictation…" : "Starting dictation… Allow microphone access if prompted.");
      deadline(s, 15000, () => fail(s, "timeout"));
      input.start();
    } catch (error) {
      fail(s, errorNames[error.name]);
    }
  }
  button.hidden = false;
  toggle(false);
  button.onclick = () => {
    if (session) {
      const s = session;
      if (!s.listening || s.stopping) return cancel();
      s.stopping = true;
      show("Finishing dictation…");
      deadline(s, 1500, () => finish(s, true));
      try { s.input.stop(); } catch { finish(s, true); }
      return;
    }
    if (button.disabled || !canWrite()) return;
    if (browser.isSecureContext === false) return show("Open Dave on HTTPS or localhost to use the microphone.");
    beforeStart();
    cancel();
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!Recognition) return fail(session, "unsupported");
    session = {draft:prompt.value, lang:locale(), text:""};
    toggle(true);
    listen(session, Recognition);
  };
  prompt.addEventListener("input", () => {
    if (session || !status.hidden) cancel();
  });
  return {cancel, offerInput, appleMobile, active:() => !!session};
}
