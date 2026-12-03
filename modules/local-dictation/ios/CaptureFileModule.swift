import Foundation
import UniformTypeIdentifiers
import ImageIO

// Staging retains metadata; explicit preview decodes only a bounded, transient thumbnail.
enum CaptureFileFailure: String, Error, LocalizedError {
  case limit = "CAPTURE_FILE_LIMIT", invalid = "CAPTURE_FILE_INVALID"
  case expired = "CAPTURE_FILE_LEASE_EXPIRED", opened = "CAPTURE_FILE_ALREADY_OPEN"
  case notOpen = "CAPTURE_FILE_NOT_OPEN", read = "CAPTURE_FILE_READ_FAILED"
  case busy = "CAPTURE_FILE_PICKER_BUSY", presenter = "CAPTURE_FILE_PRESENTER_UNAVAILABLE"
  var errorDescription: String? { rawValue }
}

// NSItemProvider deletes its temporary file when the callback returns.
final class CapturePhotoFile {
  static let maxBytes = 10 * 1024 * 1024
  let url: URL
  private let directory: URL

  init(copying source: URL, type: UTType, into cache: URL) throws {
    guard source.isFileURL, type.conforms(to: .image) else { throw CaptureFileFailure.invalid }
    let values = try source.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true,
      let expected = values.fileSize, expected > 0 else { throw CaptureFileFailure.invalid }
    guard expected <= Self.maxBytes else { throw CaptureFileFailure.limit }
    let sourceType = UTType(filenameExtension: source.pathExtension)
    let name: String
    if let sourceType, sourceType.conforms(to: .image), sourceType.conforms(to: type) {
      name = source.lastPathComponent
    } else if let ext = type.preferredFilenameExtension {
      name = "photo." + ext
    } else {
      throw CaptureFileFailure.invalid
    }

    let manager = FileManager.default
    let directory = cache.appendingPathComponent("otr-photo-" + UUID().uuidString, isDirectory: true)
    let url = directory.appendingPathComponent(name, isDirectory: false)
    try manager.createDirectory(at: directory, withIntermediateDirectories: false)
    do {
      guard manager.createFile(atPath: url.path, contents: nil) else { throw CaptureFileFailure.read }
      let input = try FileHandle(forReadingFrom: source)
      defer { try? input.close() }
      let output = try FileHandle(forWritingTo: url)
      defer { try? output.close() }
      var copied = 0
      while let chunk = try input.read(upToCount: min(65_536, Self.maxBytes - copied + 1)), !chunk.isEmpty {
        copied += chunk.count
        guard copied <= Self.maxBytes else { throw CaptureFileFailure.limit }
        try output.write(contentsOf: chunk)
      }
      guard copied == expected else { throw CaptureFileFailure.read }
    } catch {
      try? manager.removeItem(at: directory)
      throw error
    }
    self.directory = directory
    self.url = url
  }

  deinit { try? FileManager.default.removeItem(at: directory) }
}

