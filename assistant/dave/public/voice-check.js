import { microphoneCheck } from "./sound-check.js?v=voice3";

// The link can only lower provider usage. It never requests microphone permission.
export function voiceLaunch({search, hash}) {
  const params = new URLSearchParams(search);
  if (hash || params.has("unsubscribe")) return null;
  const selection = params.get("voice");
  return ["free","check","talk"].includes(selection) ? selection : null;
}

export function voiceSupport(browser) {
  const nav = browser.navigator;
  const secure = browser.isSecureContext !== false;
  const capture = secure && !!nav.mediaDevices?.getUserMedia;
  const speech = secure && !!(browser.SpeechRecognition || browser.webkitSpeechRecognition);
  const home = nav.standalone || browser.matchMedia?.("(display-mode: standalone)")?.matches;
  const apple = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const guide = !secure ? "Open Dave over HTTPS to use voice."
    : speech ? "Continue, sign in if needed, then tap Talk to Dave and say “What time is it?”"
    : capture ? "Tap Talk to Dave. Use keyboard dictation or download English to record short questions on this device."
    : "Tap Talk to Dave, then use the keyboard mic or a saved voice note." + (home && apple ? " You can also try Safari." : "");
  return {capture, speech, guide};
}

export function showVoiceCheck(browser = window, page = document) {
  const el = id => page.getElementById(id);
  const dialog = el("check-voice");
  if (!dialog?.showModal) return;
  const {capture, speech, guide} = voiceSupport(browser);
  const Audio = browser.AudioContext || browser.webkitAudioContext;
  const meter = el("check-meter"), button = el("check-input");
  el("capture-support").textContent = capture ? "Supported" : "Unavailable";
  el("speech-support").textContent = speech ? "Supported" : "Unavailable";
  el("voice-guidance").textContent = guide;
  el("voice-level-check").hidden = !capture || !Audio;
  const check = microphoneCheck({
    devices:browser.navigator.mediaDevices, Audio, secure:browser.isSecureContext,
    onLevel:value => { meter.value = value; },
    onStatus:(text,active) => {
      meter.hidden = !active;
      button.textContent = active ? "Stop test" : "Test microphone";
      el("check-result").textContent = text;
    }
  });
  return new Promise(resolve => {
    function stop() { check.stop(); }
    function hide() { if (page.hidden) stop(); }
    button.onclick = () => { if (dialog.open && !page.hidden) return check.toggle(); };
    page.addEventListener("visibilitychange", hide);
    browser.addEventListener("pagehide", stop);
    dialog.addEventListener("close", () => {
      stop();
      button.onclick = null;
      page.removeEventListener("visibilitychange", hide);
      browser.removeEventListener("pagehide", stop);
      resolve();
    }, {once:true});
    dialog.showModal();
  });
}
