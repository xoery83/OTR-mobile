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
