// Measure a short, local input level. Never route the microphone to an output or a recorder.
export function microphoneCheck({onLevel, onStatus, devices, Audio, secure = true}) {
  let active;
  function stop(text = "Microphone check stopped.") {
    const test = active;
    if (!test) return;
    active = null;
    clearTimeout(test.timeout);
    clearInterval(test.interval);
    test.stream?.getTracks().forEach(track => track.stop());
    test.source?.disconnect();
    test.audio?.close().catch(() => {});
    onLevel(0);
    onStatus(text, false);
  }

  async function toggle() {
    if (active) return stop();
    if (!secure || !devices?.getUserMedia || !Audio) {
      onStatus(secure
        ? "This app can’t run the microphone test here. Open Dave in your browser or use keyboard dictation in chat."
        : "Open Dave on HTTPS or localhost to test the microphone.", false);
      return;
    }
    const test = active = {};
    onStatus("Waiting for microphone access…", true);
    test.timeout = setTimeout(() => stop("Microphone permission timed out. Try again."), 15000);
    try {
      test.audio = new Audio();
      const ready = test.audio.resume();
      const input = devices.getUserMedia({ audio: true }).then(stream => {
        if (test !== active) stream.getTracks().forEach(track => track.stop());
        else test.stream = stream;
      });
      await Promise.all([input, ready]);
      if (active !== test) return;
      const analyser = test.audio.createAnalyser();
      analyser.fftSize = 2048;
      test.source = test.audio.createMediaStreamSource(test.stream);
      test.source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let audible = 0, loud = 0, peak = 0;
      clearTimeout(test.timeout);
      onStatus("Speak normally for six seconds. Audio stays on this device.", true);
      test.interval = setInterval(() => {
        if (active !== test) return;
        analyser.getFloatTimeDomainData(samples);
        let power = 0, max = 0;
        for (const sample of samples) {
          power += sample * sample;
          max = Math.max(max, Math.abs(sample));
        }
        const rms = Math.sqrt(power / samples.length);
        if (rms > 0.01) audible++;
        if (max >= 0.99) loud++;
        peak = Math.max(peak, rms);
        onLevel(Math.min(100, Math.round(Math.sqrt(rms) * 200)));
      }, 60);
      test.timeout = setTimeout(() => {
        if (active !== test) return;
        if (test.stream.getAudioTracks().every(t => t.readyState === "ended" || t.muted)) {
          stop("The microphone is muted or disconnected. Check the input device.");
        } else if (loud >= 3) {
          stop("Input peaked repeatedly. Try moving back from the microphone.");
        } else if (audible >= 3) {
          stop("Microphone detected sound. Speech recognition is a separate check.");
        } else if (peak > 0.0001) {
          stop("Very low input. Speak closer or check your selected microphone.");
        } else {
          stop("No sound detected. Check your selected microphone and mute switch.");
        }
      }, 6000);
    } catch (error) {
      if (active !== test) return;
      stop(({
        NotAllowedError: "Microphone permission was denied. Check site permissions.",
        NotFoundError: "No microphone found. Check your input device.",
        NotReadableError: "Microphone unavailable. Close other apps using it and try again.",
      })[error.name] || "Could not check the microphone. Try another browser.");
    }
  }
  return {toggle, stop};
}
