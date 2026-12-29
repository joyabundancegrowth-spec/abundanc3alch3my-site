# First Offer Kit sales page v2

December 9, 2026. Built by Codex from Brandon's v2 brief and Quill's updated copy. PR #11, branch `cursor/first-offer-kit-funnel-c2ac`. The implementation commit contains this report; its published hash is supplied in the completion reply.

## Preservation

Tag `fok-sales-v1-testimonial-slots` points to `0fbef952a1d7e3ae889d44c69274909109fb2e3d` and was pushed normally. Archived page: `with-testimonial-slots.html`, with `sales-v1.css`. It has noindex/nofollow, no scripts, disabled controls and no inbound sales-page link. Absolute asset paths still resolve.

## Page and proof

Required headline retained. The 23 mapped reference sections remain in order. Empty testimonial slots are gone. Expanded seven prompt explanations, example AI interview, fictional one-page offer, access-page contents, both optional bumps and 18 FAQs. The fictional USD 75 example is labeled teaching material, never a customer result or a suggested earnings outcome.

- **Mat Chandler, Holy Wow Cacao & Co.** ? original homepage screenshot beside the author story in section 16.
- **Lindsay James** ? original homepage screenshot near the final CTA in section 21.

Each says: ?About Brandon?s coaching and build work, not about the First Offer Kit.? Both are uncropped, unedited and link to the original full-size screenshot. There are exactly two testimonial figures.

## Image inventory

All product illustrations came from Codex built-in image generation. The tool exposes no model selector or underlying identifier, so I cannot honestly identify it as ?Image 2.5.? There were no image/reference inputs, people or faces. Brandon's headshot masters were not used or uploaded. Existing real photo files were used directly. All generated assets are WebP, at 720 ? 540 except the 1120 ? 683 bundle. Every image element has alt text and dimensions; below-fold artwork loads lazily. The readable sample offer and step labels use HTML rather than generated small text.

| Page path | Type/source | Model | Bytes |
|---|---|---|---:|
| `/assets/img/about/brandon-coffee-shop-720.webp` | Existing real photograph | None | 99,598 |
| `/assets/img/about/lake-atitlan-wide-1120.webp` | Existing real photograph | None | 181,404 |
| `/assets/img/testimonials/lindsay-james.png` | Existing unaltered homepage screenshot | None | 77,291 |
| `/assets/img/testimonials/mat-chandler-holy-wow-cacao.png` | Existing unaltered homepage screenshot | None | 200,017 |
| `/first-offer-kit/img/blueprint-mockup.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 35,586 |
| `/first-offer-kit/img/card-american_express.svg` | Payment-brand SVG, unchanged | None | 1,582 |
| `/first-offer-kit/img/card-discover.svg` | Payment-brand SVG, unchanged | None | 2,885 |
| `/first-offer-kit/img/card-master.svg` | Payment-brand SVG, unchanged | None | 1,553 |
| `/first-offer-kit/img/card-visa.svg` | Payment-brand SVG, unchanged | None | 3,189 |
| `/first-offer-kit/img/kit-bundle.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 44,174 |
| `/first-offer-kit/img/powered-by-stripe-white.svg` | Official supplied Stripe SVG, unchanged | None | 3,595 |
| `/first-offer-kit/img/prompt-01-profile.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 26,506 |
| `/first-offer-kit/img/prompt-02-wiring.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 27,480 |
| `/first-offer-kit/img/prompt-03-solved.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 23,472 |
| `/first-offer-kit/img/prompt-04-ideas.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 29,004 |
| `/first-offer-kit/img/prompt-05-evidence.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 31,014 |
| `/first-offer-kit/img/prompt-06-offer.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 23,782 |
| `/first-offer-kit/img/prompt-07-first-ask.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 21,992 |
| `/first-offer-kit/img/voice-review-mockup.webp` | Generated product illustration | Built-in image_gen; model ID not exposed | 29,384 |
| `/first-offer-kit/img/written-offer-check.svg` | Original local SVG policy badge | None; authored SVG | 1,112 |

Existing favicon: `/logo-mark.png`, unchanged brand asset, no generation model. Total unique page image assets above: **864,620 bytes** (about 0.86 MB); generated WebP assets: **292,394 bytes**. Repeated images reuse the same URLs. Prompt record: [image-generation-prompts.md](image-generation-prompts.md).

## Trust items

Our own Written Offer Check SVG says ?conditional refund / see draft terms,? with no day count or 100% claim. The text block retains its draft marking and conditional policy.

Small, unchanged Visa, Mastercard, American Express and Discover marks are from the Shopify/ActiveMerchant payment-icons project; the original MIT license is included in `img/payment-icons-LICENSE.txt`. Source pattern: `https://raw.githubusercontent.com/activemerchant/payment_icons/master/app/assets/images/payment_icons/{visa,master,american_express,discover}.svg`.

The white Powered by Stripe badge is byte-identical (SHA-256 checked) to the official file supplied with the brief. It keeps its proportions and links to https://stripe.com. Strip wording: ?Secure checkout powered by Stripe? and ?Encrypted checkout (HTTPS/TLS). Card details go to Stripe, never to this site.? No wallet, endorsement, award or certification claim was added.

## Verification

- `npm test` in `worker/`: **36 passed, 0 failed** after rebasing onto the other worker's delivery commit `6c50ebb`. All original 22 tests still pass; that commit added 14 delivery tests.
- Headless Edge at **1440 px** and **390 px**: required headline, 23 mapped sections, 18 FAQs, seven prompt details, two testimonials and no horizontal overflow passed.
- Mocked-Stripe checkout at both widths passed: modal open/close/reopen, unticked bumps, totals 17/36/63, consent gate before API request, unchanged bump request shape, card mount, change-selection and pay redirect. **Zero real Stripe requests**; this is not a real-card or live end-to-end test.
- All 63 image elements have dimensions and alt text. Capture verifies every image completes with nonzero natural width. Archive has zero scripts; the live sales page has no archive link.
- Stitched screenshots: `screens/v2-desktop.png` and `screens/v2-mobile.png`. Screens and the prior `REVIEW-codex.md` are excluded from the commit.
- Desktop: **54,490 px** high at 1440 px wide. Mobile: **76,705 px** high at 390 px wide. Both exceed the requested desktop length without empty proof slots.
- Only owned sales-page paths are changed. Payment code, catalog and worker files remain unchanged by this work. No deploy or Stripe configuration action.

## Flags and decisions

1. **Brandon must confirm the refund request window.** The proposed 30 days remains visibly draft; the badge contains no day count. This page is a preview, not a live-launch declaration.
2. **?It?s helped people tremendously? is omitted.** Brandon has not answered/substantiated that Blueprint claim.
3. **Delivery readiness is separate.** The synced delivery commit provides the paid prompt pack, templates, download and no-login reader. Its `worker/KIT.md` confirms eight video positions still say ?Video coming?; automatic access email, Blueprint enrollment, Skool URL and final refund terms remain launch items. The WhatsApp review number also needs Brandon; email and the submission endpoint remain available. The sales page preserves a readiness notice and makes no tested completion-time claim. Free-account workflow also needs its final usability check before launch.
4. The $27 checkout review is separate from Sprint feedback and is not credited toward a later Sprint, matching the updated copy.
5. **Model identification limit:** built-in image generation worked, but its model ID is not exposed. No external face upload occurred.

Voice audit receipt: [humanize-audit.md](humanize-audit.md). The final copy names files, outputs and actions; it does not add invented experience or proof.
