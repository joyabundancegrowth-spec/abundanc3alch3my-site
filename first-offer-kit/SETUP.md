# First Offer Kit — setup

The funnel is `/first-offer-kit/`, `/first-offer-kit/upsell/`, `/first-offer-kit/downsell/`, and `/first-offer-kit/thanks/`. Pages are static. Charges, the saved card, and the purchase record run in the Worker in `worker/`.

Nothing here is attached to brandonhuston.com. Do not add a route on that hostname until you mean to launch. Merging this branch publishes the HTML through the existing GitHub Pages site, so leave the pull request unmerged until the copy and the Stripe objects are ready. The pages are `noindex`.

## What serves the live site

Checked December 9, 2026:

- This repo (`joyabundancegrowth-spec/abundanc3alch3my-site`) is the site. `CNAME` is `brandonhuston.com`. `www` is a CNAME to `joyabundancegrowth-spec.github.io`. The apex A records are GitHub Pages. A request to the homepage returns `server: GitHub.com` and the same HTML as `index.html`.
- DNS is hosted at Cloudflare (`demi.ns.cloudflare.com`, `randy.ns.cloudflare.com`). The records are not proxied, so a Worker route on `brandonhuston.com` will not run until a hostname is proxied (orange-cloud).
- `/waitlist/` is also served by GitHub Pages from this repo today.

## Stripe objects (test mode first)

In the Stripe account that should take these payments, switch to **test mode** and create five one-time USD Prices. Put each Price id in the matching variable. Amounts are read from Stripe. The numbers in `first-offer-kit/catalog.json` are display fallbacks only, used when Stripe is not connected. Checkout will not charge them.

| Variable | Product | Provisional amount |
|---|---|---|
| `STRIPE_PRICE_KIT` | The First Offer Kit | 1700 cents |
| `STRIPE_PRICE_BLUEPRINT` | Founder Advantage Blueprint (checkout price) | 1900 cents |
| `STRIPE_PRICE_VOICE` | Voice-note review | 2700 cents |
| `STRIPE_PRICE_SPRINT` | First Offer Sprint | 19700 cents |
| `STRIPE_PRICE_SOLO` | First Offer Sprint Solo | whatever that Price is (it may be 6700 cents, not 4700) |

Prices must be active, one-time, and USD. A Price above 50000 cents is rejected. That cap lives in `worker/src/catalog.js` (`MAX_CHARGE_CENTS`).

The connected Stripe plugin on this machine is the live Find My Funders account. No products were created there.

## Secrets and variables

Set these on the Worker. Never commit them. `worker/.dev.vars` is gitignored and is how `wrangler dev` and `npm run local` see them.

Secrets (`npx wrangler secret put` from `worker/`, or the dashboard):

- `STRIPE_SECRET_KEY` — `sk_test_...` while testing
- `STRIPE_WEBHOOK_SECRET` — `whsec_...` from the webhook endpoint

Variables (dashboard, or `vars` in `wrangler.jsonc` when you are ready to commit test Price ids):

- `STRIPE_PUBLISHABLE_KEY` — `pk_test_...`
- `STRIPE_PRICE_KIT`
- `STRIPE_PRICE_BLUEPRINT`
- `STRIPE_PRICE_VOICE`
- `STRIPE_PRICE_SPRINT`
- `STRIPE_PRICE_SOLO`

Optional:

- `FUNNEL_ALLOWED_ORIGIN` — comma-separated origins, only if the pages and the API are on different hosts. Example: `https://brandonhuston.com`. Leave unset when the Worker serves both.
- `ALLOW_LIVE_CHARGES` — leave unset. The Worker rejects `sk_live_` / `rk_live_` keys until this is the string `true`.

## KV

Purchases are stored in Workers KV, binding name `PURCHASES`.

```sh
cd worker
npx wrangler kv namespace create PURCHASES
```

Paste the printed id over the placeholder in `worker/wrangler.jsonc` (`kv_namespaces[0].id`) before any deploy. The placeholder id is not a real namespace.

The purchase record itself lives in two Durable Objects, not in a read-modify-write of KV:

- `ORDER_LEDGER` — one object per order. Every write is serialized and merged so a slow confirm cannot wipe a Sprint that was saved while it was waiting. Payment status only moves forward.
- `SPRINT_ROSTER` — one object for the cohort. A seat is reserved before the Sprint charge and released only when that charge fails for certain. Six committed or reserved seats means the next buyer is refused, including someone whose bank check finishes after the cohort filled.

`npx wrangler deploy` will apply the `v1` migration for those classes. Do not add a route on brandonhuston.com.

KV `PURCHASES` still receives a copy of each order after it is saved (`order:{token}`) so the record can be browsed. It is not the source of truth.

## Webhook

Endpoint, once the Worker has a hostname:

`https://<worker-host>/api/first-offer-kit/webhook`

Listen for:

- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `charge.refunded` (full checkout refunds end kit access)

The buyer’s browser also confirms the PaymentIntent, so a slow webhook does not block the upsell. The webhook is what records the purchase if they close the tab. Unsigned requests are rejected.

Local listener, from `worker/`, with the Stripe CLI logged into the **test** account:

