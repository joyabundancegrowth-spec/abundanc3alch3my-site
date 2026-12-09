const TOKEN = /^[a-f0-9]{32}$/;
const SEATS_KEY = "meta:sprint-seats";

export function newToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function orderKey(token) {
  return `order:${token}`;
}

export async function saveOrder(kv, order) {
  await kv.put(orderKey(order.token), JSON.stringify(order));
  if (!order.email) return;
  const emailKey = `buyer:${order.email.toLowerCase()}`;
  const existing = JSON.parse((await kv.get(emailKey)) || "[]");
  if (!existing.includes(order.token)) {
    existing.push(order.token);
    await kv.put(emailKey, JSON.stringify(existing));
  }
}

export async function loadOrder(kv, token) {
  if (!TOKEN.test(token || "")) return null;
  const raw = await kv.get(orderKey(token));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function readSeats(kv) {
  const raw = await kv.get(SEATS_KEY);
  if (!raw) return [];
  try {
    const seats = JSON.parse(raw);
    return Array.isArray(seats) ? seats : [];
  } catch {
    return [];
  }
}

export async function addSeat(kv, token) {
  const seats = await readSeats(kv);
  if (!seats.includes(token)) {
    seats.push(token);
    await kv.put(SEATS_KEY, JSON.stringify(seats));
  }
  return seats;
}

export function stageOf(order) {
  if (order.checkout?.status !== "succeeded") return "checkout";
  if (order.sprint?.status === "succeeded") return "thanks";
  if (order.solo?.status === "succeeded") return "thanks";
  if (order.decisions?.sprint === "no" && !order.decisions?.solo) return "downsell";
  if (order.decisions?.sprint === "no" && order.decisions?.solo === "no") return "thanks";
  return "upsell";
}

export function publicOrder(order, seats, seatCap) {
  const owned = [];
  for (const [sku, line] of Object.entries(order.lines || {})) {
    if (line.status === "succeeded") owned.push(publicLine(sku, line));
  }
  for (const sku of ["sprint", "solo"]) {
    if (order[sku]?.status === "succeeded") owned.push(publicLine(sku, order[sku]));
  }
  const taken = seats.length;
  return {
    email: order.email,
    stage: stageOf(order),
    checkoutStatus: order.checkout?.status || "pending",
    owned,
    decisions: {
      sprint: order.decisions?.sprint || null,
      solo: order.decisions?.solo || null,
    },
    sprint: {
      status: order.sprint?.status || null,
      seatCap,
      seatsTaken: taken,
      seatsRemaining: Math.max(0, seatCap - taken),
    },
    solo: { status: order.solo?.status || null },
    submissions: {
      voice: submissionMeta(order.submissions?.voice),
      solo: submissionMeta(order.submissions?.solo),
    },
  };
}

function publicLine(sku, line) {
  return {
    sku,
    name: line.name,
    amount: line.amount,
    currency: "usd",
    status: line.status,
  };
}

function submissionMeta(submission) {
  if (!submission) return null;
  return { submittedAt: submission.submittedAt, preview: String(submission.text || "").slice(0, 180) };
}

export function rememberPaymentMethod(order, paymentIntent) {
  const method = paymentIntent.payment_method;
  const customer = paymentIntent.customer;
  const methodId = typeof method === "string" ? method : method?.id;
  const customerId = typeof customer === "string" ? customer : customer?.id;
  if (methodId) order.paymentMethodId = methodId;
  if (customerId) order.customerId = customerId;
}
