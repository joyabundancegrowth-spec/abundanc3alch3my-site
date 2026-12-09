import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { handleRequest } from "../src/handler.js";
import { kitBundle, prompts } from "../src/kit-content.js";
import { newToken } from "../src/orders.js";
import { createMemoryStore } from "../src/store.js";

async function fixture(status = "succeeded", bumps = {}) {
  const store = createMemoryStore();
  const token = newToken();
  const skus = ["kit", ...Object.keys(bumps)];
  const lines = Object.fromEntries(skus.map((sku) => [sku, { name: sku, amount: 100, status: "pending" }]));
  await store.createOrder({
    token,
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
  return { store, token };
}

function get(env, suffix = "", token = env.token, headers = {}) {
  return handleRequest(new Request(`https://kit.test/api/first-offer-kit/kit${suffix}?token=${encodeURIComponent(token)}`, { headers }), env);
}

for (const suffix of ["", "/download"]) {
  test(`kit${suffix}: unknown token returns no content and no-store`, async () => {
    const env = await fixture();
    const response = await get(env, suffix, newToken());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.text();
    assert.match(body, /order link is not valid/);
    assert.ok(!body.includes(prompts[0].prompt));
    assert.equal(response.headers.get("content-disposition"), null);
  });

  test(`kit${suffix}: malformed and missing tokens never read the store`, async () => {
    let reads = 0;
    const env = { store: { getOrder() { reads += 1; throw new Error("must not read"); } } };
    for (const token of ["", "abc", "../orders", "g".repeat(32), "a".repeat(33), "A".repeat(32), "a".repeat(32) + "\n"]) {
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
    const order = await env.store.getOrder(env.token);
    delete order.lines.kit;
    const response = await get({ token: env.token, store: { getOrder: async () => order } }, suffix);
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
    assert.match(step.prompt, /Ask ONE question per turn/);
    assert.ok(step.prompt.includes(`SAVE THIS: Step ${step.number} output`));
    assert.equal(step.video, "Video coming");
    assert.ok(kitBundle.includes(step.prompt));
  }
  assert.ok(kitBundle.includes(kit.templates));
  assert.match(kit.templates, /Ten-person list/);
  assert.match(kit.templates, /Two editable messages/);
  assert.match(kit.templates, /Seven-day plan and reply log/);
  assert.deepEqual(kit.bumps, []);
  assert.ok(!JSON.stringify(kit).includes(env.token));
  assert.ok(!JSON.stringify(kit).includes("pm_test"));
});

test("bump instructions appear only for that order's succeeded bump lines", async () => {
  for (const owned of [[], ["blueprint"], ["voice"], ["blueprint", "voice"]]) {
    const env = await fixture("succeeded", Object.fromEntries(owned.map((sku) => [sku, "succeeded"])));
    const response = await get(env);
    const kit = await response.json();
    assert.deepEqual(kit.bumps.map((bump) => bump.kind), owned);
    if (owned.includes("blueprint")) assert.match(kit.bumps.find((bump) => bump.kind === "blueprint").instructions, /Brandon sets this up for you by email/);
    if (owned.includes("voice")) assert.match(kit.bumps.find((bump) => bump.kind === "voice").instructions, /\[WHATSAPP NUMBER: Brandon to add\]/);
  }
  const token = newToken();
  for (const status of ["pending", "failed", "processing"]) {
    const env = { token, store: { getOrder: async () => ({ checkout: { status: "succeeded" }, lines: { kit: { status: "succeeded" }, blueprint: { status }, voice: { status } } }) } };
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

test("voice review submission from the kit requires the purchased review", async () => {
  for (const paid of [false, true]) {
    const env = await fixture("succeeded", paid ? { voice: "succeeded" } : {});
    const response = await handleRequest(new Request("https://kit.test/api/first-offer-kit/submission", {
      method: "POST", body: JSON.stringify({ orderToken: env.token, kind: "voice", text: "Who I help: a volunteer organizer. What I do: make one checklist." }),
    }), env);
    assert.equal(response.status, paid ? 200 : 403);
    const order = await env.store.getOrder(env.token);
    assert.equal(!!order.submissions.voice, paid);
  }
});

test("kit failures keep tokens out of application error logs", async () => {
  const token = newToken();
  const logs = [];
  const original = console.error;
  console.error = (line) => logs.push(line);
  try {
    const response = await get({ token, store: { getOrder: async () => { throw new Error("storage unavailable"); } } });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(logs.length, 1);
    assert.ok(!logs.join("").includes(token));
  } finally {
    console.error = original;
  }
});

test("public kit shell contains no paid prompts or templates and opts out of indexing/referrers", async () => {
  const base = new URL("../../first-offer-kit/", import.meta.url);
  async function check(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
      if (entry.isDirectory()) await check(path);
      else if (/\.(html|css|js|md|json)$/.test(entry.name)) {
        const text = await readFile(path, "utf8");
        for (const step of prompts) assert.ok(!text.includes(step.prompt), path.pathname);
        assert.ok(!text.includes("SAVE THIS: Step 1 output"), path.pathname);
        assert.ok(!text.includes("## One-page offer template"), path.pathname);
      }
    }
  }
  await check(base);
  const shell = await readFile(new URL("kit/index.html", base), "utf8");
  assert.match(shell, /name="robots" content="noindex,nofollow"/);
  assert.match(shell, /name="referrer" content="no-referrer"/);
  const ignores = await readFile(new URL("../../.assetsignore", import.meta.url), "utf8");
  assert.match(ignores, /\/worker\/\*\*/);
  const pages = await readFile(new URL("../../_config.yml", import.meta.url), "utf8");
  assert.match(pages, /exclude:\s*\n\s+- worker\s*$/);
});