final class CaptureFileLeaseStore {
  static let maxItems = 10
  static let maxRead = 65_536
  private final class Lease {
    let url: URL
    let scoped: Bool
    let photo: CapturePhotoFile?
    var handle: FileHandle?
    init(_ url: URL, scoped: Bool, photo: CapturePhotoFile?) {
      self.url = url; self.scoped = scoped; self.photo = photo
    }
  }
  private let lock = NSLock()
  private var leases: [String: Lease] = [:]
  private let startScope: (URL) -> Bool
  private let stopScope: (URL) -> Void
  init(startScope: @escaping (URL) -> Bool = { $0.startAccessingSecurityScopedResource() },
       stopScope: @escaping (URL) -> Void = { $0.stopAccessingSecurityScopedResource() }) {
    self.startScope = startScope; self.stopScope = stopScope
  }
  private func dispose(_ lease: Lease) {
    try? lease.handle?.close(); lease.handle = nil
    if lease.scoped { stopScope(lease.url) }
  }
  func stage(_ urls: [URL]) throws -> [[String: Any]] {
    try stage(urls, photo: nil)
  }
  func stage(_ photo: CapturePhotoFile) throws -> [[String: Any]] {
    try stage([photo.url], photo: photo)
  }
  private func stage(_ urls: [URL], photo: CapturePhotoFile?) throws -> [[String: Any]] {
    lock.lock(); defer { lock.unlock() }
    guard !urls.isEmpty, urls.count <= Self.maxItems,
      leases.count + urls.count <= Self.maxItems else { throw CaptureFileFailure.limit }
    var staged: [(String, Lease)] = []
    do {
      var result: [[String: Any]] = []
      for url in urls {
        guard url.isFileURL else { throw CaptureFileFailure.invalid }
        let lease = Lease(url, scoped: photo == nil && startScope(url), photo: photo)
        let token = UUID().uuidString.lowercased()
        staged.append((token, lease))
        let metadata = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard metadata.isRegularFile == true else { throw CaptureFileFailure.invalid }
        // A false scope result can be a normal picker-provided app-local URL.
        // Only the picker supplies URLs; JS can never pass a path to this store.
        var item: [String: Any] = ["token": token, "name": url.lastPathComponent]
        if let size = metadata.fileSize { item["size"] = size }
        item["mimeType"] = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        result.append(item)
      }
      for (token, lease) in staged { leases[token] = lease }
      return result
    } catch {
      for (_, lease) in staged { dispose(lease) }
      throw CaptureFileFailure.invalid
    }
  }
  func preview(_ token: String) throws -> String? {
    lock.lock(); defer { lock.unlock() }
    guard let lease = leases[token] else { throw CaptureFileFailure.expired }
    guard UTType(filenameExtension: lease.url.pathExtension)?.conforms(to: .image) == true,
      let size = try? lease.url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
      size > 0, size <= 20 * 1024 * 1024 else { return nil }
    // Downsample without a full-resolution decode; never expose the provider URL.
    guard let source = CGImageSourceCreateWithURL(lease.url as CFURL,
      [kCGImageSourceShouldCache: false] as CFDictionary),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 384,
        kCGImageSourceShouldCacheImmediately: true
      ] as CFDictionary) else { return nil }
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.75] as CFDictionary)
    guard CGImageDestinationFinalize(destination), data.length <= 256 * 1024 else { return nil }
    return "data:image/jpeg;base64," + (data as Data).base64EncodedString()
  }
  @discardableResult func open(_ token: String) throws -> Int {
    lock.lock(); defer { lock.unlock() }
    guard let lease = leases[token] else { throw CaptureFileFailure.expired }
    guard lease.handle == nil else { throw CaptureFileFailure.opened }
    do {
      let metadata = try lease.url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      guard metadata.isRegularFile == true, let size = metadata.fileSize, size >= 0 else { throw CaptureFileFailure.invalid }
      lease.handle = try FileHandle(forReadingFrom: lease.url)
      return size
    } catch {
      leases.removeValue(forKey: token); dispose(lease)
      throw CaptureFileFailure.read
    }
  }
  func read(_ token: String, maxBytes: Int) throws -> [String: Any] {
    guard (1...Self.maxRead).contains(maxBytes) else { throw CaptureFileFailure.limit }
    lock.lock(); defer { lock.unlock() }
    guard let lease = leases[token] else { throw CaptureFileFailure.expired }
    guard let handle = lease.handle else { throw CaptureFileFailure.notOpen }
    do {
      let data = try handle.read(upToCount: maxBytes) ?? Data()
      return ["base64": data.base64EncodedString(), "byteCount": data.count, "eof": data.isEmpty]
    } catch {
      leases.removeValue(forKey: token); dispose(lease)
      throw CaptureFileFailure.read
    }
  }
  func release(_ tokens: [String]) throws {
    guard tokens.count <= Self.maxItems else { throw CaptureFileFailure.limit }
    lock.lock(); defer { lock.unlock() }
    for token in tokens { if let lease = leases.removeValue(forKey: token) { dispose(lease) } }
  }
  func releaseAll() {
    lock.lock(); defer { lock.unlock() }
    let old = leases; leases.removeAll()
    for lease in old.values { dispose(lease) }
  }
  deinit { releaseAll() }
}

#if canImport(ExpoModulesCore) && canImport(UIKit) && canImport(PhotosUI)
import ExpoModulesCore
import UIKit
import PhotosUI

public final class CaptureFileModule: Module {
  private let picker = CaptureFilePicker()
  public func definition() -> ModuleDefinition {
    Name("OTRCaptureFiles")
    AsyncFunction("pick") { [weak self] (promise: Promise) in
      guard let self, let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject(CaptureFileFailure.presenter); return
      }
      self.picker.pick(from: presenter, promise: promise)
    }.runOnQueue(.main)
    AsyncFunction("pickPhoto") { [weak self] (promise: Promise) in
      guard let self, let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject(CaptureFileFailure.presenter); return
      }
      self.picker.pickPhoto(from: presenter, promise: promise)
    }.runOnQueue(.main)
    AsyncFunction("preview") { [weak self] (token: String) -> String? in
      guard let self else { throw CaptureFileFailure.expired }
      return try self.picker.store.preview(token)
    }
    AsyncFunction("open") { [weak self] (token: String) -> [String: Int] in
      guard let self else { throw CaptureFileFailure.expired }
      return ["size": try self.picker.store.open(token)]
    }
    AsyncFunction("read") { [weak self] (token: String, maxBytes: Int) -> String in
      guard let self else { throw CaptureFileFailure.expired }
      return try self.picker.store.read(token, maxBytes: maxBytes)["base64"] as! String
    }
    AsyncFunction("close") { [weak self] (token: String) in
      guard let self else { return }; try self.picker.store.release([token])
    }
    AsyncFunction("release") { [weak self] (tokens: [String]) in
      guard let self else { return }; try self.picker.store.release(tokens)
    }
    AsyncFunction("releaseAll") { [weak self] in self?.picker.invalidate() }.runOnQueue(.main)
    OnDestroy { [weak self] in
      guard let picker = self?.picker else { return }
      picker.store.releaseAll()
      DispatchQueue.main.async { picker.invalidate() }
    }
  }
}

