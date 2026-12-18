import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { displayTotal } from "../src/catalog.js";
import { handleRequest } from "../src/handler.js";
import { createMemoryStore } from "../src/store.js";
import { createStripe, encodeStripeForm, verifyStripeSignature } from "../src/stripe.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function testEnv(overrides = {}) {
  const store = createMemoryStore();
  return {
    ALLOW_STUB_KIT: "1",
    STRIPE_SECRET_KEY: "sk_test_123",
    STRIPE_PUBLISHABLE_KEY: "pk_test_123",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    STRIPE_PRICE_KIT: "price_kit",
    STRIPE_PRICE_BLUEPRINT: "price_blueprint",
    STRIPE_PRICE_VOICE: "price_voice",
    STRIPE_PRICE_SPRINT: "price_sprint",
    STRIPE_PRICE_SOLO: "price_solo",
    PURCHASES: store.kv,
    store,
    ...overrides,
  };
}

function mockStripe(behavior = {}) {
  const prices = {
    price_kit: 1701,
    price_blueprint: 1900,
    price_voice: 2700,
    price_sprint: 19700,
    price_solo: 4700,
    ...behavior.prices,
  };
  const state = { intents: [], calls: [], cancellations: [], saved: new Map() };
  const stripe = {
    state,
    async getPrice(id) {
      if (!prices[id]) throw new Error("missing price");
      return { id, active: true, type: "one_time", currency: "usd", unit_amount: prices[id] };
    },
    async createCustomer() {
      return { id: "cus_test" };
    },
    async createPaymentIntent(fields, opts) {
      const key = opts?.idempotencyKey || "";
      if (key && state.saved.has(key)) {
        state.calls.push({ fields, opts, replay: true });
        return state.saved.get(key);
      }
      state.calls.push({ fields, opts, replay: false });
      const intent = {
        id: `pi_${state.intents.length + 1}`,
        amount: fields.amount,
        currency: fields.currency,
        customer: fields.customer,
        payment_method: fields.payment_method || null,
        client_secret: `cs_${state.intents.length + 1}`,
        metadata: fields.metadata,
        status: behavior.processingFor === fields.metadata?.sku ? "processing" : (fields.confirm ? "succeeded" : "requires_payment_method"),
      };
      const remember = () => {
        state.intents.push(intent);
        if (key) state.saved.set(key, intent);
      };
      if (behavior.loseResponseFor && behavior.loseResponseFor === fields.metadata?.sku && !state.lost) {
        state.lost = true;
        remember();
        const error = new Error("Stripe did not answer.");
        error.unknownOutcome = true;
        error.status = 0;
        throw error;
      }
      if (behavior.authFor && behavior.authFor === fields.metadata?.sku) {
        const error = new Error("Your bank needs to confirm this charge.");
        error.code = "authentication_required";
        error.paymentIntent = { ...intent, status: "requires_action" };
        state.intents.push(error.paymentIntent);
        if (key) state.saved.set(key, error.paymentIntent);
        throw error;
      }
      if (behavior.declineFor && behavior.declineFor === fields.metadata?.sku) {
        const error = new Error("Your card was declined.");
        error.code = "card_declined";
        error.unknownOutcome = false;
        throw error;
      }
      remember();
      return intent;
    },
    async getPaymentIntent(id) {
      const found = state.intents.find((intent) => intent.id === id);
      if (!found) throw new Error("missing intent");
      return found;
    },
    async cancelPaymentIntent(id, opts) {
      state.cancellations.push({ id, opts });
      const found = await stripe.getPaymentIntent(id);
      if (found.status === "succeeded" || found.status === "processing") throw new Error("Payment can no longer be cancelled");
      found.status = "canceled";
      return found;
    },
  };
  return stripe;
}