```sh
stripe listen --forward-to localhost:8787/api/first-offer-kit/webhook
```

Put the CLI’s webhook secret in `.dev.vars` as `STRIPE_WEBHOOK_SECRET`.

## Card rules

Checkout creates one PaymentIntent for the kit plus any checked bumps, with `setup_future_usage=off_session`. The buyer has to tick consent that the card is charged again only if they click yes.

The Sprint and Sprint Solo buttons create a separate PaymentIntent with `off_session=true` and `confirm=true`, using the saved card. The amount is the Stripe Price, not a number in the page. “No thanks” records a decline and does not create a charge. A buyer can end with the Sprint or Solo, not both. A second yes reuses the same attempt while the first charge is still processing, waiting on the bank, or the response was lost. A definite card decline is the only time a new attempt starts. If the bank requires authentication, the API returns `requires_action` and the page calls `confirmCardPayment`. There is no trial and no later automatic charge.

Test card `4242 4242 4242 4242`, any future expiry, any CVC, any postal code. Use `4000 0025 0000 3155` to see the bank-authentication fallback.

## Run it

```sh
cd worker
npm install
npm test
npm run local
```

`npm run local` serves the site and the API together at `http://127.0.0.1:8787/first-offer-kit/` using an in-memory purchase record (it disappears when the process stops). Without `.dev.vars`, the pages render and the pay button explains that Stripe is not connected.

`npm run dev` is `wrangler dev` (local KV, assets from the repo). Do not pass `--remote`.

A preview deploy, still not on the live domain:

```sh
cd worker
npx wrangler deploy
```

That publishes `brandonhuston-first-offer-kit.<account>.workers.dev` only. `wrangler.jsonc` has no `routes`. Workers.dev previews are public. The asset upload skips videos, `worker/`, and `.git` via `.assetsignore`.

If the HTML stays on GitHub Pages and the API stays on the Worker, set `<meta name="fok-api-base" content="https://brandonhuston-first-offer-kit.<account>.workers.dev">` on the four pages and set `FUNNEL_ALLOWED_ORIGIN` to `https://brandonhuston.com`.

To run the API on the apex later, proxy the hostname through Cloudflare and add a route for `/api/first-offer-kit/*` only. That is a production change. It is not done in this branch.

## Still for Brandon, not invented here

- Real sales copy (everything marked placeholder is waiting on the writer).
- The prompt file and videos on the thank-you page.
- Where a Blueprint bought in this checkout enters the existing portal.
- The Skool link and the Sprint start date.
- The Sprint refund rule. It is not stated as a promise.
- A weekly cap on voice notes. The page does not show a fake remaining count.
- Remove `noindex` when the page should be found.
- Turn `ALLOW_LIVE_CHARGES` on only when test payments look right, and swap in live Price ids and live keys.

## Private product module

The real content is in ignored `worker/private/kit-content.js`, with its canonical deployment copy on the box at `/workspace/fok-kit-private/`. Never commit it. The deploy script injects it as the flat `kit-content.js` Worker module. The tracked `worker/src/kit-content.js` is a stub only and cannot pass launch-check. Preserve the same exports and the false stub flag in the real module.

From `worker/`, `npm test` works without the private file: private-content checks skip while endpoint/access tests use the stub. Installing the real private module enables those quality checks. The ignored formatter forwarding module beside the private file supports its relative import locally. `npm run local` still uses the stub and denies requests for the Worker/private tree.

Run `npm run launch-check` with the real private file installed. `KIT_CONTENT_FILE` may select another absolute file path; the default is `worker/private/kit-content.js` relative to the repository. The check fails on missing/stub content, internal placeholders and tracked interview markers. It never grants launch approval or deploys anything. The public history is intentionally not rewritten; earlier exposure cannot be undone by replacing HEAD.

## Refund access revocation

The Stripe webhook endpoint must also listen to `charge.refunded`. This code change does not update Stripe configuration. A signed full refund of the checkout PaymentIntent marks the kit line refunded and ends kit JSON and both download formats with the access-ended response. The read token remains indexed so buyers see a useful support message.

New orders have a checkout-PaymentIntent lookup in PURCHASES. Older KV order mirrors can locate a candidate; the authoritative order ledger verifies the PaymentIntent before revocation. Charge metadata is a fallback, also checked against the checkout id. Full refunds are recognized by the full-refund flag or cumulative refunded amount reaching the charge amount. Partial refunds and Sprint/Solo refunds leave kit access in place. Refunded kit status cannot be restored by a delayed success event or stale order write.

Individual `refund.created` / `refund.updated` events are not used: they do not reliably carry the cumulative charge-refund total needed to distinguish a full checkout refund. Listen to `charge.refunded`. Disputes and a payment time window remain separate follow-ups.

## Runtime stub protection

The box deployment script, maintained outside this repository, injects the real private module. No deploy script is added here. A direct Wrangler deploy from this repository uploads the stub; paid kit JSON and both downloads then return 503 instead of exposing placeholder text. Do not use direct deployment for a release.

`ALLOW_STUB_KIT=1` is only for tests and `npm run local`, which set it explicitly. Keep that override unset in production. The real injected module exports a false stub flag and does not need the override. This runtime check supplements launch-check; it does not replace the private-content injection step.
