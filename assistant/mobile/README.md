# Dave mobile voice

This source-only prototype adds native entry points to the existing DayPilot-AI project. The web app still closes voice when its tab becomes hidden. These projects do not install anything on a phone, change production or turn on a microphone during development.

## What a user can do

| | Android 10 and later | iPhone with iOS 17 and later |
|---|---|---|
| Start | Open Dave while unlocked. Allow the microphone and notifications. Tap **Start listening**. | Open Dave and enable **Allow Ask Dave**. Enable Siri and allow Siri while locked if desired. |
| Ask | Say “Hey Dave, what time is it?” or say “Hey Dave,” wait for “Yes?”, then ask a question. | Say “Siri, ask Dave.” Wait for Siri to request the question. |
| Custom phrase | The local recognizer checks the first two words of final English speech results. | On devices with Vocal Shortcuts, try **Settings → Accessibility → Vocal Shortcuts → Add Action → Siri Request**. Use “Ask Dave” for the request and train “Hey Dave” as the phrase. Apple decides when it can run. |
| Private workspace | Unlock and tap **Open my Dave workspace**. On Android 12 and later the notification also has a protected **Workspace** action. | Say “Siri, open my Dave workspace” and authenticate, or use the app’s link. |
| Stop | Say “Hey Dave, stop listening,” tap **Stop** in the notification, or stop in the app. The session expires after one hour or the selected eight hours. | Disable **Allow Ask Dave**. To stop listening for a custom phrase, disable the system Vocal Shortcut separately. |

### Public questions

- Try “What time is it?”, “What is today's date?”, “Twelve times five”, “15% of 240” and “Two hours in minutes”. Spoken number support covers common English forms. The calculator handles a single operation, percentages and selected length, mass, time and temperature units.
- Try “How many minutes are there in two hours?” or “Fifteen percent of two hundred and forty”. On Android, “double that”, “triple that”, “half of that”, “add four to that” and “subtract two from it” use the last numeric answer within nine seconds of speech finishing. Siri starts a fresh request each time.
- Android checks that every recognized word has a matching confidence score before it processes a final result. If a numeric follow-up is unclear, say “Hey Dave” again.
- **Allow public Wikipedia lookups** is off initially. Enable it before saying “Look up Saturn”. Only the selected topic goes to English Wikipedia. Anyone nearby could ask a public question. Keep private details out of lookups. Wikipedia text is an excerpt from the matching article by [Wikipedia contributors](https://en.wikipedia.org/wiki/Wikipedia:Copyrights) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Private requests, messages, contacts, tasks and financial actions are outside the lock-screen command set. The workspace handoff opens the existing Dave website without query text, authorization headers or tokens. Sign in there if needed and tap **Talk to Dave**. Normal browser and account protections still apply. A wake phrase is not identity verification.
- No new AI provider is connected. Open-ended reasoning, phone calls, live weather, news and personal actions are not part of this public command set. The listening service uses the phone’s installed offline English speech voice. Siri owns speech input and output on iPhone and may use Apple services.

## Build later

No tools, model files, signing credentials, Gradle wrapper binaries, APK or IPA are included. The steps below describe future builds if authorized. Neither native target has been compiled or tested on a real phone in this workspace.

### Android

1. Open the **android** directory in Android Studio with JDK 17, Gradle 8.11.1, Android Gradle Plugin 8.10.1 and SDK 36. Use a local Gradle installation or generate a wrapper in a build environment. Gradle resolves the explicitly declared Vosk, JNA and Rhino dependencies.
2. For a speech build, obtain [Vosk small English US 0.15](https://alphacephei.com/vosk/models) separately under its Apache 2.0 terms. Unpack the **contents** into `android/app/src/main/assets/en-us/`. Keep the supplied `uuid` at that level. Verify `en-us/am/final.mdl`, `en-us/conf/` and `en-us/graph/` exist. Update the UUID if replacing the model so Vosk recopies it. The model is ignored by Git. Builds without it show a missing-model message and disable listening.
3. From the Android project run `gradle :app:assembleDebug` or use Android Studio. Select a physical phone with offline English text-to-speech installed. No cloud speech recognition is required.
4. Continuous offline Vosk transcription uses CPU and battery. This is an app-level detector, not a low-power hardware hotword engine. A visible microphone foreground service starts only from the user’s activity. It does not restart after a reboot, force-stop or task removal. Android restrictions, interruptions and vendor power management can stop a session. The duration limits and initial confidence cutoffs are prototype choices, pending device measurements.

### iPhone

1. Keep the **shared** and **ios** directories together. On a Mac, open `ios/Dave.xcodeproj` in Xcode 16 or later. Select a development team and unique bundle identifier for a device build. The target uses native SwiftUI, App Intents and JavaScriptCore. No microphone entitlement or continuous audio background mode is requested.
2. For a simulator compilation check, run `xcodebuild -project ios/Dave.xcodeproj -scheme Dave -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build` from this directory. Use a physical device for Siri and lock-screen tests.
3. Confirm **Ask Dave** and **Open workspace** appear in Shortcuts. The public intent can run without opening the app, subject to iOS authentication settings. The workspace intent requires local authentication. Apple may require an unlock before a shortcut runs. A custom Vocal Shortcut is a per-user system setting, never a guaranteed third-party replacement for Siri.

## Verification

From the containing **assistant** directory, use Node 24 and run `node --test --test-isolation=none tests/mobile-voice.test.mjs`. The tests run the actual shared command code with simulated transcripts and inspect native configuration. They do not validate the microphone, native compilation, Siri, Android power management or recognition accuracy.

Before release, record the OS and device, screen state and outcome of each check below.

- Deny the microphone or notifications. Android must keep listening off. Test missing models and missing offline voices.
- Start on Android, lock, wait at least 15 minutes, ask from one and three metres, and verify spoken replies with the display off. Repeat on battery saver and after an incoming call. Measure misses, false wakes, latency and battery drain. Repeat with noise, TV speech, several accents and the speaker’s own replies.
- Exercise notification Stop, spoken Stop, expiry, task removal and reboot. Confirm the microphone indicator clears and there is no automatic restart. Verify the eight-hour option separately.
- On iPhone test Siri enabled and disabled while locked. Try a Vocal Shortcut separately. Record when iOS requests unlock. Confirm Shortcuts can find the intents and that a new intent cannot replay a previous answer.
- On both devices verify that a nearby second speaker cannot retrieve an account detail or trigger an action. Confirm **Workspace** requires authentication. Check offline time and arithmetic, disabled lookups, explicit public lookups, network failure and cancellation. Inspect network requests for transcript leakage.
- Review dependencies, distribution rights, store disclosures, microphone notices, privacy declarations, production signing, icons, and battery impact before any store submission.

## Platform references

[Android microphone foreground services](https://developer.android.com/develop/background-work/services/fgs/service-types#microphone) · [Android foreground launch rules](https://developer.android.com/develop/background-work/services/fgs/launch) · [Vosk Android](https://alphacephei.com/vosk/android) · [Apple Vocal Shortcuts](https://support.apple.com/guide/iphone/use-vocal-shortcuts-iph7f242ea2c/ios) · [Apple Siri shortcuts](https://support.apple.com/guide/shortcuts/run-shortcuts-with-siri-apd07c25bb38/ios) · [Apple intent authentication](https://developer.apple.com/documentation/appintents/intentauthenticationpolicy)
