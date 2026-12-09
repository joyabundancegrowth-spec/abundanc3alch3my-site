import { kitBundle, kitForOrder } from "../src/kit-content.js";

// Check all served strings, including both paid add-ons. Source-only TODOs stay in code.
const paid = kitForOrder({ lines: { blueprint: { status: "succeeded" }, voice: { status: "succeeded" } } });
const text = kitBundle + "\n" + JSON.stringify(paid);
const patterns = [/draft|proposed|preview|confirm before launch|Brandon to add|TODO/ig, /\[WHATSAPP/ig];
const matches = patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]));
if (matches.length) {
  console.error("Kit launch check failed: buyer-facing text contains " + [...new Set(matches)].join(", "));
  process.exitCode = 1;
} else {
  console.log("Kit text launch check passed. This checks text cleanup only, not overall launch readiness.");
}
