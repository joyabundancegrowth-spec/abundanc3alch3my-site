import { DurableObject } from "cloudflare:workers";
import { applyCheckout, applyDecision, applyIntent, applyKitRefund, applyOffer, applySubmission, applyTerminalFailure, applyUnknown, mergeOrder } from "./merge.js";
import { commitSeat, emptyRoster, holdsSeat, releaseSeat, reserveSeat, rosterSnapshot } from "./roster.js";
import { offer } from "./catalog.js";
import { newToken } from "./orders.js";

export class OrderLedger extends DurableObject {
  async getOrder() {
    return (await this.ctx.storage.get("order")) || null;
  }

  async createOrder(order) {
    return this.#update((current) => ({ ...order, kitToken: current?.kitToken || order.kitToken || newToken() }));
  }

  async ensureKitToken() {
    return this.#update((current) => current ? { ...current, kitToken: current.kitToken || newToken() } : null);
  }

  async applyCheckout(paymentIntent) {
    return this.#update((current) => applyCheckout(current, paymentIntent));
  }

  async refundKit(paymentIntentId, refund) {
    return this.#update((current) => applyKitRefund(current, paymentIntentId, refund));
  }

  async applyOffer(sku, paymentIntent, mode) {
    return this.#update((current) => applyOffer(current, sku, paymentIntent, mode));
  }

  async applyUnknown(sku, attempt) {
    return this.#update((current) => applyUnknown(current, sku, attempt));
  }

  async applyTerminalFailure(sku, attempt) {
    return this.#update((current) => applyTerminalFailure(current, sku, attempt));
  }

  async applyIntent(record) {
    return this.#update((current) => applyIntent(current, record));
  }

  async applyDecision(sku, decision) {
    return this.#update((current) => applyDecision(current, sku, decision));
  }

  async applySubmission(kind, text, submittedAt) {
    return this.#update((current) => applySubmission(current, kind, text, submittedAt));
  }

  async #update(producer) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = (await this.ctx.storage.get("order")) || null;
      const incoming = producer(current ? structuredClone(current) : null);
      const merged = mergeOrder(current, incoming);
      await this.ctx.storage.put("order", merged);
      return merged;
    });
  }
}

export class SprintRoster extends DurableObject {
  async reserve(token, cap) {
    return this.#update((state) => reserveSeat(state, token, cap));
  }

  async commit(token) {
    return this.#update((state) => commitSeat(state, token));
  }

  async release(token) {
    return this.#update((state) => releaseSeat(state, token));
  }

  async holds(token) {
    const state = (await this.ctx.storage.get("roster")) || emptyRoster();
    return holdsSeat(state, token);
  }

  async snapshot(cap) {
    const state = (await this.ctx.storage.get("roster")) || emptyRoster();
    return rosterSnapshot(state, cap ?? offer("sprint").seatCap);
  }

  async committed() {
    const state = (await this.ctx.storage.get("roster")) || emptyRoster();
    return [...state.committed];
  }

  async #update(producer) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = (await this.ctx.storage.get("roster")) || emptyRoster();
      const result = producer(state);
      await this.ctx.storage.put("roster", result.state);
      return { ok: result.ok, already: !!result.already, full: !!result.full, missing: !!result.missing, committed: !!result.committed };
    });
  }
}
