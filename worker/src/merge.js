export class ChargeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const RANK = {
  pending: 1,
  unknown: 1,
  processing: 2,
  requires_action: 2,
  requires_confirmation: 2,
  requires_capture: 2,
  failed: 3,
  canceled: 3,
  requires_payment_method: 3,
  succeeded: 4,
};

export function statusRank(status) {
  return RANK[status] || 0;
}

export function isTerminalFailure(status) {
  return status === "failed" || status === "canceled" || status === "requires_payment_method";
}

export function isOpenStatus(status) {
  return status === "pending" || status === "unknown" || status === "processing"
    || status === "requires_action" || status === "requires_confirmation" || status === "requires_capture";
}

export function customerIdOf(paymentIntent) {
  const customer = paymentIntent?.customer;
  if (!customer) return "";
  return typeof customer === "string" ? customer : customer.id || "";
}

export function otherSku(sku) {
  if (sku === "sprint") return "solo";
  if (sku === "solo") return "sprint";
  return "";
}

export function choiceBlocks(order, sku) {
  const other = order?.[otherSku(sku)];
  if (!other) return "";
  if (other.status === "succeeded") return "bought";
  if (isOpenStatus(other.status)) return "open";
  return "";
}

export function intentRecord(sku, attempt, paymentIntent, customerId) {
  return {
    paymentIntentId: paymentIntent.id,
    sku,
    attempt,
    amount: paymentIntent.amount,
    currency: paymentIntent.currency,
    customerId: customerId || customerIdOf(paymentIntent),
  };
}

export function intentMatchesRecord(paymentIntent, record) {
  if (!record || !paymentIntent?.id) return false;
  if (record.paymentIntentId !== paymentIntent.id) return false;
  if (record.amount !== paymentIntent.amount) return false;
  if (record.currency !== paymentIntent.currency) return false;
  const customer = customerIdOf(paymentIntent);
  if (record.customerId && customer && record.customerId !== customer) return false;
  if (record.sku && paymentIntent.metadata?.sku && record.sku !== paymentIntent.metadata.sku && record.sku !== "checkout") {
    return false;
  }
  return true;
}

export function mergeOrder(current, incoming) {
  if (!current) return incoming ? structuredClone(incoming) : null;
  if (!incoming) return structuredClone(current);
  const merged = {
    ...current,
    ...incoming,
    checkout: mergeCheckout(current.checkout, incoming.checkout),
    lines: mergeLines(current.lines, incoming.lines),
    sprint: mergeOffer(current.sprint, incoming.sprint),
    solo: mergeOffer(current.solo, incoming.solo),
    decisions: {
      sprint: preferDecision(current.decisions?.sprint, incoming.decisions?.sprint),
      solo: preferDecision(current.decisions?.solo, incoming.decisions?.solo),
    },
    intents: { ...(current.intents || {}), ...(incoming.intents || {}) },
    submissions: { ...(current.submissions || {}), ...(incoming.submissions || {}) },
    paymentMethodId: incoming.paymentMethodId || current.paymentMethodId || "",
    customerId: incoming.customerId || current.customerId || "",
  };
  if (current.sprint && !incoming.sprint) merged.sprint = current.sprint;
  if (current.solo && !incoming.solo) merged.solo = current.solo;
  if (current.checkout?.status === "succeeded") merged.checkout = mergeCheckout(current.checkout, merged.checkout);
  return merged;
}

export function rememberPaymentMethod(order, paymentIntent) {
  const method = paymentIntent.payment_method;
  const methodId = typeof method === "string" ? method : method?.id;
  const customerId = customerIdOf(paymentIntent);
  if (methodId) order.paymentMethodId = methodId;
  if (customerId) order.customerId = customerId;
}

