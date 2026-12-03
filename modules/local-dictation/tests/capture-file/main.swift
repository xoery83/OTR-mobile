import Foundation
import ImageIO
import UniformTypeIdentifiers

let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: root) }
let url = root.appendingPathComponent("fixture.txt")
let bytes = Data((0..<140_000).map { UInt8($0 % 251) })
try bytes.write(to: url)
var starts = 0, stops = 0
let store = CaptureFileLeaseStore(startScope: { _ in starts += 1; return true }, stopScope: { _ in stops += 1 })
let staged = try store.stage([url])
let token = staged[0]["token"] as! String
precondition(staged[0]["size"] as! Int == bytes.count)
precondition(staged[0]["uri"] == nil && staged[0]["path"] == nil)
do { _ = try store.read(token, maxBytes: 1); fatalError("read before open") } catch CaptureFileFailure.notOpen {}
try store.open(token)
do { try store.open(token); fatalError("double open") } catch CaptureFileFailure.opened {}
for count in [0, -1, 65_537] {
  do { _ = try store.read(token, maxBytes: count); fatalError("unbounded read") } catch CaptureFileFailure.limit {}
}
var actual = Data()
while true {
  let part = try store.read(token, maxBytes: 65_536)
  let data = Data(base64Encoded: part["base64"] as! String)!
  precondition(data.count <= 65_536 && data.count == part["byteCount"] as! Int)
  actual.append(data)
  if part["eof"] as! Bool { break }
}
precondition(actual == bytes)
try store.release([token, token]); try store.release([token])
precondition(starts == 1 && stops == 1)
do { try store.open(token); fatalError("expired token") } catch CaptureFileFailure.expired {}
_ = try store.stage(Array(repeating: url, count: 10))
do { _ = try store.stage([url]); fatalError("lease cap") } catch CaptureFileFailure.limit {}
store.releaseAll(); store.releaseAll(); precondition(starts == 11 && stops == 11)
do { _ = try store.stage([url, root]); fatalError("directory") } catch CaptureFileFailure.invalid {}
precondition(starts == 13 && stops == 13)
let local = CaptureFileLeaseStore(startScope: { _ in false }, stopScope: { _ in fatalError("stop unowned scope") })
let localToken = try local.stage([url])[0]["token"] as! String
try local.open(localToken); local.releaseAll()
do { _ = try local.stage([URL(string: "https://invalid.example/file")!]); fatalError("remote URL") } catch CaptureFileFailure.invalid {}
let missing = try store.stage([url])[0]["token"] as! String
try FileManager.default.removeItem(at: url)
do { try store.open(missing); fatalError("missing source") } catch CaptureFileFailure.read {}
precondition(starts == stops)
print("CaptureFileLeaseStore PASS: staging, read bounds, exact bytes, token/cap, balanced scope, local scope=false, missing file cleanup (NOT iOS picker/Native PASS)")