private final class CaptureFileDelegate: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  weak var owner: CaptureFilePicker?
  let request: UUID
  init(_ owner: CaptureFilePicker, request: UUID) { self.owner = owner; self.request = request }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { owner?.selected(urls, request: request) }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { owner?.cancel(request: request) }
  func picker(_ controller: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    owner?.selectedPhoto(results, request: request)
  }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { owner?.cancel(request: request) }
}

private final class CaptureFilePicker {
  let store = CaptureFileLeaseStore()
  private struct Pending {
    let request: UUID
    let controller: UIViewController
    let delegate: CaptureFileDelegate
    let promise: Promise
    var load: Progress?
  }
  private var pending: Pending?
  private var background: NSObjectProtocol?
  init() {
    background = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.invalidate() }
  }
  func pick(from presenter: UIViewController, promise: Promise) {
    let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: false)
    controller.allowsMultipleSelection = true
    present(controller, from: presenter, promise: promise)
  }
  func pickPhoto(from presenter: UIViewController, promise: Promise) {
    var configuration = PHPickerConfiguration()
    configuration.filter = .images
    configuration.selectionLimit = 1
    configuration.preferredAssetRepresentationMode = .current
    present(PHPickerViewController(configuration: configuration), from: presenter, promise: promise)
  }
  private func present(_ controller: UIViewController, from presenter: UIViewController, promise: Promise) {
    guard pending == nil else { promise.reject(CaptureFileFailure.busy); return }
    guard presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil else { promise.reject(CaptureFileFailure.presenter); return }
    let request = UUID()
    let delegate = CaptureFileDelegate(self, request: request)
    (controller as? UIDocumentPickerViewController)?.delegate = delegate
    (controller as? PHPickerViewController)?.delegate = delegate
    pending = Pending(request: request, controller: controller, delegate: delegate, promise: promise)
    presenter.present(controller, animated: true)
    controller.presentationController?.delegate = delegate
  }
  func selectedPhoto(_ results: [PHPickerResult], request: UUID) {
    guard let value = pending, value.request == request, value.load == nil else { return }
    value.controller.presentationController?.delegate = nil
    value.controller.dismiss(animated: true)
    guard !results.isEmpty else { cancel(request: request); return }
    guard results.count == 1, let item = results.first?.itemProvider,
      let type = item.registeredTypeIdentifiers.compactMap({ UTType($0) }).first(where: { $0.conforms(to: .image) })
    else {
      finishPhoto(.failure(CaptureFileFailure.invalid), request: request)
      return
    }
    pending?.load = item.loadFileRepresentation(forTypeIdentifier: type.identifier) { [weak self] url, error in
      let result = Result<CapturePhotoFile, Error> {
        guard error == nil, let url else { throw CaptureFileFailure.read }
        let cache = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        return try CapturePhotoFile(copying: url, type: type, into: cache)
      }
      DispatchQueue.main.async { [weak self] in self?.finishPhoto(result, request: request) }
    }
  }
  private func finishPhoto(_ result: Result<CapturePhotoFile, Error>, request: UUID) {
    guard let value = pending, value.request == request else { return }
    guard UIApplication.shared.applicationState != .background else { cancel(request: request); return }
    pending = nil
    do { value.promise.resolve(["canceled": false, "assets": try store.stage(result.get())]) }
    catch let failure as CaptureFileFailure { value.promise.reject(failure) }
    catch { value.promise.reject(CaptureFileFailure.read) }
  }
  func selected(_ urls: [URL], request: UUID) {
    guard let value = pending, value.request == request else { return }
    pending = nil
    do { value.promise.resolve(["canceled": false, "assets": try store.stage(urls)]) }
    catch { value.promise.reject(error) }
  }
  func cancel(request: UUID) {
    guard let value = pending, value.request == request else { return }
    pending = nil
    value.load?.cancel()
    value.promise.resolve(["canceled": true, "assets": []] as [String: Any])
  }
  func invalidate() {
    store.releaseAll()
    if let value = pending {
      cancel(request: value.request)
      value.controller.dismiss(animated: false)
    }
  }
  deinit {
    if let background { NotificationCenter.default.removeObserver(background) }
    store.releaseAll()
  }
}
#endif
