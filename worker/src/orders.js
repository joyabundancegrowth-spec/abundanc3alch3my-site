export function newToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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
