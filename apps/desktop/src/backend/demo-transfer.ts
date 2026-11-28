// A made-up settings transfer for the browser demo. The squares only look like QR codes: there is
// nothing to read from them.

import type { QrImage, TransferChoice, TransferNote, TransferView } from "./types";

/** Squares in a row of a QR code of version 3. */
const SIZE = 29;

/** The big squares in three corners, noise everywhere else; `seed` tells the codes apart. */
function dark(x: number, y: number, seed: number): boolean {
  for (const [left, top] of [
    [0, 0],
    [SIZE - 7, 0],
    [0, SIZE - 7],
  ] as const) {
    // From the middle of that corner square; 4 steps out is the light line around it.
    const ring = Math.max(Math.abs(x - left - 3), Math.abs(y - top - 3));
    if (ring <= 4) return ring !== 2 && ring !== 4;
  }
  return (x * 7 + y * 13 + x * y * (seed + 2)) % 5 < 2;
}

function image(seed: number): QrImage {
  const side = Array.from({ length: SIZE }, (_, index) => index);
  const rows = side.map((y) => side.map((x) => (dark(x, y, seed) ? "1" : "0")).join(""));
  return { size: SIZE, rows };
}

export function demoTransfer({ passwords }: TransferChoice): TransferView {
  const notes: TransferNote[] = [{ item: "alias", name: "team@example.com", reason: "duplicate" }];
  if (passwords) notes.push({ item: "password", name: "old-server@example.org", reason: "unencrypted" });
  return { code: "DEMO-DEMO-DEMO-DEMO", codes: [1, 2, 3].map(image), notes, screenProtected: false };
}
