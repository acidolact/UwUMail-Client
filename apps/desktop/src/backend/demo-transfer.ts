// Made-up settings transfers for the browser demo, shown and received. The squares only look like QR
// codes: there is nothing to read from them.

import type {
  QrImage,
  ServerSettings,
  TransferAccountPreview,
  TransferChoice,
  TransferImport,
  TransferImported,
  TransferNote,
  TransferPreview,
  TransferView,
} from "./types";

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

function server(host: string, port: number): ServerSettings {
  return { host, port, security: "tls" };
}

function mailbox(
  email: string,
  state: TransferAccountPreview["state"],
  changes: Partial<TransferAccountPreview> = {},
): TransferAccountPreview {
  return {
    state,
    name: email,
    email,
    displayName: "Miku",
    color: "pink",
    auth: "password",
    protocol: "imap",
    username: email,
    imap: server("imap.example.org", 993),
    smtp: server("smtp.example.org", 465),
    jmapUrl: null,
    hasPassword: true,
    otherSite: false,
    aliases: [],
    business: false,
    ...changes,
  };
}

/** What the demo receives: a new mailbox, one that needs a sign-in, one that is here already. */
export function demoPreview(): TransferPreview {
  return {
    number: "demo-transfer",
    accounts: [
      mailbox("work@example.org", "new", {
        business: true,
        aliases: [
          { email: "team@example.org", name: "Team", skipped: false },
          { email: "miku@example.org", name: "Miku", skipped: true },
        ],
      }),
      mailbox("nyu@example.com", "needsSignIn", {
        auth: "google",
        hasPassword: false,
        imap: server("imap.gmail.com", 993),
        smtp: server("smtp.gmail.com", 465),
      }),
      mailbox("miku@example.org", "exists"),
    ],
    signatures: [
      {
        id: "demo-signature",
        email: "work@example.org",
        name: "Work",
        html: "<p>Miku</p>",
        forNew: true,
        forReplies: false,
      },
    ],
    settings: { theme: "dark" },
  };
}

/** What the demo says it added. Nothing is: its mailboxes stay as they are. */
export function demoImport(chosen: number[]): TransferImport {
  const { accounts, signatures } = demoPreview();
  const imported = accounts.flatMap(({ state, email, business, aliases }, index): TransferImported[] => {
    if (!chosen.includes(index)) return [];
    const added = state === "new";
    return [
      {
        index,
        email,
        state: state === "new" ? "added" : state,
        accountId: added ? `demo-transfer-${index}` : null,
        business,
        skippedAliases: added ? aliases.filter((alias) => alias.skipped).map((alias) => alias.email) : [],
      },
    ];
  });
  return { accounts: imported, signatures };
}