export function applyCheckout(latest, paymentIntent) {
  if (!latest) throw new ChargeError(404, "That order link is not valid.");
  if (paymentIntent.metadata?.order_token && paymentIntent.metadata.order_token !== latest.token) {
    throw new ChargeError(409, "That payment does not match this order.");
  }
  const recorded = latest.intents?.[paymentIntent.id];
  if (recorded && !intentMatchesRecord(paymentIntent, recorded)) {
    throw new ChargeError(409, "That payment does not match the charge we started.");
  }
  if (paymentIntent.currency && paymentIntent.currency !== "usd") {
    throw new ChargeError(409, "That payment is not in USD.");
  }
  if (Number.isInteger(paymentIntent.amount) && paymentIntent.amount !== latest.checkout?.amount) {
    throw new ChargeError(409, "The payment amount does not match this checkout.");
  }
  const next = structuredClone(latest);
  if (recorded) next.intents[paymentIntent.id] = recorded;
  if (next.checkout.status === "succeeded") return next;
  if (paymentIntent.status === "succeeded") {
    next.checkout.status = "succeeded";
    next.checkout.paymentIntentId = paymentIntent.id || next.checkout.paymentIntentId;
    rememberPaymentMethod(next, paymentIntent);
    for (const sku of next.checkout.skus || []) {
      if (next.lines?.[sku]) next.lines[sku].status = "succeeded";
    }
    return next;
  }
  if (isOpenStatus(paymentIntent.status)) {
    next.checkout.status = paymentIntent.status === "requires_action" ? "processing" : paymentIntent.status;
    return next;
  }
  if (isTerminalFailure(paymentIntent.status)) next.checkout.status = "failed";
  return next;
}

export function applyOffer(latest, sku, paymentIntent, mode) {
  if (!latest) throw new ChargeError(404, "That order link is not valid.");
  const recorded = latest.intents?.[paymentIntent.id];
  if (!recorded) throw new ChargeError(409, "That payment is not one this checkout started.");
  if (!intentMatchesRecord(paymentIntent, recorded)) {
    throw new ChargeError(409, "That payment does not match the charge we started.");
  }
  if (recorded.sku !== sku) throw new ChargeError(409, "That payment is for a different offer.");
  const next = structuredClone(latest);
  const current = next[sku] || { attempt: recorded.attempt || 1, name: "", amount: recorded.amount };
  if (current.status === "succeeded") return next;
  if (mode === "succeeded" || paymentIntent.status === "succeeded") {
    next[sku] = {
      ...current,
      status: "succeeded",
      attempt: recorded.attempt,
      paymentIntentId: paymentIntent.id,
      amount: recorded.amount,
      name: current.name,
      priceId: current.priceId,
    };
    next.decisions[sku] = "yes";
    rememberPaymentMethod(next, paymentIntent);
    return next;
  }
  if ((current.attempt || 1) > recorded.attempt) return next;
  if (paymentIntent.status === "requires_action" || paymentIntent.status === "requires_confirmation") {
    next[sku] = { ...current, status: "requires_action", attempt: recorded.attempt, paymentIntentId: paymentIntent.id, amount: recorded.amount };
    return next;
  }
  if (paymentIntent.status === "processing" || paymentIntent.status === "requires_capture") {
    next[sku] = { ...current, status: "processing", attempt: recorded.attempt, paymentIntentId: paymentIntent.id, amount: recorded.amount };
    return next;
  }
  if (isTerminalFailure(paymentIntent.status) || mode === "failed") {
    if ((current.attempt || 1) !== recorded.attempt) return next;
    if (current.paymentIntentId && current.paymentIntentId !== paymentIntent.id && isOpenStatus(current.status)) return next;
    next[sku] = {
      ...current,
      status: paymentIntent.status === "canceled" ? "canceled" : "failed",
      attempt: recorded.attempt + 1,
      paymentIntentId: "",
      amount: current.amount || recorded.amount,
    };
    return next;
  }
  next[sku] = { ...current, status: "unknown", attempt: recorded.attempt, paymentIntentId: paymentIntent.id || current.paymentIntentId, amount: recorded.amount };
  return next;
}

export function applyTerminalFailure(latest, sku, attempt) {
  const next = structuredClone(latest);
  const current = next[sku] || { attempt };
  if (current.status === "succeeded") return next;
  if ((current.attempt || 1) !== attempt) return next;
  next[sku] = {
    ...current,
    status: "failed",
    attempt: attempt + 1,
    paymentIntentId: "",
  };
  return next;
}

export function applyUnknown(latest, sku, attempt) {
  const next = structuredClone(latest);
  const current = next[sku] || { attempt };
  if (current.status === "succeeded") return next;
  if ((current.attempt || 1) !== attempt) return next;
  next[sku] = { ...current, status: "unknown", attempt, paymentIntentId: current.paymentIntentId || "" };
  return next;
}

