/* Offline command policy shared by Android (Rhino) and iOS (JavaScriptCore).
 * Keep ES5 syntax. No device bridge, evaluation of user input or network access.
 * Each Android session has its own instance. Each Apple intent is a new session. */
var DaveVoice = (function () {
  "use strict";
  var state = "idle", until = 0, previous = null;
  var unlock = "Unlock your phone and open Dave for personal requests or actions.";
  var help = "Ask for the time, today’s date, a calculation, or a conversion. Say look up and a public topic for Wikipedia.";
  var numbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  var tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
  var groups = [
    {mm:0.001, cm:0.01, m:1, km:1000, inch:0.0254, ft:0.3048, yd:0.9144, mi:1609.344},
    {g:1, kg:1000, oz:28.349523125, lb:453.59237},
    {seconds:1, minutes:60, hours:3600, days:86400}
  ];
  var aliases = {millimeter:"mm",centimeter:"cm",meter:"m",metre:"m",kilometer:"km",kilometre:"km",
    mile:"mi",feet:"ft",foot:"ft",yard:"yd",inches:"inch",gram:"g",kilogram:"kg",pound:"lb",
    ounce:"oz",second:"seconds",minute:"minutes",hour:"hours",day:"days",celsius:"c",fahrenheit:"f"};
  function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
  function unit(key) {
    if (own(aliases, key)) return aliases[key];
    var root = key.replace(/s$/, "");
    return own(aliases, root) ? aliases[root] : key;
  }
  function convert(value, from, to) {
    var i;
    if (from === "c" && to === "f") return value * 9 / 5 + 32;
    if (from === "f" && to === "c") return (value - 32) * 5 / 9;
    for (i = 0; i < groups.length; i++) {
      if (own(groups[i], from) && own(groups[i], to)) return value * groups[i][from] / groups[i][to];
    }
    return null;
  }
  function result(text, kind) { return {kind:kind || "answer", text:text}; }
  function clean(s) {
    return s.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim().replace(/[.?!]+$/, "");
  }
  function numeric(s) {
    s = s.trim().replace(/^(?:minus|negative) /, "-");
    if (/^-?\d{1,10}(?:\.\d{1,7})?$/.test(s)) return Number(s);
    var hundreds = s.match(/^(-?)([a-z]+) hundred (?:and )?([a-z]+(?:[ -][a-z]+)?)$/);
    if (hundreds) {
      var head = numbers.indexOf(hundreds[2]), tail = numeric(hundreds[3]);
      if (head > 0 && head < 10 && tail > 0 && tail < 100)
        return (head * 100 + tail) * (hundreds[1] ? -1 : 1);
      return null;
    }
    var words = s.replace(/^-/, "").split(/[ -]/);
    var small = numbers.indexOf(words[0]), large = tens.indexOf(words[0]);
    var value = null;
    if (words.length === 1 && small >= 0) value = small;
    if (words.length === 1 && large >= 2) value = large * 10;
    if (words.length === 2 && large >= 2 && numbers.indexOf(words[1]) > 0 && numbers.indexOf(words[1]) < 10)
      value = large * 10 + numbers.indexOf(words[1]);
    if (words.length === 2 && small > 0 && small < 10 && words[1] === "hundred") value = small * 100;
    return value === null ? null : (s.charAt(0) === "-" ? -value : value);
  }
  function numberReply(value, suffix) {
    if (value === null || !isFinite(value) || Math.abs(value) >= 1e12)
      return result("Try a smaller calculation or check the units.");
    previous = value;
    return result(String(Number(value.toPrecision(11))) + (suffix || "") + ".", "number");
  }
  function math(q, last) {
    q = q.replace(/^(?:what is|what's|how much is|calculate|convert) /, "")
         .replace(/ degrees? /g, " ").replace(/°/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
    if (last !== null) {
      if (/^double (that|it)$/.test(q)) return numberReply(2 * last);
      if (/^triple (that|it)$/.test(q)) return numberReply(3 * last);
      if (/^half (of )?(that|it)$/.test(q)) return numberReply(last / 2);
      var follow = q.match(/^(?:add (.+) to|subtract (.+) from) (?:that|it)$/);
      if (follow) {
        var delta = numeric(follow[1] || follow[2]);
        if (delta !== null) return numberReply(follow[1] ? last + delta : last - delta);
      }
    }
    q = q.replace(/^how many ([a-z]+) (?:are (?:there )?)?in (.+)$/, "$2 in $1");
    var parts = q.match(/^(.+?)\s*([a-z]+) (?:in|to|into) ([a-z]+)$/);
    if (parts) {
      var value = numeric(parts[1]);
      if (value !== null) {
        var converted = convert(value, unit(parts[2]), unit(parts[3]));
        if (converted !== null) return numberReply(converted, " " + parts[3]);
      }
    }
    q = q.replace(/([0-9])\s*x\s*(?=\d)/g, "$1*")
      .replace(/ plus /g, "+").replace(/ minus /g, "-")
      .replace(/ (?:times|multiplied by) /g, "*").replace(/ divided by /g, "/")
      .replace(/(?: percent|%) of /g, "%");
    parts = q.match(/^(-?[^+*/%\-]+?)\s*([+*/%\-])\s*(-?[^+*/%\-]+)$/);
    if (!parts) return null;
    var a = numeric(parts[1]), b = numeric(parts[3]);
    if (a === null || b === null) return null;
    switch (parts[2]) {
      case "+": return numberReply(a + b);
      case "-": return numberReply(a - b);
      case "*": return numberReply(a * b);
      case "/": return b === 0 ? result("You can’t divide by zero.") : numberReply(a / b);
      case "%": return numberReply(a * b / 100);
    }
    return null;
  }

  function answer(raw, clock, date, allowLookup) {
    var q = clean(raw).replace(/^please /, ""), last = previous;
    previous = null;
    if (q.length > 150) return result("Try a shorter question.");
    if (/^(stop listening|turn off hands free|stop hands free)$/.test(q)) return result("Listening stopped.", "stop");
    if (/^(cancel|never mind|nevermind)$/.test(q)) return result("Cancelled.", "cancel");
    if (/^(?:what(?:'s| is) (?:the )?(?:current )?time(?: now)?|what time is it(?: now)?|time(?: now)?)$/.test(q))
      return result("It’s " + clock + ".");
    if (/^(?:what day is it(?: today)?|what(?:'s| is) (?:today's date|the date(?: today)?)|(?:today's )?date)$/.test(q))
      return result("It’s " + date + ".");
    if (/^(help|what can you do)$/.test(q)) return result(help);
    if (/\b(my|me|mine|our|i|we|password|passcode|call|send|text|messages?|emails?|mail|remind|reminders?|calendar|tasks?|read|schedule|pay|buy|delete|open|address|account|code|contact|secret|token|pin)\b/.test(q))
      return result(unlock, "unlock");
    var calculation = math(q, last);
    if (calculation) return calculation;
    // The ONLY exit to a network request. Do not send unrecognized speech.
    var match = q.match(/^(?:look up|wikipedia) (.+)$/);
    if (match) {
      if (!allowLookup) return result("Wikipedia is off. Enable public lookups in the Dave app.");
      var topic = match[1];
      if (topic.length < 2 || topic.length > 68 || !/^[a-z][a-z '\-]+$/.test(topic) ||
          topic.split(" ").length > 7 || /\b(at|dot|zero|one|two|three|four|five|six|seven|eight|nine|today|latest|live|weather|now)\b/.test(topic))
        return result("Use a short public topic without personal details or live information.");
      return {kind:"lookup", topic:topic};
    }
    return result("I can answer a public topic if you say look up first. For other questions, unlock and open Dave.");
  }

  // Vosk final hypotheses only. Never use partial transcripts as commands.
  function hear(payload, now, clock, date, allowLookup) {
    if (state === "busy" || state === "stopped") return {kind:"ignore"};
    if (now >= until) { state = "idle"; previous = null; }
    var words = payload && payload.result, phrase = clean(payload && typeof payload.text === "string" ? payload.text : "");
    if (!phrase || !Array.isArray(words) || !words.length || words.length > 32) return {kind:"ignore"};
    // Require timing/confidence metadata for the actual words we are acting on.
    var tokens = phrase.split(" "), i;
    if (tokens.length !== words.length) return {kind:"ignore"};
    for (i = 0; i < words.length; i++) {
      var row = words[i];
      if (!row || typeof row.word !== "string" || clean(row.word) !== tokens[i] ||
          typeof row.conf !== "number" || !(row.conf >= 0 && row.conf <= 1)) return {kind:"ignore"};
    }
    var wake = /^hey dave(?: |$)/.test(phrase);
    if (wake) {
      if (words.length < 2 || words[0].word !== "hey" || words[1].word !== "dave" ||
          !(words[0].conf >= 0.78 && words[1].conf >= 0.78)) return {kind:"ignore"};
      phrase = phrase.slice(8).trim();
    } else if (state !== "awaiting") return {kind:"ignore"};
    var numericFollowUp = !wake && previous !== null;
    state = "busy";
    if (!phrase) return result("Yes?", "prompt");
    for (i = wake ? 2 : 0; i < words.length; i++) {
      if (numericFollowUp && words[i].conf < 0.55) {
        previous = null;
        return result("Please say Hey Dave to ask again.");
      }
      if (!(words[i].conf >= 0.55)) return result("I didn’t catch that. Please repeat your question.", "prompt");
    }
    var action = answer(phrase, clock, date, allowLookup && !numericFollowUp);
    if (action.kind === "stop") state = "stopped";
    return action;
  }
  function resume(kind, now) {
    if (state === "stopped") return;
    // A brief follow-up window opens only after an explicit wake or a numeric answer.
    state = kind === "prompt" || kind === "number" ? "awaiting" : "idle";
    until = state === "awaiting" ? now + 9000 : 0;
    if (kind !== "number") previous = null;
  }
  function article(body) {
    var pages = JSON.parse(body).query;
    var row = pages && pages.pages && pages.pages[0];
    if (!row || !row.title || !row.extract || /may refer to:|\(disambiguation\)/i.test(row.title + " " + row.extract))
      return "I couldn’t find a clear match. Try a more specific topic.";
    var text = row.extract.replace(/\s+/g, " ").trim();
    var end = text.slice(45, 300).search(/[.!?] /);
    if (end >= 0) text = text.slice(0, 46 + end);
    else if (text.length > 300) text = text.slice(0, 297).replace(/ [^ ]*$/, "") + "…";
    return "From Wikipedia, " + row.title.slice(0, 90) + ". " + text;
  }
  function call(input) {
    var m = JSON.parse(input);
    if (m.op === "resume") { resume(m.kind, m.now); return "{}"; }
    if (m.op === "article") return JSON.stringify(result(article(m.body)));
    if (m.op === "intent") return JSON.stringify(answer(m.question, m.clock, m.date, m.lookup === true));
    if (m.op === "hear") return JSON.stringify(hear(m.payload, m.now, m.clock, m.date, m.lookup === true));
    throw new Error("Unknown voice operation");
  }
  return {call:call};
}());
