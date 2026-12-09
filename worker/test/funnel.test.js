import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { displayTotal } from "../src/catalog.js";
import { handleRequest } from "../src/handler.js";
import { encodeStripeForm, verifyStripeSignature } from "../src/stripe.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function memoryKv() {
  const map = new Map();
  return {
    async get(key) { return map.has(key) ? map.get(key) : null; },
    async put(key, value) { map.set(key, value); },
  };
}

function testEnv(overrides = {}) {
  return {
    STRIPE_SECRET_KEY: "sk_test_123",
    STRIPE_PUBLISHABLE_KEY: "pk_test_123",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    STRIPE_PRICE_KIT: "price_kit",
    STRIPE_PRICE_BLUEPRINT: "price_blueprint",
    STRIPE_PRICE_VOICE: "price_voice",
    STRIPE_PRICE_SPRINT: "price_sprint",
    STRIPE_PRICE_SOLO: "price_solo",
    PURCHASES: memoryKv(),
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
  const state = { intents: [], calls: [] };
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
      state.calls.push({ fields, opts });
      const intent = {
        id: `pi_${state.intents.length + 1}`,
        amount: fields.amount,
        currency: fields.currency,
        customer: fields.customer,
        payment_method: fields.payment_method || null,
        client_secret: `cs_${state.intents.length + 1}`,
        metadata: fields.metadata,
        status: fields.confirm ? "succeeded" : "requires_payment_method",
      };
      if (behavior.authFor && behavior.authFor === fields.metadata?.sku) {
        const error = new Error("Your bank needs to confirm this charge.");
        error.code = "authentication_required";
        error.paymentIntent = { ...intent, status: "requires_action" };
        state.intents.push(error.paymentIntent);
        throw error;
      }
      if (behavior.declineFor && behavior.declineFor === fields.metadata?.sku) {
        const error = new Error("Your card was declined.");
        error.code = "card_declined";
        throw error;
      }
      state.intents.push(intent);
      return intent;
    },
    async getPaymentIntent(id) {
      const found = state.intents.find((intent) => intent.id === id);
      if (!found) throw new Error("missing intent");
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
  const response = await handleRequest(request, env, { stripe });
  return { status: response.status, data: await response.json() };
}

async function payForKit(env, stripe, bumps = {}) {
  const checkout = await call(env, stripe, "POST", "/api/first-offer-kit/checkout", {
    email: "buyer@example.com",
    name: "Buyer Example",
    consent: true,
    bumps,
  });
  assert.equal(checkout.status, 200);
  const intent = stripe.state.intents[0];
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

  const bought = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(bought.data.status, "succeeded");
  const sprintCall = stripe.state.calls.find((call) => call.fields?.metadata?.sku === "sprint");
  assert.equal(sprintCall.fields.off_session, true);
  assert.equal(sprintCall.fields.confirm, true);
  assert.equal(sprintCall.fields.payment_method, "pm_card");
  assert.equal(sprintCall.fields.amount, 19700);

  const again = await call(env, stripe, "POST", "/api/first-offer-kit/upsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(again.data.status, "succeeded");
  assert.equal(stripe.state.calls.filter((call) => call.fields?.metadata?.sku === "sprint").length, 1);

  const downsell = await call(env, stripe, "POST", "/api/first-offer-kit/downsell", {
    orderToken: paid.orderToken,
    decision: "yes",
  });
  assert.equal(downsell.data.status, "skipped");
  assert.equal(stripe.state.calls.filter((call) => call.fields?.metadata?.sku === "solo").length, 0);
});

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
  const seats = JSON.parse(await env.PURCHASES.get("meta:sprint-seats"));
  assert.deepEqual(seats, [paid.orderToken]);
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
  await env.PURCHASES.put("meta:sprint-seats", JSON.stringify(["a", "b", "c", "d", "e", "f"]));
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

test("funnel pages do not hardcode dollar amounts", async () => {
  const files = await walk(join(root, "first-offer-kit"));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.equal(/\$\d/.test(text), false, file);
  }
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