async function call(env, stripe, method, path, body, headers = {}) {
  const request = new Request(`https://funnel.test${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const response = await handleRequest(request, env, { stripe, store: env.store });
  return { status: response.status, data: await response.json() };
}

async function payForKit(env, stripe, bumps = {}, email = "buyer@example.com") {
  const checkout = await call(env, stripe, "POST", "/api/first-offer-kit/checkout", {
    email,
    name: "Buyer Example",
    consent: true,
    bumps,
  });
  assert.equal(checkout.status, 200);
  const intent = stripe.state.intents.at(-1);
  intent.status = "succeeded";
  intent.payment_method = "pm_card";
  const confirmed = await call(env, stripe, "POST", "/api/first-offer-kit/confirm", { orderToken: checkout.data.orderToken });
  assert.equal(confirmed.data.status, "succeeded");
  return checkout.data;
}

test("provisional bump totals stay in one catalog", () => {
  assert.equal(displayTotal({}), 1700);
  assert.equal(displayTotal({ blueprint: true }), 3600);
  assert.equal(displayTotal({ voice: true }), 4400);
  assert.equal(displayTotal({ blueprint: true, voice: true }), 6300);
});

test("stripe form encodes off-session flags", () => {
  const body = encodeStripeForm({
    setup_future_usage: "off_session",
    off_session: true,
    confirm: true,
    payment_method_types: ["card"],
    metadata: { order_token: "abc", sku: "sprint" },
  });
  assert.equal(body.get("setup_future_usage"), "off_session");
  assert.equal(body.get("off_session"), "true");
  assert.equal(body.get("confirm"), "true");
  assert.equal(body.get("payment_method_types[0]"), "card");
  assert.equal(body.get("metadata[sku]"), "sprint");
});

test("checkout refuses a missing consent box and a live key", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const refused = await call(env, stripe, "POST", "/api/first-offer-kit/checkout", {
    email: "buyer@example.com",
    consent: false,
    bumps: {},
  });
  assert.equal(refused.status, 400);
  assert.equal(stripe.state.calls.length, 0);

  const live = await call(testEnv({ STRIPE_SECRET_KEY: "sk_live_no" }), stripe, "POST", "/api/first-offer-kit/checkout", {
    email: "buyer@example.com",
    consent: true,
    bumps: {},
  });
  assert.equal(live.status, 503);
  assert.match(live.data.error, /test mode/);
});

test("checkout charges Stripe Price amounts and saves the card for later", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const checkout = await call(env, stripe, "POST", "/api/first-offer-kit/checkout", {
    email: "Buyer@Example.com",
    consent: true,
    bumps: { blueprint: true, voice: false },
  });
  assert.equal(checkout.status, 200);
  assert.equal(checkout.data.amount, 1701 + 1900);
  const fields = stripe.state.calls[0].fields;
  assert.equal(fields.setup_future_usage, "off_session");
  assert.equal(fields.confirm, undefined);
  assert.equal(fields.metadata.skus, "kit,blueprint");
  const stored = JSON.parse(await env.PURCHASES.get(`order:${checkout.data.orderToken}`));
  assert.equal(stored.email, "buyer@example.com");
  assert.match(stored.consentText, /only if I click yes/);
});

test("upsell yes is one off-session charge, no is not a charge, and a second yes does not charge again", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const declined = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "no",
  });
  assert.equal(declined.data.next, "downsell");
  assert.equal(stripe.state.calls.filter((call) => call.fields?.metadata?.sku === "sprint").length, 0);

  const yesPaid = await payForKit(env, stripe);
  const bought = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: yesPaid.orderToken,
    decision: "yes",
  });
  assert.equal(bought.data.status, "succeeded");
  const sprintCall = stripe.state.calls.find((call) => call.fields?.metadata?.sku === "sprint");
  assert.equal(sprintCall.fields.off_session, true);
  assert.equal(sprintCall.fields.confirm, true);
  assert.equal(sprintCall.fields.payment_method, "pm_card");
  assert.equal(sprintCall.fields.amount, 19700);

  const again = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: yesPaid.orderToken,
    decision: "yes",
  });
  assert.equal(again.data.status, "succeeded");
  assert.equal(stripe.state.calls.filter((call) => call.fields?.metadata?.sku === "sprint").length, 1);

  const downsell = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", {
    orderToken: yesPaid.orderToken,
    decision: "yes",
  });
  assert.equal(downsell.data.status, "skipped");
  assert.equal(stripe.state.calls.filter((call) => call.fields?.metadata?.sku === "solo").length, 0);
});

for (const [sku, endpoint] of [["sprint", "upsell"], ["solo", "downsell"]]) {
  test(`${sku}: a recorded no refuses later yes and confirm without provider calls or seats`, async () => {
    const env = testEnv();
    const stripe = mockStripe();
    const paid = await payForKit(env, stripe);
    await call(env, stripe, "POST", `/api/first-offer-kit/${endpoint}`, { orderToken: paid.orderToken, decision: "no" });
    let providerCalls = 0;
    const forbiddenProvider = new Proxy({}, { get: () => async () => { providerCalls += 1; throw new Error("must not call Stripe"); } });
    const seatsBefore = await env.store.snapshot(6);
    for (const suffix of ["", "/confirm"]) {
      const response = await call(env, forbiddenProvider, "POST", `/api/first-offer-kit/${endpoint}${suffix}`, { orderToken: paid.orderToken, decision: "yes" });
      assert.equal(response.status, 409);
      assert.deepEqual(response.data, { error: "That offer was declined. To buy it, start a new checkout.", next: "checkout" });
    }
    assert.equal(providerCalls, 0);
    assert.deepEqual(await env.store.snapshot(6), seatsBefore);
    assert.equal((await env.store.getOrder(paid.orderToken)).decisions[sku], "no");
  });
}

test("offer pages provide a restart link after a declined offer", async () => {
  for (const page of ["upsell", "downsell"]) {
    const html = await readFile(join(root, "first-offer-kit", page, "index.html"), "utf8");
    assert.match(html, /id="offer-restart" href="\/first-offer-kit\/" hidden/);
  }
});

test("offer delivery pages describe messages to people and a separate plan to find the rest", async () => {
  for (const page of ["upsell", "downsell", "thanks"]) {
    const html = await readFile(join(root, "first-offer-kit", page, "index.html"), "utf8");
    assert.doesNotMatch(html, /messages to up to ten real people, plus a way/);
    assert.match(html, /real people on your list \(up to ten\)/);
    assert.match(html, /plan how to find the rest/i);
  }
});

for (const [sku, endpoint] of [["sprint", "upsell"], ["solo", "downsell"]]) {
  test(`${sku}: a no recorded during the final order read prevents intent creation`, async () => {
    const env = testEnv();
    const stripe = mockStripe();
    const paid = await payForKit(env, stripe);
    const nativeGet = env.store.getOrder;
    let reads = 0;
    env.store.getOrder = async (token) => {
      reads += 1;
      if (reads === 3) await env.store.applyDecision(token, sku, "no");
      return nativeGet(token);
    };
    const callsBefore = stripe.state.calls.length;
    const result = await call(env, stripe, "POST", `/api/first-offer-kit/${endpoint}`, { orderToken: paid.orderToken, decision: "yes" });
    assert.equal(result.status, 409);
    assert.equal(result.data.next, "checkout");
    assert.equal(stripe.state.calls.length, callsBefore);
    assert.equal((await env.store.snapshot(6)).seatsTaken, 0);
  });
}

test("authentication-required upsell returns a client secret and confirms once", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const needsAuth = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(needsAuth.status, 200);
  assert.equal(needsAuth.data.status, "requires_action");
  assert.ok(needsAuth.data.clientSecret);
  const order = JSON.parse(await env.PURCHASES.get(`order:${paid.orderToken}`));
  assert.notEqual(order.sprint.status, "succeeded");

  stripe.state.intents.find((intent) => intent.metadata.sku === "sprint").status = "succeeded";
  const confirmed = await call(env, stripe, "POST", "/api/first-offer-kit/upsell/confirm", { orderToken: paid.orderToken });
  assert.equal(confirmed.data.status, "succeeded");
  assert.deepEqual(await env.store.committed(), [paid.orderToken]);
});

for (const state of ["requires_action", "requires_confirmation", "requires_payment_method"]) {
  test(`declining ${state} cancels first, frees the Sprint seat and allows Solo`, async () => {
    const env = testEnv();
    const stripe = mockStripe({ authFor: "sprint" });
    const paid = await payForKit(env, stripe);
    await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
    const intent = stripe.state.intents.find((entry) => entry.metadata?.sku === "sprint");
    intent.status = state;
    await env.store.updateOrder(paid.orderToken, (order) => { order.sprint.status = state; return order; });
    const nativeCancel = stripe.cancelPaymentIntent;
    stripe.cancelPaymentIntent = async (...args) => {
      assert.notEqual((await env.store.getOrder(paid.orderToken)).decisions.sprint, "no");
      return nativeCancel(...args);
    };
    const no = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
    assert.equal(no.data.next, "downsell");
    assert.equal(intent.status, "canceled");
    const order = await env.store.getOrder(paid.orderToken);
    assert.equal(order.sprint.status, "canceled");
    assert.equal(order.decisions.sprint, "no");
    assert.equal((await env.store.snapshot(6)).seatsTaken, 0);
    const confirm = await call(env, stripe, "POST", "/api/first-offer-kit/upsell/confirm", { orderToken: paid.orderToken });
    assert.equal(confirm.status, 409);
    const solo = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", { orderToken: paid.orderToken, decision: "yes" });
    assert.equal(solo.data.status, "succeeded");
    assert.equal(stripe.state.cancellations.length, 1);
  });
}

test("a bank success before no is reconciled as paid rather than declined", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  stripe.state.intents.find((entry) => entry.metadata?.sku === "sprint").status = "succeeded";
  const response = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
  assert.equal(response.data.status, "succeeded");
  assert.equal(response.data.next, "thanks");
  assert.equal((await env.store.getOrder(paid.orderToken)).decisions.sprint, "yes");
  assert.deepEqual(await env.store.committed(), [paid.orderToken]);
});

test("Solo authentication can be cancelled and a repeated no is idempotent", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "solo" });
  const paid = await payForKit(env, stripe);
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
  await call(env, stripe, "POST", "/api/first-offer-kit/downsell", { orderToken: paid.orderToken, decision: "yes" });
  for (let i = 0; i < 2; i += 1) {
    const response = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", { orderToken: paid.orderToken, decision: "no" });
    assert.equal(response.data.next, "thanks");
  }
  assert.equal((await env.store.getOrder(paid.orderToken)).solo.status, "canceled");
  assert.equal(stripe.state.cancellations.length, 1);
});

test("confirm reconciles a legacy pending payment before applying the recorded-no guard", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  await env.store.applyDecision(paid.orderToken, "sprint", "no");
  stripe.state.intents.find((entry) => entry.metadata?.sku === "sprint").status = "succeeded";
  const response = await call(env, stripe, "POST", "/api/first-offer-kit/upsell/confirm", { orderToken: paid.orderToken });
  assert.equal(response.data.status, "succeeded");
  assert.equal((await env.store.getOrder(paid.orderToken)).decisions.sprint, "yes");
  assert.equal(stripe.state.intents.filter((entry) => entry.metadata?.sku === "sprint").length, 1);
});

for (const state of ["processing", "unknown"]) {
  test(`no while ${state} refuses without recording a decline or releasing a seat`, async () => {
    const env = testEnv();
    const stripe = mockStripe({ processingFor: "sprint" });
    const paid = await payForKit(env, stripe);
    await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
    await env.store.updateOrder(paid.orderToken, (order) => { order.sprint.status = state; return order; });
    const response = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
    assert.equal(response.status, 409);
    assert.equal(response.data.error, "We're still checking that payment. Try again in a minute.");
    assert.notEqual((await env.store.getOrder(paid.orderToken)).decisions.sprint, "no");
    assert.equal(stripe.state.cancellations.length, 0);
    assert.equal((await env.store.snapshot(6)).seatsTaken, 1);
  });
}

test("an unconfirmed cancellation never records no", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  stripe.cancelPaymentIntent = async () => { throw new Error("response lost"); };
  const response = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
  assert.equal(response.status, 409);
  assert.notEqual((await env.store.getOrder(paid.orderToken)).decisions.sprint, "no");
  assert.equal((await env.store.snapshot(6)).seatsTaken, 1);
});

test("Stripe cancellation client sends a POST with a stable idempotency key", async () => {
  const stripe = createStripe("sk_test_fake", async (url, init) => {
    assert.equal(url, "https://api.stripe.com/v1/payment_intents/pi_test/cancel");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["Idempotency-Key"], "cancel-test");
    assert.equal(init.body.get("cancellation_reason"), "requested_by_customer");
    return new Response(JSON.stringify({ id: "pi_test", status: "canceled" }));
  });
  assert.equal((await stripe.cancelPaymentIntent("pi_test", { idempotencyKey: "cancel-test" })).status, "canceled");
});

test("a declined upsell can be retried with a new idempotency key", async () => {
  const env = testEnv();
  const stripe = mockStripe({ declineFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const declined = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(declined.status, 402);
  delete stripe.createPaymentIntent;
  const keys = [];
  const original = mockStripe({ declineFor: "sprint" });
  stripe.createPaymentIntent = async (fields, opts) => {
    keys.push(opts.idempotencyKey);
    return original.createPaymentIntent(fields, opts);
  };
  // The first decline already happened inside pay + upsell. Retry once more.
  keys.length = 0;
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(keys[0], `sprint:${paid.orderToken}:2`);
});

test("the seventh sprint seat is refused", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  env.store.seedRoster({ committed: ["a", "b", "c", "d", "e", "f"] });
  const paid = await payForKit(env, stripe);
  const full = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(full.status, 409);
  assert.match(full.data.error, /full/);
});

test("solo is a single off-session charge after the sprint is declined", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe, { voice: true });
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
  const solo = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(solo.data.status, "succeeded");
  const view = await call(env, stripe, "GET", `/api/first-offer-kit/order?token=${paid.orderToken}`);
  assert.equal(view.data.stage, "thanks");
  assert.deepEqual(view.data.owned.map((item) => item.sku).sort(), ["kit", "solo", "voice"]);
  assert.equal(JSON.stringify(view.data).includes("pm_card"), false);
  assert.equal(JSON.stringify(view.data).includes("client_secret"), false);

  const missing = await call(env, stripe, "POST", "/api/first-offer-kit/submission", {
    orderToken: paid.orderToken,
    kind: "voice",
    text: "too short",
  });
  assert.equal(missing.status, 400);
  const saved = await call(env, stripe, "POST", "/api/first-offer-kit/submission", {
    orderToken: paid.orderToken,
    kind: "voice",
    text: "Who it is for: people starting. What I do: set up their first offer page. Price: $40.",
  });
  assert.equal(saved.status, 200);
});

test("webhook signature gates purchase records", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const checkout = await call(env, stripe, "POST", "/api/first-offer-kit/checkout", {
    email: "buyer@example.com",
    consent: true,
    bumps: {},
  });
  const intent = stripe.state.intents[0];
  intent.status = "succeeded";
  intent.payment_method = "pm_card";
  const payload = JSON.stringify({
    type: "payment_intent.succeeded",
    data: { object: intent },
  });
  const bad = await call(env, stripe, "POST", "/api/first-offer-kit/webhook", payload, { "stripe-signature": "t=1,v1=dead" });
  assert.equal(bad.status, 400);
  const unsigned = JSON.parse(await env.PURCHASES.get(`order:${checkout.data.orderToken}`));
  assert.equal(unsigned.checkout.status, "pending");

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await sign("whsec_test", payload, timestamp);
  const good = await call(env, stripe, "POST", "/api/first-offer-kit/webhook", payload, { "stripe-signature": signature });
  assert.equal(good.status, 200);
  const paid = JSON.parse(await env.PURCHASES.get(`order:${checkout.data.orderToken}`));
  assert.equal(paid.checkout.status, "succeeded");
  assert.equal(paid.lines.kit.status, "succeeded");
  assert.equal(paid.paymentMethodId, "pm_card");
});

test("stale webhook signatures are rejected", async () => {
  const ok = await verifyStripeSignature("{}", "t=1,v1=abc", "whsec_test", Date.now());
  assert.equal(ok, false);
});

async function refundEvent(env, stripe, charge, signed = true) {
  const payload = JSON.stringify({ id: "evt_refund", type: "charge.refunded", data: { object: charge } });
  const headers = signed ? { "stripe-signature": await sign("whsec_test", payload, Math.floor(Date.now() / 1000)) } : {};
  return call(env, stripe, "POST", "/api/first-offer-kit/webhook", payload, headers);
}

test("a signed full checkout refund ends kit JSON and both downloads; another buyer remains active", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const other = await payForKit(env, stripe, {}, "other@example.com");
  const order = await env.store.getOrder(paid.orderToken);
  const result = await refundEvent(env, stripe, { id: "ch_kit", payment_intent: order.checkout.paymentIntentId, refunded: true, amount: order.checkout.amount });
  assert.equal(result.status, 200);
  for (const suffix of ["", "/download", "/download?format=html"]) {
    const response = await handleRequest(new Request(`https://funnel.test/api/first-offer-kit/kit${suffix}`, { headers: { Authorization: `Bearer ${order.kitToken}` } }), env);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "Your access to this kit has ended.", code: "access_ended" });
  }
  assert.equal((await env.store.getOrderByKitToken(order.kitToken)).lines.kit.status, "refunded");
  const otherOrder = await env.store.getOrder(other.orderToken);
  const stillActive = await handleRequest(new Request("https://funnel.test/api/first-offer-kit/kit", { headers: { Authorization: `Bearer ${otherOrder.kitToken}` } }), env);
  assert.equal(stillActive.status, 200);
});

