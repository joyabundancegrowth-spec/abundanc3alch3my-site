export function encodeStripeForm(params) {
  const body = new URLSearchParams();
  const walk = (value, prefix) => {
    if (value == null) return;
    if (typeof value === "boolean") {
      body.append(prefix, value ? "true" : "false");
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${prefix}[${index}]`));
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        walk(child, prefix ? `${prefix}[${key}]` : key);
      }
      return;
    }
    body.append(prefix, String(value));
  };
  walk(params, "");
  return body;
}

export function createStripe(secretKey, fetchImpl = fetch) {
  async function request(method, path, params, { idempotencyKey } = {}) {
    const headers = { Authorization: `Bearer ${secretKey}` };
    const init = { method, headers };
    if (method !== "GET") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      init.body = encodeStripeForm(params || {});
    }
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    let response;
    try {
      response = await fetchImpl(`https://api.stripe.com/v1${path}`, init);
    } catch (cause) {
      const error = new Error("Stripe did not answer.");
      error.unknownOutcome = true;
      error.status = 0;
      error.cause = cause;
      throw error;
    }
    let data = {};
    try {
      data = await response.json();
    } catch (cause) {
      const error = new Error("Stripe sent an unreadable response.");
      error.unknownOutcome = true;
      error.status = response.status;
      error.cause = cause;
      throw error;
    }
    if (!response.ok) {
      const stripeError = data.error || {};
      const error = new Error(stripeError.message || "Stripe request failed");
      error.status = response.status;
      error.code = stripeError.code || "";
      error.type = stripeError.type || "";
      error.paymentIntent = stripeError.payment_intent || null;
      error.unknownOutcome = response.status >= 500
        || stripeError.type === "api_error"
        || stripeError.type === "idempotency_error";
      throw error;
    }
    return data;
  }

  return {
    getPrice(id) {
      return request("GET", `/prices/${encodeURIComponent(id)}`);
    },
    createCustomer(fields, opts) {
      return request("POST", "/customers", fields, opts);
    },
    createPaymentIntent(fields, opts) {
      return request("POST", "/payment_intents", fields, opts);
    },
    getPaymentIntent(id) {
      return request("GET", `/payment_intents/${encodeURIComponent(id)}`);
    },
    cancelPaymentIntent(id, opts) {
      return request("POST", `/payment_intents/${encodeURIComponent(id)}/cancel`, { cancellation_reason: "requested_by_customer" }, opts);
    },
  };
}

export async function verifyStripeSignature(rawBody, header, secret, nowMs = Date.now()) {
  if (!rawBody || !header || !secret) return false;
  const timestamp = header.match(/(?:^|,)t=(\d+)/)?.[1];
  const signatures = [...header.matchAll(/(?:^|,)v1=([a-f0-9]+)/g)].map((match) => match[1]);
  if (!timestamp || signatures.length === 0) return false;
  const age = Math.abs(nowMs / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const hex = [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return signatures.some((signature) => timingSafeEqual(signature, hex));
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export function validatePrice(price) {
  if (!price || price.active !== true) return "That Stripe Price is not active.";
  if (price.type !== "one_time") return "That Stripe Price must be a one-time price, not a subscription.";
  if (price.currency !== "usd") return "That Stripe Price must be in USD.";
  if (!Number.isInteger(price.unit_amount) || price.unit_amount < 50) return "That Stripe Price has no usable amount.";
  return "";
}
