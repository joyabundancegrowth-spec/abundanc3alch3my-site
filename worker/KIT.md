# First Offer Kit delivery

## Content and assets

The real pack lives only in ignored `worker/private/kit-content.js`. The canonical deployment copy on the box is `/workspace/fok-kit-private/`. Never commit either copy. The deploy script swaps the real module into the uploaded `kit-content.js`; the public `worker/src/kit-content.js` is a contract-only stub flagged `KIT_CONTENT_IS_STUB = true`. The real module exports false and preserves the same exports. Historical commits are unchanged; moving HEAD content does not erase earlier public exposure.

The private file keeps the flat module's relative formatter import. An ignored `worker/private/kit-format.js` forwarding module supports local private tests; the deployment already has the actual flat formatter. No private files belong in an asset root. `.gitignore`, `.assetsignore` and the local server exclude private storage. GitHub Pages excludes the whole Worker directory.

Run `npm test` from `worker/`. Without private storage, access tests run against the stub and private quality tests explicitly skip. With private storage installed, those quality tests run too. `npm run local` uses the stub and does not expose private source.

Run `npm run launch-check` from `worker/` with the private file installed, or set `KIT_CONTENT_FILE` to the real module's absolute path. Missing files, stub content, internal notes and placeholders fail the check. It also runs `scripts/check-no-paid-content.mjs`, which rejects tracked interview markers. The stub is never launchable. Do not deploy as part of this task.

## Separate kit access

New orders receive a second random 128-bit token from `newToken()` in the order store's `createOrder`. `ORDER_LEDGER` stores it as `kitToken`. `PURCHASES` indexes `kit:{kitToken}` to the original order token. The in-memory store uses the same mapping. The kit lookup checks that the indexed order still owns that exact kit token. It reads the authoritative ledger, not the KV order mirror.

After payment, the thanks page calls `POST /api/first-offer-kit/kit-access` with `{ "orderToken": "<original order token>" }`. This requires a succeeded checkout and kit line. Existing orders without `kitToken` receive one atomically when this endpoint is called. Repeated/concurrent calls keep the same token and repair its KV index. A failed index write fails the request; the thanks page can retry. KV propagation can also require a retry; no fallback accepts an order token as a kit token.

The resulting link is `/first-offer-kit/kit/?token=<kitToken>`. The reader uses only `Authorization: Bearer <kitToken>` for:

- `GET /api/first-offer-kit/blueprint-access`: only `{kit, blueprint, currency}` entitlement facts. Uses the authoritative kit gate and works even when private kit content is not injected. Never exposes buyer information, prompts or order credentials. A Blueprint is eligible only when both statuses are `succeeded` and currency is `usd`.
- `GET /api/first-offer-kit/kit`: prompts, templates, safe rendered tables, masked buyer email and purchased bump instructions.
- `GET /api/first-offer-kit/kit/download`: exact Markdown attachment.
- `GET /api/first-offer-kit/kit/download?format=html`: self-contained HTML attachment for Docs or printing.

Query-string authentication is not accepted by these endpoints. Every response is `Cache-Control: no-store`; the shell has noindex and no-referrer. The kit response contains neither the order token nor the full buyer email. The reader has no link back to a charge-capable order page. CORS permits Authorization for the existing allowed origins. If using separate hosts, set the reader's `fok-api-base` meta value and the existing `FUNNEL_ALLOWED_ORIGIN` setting.

The kit token is strictly read-only: it cannot authenticate order, confirm, upsell, downsell, kit-token issuance or the existing submission endpoint. The kit review box prepares an email locally for the buyer to send; it makes no API write and includes neither token in the message. The original thanks-page submission box still uses the original order credential and purchase checks. No charge, seat, Stripe or webhook-payment logic was changed.

**Decline protection:** a recorded no prevents later yes and confirmation attempts for that same offer, with no provider call or seat reservation. Sprint no still allows Solo yes. A card decline is separate and can retry. Recommended follow-up: an approximately 60-minute upsell window, requiring a separate approved policy. No time window is implemented.

## Buyer tools and manual delivery

The reader renders two template tables and provides rich HTML clipboard buttons. Each includes a plain-text format in the same clipboard item. If rich copying is unavailable, the reader directs buyers to the HTML download. The reply log includes silence in the Reply column. Finish checklist ticks are booleans in this browser's localStorage only; raw answers and offers are not stored there. Buyers save their step outputs in their own document. Tick state does not sync between devices.

All video positions say "Video coming. The written steps are complete." The paid text points to the sales page for refund terms without claiming they have been finalized. `npm run launch-check` separately rejects draft/proposed/preview/internal TODO strings and WhatsApp placeholders in the entire served pack and paid bump instructions; it is not part of `npm test` and is not proof of overall launch readiness.

The $19 Blueprint bump defaults to the Kit Edition; the full Founder Advantage Blueprint is available on request. The thanks page and kit Add-ons section build `https://reading.brandonhuston.com/kit-blueprint/begin?ref=<kitToken>`. Never use the charge-capable order token. Do Step 1 first, then the Blueprint, then bring "How I work" notes into Step 2. Private bump instructions are maintained by Essence in the box-only module. No checkout email delivery is promised. No WhatsApp number was added; `TODO(whatsapp-number)` stays in code only.

