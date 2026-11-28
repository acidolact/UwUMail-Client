// The screenshots workflow runs a public repository's code and publishes what it saw: started by hand
// only, read-only, without secrets, and with no action the Android build doesn't use already.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCREENS, SIZES } from "./screenshots.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = read(".github/workflows/screenshots.yml");
const uses = (text) => [...text.matchAll(/uses: (\S+)/g)].map((match) => match[1]);

test("the screenshots are only taken by hand, read-only and without secrets", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:\n\npermissions:\n  contents: read\n\njobs:\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  assert.doesNotMatch(workflow, /secrets\./);
});

test("the screenshots use only the actions the Android build pins", () => {
  const known = new Set(uses(read(".github/workflows/android.yml")));
  assert.ok(uses(workflow).length > 0);
  for (const action of uses(workflow)) assert.ok(known.has(action), action);
});

test("what was taken is kept even when a job fails", () => {
  assert.equal(workflow.match(/if: always\(\)/g).length, 2);
});

test("every screen and size has its own file name", () => {
  for (const list of [SCREENS, SIZES]) {
    assert.equal(new Set(list.map((each) => each.name)).size, list.length);
  }
});
