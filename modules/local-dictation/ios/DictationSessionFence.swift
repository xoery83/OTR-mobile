import Foundation

// Used only from the engine's MainActor. Epochs fence late callbacks after token reuse.
struct DictationLease: Equatable {
  let owner: UUID
  let sessionId: String
  let epoch = UUID()
}
final class DictationSessionFence {
  private struct Key: Hashable { let owner: UUID; let sessionId: String }
  private(set) var active: DictationLease?
  private var cancelledBeforeBegin = Set<Key>()
  private var retiredOwners = Set<UUID>()
  private var known: [Key] = []
  private var saturated = false
  var pendingCancellationCount: Int { cancelledBeforeBegin.count }

  private func valid(_ value: String) -> Bool {
    !value.isEmpty && value.utf8.count <= 80
      && value.unicodeScalars.allSatisfy { (0x21...0x7E).contains($0.value) }
  }
  func begin(owner: UUID, sessionId: String) throws -> DictationLease {
    guard valid(sessionId), !saturated else { throw DictationFailure.failed }
    let key = Key(owner: owner, sessionId: sessionId)
    guard !retiredOwners.contains(owner), !cancelledBeforeBegin.contains(key)
    else { throw DictationFailure.interrupted }
    guard active == nil, !known.contains(key) else { throw DictationFailure.failed }
    let lease = DictationLease(owner: owner, sessionId: sessionId)
    active = lease
    // Recent known tokens make normal post-error/final defensive cancellation a no-op.
    if !known.contains(key) {
      if known.count == 256 { known.removeFirst() }
      known.append(key)
    }
    return lease
  }
  func current(_ lease: DictationLease) -> Bool { active == lease }
  func matching(owner: UUID, sessionId: String) -> DictationLease? {
    guard let lease = active, lease.owner == owner, lease.sessionId == sessionId else { return nil }
    return lease
  }
  func requestCancel(owner: UUID, sessionId: String) -> DictationLease? {
    guard valid(sessionId), !retiredOwners.contains(owner) else { return nil }
    if let lease = matching(owner: owner, sessionId: sessionId) { return lease }
    let key = Key(owner: owner, sessionId: sessionId)
    guard !known.contains(key), !cancelledBeforeBegin.contains(key) else { return nil }
    // Never evict or expire a pre-begin cancellation and accidentally revive a late start.
    guard cancelledBeforeBegin.count < 128 else { saturated = true; return nil }
    cancelledBeforeBegin.insert(key)
    return nil
  }
  func retire(owner: UUID) {
    if retiredOwners.contains(owner) { return }
    if retiredOwners.count < 128 { retiredOwners.insert(owner) } else { saturated = true }
    if active?.owner == owner { active = nil }
    cancelledBeforeBegin = cancelledBeforeBegin.filter { $0.owner != owner }
    known.removeAll { $0.owner == owner }
  }
  @discardableResult func release(_ lease: DictationLease) -> Bool {
    guard current(lease) else { return false }
    active = nil
    return true
  }
}
enum DictationFailure: String, Error, LocalizedError {
  case permission, unavailable, interrupted, failed, timeout, handoff
  var errorDescription: String? { rawValue }
}
func checkedDictationTranscript(_ text: String) throws -> String {
  guard text.count <= 4096 else { throw DictationFailure.failed }
  return text
}

// Streaming recognizers may restart their current hypothesis after silence.
// Keep completed phrases while allowing ordinary partial callbacks to revise the live phrase.
struct DictationTranscript {
  private var completed = ""
  private var live = ""
  private var separator = " "
  private var previousRange: ClosedRange<TimeInterval>?
  private var hadMetadata = false

  mutating func update(_ text: String, range: ClosedRange<TimeInterval>?,
                       hasMetadata: Bool) -> String {
    let candidate = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !candidate.isEmpty else {
      if hasMetadata { hadMetadata = true }
      return rendered
    }

    let earlierAudio = previousRange.map { previous in
      range.map { $0.lowerBound < previous.lowerBound && $0.upperBound >= previous.upperBound - 0.05 } ?? false
    } ?? false
    let separateRange = previousRange.map { previous in
      range.map { $0.lowerBound > previous.lowerBound && $0.lowerBound >= previous.upperBound - 0.05 } ?? false
    } ?? false
    if !separateRange && !completed.isEmpty {
      if candidate == completed { return rendered }
      if candidate.hasPrefix(completed) {
        let remainder = candidate.dropFirst(completed.count)
        if let first = remainder.first, earlierAudio || first.isWhitespace || first.isPunctuation {
          separator = first.isWhitespace ? " " : ""
          live = String(remainder).trimmingCharacters(in: .whitespacesAndNewlines)
          // Frame later suffix-only callbacks against the current phrase, not
          // the full range just used to recognize this cumulative packet.
          hadMetadata = hasMetadata
          return rendered
        }
      }
    }
    let overlaps = live.isEmpty || candidate.hasPrefix(live) || live.hasPrefix(candidate)
    if !live.isEmpty && (separateRange || (hadMetadata && !hasMetadata && !overlaps)) {
      completed = rendered
      separator = " "
      previousRange = nil
    }
    live = candidate
    if let range { previousRange = range }
    hadMetadata = hasMetadata
    return rendered
  }

  private var rendered: String {
    if completed.isEmpty { return live }
    if live.isEmpty { return completed }
    return completed + (live.first?.isPunctuation == true ? "" : separator) + live
  }
}

func importSpeechLocales(_ identifiers: [String]) -> [String] {
  identifiers.filter { identifier in
    let language = Locale.Language(identifier: identifier)
    return language.languageCode?.identifier != "en" || language.region?.identifier == "US"
  }
}

func dictationLocaleCandidates(preferred: [String], supported: [String]) -> [String] {
  let locales = supported.map { ($0, Locale.Language(identifier: $0)) }
  var seen: Set<String> = []
  var result: [String] = []
  for preference in preferred {
    let language = Locale.Language(identifier: preference)
    guard let code = language.languageCode, code.identifier != "und" else { continue }
    let maximal = language.maximalIdentifier
    let script = Locale.Language(identifier: maximal).script
    let exact = preference.replacingOccurrences(of: "-", with: "_").lowercased()
    let matching = locales.filter { _, candidate in
      candidate.languageCode == code && Locale.Language(identifier: candidate.maximalIdentifier).script == script
    }
    let ranked = matching.filter { $0.0.replacingOccurrences(of: "-", with: "_").lowercased() == exact }
      + matching.filter { $0.1.maximalIdentifier == maximal } + matching
    for (identifier, _) in ranked where seen.insert(identifier).inserted {
      result.append(identifier)
    }
  }
  return result
}


enum DictationHandoffEvent {
  static let drainLimit: TimeInterval = 3
  case partial, final, failure, deadline

  enum Resolution { case wait, advance, abort }
  var resolution: Resolution {
    switch self {
    case .partial: return .wait
    case .final: return .advance
    case .failure, .deadline: return .abort
    }
  }
}

func joinDictationSegments(_ previous: String, _ next: String) -> String {
  guard !previous.isEmpty else { return next }
  guard let first = next.first else { return previous }
  return previous + (first.isPunctuation ? "" : " ") + next
}
