// Only explicit personal requests may read workspace data. General questions stay in Q&A.
export function normalizeSpeech(text) {
  return text.trim().replace(/[.!?]+$/, "").replace(/^(?:hey )?(?:dave|andria|andrea)[, ]+/i, "")
    .replace(/^(?:please |(?:can|could|would) you (?:please )?)/i, "").trim();
}

function reminder(title, due) {
  return {path: "/reminders", body: {title, due_at: due.toISOString()},
    label: title + " · " + due.toLocaleString([], {dateStyle: "medium", timeStyle: "short"})};
}

export function command(q) {
  const task = q.match(/^(?:add|create) (?:a )?task(?: called)?[ :]+(.+)$/i);
  if (task) return {path: "/tasks", body: {title: task[1], minutes: 30, priority: "medium"},
    label: task[1] + " · 30 minutes · medium priority"};
  const whenFirst = q.match(/^remind me in (\d+) (minutes?|hours?) (?:to )?(.+)$/i);
  const relative = whenFirst ? [q, whenFirst[3], whenFirst[1], whenFirst[2]]
    : q.match(/^remind me (?:to )?(.+) in (\d+) (minutes?|hours?)$/i);
  if (relative) {
    const minutes = Number(relative[2]) * (/^hour/i.test(relative[3]) ? 60 : 1);
    if (minutes < 1 || minutes > 525600) return {prompt: "Choose a delay from one minute to one year."};
    return reminder(relative[1], new Date(Date.now() + minutes * 60000));
  }
  const lookup = q.match(/^(?:(?:read|show|list|tell)(?: me)?(?: my| the)?|what(?:'s| is| are)(?: on)? my|my) (?:daily |pending |open )?(tasks?|reminders?|plan|schedule)(?: for today| today)?$/i);
  if (lookup) return {list: /^task/i.test(lookup[1]) ? "tasks" : /^reminder/i.test(lookup[1]) ? "reminders" : "plan"};
  const personal = q.match(/^what (tasks|reminders) do i have(?: pending| left)?$/i);
  if (personal) return {list: personal[1].toLowerCase()};
  if (/^what do i (?:have to do|have planned|have scheduled) today$/i.test(q)) return {list: "plan"};
  return null;
}

const hours = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");

function parseClock(value) {
  const match = value.toLowerCase().replaceAll(".", "").trim()
    .match(/^([a-z]+|\d{1,2})(?::(\d{2}))?\s*(am|pm|in the morning|in the afternoon|in the evening)?$/);
  if (!match) return null;
  const hour = /^\d/.test(match[1]) ? Number(match[1]) : hours.indexOf(match[1]);
  const minute = Number(match[2] || 0);
  if (hour < 0 || hour > 23 || minute > 59 || (match[3] && (hour < 1 || hour > 12))) return null;
  const period = !match[3] ? null : /am|morning/.test(match[3]) ? "am" : "pm";
  return {hour, minute, period};
}

// A draft belongs to one call. Nothing is sent until a separate, visible review.
export function reminderDialogue() {
  let draft;
  return function update(q, now = new Date()) {
    const start = q.match(/^remind me(?: to (.+?))? (today|tomorrow) at (.+)$/i);
    const correction = q.replace(/^(?:actually[, ]+)?(?:make it |change (?:that|it) to |at )?/i, "");
    const corrected = draft && parseClock(correction);
    const period = q.toLowerCase().replaceAll(".", "").replaceAll(" ", "");
    if (start) {
      const day = new Date(now);
      if (start[2].toLowerCase() === "tomorrow") day.setDate(day.getDate() + 1);
      draft = {title: start[1] || "Reminder", day, clock: parseClock(start[3])};
    } else if (!draft) {
      return null;
    } else if (/^(cancel|forget it|never mind|nevermind|discard)( that| it| reminder)?$/i.test(q)) {
      draft = null;
      return {prompt: "Cancelled. No reminder was saved."};
    } else if (draft.clock && ["am", "pm"].includes(period) && draft.clock.hour >= 1 && draft.clock.hour <= 12) {
      draft.clock.period = period;
    } else if (corrected) {
      if (!corrected.period && corrected.hour >= 1 && corrected.hour <= 12) corrected.period = draft.clock?.period;
      draft.clock = corrected;
    } else if (!/^(review( it)?|yes|confirm|save( it)?)$/i.test(q)) {
      if (/^(actually|make it|change (it|that))\b/i.test(q)) {
        draft.clock = null;
        return {prompt: "What time should I use? Please include AM or PM."};
      }
      draft = null;
      return null;
    }
    const clock = draft.clock;
    if (!clock) return {prompt: "What time should I use? Please include AM or PM."};
    if (!clock.period && clock.hour >= 1 && clock.hour <= 12) {
      const value = clock.hour + (clock.minute ? ":" + String(clock.minute).padStart(2, "0") : "");
      return {prompt: "Did you mean " + value + " AM or PM?"};
    }
    const hour = clock.period ? clock.hour % 12 + (clock.period === "pm" ? 12 : 0) : clock.hour;
    const due = new Date(draft.day);
    due.setHours(hour, clock.minute, 0, 0);
    if (due <= now || due.getHours() !== hour || due.getMinutes() !== clock.minute) {
      draft.clock = null;
      return {prompt: "That local time has passed or doesn't exist. What time should I use?"};
    }
    const proposed = reminder(draft.title, due);
    if (/^(review( it)?|yes|confirm|save( it)?)$/i.test(q)) {
      draft = null;
      return proposed;
    }
    return {prompt: proposed.label + ". Say review, change the time, or cancel."};
  };
}

// Keep only bounded, completed Q&A turns. Never send locally read workspace items.
export function voiceContext() {
  let history = [], permissions;
  return {
    read(search, memory) {
      const current = String(search) + "/" + String(memory);
      if (current !== permissions) history = [];
      permissions = current;
      return history.slice();
    },
    remember(question, answer) {
      history.push([question.slice(0, 2000), answer.slice(0, 2000)]);
      while (history.length > 6 || history.reduce((n, [q, a]) => n + q.length + a.length, 0) > 8000) {
        history.shift();
      }
    },
  };
}

// Keep pauses at natural boundaries when the speech engine needs shorter utterances.
export function speechSegments(text, limit=170) {
  const segments=[];
  let rest=text.trim();
  while(rest.length>limit){
    const prefix=rest.slice(0,limit);
    function lastBreak(pattern){
      const match=Array.from(prefix.matchAll(pattern)).at(-1);
      return match ? match.index+match[0].length : 0;
    }
    const sentence=lastBreak(/[.!?]\s/g);
    const phrase=lastBreak(/[,;:]\s/g);
    let end=sentence || phrase || lastBreak(/\s/g) || limit;
    if(/[\uD800-\uDBFF]/.test(rest[end-1]))end++;
    segments.push(rest.slice(0,end));
    rest=rest.slice(end);
  }
  if(rest)segments.push(rest);
  return segments;
}

export function spokenText(text) {
  return text.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, "$1")
    .replace(/https?:\/\/\S+/gi, "").replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
}
