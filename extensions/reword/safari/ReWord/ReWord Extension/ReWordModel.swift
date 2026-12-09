//
//  ReWordModel.swift
//  ReWord Extension
//
//  Everything ReWord asks of the Mac: Apple Intelligence's on-device model (Foundation Models),
//  language detection (NaturalLanguage) and translation (Translation). The web extension sends
//  { op, ... } through runtime.sendNativeMessage; SafariWebExtensionHandler passes the JSON here
//  and returns the reply: { ok: true, result } or { ok: false, error, code }.
//
//  This file has no Safari dependency so the CLI harness in ../test can compile it as is.
//

import Foundation
import FoundationModels
import NaturalLanguage
import Translation
import os

enum ReWordModel {
    static let log = Logger(subsystem: "io.github.luistodobom.ReWord", category: "model")
    /// Apple's on-device model has (at least) a 4,096-token window shared by instructions, prompt
    /// and answer. macOS 27 measured ~8,000 here, but the 26.1 SDK can't ask, so report the minimum.
    static let contextSize = 4096
    /// Safari drops native replies around 1 MB; stay well under that.
    static let maxReplyBytes = 900_000

    struct Failure: Error {
        let code: String
        let message: String
    }

    // MARK: - Entry point

    /// JSON in, JSON out.
    static func handle(_ request: Data) async -> Data {
        let started = Date()
        var op = "?"
        var reply: [String: Any]
        do {
            guard let msg = try JSONSerialization.jsonObject(with: request) as? [String: Any] else {
                throw Failure(code: "badRequest", message: "The request is not a JSON object.")
            }
            op = msg["op"] as? String ?? "?"
            reply = ["ok": true, "result": try await run(op, msg)]
        } catch let f as Failure {
            reply = ["ok": false, "code": f.code, "error": f.message]
        } catch {
            let f = failure(for: error)
            reply = ["ok": false, "code": f.code, "error": f.message]
        }
        var data = (try? JSONSerialization.data(withJSONObject: reply)) ?? Data(#"{"ok":false,"code":"internal","error":"Could not encode the reply."}"#.utf8)
        if data.count > maxReplyBytes {
            data = Data(#"{"ok":false,"code":"tooLarge","error":"The reply is too large."}"#.utf8)
        }
        let ms = Int(Date().timeIntervalSince(started) * 1000)
        log.info("op=\(op, privacy: .public) ok=\(reply["ok"] as? Bool ?? false) code=\(reply["code"] as? String ?? "-", privacy: .public) ms=\(ms)")
        return data
    }

    static func run(_ op: String, _ msg: [String: Any]) async throws -> Any {
        switch op {
        case "status":
            return status()
        case "generate":
            guard let prompt = msg["prompt"] as? String else { throw Failure(code: "badRequest", message: "generate needs a prompt.") }
            return try await generate(system: msg["system"] as? String ?? "", prompt: prompt, schema: msg["schema"] as? [String: Any])
        case "detect":
            return detect(msg["text"] as? String ?? "")
        case "canTranslate":
            return await canTranslate(from: msg["from"] as? String ?? "", to: msg["to"] as? String ?? "")
        case "translate":
            guard let texts = msg["texts"] as? [String] else { throw Failure(code: "badRequest", message: "translate needs texts.") }
            return try await translate(texts, from: msg["from"] as? String ?? "", to: msg["to"] as? String ?? "")
        default:
            throw Failure(code: "badRequest", message: "Unknown op \(op).")
        }
    }

    // MARK: - Status

    static func status() -> [String: Any] {
        let model = SystemLanguageModel.default
        var out: [String: Any] = [
            "contextSize": contextSize,
            "languages": Array(Set(model.supportedLanguages.map { $0.minimalIdentifier })).sorted(),
        ]
        switch model.availability {
        case .available:
            out["available"] = true
            out["state"] = "ready"
        case .unavailable(let reason):
            out["available"] = false
            switch reason {
            case .deviceNotEligible: out["reason"] = "deviceNotEligible"; out["state"] = "unavailable"
            case .appleIntelligenceNotEnabled: out["reason"] = "appleIntelligenceNotEnabled"; out["state"] = "unavailable"
            case .modelNotReady: out["reason"] = "modelNotReady"; out["state"] = "loading"
            @unknown default: out["reason"] = "unknown"; out["state"] = "unavailable"
            }
        @unknown default:
            out["available"] = false
            out["state"] = "unavailable"
        }
        return out
    }

    static func requireModel() throws {
        if case .unavailable(let reason) = SystemLanguageModel.default.availability {
            switch reason {
            case .deviceNotEligible: throw Failure(code: "deviceNotEligible", message: "This Mac can't run Apple Intelligence.")
            case .appleIntelligenceNotEnabled: throw Failure(code: "appleIntelligenceNotEnabled", message: "Apple Intelligence is turned off.")
            case .modelNotReady: throw Failure(code: "modelNotReady", message: "The model is still downloading.")
            @unknown default: throw Failure(code: "unavailable", message: "Apple Intelligence is not available.")
            }
        }
    }

    // MARK: - Generation

    /// One request at a time: a session can't take concurrent requests, and queuing here is
    /// kinder to the system's per-process budget than letting requests fail.
    static let gate = Gate()

    static func generate(system: String, prompt: String, schema: [String: Any]?) async throws -> String {
        try requireModel()
        // Every ReWord answer is about as long as its input or shorter (a rewrite may double it),
        // so cap the answer: a model that starts repeating itself would otherwise run until the
        // context window is full, which took minutes in testing.
        let options = GenerationOptions(maximumResponseTokens: min(3000, max(768, prompt.count / 2)))
        await gate.acquire()
        do {
            let text = try await withRetry {
                if let schema {
                    return try await generateJSON(system: system, prompt: prompt, schema: schema, options: options)
                }
                // ReWord only transforms the user's own text (proofread, rewrite, translate), which
                // is what the permissive guardrails are for.
                let session = LanguageModelSession(model: SystemLanguageModel(guardrails: .permissiveContentTransformations), instructions: system)
                return try await session.respond(to: prompt, options: options).content
            }
            await gate.release()
            return text
        } catch {
            await gate.release()
            throw error
        }
    }

    static func generateJSON(system: String, prompt: String, schema: [String: Any], options: GenerationOptions) async throws -> String {
        // Guided generation: the model can only produce output that fits the schema.
        do {
            var builder = SchemaBuilder()
            let root = try builder.build(schema, name: "Response")
            let generationSchema = try GenerationSchema(root: root, dependencies: [])
            let session = LanguageModelSession(instructions: system)
            let r = try await session.respond(to: prompt, schema: generationSchema, includeSchemaInPrompt: true, options: options)
            return r.content.jsonString
        } catch let e as LanguageModelSession.GenerationError {
            switch e {
            case .decodingFailure, .unsupportedGuide: log.notice("guided generation failed (\(String(describing: e), privacy: .public)); falling back to plain JSON prompting")
            default: throw e
            }
        } catch is SchemaBuilder.Unsupported {
            log.notice("schema not convertible; falling back to plain JSON prompting")
        } catch is GenerationSchema.SchemaError {
            log.notice("schema rejected; falling back to plain JSON prompting")
        }
        // Fallback: ask for JSON in words and pull the JSON out of the answer.
        let schemaText = String(data: (try? JSONSerialization.data(withJSONObject: schema, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}"
        let session = LanguageModelSession(instructions: system + "\nReply with only one JSON object that matches this JSON schema, and nothing else:\n" + schemaText)
        let text = try await session.respond(to: prompt, options: options).content
        guard let json = extractJSON(text) else {
            throw Failure(code: "decodingFailure", message: "The model returned an unexpected answer.")
        }
        return json
    }

    /// Returns the first balanced JSON object or array in `text` that parses.
    static func extractJSON(_ text: String) -> String? {
        if let d = text.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) != nil { return text }
        let chars = Array(text)
        for (i, c) in chars.enumerated() where c == "{" || c == "[" {
            var depth = 0, inString = false, escaped = false
            for j in i..<chars.count {
                let ch = chars[j]
                if inString {
                    if escaped { escaped = false } else if ch == "\\" { escaped = true } else if ch == "\"" { inString = false }
                    continue
                }
                if ch == "\"" { inString = true }
                else if ch == "{" || ch == "[" { depth += 1 }
                else if ch == "}" || ch == "]" {
                    depth -= 1
                    if depth == 0 {
                        let s = String(chars[i...j])
                        if let d = s.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) != nil { return s }
                        break
                    }
                }
            }
        }
        return nil
    }

    /// Retries what the system says is temporary: a short wait for rate limits and for
    /// another request still running.
    static func withRetry<T>(_ body: () async throws -> T) async throws -> T {
        var attempt = 0
        while true {
            do { return try await body() } catch let e as LanguageModelSession.GenerationError {
                attempt += 1
                switch e {
                case .rateLimited where attempt <= 1:
                    log.notice("rate limited; retrying once in 2 s")
                    try await Task.sleep(for: .seconds(2))
                case .concurrentRequests where attempt <= 3:
                    try await Task.sleep(for: .milliseconds(300))
                default:
                    throw e
                }
            }
        }
    }

    // MARK: - JSON Schema → DynamicGenerationSchema

    /// Converts the small JSON Schema subset ReWord's prompts use: objects (with `required`),
    /// arrays (`minItems`/`maxItems`), strings (optionally `enum`), numbers, integers, booleans.
    struct SchemaBuilder {
        struct Unsupported: Error { let what: String }
        private var names = Set<String>()

        private mutating func unique(_ base: String) -> String {
            var name = base, i = 2
            while names.contains(name) { name = "\(base)\(i)"; i += 1 }
            names.insert(name)
            return name
        }

        mutating func build(_ s: [String: Any], name: String) throws -> DynamicGenerationSchema {
            let description = s["description"] as? String
            if let choices = s["enum"] as? [Any] {
                return DynamicGenerationSchema(name: unique(name), description: description, anyOf: choices.map { "\($0)" })
            }
            switch s["type"] as? String {
            case "object":
                let props = s["properties"] as? [String: Any] ?? [:]
                let required = s["required"] as? [String] ?? []
                // JSON objects lose their key order on the way here, and order matters to the model
                // (it writes properties in order); `required` lists them in the order the prompt wants.
                let order = required.filter { props[$0] != nil } + props.keys.filter { !required.contains($0) }.sorted()
                let properties = try order.map { key -> DynamicGenerationSchema.Property in
                    let p = props[key] as? [String: Any] ?? [:]
                    return DynamicGenerationSchema.Property(
                        name: key,
                        description: p["description"] as? String,
                        schema: try build(p, name: name + "_" + key),
                        isOptional: !required.contains(key))
                }
                return DynamicGenerationSchema(name: unique(name), description: description, properties: properties)
            case "array":
                let items = s["items"] as? [String: Any] ?? ["type": "string"]
                return DynamicGenerationSchema(
                    arrayOf: try build(items, name: name + "_item"),
                    minimumElements: (s["minItems"] as? NSNumber)?.intValue,
                    maximumElements: (s["maxItems"] as? NSNumber)?.intValue)
            case "string", nil:
                return DynamicGenerationSchema(type: String.self)
            case "integer":
                return DynamicGenerationSchema(type: Int.self)
            case "number":
                return DynamicGenerationSchema(type: Double.self)
            case "boolean":
                return DynamicGenerationSchema(type: Bool.self)
            case let other:
                throw Unsupported(what: other ?? "?")
            }
        }
    }

    // MARK: - Language detection

    static func detect(_ text: String) -> [[String: Any]] {
        let r = NLLanguageRecognizer()
        r.processString(String(text.prefix(1000)))
        return r.languageHypotheses(withMaximum: 3)
            .sorted { $0.value > $1.value }
            .filter { $0.key != .undetermined }
            .map { ["lang": $0.key.rawValue, "confidence": $0.value] }
    }

    // MARK: - Translation

    /// ReWord's codes → the identifiers Apple's Translation framework knows.
    static func language(_ code: String) -> Locale.Language {
        switch code {
        case "zh": return Locale.Language(identifier: "zh-Hans")
        case "zh-Hant": return Locale.Language(identifier: "zh-Hant")
        case "nb", "no": return Locale.Language(identifier: "nb")
        default: return Locale.Language(identifier: code)
        }
    }

    static func canTranslate(from: String, to: String) async -> String {
        guard !from.isEmpty, !to.isEmpty else { return "no" }
        switch await LanguageAvailability().status(from: language(from), to: language(to)) {
        case .installed: return "yes"
        case .supported: return "download"
        case .unsupported: return "no"
        @unknown default: return "no"
        }
    }

    static func translate(_ texts: [String], from: String, to: String) async throws -> [String] {
        guard await canTranslate(from: from, to: to) == "yes" else {
            throw Failure(code: "translationNotInstalled", message: "The translation languages \(from)→\(to) aren't installed.")
        }
        let session = TranslationSession(installedSource: language(from), target: language(to))
        let requests = texts.enumerated()
            .filter { !$0.element.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map { TranslationSession.Request(sourceText: $0.element, clientIdentifier: String($0.offset)) }
        var out = texts
        guard !requests.isEmpty else { return out }
        do {
            for r in try await session.translations(from: requests) {
                if let id = r.clientIdentifier, let i = Int(id) { out[i] = keepSpacing(of: texts[i], r.targetText) }
            }
        } catch {
            throw Failure(code: "translationFailed", message: "Translation failed: \(error.localizedDescription)")
        }
        return out
    }

    /// Page translation sends text nodes with their surrounding spaces; keep them.
    static func keepSpacing(of original: String, _ translated: String) -> String {
        let lead = original.prefix { $0.isWhitespace }
        let trail = String(original.reversed().prefix { $0.isWhitespace }.reversed())
        return lead + translated.trimmingCharacters(in: .whitespacesAndNewlines) + trail
    }

    // MARK: - Errors

    static func failure(for error: Error) -> Failure {
        if let f = error as? Failure { return f }
        if let e = error as? LanguageModelSession.GenerationError {
            switch e {
            case .exceededContextWindowSize: return Failure(code: "contextTooLong", message: "The text is too long for the model's context window.")
            case .assetsUnavailable: return Failure(code: "modelNotReady", message: "The model's assets are unavailable right now.")
            case .guardrailViolation: return Failure(code: "guardrail", message: "The request was blocked by the model's safety guardrails.")
            case .unsupportedGuide: return Failure(code: "unsupportedGuide", message: "The schema isn't supported.")
            case .unsupportedLanguageOrLocale: return Failure(code: "unsupportedLanguage", message: "The model doesn't support this language.")
            case .decodingFailure: return Failure(code: "decodingFailure", message: "The model returned an unexpected answer.")
            case .rateLimited: return Failure(code: "rateLimited", message: "The system is rate limiting requests from this process.")
            case .concurrentRequests: return Failure(code: "busy", message: "Another request is still running.")
            case .refusal: return Failure(code: "refusal", message: "The model declined to answer.")
            @unknown default: return Failure(code: "generationFailed", message: e.localizedDescription)
            }
        }
        if error is CancellationError { return Failure(code: "cancelled", message: "Cancelled.") }
        return Failure(code: "internal", message: error.localizedDescription)
    }
}

/// A one-at-a-time async lock.
actor Gate {
    private var busy = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func acquire() async {
        if !busy { busy = true; return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func release() {
        if waiters.isEmpty { busy = false } else { waiters.removeFirst().resume() }
    }
}
