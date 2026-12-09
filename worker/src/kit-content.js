// Public contract-only content. The deploy process injects the private module.
import { renderKitMarkdown } from "./kit-format.js";

export const KIT_CONTENT_IS_STUB = true;
export const startHere = "STUB start: real content is injected at deploy.";
export const prompts = Array.from({ length: 7 }, (_, index) => ({
  number: index + 1,
  title: `STUB step ${index + 1}`,
  video: "STUB video slot",
  prompt: `STUB PROMPT ${index + 1} - real text is injected at deploy`,
}));
export const templates = `## STUB template 1
[Private offer template]

## Contact list (up to ten)
| STUB contact | STUB status |
| --- | --- |
| Placeholder | Placeholder |
| Plan to find the rest: [ ] | |

## STUB template 3
[Private message templates]

## STUB template 4
| STUB day | STUB reply |
| --- | --- |
| Placeholder | Placeholder |`;
export const sample = "STUB sample";
export const whatToSkip = "STUB skip notes";
export const finishChecklist = "- [ ] STUB checklist";
export const resources = "STUB resources";
export const kitBundle = ["# STUB kit", startHere, ...prompts.map((step) => "```text\n" + step.prompt + "\n```"), templates, sample, whatToSkip, finishChecklist, resources].join("\n\n");

export function kitForOrder(order) {
  const bumps = [];
  if (order.lines?.blueprint?.status === "succeeded") bumps.push({ kind: "blueprint", title: "STUB Blueprint", instructions: "STUB: Blueprint delivery by email." });
  if (order.lines?.voice?.status === "succeeded") bumps.push({ kind: "voice", title: "STUB review", instructions: "STUB: review delivery by email." });
  const [name, domain] = String(order.email || "").split("@");
  const email = name && domain ? `${name[0]}***@${domain}` : "";
  return { title: "STUB kit", email, startHere, prompts, templates, templatesHtml: renderKitMarkdown(templates), sample, whatToSkip, finishChecklist, resources, bumps };
}