// Preview is bounded and independent of the original stream, including corrupt files.
let imageURL = root.appendingPathComponent("preview.png")
let context = CGContext(data: nil, width: 1200, height: 600, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
context.setFillColor(CGColor(red: 0, green: 1, blue: 0, alpha: 1)); context.fill(CGRect(x: 0, y: 0, width: 1200, height: 600))
let destination = CGImageDestinationCreateWithURL(imageURL as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, context.makeImage()!, nil); precondition(CGImageDestinationFinalize(destination))
let original = try Data(contentsOf: imageURL)
let previewToken = try store.stage([imageURL])[0]["token"] as! String
let preview = try store.preview(previewToken)!
let decoded = Data(base64Encoded: String(preview.dropFirst("data:image/jpeg;base64,".count)))!
precondition(decoded.count <= 256 * 1024)
let imageSource = CGImageSourceCreateWithData(decoded as CFData, nil)!
let image = CGImageSourceCreateImageAtIndex(imageSource, 0, nil)!
precondition(image.width == 384 && image.height == 192)
do { _ = try store.read(previewToken, maxBytes: 1); fatalError("preview opened payload") } catch CaptureFileFailure.notOpen {}
try store.open(previewToken)
let originalChunk = try store.read(previewToken, maxBytes: 65536)["base64"] as! String
precondition(Data(base64Encoded: originalChunk) == original.prefix(65536))
try store.release([previewToken])
do { _ = try store.preview(previewToken); fatalError("released preview") } catch CaptureFileFailure.expired {}
try Data("invalid image".utf8).write(to: imageURL)
let corruptToken = try store.stage([imageURL])[0]["token"] as! String
let corrupt = try store.preview(corruptToken); precondition(corrupt == nil)
store.releaseAll(); precondition(starts == stops)
print("Capture preview PASS: bounded real decode, aspect ratio, original bytes, no payload open, revoked lease, corrupt fallback")

let manager = FileManager.default
let providerFile = root.appendingPathComponent("provider.png")
try original.write(to: providerFile)
let cache = root.appendingPathComponent("cache", isDirectory: true)
try manager.createDirectory(at: cache, withIntermediateDirectories: false)
let neighboringFile = cache.appendingPathComponent("keep.txt")
try Data("neighbor".utf8).write(to: neighboringFile)
let photoStore = CaptureFileLeaseStore(
  startScope: { _ in fatalError("Photos copy does not acquire provider scope") },
  stopScope: { _ in fatalError("Photos copy does not stop provider scope") }
)
var copy: CapturePhotoFile? = try CapturePhotoFile(copying: providerFile, type: .png, into: cache)
let owned = copy!.url
let stagedPhoto = try photoStore.stage(copy!)[0]
let photoToken = stagedPhoto["token"] as! String
precondition(stagedPhoto["size"] as? Int == original.count)
precondition(stagedPhoto["mimeType"] as? String == "image/png")
precondition(stagedPhoto["uri"] == nil && stagedPhoto["path"] == nil)
copy = nil
try manager.removeItem(at: providerFile)
try photoStore.open(photoToken)
var photoBytes = Data()
while true {
  let chunk = try photoStore.read(photoToken, maxBytes: CaptureFileLeaseStore.maxRead)
  photoBytes.append(Data(base64Encoded: chunk["base64"] as! String)!)
  if chunk["eof"] as! Bool { break }
}
precondition(photoBytes == original)
try photoStore.release([photoToken])
precondition(!manager.fileExists(atPath: owned.deletingLastPathComponent().path))

try original.write(to: providerFile)
let backedPhoto = try photoStore.stage(CapturePhotoFile(copying: providerFile, type: .png, into: cache))[0]["token"] as! String
precondition(manager.fileExists(atPath: providerFile.path))
photoStore.releaseAll()
do { _ = try photoStore.open(backedPhoto); fatalError("invalidated photo") } catch CaptureFileFailure.expired {}
do {
  _ = try CapturePhotoFile(copying: providerFile, type: .text, into: cache)
  fatalError("non-image provider type")
} catch CaptureFileFailure.invalid {}
let large = root.appendingPathComponent("large.png")
try Data(count: CapturePhotoFile.maxBytes).write(to: large)
var maxPhoto: CapturePhotoFile? = try CapturePhotoFile(copying: large, type: .png, into: cache)
let maxSize = try maxPhoto!.url.resourceValues(forKeys: [.fileSizeKey]).fileSize
precondition(maxSize == CapturePhotoFile.maxBytes)
maxPhoto = nil
try Data(count: CapturePhotoFile.maxBytes + 1).write(to: large)
do {
  _ = try CapturePhotoFile(copying: large, type: .png, into: cache)
  fatalError("oversized photo")
} catch CaptureFileFailure.limit {}
let symlink = root.appendingPathComponent("link.png")
try manager.createSymbolicLink(at: symlink, withDestinationURL: providerFile)
do {
  _ = try CapturePhotoFile(copying: symlink, type: .png, into: cache)
  fatalError("symbolic link")
} catch CaptureFileFailure.invalid {}
let cacheContents = try manager.contentsOfDirectory(atPath: cache.path)
precondition(cacheContents == ["keep.txt"])
precondition(manager.fileExists(atPath: providerFile.path))
print("Capture Photos copy PASS: byte-exact after provider deletion, 10 MiB limit, lease and stale copy cleanup, provider and neighbors preserved")
