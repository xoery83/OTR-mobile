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

export function tripInvitationQrSvg({ modules, runs }: ReturnType<typeof encodeTripInvitationQr>) {
  const quietZone = tripInvitationQrQuietZone;
  const side = modules + 2 * quietZone;
  const size = side * 12;
  const path = runs.map(({ row, start, length }) =>
    `M${start + quietZone} ${row + quietZone}h${length}v1h-${length}z`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