test("partial refunds and Sprint/Solo refunds do not revoke the kit", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const order = await env.store.getOrder(paid.orderToken);
  const partial = await refundEvent(env, stripe, { payment_intent: order.checkout.paymentIntentId, refunded: false, amount: order.checkout.amount, amount_refunded: 100 });
  assert.equal(partial.data.ignored, "partial-refund");
  for (const sku of ["sprint", "solo"]) {
    const result = await refundEvent(env, stripe, { payment_intent: `pi_${sku}`, refunded: true, metadata: { order_token: order.token } });
    assert.equal(result.data.ignored, "not-kit-checkout");
  }
  assert.equal((await env.store.getOrder(order.token)).lines.kit.status, "succeeded");
});

test("refund amount comparison, metadata fallback and duplicate events are safe; late success cannot restore access", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const before = await env.store.getOrder(paid.orderToken);
  // Exercise legacy metadata recovery when no PaymentIntent index is available.
  env.store.getOrderByCheckoutIntent = async () => null;
  const charge = { id: "ch_kit", payment_intent: before.checkout.paymentIntentId, refunded: false, amount: before.checkout.amount, amount_refunded: before.checkout.amount, metadata: { order_token: before.token } };
  await refundEvent(env, stripe, charge);
  const first = await env.store.getOrder(before.token);
  await refundEvent(env, stripe, charge);
  assert.deepEqual(await env.store.getOrder(before.token), first);
  await env.store.applyCheckout(before.token, stripe.state.intents[0]);
  await env.store.updateOrder(before.token, () => before);
  assert.equal((await env.store.getOrder(before.token)).lines.kit.status, "refunded");
});

