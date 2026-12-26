import CoreGraphics
import CoreText
import Foundation
import PDFKit

struct SettlementPdfLayout: Decodable {
  struct Section: Decodable {
    let title: String
    let columns: String?
    let rows: [Row]
  }
  struct Row: Decodable {
    let style: String
    let title: String
    let details: [String]?
    let amounts: [String]?
    let target: Int?
  }
  let title: String
  let status: String
  let snapshot: String
  let generated: String
  let returnLabel: String
  let continued: String
  let currency: String
  let sections: [Section]
}

enum SettlementPdfRenderError: Error { case noPages, context, encoding, amountWidth, cancelled }

enum SettlementPdfRenderer {
  private static let width: CGFloat = 390
  private static let height: CGFloat = 820
  private static let margin: CGFloat = 21
  private static let bodyBottom: CGFloat = 751
  private static let contentWidth = width - margin * 2
  private static let scale: CGFloat = 0.75

  private static let ink = color(25, 47, 50)
  private static let secondary = color(83, 105, 106)
  private static let accent = color(9, 102, 88)
  private static let tint = color(233, 244, 239)
  private static let separator = color(218, 231, 226)

  private struct Line {
    let text: CTLine
    let width: CGFloat
    let ascent: CGFloat
    let height: CGFloat
  }
  private struct Entry {
    let lines: [Line]
    let amounts: [Line]
    let directoryDetails: [Line]
    let target: Int?
    let style: String
    let top: CGFloat
    let size: CGFloat
    let stacked: Bool
    let continuation: Bool

    func at(_ top: CGFloat) -> Entry {
      Entry(lines: lines, amounts: amounts, directoryDetails: directoryDetails, target: target,
            style: style, top: top, size: size, stacked: stacked, continuation: continuation)
    }
  }
  private struct Page {
    let section: Int
    let heading: [Line]
    let continued: Bool
    let runningLabel: String?
    var entries: [Entry] = []
  }

