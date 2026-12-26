// Run with --network=none in a disposable container with only the test root mounted.
import { createHash } from "node:crypto";
import { hotelPdf } from "../../backend/src/attachments/hotelFixture.testHelper";
import { PrivateVolume, scopeDigest } from "../../backend/src/attachments/volume";

async function check() {
  const phase = process.argv[2],
    id = process.argv[3];
  if (!["write", "read"].includes(phase)) throw Error("PHASE");
  const store = "dev-v1",
    root = "/var/lib/tripxo/attachments/dev-v1";
  const volume = new PrivateVolume({
    id: store,
    root,
    reserveBytes: 32 * 1024 ** 3,
    reserveInodes: 1000000,
    readOnly: phase === "read",
  });
  const sample = hotelPdf(),
    sha256 = createHash("sha256").update(sample).digest("hex");
  const scope = scopeDigest({ environment: "isolated-sydney", kind: "TRIP", id });
  const location = {
    scope,
    id,
    size: sample.length,
    sha256,
    store,
    mediaType: "application/pdf",
    revision: 1,
  };
  if (phase === "write")
    await volume.publish(location, [sample], {
      max: sample.length,
      sha256,
      size: sample.length,
      inspect: async (bytes) => (bytes.equals(sample) ? location.mediaType : ""),
    });
  const bytes = await volume.read(location);
  if (!bytes.equals(sample)) throw Error("READBACK");
  console.log(
    JSON.stringify({
      phase,
      id,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    }),
  );
}
void check();