test("unsigned refunds cannot revoke kit access", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const order = await env.store.getOrder(paid.orderToken);
  const response = await refundEvent(env, stripe, { payment_intent: order.checkout.paymentIntentId, refunded: true }, false);
  assert.equal(response.status, 400);
  assert.equal((await env.store.getOrder(order.token)).lines.kit.status, "succeeded");
});

test("funnel pages do not hardcode dollar amounts", async () => {
  const files = await walk(join(root, "first-offer-kit"));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.equal(/\$\d/.test(text), false, file);
  }
});

test("a lost Stripe response does not start a second Sprint charge", async () => {
  const env = testEnv();
  const stripe = mockStripe({ loseResponseFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const first = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(first.status, 409);
  assert.equal(first.data.error.includes("Nothing else was charged"), false);
  const open = JSON.parse(await env.PURCHASES.get(`order:${paid.orderToken}`));
  assert.equal(open.sprint.attempt, 1);
  assert.equal(open.sprint.status, "unknown");
  const second = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.status, "succeeded");
  const sprintIntents = stripe.state.intents.filter((intent) => intent.metadata?.sku === "sprint");
  assert.equal(sprintIntents.length, 1);
  const keys = stripe.state.calls.filter((entry) => entry.fields?.metadata?.sku === "sprint").map((entry) => entry.opts.idempotencyKey);
  assert.equal(keys[0], keys[1]);
});

test("processing is not a decline and a retry reuses the same attempt", async () => {
  const env = testEnv();
  const stripe = mockStripe({ processingFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const first = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.status, "processing");
  const pending = JSON.parse(await env.PURCHASES.get(`order:${paid.orderToken}`));
  assert.equal(pending.sprint.attempt, 1);
  const second = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(second.data.status, "processing");
  assert.equal(stripe.state.calls.filter((entry) => entry.fields?.metadata?.sku === "sprint" && !entry.replay).length, 1);
  const still = JSON.parse(await env.PURCHASES.get(`order:${paid.orderToken}`));
  assert.equal(still.sprint.attempt, 1);
});

test("two buyers cannot take the last Sprint seat", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  env.store.seedRoster({ committed: ["s1", "s2", "s3", "s4", "s5"] });
  const first = await payForKit(env, stripe, {}, "one@example.com");
  const second = await payForKit(env, stripe, {}, "two@example.com");
  const results = await Promise.all([
    call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: first.orderToken, decision: "yes" }),
    call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: second.orderToken, decision: "yes" }),
  ]);
  const won = results.filter((result) => result.status === 200 && result.data.status === "succeeded");
  const blocked = results.filter((result) => result.status === 409);
  assert.equal(won.length, 1);
  assert.equal(blocked.length, 1);
  assert.equal(stripe.state.intents.filter((intent) => intent.metadata?.sku === "sprint").length, 1);
  assert.equal((await env.store.committed()).length, 6);
});

