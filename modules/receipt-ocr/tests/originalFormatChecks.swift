import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

@main
struct ImportOriginalFormatChecks {
  static func main() throws {
    let pdf = NSMutableData()
    var bounds = CGRect(x: 0, y: 0, width: 32, height: 32)
    let document = CGContext(consumer: CGDataConsumer(data: pdf as CFMutableData)!,
                             mediaBox: &bounds, nil)!
    document.beginPDFPage(nil)
    document.fill(bounds)
    document.endPDFPage()
    document.closePDF()
    precondition(ImportOriginalFormat.inspect(pdf as Data)?.mediaType == "application/pdf")
    precondition(ImportOriginalFormat.inspect(Data("%PDF-".utf8)) == nil)

    let bitmap = CGContext(data: nil, width: 32, height: 32, bitsPerComponent: 8,
                           bytesPerRow: 128, space: CGColorSpaceCreateDeviceRGB(),
                           bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    bitmap.fill(bounds)
    let image = bitmap.makeImage()!
    for (format, mediaType) in [(UTType.png, "image/png"), (UTType.jpeg, "image/jpeg"), (UTType.gif, "image/gif")] {
      let data = NSMutableData()
      let writer = CGImageDestinationCreateWithData(data as CFMutableData,
                                                    format.identifier as CFString, 1, nil)!
      CGImageDestinationAddImage(writer, image, nil)
      precondition(CGImageDestinationFinalize(writer))
      precondition(ImportOriginalFormat.inspect(data as Data)?.mediaType == mediaType)
      let header = Data((data as Data).prefix(12))
      precondition(ImportOriginalFormat.inspect(header) == nil)
      let recognized = CGImageSourceCreateWithData(header as CFData, nil).flatMap {
        CGImageSourceGetType($0) as String?
      } == format.identifier
      let existingPreview = ImportOriginalFormat.inspect(header, requireCompleteImage: false)
      precondition(existingPreview?.mediaType == (recognized ? mediaType : nil))
    }
    precondition(ImportOriginalFormat.inspect(Data()) == nil)
    precondition(ImportOriginalFormat.inspect(Data("ordinary text".utf8)) == nil)
    if let file = CommandLine.arguments.dropFirst().first {
      let bytes = try Data(contentsOf: URL(fileURLWithPath: file))
      precondition(ImportOriginalFormat.inspect(bytes)?.mediaType == "image/heic")
      precondition(ImportOriginalFormat.inspect(Data(bytes.prefix(24))) == nil)
    }
    print("PASS: local original format validation")
  }
}
