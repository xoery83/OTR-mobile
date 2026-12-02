import AVFoundation
import Foundation
import Speech
import UIKit

// Carries only the already-sanitized failure facts to the private module adapter.
struct DictationStartFailure: Error {
  let failure: DictationFailure
  let diagnostic: DictationDiagnostic
}

// AVAudioEngine delivers buffers off-main. Closing the gate precedes endAudio/cancel.
private final class DictationAudioInput {
  private let lock = NSLock()
  private var capturing = true
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var buffered: [AVAudioPCMBuffer] = []
  private var bufferedBytes = 0
  private var droppedAudio = false

  init(_ request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }

  func append(_ buffer: AVAudioPCMBuffer) {
    lock.lock(); defer { lock.unlock() }
    guard capturing else { return }
    if let request { request.append(buffer); return }
    let source = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
    let bytes = source.reduce(0) { $0 + Int($1.mDataByteSize) }
    // The tap owns its buffer. Copy only during the handoff, up to 2 MiB in memory.
    guard bytes > 0 else { return }
    guard bytes <= 2_097_152 - bufferedBytes,
      let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength)
    else { droppedAudio = true; return }
    copy.frameLength = buffer.frameLength
    let destination = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
    guard source.count == destination.count else { droppedAudio = true; return }
    for (from, to) in zip(source, destination) {
      guard let src = from.mData, let dst = to.mData, to.mDataByteSize >= from.mDataByteSize
      else { droppedAudio = true; return }
      dst.copyMemory(from: src, byteCount: Int(from.mDataByteSize))
    }
    buffered.append(copy)
    bufferedBytes += bytes
  }

  func beginHandoff() {
    lock.lock(); defer { lock.unlock() }
    request?.endAudio()
    request = nil
  }

  func activate(_ next: SFSpeechAudioBufferRecognitionRequest) -> Bool {
    lock.lock(); defer { lock.unlock() }
    guard !droppedAudio else { next.endAudio(); return false }
    for buffer in buffered { next.append(buffer) }
    buffered.removeAll()
    bufferedBytes = 0
    if capturing { request = next } else { next.endAudio() }
    return true
  }

  func finish(discard: Bool) {
    lock.lock(); defer { lock.unlock() }
    capturing = false
    request?.endAudio()
    request = nil
    if discard { buffered.removeAll(); bufferedBytes = 0 }
  }
}

@MainActor final class LocalDictationEngine {
  static let shared = LocalDictationEngine()
  typealias Emit = (String, [String: Any]) -> Void
  private enum Phase { case starting, listening, finishing }
  private final class Segment {
    let id = UUID()
    let recognizer: SFSpeechRecognizer
    let request = SFSpeechAudioBufferRecognitionRequest()
    var task: SFSpeechRecognitionTask?
    var transcript = DictationTranscript()
    var text = ""

    init(_ recognizer: SFSpeechRecognizer) {
      self.recognizer = recognizer
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = true
      request.taskHint = .dictation
    }
  }
  private final class Session {
    let lease: DictationLease
    let emit: Emit
    var phase = Phase.starting
    let displayLanguage: String
    var committedText = ""
    var segment: Segment?
    var pendingSegment: Segment?
    var handoffDeadline: Timer?
    var diagnosticPhase = DictationDiagnosticPhase.capability
    var sampleRateValid: Bool?
    var channelCountValid: Bool?
    var engine: AVAudioEngine?
    var input: DictationAudioInput?
    var tapped = false
    var audioActive = false
    var previousAudio: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
    var awaitingForeground: CheckedContinuation<Bool, Never>?
    var deadline: Timer?
    var finishDeadline: Timer?
    init(_ lease: DictationLease, displayLanguage: String, emit: @escaping Emit) {
      self.lease = lease
      self.displayLanguage = displayLanguage
      self.emit = emit
    }
  }
  private let fence = DictationSessionFence()
  private var active: Session?
  private var observers: [NSObjectProtocol] = []