test("finishing bank authentication without a reserved seat does not take a seventh seat", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const token = "ab".repeat(16);
  await env.store.createOrder({
    token,
    email: "late@example.com",
    customerId: "cus_test",
    paymentMethodId: "pm_card",
    consentText: "saved",
    checkout: { paymentIntentId: "pi_kit", amount: 1701, status: "succeeded", skus: ["kit"] },
    lines: { kit: { name: "The First Offer Kit", amount: 1701, status: "succeeded", priceId: "price_kit" } },
    sprint: { name: "First Offer Sprint", status: "requires_action", attempt: 1, paymentIntentId: "pi_late", amount: 19700, priceId: "price_sprint" },
    solo: null,
    decisions: { sprint: null, solo: null },
    submissions: { voice: null, solo: null },
    intents: {
      pi_late: { paymentIntentId: "pi_late", sku: "sprint", attempt: 1, amount: 19700, currency: "usd", customerId: "cus_test" },
    },
  });
  env.store.seedRoster({ committed: ["s1", "s2", "s3", "s4", "s5", "s6"] });
  stripe.state.intents.push({
    id: "pi_late",
    amount: 19700,
    currency: "usd",
    customer: "cus_test",
    status: "succeeded",
    metadata: { sku: "sprint", order_token: token },
    payment_method: "pm_card",
  });
  const confirmed = await call(env, stripe, "POST", "/api/first-offer-kit/upsell/confirm", { orderToken: token });
  assert.equal(confirmed.status, 409);
  const order = await env.store.getOrder(token);
  assert.notEqual(order.sprint.status, "succeeded");
  assert.equal((await env.store.committed()).includes(token), false);
});

test("a slow confirm cannot erase a Sprint that was paid while it waited", async () => {
  const env = testEnv();
  const stripe = mockStripe();
  const paid = await payForKit(env, stripe);
  const order = JSON.parse(await env.PURCHASES.get(`order:${paid.orderToken}`));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const original = stripe.getPaymentIntent.bind(stripe);
  stripe.getPaymentIntent = async (id) => {
    if (id === order.checkout.paymentIntentId) await gate;
    return original(id);
  };
  const confirmPromise = call(env, stripe, "POST", "/api/first-offer-kit/confirm", { orderToken: paid.orderToken });
  const sprint = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(sprint.data.status, "succeeded");
  release();
  const confirmed = await confirmPromise;
  assert.equal(confirmed.status, 200);
  const saved = await env.store.getOrder(paid.orderToken);
  assert.equal(saved.checkout.status, "succeeded");
  assert.equal(saved.sprint.status, "succeeded");
});

