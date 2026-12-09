import catalog from "../../first-offer-kit/catalog.json" with { type: "json" };

/** Shown beside the card. The server stores this wording with the order. */
export const CONSENT_TEXT =
  "Save my card for this purchase. Charge it again only if I click yes on a later page. Do not charge it later on your own. There is no trial and no delayed charge.";

/** A mis-typed Price above this is rejected instead of charged. */
export const MAX_CHARGE_CENTS = 50000;

export const SKUS = ["kit", "blueprint", "voice", "sprint", "solo"];

const PRICE_ENV = {
  kit: "STRIPE_PRICE_KIT",
  blueprint: "STRIPE_PRICE_BLUEPRINT",
  voice: "STRIPE_PRICE_VOICE",
  sprint: "STRIPE_PRICE_SPRINT",
  solo: "STRIPE_PRICE_SOLO",
};

export function offer(sku) {
  const item = catalog[sku];
  if (!item) throw new Error("Unknown sku");
  return item;
}

export function priceEnv(sku) {
  return PRICE_ENV[sku];
}

export function priceId(env, sku) {
  const value = env[PRICE_ENV[sku]];
  return typeof value === "string" && value.startsWith("price_") ? value : "";
}

export function displayItem(sku) {
  const item = offer(sku);
  return {
    sku,
    name: item.name,
    role: item.role,
    amount: Number.isInteger(item.displayCents) ? item.displayCents : null,
    currency: "usd",
    source: "display",
    compareCents: item.compareCents || null,
    seatCap: item.seatCap || null,
  };
}

/** Provisional totals from catalog.json. Checkout never charges these numbers. */
export function displayTotal(bumps) {
  let total = offer("kit").displayCents;
  if (bumps.blueprint) total += offer("blueprint").displayCents;
  if (bumps.voice) total += offer("voice").displayCents;
  return total;
}

export function keyMode(secret) {
  if (!secret) return "missing";
  if (secret.startsWith("sk_test_") || secret.startsWith("rk_test_")) return "test";
  if (secret.startsWith("sk_live_") || secret.startsWith("rk_live_")) return "live";
  return "unknown";
}

export function liveChargesAllowed(env) {
  return env.ALLOW_LIVE_CHARGES === "true";
}
