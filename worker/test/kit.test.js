import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { matchesGlob } from "node:path";
import test from "node:test";
import { handleRequest } from "../src/handler.js";
import { KIT_CONTENT_IS_STUB, kitBundle, prompts } from "../src/kit-content.js";
import { kitHtmlDocument, renderKitMarkdown } from "../src/kit-format.js";
import { newToken } from "../src/orders.js";
import { createBindingStore, createMemoryStore } from "../src/store.js";
import { paidFingerprints } from "../scripts/check-no-paid-content.mjs";

async function fixture(status = "succeeded", bumps = {}) {
  const store = createMemoryStore();
  const token = newToken();
  const skus = ["kit", ...Object.keys(bumps)];
  const lines = Object.fromEntries(skus.map((sku) => [sku, { name: sku, amount: 100, status: "pending" }]));
  await store.createOrder({
    token,
    email: "jane@example.com",
    checkout: { status: "pending", paymentIntentId: "pi_kit", amount: skus.length * 100, skus },
    lines,
    decisions: {},
    submissions: {},
    intents: { pi_kit: { paymentIntentId: "pi_kit", sku: "checkout", amount: skus.length * 100, currency: "usd" } },
  });
  await store.applyCheckout(token, {
    id: "pi_kit", amount: skus.length * 100, currency: "usd", status, payment_method: "pm_test",
  });
  for (const [sku, bumpStatus] of Object.entries(bumps)) {
    await store.updateOrder(token, (order) => { order.lines[sku].status = bumpStatus; return order; });
  }
  return { ALLOW_STUB_KIT: "1", store, token: (await store.getOrder(token)).kitToken, orderToken: token };
}

function get(env, suffix = "", token = env.token, headers = {}) {
  return handleRequest(new Request(`https://kit.test/api/first-offer-kit/kit${suffix}`, { headers: { Authorization: "Bearer " + token, ...headers } }), env);
}

function blueprintAccess(env, token = env.token, options = {}) {
  return handleRequest(new Request("https://kit.test/api/first-offer-kit/blueprint-access" + (options.query || ""), {
    method: options.method || "GET",
    headers: token ? { Authorization: "Bearer " + token } : {},
  }), env);
}

test("Blueprint entitlement is read-only, stub-independent and exposes only three safe facts", async () => {
  const env = await fixture("succeeded", { blueprint: "succeeded" });
  delete env.ALLOW_STUB_KIT;
  const before = await env.store.getOrder(env.orderToken);
  const response = await blueprintAccess(env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { kit: "succeeded", blueprint: "succeeded", currency: "usd" });
  assert.deepEqual(await env.store.getOrder(env.orderToken), before);
});

test("Blueprint entitlement accepts only Bearer kit tokens, never order tokens or query authentication", async () => {
  const env = await fixture("succeeded", { blueprint: "succeeded" });
  for (const token of [null, "bad", newToken(), env.orderToken]) {
    assert.equal((await blueprintAccess(env, token)).status, 404);
  }
  assert.equal((await blueprintAccess(env, null, { query: "?token=" + env.token })).status, 404);
  assert.equal((await blueprintAccess(env, env.token, { method: "POST" })).status, 405);
});

test("Blueprint entitlement reports absent/pending/refunded bumps without granting ownership", async () => {
  for (const status of [null, "pending", "refunded", "failed"]) {
    const paid = await fixture("succeeded", status ? { blueprint: "succeeded" } : {});
    const order = await paid.store.getOrder(paid.orderToken);
    if (status) order.lines.blueprint.status = status;
    const env = { token: paid.token, store: { getOrderByKitToken: async () => order } };
    assert.deepEqual(await (await blueprintAccess(env)).json(), {
      kit: "succeeded", blueprint: status || "not_purchased", currency: "usd",
    });
  }
});

test("Blueprint entitlement rejects incomplete checkout and follows kit refund revocation", async () => {
  for (const status of ["pending", "processing", "failed"]) {
    const env = await fixture(status, { blueprint: "succeeded" });
    const order = await env.store.getOrder(env.orderToken);
    assert.equal((await blueprintAccess({ store: { getOrderByKitToken: async () => order } }, newToken())).status, 403);
  }
  const env = await fixture("succeeded", { blueprint: "succeeded" });
  await env.store.updateOrder(env.orderToken, order => { order.lines.kit.status = "refunded"; return order; });
  const response = await blueprintAccess(env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "access_ended");
});

