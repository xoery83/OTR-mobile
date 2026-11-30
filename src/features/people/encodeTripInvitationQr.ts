import { toQR } from "toqr";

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
