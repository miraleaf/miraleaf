import Foundation
import JavaScriptCore

/// The shared document model (shared/flowdoc.js, bundled by ios/build-core.mjs) in JavaScriptCore:
/// a project's text files in, the paper as display blocks out. The same code the web app's Visual
/// view and the Word export read LaTeX with, so the phone numbers sections and citations as they do.
actor TexCore {
    static let shared = TexCore()
    private var context: JSContext?
    private var failure: String?

    private func ready() throws -> JSContext {
        if let context { return context }
        let context = JSContext()!
        context.exceptionHandler = { [weak self] _, exception in
            let text = exception?.toString() ?? "JavaScript error"
            Task { await self?.note(text) }
        }
        try JSBundle.load(into: context)
        self.context = context
        return context
    }

    private func note(_ text: String) { failure = text }

    func flow(texts: [String: String], main: String, assets: [String]) throws -> FlowDoc {
        let context = try ready()
        failure = nil
        // \today as TeX prints it in the paper's own script (the web's Visual page does the same), whatever the phone's language.
        let now = Date()
        let today = ["latin": now.formatted(Date.FormatStyle(date: .long, time: .omitted, locale: Locale(identifier: "en_US"))),
                     "cjk": now.formatted(Date.FormatStyle(date: .long, time: .omitted, locale: Locale(identifier: "zh_CN")))]
        let textsJson = String(decoding: try JSONSerialization.data(withJSONObject: texts), as: UTF8.self)
        let options = String(decoding: try JSONSerialization.data(withJSONObject: ["assets": assets, "today": today]), as: UTF8.self)
        guard let core = context.objectForKeyedSubscript("MiraleafCore"), let result = core.invokeMethod("flow", withArguments: [textsJson, main, options]), result.isString, let json = result.toString() else {
            throw APIError(status: 0, message: failure ?? "The paper could not be read")
        }
        return try JSONDecoder().decode(FlowDoc.self, from: Data(json.utf8))
    }
}