test("a stale failure webhook and a copied foreign charge do not change the open attempt", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const first = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(first.data.status, "requires_action");
  const firstIntent = stripe.state.intents.find((intent) => intent.metadata?.sku === "sprint");
  firstIntent.status = "canceled";
  const canceled = await call(env, stripe, "POST", "/api/first-offer-kit/upsell/confirm", { orderToken: paid.orderToken });
  assert.equal(canceled.status, 402);
  const second = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(second.data.status, "requires_action");
  const open = await env.store.getOrder(paid.orderToken);
  const stale = JSON.stringify({
    type: "payment_intent.payment_failed",
    data: { object: { ...firstIntent, status: "requires_payment_method" } },
  });
  const staleResult = await call(env, stripe, "POST", "/api/first-offer-kit/webhook", stale, {
    "stripe-signature": await sign("whsec_test", stale, Math.floor(Date.now() / 1000)),
  });
  assert.equal(staleResult.data.ignored, "stale-attempt");
  const foreign = JSON.stringify({
    type: "payment_intent.succeeded",
    data: {
      object: {
        id: "pi_foreign",
        amount: 50,
        currency: "eur",
        customer: "cus_other",
        status: "succeeded",
        metadata: { order_token: paid.orderToken, sku: "sprint", funnel: "first-offer-kit" },
      },
    },
  });
  const foreignResult = await call(env, stripe, "POST", "/api/first-offer-kit/webhook", foreign, {
    "stripe-signature": await sign("whsec_test", foreign, Math.floor(Date.now() / 1000)),
  });
  assert.equal(foreignResult.data.ignored, "unknown-intent");
  const after = await env.store.getOrder(paid.orderToken);
  assert.equal(after.sprint.status, "requires_action");
  assert.equal(after.sprint.paymentIntentId, open.sprint.paymentIntentId);
  assert.notEqual(after.sprint.status, "succeeded");
});

test("back navigation cannot buy both the Sprint and Solo", async () => {
  const env = testEnv();
  const stripe = mockStripe({ authFor: "sprint" });
  const paid = await payForKit(env, stripe);
  const waiting = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(waiting.data.status, "requires_action");
  const blocked = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(blocked.status, 409);
  assert.equal(stripe.state.intents.filter((intent) => intent.metadata?.sku === "solo").length, 0);

  const other = testEnv();
  const otherStripe = mockStripe();
  const buyer = await payForKit(other, otherStripe);
  await call(other, otherStripe, "POST", "/api/first-offer-kit/upsell", { orderToken: buyer.orderToken, decision: "no" });
  const solo = await call(other, otherStripe, "POST", "/api/first-offer-kit/downsell", { orderToken: buyer.orderToken, decision: "yes" });
  assert.equal(solo.data.status, "succeeded");
  const sprint = await call(other, otherStripe, "POST", "/api/first-offer-kit/upsell", { orderToken: buyer.orderToken, decision: "yes" });
  assert.equal(sprint.status, 409);
  assert.equal(sprint.data.next, "checkout");
  assert.equal(otherStripe.state.intents.filter((intent) => intent.metadata?.sku === "sprint").length, 0);
});

test("Solo is charged at the configured Stripe Price", async () => {
  const env = testEnv();
  const stripe = mockStripe({ prices: { price_solo: 6700 } });
  const paid = await payForKit(env, stripe);
  await call(env, stripe, "POST", "/api/first-offer-kit/upsell", { orderToken: paid.orderToken, decision: "no" });
  const solo = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", { orderToken: paid.orderToken, decision: "yes" });
  assert.equal(solo.data.status, "succeeded");
  const charge = stripe.state.calls.find((entry) => entry.fields?.metadata?.sku === "solo");
  assert.equal(charge.fields.amount, 6700);
  const catalog = JSON.parse(await readFile(join(root, "first-offer-kit", "catalog.json"), "utf8"));
  assert.equal(catalog.solo.displayCents, 6700);
});

test("Stripe 5xx and network failures are unknown outcomes, declines are not", async () => {
  const down = createStripe("sk_test_x", async () => { throw new Error("socket reset"); });
  await assert.rejects(() => down.createPaymentIntent({ amount: 100 }), (error) => error.unknownOutcome === true);
  const server = createStripe("sk_test_x", async () => new Response(JSON.stringify({ error: { type: "api_error", message: "unavailable" } }), { status: 500, headers: { "content-type": "application/json" } }));
  await assert.rejects(() => server.createPaymentIntent({ amount: 100 }), (error) => error.unknownOutcome === true && error.status === 500);
  const decline = createStripe("sk_test_x", async () => new Response(JSON.stringify({ error: { type: "card_error", code: "card_declined", message: "no" } }), { status: 402, headers: { "content-type": "application/json" } }));
  await assert.rejects(() => decline.createPaymentIntent({ amount: 100 }), (error) => error.unknownOutcome === false && error.code === "card_declined");
});

test("the thanks page confirms a payment and can retry", async () => {
  const js = await readFile(join(root, "first-offer-kit", "kit.js"), "utf8");
  const html = await readFile(join(root, "first-offer-kit", "thanks", "index.html"), "utf8");
  const thanks = js.slice(js.indexOf("function initThanks"));
  const tick = thanks.slice(thanks.indexOf("function tick"));
  assert.match(html, /id="thanks-retry"/);
  assert.ok(tick.indexOf("/api/first-offer-kit/confirm") < tick.indexOf("/api/first-offer-kit/order?token"));
  assert.match(tick, /setTimeout\(tick/);
  assert.equal(thanks.includes("Nothing else was charged"), false);
});

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (/\.(html|js|css)$/.test(entry.name)) files.push(full);
  }
  return files;
}

