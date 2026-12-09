import {
  CONSENT_TEXT,
  MAX_CHARGE_CENTS,
  SKUS,
  displayItem,
  keyMode,
  liveChargesAllowed,
  offer,
  priceEnv,
  priceId,
} from "./catalog.js";
import {
  addSeat,
  loadOrder,
  newToken,
  publicOrder,
  readSeats,
  rememberPaymentMethod,
  saveOrder,
} from "./orders.js";
import { createStripe, validatePrice, verifyStripeSignature } from "./stripe.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JSON_LIMIT = 200000;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function handleRequest(request, env, deps = {}) {
  const url = new URL(request.url);
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  try {
    const body = await route(request, url, env, deps);
    return json(body, 200, cors);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status, cors);
    console.error(JSON.stringify({
      message: "request failed",
      path: url.pathname,
      error: error instanceof Error ? error.message : String(error),
    }));
    return json({ error: "Something went wrong. Nothing else was charged." }, 500, cors);
  }
}

async function route(request, url, env, deps) {
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (request.method === "GET" && path === "/api/first-offer-kit/config") return getConfig(env, deps);
  if (!env.PURCHASES) throw new HttpError(503, "PURCHASES KV binding is missing.");
  if (request.method === "GET" && path === "/api/first-offer-kit/order") {
    return getOrder(env, url.searchParams.get("token"));
  }
  if (request.method === "POST" && path === "/api/first-offer-kit/webhook") return postWebhook(request, env, deps);
  if (request.method !== "POST") throw new HttpError(405, "Method not allowed");
  if (path === "/api/first-offer-kit/checkout") return postCheckout(request, env, deps);
  if (path === "/api/first-offer-kit/confirm") return postConfirm(request, env, deps);
  if (path === "/api/first-offer-kit/upsell") return postDecision(request, env, deps, "sprint");
  if (path === "/api/first-offer-kit/upsell/confirm") return postDecisionConfirm(request, env, deps, "sprint");
  if (path === "/api/first-offer-kit/downsell") return postDecision(request, env, deps, "solo");
  if (path === "/api/first-offer-kit/downsell/confirm") return postDecisionConfirm(request, env, deps, "solo");
  if (path === "/api/first-offer-kit/submission") return postSubmission(request, env);
  throw new HttpError(404, "Not found");
}

function stripeFor(env, deps) {
  if (deps.stripe) return deps.stripe;
  return createStripe(env.STRIPE_SECRET_KEY);
}

function assertChargesAllowed(env) {
  const mode = keyMode(env.STRIPE_SECRET_KEY || "");
  if (mode === "missing") throw new HttpError(503, "Stripe is not configured yet.");
  if (mode !== "test" && !liveChargesAllowed(env)) {
    throw new HttpError(503, "This funnel is locked to Stripe test mode until ALLOW_LIVE_CHARGES is set.");
  }
  const publishable = env.STRIPE_PUBLISHABLE_KEY || "";
  if (mode === "test" && !publishable.startsWith("pk_test_")) {
    throw new HttpError(503, "STRIPE_PUBLISHABLE_KEY must be a test key.");
  }
}

async function loadStripeItems(env, deps) {
  assertChargesAllowed(env);
  const missing = SKUS.filter((sku) => !priceId(env, sku));
  if (missing.length) {
    throw new HttpError(503, `Missing Stripe Price ids: ${missing.map(priceEnv).join(", ")}.`);
  }
  const stripe = stripeFor(env, deps);
  const items = {};
  for (const sku of SKUS) {
    const id = priceId(env, sku);
    let price;
    try {
      price = await stripe.getPrice(id);
    } catch {
      throw new HttpError(503, `Could not load ${priceEnv(sku)} from Stripe.`);
    }
    const problem = validatePrice(price);
    if (problem) throw new HttpError(503, `${priceEnv(sku)}: ${problem}`);
    if (price.unit_amount > MAX_CHARGE_CENTS) {
      throw new HttpError(503, `${priceEnv(sku)} is above the ${MAX_CHARGE_CENTS} cent safety cap.`);
    }
    const spec = offer(sku);
    items[sku] = {
      sku,
      name: spec.name,
      role: spec.role,
      amount: price.unit_amount,
      currency: price.currency,
      source: "stripe",
      priceId: id,
      compareCents: spec.compareCents || null,
      seatCap: spec.seatCap || null,
    };
  }
  return { stripe, items };
}

