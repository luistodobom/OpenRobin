//
//  SafariWebExtensionHandler.swift
//  ReWord Extension
//
//  Receives runtime.sendNativeMessage calls from ReWord's web extension (lib/engines/apple.js)
//  and answers them with ReWordModel (Apple Intelligence, NaturalLanguage, Translation).
//

import SafariServices

/// NSExtensionContext isn't Sendable, but completing a request from another thread is fine.
private final class RequestContext: @unchecked Sendable {
    let context: NSExtensionContext
    init(_ context: NSExtensionContext) { self.context = context }
}

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey]
        let request: Data
        if let message, JSONSerialization.isValidJSONObject(message), let data = try? JSONSerialization.data(withJSONObject: message) {
            request = data
        } else {
            request = Data("null".utf8)
        }
        let box = RequestContext(context)
        Task {
            let reply = await ReWordModel.handle(request)
            let object = (try? JSONSerialization.jsonObject(with: reply)) ?? ["ok": false, "code": "internal", "error": "No reply."]
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: object]
            box.context.completeRequest(returningItems: [response], completionHandler: nil)
        }
    }

}
