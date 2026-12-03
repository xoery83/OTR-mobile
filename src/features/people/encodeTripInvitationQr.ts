import { toQR } from "toqr";

export const tripInvitationQrQuietZone = 4;

export function encodeTripInvitationQr(url: string) {
  const matrix = toQR(url, 0); // Medium error correction.
  const modules = Math.sqrt(matrix.length);
  const runs: { row: number; start: number; length: number }[] = [];
  for (let row = 0; row < modules; row++) {
    let start = 0;
    for (let col = 0; col <= modules; col++) {
      if (col < modules && matrix[row * modules + col]) continue;
      if (col > start) runs.push({ row, start, length: col - start });
      start = col + 1;
    }
  }
  return { modules, runs };
}

export function tripInvitationQrBitmap({ modules, runs }: ReturnType<typeof encodeTripInvitationQr>) {
  const pitch = 8;
  const side = (modules + 2 * tripInvitationQrQuietZone) * pitch;
  const headerSize = 54;
  const stride = side * 3;
  const pixels = new Uint8Array(headerSize + side * stride);
  const header = new DataView(pixels.buffer);
  pixels.set([0x42, 0x4d]); // BMP signature.
  header.setUint32(2, pixels.length, true);
  header.setUint32(10, headerSize, true);
  header.setUint32(14, 40, true); // BITMAPINFOHEADER.
  header.setInt32(18, side, true);
  header.setInt32(22, -side, true); // Store the first QR row at the top.
  header.setUint16(26, 1, true);
  header.setUint16(28, 24, true);
  pixels.fill(255, headerSize);
  for (const { row, start, length } of runs) {
    const left = (start + tripInvitationQrQuietZone) * pitch * 3;
    const top = (row + tripInvitationQrQuietZone) * pitch;
    for (let y = top; y < top + pitch; y++) {
      const offset = headerSize + y * stride + left;
      pixels.fill(0, offset, offset + length * pitch * 3);
    }
  }
  return pixels;
}