async function getConfig(env, deps) {
  const seats = env.PURCHASES ? await readSeats(env.PURCHASES) : [];
  const seatCap = offer("sprint").seatCap;
  const base = {
    consentText: CONSENT_TEXT,
    chargesEnabled: false,
    publishableKey: "",
    mode: keyMode(env.STRIPE_SECRET_KEY || ""),
    items: Object.fromEntries(SKUS.map((sku) => [sku, displayItem(sku)])),
    sprint: {
      seatCap,
      seatsTaken: seats.length,
      seatsRemaining: Math.max(0, seatCap - seats.length),
    },
    problem: "",
  };
  try {
    const { items } = await loadStripeItems(env, deps);
    return {
      ...base,
      chargesEnabled: true,
      publishableKey: env.STRIPE_PUBLISHABLE_KEY,
      items,
    };
  } catch (error) {
    base.problem = error instanceof HttpError ? error.message : "Stripe is not ready.";
    return base;
  }
}

async function postCheckout(request, env, deps) {
  const { items, stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  if (data.consent !== true) throw new HttpError(400, "Tick the card-saving consent box before paying.");
  const email = cleanEmail(data.email);
  const name = cleanName(data.name);
  const bumps = {
    blueprint: data.bumps?.blueprint === true,
    voice: data.bumps?.voice === true,
  };
  const selected = ["kit", ...(bumps.blueprint ? ["blueprint"] : []), ...(bumps.voice ? ["voice"] : [])];
  const lines = {};
  let amount = 0;
  for (const sku of selected) {
    lines[sku] = {
      name: items[sku].name,
      priceId: items[sku].priceId,
      amount: items[sku].amount,
      status: "pending",
    };
    amount += items[sku].amount;
  }
  if (amount > MAX_CHARGE_CENTS) throw new HttpError(400, "That total is above the safety cap.");

  const token = newToken();
  const customer = await stripe.createCustomer({
    email,
    name: name || undefined,
    metadata: { order_token: token, funnel: "first-offer-kit" },
  });
  const order = {
    token,
    email,
    name,
    customerId: customer.id,
    paymentMethodId: "",
    consentText: CONSENT_TEXT,
    consentAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    checkout: { paymentIntentId: "", amount, status: "pending", skus: selected },
    lines,
    sprint: null,
    solo: null,
    decisions: { sprint: null, solo: null },
    submissions: { voice: null, solo: null },
  };
  const paymentIntent = await stripe.createPaymentIntent({
    amount,
    currency: "usd",
    customer: customer.id,
    receipt_email: email,
    setup_future_usage: "off_session",
    payment_method_types: ["card"],
    description: selected.map((sku) => items[sku].name).join(" + "),
    metadata: {
      order_token: token,
      skus: selected.join(","),
      funnel: "first-offer-kit",
    },
  }, { idempotencyKey: `checkout:${token}` });
  order.checkout.paymentIntentId = paymentIntent.id;
  await saveOrder(env.PURCHASES, order);
  logEvent("checkout.created", { amount, skus: selected.join(",") });
  return {
    orderToken: token,
    clientSecret: paymentIntent.client_secret,
    amount,
    currency: "usd",
    lines: selected.map((sku) => ({ sku, name: items[sku].name, amount: items[sku].amount })),
  };
}

async function postConfirm(request, env, deps) {
  const { stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  const order = await requireOrder(env, data.orderToken);
  if (!order.checkout?.paymentIntentId) throw new HttpError(409, "Checkout has not started.");
  const paymentIntent = await stripe.getPaymentIntent(order.checkout.paymentIntentId);
  assertIntentMatches(paymentIntent, order, order.checkout.amount);
  await applyCheckout(env, order, paymentIntent);
  return { status: order.checkout.status, stage: publicOrder(order, await readSeats(env.PURCHASES), offer("sprint").seatCap).stage };
}

async function getOrder(env, token) {
  const order = await requireOrder(env, token);
  return publicOrder(order, await readSeats(env.PURCHASES), offer("sprint").seatCap);
}

async function postDecision(request, env, deps, sku) {
  const { items, stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  const order = await requirePaidOrder(env, data.orderToken);
  if (data.decision === "no") {
    order.decisions[sku] = "no";
    await saveOrder(env.PURCHASES, order);
    logEvent("offer.declined", { sku });
    return { status: "declined", next: sku === "sprint" ? "downsell" : "thanks" };
  }
  if (data.decision !== "yes") throw new HttpError(400, "Choose yes or no.");
  if (sku === "solo" && order.sprint?.status === "succeeded") {
    return { status: "skipped", next: "thanks" };
  }
  if (order[sku]?.status === "succeeded") return { status: "succeeded", next: "thanks" };

  if (sku === "sprint") {
    const seats = await readSeats(env.PURCHASES);
    if (!seats.includes(order.token) && seats.length >= offer("sprint").seatCap) {
      throw new HttpError(409, "This First Offer Sprint cohort is full (6 of 6).");
    }
  }

  const pending = await resumePending(env, stripe, order, sku);
  if (pending) return pending;

  const attempt = order[sku]?.attempt || 1;
  order[sku] = {
    name: items[sku].name,
    priceId: items[sku].priceId,
    amount: items[sku].amount,
    attempt,
    status: "pending",
    paymentIntentId: order[sku]?.paymentIntentId || "",
  };
  await saveOrder(env.PURCHASES, order);

  try {
    const paymentIntent = await stripe.createPaymentIntent({
      amount: items[sku].amount,
      currency: "usd",
      customer: order.customerId,
      payment_method: order.paymentMethodId,
      off_session: true,
      confirm: true,
      payment_method_types: ["card"],
      description: items[sku].name,
      metadata: {
        order_token: order.token,
        sku,
        funnel: "first-offer-kit",
      },
    }, { idempotencyKey: `${sku}:${order.token}:${attempt}` });
    return finishOffSession(env, order, paymentIntent, sku);
  } catch (error) {
    const paymentIntent = error.paymentIntent;
    if (paymentIntent && (error.code === "authentication_required" || paymentIntent.status === "requires_action")) {
      return finishOffSession(env, order, { ...paymentIntent, status: "requires_action" }, sku);
    }
    order[sku].status = "failed";
    order[sku].attempt = attempt + 1;
    await saveOrder(env.PURCHASES, order);
    logEvent("offer.declined_by_card", { sku });
    throw new HttpError(402, error.message || "The card was declined. Nothing else was charged.");
  }
}

async function postDecisionConfirm(request, env, deps, sku) {
  const { stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  const order = await requirePaidOrder(env, data.orderToken);
  if (order[sku]?.status === "succeeded") return { status: "succeeded", next: "thanks" };
  if (!order[sku]?.paymentIntentId) throw new HttpError(409, "There is no charge waiting to confirm.");
  const paymentIntent = await stripe.getPaymentIntent(order[sku].paymentIntentId);
  assertIntentMatches(paymentIntent, order, order[sku].amount);
  if (paymentIntent.metadata?.sku !== sku) throw new HttpError(409, "That payment is for a different offer.");
  return finishOffSession(env, order, paymentIntent, sku);
}

async function resumePending(env, stripe, order, sku) {
  if (order[sku]?.status !== "requires_action" || !order[sku].paymentIntentId) return null;
  const paymentIntent = await stripe.getPaymentIntent(order[sku].paymentIntentId);
  if (paymentIntent.status === "succeeded" || paymentIntent.status === "requires_action" || paymentIntent.status === "requires_confirmation") {
    return finishOffSession(env, order, paymentIntent, sku);
  }
  order[sku].status = "failed";
  order[sku].attempt = (order[sku].attempt || 1) + 1;
  await saveOrder(env.PURCHASES, order);
  return null;
}

async function finishOffSession(env, order, paymentIntent, sku) {
  order[sku] = order[sku] || {};
  if (!order[sku].name) order[sku].name = offer(sku).name;
  order[sku].paymentIntentId = paymentIntent.id;
  order[sku].amount = paymentIntent.amount || order[sku].amount;
  if (paymentIntent.status === "succeeded") {
    order[sku].status = "succeeded";
    order.decisions[sku] = "yes";
    rememberPaymentMethod(order, paymentIntent);
    if (sku === "sprint") await addSeat(env.PURCHASES, order.token);
    await saveOrder(env.PURCHASES, order);
    logEvent("offer.paid", { sku, amount: order[sku].amount });
    return { status: "succeeded", next: "thanks" };
  }
  if (paymentIntent.status === "requires_action" || paymentIntent.status === "requires_confirmation") {
    order[sku].status = "requires_action";
    await saveOrder(env.PURCHASES, order);
    logEvent("offer.authentication_required", { sku });
    return {
      status: "requires_action",
      clientSecret: paymentIntent.client_secret,
      next: "authenticate",
    };
  }
  order[sku].status = paymentIntent.status || "failed";
  order[sku].attempt = (order[sku].attempt || 1) + 1;
  await saveOrder(env.PURCHASES, order);
  throw new HttpError(402, "The bank did not complete that charge. Nothing else was charged.");
}

async function postSubmission(request, env) {
  const { data } = await readJson(request);
  const order = await requirePaidOrder(env, data.orderToken);
  const kind = data.kind === "solo" ? "solo" : data.kind === "voice" ? "voice" : "";
  if (!kind) throw new HttpError(400, "Say which review this is for.");
  if (kind === "voice" && order.lines?.voice?.status !== "succeeded") {
    throw new HttpError(403, "The voice-note review is not on this order.");
  }
  if (kind === "solo" && order.solo?.status !== "succeeded") {
    throw new HttpError(403, "Sprint Solo is not on this order.");
  }
  const text = String(data.text || "").replace(/\u0000/g, "").trim();
  if (text.length < 20) throw new HttpError(400, "Paste the offer you want reviewed (at least a few lines).");
  if (text.length > 20000) throw new HttpError(400, "That is too long. Send the one-page offer, not the whole kit.");
  order.submissions[kind] = { text, submittedAt: new Date().toISOString() };
  await saveOrder(env.PURCHASES, order);
  logEvent("submission.saved", { sku: kind });
  return { ok: true, submittedAt: order.submissions[kind].submittedAt };
}

async function postWebhook(request, env, deps) {
  const secret = env.STRIPE_WEBHOOK_SECRET || "";
  if (!secret) throw new HttpError(503, "STRIPE_WEBHOOK_SECRET is not set.");
  const raw = await request.text();
  if (raw.length > JSON_LIMIT) throw new HttpError(413, "Body too large");
  const signature = request.headers.get("stripe-signature") || "";
  const valid = await verifyStripeSignature(raw, signature, secret);
  if (!valid) throw new HttpError(400, "Invalid Stripe signature.");
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
  const type = event.type || "";
  if (type !== "payment_intent.succeeded" && type !== "payment_intent.payment_failed") {
    return { received: true, ignored: type };
  }
  const paymentIntent = event.data?.object;
  if (!paymentIntent?.id) return { received: true, ignored: "no-intent" };
  const token = paymentIntent.metadata?.order_token;
  const order = await loadOrder(env.PURCHASES, token);
  if (!order) return { received: true, missing: true };
  if (paymentIntent.metadata?.sku === "sprint" || paymentIntent.metadata?.sku === "solo") {
    const sku = paymentIntent.metadata.sku;
    if (type === "payment_intent.succeeded") {
      await finishOffSession(env, order, paymentIntent, sku);
    } else if (order[sku]?.status !== "succeeded" && order[sku]?.status !== "failed") {
      order[sku] = order[sku] || { attempt: 1 };
      if (!order[sku].name) order[sku].name = offer(sku).name;
      order[sku].status = "failed";
      order[sku].paymentIntentId = paymentIntent.id;
      order[sku].attempt = (order[sku].attempt || 1) + 1;
      await saveOrder(env.PURCHASES, order);
    }
  } else if (type === "payment_intent.succeeded") {
    await applyCheckout(env, order, paymentIntent);
  } else if (order.checkout?.status !== "succeeded" && order.checkout?.paymentIntentId === paymentIntent.id) {
    order.checkout.status = "failed";
    await saveOrder(env.PURCHASES, order);
  }
  logEvent("webhook.applied", { type });
  return { received: true };
}

async function applyCheckout(env, order, paymentIntent) {
  if (order.checkout.status === "succeeded" && paymentIntent.status !== "succeeded") return;
  if (paymentIntent.id && order.checkout.paymentIntentId && paymentIntent.id !== order.checkout.paymentIntentId) {
    throw new HttpError(409, "That payment is for a different checkout.");
  }
  if (Number.isInteger(paymentIntent.amount) && paymentIntent.amount !== order.checkout.amount) {
    throw new HttpError(409, "The payment amount does not match this checkout.");
  }
  order.checkout.status = paymentIntent.status === "succeeded" ? "succeeded" : (paymentIntent.status || order.checkout.status);
  if (paymentIntent.status === "succeeded") {
    rememberPaymentMethod(order, paymentIntent);
    const skus = String(paymentIntent.metadata?.skus || order.checkout.skus.join(",")).split(",").filter(Boolean);
    for (const sku of skus) {
      if (order.lines[sku]) order.lines[sku].status = "succeeded";
    }
    logEvent("checkout.paid", { amount: order.checkout.amount });
  }
  await saveOrder(env.PURCHASES, order);
}

function assertIntentMatches(paymentIntent, order, amount) {
  if (paymentIntent.metadata?.order_token !== order.token) {
    throw new HttpError(409, "That payment does not match this order.");
  }
  if (paymentIntent.amount !== amount) throw new HttpError(409, "The payment amount changed. Start checkout again.");
}

async function requireOrder(env, token) {
  const order = await loadOrder(env.PURCHASES, token);
  if (!order) throw new HttpError(404, "That order link is not valid.");
  return order;
}

async function requirePaidOrder(env, token) {
  const order = await requireOrder(env, token);
  if (order.checkout?.status !== "succeeded" || !order.paymentMethodId) {
    throw new HttpError(409, "The first payment is not complete yet.");
  }
  return order;
}

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > JSON_LIMIT) throw new HttpError(413, "Body too large");
  if (!raw) return { raw, data: {} };
  try {
    return { raw, data: JSON.parse(raw) };
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

function cleanEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) throw new HttpError(400, "Enter a real email address.");
  return email;
}

function cleanName(value) {
  return String(value || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 120);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.FUNNEL_ALLOWED_ORIGIN || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

function logEvent(message, fields) {
  console.log(JSON.stringify({ message, ...fields }));
}