async function sign(secret, payload, timestamp) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  return `t=${timestamp},v1=${[...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

test("The thanks page has the Thank You & Getting Started video slot, the Skool Step 1 and the instant kit Step 2", async () => {
  const html = await readFile(join(root, "first-offer-kit", "thanks", "index.html"), "utf8");
  const js = await readFile(join(root, "first-offer-kit", "kit.js"), "utf8");
  // Video slot sits between the confirmation hero and "What to do next", labelled for the embed drop-in.
  assert.match(html, /<!-- FOK_THANKS_VIDEO_EMBED/);
  assert.match(html, /data-fok-video-slot="thanks-getting-started"/);
  assert.ok(html.indexOf("FOK_THANKS_VIDEO_EMBED") > html.indexOf('id="thanks-status"'));
  assert.ok(html.indexOf("FOK_THANKS_VIDEO_EMBED") < html.indexOf("What to do next"));
  // The live vertical video replaced the "Video coming soon" placeholder.
  assert.doesNotMatch(html, /Video coming soon|fok-video-placeholder/);
  assert.match(html, /<video controls playsinline preload="metadata" poster="\/first-offer-kit\/assets\/thanks-getting-started-poster\.jpg"/);
  assert.match(html, /<source src="\/first-offer-kit\/assets\/thanks-getting-started\.mp4" type="video\/mp4">/);
  // Step 1: free Skool community, same checkout email, manual unlock. No automatic-unlock or Zapier claims.
  assert.match(html, /<a class="btn btn-primary" id="skool-join-link" href="https:\/\/www\.skool\.com\/abundanc3alch3my-with-brandon-1175" target="_blank" rel="noopener noreferrer">/);
  assert.match(html, /same email address you just checked out with/);
  assert.match(html, /we’ll unlock <strong>The First Offer Kit<\/strong> module for your account in the Classroom/);
  assert.doesNotMatch(html, /zapier|skool pro|unlock(s|ed)? automatically|automatically unlock/i);
  assert.ok(html.indexOf('id="thanks-step-skool"') < html.indexOf('id="thanks-step-instant"'));
  // Step 2: the existing kit link keeps its id, so kit.js still sets /first-offer-kit/kit/?token=<kit token>.
  assert.match(html, /Don’t wait to start — open your full First Offer Kit right now and jump into Step 1 today\./);
  assert.match(html, /<a class="btn btn-ghost-paper" id="kit-access-link">Open your First Offer Kit<\/a>/);
  assert.match(js, /kitLink\.href = "\/first-offer-kit\/kit\/\?token=" \+ encodeURIComponent\(kitToken\)/);
});

test("Voice-note review promise is 48 hours everywhere, with no weekday wording", async () => {
  for (const file of [["first-offer-kit", "index.html"], ["first-offer-kit", "thanks", "index.html"]]) {
    const html = await readFile(join(root, ...file), "utf8");
    const voiceText = html.replace(/<[^>]+>/g, " ");
    assert.match(voiceText, /48 hours/);
    assert.doesNotMatch(voiceText.replace(/Drafts arrive within five weekdays after we confirm the brief\./, ""), /three weekdays|3 weekdays|three-weekday/i);
  }
  const sales = (await readFile(join(root, "first-offer-kit", "index.html"), "utf8")).replace(/<[^>]+>/g, " ");
  assert.match(sales, /do not reply within 48 hours of getting your offer, this review fee is refunded/);
});

test("Every sales-page photo of Brandon in yellow sunglasses says so in its alt text", async () => {
  const html = await readFile(join(root, "first-offer-kit", "index.html"), "utf8");
  const sunglassesPhotos = ["brandon-video-grey-720", "brandon-desk-ai-1120", "brandon-tablet-ai-1024", "brandon-voice-ai-768", "brandon-video-orange-720", "brandon-video-floral-720"];
  for (const name of sunglassesPhotos) {
    const tags = [...html.matchAll(new RegExp(`<img[^>]*${name}[^>]*>`, "g"))].map((m) => m[0]);
    assert.ok(tags.length >= 1, `${name} is on the page`);
    for (const tag of tags) assert.match(tag, /alt="[^"]*sunglasses[^"]*"/i, `${name} alt text mentions the sunglasses`);
  }
});

test("Sprint, Solo and thanks pages offer one-to-one WhatsApp support, with no group calls, Skool live builds or cohort wording", async () => {
  const pages = [
    ["first-offer-kit", "index.html"],
    ["first-offer-kit", "upsell", "index.html"],
    ["first-offer-kit", "downsell", "index.html"],
    ["first-offer-kit", "thanks", "index.html"],
  ];
  const groupWording = /group|cohort|zoom|office hours|live (call|session|build|in skool)|weekly calls|up to six people|up to 6 people|six people/i;
  for (const file of pages) {
    const html = await readFile(join(root, ...file), "utf8");
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    assert.doesNotMatch(text, groupWording, `${file.join("/")} still has group-call or cohort wording`);
    const meta = [...html.matchAll(/<meta[^>]*content="([^"]*)"/gi)].map((m) => m[1]).join(" ");
    assert.doesNotMatch(meta, groupWording, `${file.join("/")} meta still has group-call or cohort wording`);
  }
  for (const file of [["first-offer-kit", "kit.js"], ["worker", "src", "handler.js"]]) {
    const src = await readFile(join(root, ...file), "utf8");
    assert.doesNotMatch(src, /cohort/i, `${file.join("/")} still says cohort`);
  }
  const upsell = await readFile(join(root, "first-offer-kit", "upsell", "index.html"), "utf8");
  assert.match(upsell, /riff back and forth with him on WhatsApp/);
  const thanks = await readFile(join(root, "first-offer-kit", "thanks", "index.html"), "utf8");
  assert.match(thanks, /wa\.me\/14582816469\?text=Hi%20Brandon%2C%20I%20joined%20the%20First%20Offer%20Sprint/);
});

test("Locked preview config shows Solo at $67", async () => {
  const env = testEnv();
  const response = await handleRequest(new Request("https://example.com/api/first-offer-kit/config"), env, {});
  const config = await response.json();
  assert.equal(config.chargesEnabled, false);
  assert.equal(config.items.solo.amount, 6700);
  assert.equal(config.items.solo.source, "display");
});

test("Public pre-purchase pages do not show Brandon's WhatsApp number", async () => {
  const number = /wa\.me|14582816469|458[\s.\-]*281[\s.\-]*6469|\(\s*458\s*\)\s*281|tel:/i;
  for (const file of [["first-offer-kit", "index.html"], ["first-offer-kit", "upsell", "index.html"], ["first-offer-kit", "downsell", "index.html"], ["first-offer-kit", "sales.js"], ["first-offer-kit", "catalog.json"]]) {
    const src = await readFile(join(root, ...file), "utf8");
    assert.doesNotMatch(src, number, `${file.join("/")} shows the WhatsApp number before purchase`);
  }
  // The number stays on the post-purchase thanks page.
  const thanks = await readFile(join(root, "first-offer-kit", "thanks", "index.html"), "utf8");
  assert.match(thanks, /wa\.me\/14582816469/);
});

test("The sales page does not mention the Blueprint before the Blueprint add-on section", async () => {
  const html = await readFile(join(root, "first-offer-kit", "index.html"), "utf8");
  const bump = html.indexOf('<section class="bump-details"');
  assert.ok(bump > 0, "Blueprint add-on section exists");
  assert.doesNotMatch(html.slice(0, bump), /blueprint/i);
  assert.match(html, /<h3>Give your AI some real context\.<\/h3><p>Answer the interview\. Correct the summary\. Save a profile you recognize\.<\/p>/);
});

test("The sales page does not name The Spinsterz or claim about forty AI agents", async () => {
  for (const file of [["first-offer-kit", "index.html"], ["first-offer-kit", "upsell", "index.html"], ["first-offer-kit", "downsell", "index.html"], ["first-offer-kit", "thanks", "index.html"]]) {
    const src = await readFile(join(root, ...file), "utf8");
    assert.doesNotMatch(src, /spinsterz|forty AI agents|\b40 AI agents/i, `${file.join("/")} mentions The Spinsterz or forty AI agents`);
  }
  const html = await readFile(join(root, "first-offer-kit", "index.html"), "utf8");
  assert.match(html, /I’ve been an entrepreneur for about 25 years\. I built and grew a seven-figure e-commerce business and sold it\./);
});

test("The main sales page and every funnel page use the Armancio Dulce brand theme", async () => {
  const { access } = await import("node:fs/promises");
  const sales = await readFile(join(root, "first-offer-kit", "index.html"), "utf8");
  assert.match(sales, /<body class="fok-sales fok-brand" data-fok-page="sales">/);
  assert.match(sales, /<link rel="stylesheet" href="\/first-offer-kit\/brand\.css">/);
  assert.match(sales, /<meta name="theme-color" content="#0A0C0F">/);
  // The temporary /first-offer-kit/brand/ copy is gone; the main sales page is the only sales page.
  await assert.rejects(access(join(root, "first-offer-kit", "brand", "index.html")));
  for (const page of ["upsell", "downsell", "thanks"]) {
    const html = await readFile(join(root, "first-offer-kit", page, "index.html"), "utf8");
    assert.match(html, /<link rel="stylesheet" href="\/first-offer-kit\/funnel-brand\.css">/, `${page} loads the funnel brand stylesheet`);
    assert.ok(html.indexOf("funnel-brand.css") > html.indexOf("kit.css"), `${page} loads the brand stylesheet after kit.css`);
    assert.match(html, /<meta name="theme-color" content="#0A0C0F">/, `${page} theme colour is Night`);
  }
  const kit = await readFile(join(root, "first-offer-kit", "kit", "index.html"), "utf8");
  assert.match(kit, /<body class="fok-kit-brand">/);
  assert.match(kit, /funnel-brand\.css/);
  const brandCss = await readFile(join(root, "first-offer-kit", "brand.css"), "utf8");
  const funnelCss = await readFile(join(root, "first-offer-kit", "funnel-brand.css"), "utf8");
  for (const hex of ["#FF1F8F", "#14E0D0", "#F4F0E8", "#0A0C0F", "#E0157F", "#0DA89E"]) {
    assert.ok(brandCss.includes(hex), `brand.css uses ${hex}`);
    assert.ok(funnelCss.includes(hex), `funnel-brand.css uses ${hex}`);
  }
  // Buttons keep Night text on hot pink (white on #FF1F8F is only 3.6:1).
  assert.match(brandCss, /body\.fok-brand \.buy-button\{background:var\(--pink\);color:var\(--night\)/);
  assert.match(funnelCss, /background-color:#FF1F8F;color:#0A0C0F/);
  // The dark backgrounds are Night charcoal, not the navy-blue gradient.
  for (const css of [brandCss, funnelCss]) assert.doesNotMatch(css, /#102b59|#0b0d16|#050711|#090c24|#0d1930/i);
  assert.match(brandCss, /body\.fok-brand \.gradient-navy\{background-color:#0A0C0F/);
});