  private init() {
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        // Evaluate the session at notification delivery. Permission prompts can
        // resign active before the engine acquires any audio.
        if let session = self?.active, session.phase != .starting {
          self?.finish(session.lease, error: .interrupted, diagnostic: DictationDiagnostic(.applicationInactive))
        }
      }
    })
    observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.resumeForeground(true)
      }
    })
    observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        if let lease = self?.active?.lease { self?.finish(lease, error: .interrupted, diagnostic: DictationDiagnostic(.applicationBackground)) }
      }
    })
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
      MainActor.assumeIsolated {
        if let session = self?.active, session.audioActive {
          self?.finish(session.lease, error: .interrupted, diagnostic: DictationDiagnostic(.audioInterruption))
        }
      }
    })
    observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        if let session = self?.active, session.audioActive {
          self?.finish(session.lease, error: .interrupted, diagnostic: DictationDiagnostic(.audioReset))
        }
      }
    })
  }

  private func resumeForeground(_ ready: Bool) {
    let waiting = active?.awaitingForeground
    active?.awaitingForeground = nil
    waiting?.resume(returning: ready)
  }

  private func awaitForeground(_ session: Session) async -> Bool {
    switch UIApplication.shared.applicationState {
    case .active: return true
    case .inactive:
      return await withCheckedContinuation { session.awaitingForeground = $0 }
    default: return false
    }
  }

  func start(owner: UUID, sessionId: String, displayLanguage: String, keyboard: String?, emit: @escaping Emit) async throws {
    let lease = try fence.begin(owner: owner, sessionId: sessionId)
    let session = Session(lease, displayLanguage: displayLanguage, emit: emit)
    active = session
    state(session, "starting")
    session.deadline = Timer(timeInterval: 60, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.finish(lease, error: .timeout, diagnostic: DictationDiagnostic(.deadline)) }
    }
    if let deadline = session.deadline { RunLoop.main.add(deadline, forMode: .common) }
    do {
      guard let recognizer = DictationLanguage.makeRecognizer(keyboard: keyboard)
      else { throw DictationFailure.unavailable }
      guard Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") is String,
        Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") is String
      else { throw DictationFailure.unavailable }
      // Authorization is requested only in response to this explicit start call.
      session.diagnosticPhase = .speechPermission
      let speech = await speechPermission()
      guard fence.current(lease) else { throw DictationFailure.interrupted }
      guard speech else { throw DictationFailure.permission }
      session.diagnosticPhase = .microphonePermission
      let microphone = await microphonePermission()
      guard fence.current(lease) else { throw DictationFailure.interrupted }
      guard microphone else { throw DictationFailure.permission }
      session.diagnosticPhase = .application
      guard await awaitForeground(session), fence.current(lease),
        UIApplication.shared.applicationState == .active else { throw DictationFailure.interrupted }
      session.diagnosticPhase = .capability
      guard recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else { throw DictationFailure.unavailable }
      let audio = AVAudioSession.sharedInstance()
      session.previousAudio = (audio.category, audio.mode, audio.categoryOptions)
      session.diagnosticPhase = .audioCategory
      try audio.setCategory(.record, mode: .measurement)
      session.diagnosticPhase = .audioActivation
      try audio.setActive(true)
      session.audioActive = true
      let engine = AVAudioEngine()
      session.engine = engine
      session.diagnosticPhase = .audioFormat
      let format = engine.inputNode.outputFormat(forBus: 0)
      session.sampleRateValid = format.sampleRate.isFinite && format.sampleRate > 0
      session.channelCountValid = format.channelCount > 0
      guard session.sampleRateValid == true, session.channelCountValid == true else { throw DictationFailure.unavailable }
      let segment = Segment(recognizer)
      let input = DictationAudioInput(segment.request)
      session.input = input
      engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in input.append(buffer) }
      session.tapped = true
      startSegment(segment, in: session)
      session.diagnosticPhase = .audioEngine
      engine.prepare()
      try engine.start()
      session.phase = .listening
      state(session, "listening")
    } catch {
      let failure = error as? DictationFailure ?? .failed
      let diagnostic = DictationDiagnostic(session.diagnosticPhase, error: error is DictationFailure ? nil : error, sampleRateValid: session.sampleRateValid, channelCountValid: session.channelCountValid)
      finish(lease, error: failure, diagnostic: diagnostic)
      throw DictationStartFailure(failure: failure, diagnostic: diagnostic)
    }
  }

  private func startSegment(_ segment: Segment, in session: Session) {
    let lease = session.lease
    let segmentId = segment.id
    session.segment = segment
    segment.task = segment.recognizer.recognitionTask(with: segment.request) { [weak self] result, error in
      Task { @MainActor in
        guard let self, self.fence.current(lease), let current = self.active,
          let activeSegment = current.segment, activeSegment.id == segmentId else { return }
        if let result {
          let transcription = result.bestTranscription
          let range: ClosedRange<TimeInterval>?
          if let first = transcription.segments.first, let last = transcription.segments.last,
            first.timestamp.isFinite, first.timestamp >= 0, last.timestamp.isFinite,
            last.timestamp >= first.timestamp, last.duration.isFinite, last.duration > 0,
            (last.timestamp + last.duration).isFinite {
            range = first.timestamp...(last.timestamp + last.duration)
          } else {
            range = nil
          }
          activeSegment.text = activeSegment.transcript.update(transcription.formattedString, range: range,
            hasMetadata: result.speechRecognitionMetadata != nil)
          let combined = joinDictationSegments(current.committedText, activeSegment.text)
          guard let text = try? checkedDictationTranscript(combined)
          else { self.finish(lease, error: .failed, diagnostic: DictationDiagnostic(.transcriptLimit)); return }
          current.emit("transcript", ["sessionId": lease.sessionId, "text": text,
            "isFinal": result.isFinal && current.pendingSegment == nil])
        }
        if let next = current.pendingSegment {
          self.resolveHandoff(current, next: next, event: result?.isFinal == true ? .final : error == nil ? .partial : .failure)
        } else if result?.isFinal == true {
          self.finish(lease)
        } else if let error {
          self.finish(lease, error: .failed, diagnostic: DictationDiagnostic(.recognition,
            error: error, sampleRateValid: current.sampleRateValid, channelCountValid: current.channelCountValid))
        }
      }
    }
  }

  func changeLanguage(owner: UUID, sessionId: String, identifier: String) -> Bool {
    guard let lease = fence.matching(owner: owner, sessionId: sessionId), let session = active,
      session.phase == .listening, session.pendingSegment == nil,
      let old = session.segment, let input = session.input else { return false }
    if old.recognizer.locale.identifier == identifier {
      DictationLanguage.rememberExplicitChoice(identifier)
      return true
    }
    guard let recognizer = DictationLanguage.availableRecognizer(identifier) else { return false }
    let next = Segment(recognizer)
    session.pendingSegment = next
    DictationLanguage.rememberExplicitChoice(identifier)
    input.beginHandoff()
    old.task?.finish()
    state(session, "listening")
    let deadline = Timer(timeInterval: DictationHandoffEvent.drainLimit, repeats: false) { [weak self] _ in
      Task { @MainActor in
        guard let self, self.fence.current(lease), let current = self.active,
          current.pendingSegment?.id == next.id else { return }
        self.resolveHandoff(current, next: next, event: .deadline)
      }
    }
    session.handoffDeadline = deadline
    RunLoop.main.add(deadline, forMode: .common)
    return true
  }

  private func resolveHandoff(_ session: Session, next: Segment, event: DictationHandoffEvent) {
    switch event.resolution {
    case .wait:
      return
    case .abort:
      finish(session.lease, error: .handoff, diagnostic: DictationDiagnostic(.recognition))
      return
    case .advance:
      break
    }
    session.handoffDeadline?.invalidate()
    session.handoffDeadline = nil
    let old = session.segment
    session.committedText = joinDictationSegments(session.committedText, old?.text ?? "")
    session.segment = nil
    session.pendingSegment = nil
    old?.task?.cancel()
    startSegment(next, in: session)
    guard session.input?.activate(next.request) == true else {
      finish(session.lease, error: .handoff, diagnostic: DictationDiagnostic(.recognition))
      return
    }
    if session.phase == .finishing { finishSegment(session) }
    else { state(session, "listening") }
  }

  func stop(owner: UUID, sessionId: String) {
    guard let lease = fence.matching(owner: owner, sessionId: sessionId), let session = active else {
      _ = fence.requestCancel(owner: owner, sessionId: sessionId)
      return
    }
    if session.phase == .starting { finish(lease); return }
    guard session.phase == .listening else { return }
    session.phase = .finishing
    state(session, "finishing")
    stopAudio(session, discard: false)
    if session.pendingSegment == nil { finishSegment(session) }
  }

  private func finishSegment(_ session: Session) {
    let lease = session.lease
    session.segment?.task?.finish()
    session.finishDeadline = Timer(timeInterval: 3, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.finish(lease, error: .timeout, diagnostic: DictationDiagnostic(.finishDeadline)) }
    }
    if let deadline = session.finishDeadline { RunLoop.main.add(deadline, forMode: .common) }
  }
  func cancel(owner: UUID, sessionId: String) {
    guard let lease = fence.requestCancel(owner: owner, sessionId: sessionId) else { return }
    finish(lease)
  }
  func destroy(owner: UUID) {
    if let lease = active?.lease, lease.owner == owner { finish(lease) }
    fence.retire(owner: owner)
  }
  private func state(_ session: Session, _ status: String, error: DictationFailure? = nil, diagnostic: DictationDiagnostic? = nil) {
    var body: [String: Any] = ["sessionId": session.lease.sessionId, "status": status]
    if status == "listening", let segment = session.segment {
      body["language"] = DictationLanguage.label(segment.recognizer.locale.identifier, displayLanguage: session.displayLanguage)
      body["switchingLanguage"] = session.pendingSegment != nil
    }
    if let error { body["error"] = error.rawValue; if let diagnostic { body["diagnostic"] = diagnostic.body } }
    session.emit("state", body)
  }
  private func stopAudio(_ session: Session, discard: Bool) {
    session.input?.finish(discard: discard)
    session.engine?.stop()
    if session.tapped { session.engine?.inputNode.removeTap(onBus: 0); session.tapped = false }
    let audio = AVAudioSession.sharedInstance()
    if session.audioActive {
      try? audio.setActive(false, options: .notifyOthersOnDeactivation)
      session.audioActive = false
    }
    if let previous = session.previousAudio {
      try? audio.setCategory(previous.0, mode: previous.1, options: previous.2)
      session.previousAudio = nil
    }
  }
  private func finish(_ lease: DictationLease, error: DictationFailure? = nil, diagnostic: DictationDiagnostic? = nil) {
    guard fence.release(lease), let session = active else { return }
    resumeForeground(false)
    active = nil // Fence callbacks before cancelling tasks or releasing audio resources.
    session.deadline?.invalidate(); session.finishDeadline?.invalidate()
    session.handoffDeadline?.invalidate()
    session.pendingSegment = nil
    stopAudio(session, discard: true)
    session.segment?.task?.cancel(); session.segment = nil
    state(session, error == nil ? "stopped" : "error", error: error, diagnostic: diagnostic)
  }
  private func speechPermission() async -> Bool {
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: return true
    case .notDetermined:
      return await withCheckedContinuation { continuation in
        SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
      }
    default: return false
    }
  }
  private func microphonePermission() async -> Bool {
    let audio = AVAudioSession.sharedInstance()
    switch audio.recordPermission {
    case .granted: return true
    case .undetermined:
      return await withCheckedContinuation { continuation in
        audio.requestRecordPermission { continuation.resume(returning: $0) }
      }
    default: return false
    }
  }
}
