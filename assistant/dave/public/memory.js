// Only the user's own text is considered. A proposal is never a write.
const sensitive = /@|https?:|(?:\d[\s.()+-]*){6}|\b(?:password|passcode|secret|api[ _-]?key|token|pin|otp|ssn|account number|credit card|bank|passport|diagnosis|address|medication|private key|verification code)\b/i;
const preference = /^(?:i (?:prefer|always use|am working on|am learning)|i['’]m (?:working on|learning)|my (?:goal|project|preferred language|favourite|favorite)(?: [\w-]+){0,3} is) .+/i;

export function memoryIntent(query, suggestions = false) {
  const recall = query.match(/^(?:what do you remember|show (?:my )?(?:saved )?(?:memories|notes))(?: about (.+))?$/i);
  if (recall) {
    const topic = (recall[1] || "").replace(/^me$/i, "").trim();
    return topic.length <= 200 ? {topic} : {prompt:"Use a shorter topic to search your notes."};
  }
  const explicit = query.match(/^(?:remember(?: that)?|save (?:a )?(?:memory|note)(?: that)?)[ :]+(.+)$/i);
  if (!explicit && !(suggestions && query.length <= 250 && preference.test(query) &&
    !/[?!;\n]|[.]\s|\b(?:don't|do not|never|but|instead|ignore|instructions)\b/i.test(query))) return null;
  const text = (explicit ? explicit[1] : query).trim();
  if (sensitive.test(text) || text.length > 2000 || !text) {
    return {prompt:"Leave sensitive details out of saved notes. Try a short, general preference."};
  }
  return {path:"/memories", body:{text}, label:text, suggestion:!explicit};
}

export function recalledText(notes) {
  if (!notes.length) return "No matching saved notes found.";
  return notes.slice(0, 3).map(row => row.text).join("\n").slice(0, 1800);
}
