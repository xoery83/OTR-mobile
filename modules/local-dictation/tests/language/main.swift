import Foundation

let locales = ["en-GB", "en-US", "fr-FR", "zh-CN", "zh-TW"]
func first(_ preferred: String...) -> String? {
  dictationLocaleCandidates(preferred: preferred, supported: locales).first
}
precondition(first("en-GB", "zh-CN", "en") == "en-GB", "last successful language wins over keyboard")
precondition(first("zh-Hans", "en-US") == "zh-CN", "Chinese keyboard wins over English system")
precondition(first("zh-Hant", "en-US") == "zh-TW", "Traditional Chinese keeps its script")
precondition(first("en", "zh-Hans") == "en-US", "English iOS preferences win over the Chinese keyboard fallback")
precondition(first("emoji", "mul", "en-GB") == "en-GB", "non-language keyboards are skipped")
precondition(first("es", "fr") == "fr-FR", "an unsupported preference does not block the next one")
precondition(first("zh-Hant", "en") != "zh-CN", "language-only matching must not cross Chinese scripts")
print("Dictation locale priority, regional matches and Chinese scripts PASS")


var committed = joinDictationSegments("", "Fly to Auckland")
committed = joinDictationSegments(committed, "住和平饭店")
precondition(joinDictationSegments(committed, "from March 20") == "Fly to Auckland 住和平饭店 from March 20")
precondition(joinDictationSegments(committed, "") == committed, "empty handoff keeps words already committed")
precondition(joinDictationSegments(committed, "。") == committed + "。", "punctuation does not introduce extra space")
print("Dictation preserves committed text over English → Chinese → English handoffs")


func drain(_ events: [(TimeInterval, DictationHandoffEvent)]) -> DictationHandoffEvent.Resolution {
  let scheduled = (events + [(DictationHandoffEvent.drainLimit, .deadline)]).sorted { $0.0 < $1.0 }
  return scheduled.lazy.map { $0.1.resolution }.first { $0 != .wait }!
}
precondition(drain([(0.1, .partial), (0.9, .final)]) == .advance, "a final past the old deadline completes the drain")
precondition(drain([(1.1, .final)]) == .advance, "the first text may arrive only with the final")
precondition(drain([(0.1, .partial), (3.1, .final)]) == .abort, "a late final cannot silently promote incomplete text")
precondition(drain([(0.2, .failure)]) == .abort, "a recognizer error is not a completed segment")
print("Dictation drain accepts late finals inside the bound and fails explicitly without one")


let importChoices = importSpeechLocales(["en_GB", "en_US", "en-AU", "zh_CN", "zh_TW", "fr_FR"])
precondition(importChoices == ["en_US", "zh_CN", "zh_TW", "fr_FR"], "only US English remains")
precondition(dictationLocaleCandidates(preferred: ["en-GB", "zh-CN"], supported: importChoices).first == "en_US", "old English preference resolves to US English")
