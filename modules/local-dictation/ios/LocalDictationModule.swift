import ExpoModulesCore
import Foundation
import Speech
import UIKit

public final class LocalDictationModule: Module {
  private let owner = UUID()
  public func definition() -> ModuleDefinition {
    Name("OTRLocalDictation")
    Events("transcript", "state")
    AsyncFunction("selectedLanguage") { (displayLanguage: String) in
      MainActor.assumeIsolated { DictationLanguage.label(DictationLanguage.selected, displayLanguage: displayLanguage) }
    }.runOnQueue(.main)
    AsyncFunction("languageOptions") { (displayLanguage: String) in
      MainActor.assumeIsolated { DictationLanguage.options(displayLanguage: displayLanguage) }
    }.runOnQueue(.main)
    AsyncFunction("selectLanguage") { (identifier: String) in
      MainActor.assumeIsolated { DictationLanguage.setSelected(identifier) }
    }.runOnQueue(.main)
    AsyncFunction("start") { [weak self] (sessionId: String, locale: String, inputTag: Int?) async -> [String: Any]? in
      do {
        guard let owner = self?.owner else { throw DictationFailure.interrupted }
        let keyboard = await MainActor.run {
          inputTag.flatMap { self?.appContext?.findView(withTag: $0, ofType: UIView.self) }
            .flatMap { DictationLanguage.keyboardLanguage(in: $0) }
        }
        try await LocalDictationEngine.shared.start(owner: owner, sessionId: sessionId, uiLanguage: locale, keyboard: keyboard) { [weak self] name, body in
          self?.sendEvent(name, body)
        }
        return nil
      } catch let value as DictationStartFailure {
        // Expo errors expose only code/message. A private result envelope avoids
        // serializing diagnostic facts into an Error description or NSError cause.
        return ["error": value.failure.rawValue, "diagnostic": value.diagnostic.body]
      } catch let value as DictationFailure {
        return ["error": value.rawValue]
      } catch {
        return ["error": DictationFailure.failed.rawValue]
      }
    }
    AsyncFunction("stop") { [weak self] (sessionId: String) async in
      guard let owner = self?.owner else { return }
      await LocalDictationEngine.shared.stop(owner: owner, sessionId: sessionId)
    }
    AsyncFunction("cancel") { [weak self] (sessionId: String) async in
      guard let owner = self?.owner else { return }
      await LocalDictationEngine.shared.cancel(owner: owner, sessionId: sessionId)
    }
    let owner = self.owner
    OnDestroy {
      Task { @MainActor in LocalDictationEngine.shared.destroy(owner: owner) }
    }
  }
}

@MainActor enum DictationLanguage {
  static let automatic = "auto"
  private static let selectedKey = "otr.speechRecognition.language"
  private static let lastUsedKey = "otr.speechRecognition.lastUsed"
  static var selected: String { UserDefaults.standard.string(forKey: selectedKey) ?? automatic }

  private static var supported: [String] {
    SFSpeechRecognizer.supportedLocales().map(\.identifier).sorted()
  }

  private static func onDevice(_ identifier: String) -> SFSpeechRecognizer? {
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: identifier)),
      recognizer.supportsOnDeviceRecognition else { return nil }
    return recognizer
  }

  static func label(_ identifier: String, displayLanguage: String) -> [String: String] {
    ["id": identifier, "label": Locale(identifier: displayLanguage).localizedString(forIdentifier: identifier) ?? identifier]
  }

  static func options(displayLanguage: String) -> [[String: String]] {
    return supported.compactMap { identifier in
      guard onDevice(identifier) != nil else { return nil }
      return label(identifier, displayLanguage: displayLanguage)
    }.sorted { ($0["label"] ?? "").localizedStandardCompare($1["label"] ?? "") == .orderedAscending }
  }

  static func setSelected(_ identifier: String) -> Bool {
    guard identifier == automatic || (supported.contains(identifier) && onDevice(identifier) != nil) else { return false }
    UserDefaults.standard.set(identifier, forKey: selectedKey)
    return true
  }

  static func makeRecognizer(keyboard: String?, uiLanguage: String) -> SFSpeechRecognizer? {
    let supportedLocales = supported
    if selected != automatic {
      guard supportedLocales.contains(selected), let recognizer = onDevice(selected),
        recognizer.isAvailable else { return nil }
      return recognizer
    }

    let lastUsed = UserDefaults.standard.string(forKey: lastUsedKey)
    let preferred = [lastUsed, keyboard].compactMap { $0 } + Locale.preferredLanguages
      + UITextInputMode.activeInputModes.compactMap(\.primaryLanguage) + [uiLanguage]
    let candidates = dictationLocaleCandidates(preferred: preferred, supported: supportedLocales)
    for identifier in candidates {
      if let recognizer = onDevice(identifier), recognizer.isAvailable { return recognizer }
    }
    return nil
  }

  static func recordUse(_ locale: Locale) {
    if UserDefaults.standard.string(forKey: lastUsedKey) != locale.identifier {
      UserDefaults.standard.set(locale.identifier, forKey: lastUsedKey)
    }
  }

  static func keyboardLanguage(in view: UIView) -> String? {
    if let input = view as? UITextView { return input.textInputMode?.primaryLanguage }
    for child in view.subviews {
      if let language = keyboardLanguage(in: child) { return language }
    }
    return nil
  }
}
