import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkNoPaidContent } from "./check-no-paid-content.mjs";

// Check all served strings, including both paid add-ons. Source-only TODOs stay in code.
try {
  await checkNoPaidContent();
  const file = process.env.KIT_CONTENT_FILE ? pathToFileURL(resolve(process.env.KIT_CONTENT_FILE)) : new URL("../private/kit-content.js", import.meta.url);
  const content = await import(file.href);
  if (content.KIT_CONTENT_IS_STUB !== false) throw new Error("Real private content is required; a stub cannot launch.");
  const paid = content.kitForOrder({ lines: { blueprint: { status: "succeeded" }, voice: { status: "succeeded" } } });
  const text = content.kitBundle + "\n" + JSON.stringify(paid);
  const patterns = [/draft|proposed|preview|confirm before launch|Brandon to add|TODO/ig, /\[WHATSAPP|\bSTUB\b|placeholder/ig];
  const matches = patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]));
  if (matches.length) throw new Error("Buyer-facing text contains " + [...new Set(matches)].join(", "));
  console.log("Private kit text and tracked-content checks passed. This is not overall launch approval.");
} catch (error) {
  console.error("Kit launch check failed: " + error.message);
  process.exitCode = 1;
}
