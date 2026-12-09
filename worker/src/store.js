import {
  applyCheckout,
  applyDecision,
  applyIntent,
  applyKitRefund,
  applyOffer,
  applySubmission,
  applyTerminalFailure,
  applyUnknown,
  mergeOrder,
} from "./merge.js";
import { commitSeat, emptyRoster, holdsSeat, releaseSeat, reserveSeat, rosterSnapshot } from "./roster.js";
import { newToken } from "./orders.js";

function enqueue(map, key, task) {
  const previous = map.get(key) || Promise.resolve();
  const run = previous.then(task, task);
  map.set(key, run.then(() => undefined, () => undefined));
  return run;
}

export function createMemoryStore() {
  const orders = new Map();
  const orderQueues = new Map();
  let roster = emptyRoster();
  let rosterQueue = Promise.resolve();
  const kvData = new Map();

  function writeKv(order) {
    if (!order?.token) return;
    kvData.set(`order:${order.token}`, JSON.stringify(order));
    if (order.kitToken) kvData.set(`kit:${order.kitToken}`, order.token);
    if (order.checkout?.paymentIntentId) kvData.set(`checkout-intent:${order.checkout.paymentIntentId}`, order.token);
  }

  function mutate(token, producer) {
    return enqueue(orderQueues, token, async () => {
      const current = orders.has(token) ? structuredClone(orders.get(token)) : null;
      const incoming = await producer(current ? structuredClone(current) : null);
      const merged = mergeOrder(current, incoming);
      if (merged) {
        orders.set(token, merged);
        writeKv(merged);
      }
      return merged ? structuredClone(merged) : null;
    });
  }

  function mutateRoster(producer) {
    const run = rosterQueue.then(async () => {
      const result = producer(roster);
      roster = result.state;
      return result;
    }, async () => {
      const result = producer(roster);
      roster = result.state;
      return result;
    });
    rosterQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    kv: {
      async get(key) { return kvData.has(key) ? kvData.get(key) : null; },
      async put(key, value) { kvData.set(key, value); },
    },
    getOrder(token) {
      const order = orders.get(token);
      return Promise.resolve(order ? structuredClone(order) : null);
    },
    createOrder(order) {
      return mutate(order.token, (current) => ({
        ...(current ? mergeOrder(current, order) : order),
        kitToken: current?.kitToken || order.kitToken || newToken(),
      }));
    },
    ensureKitToken(token) {
      return mutate(token, (current) => current ? { ...current, kitToken: current.kitToken || newToken() } : null);
    },
    async getOrderByKitToken(kitToken) {
      const orderToken = kvData.get(`kit:${kitToken}`);
      const order = orders.get(orderToken);
      return order?.kitToken === kitToken ? structuredClone(order) : null;
    },
    async getOrderByCheckoutIntent(id) {
      const order = [...orders.values()].find((entry) => entry.checkout?.paymentIntentId === id);
      return order ? structuredClone(order) : null;
    },
    refundKit(token, paymentIntentId, refund) {
      return mutate(token, (current) => applyKitRefund(current, paymentIntentId, refund));
    },
    updateOrder(token, producer) {
      return mutate(token, producer);
    },
    applyCheckout(token, paymentIntent) {
      return mutate(token, (current) => applyCheckout(current, paymentIntent));
    },
    applyOffer(token, sku, paymentIntent, mode) {
      return mutate(token, (current) => applyOffer(current, sku, paymentIntent, mode));
    },
    applyUnknown(token, sku, attempt) {
      return mutate(token, (current) => applyUnknown(current, sku, attempt));
    },
    applyTerminalFailure(token, sku, attempt) {
      return mutate(token, (current) => applyTerminalFailure(current, sku, attempt));
    },
    applyIntent(token, record) {
      return mutate(token, (current) => applyIntent(current, record));
    },
    applyDecision(token, sku, decision) {
      return mutate(token, (current) => applyDecision(current, sku, decision));
    },
    applySubmission(token, kind, text, submittedAt) {
      return mutate(token, (current) => applySubmission(current, kind, text, submittedAt));
    },
    reserveSeat(token, cap) {
      return mutateRoster((state) => reserveSeat(state, token, cap));
    },
    commitSeat(token) {
      return mutateRoster((state) => commitSeat(state, token));
    },
    releaseSeat(token) {
      return mutateRoster((state) => releaseSeat(state, token));
    },
    holdsSeat(token) {
      return Promise.resolve(holdsSeat(roster, token));
    },
    snapshot(cap) {
      return Promise.resolve(rosterSnapshot(roster, cap));
    },
    committed() {
      return Promise.resolve([...roster.committed]);
    },
    seedRoster(state) {
      roster = { committed: [...(state.committed || [])], reserved: [...(state.reserved || [])] };
    },
  };
}

