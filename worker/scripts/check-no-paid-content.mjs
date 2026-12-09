import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function checkNoPaidContent() {
  const result = spawnSync("git", ["grep", "-l", "-e", ["SAVE THIS", ": Step"].join(""), "-e", ["How to work", " with me"].join(""), "--", ".", ":!worker/private"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8",
  });
  if (result.status === 1) return;
  if (result.status === 0) throw new Error("Tracked paid content found in: " + result.stdout.trim().split(/\r?\n/).join(", "));
  throw new Error("Could not run tracked-content check: " + (result.stderr || result.error?.message || "git failed"));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { checkNoPaidContent(); console.log("Tracked-content check passed."); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