  static func render(_ layout: SettlementPdfLayout, cancelled: () -> Bool = { false }) throws -> Data {
    var pages: [Page] = []
    var starts: [Int: Int] = [:]
    let badgeWidth: CGFloat = 49
    for (index, section) in layout.sections.enumerated() {
      if cancelled() { throw SettlementPdfRenderError.cancelled }
      starts[index] = pages.count
      let title = wrap(section.title, size: 26, bold: true, color: ink, width: contentWidth)
      // Names in running headers can be long. The full heading on the first page
      // is followed by the continuation fragments if it cannot fit in one heading.
      let running = wrap(section.title, size: 15, bold: true, color: ink, width: contentWidth)
      let truncated = running.prefix(2)
      pages.append(Page(section: index, heading: Array(title.prefix(6)), continued: false, runningLabel: nil))
      var y = pageBodyStart(pages[pages.count - 1])
      func nextPage() {
        pages.append(Page(section: index, heading: Array(truncated), continued: true, runningLabel: section.columns))
        y = pageBodyStart(pages[pages.count - 1])
      }

      var rows = section.rows
      if title.count > 6 {
        // Preserve the rest of unusually long headings as measured body text.
        rows.insert(.init(style: "note", title: section.title, details: nil, amounts: nil, target: nil), at: 0)
      }
      for row in rows {
        if cancelled() { throw SettlementPdfRenderError.cancelled }
        let hero = row.style == "hero"
        let note = row.style == "note"
        let directory = row.style == "directory"
        let heading = row.style == "heading"
        let padding: CGFloat = hero ? 14 : 0
        let available = contentWidth - padding * 2 - (row.target == nil ? 0 : badgeWidth)
        let right = (row.amounts ?? []).enumerated().map { index, text in
          let size: CGFloat = hero ? 34 : index == 0 ? 15 : 13
          let line = singleLine(text, size: size, bold: hero || index == 0, color: accent, numeric: true)
          if line.width <= available { return line }
          return singleLine(text, size: max(11, floor(size * available / line.width)),
            bold: hero || index == 0, color: accent, numeric: true)
        }
        guard right.allSatisfy({ $0.width <= available }) else { throw SettlementPdfRenderError.amountWidth }
        let rightWidth = right.map(\.width).max() ?? 0
        let stacked = hero || rightWidth > available * 0.43
        let leftWidth = available - (stacked || right.isEmpty ? 0 : rightWidth + 12)
        let first = wrap(row.title, size: note ? 13 : heading ? 17 : 15,
                         bold: !note, color: note ? secondary : ink, width: leftWidth)
        let rest = (row.details ?? []).flatMap {
          wrap($0, size: 13, bold: false, color: secondary, width: directory ? available : leftWidth)
        }
        let directoryDetails = directory ? rest : []
        // Normal directory entries have two rows. An extreme name uses ordinary
        // paginated text so it can never be discarded to make the directory fit.
        let compactDirectory = directory && lineHeight(first + directoryDetails) < 300
        var left = compactDirectory ? first : first + rest
        var amounts = right
        var continuation = false
        let gap: CGFloat = hero ? 12 : heading ? 7 : 7
        func entryHeight(_ lines: [Line], _ money: [Line], continuation: Bool) -> CGFloat {
          let l = lineHeight(lines) + (continuation ? 20 : 0)
          let r = lineHeight(money)
          let details = compactDirectory ? lineHeight(directoryDetails) : 0
          return gap * 2 + (stacked && r > 0 ? l + r + 4 : max(l, r)) + details
        }
        let whole = entryHeight(left, amounts, continuation: false)
        let fullPageCapacity = bodyBottom - (80 + lineHeight(Array(truncated)))
        if y + whole > bodyBottom && (whole <= fullPageCapacity || bodyBottom - y < 100) {
          let precedingHeading = pages[pages.count - 1].entries.last.flatMap { $0.style == "heading" ? $0 : nil }
          if precedingHeading != nil { pages[pages.count - 1].entries.removeLast() }
          nextPage()
          if let precedingHeading {
            pages[pages.count - 1].entries.append(precedingHeading.at(y))
            y += precedingHeading.size
          }
        }
        repeat {
          var length = left.count
          while length > 0 && y + entryHeight(Array(left.prefix(length)), amounts, continuation: continuation) > bodyBottom {
            length -= 1
          }
          if length == 0 && !left.isEmpty {
            nextPage()
            continue
          }
          let chunk = Array(left.prefix(length))
          let size = entryHeight(chunk, amounts, continuation: continuation)
          pages[pages.count - 1].entries.append(Entry(lines: chunk, amounts: amounts,
            directoryDetails: compactDirectory ? directoryDetails : [], target: continuation ? nil : row.target,
            style: row.style, top: y, size: size, stacked: stacked, continuation: continuation))
          y += size + (hero ? 8 : 0)
          left.removeFirst(length)
          amounts = []
          if !left.isEmpty {
            continuation = true
            nextPage()
          }
        } while !left.isEmpty
      }
    }
    guard !pages.isEmpty else { throw SettlementPdfRenderError.noPages }
    let buffer = NSMutableData()
    var bounds = CGRect(x: 0, y: 0, width: width * scale, height: height * scale)
    guard let consumer = CGDataConsumer(data: buffer),
          let context = CGContext(consumer: consumer, mediaBox: &bounds,
            [kCGPDFContextTitle: layout.title, kCGPDFContextCreator: "Trip.XO"] as CFDictionary)
    else { throw SettlementPdfRenderError.context }

    for (index, page) in pages.enumerated() {
      if cancelled() { throw SettlementPdfRenderError.cancelled }
      context.beginPDFPage(nil)
      context.scaleBy(x: scale, y: scale)
      context.setFillColor(CGColor(gray: 1, alpha: 1))
      context.fill(CGRect(x: 0, y: 0, width: width, height: height))
      draw([singleLine("Trip.XO", size: 17, bold: true, color: accent)], at: 18, x: margin, in: context)
      draw([singleLine(layout.currency, size: 13, bold: false, color: secondary)], at: 20, x: width - margin,
           right: true, in: context)
      draw(page.heading, at: 46, x: margin, in: context)
      if page.continued {
        let label = page.runningLabel.map { layout.continued + " · " + $0 } ?? layout.continued
        draw([singleLine(label, size: 12, bold: false, color: secondary)],
             at: 47 + lineHeight(page.heading), x: margin, in: context)
      } else {
        context.addDestination("section-\(page.section)" as CFString, at: CGPoint(x: margin, y: height - 15))
      }
      for entry in page.entries {
        let hero = entry.style == "hero"
        let pad: CGFloat = hero ? 14 : 0
        let y = entry.top + (hero ? 12 : entry.style == "heading" ? 7 : 9)
        let right = width - margin - pad - (entry.target == nil ? 0 : badgeWidth)
        let rect = CGRect(x: margin, y: height - entry.top - entry.size, width: contentWidth, height: entry.size)
        if hero {
          context.setFillColor(tint)
          context.addPath(CGPath(roundedRect: rect, cornerWidth: 15, cornerHeight: 15, transform: nil))
          context.fillPath()
        } else if entry.style == "row" || entry.style == "directory" {
          rule(rect.minY, in: context)
        }
        let textY = y + (entry.continuation ? 20 : 0)
        if entry.continuation {
          draw([singleLine(layout.continued, size: 12, bold: true, color: accent)], at: y, x: margin + pad, in: context)
        }
        draw(entry.lines, at: textY, x: margin + pad, in: context)
        draw(entry.amounts, at: entry.stacked ? textY + lineHeight(entry.lines) + 4 : textY,
             x: right, right: true, in: context)
        let detailsTop = entry.stacked
          ? textY + lineHeight(entry.lines) + lineHeight(entry.amounts) + 4
          : textY + max(lineHeight(entry.lines), lineHeight(entry.amounts))
        draw(entry.directoryDetails, at: detailsTop, x: margin + pad, in: context)
        if let target = entry.target, let targetPage = starts[target] {
          draw([singleLine("↗ \(targetPage + 1)", size: 13, bold: true, color: accent, numeric: true)],
               at: y, x: width - margin - 3, right: true, in: context)
          context.setDestination("section-\(target)" as CFString, for: rect)
        }
      }
      rule(height - 758, in: context)
      draw([singleLine(layout.status, size: 12, bold: true, color: secondary)], at: 762, x: margin, in: context)
      draw([singleLine(layout.snapshot, size: 10.5, bold: false, color: secondary)], at: 778, x: margin, in: context)
      draw([singleLine(layout.generated, size: 10, bold: false, color: secondary)], at: 794, x: margin, in: context)
      draw([singleLine("\(index + 1) / \(pages.count)", size: 12, bold: true, color: ink, numeric: true)],
           at: 762, x: width - margin, right: true, in: context)
      draw([singleLine(layout.returnLabel, size: 12, bold: true, color: accent)],
           at: 794, x: width - margin, right: true, in: context)
      context.setDestination("section-0" as CFString, for: CGRect(x: 253, y: 10, width: 116, height: 25))
      context.endPDFPage()
    }
    context.closePDF()

    guard let document = PDFDocument(data: buffer as Data), document.pageCount == pages.count
      else { throw SettlementPdfRenderError.encoding }
    let outline = PDFOutline()
    for (index, section) in layout.sections.enumerated() {
      guard let pageIndex = starts[index], let page = document.page(at: pageIndex) else { continue }
      let item = PDFOutline()
      item.label = section.title
      item.destination = PDFDestination(page: page, at: CGPoint(x: 0, y: bounds.height))
      outline.insertChild(item, at: outline.numberOfChildren)
    }
    document.outlineRoot = outline
    guard let output = document.dataRepresentation() else { throw SettlementPdfRenderError.encoding }
    return output
  }