export function createBindingStore(env) {
  const orderStub = (token) => env.ORDER_LEDGER.get(env.ORDER_LEDGER.idFromName(token));
  const rosterStub = () => env.SPRINT_ROSTER.get(env.SPRINT_ROSTER.idFromName("sprint"));
  async function mirror(result) {
    const order = await result;
    if (env.PURCHASES && order?.token) {
      try {
        await env.PURCHASES.put(`order:${order.token}`, JSON.stringify(order));
        if (order.checkout?.paymentIntentId) await env.PURCHASES.put(`checkout-intent:${order.checkout.paymentIntentId}`, order.token);
      } catch (error) {
        console.error(JSON.stringify({ message: "kv mirror failed", error: error instanceof Error ? error.message : String(error) }));
      }
    }
    return order;
  }
  async function indexKit(result) {
    const order = await mirror(result);
    if (order?.kitToken) {
      if (!env.PURCHASES) throw new Error("PURCHASES binding is required for kit access.");
      await env.PURCHASES.put(`kit:${order.kitToken}`, order.token);
    }
    return order;
  }
  return {
    kv: env.PURCHASES || null,
    getOrder: (token) => orderStub(token).getOrder(),
    createOrder: (order) => indexKit(orderStub(order.token).createOrder(order)),
    ensureKitToken: (token) => indexKit(orderStub(token).ensureKitToken()),
    async getOrderByKitToken(kitToken) {
      const token = await env.PURCHASES?.get(`kit:${kitToken}`);
      if (!token) return null;
      const order = await orderStub(token).getOrder();
      return order?.kitToken === kitToken ? order : null;
    },
    async getOrderByCheckoutIntent(id) {
      if (!id || !env.PURCHASES) return null;
      const token = await env.PURCHASES.get(`checkout-intent:${id}`);
      if (token) {
        const order = await orderStub(token).getOrder();
        if (order?.checkout?.paymentIntentId === id) return order;
      }
      // Older orders have only a KV mirror. Use it to locate a candidate, then
      // verify against the authoritative ledger and repair the lookup index.
      if (!env.PURCHASES.list) return null;
      let cursor;
      do {
        const page = await env.PURCHASES.list({ prefix: "order:", ...(cursor ? { cursor } : {}) });
        for (const key of page.keys) {
          const raw = await env.PURCHASES.get(key.name);
          let candidate;
          try { candidate = JSON.parse(raw); } catch { continue; }
          if (candidate?.checkout?.paymentIntentId !== id) continue;
          const order = await orderStub(candidate.token).getOrder();
          if (order?.checkout?.paymentIntentId === id) {
            await env.PURCHASES.put(`checkout-intent:${id}`, order.token);
            return order;
          }
        }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return null;
    },
    refundKit: (token, paymentIntentId, refund) => mirror(orderStub(token).refundKit(paymentIntentId, refund)),
    applyCheckout: (token, paymentIntent) => mirror(orderStub(token).applyCheckout(paymentIntent)),
    applyOffer: (token, sku, paymentIntent, mode) => mirror(orderStub(token).applyOffer(sku, paymentIntent, mode)),
    applyUnknown: (token, sku, attempt) => mirror(orderStub(token).applyUnknown(sku, attempt)),
    applyTerminalFailure: (token, sku, attempt) => mirror(orderStub(token).applyTerminalFailure(sku, attempt)),
    applyIntent: (token, record) => mirror(orderStub(token).applyIntent(record)),
    applyDecision: (token, sku, decision) => mirror(orderStub(token).applyDecision(sku, decision)),
    applySubmission: (token, kind, text, submittedAt) => mirror(orderStub(token).applySubmission(kind, text, submittedAt)),
    reserveSeat: (token, cap) => rosterStub().reserve(token, cap),
    commitSeat: (token) => rosterStub().commit(token),
    releaseSeat: (token) => rosterStub().release(token),
    holdsSeat: (token) => rosterStub().holds(token),
    snapshot: (cap) => rosterStub().snapshot(cap),
    committed: () => rosterStub().committed(),
    seedRoster() {
      throw new Error("seedRoster is only for tests");
    },
  };
}