export function applyIntent(latest, record) {
  const next = structuredClone(latest);
  next.intents = next.intents || {};
  next.intents[record.paymentIntentId] = record;
  const sku = record.sku;
  if (sku === "sprint" || sku === "solo") {
    const current = next[sku] || { attempt: record.attempt, amount: record.amount };
    if (current.status !== "succeeded" && (current.attempt || 1) === record.attempt) {
      next[sku] = {
        ...current,
        name: record.name || current.name,
        priceId: record.priceId || current.priceId,
        attempt: record.attempt,
        amount: record.amount,
        paymentIntentId: record.paymentIntentId,
        status: current.status && !isTerminalFailure(current.status) ? current.status : "pending",
      };
    }
  }
  return next;
}

export function applySubmission(latest, kind, text, submittedAt) {
  const next = structuredClone(latest);
  next.submissions = next.submissions || { voice: null, solo: null };
  next.submissions[kind] = { text, submittedAt };
  return next;
}

export function applyKitRefund(latest, paymentIntentId, refund) {
  if (!latest || latest.checkout?.paymentIntentId !== paymentIntentId || !latest.lines?.kit) return latest;
  if (latest.lines.kit.status === "refunded") return latest;
  const next = structuredClone(latest);
  next.lines.kit.status = "refunded";
  next.kitRefund = refund;
  return next;
}

export function applyDecision(latest, sku, decision) {
  const next = structuredClone(latest);
  if (next[sku]?.status === "succeeded") return next;
  next.decisions = next.decisions || { sprint: null, solo: null };
  next.decisions[sku] = decision;
  return next;
}

function mergeCheckout(current, incoming) {
  if (!current) return incoming || null;
  if (!incoming) return current;
  if (current.status === "succeeded") {
    return { ...incoming, ...current, status: "succeeded", paymentIntentId: current.paymentIntentId || incoming.paymentIntentId };
  }
  if (incoming.status === "succeeded") return { ...current, ...incoming, status: "succeeded" };
  if (current.paymentIntentId && current.paymentIntentId === incoming.paymentIntentId && statusRank(current.status) > statusRank(incoming.status)) {
    return { ...incoming, ...current };
  }
  return { ...current, ...incoming };
}

function mergeLines(current = {}, incoming = {}) {
  const names = new Set([...Object.keys(current || {}), ...Object.keys(incoming || {})]);
  const out = {};
  for (const sku of names) {
    const left = current?.[sku];
    const right = incoming?.[sku];
    if (!left) out[sku] = right;
    else if (!right) out[sku] = left;
    else if (left.status === "refunded" || right.status === "refunded") out[sku] = { ...left, ...right, status: "refunded" };
    else if (left.status === "succeeded" || right.status === "succeeded") out[sku] = { ...left, ...right, status: "succeeded" };
    else out[sku] = { ...left, ...right };
  }
  return out;
}

function mergeOffer(current, incoming) {
  if (!current) return incoming || null;
  if (!incoming) return current;
  if (current.status === "succeeded" || incoming.status === "succeeded") {
    const winner = current.status === "succeeded" ? current : incoming;
    const other = winner === current ? incoming : current;
    return {
      ...other,
      ...winner,
      status: "succeeded",
      attempt: Math.max(current.attempt || 1, incoming.attempt || 1),
      paymentIntentId: winner.paymentIntentId || other.paymentIntentId,
    };
  }
  const currentAttempt = current.attempt || 1;
  const incomingAttempt = incoming.attempt || 1;
  if (incomingAttempt < currentAttempt) return current;
  if (incomingAttempt > currentAttempt) return { ...current, ...incoming };
  if (isTerminalFailure(current.status) && incoming.paymentIntentId && incoming.paymentIntentId !== current.paymentIntentId && !isTerminalFailure(incoming.status)) {
    return { ...current, ...incoming };
  }
  if (isOpenStatus(current.status) && isTerminalFailure(incoming.status) && incoming.paymentIntentId && current.paymentIntentId && incoming.paymentIntentId !== current.paymentIntentId) {
    return current;
  }
  if (current.paymentIntentId && current.paymentIntentId === incoming.paymentIntentId && statusRank(current.status) > statusRank(incoming.status)) {
    return { ...incoming, ...current };
  }
  return { ...current, ...incoming };
}

function preferDecision(current, incoming) {
  if (current === "yes" || incoming === "yes") return "yes";
  return incoming || current || null;
}
