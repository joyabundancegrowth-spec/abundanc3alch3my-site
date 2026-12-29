import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";
import { paidFingerprints, checkNoPaidContent } from "../scripts/check-no-paid-content.mjs";

const file = new URL("../private/kit-content.js", import.meta.url);
let exists = true;
try { await access(file); } catch (error) {
  if (error.code !== "ENOENT") throw error;
  exists = false;
}
const content = exists ? await import(file.href) : null;
const options = { skip: exists ? false : "Private content is not installed in this clone" };

test("private content supplies 25 distinct runtime fingerprints without tracked leaks", options, async () => {
  const lines = await paidFingerprints();
  assert.equal(lines.length, 25);
  assert.equal(new Set(lines).size, 25);
  assert.ok(lines.every((line) => line.length > 60));
  await checkNoPaidContent();
});

test("private pack exports seven complete chained steps", options, () => {
  assert.equal(content.KIT_CONTENT_IS_STUB, false);
  assert.equal(content.prompts.length, 7);
  const marker = ["SAVE THIS", ": Step"].join("");
  for (const step of content.prompts) {
    assert.ok(step.prompt.includes(`${marker} ${step.number} output`));
    assert.ok(step.prompt.includes(`END SAVE: Step ${step.number}`));
    assert.ok(content.kitBundle.includes(step.prompt));
    assert.match(step.prompt, /ONE question/);
  }
  assert.ok(content.kitBundle.includes(content.templates));
});

test("private pack retains source, sensitive-work and date safeguards", options, () => {
  const steps = content.prompts;
  for (const step of steps) {
    assert.match(step.prompt, /about 12 questions/);
    assert.match(step.prompt, /memory/);
    assert.match(step.prompt, /same chat/);
  }
  assert.match(steps[2].prompt, /two more areas/);
  assert.match(steps[2].prompt, /starred/);
  for (const step of [steps[3], steps[5]]) {
    assert.match(step.prompt, /licences/);
    assert.match(step.prompt, /employer policies/);
    assert.match(step.prompt, /legal advice/);
  }
  for (const step of [steps[5], steps[6]]) {
    assert.match(step.prompt, /factual claim/);
    assert.match(step.prompt, /source/);
    assert.match(step.prompt, /today's date.*already gave.*chat/);
    assert.match(step.prompt, /nothing was removed or changed/);
    assert.match(step.prompt, /save directly/);
  }
  assert.match(steps[6].prompt, /\[their actual words\].*bracket/);
  assert.match(steps[4].prompt, /found by AI/);
});

test("private bundle retains templates and honest evidence", options, () => {
  assert.match(content.templates, /## Contact list \(up to ten\)/);
  assert.match(content.templates, /Plan to find the rest: \[ \]/);
  assert.match(content.templates, /Why me/);
  assert.match(content.templates, /Reply/);
  assert.doesNotMatch(content.templates, /\| No reply yet \|/);
  assert.match(content.sample, /SAMPLE/);
  assert.match(content.sample, /invented/);
  assert.match(content.whatToSkip, /regulated/);
});

test("private buyer text contains no internal launch notes", options, () => {
  const paid = content.kitForOrder({ lines: { blueprint: { status: "succeeded" }, voice: { status: "succeeded" } } });
  assert.doesNotMatch(content.kitBundle + JSON.stringify(paid), /draft|proposed|preview|confirm before launch|Brandon to add|TODO|\[WHATSAPP/i);
});
