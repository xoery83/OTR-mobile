import Foundation

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fatalError("Expected layout JSON and PDF destination") }
let layout = try JSONDecoder().decode(SettlementPdfLayout.self, from: Data(contentsOf: URL(fileURLWithPath: arguments[1])))
let pdf = try SettlementPdfRenderer.render(layout)
try pdf.write(to: URL(fileURLWithPath: arguments[2]), options: .atomic)
