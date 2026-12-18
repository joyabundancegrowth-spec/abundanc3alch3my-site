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
  ChargeError,
  choiceBlocks,
  intentRecord,
  isOpenStatus,
  isTerminalFailure,
  otherSku,
} from "./merge.js";
import { newToken, publicOrder, stageOf } from "./orders.js";
import { KIT_CONTENT_IS_STUB, kitBundle, kitForOrder } from "./kit-content.js";
import { kitHtmlDocument } from "./kit-format.js";
import { kitVideos } from "./kit-videos.js";
import { createBindingStore, createMemoryStore } from "./store.js";
import { createStripe, validatePrice, verifyStripeSignature } from "./stripe.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JSON_LIMIT = 200000;
const UNKNOWN_COPY = "We could not confirm whether the card was charged. Press Yes again to check the same payment. A second charge is not started while this one is still open.";
const CHECKING_COPY = "We're still checking that payment. Try again in a minute.";

export class HttpError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    Object.assign(this, details);
  }
}

export async function handleRequest(request, env, deps = {}) {
  const url = new URL(request.url);
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    const body = await route(request, url, env, deps);
    if (body instanceof Response) {
      for (const [key, value] of Object.entries(cors)) body.headers.set(key, value);
      return body;
    }
    return json(body, 200, cors);
  } catch (error) {
    const status = error instanceof HttpError || error instanceof ChargeError ? error.status : 500;
    const message = error instanceof HttpError || error instanceof ChargeError
      ? error.message
      : "Something went wrong. We could not confirm whether a charge went through. Check this page again before paying.";
    if (status === 500) {
      console.error(JSON.stringify({
        message: "request failed",
        path: url.pathname,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
    return json({ error: message, ...(error.next ? { next: error.next } : {}), ...(error.code ? { code: error.code } : {}) }, status, cors);
  }
}

async function route(request, url, env, deps) {
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (request.method === "GET" && path === "/api/first-offer-kit/config") return getConfig(env, deps);
  const store = storeFor(env, deps);
  if (path === "/api/first-offer-kit/blueprint-access") {
    if (request.method !== "GET") throw new HttpError(405, "Method not allowed");
    const order = await requireKitOrder(request, store || requireStore(env, deps));
    // Read-only entitlement facts. Never return order credentials, buyer data or prompts.
    return {
      kit: order.lines.kit.status,
      blueprint: order.lines?.blueprint?.status || "not_purchased",
      currency: "usd",
    };
  }
  if (request.method === "POST" && path === "/api/first-offer-kit/kit-access") {
    const ledger = store || requireStore(env, deps);
    const { data } = await readJson(request);
    const order = await requireOrder(ledger, data.orderToken);
    assertKitPaid(order);
    const saved = await ledger.ensureKitToken(order.token);
    return { kitToken: saved.kitToken };
  }
  if (request.method === "GET" && (path === "/api/first-offer-kit/kit" || path === "/api/first-offer-kit/kit/download")) {
    const ledger = store || requireStore(env, deps);
    const order = await requireKitOrder(request, ledger);
    if (KIT_CONTENT_IS_STUB && env.ALLOW_STUB_KIT !== "1") {
      throw new HttpError(503, "Kit content is being updated. Email hello@brandonhuston.com.");
    }
    if (path.endsWith("/download")) {
      const format = url.searchParams.get("format") || "md";
      if (format !== "md" && format !== "html") throw new HttpError(400, "Choose a Markdown or HTML download.");
      return new Response(format === "html" ? kitHtmlDocument(kitBundle) : kitBundle, {
        headers: {
          "content-type": format === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="first-offer-kit.${format}"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-robots-tag": "noindex, nofollow",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        },
      });
    }
    return { ...kitForOrder(order), videos: kitVideos() };
  }
  if (request.method === "GET" && path === "/api/first-offer-kit/order") {
    return getOrder(store, url.searchParams.get("token"));
  }
  if (request.method === "POST" && path === "/api/first-offer-kit/webhook") return postWebhook(request, env, deps, store);
  if (request.method !== "POST") throw new HttpError(405, "Method not allowed");
  if (path === "/api/first-offer-kit/checkout") return postCheckout(request, env, deps, store);
  if (path === "/api/first-offer-kit/confirm") return postConfirm(request, env, deps, store);
  if (path === "/api/first-offer-kit/upsell") return postDecision(request, env, deps, store, "sprint");
  if (path === "/api/first-offer-kit/upsell/confirm") return postDecisionConfirm(request, env, deps, store, "sprint");
  if (path === "/api/first-offer-kit/downsell") return postDecision(request, env, deps, store, "solo");
  if (path === "/api/first-offer-kit/downsell/confirm") return postDecisionConfirm(request, env, deps, store, "solo");
  if (path === "/api/first-offer-kit/submission") return postSubmission(request, store);
  throw new HttpError(404, "Not found");
}

async function requireKitOrder(request, ledger) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{32})$/)?.[1];
  if (!token) throw new HttpError(404, "That kit link is not valid.");
  const order = await ledger.getOrderByKitToken(token);
  if (!order) throw new HttpError(404, "That kit link is not valid.");
  assertKitPaid(order);
  return order;
}

function assertKitPaid(order) {
  if (order.lines?.kit?.status === "refunded") {
    throw new HttpError(403, "Your access to this kit has ended.", { code: "access_ended" });
  }
  if (order.checkout?.status !== "succeeded" || order.lines?.kit?.status !== "succeeded") {
    throw new HttpError(403, "The kit payment is not complete yet. Check your order link again after payment.");
  }
}

function storeFor(env, deps) {
  if (deps.store) return deps.store;
  if (env.store) return env.store;
  if (env.ORDER_LEDGER && env.SPRINT_ROSTER) return createBindingStore(env);
  return null;
}

function requireStore(env, deps) {
  const store = storeFor(env, deps);
  if (!store) throw new HttpError(503, "ORDER_LEDGER and SPRINT_ROSTER bindings are missing.");
  return store;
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
  if (mode === "test" && publishable && !publishable.startsWith("pk_test_")) {
    throw new HttpError(503, "STRIPE_PUBLISHABLE_KEY must be a test key.");
  }
  if (mode === "live" && publishable && !publishable.startsWith("pk_live_")) {
    throw new HttpError(503, "STRIPE_PUBLISHABLE_KEY must be a live key when the secret key is live.");
  }
}

async function loadStripeItems(env, deps) {
  assertChargesAllowed(env);
  const missing = SKUS.filter((sku) => !priceId(env, sku));
  if (missing.length) throw new HttpError(503, `Missing Stripe Price ids: ${missing.map(priceEnv).join(", ")}.`);
  const stripe = stripeFor(env, deps);
  const items = {};
  for (const sku of SKUS) {
    const id = priceId(env, sku);
    let price;
    try {
      price = await stripe.getPrice(id);
    } catch (error) {
      if (error.unknownOutcome) throw new HttpError(503, `Could not confirm ${priceEnv(sku)} with Stripe. Try again.`);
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
  const seatCap = offer("sprint").seatCap;
  const store = storeFor(env, deps);
  const seats = store ? await store.snapshot(seatCap) : { seatCap, seatsTaken: 0, seatsRemaining: seatCap };
  const base = {
    consentText: CONSENT_TEXT,
    chargesEnabled: false,
    publishableKey: "",
    mode: keyMode(env.STRIPE_SECRET_KEY || ""),
    items: Object.fromEntries(SKUS.map((sku) => [sku, displayItem(sku)])),
    sprint: seats,
    problem: "",
  };
  try {
    const { items } = await loadStripeItems(env, deps);
    return { ...base, chargesEnabled: true, publishableKey: env.STRIPE_PUBLISHABLE_KEY, items };
  } catch (error) {
    base.problem = error instanceof HttpError ? error.message : "Stripe is not ready.";
    return base;
  }
}

async function postCheckout(request, env, deps, store) {
  const ledger = store || requireStore(env, deps);
  const { items, stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  if (data.consent !== true) throw new HttpError(400, "Tick the card-saving consent box before paying.");
  const email = cleanEmail(data.email);
  const name = cleanName(data.name);
  const bumps = { blueprint: data.bumps?.blueprint === true, voice: data.bumps?.voice === true };
  const selected = ["kit", ...(bumps.blueprint ? ["blueprint"] : []), ...(bumps.voice ? ["voice"] : [])];
  const lines = {};
  let amount = 0;
  for (const sku of selected) {
    lines[sku] = { name: items[sku].name, priceId: items[sku].priceId, amount: items[sku].amount, status: "pending" };
    amount += items[sku].amount;
  }
  if (amount > MAX_CHARGE_CENTS) throw new HttpError(400, "That total is above the safety cap.");

  const token = newToken();
  const customer = await stripe.createCustomer({
    email,
    name: name || undefined,
    metadata: { order_token: token, funnel: "first-offer-kit" },
  });
  const paymentIntent = await stripe.createPaymentIntent({
    amount,
    currency: "usd",
    customer: customer.id,
    receipt_email: email,
    setup_future_usage: "off_session",
    payment_method_types: ["card"],
    description: selected.map((sku) => items[sku].name).join(" + "),
    metadata: { order_token: token, skus: selected.join(","), funnel: "first-offer-kit" },
  }, { idempotencyKey: `checkout:${token}` });
  const order = {
    token,
    email,
    name,
    customerId: customer.id,
    paymentMethodId: "",
    consentText: CONSENT_TEXT,
    consentAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    checkout: { paymentIntentId: paymentIntent.id, amount, status: "pending", skus: selected },
    lines,
    sprint: null,
    solo: null,
    decisions: { sprint: null, solo: null },
    submissions: { voice: null, solo: null },
    intents: { [paymentIntent.id]: intentRecord("checkout", 1, paymentIntent, customer.id) },
  };
  await ledger.createOrder(order);
  logEvent("checkout.created", { amount, skus: selected.join(",") });
  return {
    orderToken: token,
    clientSecret: paymentIntent.client_secret,
    amount,
    currency: "usd",
    lines: selected.map((sku) => ({ sku, name: items[sku].name, amount: items[sku].amount })),
  };
}

async function postConfirm(request, env, deps, store) {
  const ledger = store || requireStore(env, deps);
  const { stripe } = await loadStripeItems(env, deps);
  const { data } = await readJson(request);
  const order = await requireOrder(ledger, data.orderToken);
  if (!order.checkout?.paymentIntentId) throw new HttpError(409, "Checkout has not started.");
  const paymentIntent = await stripe.getPaymentIntent(order.checkout.paymentIntentId);
  const saved = await ledger.applyCheckout(order.token, paymentIntent);
  const seats = await ledger.snapshot(offer("sprint").seatCap);
  return { status: saved.checkout.status, stage: publicView(saved, seats).stage };
}

async function getOrder(store, token) {
  const ledger = store || null;
  if (!ledger) throw new HttpError(503, "ORDER_LEDGER and SPRINT_ROSTER bindings are missing.");
  const order = await requireOrder(ledger, token);
  return publicView(order, await ledger.snapshot(offer("sprint").seatCap));
}

async function postDecision(request, env, deps, store, sku) {
  const ledger = store || requireStore(env, deps);
  const { data } = await readJson(request);
  const order = await requirePaidOrder(ledger, data.orderToken);
  if (data.decision === "no") {
    if (order[sku]?.status === "succeeded") return { status: "succeeded", next: "thanks" };
    const settled = await cancelBeforeDeclining(ledger, env, deps, order, sku);
    if (settled) return settled;
    await ledger.applyDecision(order.token, sku, "no");
    logEvent("offer.declined", { sku });
    return { status: "declined", next: sku === "sprint" ? "downsell" : "thanks" };
  }
  if (data.decision !== "yes") throw new HttpError(400, "Choose yes or no.");
  assertNotDeclined(order, sku);
  const { items, stripe } = await loadStripeItems(env, deps);
  return startOfferCharge(ledger, stripe, items, await ledger.getOrder(order.token), sku);
}

async function cancelBeforeDeclining(ledger, env, deps, order, sku) {
  const current = order[sku];
  if (!current) return null;
  if (["processing", "unknown", "pending", "requires_capture"].includes(current.status)) {
    throw new HttpError(409, CHECKING_COPY);
  }
  if (!["requires_action", "requires_confirmation", "requires_payment_method"].includes(current.status)) return null;
  if (!current.paymentIntentId) throw new HttpError(409, CHECKING_COPY);
  const stripe = stripeFor(env, deps);
  let paymentIntent;
  try {
    paymentIntent = await stripe.cancelPaymentIntent(current.paymentIntentId, {
      idempotencyKey: `cancel:${order.token}:${sku}:${current.paymentIntentId}`,
    });
  } catch {
    // The bank may have finished before cancellation, or the cancel response
    // may have been lost. Read the same payment; never assume it was cancelled.
    try { paymentIntent = await stripe.getPaymentIntent(current.paymentIntentId); }
    catch { throw new HttpError(409, CHECKING_COPY); }
  }
  if (paymentIntent.status === "succeeded") return settleOffer(ledger, order, sku, paymentIntent);
  if (paymentIntent.status !== "canceled") throw new HttpError(409, CHECKING_COPY);
  await ledger.applyOffer(order.token, sku, paymentIntent, "failed");
  if (sku === "sprint") await ledger.releaseSeat(order.token);
  return null;
}

function assertNotDeclined(order, sku) {
  if (order.decisions?.[sku] === "no") {
    throw new HttpError(409, "That offer was declined. To buy it, start a new checkout.", { next: "checkout" });
  }
}

async function postDecisionConfirm(request, env, deps, store, sku) {
  const ledger = store || requireStore(env, deps);
  const { data } = await readJson(request);
  const order = await requirePaidOrder(ledger, data.orderToken);
  if (order[sku]?.status === "succeeded") return { status: "succeeded", next: "thanks" };
  let paymentIntent;
  if (order[sku]?.paymentIntentId) {
    const stripe = stripeFor(env, deps);
    paymentIntent = await stripe.getPaymentIntent(order[sku].paymentIntentId);
    if (paymentIntent.status === "succeeded") return settleOffer(ledger, order, sku, paymentIntent);
  }
  assertNotDeclined(order, sku);
  const block = choiceBlocks(order, sku);
  if (block === "bought") return { status: "skipped", next: "thanks" };
  if (!order[sku]?.paymentIntentId) throw new HttpError(409, "There is no charge waiting to confirm.");
  return settleOffer(ledger, order, sku, paymentIntent);
}

async function startOfferCharge(ledger, stripe, items, order, sku) {
  assertNotDeclined(order, sku);
  const block = choiceBlocks(order, sku);
  if (block === "bought") return { status: "skipped", next: "thanks" };
  if (block === "open") {
    throw new HttpError(409, `Finish or decline the ${offer(otherSku(sku)).name} before starting this one.`);
  }
  if (order[sku]?.status === "succeeded") return { status: "succeeded", next: "thanks" };

  if (sku === "sprint") {
    const reservation = await ledger.reserveSeat(order.token, offer("sprint").seatCap);
    if (!reservation.ok) throw new HttpError(409, "The First Offer Sprint one-to-one spots are full (6 of 6).");
  }

  try {
    const reconciled = await reconcileOffer(ledger, stripe, order, sku);
    if (reconciled) return reconciled;

    const latest = await ledger.getOrder(order.token);
    if (latest.decisions?.[sku] === "no" && sku === "sprint") await ledger.releaseSeat(order.token);
    assertNotDeclined(latest, sku);
    const attempt = latest[sku]?.attempt || 1;
    const paymentIntent = await stripe.createPaymentIntent({
      amount: items[sku].amount,
      currency: items[sku].currency,
      customer: latest.customerId,
      payment_method: latest.paymentMethodId,
      off_session: true,
      confirm: true,
      payment_method_types: ["card"],
      description: items[sku].name,
      metadata: {
        order_token: latest.token,
        sku,
        attempt: String(attempt),
        funnel: "first-offer-kit",
      },
    }, { idempotencyKey: `${sku}:${latest.token}:${attempt}` });
    const recorded = await ledger.applyIntent(latest.token, {
      ...intentRecord(sku, attempt, paymentIntent, latest.customerId),
      name: items[sku].name,
      priceId: items[sku].priceId,
    });
    return settleOffer(ledger, recorded, sku, paymentIntent);
  } catch (error) {
    if (error instanceof HttpError || error instanceof ChargeError) throw error;
    if (error.paymentIntent && (error.code === "authentication_required" || error.paymentIntent.status === "requires_action")) {
      const latest = await ledger.getOrder(order.token);
      const attempt = latest[sku]?.attempt || 1;
      await ledger.applyIntent(order.token, intentRecord(sku, attempt, error.paymentIntent, latest.customerId));
      const refreshed = await ledger.getOrder(order.token);
      return settleOffer(ledger, refreshed, sku, { ...error.paymentIntent, status: "requires_action" });
    }
    if (error.unknownOutcome || isOpenStatus(error.paymentIntent?.status)) {
      const latest = await ledger.getOrder(order.token);
      const attempt = latest[sku]?.attempt || 1;
      if (error.paymentIntent?.id) {
        await ledger.applyIntent(order.token, intentRecord(sku, attempt, error.paymentIntent, latest.customerId));
        const refreshed = await ledger.getOrder(order.token);
        return settleOffer(ledger, refreshed, sku, error.paymentIntent);
      }
      await ledger.applyUnknown(order.token, sku, attempt);
      throw new HttpError(409, UNKNOWN_COPY);
    }
    if (sku === "sprint") await ledger.releaseSeat(order.token);
    const latest = await ledger.getOrder(order.token);
    const attempt = latest[sku]?.attempt || 1;
    if (error.paymentIntent?.id) {
      await ledger.applyIntent(order.token, intentRecord(sku, attempt, error.paymentIntent, latest.customerId));
      await ledger.applyOffer(order.token, sku, { ...error.paymentIntent, status: "requires_payment_method" }, "failed");
    } else {
      await ledger.applyTerminalFailure(order.token, sku, attempt);
    }
    logEvent("offer.declined_by_card", { sku });
    throw new HttpError(402, error.message || "The card was declined. Nothing else was charged.");
  }
}

async function reconcileOffer(ledger, stripe, order, sku) {
  const current = order[sku];
  if (!current) return null;
  if (current.status === "succeeded") return { status: "succeeded", next: "thanks" };
  if (!current.paymentIntentId || !(isOpenStatus(current.status) || current.status === "unknown")) return null;
  let paymentIntent;
  try {
    paymentIntent = await stripe.getPaymentIntent(current.paymentIntentId);
  } catch (error) {
    if (error.unknownOutcome) throw new HttpError(409, UNKNOWN_COPY);
    throw error;
  }
  return settleOffer(ledger, order, sku, paymentIntent);
}

async function settleOffer(ledger, order, sku, paymentIntent) {
  if (paymentIntent.status === "succeeded" && sku === "sprint") {
    const committed = await ledger.commitSeat(order.token);
    if (!committed.ok) {
      throw new HttpError(409, "The one-to-one spots filled before that bank check finished. Email Brandon with this order link so the charge can be reviewed.");
    }
  }
  if (isTerminalFailure(paymentIntent.status) && sku === "sprint") {
    const recorded = order.intents?.[paymentIntent.id];
    const currentAttempt = order.sprint?.attempt || 1;
    if (!recorded || recorded.attempt === currentAttempt) await ledger.releaseSeat(order.token);
  }
  const mode = paymentIntent.status === "succeeded" ? "succeeded" : (isTerminalFailure(paymentIntent.status) ? "failed" : "");
  let saved;
  try {
    saved = await ledger.applyOffer(order.token, sku, paymentIntent, mode);
  } catch (error) {
    if (error instanceof ChargeError && paymentIntent.status === "succeeded" && sku === "sprint") {
      await ledger.releaseSeat(order.token);
    }
    throw error;
  }
  if (saved[sku]?.status === "succeeded") {
    logEvent("offer.paid", { sku, amount: saved[sku].amount });
    return { status: "succeeded", next: "thanks" };
  }
  if (saved[sku]?.status === "requires_action") {
    logEvent("offer.authentication_required", { sku });
    return { status: "requires_action", clientSecret: paymentIntent.client_secret, next: "authenticate" };
  }
  if (saved[sku]?.status === "processing" || saved[sku]?.status === "unknown") {
    return { status: saved[sku].status, next: "wait", message: UNKNOWN_COPY };
  }
  if (isTerminalFailure(saved[sku]?.status)) {
    throw new HttpError(402, "The card was declined. Nothing else was charged.");
  }
  return { status: saved[sku]?.status || "unknown", next: "wait", message: UNKNOWN_COPY };
}

async function postSubmission(request, store) {
  const ledger = store;
  const { data } = await readJson(request);
  const order = await requirePaidOrder(ledger, data.orderToken);
  const kind = data.kind === "solo" ? "solo" : data.kind === "voice" ? "voice" : "";
  if (!kind) throw new HttpError(400, "Say which review this is for.");
  if (kind === "voice" && order.lines?.voice?.status !== "succeeded") throw new HttpError(403, "The voice-note review is not on this order.");
  if (kind === "solo" && order.solo?.status !== "succeeded") throw new HttpError(403, "Sprint Solo is not on this order.");
  const text = String(data.text || "").replace(/\u0000/g, "").trim();
  if (text.length < 20) throw new HttpError(400, "Paste the offer you want reviewed (at least a few lines).");
  if (text.length > 20000) throw new HttpError(400, "That is too long. Send the one-page offer, not the whole kit.");
  const saved = await ledger.applySubmission(order.token, kind, text, new Date().toISOString());
  logEvent("submission.saved", { sku: kind });
  return { ok: true, submittedAt: saved.submissions[kind].submittedAt };
}

async function postWebhook(request, env, deps, store) {
  const ledger = store || requireStore(env, deps);
  const secret = env.STRIPE_WEBHOOK_SECRET || "";
  if (!secret) throw new HttpError(503, "STRIPE_WEBHOOK_SECRET is not set.");
  const raw = await request.text();
  if (raw.length > JSON_LIMIT) throw new HttpError(413, "Body too large");
  const signature = request.headers.get("stripe-signature") || "";
  if (!await verifyStripeSignature(raw, signature, secret)) throw new HttpError(400, "Invalid Stripe signature.");
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
  const type = event.type || "";
  if (type === "charge.refunded") return postKitRefund(event, ledger);
  if (type !== "payment_intent.succeeded" && type !== "payment_intent.payment_failed") {
    return { received: true, ignored: type };
  }
  const paymentIntent = event.data?.object;
  if (!paymentIntent?.id) return { received: true, ignored: "no-intent" };
  const order = await ledger.getOrder(paymentIntent.metadata?.order_token || "");
  if (!order) return { received: true, missing: true };
  const recorded = order.intents?.[paymentIntent.id];
  if (!recorded) return { received: true, ignored: "unknown-intent" };
  try {
    if (recorded.sku === "checkout") {
      await ledger.applyCheckout(order.token, paymentIntent);
    } else if (recorded.sku === "sprint" || recorded.sku === "solo") {
      const current = order[recorded.sku];
      if (type === "payment_intent.payment_failed" && current && (current.attempt || 1) !== recorded.attempt) {
        return { received: true, ignored: "stale-attempt" };
      }
      if (type === "payment_intent.payment_failed" && current?.paymentIntentId && current.paymentIntentId !== paymentIntent.id && isOpenStatus(current.status)) {
        return { received: true, ignored: "stale-attempt" };
      }
      await settleOffer(ledger, order, recorded.sku, paymentIntent.status ? paymentIntent : { ...paymentIntent, status: "failed" });
    }
  } catch (error) {
    if (error instanceof HttpError || error instanceof ChargeError) {
      return { received: true, ignored: "mismatch" };
    }
    throw error;
  }
  logEvent("webhook.applied", { type });
  return { received: true };
}

async function postKitRefund(event, ledger) {
  const charge = event.data?.object;
  const paymentIntentId = typeof charge?.payment_intent === "string" ? charge.payment_intent : charge?.payment_intent?.id;
  if (!paymentIntentId) return { received: true, ignored: "no-intent" };
  const full = charge.refunded === true || (Number.isInteger(charge.amount) && charge.amount > 0 && charge.amount_refunded >= charge.amount);
  if (!full) return { received: true, ignored: "partial-refund" };
  let order = await ledger.getOrderByCheckoutIntent(paymentIntentId);
  if (!order && charge.metadata?.order_token) order = await ledger.getOrder(charge.metadata.order_token);
  if (!order || order.checkout?.paymentIntentId !== paymentIntentId || !order.lines?.kit) {
    return { received: true, ignored: "not-kit-checkout" };
  }
  await ledger.refundKit(order.token, paymentIntentId, { chargeId: charge.id || "", eventId: event.id || "" });
  logEvent("kit.refunded", {});
  return { received: true };
}

async function requireOrder(store, token) {
  if (!token) throw new HttpError(404, "That order link is not valid.");
  const order = await store.getOrder(token);
  if (!order) throw new HttpError(404, "That order link is not valid.");
  return order;
}

async function requirePaidOrder(store, token) {
  const order = await requireOrder(store, token);
  if (order.checkout?.status !== "succeeded" || !order.paymentMethodId) {
    throw new HttpError(409, "The first payment is not complete yet.");
  }
  return order;
}

function publicView(order, seats) {
  const view = publicOrder(order, seats.committed || [], seats.seatCap);
  view.sprint.seatsTaken = seats.seatsTaken;
  view.sprint.seatsRemaining = seats.seatsRemaining;
  view.stage = stageOf(order);
  return view;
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
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function logEvent(message, fields) {
  console.log(JSON.stringify({ message, ...fields }));
}
