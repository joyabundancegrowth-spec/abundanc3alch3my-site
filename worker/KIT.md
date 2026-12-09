# First Offer Kit delivery

The paid source is `src/kit-content.js`. It exports seven complete interview prompts, templates, a labeled invented sample, a skip list, a finish checklist, and `kitBundle` (the exact Markdown download). Keep it in this flat Worker module: the uploader includes top-level `src/*.js` modules only. Do not copy the pack into static site files. `.assetsignore` excludes `worker/**` from Worker asset uploads. The root `_config.yml` also excludes `worker` from GitHub Pages' legacy Jekyll build; the Pages API reported legacy publishing from `main` at `/` on December 9, 2026. Keep both exclusions when changing hosting. The repository source itself is not an access-controlled store.

The public `/first-offer-kit/kit/` page is an empty reader shell. Its `?token=` is the existing 32-character lowercase hex order token. The thank-you page builds that link from its `?order=` token once the existing payment flow confirms the order. There is no login. Anyone holding the link has access, so the page asks buyers to bookmark it and keep it private. Answers are saved by the buyer in their own document; the reader does not store them.

Both endpoints read the authoritative order store and require **both** `checkout.status` and `lines.kit.status` to be `succeeded`:

- `GET /api/first-offer-kit/kit?token=...`: JSON for the reader.
- `GET /api/first-offer-kit/kit/download?token=...`: the exact Markdown bundle as an attachment.

Missing, malformed or unknown tokens return 404. An unpaid kit returns 403. Success and error responses use `Cache-Control: no-store`. The shell is noindex and sends no referrer. No new token logging or analytics is added. If the static site and API use separate hosts, set the reader's `fok-api-base` meta value just as for the existing funnel pages, and use the existing `FUNNEL_ALLOWED_ORIGIN` setting.

The server includes Blueprint and voice-review delivery instructions only for their respective succeeded line items. Blueprint enrollment is still a manual email handoff: see `TODO(blueprint-handoff)` in `src/kit-content.js`. This repo has a Blueprint Stripe purchase link but no engine enrollment endpoint. No URL was invented. The site search found no WhatsApp number; the paid review instructions show `[WHATSAPP NUMBER: Brandon to add]` and retain email and the existing submission endpoint. The reader's voice-review form uses that endpoint, whose purchase check remains authoritative.

All eight video positions (Start Here plus seven steps) say **Video coming**. The Skool community URL and final refund terms are still outstanding; the reader says so. There is no automatic access email in this change. These are remaining launch items, not completed integrations.

Run `npm test` in `worker/`. The kit tests cover both endpoint gates, missing/malformed tokens, succeeded payment lines, bump visibility, exact download bytes, no-store, CORS on downloads, review submission authorization, application-log token omission, and the absence of the pack in static assets. The existing checkout, webhook, upsell and thanks-flow tests remain in place. No new dependencies are needed.

Local browser QA on December 9, 2026 used a synthetic paid order and no Stripe calls: seven rendered prompts and video slots, paid add-ons, copy, review submission, mobile overflow, print output, missing/unknown token recovery. The actual browser download was verified by SHA-256 against `kitBundle`; the attached browser downloaded normally even though its Playwright download event was not reported. The test tab was closed and the local preview stopped. Essence's AI test-buyer run and Claude's independent review are separate follow-up work.

This task must remain on `cursor/first-offer-kit-funnel-c2ac`. Pull with rebase before every normal push. Do not deploy, touch Stripe, enable live charges, merge, or edit the other worker's sales-page files.
