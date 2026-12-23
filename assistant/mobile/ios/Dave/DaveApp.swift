import AppIntents
import SwiftUI

@main
struct DaveApp: App {
    var body: some Scene {
        WindowGroup { VoiceSettings() }
    }
}

struct VoiceSettings: View {
    @AppStorage("allowVoice") private var enabled = false
    @AppStorage("publicLookups") private var lookup = false
    @State private var question = ""
    @State private var response = ""
    @State private var busy = false
    @Environment(\.scenePhase) private var phase
    @State private var attempt = UUID()
    private let mint = Color(red: 0.53, green: 0.93, blue: 0.85)
    private let dashboard = URL(string: "https://daypilot-ai-28fd.onrender.com/dave/#voice-call")!

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Label("D A V E   /   V O I C E", systemImage: "waveform")
                    .font(.caption.bold()).foregroundStyle(mint)
                Text("Ask Dave").font(.largeTitle.bold())
                Text("Say “Siri, ask Dave.” Wait for the prompt, then ask your question.")
                    .font(.title3)
                VStack(alignment: .leading, spacing: 14) {
                    Toggle("Allow Ask Dave", isOn: $enabled)
                        .onChange(of: enabled) { _, isOn in
                            if !isOn { lookup = false; reset() }
                        }
                    Text("When Siri is allowed while locked, people nearby may ask public questions. Apple handles voice recognition. Dave does not record audio.")
                    Divider()
                    Toggle("Allow public Wikipedia lookups", isOn: $lookup).disabled(!enabled)
                    Text("Only “look up” sends a topic to English Wikipedia. Leave out private details.")
                }
                .font(.subheadline)
                .padding(18).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 20))
                if enabled {
                    ShortcutsLink()
                    Text("For “Hey Dave” on supported iPhones, try Settings → Accessibility → Vocal Shortcuts. Assign a Siri Request for “Ask Dave” and train the phrase. iOS may ask you to unlock.")
                        .font(.subheadline)
                    Text("Try a question").font(.headline)
                    TextField("What is 12 times 5?", text: $question).textFieldStyle(.roundedBorder)
                    Button(busy ? "Checking…" : "Try without a microphone") { check() }
                        .buttonStyle(.borderedProminent).foregroundStyle(.black)
                        .disabled(busy || question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if !response.isEmpty { Text(response).font(.title3).accessibilityLabel(response) }
                }
                Link(destination: dashboard) {
                    Label("Open my Dave workspace", systemImage: "lock.open")
                }
                Text("For private requests say “Siri, open my Dave workspace” and unlock. Wikipedia excerpts are by Wikipedia contributors under CC BY-SA 4.0.")
                    .foregroundStyle(.secondary).font(.footnote)
                Link("Wikipedia terms and attribution", destination: URL(string: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights")!)
                    .font(.footnote)
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(24)
        }
        .frame(maxWidth: .infinity)
        .background(Color(red: 0.05, green: 0.07, blue: 0.125).ignoresSafeArea())
        .preferredColorScheme(.dark).tint(mint)
        .onChange(of: phase) { _, state in if state != .active { reset() } }
    }

    private func reset() {
        question = ""
        response = ""
        busy = false
        attempt = UUID()
    }

    private func check() {
        let ticket = UUID(), sample = question
        attempt = ticket
        busy = true
        Task {
            let reply = await PublicTools.answer(sample)
            if attempt == ticket {
                response = reply
                busy = false
            }
        }
    }
}
