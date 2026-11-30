import ExpoModulesCore
import Foundation
import UIKit

public final class OtrChatGptDraftModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OtrChatGptDraft")

    AsyncFunction("openDraft") { (prompt: String, promise: Promise) in
      self.openDraft(host: "chatgpt.com", path: "/", prompt: prompt, promise: promise)
    }.runOnQueue(.main)

    AsyncFunction("openClaudeDraft") { (prompt: String, promise: Promise) in
      self.openDraft(host: "claude.ai", path: "/new", prompt: prompt, promise: promise)
    }.runOnQueue(.main)
  }

  private func openDraft(host: String, path: String, prompt: String, promise: Promise) {
    var components = URLComponents()
    components.scheme = "https"
    components.host = host
    components.path = path
    components.queryItems = [URLQueryItem(name: "q", value: prompt)]
    guard let url = components.url else {
      promise.resolve(false)
      return
    }
    UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { opened in
      promise.resolve(opened)
    }
  }
}