for (const suffix of ["", "/download", "/download?format=html"]) {
  test(`kit${suffix}: unknown token returns no content and no-store`, async () => {
    const env = await fixture();
    const response = await get(env, suffix, newToken());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.text();
    assert.match(body, /kit link is not valid/);
    assert.ok(!body.includes(prompts[0].prompt));
    assert.equal(response.headers.get("content-disposition"), null);
  });

  test(`kit${suffix}: malformed and missing tokens never read the store`, async () => {
    let reads = 0;
    const env = { store: { getOrderByKitToken() { reads += 1; throw new Error("must not read"); } } };
    for (const token of ["", "abc", "../orders", "g".repeat(32), "a".repeat(33), "A".repeat(32)]) {
      const response = await get(env, suffix, token);
      assert.equal(response.status, 404, JSON.stringify(token));
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
    const missing = await handleRequest(new Request(`https://kit.test/api/first-offer-kit/kit${suffix}`), env);
    assert.equal(missing.status, 404);
    assert.equal(reads, 0);
  });

  test(`kit${suffix}: incomplete or failed checkout cannot open content`, async () => {
    for (const state of ["pending", "processing", "requires_action", "requires_payment_method", "failed", "canceled"]) {
      const env = await fixture(state);
      const response = await get(env, suffix);
      assert.equal(response.status, 403, state);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match((await response.json()).error, /payment is not complete/);
    }
  });

  test(`kit${suffix}: a succeeded checkout without a paid kit line is refused`, async () => {
    const env = await fixture();
    // Simulate an order whose checkout did not include the kit at all.
    const order = await env.store.getOrder(env.orderToken);
    delete order.lines.kit;
    const response = await get({ token: env.token, store: { getOrderByKitToken: async () => order } }, suffix);
    assert.equal(response.status, 403);
  });
}

test("paid kit returns all seven complete prompts and templates without payment or buyer details", async () => {
  const env = await fixture();
  const response = await get(env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const kit = await response.json();
  assert.equal(kit.prompts.length, 7);
  assert.deepEqual(kit.prompts.map((step) => step.number), [1, 2, 3, 4, 5, 6, 7]);
  for (const step of kit.prompts) {
    assert.equal(typeof step.video, "string");
    assert.ok(kitBundle.includes(step.prompt));
  }
  assert.ok(kitBundle.includes(kit.templates));
  assert.deepEqual(kit.bumps, []);
  assert.equal(kit.email, "j***@example.com");
  assert.ok(!JSON.stringify(kit).includes("jane@example.com"));
  assert.ok(!JSON.stringify(kit).includes(env.orderToken));
  assert.ok(!JSON.stringify(kit).includes(env.token));
  assert.ok(!JSON.stringify(kit).includes("pm_test"));
});

test("bump instructions appear only for that order's succeeded bump lines", async () => {
  for (const owned of [[], ["blueprint"], ["voice"], ["blueprint", "voice"]]) {
    const env = await fixture("succeeded", Object.fromEntries(owned.map((sku) => [sku, "succeeded"])));
    const response = await get(env);
    const kit = await response.json();
    assert.deepEqual(kit.bumps.map((bump) => bump.kind), owned);
    if (owned.includes("blueprint")) assert.equal(typeof kit.bumps.find((bump) => bump.kind === "blueprint").instructions, "string");
    if (owned.includes("voice")) assert.doesNotMatch(kit.bumps.find((bump) => bump.kind === "voice").instructions, /WHATSAPP|TODO|Brandon to add/);
  }
  const token = newToken();
  for (const status of ["pending", "failed", "processing"]) {
    const env = { ALLOW_STUB_KIT: "1", token, store: { getOrderByKitToken: async () => ({ checkout: { status: "succeeded" }, lines: { kit: { status: "succeeded" }, blueprint: { status }, voice: { status } } }) } };
    const kit = await (await get(env)).json();
    assert.deepEqual(kit.bumps, []);
  }
});

test("paid markdown download is exact, no-store and works with allowed cross-origin pages", async () => {
  const env = await fixture();
  env.FUNNEL_ALLOWED_ORIGIN = "https://site.test";
  const response = await get(env, "/download", env.token, { Origin: "https://site.test" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="first-offer-kit.md"');
  assert.equal(response.headers.get("access-control-allow-origin"), "https://site.test");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(await response.text(), kitBundle);
});

test("HTML download is self-contained, escaped and uses the same kit access gate", async () => {
  const env = await fixture();
  const response = await get(env, "/download?format=html");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(response.headers.get("content-disposition"), /first-offer-kit.html/);
  const html = await response.text();
  assert.equal(html, kitHtmlDocument(kitBundle));
  assert.equal((html.match(/<table>/g) || []).length, 2);
  assert.equal((html.match(/<pre>/g) || []).length, 7);
  assert.doesNotMatch(html, /<script|<link|<iframe/i);
  const hostile = renderKitMarkdown("## <script>bad()</script>\n\n| Name |\n| --- |\n| <img src=x onerror=bad()> |\n\n```text\n</pre><script>bad()</script>\n```");
  assert.doesNotMatch(hostile, /<script|<img/i);
  assert.match(hostile, /&lt;script&gt;/);
  assert.match(hostile, /<th scope="col">Name<\/th>/);
});

test("only an order token can issue a stable kit token; old order tokens cannot open content", async () => {
  const env = await fixture();
  assert.notEqual(env.orderToken, env.token);
  assert.equal(await env.store.kv.get(`kit:${env.token}`), env.orderToken);
  for (const suffix of ["", "/download", "/download?format=html"]) {
    assert.equal((await get(env, suffix, env.orderToken)).status, 404);
  }
  const access = (token) => handleRequest(new Request("https://kit.test/api/first-offer-kit/kit-access", { method: "POST", body: JSON.stringify({ orderToken: token }) }), env);
  const first = await access(env.orderToken);
  assert.deepEqual(await first.json(), { kitToken: env.token });
  assert.equal((await access(env.token)).status, 404);
  const unpaid = await fixture("pending");
  const refused = await handleRequest(new Request("https://kit.test/api/first-offer-kit/kit-access", { method: "POST", body: JSON.stringify({ orderToken: unpaid.orderToken }) }), unpaid);
  assert.equal(refused.status, 403);
});

test("kit token is rejected by order, payment and existing submission endpoints without creating a charge", async () => {
  const env = await fixture();
  // Configure the ordinary price validation with a fake provider so rejection happens
  // at the order boundary, rather than merely because Stripe is not configured.
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_PUBLISHABLE_KEY: "pk_test_fake" });
  for (const sku of ["kit", "blueprint", "voice", "sprint", "solo"]) env[`STRIPE_PRICE_${sku.toUpperCase()}`] = `price_${sku}`;
  let charges = 0;
  const stripe = {
    getPrice: async () => ({ active: true, type: "one_time", currency: "usd", unit_amount: 100 }),
    createPaymentIntent: async () => { charges += 1; throw new Error("must not charge"); },
  };
  const order = await handleRequest(new Request(`https://kit.test/api/first-offer-kit/order?token=${env.token}`), env, { stripe });
  assert.equal(order.status, 404);
  for (const endpoint of ["upsell", "downsell", "confirm", "upsell/confirm", "downsell/confirm", "submission"]) {
    const response = await handleRequest(new Request(`https://kit.test/api/first-offer-kit/${endpoint}`, {
      method: "POST", body: JSON.stringify({ orderToken: env.token, decision: "yes", kind: "voice", text: "An offer that must never be accepted as an order credential." }),
    }), env, { stripe });
    assert.equal(response.status, 404, endpoint);
  }
  assert.equal(charges, 0);
});

test("kit API ignores query-string tokens and CORS permits Bearer authentication", async () => {
  const env = await fixture();
  env.FUNNEL_ALLOWED_ORIGIN = "https://site.test";
  const response = await handleRequest(new Request(`https://kit.test/api/first-offer-kit/kit?token=${env.token}`), env);
  assert.equal(response.status, 404);
  const preflight = await handleRequest(new Request("https://kit.test/api/first-offer-kit/kit", { method: "OPTIONS", headers: { Origin: "https://site.test" } }), env);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/);
});

test("legacy memory orders lazily receive one kit token across concurrent requests", async () => {
  const store = createMemoryStore();
  const orderToken = newToken();
  await store.updateOrder(orderToken, () => ({ token: orderToken, email: "legacy@example.com", checkout: { status: "succeeded" }, lines: { kit: { status: "succeeded" } } }));
  assert.equal((await store.getOrder(orderToken)).kitToken, undefined);
  const results = await Promise.all(Array.from({ length: 5 }, () => handleRequest(new Request("https://kit.test/api/first-offer-kit/kit-access", { method: "POST", body: JSON.stringify({ orderToken }) }), { store })));
  const tokens = await Promise.all(results.map(async (response) => (await response.json()).kitToken));
  assert.equal(new Set(tokens).size, 1);
  assert.match(tokens[0], /^[a-f0-9]{32}$/);
  assert.notEqual(tokens[0], orderToken);
  assert.equal((await store.getOrderByKitToken(tokens[0])).token, orderToken);
});

test("Durable Object kit tokens persist and binding-store KV lookup resolves only the matching token", async () => {
  // Exercise the actual OrderLedger class with the Cloudflare base class and storage
  // replaced by a serial in-memory host. Payment/seat code is left unmodified.
  let code = await readFile(new URL("../src/objects.js", import.meta.url), "utf8");
  code = code.replace('import { DurableObject } from "cloudflare:workers";', "class DurableObject { constructor(ctx) { this.ctx = ctx; } }");
  code = code.replace(/from "(\.\/[^\"]+)"/g, (_, relative) => `from "${new URL(relative, new URL("../src/objects.js", import.meta.url)).href}"`);
  const { OrderLedger } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const data = new Map();
  let queue = Promise.resolve();
  const ctx = {
    storage: { get: async (key) => structuredClone(data.get(key)), put: async (key, value) => data.set(key, structuredClone(value)) },
    blockConcurrencyWhile: (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; },
  };
  const ledger = new OrderLedger(ctx);
  const token = newToken();
  data.set("order", { token, checkout: { status: "succeeded", paymentIntentId: "pi_legacy" }, lines: { kit: { status: "succeeded" } } });
  const kv = createMemoryStore().kv;
  const store = createBindingStore({ ORDER_LEDGER: { idFromName: (name) => name, get: () => ledger }, SPRINT_ROSTER: {}, PURCHASES: kv });
  const saved = await Promise.all([store.ensureKitToken(token), store.ensureKitToken(token)]);
  assert.equal(saved[0].kitToken, saved[1].kitToken);
  assert.equal((await store.getOrder(token)).kitToken, saved[0].kitToken);
  assert.equal(await kv.get(`kit:${saved[0].kitToken}`), token);
  assert.equal((await store.getOrderByKitToken(saved[0].kitToken)).token, token);
  assert.equal(await store.getOrderByKitToken(newToken()), null);
  const wrong = newToken();
  await kv.put(`kit:${wrong}`, token);
  assert.equal(await store.getOrderByKitToken(wrong), null);
  // Repeated creation cannot replace a token the ledger already issued.
  const repeated = await store.createOrder({ token, checkout: { status: "succeeded" }, lines: { kit: { status: "succeeded" } } });
  assert.equal(repeated.kitToken, saved[0].kitToken);
  await store.refundKit(token, "pi_legacy", { eventId: "evt_full_refund" });
  assert.equal((await store.getOrder(token)).lines.kit.status, "refunded");
  await store.createOrder({ token, checkout: { status: "succeeded" }, lines: { kit: { status: "succeeded" } } });
  assert.equal((await store.getOrder(token)).lines.kit.status, "refunded");
});

test("binding-store refund lookup backfills old KV mirrors and verifies the ledger", async () => {
  const token = newToken();
  const legacy = { token, checkout: { paymentIntentId: "pi_old" }, lines: { kit: { status: "succeeded" } } };
  const kv = createMemoryStore().kv;
  await kv.put(`order:${token}`, JSON.stringify(legacy));
  kv.list = async () => ({ keys: [{ name: `order:${token}` }], list_complete: true });
  const store = createBindingStore({ PURCHASES: kv, ORDER_LEDGER: { idFromName: (name) => name, get: () => ({ getOrder: async () => legacy }) } });
  assert.equal((await store.getOrderByCheckoutIntent("pi_old")).token, token);
  assert.equal(await kv.get("checkout-intent:pi_old"), token);
  assert.equal(await store.getOrderByCheckoutIntent("pi_different"), null);
});

test("public content is flagged as a contract-only stub", () => {
  assert.equal(KIT_CONTENT_IS_STUB, true);
  assert.ok(prompts.every((step) => step.prompt.startsWith("STUB PROMPT")));
});

test("stub templates and the sales FAQ use the contact-list wording", async () => {
  const kit = await (await get(await fixture())).json();
  assert.match(kit.templates, /## Contact list \(up to ten\)/);
  assert.match(kit.templates, /Plan to find the rest: \[ \]/);
  const sales = await readFile(new URL("../../first-offer-kit/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(sales, /ten-person list/);
  assert.doesNotMatch(sales, /Keep the order link private/);
  assert.match(sales, /Keep the kit link private\. It is how you return/);
});

test("production kit endpoints never serve stub text without the explicit local override", async () => {
  const env = await fixture();
  for (const value of [undefined, "0", 1]) {
    env.ALLOW_STUB_KIT = value;
    for (const suffix of ["", "/download", "/download?format=html"]) {
      const response = await get(env, suffix);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await response.json(), { error: "Kit content is being updated. Email hello@brandonhuston.com." });
    }
  }
});

test("ALLOW_STUB_KIT string override permits stub JSON and downloads for local tests", async () => {
  const env = await fixture();
  for (const suffix of ["", "/download", "/download?format=html"]) {
    assert.equal((await get(env, suffix)).status, 200);
  }
});

test("original thanks-page voice review submission still requires the purchased review", async () => {
  for (const paid of [false, true]) {
    const env = await fixture("succeeded", paid ? { voice: "succeeded" } : {});
    const response = await handleRequest(new Request("https://kit.test/api/first-offer-kit/submission", {
      method: "POST", body: JSON.stringify({ orderToken: env.orderToken, kind: "voice", text: "Who I help: a volunteer organizer. What I do: make one checklist." }),
    }), env);
    assert.equal(response.status, paid ? 200 : 403);
    const order = await env.store.getOrder(env.orderToken);
    assert.equal(!!order.submissions.voice, paid);
  }
});

test("kit failures keep tokens out of application error logs", async () => {
  const token = newToken();
  const logs = [];
  const original = console.error;
  console.error = (line) => logs.push(line);
  try {
    const response = await get({ token, store: { getOrderByKitToken: async () => { throw new Error("storage unavailable"); } } });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(logs.length, 1);
    assert.ok(!logs.join("").includes(token));
  } finally {
    console.error = original;
  }
});

test("the whole static asset root excludes paid prompt sources and internal files", async () => {
  const fingerprints = await paidFingerprints();
  const root = new URL("../../", import.meta.url);
  const ignores = await readFile(new URL(".assetsignore", root), "utf8");
  const rules = ignores.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  // Match this repo's asset-ignore globs, including root-anchored patterns and directories.
  function ignored(relative) {
    let excluded = false;
    for (let rule of rules) {
      const allow = rule.startsWith("!");
      if (allow) rule = rule.slice(1);
      const anchored = rule.startsWith("/");
      rule = rule.replace(/^\//, "");
      const matched = matchesGlob(relative, rule) || (anchored && relative.startsWith(rule + "/"))
        || (!anchored && !rule.includes("/") && relative.split("/").some((part) => matchesGlob(part, rule)));
      if (matched) excluded = !allow;
    }
    return excluded;
  }
  for (const path of [".claude/settings.local.json", "REVIEW-claude.md", "TESTIMONIALS.md", "worker/src/kit-content.js", "first-offer-kit/_drafts", "first-offer-kit/_drafts/with-testimonial-slots.html", "HANDOFF.d", "HANDOFF.d/session.md", "first-offer-kit/nested/note.md"]) assert.ok(ignored(path), path);
  assert.ok(!ignored("first-offer-kit/kit/access.js"));
  let checked = 0;
  async function check(dir, prefix = "") {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      if (ignored(relative)) continue;
      assert.ok(!relative.split("/").some((part) => part === "_drafts" || part === "HANDOFF.d"), relative);
      const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
      if (entry.isDirectory()) await check(path, relative + "/");
      else {
        const bytes = await readFile(path);
        assert.ok(!bytes.includes(Buffer.from(["SAVE THIS", ": Step 1 output"].join(""))), relative);
        for (const line of fingerprints) assert.ok(!bytes.includes(Buffer.from(line)), relative);
        checked += 1;
      }
    }
  }
  await check(root);
  assert.ok(checked > 10);
  const shell = await readFile(new URL("first-offer-kit/kit/index.html", root), "utf8");
  assert.match(shell, /name="robots" content="noindex,nofollow"/);
  assert.match(shell, /name="referrer" content="no-referrer"/);
  assert.match(ignores, /\/worker\/\*\*/);
  const pages = await readFile(new URL("../../_config.yml", import.meta.url), "utf8");
  assert.match(pages, /exclude:\s*\n\s+- worker\s*$/);
});
