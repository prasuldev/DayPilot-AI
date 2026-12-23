import AppIntents
import Foundation
import JavaScriptCore
import UIKit

/// Public tools only. This intent has no access to any Dave session, memories or actions.
struct AskDave: AppIntent {
    static var title: LocalizedStringResource = "Ask Dave"
    static var description = IntentDescription("Ask a public question about time, dates, math or an optional Wikipedia topic.")
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed
    static var openAppWhenRun = false

    @Parameter(title: "Question", requestValueDialog: "What would you like to ask Dave?")
    var question: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard UserDefaults.standard.bool(forKey: "allowVoice") else {
            return .result(dialog: "Open Dave while unlocked and turn on Ask Dave first.")
        }
        let reply = await PublicTools.answer(question)
        return .result(dialog: "\(reply)")
    }
}

/// A separate unlock-required route to the ordinary, signed-in dashboard.
/// This intent never receives or forwards a question.
struct OpenDaveWorkspace: AppIntent {
    static var title: LocalizedStringResource = "Open Dave workspace"
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static var openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let page = URL(string: "https://daypilot-ai-28fd.onrender.com/dave/#voice-call")!
        if await UIApplication.shared.open(page) {
            return .result(dialog: "Use Talk to Dave for private requests.")
        }
        return .result(dialog: "Couldn’t open your workspace. Check your browser.")
    }
}

struct DaveShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AskDave(), phrases: [
            "Ask \(.applicationName)",
            "Talk to \(.applicationName)"
        ], shortTitle: "Ask Dave", systemImageName: "waveform")
        AppShortcut(intent: OpenDaveWorkspace(), phrases: [
            "Open my \(.applicationName) workspace"
        ], shortTitle: "Open workspace", systemImageName: "lock.open")
    }
}

private struct Reply: Decodable {
    let kind: String
    let text: String?
    let topic: String?
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum PublicTools {
    private enum Failure: Error { case unavailable }

    // New context for every invocation. Never concatenate transcripts into code.
    private static func run(_ input: [String: Any]) throws -> Reply {
        guard let url = Bundle.main.url(forResource: "dave", withExtension: "js"),
              let context = JSContext() else { throw Failure.unavailable }
        let script = try String(contentsOf: url, encoding: .utf8)
        context.evaluateScript(script)
        let bytes = try JSONSerialization.data(withJSONObject: input)
        guard context.exception == nil,
              let request = String(data: bytes, encoding: .utf8),
              let voice = context.objectForKeyedSubscript("DaveVoice"),
              let result = voice.invokeMethod("call", withArguments: [request]),
              context.exception == nil, let reply = result.toString() else {
            throw Failure.unavailable
        }
        return try JSONDecoder().decode(Reply.self, from: Data(reply.utf8))
    }

    static func answer(_ question: String) async -> String {
        let defaults = UserDefaults.standard
        let lookup = defaults.bool(forKey: "publicLookups")
        let now = Date()
        let reply: Reply
        do {
            reply = try run(["op": "intent", "question": question, "lookup": lookup,
                             "clock": now.formatted(date: .omitted, time: .shortened),
                             "date": now.formatted(date: .complete, time: .omitted)])
        } catch {
            return "Dave’s voice tools couldn’t start. Open the app and try again."
        }
        if reply.kind == "stop" {
            // This switch disables Dave, not Siri or a system Vocal Shortcut.
            defaults.set(false, forKey: "allowVoice")
            return "Ask Dave is off. You can manage Siri and Vocal Shortcuts in Settings."
        }
        guard reply.kind == "lookup", lookup, let topic = reply.topic else {
            return reply.text ?? "I didn’t catch that."
        }
        do {
            let body = try await article(topic)
            let response = try run(["op": "article", "body": body])
            return response.text ?? "No topic found."
        } catch {
            return "Wikipedia is unavailable. Try again later."
        }
    }

    private static func article(_ topic: String) async throws -> String {
        guard topic.range(of: #"^[a-z][a-z '\-]{1,67}$"#, options: .regularExpression) != nil,
              var components = URLComponents(string: "https://en.wikipedia.org/w/api.php")
        else { throw Failure.unavailable }
        let fields = ["action":"query", "format":"json", "formatversion":"2", "generator":"search",
                      "gsrlimit":"1", "prop":"extracts", "exintro":"1", "explaintext":"1",
                      "exchars":"420", "gsrsearch":topic]
        components.queryItems = fields.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = components.url else { throw Failure.unavailable }
        var request = URLRequest(url: url)
        request.setValue("DaveVoice/0.1 (https://github.com/prasuldev/DayPilot-AI)", forHTTPHeaderField: "User-Agent")
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForResource = 7
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure.unavailable }
        var buffer = Data()
        for try await byte in bytes {
            guard buffer.count < 32768 else { throw Failure.unavailable }
            buffer.append(byte)
        }
        guard let body = String(data: buffer, encoding: .utf8) else { throw Failure.unavailable }
        return body
    }
}
