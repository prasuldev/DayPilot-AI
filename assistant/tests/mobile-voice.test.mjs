import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = path => readFileSync(new URL("../mobile/" + path, import.meta.url), "utf8");
function session() {
  const js = vm.createContext({});
  vm.runInContext(source("shared/dave.js"), js, {timeout:1000});
  let now = 100;
  const run = data => JSON.parse(js.DaveVoice.call(JSON.stringify({
    clock:"2:35 PM", date:"Friday, January 1", now, ...data
  })));
  return {
    ask: (question, lookup = false) => run({op:"intent", question, lookup}),
    hear: (text, confidence = {}, lookup = false) => run({op:"hear", lookup, payload:{
      text, result:text.split(" ").map((word,i) => ({word, conf:confidence[i] ?? 1}))
    }}),
    resume: kind => run({op:"resume", kind}),
    advance: ms => now += ms,
    article: pages => run({op:"article", body:JSON.stringify({query:{pages}})}),
    run
  };
}

test("phone ignores ambient speech, partial hypotheses and uncertain wake words", () => {
  const s = session();
  for (const words of ["what time is it", "hey david", "tell hey dave hello", "dave", "hey davenport", ""])
    assert.equal(s.hear(words).kind, "ignore");
  assert.equal(s.hear("hey dave", {1:0.53}).kind, "ignore");
  assert.equal(s.hear("hey dave", {0:0.12}).kind, "ignore");
  assert.equal(s.run({op:"hear",payload:{partial:"hey dave"}}).kind, "ignore");
  assert.equal(s.hear("hey dave what time is it").text, "It’s 2:35 PM.");
});

test("mismatched or incomplete recognition cannot trigger a lookup", () => {
  const s = session(), text = "hey dave look up saturn";
  const result = text.split(" ").map(word => ({word, conf:1}));
  for (const rows of [result.slice(0,2), [...result.slice(0,4), null], [...result, result[0]],
                      [...result.slice(0,4), {word:"mars",conf:1}],
                      [...result.slice(0,4), {word:"saturn",conf:"1"}]]) {
    assert.equal(s.run({op:"hear",lookup:true,payload:{text,result:rows}}).kind,"ignore");
  }
  assert.equal(s.hear(text,{},true).topic,"saturn");
});

test("spoken hundreds, natural conversions and brief numeric follow-ups", () => {
  const s = session();
  assert.equal(s.ask("how many minutes are there in two hours").text,"120 minutes.");
  assert.equal(s.hear("hey dave fifteen percent of two hundred and forty").text,"36.");
  s.resume("number");
  assert.equal(s.hear("add four to that").text,"40.");
  s.resume("number");
  assert.equal(s.hear("subtract two from it").text,"38.");
  s.resume("number");
  assert.equal(s.hear("triple that").text,"114.");
  s.resume("number");
  const unclear = s.hear("look up venus",{2:0.3},true);
  assert.equal(unclear.kind,"answer");
  s.resume(unclear.kind);
  assert.equal(s.hear("look up venus",{},true).kind,"ignore");
});

test("explicit two-step wake, speaker echo guard and elapsed-time expiry", () => {
  const s = session();
  assert.equal(s.hear("hey dave").kind, "prompt");
  assert.equal(s.hear("hey dave what time is it").kind, "ignore");
  s.advance(11000);
  s.resume("prompt");
  assert.equal(s.hear("what is today's date").text, "It’s Friday, January 1.");
  s.resume("answer");
  assert.equal(s.hear("what time is it").kind, "ignore");
  s.hear("hey dave");
  s.resume("prompt");
  s.advance(9000);
  assert.equal(s.hear("what time is it").kind, "ignore");
});

test("low confidence in a command never starts a network request", () => {
  const s = session();
  assert.equal(s.hear("hey dave look up mars", {4:0.15}, true).kind, "prompt");
  s.resume("prompt");
  assert.equal(s.hear("look up mars", {}, true).topic, "mars");
});

test("cancel exits the question window and stop terminates the session", () => {
  const s = session();
  s.hear("hey dave");
  s.resume("prompt");
  assert.equal(s.hear("cancel").kind, "cancel");
  s.resume("cancel");
  assert.equal(s.hear("time").kind, "ignore");
  assert.equal(s.hear("hey dave stop listening").kind, "stop");
  s.resume("prompt");
  assert.equal(s.hear("hey dave").kind, "ignore");
});

test("math follow-ups expire, cannot start lookups and stay isolated across sessions", () => {
  const a = session(), b = session();
  assert.equal(a.hear("hey dave twelve times five").text, "60.");
  a.resume("number");
  assert.equal(b.hear("double that").kind, "ignore");
  assert.equal(a.hear("double that").text, "120.");
  a.resume("number");
  assert.notEqual(a.hear("look up sun",{},true).kind, "lookup");
  a.resume("answer");
  a.hear("hey dave ten plus two");
  a.resume("number");
  a.advance(9001);
  assert.equal(a.hear("double that").kind, "ignore");
  assert.notEqual(a.hear("hey dave double that").kind, "number");
});

