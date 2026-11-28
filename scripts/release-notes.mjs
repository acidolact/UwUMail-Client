// The release notes of a version, release-notes/<version>.json: the texts `de` and `en`, and
// optionally `ru` (release-notes/README.md).
//
//   node scripts/release-notes.mjs <version>
//       The top of the GitHub release page, one section per language. The release workflow
//       puts it above the downloads, and so does `pnpm release`.

import { readFileSync } from "node:fs";

/** Throws unless `notes` has the texts `de` and `en`, and `ru` is a text if it's there at all. */
export function checkNotes(notes) {
  if (typeof notes?.de !== "string" || typeof notes.en !== "string")
    throw new Error("The release notes need de and en.");
  if (notes.ru != null && typeof notes.ru !== "string") throw new Error("ru in the release notes has to be text.");
}

/** German and English, then Russian if the notes have it. */
export function releasePage(notes) {
  checkNotes(notes);
  const page = `## Deutsch\n\n${notes.de}\n\n## English\n\n${notes.en}\n`;
  return notes.ru ? `${page}\n## Русский\n\n${notes.ru}\n` : page;
}

if (import.meta.main) {
  const version = process.argv[2];
  if (!version) {
    console.error("Usage: node scripts/release-notes.mjs <version>");
    process.exit(1);
  }
  try {
    const file = new URL(`../release-notes/${version}.json`, import.meta.url);
    process.stdout.write(releasePage(JSON.parse(readFileSync(file, "utf8"))));
  } catch (error) {
    console.error(`::error::release-notes/${version}.json: ${error.message}`);
    process.exit(1);
  }
}
