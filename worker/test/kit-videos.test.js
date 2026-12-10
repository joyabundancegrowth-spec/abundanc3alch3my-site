import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest } from "../src/handler.js";
import { KIT_VIDEOS, kitVideos, parseVideoUrl } from "../src/kit-videos.js";
import { newToken } from "../src/orders.js";
import { createMemoryStore } from "../src/store.js";

test("video URL parsing accepts YouTube, Vimeo and same-site mp4, and rejects everything else", () => {
  assert.deepEqual(parseVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
  assert.deepEqual(parseVideoUrl("https://youtu.be/dQw4w9WgXcQ"), { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
  assert.deepEqual(parseVideoUrl("https://youtube.com/shorts/dQw4w9WgXcQ"), { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
  assert.deepEqual(parseVideoUrl("https://vimeo.com/123456789"), { kind: "vimeo", src: "https://player.vimeo.com/video/123456789" });
  assert.deepEqual(parseVideoUrl("https://player.vimeo.com/video/123456789"), { kind: "vimeo", src: "https://player.vimeo.com/video/123456789" });
  assert.deepEqual(parseVideoUrl("/first-offer-kit/kit/videos/step-1.mp4"), { kind: "mp4", src: "/first-offer-kit/kit/videos/step-1.mp4" });
  for (const bad of ["", "   ", "javascript:alert(1)", "http://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://evil.example/video.mp4",
    "https://www.youtube.com/watch?v=short", "https://vimeo.com/abc", "/other/step-1.mp4", "/first-offer-kit/../secret.mp4"]) {
    assert.equal(parseVideoUrl(bad), null, bad);
  }
});

test("the shipped video config is empty, so every slot stays 'short videos coming'", () => {
  assert.deepEqual(kitVideos(KIT_VIDEOS), { start: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null });
  assert.deepEqual(kitVideos({ 3: "https://youtu.be/dQw4w9WgXcQ" })["3"], { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
});

async function fixture(status) {
  const store = createMemoryStore();
  const token = newToken();
  await store.createOrder({ token, email: "jane@example.com", checkout: { status: "pending", paymentIntentId: "pi_kit", amount: 100, skus: ["kit"] },
    lines: { kit: { name: "kit", amount: 100, status: "pending" } }, decisions: {}, submissions: {}, intents: {} });
  await store.applyCheckout(token, { id: "pi_kit", amount: 100, currency: "usd", status, payment_method: "pm_test" });
  return { ALLOW_STUB_KIT: "1", store, token: (await store.getOrder(token)).kitToken };
}

test("kit JSON carries the video slots only for a valid paid kit token", async () => {
  const env = await fixture("succeeded");
  const ok = await handleRequest(new Request("https://kit.test/api/first-offer-kit/kit", { headers: { Authorization: "Bearer " + env.token } }), env);
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.ok(data.videos && typeof data.videos === "object");
  assert.deepEqual(Object.keys(data.videos).sort(), ["1", "2", "3", "4", "5", "6", "7", "start"]);
  const bad = await handleRequest(new Request("https://kit.test/api/first-offer-kit/kit", { headers: { Authorization: "Bearer " + "0".repeat(32) } }), env);
  assert.ok(bad.status === 403 || bad.status === 404);
  assert.equal((await bad.text()).includes("videos"), false);
});
