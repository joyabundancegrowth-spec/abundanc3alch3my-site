import { spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export async function paidFingerprints() {
  const file = new URL("../private/kit-content.js", import.meta.url);
  try { await access(file); } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const content = await import(file.href);
  const text = [content.startHere, ...content.prompts.map((step) => step.prompt), content.templates, content.sample, content.whatToSkip, content.finishChecklist, content.resources].join("\n");
  const lines = [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 60))];
  if (lines.length < 25) throw new Error("Private content needs at least 25 distinctive long lines for the fingerprint check.");
  return Array.from({ length: 25 }, (_, index) => lines[Math.floor(index * (lines.length - 1) / 24)]);
}

function grepTracked(patterns, fixed = false) {
  const result = spawnSync("git", ["grep", "-l", ...(fixed ? ["-F"] : []), ...patterns.flatMap((line) => ["-e", line]), "--", ".", ":!worker/private"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8",
  });
  if (result.status === 1) return;
  if (result.status === 0) throw new Error("Tracked paid content found in: " + result.stdout.trim().split(/\r?\n/).join(", "));
  throw new Error("Could not run tracked-content check: " + (result.stderr || result.error?.message || "git failed"));
}

export async function checkNoPaidContent() {
  grepTracked([["SAVE THIS", ": Step"].join(""), ["How to work", " with me"].join("")]);
  const fingerprints = await paidFingerprints();
  if (fingerprints.length) grepTracked(fingerprints, true);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await checkNoPaidContent(); console.log("Tracked-content check passed."); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