## Manual lost-link recovery

1. Ask the buyer to email `hello@brandonhuston.com` from the address used to pay. Do not send an access link to an unrelated address.
2. In the correct Stripe account and mode, find the successful kit PaymentIntent using that email/customer. Read its `metadata.order_token`. This is lookup only: do not charge, refund or create a PaymentIntent as a recovery step. Verify the email and purchased kit against the matching order in the same environment.
3. Call `POST /api/first-offer-kit/kit-access` with that original order token. It returns the existing `kitToken`, or issues/indexes one for a legacy paid order. Do not put the original order token in the recovery link or email.
4. For a paid Blueprint bump, also build `https://reading.brandonhuston.com/kit-blueprint/begin?ref=<kitToken>` using that same read-only token. Confirm ownership through the entitlement endpoint; never use an order token across hosts.
5. Send `/first-offer-kit/kit/?token=<kitToken>` to the verified purchase email using the normal manual mailbox. Tell the buyer to bookmark it and keep it private. Keep tokens out of support notes and logs. This runbook does not authorize the agent to send recovery email without a user request.

## Refunds

A signed `charge.refunded` event revokes only a fully refunded kit checkout. The store looks up the checkout PaymentIntent, verifies the authoritative ledger and marks the kit line refunded atomically. Existing KV mirrors backfill the lookup for older orders. Metadata lookup is a verified fallback. The token stays indexed: content and both downloads return 403 with the access-ended code, and the reader shows the refund support message without content.

Partial refunds and Sprint/Solo refunds do not revoke the kit. Duplicate events are harmless; refunded status takes precedence over later success or stale writes. Configure Stripe separately to deliver `charge.refunded`; no configuration was changed here. Individual refund events are intentionally ignored because they lack the charge's cumulative refund total. Dispute handling remains a follow-up.

**Provider follow-ups:** automatic access email needs an email provider. Review notifications, reply-by dates and an operator review queue are also still absent; do not claim submissions notify Brandon. Until those are connected, Brandon must check the purchase records for submissions made through the thanks page. The community link remains available by manual email. Final refund terms, promised videos and real free-account usability runs remain launch work; the simulation in `run-1.md` is not a real three-provider test.

## Validation and release boundary

Run `npm test` and `npm run launch-check` from `worker/`. Coverage includes distinct-token scopes, paid-only gates for both download formats, masked email, concurrent legacy token issuance, the actual ledger's token persistence through a mocked Durable Object host, KV lookup verification, escaped HTML, source-check instructions, CORS, no-store and static leaks. Existing payment/seat/webhook tests remain intact. Browser QA uses synthetic local orders and no Stripe calls.

Stay on `cursor/first-offer-kit-funnel-c2ac`; pull with rebase before every normal push. Do not deploy, change Stripe or live-charge settings, merge, commit `REVIEW-claude.md`, or edit the other agent's sales-page files.

## Runtime stub protection

The box deployment script, maintained outside this repository, injects the real private module. No deploy script is added here. A direct Wrangler deploy from this repository uploads the stub; paid kit JSON and both downloads then return 503 instead of exposing placeholder text. Do not use direct deployment for a release.

`ALLOW_STUB_KIT=1` is only for tests and `npm run local`, which set it explicitly. Keep that override unset in production. The real injected module exports a false stub flag and does not need the override. This runtime check supplements launch-check; it does not replace the private-content injection step.

## Authentication and cancellation

When a buyer declines an offer awaiting bank authentication or a payment method, the API cancels the existing PaymentIntent first and verifies cancellation before recording no. It records the terminal cancelled state, frees a Sprint reservation, and allows the other offer. Processing or unknown outcomes return a retry message and retain the reservation. A failed or uncertain cancellation never silently records no.

Confirmation checks the existing payment before applying the recorded-no guard. If the bank already completed it, the order is settled as paid and the buyer continues to the kit. The No button stays on the page on a checking error; it does not navigate into the other offer with an unresolved payment. All cancellation tests use a fake Stripe provider; no live or test-account API calls were made in this task.

## Runtime content fingerprints

When the private module exists, the tracked-content check derives 25 distinct long text lines from it at run time and checks them literally with git grep. The asset-root test uses those same fingerprints. The original interview-marker checks remain active even in clean clones without private content. No private lines are copied into tracked tests, source or documentation, and failure output lists filenames rather than paid text.

## Step videos

`worker/src/kit-videos.js` holds `KIT_VIDEOS` with keys `start` and `1` to `7`, all empty for now. Empty means the kit page keeps saying "Short videos are coming". To add a video, paste its URL there, commit, push, and redeploy with the box deploy script. Accepted links: YouTube (watch, youtu.be, shorts, embed; shown through youtube-nocookie), Vimeo, or a same-site `.mp4` under `/first-offer-kit/`. Anything else is ignored.

Privacy note: the embed is visible to anyone who has the kit link. Make YouTube uploads "unlisted" at minimum. The video file itself should never be in the public repo.