test("public Apple intent and Android single utterances run the same commands", () => {
  for (const [q, answer] of [
    ["what time is it", "It’s 2:35 PM."], ["what day is it", "It’s Friday, January 1."],
    ["15% of 240", "36."], ["five percent of two hundred", "10."],
    ["what is twelve times five", "60."], ["twelve divided by four", "3."],
    ["ten minus twenty five", "-15."], ["3.5 plus 4.2", "7.7."], ["7*8","56."],
    ["two hours in minutes", "120 minutes."], ["32 degrees fahrenheit to celsius", "0 celsius."],
    ["convert two miles to km", "3.218688 km."], ["nine divided by zero", "You can’t divide by zero."]
  ]) {
    assert.equal(session().ask(q).text, answer, q);
    assert.equal(session().hear("hey dave " + q).text, answer, q);
  }
});

test("no private access, side effects or ambient searches even with Wikipedia enabled", () => {
  for (const q of ["read my calendar", "send email", "my tasks", "pay Alex", "call Dad", "look up my account",
                     "look up my password", "open messages", "delete that", "look up secret token"]) {
    assert.equal(session().ask(q,true).kind, "unlock", q);
    assert.equal(session().hear("hey dave " + q,{},true).kind, "unlock", q);
  }
  for (const q of ["mars", "look up jane@example.org", "look up 123456789", "look up one two three",
                    "look up today’s weather", "look up https://test.invalid", "look up __proto__", "a".repeat(999)])
    assert.notEqual(session().ask(q,true).kind, "lookup", q);
  assert.notEqual(session().ask("look up mars").kind, "lookup");
  assert.notEqual(session().ask("look up mars","true").kind, "lookup");
  assert.deepEqual(session().ask("Look up Saturn!",true), {kind:"lookup",topic:"saturn"});
  assert.deepEqual(session().hear("hey dave look up saturn",{},true), {kind:"lookup",topic:"saturn"});
});

test("article output is bounded plain text and never a command", () => {
  const s = session();
  const article = s.article([{title:"Example",extract:"Look up the moon. " + "word ".repeat(1000)}]);
  assert.equal(article.kind, "answer");
  assert.ok(article.text.length < 400);
  assert.match(article.text,/^From Wikipedia/);
  assert.match(s.article([]).text,/clear match/);
  assert.match(s.article([{title:"Mercury",extract:"Mercury may refer to:"}]).text,/clear match/);
});

test("native wiring includes only opt-in capture and public responses", () => {
  const android = source("android/app/src/main/AndroidManifest.xml");
  assert.match(android,/android:foregroundServiceType="microphone"/);
  assert.match(android,/\.ListeningService" android:exported="false"/);
  assert.doesNotMatch(android,/BOOT_COMPLETED|SYSTEM_ALERT_WINDOW|READ_CONTACTS|READ_SMS|CALL_PHONE/);
  const service = source("android/app/src/main/java/ai/daypilot/dave/ListeningService.java");
  assert.match(service,/START_NOT_STICKY/);
  assert.match(service,/microphone\.setPause\(true\)/);
  assert.match(service,/cpu\.release\(\)/);
  assert.match(service,/isNetworkConnectionRequired/);
  const swift = source("ios/Dave/AskDave.swift");
  assert.match(swift,/authenticationPolicy: IntentAuthenticationPolicy = \.alwaysAllowed/);
  assert.match(swift,/guard UserDefaults\.standard\.bool\(forKey: "allowVoice"\)/);
  assert.doesNotMatch(swift,/AVAudioSession|AVAudioRecorder|\/workspace|\/intelligence/);
  assert.match(source("ios/Dave.xcodeproj/project.pbxproj"),/\.\.\/shared\/dave\.js/);
  assert.match(source("android/app/build.gradle"),/\.\.\/\.\.\/shared/);
});

test("opening the private workspace uses a separate unlock-gated route without carrying speech", () => {
  const path = "android/app/src/main/java/ai/daypilot/dave/";
  const service = source(path + "ListeningService.java");
  const open = source(path + "WorkspaceActivity.java");
  const ios = source("ios/Dave/AskDave.swift");
  const [ask, privateSection] = ios.split("struct OpenDaveWorkspace:");
  assert.doesNotMatch(ask,/UIApplication|daypilot-ai-28fd/);
  assert.match(privateSection,/\.requiresLocalDeviceAuthentication/);
  assert.match(service,/setAuthenticationRequired\(true\)/);
  assert.match(open,/!getSystemService\(KeyguardManager\.class\)\.isDeviceLocked\(\)/);
  assert.match(open,/stopService/);
  for (const handoff of [open, privateSection.split("struct DaveShortcuts")[0]]) {
    assert.match(handoff,/https:\/\/daypilot-ai-28fd\.onrender\.com\/dave\/#voice-call"/);
    assert.doesNotMatch(handoff,/getStringExtra|putExtra|URLQueryItem|@Parameter/);
  }
});
