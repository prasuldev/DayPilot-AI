// Device settings only. Custom instructions and names belong to the authenticated profile.
export const speeds = Object.freeze({soft:94, natural:100, bright:106});

export function normalize(raw) {
  const oneOf = (value, choices) => choices.includes(value) ? value : choices[0];
  const delivery = oneOf(raw?.delivery, Object.keys(speeds));
  const speed = raw?.speed;
  const volume = raw?.volume;
  return {
    delivery,
    speed: Number.isInteger(speed) && speed >= 60 && speed <= 125 ? speed : speeds[delivery],
    volume: Number.isInteger(volume) && volume >= 10 && volume <= 100 ? volume : 100,
    locale: oneOf(raw?.locale, ["en-US", "en-IN", "en-GB", "en-AU"]),
    accent: oneOf(raw?.accent, ["violet", "blue", "teal", "rose", "amber"]),
    size: oneOf(raw?.size, ["default", "small", "large", "larger"]),
    motion: raw?.motion === true,
    enter: raw?.enter !== false,
    toolsOnly: raw?.toolsOnly === true,
    provider: oneOf(raw?.provider, ["openai", "claude", "muse", "gemini", "mistral", "deepseek", "grok", "groq", "openrouter", "ollama"]),
    suggestMemory: raw?.suggestMemory === true,
  };
}

export function devicePreferences({freeOnEntry = false} = {}) {
  let key;
  let values = normalize();
  let temporaryBasic = false;
  return {
    get: () => temporaryBasic ? {...values, toolsOnly:true} : values,
    // Do not persist a voice recovery choice, even if other preferences change.
    useFreeTools() { temporaryBasic = true; },
    usingFreeTools: () => temporaryBasic,
    load(account) {
      const next = account ? "dave.device." + account : null;
      if (next !== key) temporaryBasic = !!next && freeOnEntry;
      if (next) freeOnEntry = false;
      key = next;
      let raw;
      try { if (key) raw = JSON.parse(localStorage.getItem(key)); } catch {}
      values = normalize(raw);
    },
    update(changes) {
      if (!key) return false;
      if (typeof changes.toolsOnly === "boolean") temporaryBasic = false;
      values = normalize({...values, ...changes});
      try {
        localStorage.setItem(key, JSON.stringify(values));
        return true;
      } catch { return false; }
    },
  };
}
