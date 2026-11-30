import ExpoModulesCore
import Foundation
import UIKit

public final class OtrChatGptDraftModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OtrChatGptDraft")

    AsyncFunction("openDraft") { (prompt: String, promise: Promise) in
      var components = URLComponents()
      components.scheme = "https"
      components.host = "chatgpt.com"
      components.path = "/"
      components.queryItems = [URLQueryItem(name: "q", value: prompt)]
      guard let url = components.url else {
        promise.resolve(false)
        return
      }
      UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { opened in
        promise.resolve(opened)
      }
    }.runOnQueue(.main)
  }
}
