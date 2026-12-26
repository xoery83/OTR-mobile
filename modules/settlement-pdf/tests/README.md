# Settlement PDF verification

The shipping module uses CoreText, Core Graphics and PDFKit. The same renderer
can create synthetic PDFs on macOS without a simulator or a network connection.

From the repository root, with installed JavaScript dependencies:

```sh
qa="$(mktemp -d)"
swiftc -module-cache-path "$qa/cache" modules/settlement-pdf/ios/SettlementPdfRenderer.swift \
  modules/settlement-pdf/tests/main.swift -o "$qa/render"
node --import tsx modules/settlement-pdf/tests/samples.ts "$qa/layouts"
for layout in "$qa"/layouts/*.json; do
  name="$(basename "$layout" .json)"
  "$qa/render" "$layout" "$qa/$name.pdf" || exit 1
  pdftoppm -png "$qa/$name.pdf" "$qa/$name" || exit 1
done
```

`SimulatorEntry.tsx` is an opt-in local QA entry. It uses an isolated SQLite
database, independent synthetic fixtures, the production repository, the PDF
options sheet, and the shipping Swift module. Build the application with the
shared build tool, then embed this QA entry only in a separate app identifier on
a simulator. The release router does not import this entry. The simulator QA
app does not sign in or contact a backend. Its synthetic authorization port
covers the repository and export UI. It does not qualify the real sign-in flow
or the production navigation entry.

PDFs in the app's private Documents are account-partitioned and excluded from
backup. The iOS share sheet's Save to Files action creates a user-managed copy.
Generated PDF contents, including titles, member labels and ledger amounts,
must not be added to Git or logged on real trips.
