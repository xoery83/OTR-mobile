import ExpoModulesCore
import Foundation

public final class SettlementPdfModule: Module {
  private static let processDirectory = UUID().uuidString
  private let queue = DispatchQueue(label: "art.xoery.otr.settlement-pdf", qos: .userInitiated)
  private let mutex = NSLock()
  private var active: UUID?
  private var cancelled = false

  public func definition() -> ModuleDefinition {
    Name("SettlementPdf")
    Function("cancel") { (id: String) in
      self.mutex.lock()
      defer { self.mutex.unlock() }
      if self.active?.uuidString.lowercased() == id.lowercased() { self.cancelled = true }
    }
    AsyncFunction("render") { (id: String, filename: String, json: String) -> String in
      let token = try Self.token(id)
      guard Self.valid(filename), json.utf8.count <= 16_000_000 else { throw FileError.invalid }
      self.mutex.lock()
      self.active = token
      self.cancelled = false
      self.mutex.unlock()
      defer {
        self.mutex.lock()
        self.active = nil
        self.mutex.unlock()
      }
      let layout = try JSONDecoder().decode(SettlementPdfLayout.self, from: Data(json.utf8))
      let data = try SettlementPdfRenderer.render(layout) {
        self.mutex.lock()
        defer { self.mutex.unlock() }
        return self.cancelled
      }
      let folder = try Self.cacheFolder(token)
      do {
        let uri = folder.appendingPathComponent(filename, isDirectory: false)
        try data.write(to: uri, options: [.atomic, .completeFileProtection])
        return uri.absoluteString
      } catch {
        try? FileManager.default.removeItem(at: folder)
        throw error
      }
    }.runOnQueue(queue)

    AsyncFunction("archive") { (id: String, filename: String, partition: String) -> Void in
      let token = try Self.token(id)
      guard Self.valid(filename), partition.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
        else { throw FileError.invalid }
      let cached = try Self.cacheFolder(token, create: false).appendingPathComponent(filename)
      let manager = FileManager.default
      guard manager.isReadableFile(atPath: cached.path) else { throw FileError.invalid }
      let archive = try Self.archiveUrl(token, filename: filename, partition: partition, create: true)
      guard !manager.fileExists(atPath: archive.path) else { throw FileError.invalid }
      try Data(contentsOf: cached).write(to: archive, options: [.atomic, .completeFileProtection])
    }.runOnQueue(queue)

    AsyncFunction("discardArchive") { (id: String, filename: String, partition: String) in
      let archive = try Self.archiveUrl(Self.token(id), filename: filename, partition: partition, create: false)
      if FileManager.default.fileExists(atPath: archive.path) { try FileManager.default.removeItem(at: archive) }
    }.runOnQueue(queue)

    AsyncFunction("discard") { (id: String) in
      let folder = try Self.cacheFolder(Self.token(id), create: false)
      if FileManager.default.fileExists(atPath: folder.path) { try FileManager.default.removeItem(at: folder) }
    }.runOnQueue(queue)

    OnCreate {
      // Only previous-process staging is eligible. The directory is never the
      // Document archive or an external share recipient's copy.
      self.queue.async {
        guard let root = try? Self.cacheRoot(), let entries = try? FileManager.default.contentsOfDirectory(
          at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
        else { return }
        for entry in entries where UUID(uuidString: entry.lastPathComponent) != nil &&
            entry.lastPathComponent != Self.processDirectory {
          try? FileManager.default.removeItem(at: entry)
        }
      }
    }
  }

  private enum FileError: Error { case invalid }
  private static func token(_ value: String) throws -> UUID {
    guard let token = UUID(uuidString: value) else { throw FileError.invalid }
    return token
  }
  private static func valid(_ filename: String) -> Bool {
    filename.hasSuffix(".pdf") && !filename.hasPrefix(".") && filename.utf8.count <= 240 &&
      filename.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)) == nil
  }
  private static func archiveUrl(_ token: UUID, filename: String, partition: String, create: Bool) throws -> URL {
    guard valid(filename), partition.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
      else { throw FileError.invalid }
    let root = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: create)
      .appendingPathComponent("Settlement Statements", isDirectory: true)
    let folder = root.appendingPathComponent(partition, isDirectory: true)
    if create {
      try prepare(folder)
      try excludeFromBackup(root)
    }
    return folder.appendingPathComponent(String(filename.dropLast(4)) + "_" + token.uuidString.prefix(8) + ".pdf")
  }
  private static func cacheRoot() throws -> URL {
    try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("Settlement PDF Staging", isDirectory: true)
  }
  private static func cacheFolder(_ id: UUID, create: Bool = true) throws -> URL {
    let url = try cacheRoot()
      .appendingPathComponent(processDirectory, isDirectory: true)
      .appendingPathComponent(id.uuidString, isDirectory: true)
    if create { try prepare(url) }
    return url
  }
  private static func prepare(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.complete])
    try excludeFromBackup(url)
  }
  private static func excludeFromBackup(_ url: URL) throws {
    var destination = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try destination.setResourceValues(values)
  }
}
