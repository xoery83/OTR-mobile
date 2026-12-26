// Run on stdin inside a disposable, networkless image with a small /tmp tmpfs.
import { createHash } from "node:crypto";
import { hotelPdf } from "../../backend/src/attachments/hotelFixture.testHelper";
import {
  extractUniversalV3Pdf,
  universalV3DecodersPresent,
} from "../../backend/src/universalV3Decoders";

async function probe() {
  if (!(await universalV3DecodersPresent())) throw Error("NO_DECODER");
  const bytes = hotelPdf();
  const result = await extractUniversalV3Pdf(bytes);
  if (result.pages.length !== 1) throw Error("SYNTHETIC_PAGE_COUNT");
  const bad = await extractUniversalV3Pdf(Buffer.from("%PDF-1.4\n%%EOF")).then(
    () => true,
    () => false,
  );
  if (bad) throw Error("MALFORMED_ACCEPTED");
  console.info(
    JSON.stringify({
      pages: result.pages.length,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      malformedRejected: !bad,
    }),
  );
}
void probe();
