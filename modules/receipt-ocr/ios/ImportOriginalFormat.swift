import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers

enum ImportOriginalFormat {
  static func inspect(_ data: Data, requireCompleteImage: Bool = true) -> (suffix: String, mediaType: String)? {
    if data.starts(with: Data("%PDF-".utf8)) {
      return PDFDocument(data: data) == nil ? nil : ("pdf", "application/pdf")
    }
    guard let image = CGImageSourceCreateWithData(data as CFData, nil),
      let type = CGImageSourceGetType(image) as String? else { return nil }
    if requireCompleteImage {
      guard let properties = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
        let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
        let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0,
        CGImageSourceGetStatus(image) == .statusComplete,
        CGImageSourceGetStatusAtIndex(image, 0) == .statusComplete else { return nil }
    }
    switch type {
    case UTType.jpeg.identifier: return ("jpg", "image/jpeg")
    case UTType.png.identifier: return ("png", "image/png")
    case UTType.heic.identifier: return ("heic", "image/heic")
    case UTType.heif.identifier: return ("heif", "image/heif")
    case UTType.webP.identifier: return ("webp", "image/webp")
    case UTType.gif.identifier: return ("gif", "image/gif")
    default: return nil
    }
  }
}