  private static func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) -> CGColor {
    CGColor(red: r / 255, green: g / 255, blue: b / 255, alpha: 1)
  }
  private static func pageBodyStart(_ page: Page) -> CGFloat {
    58 + lineHeight(page.heading) + (page.continued ? 22 : 0)
  }
  private static func lineHeight(_ lines: [Line]) -> CGFloat {
    lines.reduce(0) { $0 + $1.height }
  }
  private static func attributes(_ size: CGFloat, _ bold: Bool, _ color: CGColor, _ numeric: Bool) -> [NSAttributedString.Key: Any] {
    let name = numeric ? (bold ? "Menlo-Bold" : "Menlo-Regular") : (bold ? "HelveticaNeue-Bold" : "HelveticaNeue")
    let font = CTFontCreateWithName(name as CFString, size, nil)
    return [NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): color]
  }
  private static func measure(_ line: CTLine) -> Line {
    var up: CGFloat = 0
    var down: CGFloat = 0
    var leading: CGFloat = 0
    let width = CGFloat(CTLineGetTypographicBounds(line, &up, &down, &leading))
    return Line(text: line, width: width, ascent: up, height: ceil(up + down + max(3, leading)))
  }
  private static func singleLine(_ value: String, size: CGFloat, bold: Bool, color: CGColor, numeric: Bool = false) -> Line {
    measure(CTLineCreateWithAttributedString(NSAttributedString(string: value, attributes: attributes(size, bold, color, numeric))))
  }
  private static func wrap(_ value: String, size: CGFloat, bold: Bool, color: CGColor, width: CGFloat) -> [Line] {
    let attributed = NSAttributedString(string: value, attributes: attributes(size, bold, color, false))
    let typesetter = CTTypesetterCreateWithAttributedString(attributed)
    var lines: [Line] = []
    var offset = 0
    while offset < attributed.length {
      let length = CTTypesetterSuggestLineBreak(typesetter, offset, Double(width))
      let count = length > 0 ? length : max(1, CTTypesetterSuggestClusterBreak(typesetter, offset, Double(width)))
      lines.append(measure(CTTypesetterCreateLine(typesetter, CFRange(location: offset, length: count))))
      offset += count
    }
    return lines
  }
  private static func draw(_ lines: [Line], at y: CGFloat, x: CGFloat, right: Bool = false, in context: CGContext) {
    var top = y
    for line in lines {
      context.textPosition = CGPoint(x: right ? x - line.width : x, y: height - top - line.ascent)
      CTLineDraw(line.text, context)
      top += line.height
    }
  }
  private static func rule(_ y: CGFloat, in context: CGContext) {
    context.setStrokeColor(separator)
    context.setLineWidth(0.7)
    context.move(to: CGPoint(x: margin, y: y))
    context.addLine(to: CGPoint(x: width - margin, y: y))
    context.strokePath()
  }
}
