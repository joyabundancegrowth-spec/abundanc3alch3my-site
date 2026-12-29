import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handleRequest } from "../src/handler.js";
import { createMemoryStore } from "../src/store.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.PORT || 8787);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
};

const memory = createMemoryStore();
const env = {
  ALLOW_STUB_KIT: "1",
  PURCHASES: memory.kv,
  store: memory,
};

await loadDevVars(env);

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    // The local server must never turn the ignored private source into an asset.
    const segments = decodeURIComponent(url.pathname).split(/[\\/]/);
    if (segments.includes("worker") || segments.includes(".git") || segments.includes(".claude")) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (Array.isArray(value)) headers.set(key, value.join(", "));
        else if (value) headers.set(key, value);
      }
      const workerRequest = new Request(url, {
        method: request.method,
        headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : body,
      });
      const workerResponse = await handleRequest(workerRequest, env);
      const out = {};
      workerResponse.headers.forEach((value, key) => { out[key] = value; });
      response.writeHead(workerResponse.status, out);
      response.end(Buffer.from(await workerResponse.arrayBuffer()));
      return;
    }
    const filePath = await resolveStatic(url.pathname);
    if (!filePath) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    const body = await readFile(filePath);
    response.writeHead(200, {
      "content-type": types[extname(filePath)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(body);
  } catch (error) {
    response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    response.end(error instanceof Error ? error.message : "Error");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`First Offer Kit local preview: http://127.0.0.1:${port}/first-offer-kit/`);
});

async function resolveStatic(pathname) {
  const decoded = decodeURIComponent(pathname.split("?")[0]);
  let relative = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
  if (relative === sep || relative === "." || relative === "") relative = "index.html";
  if (relative.endsWith(sep)) relative += "index.html";
  let filePath = join(root, relative);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (filePath !== root && !filePath.startsWith(rootWithSep)) return "";
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, "index.html");
    await stat(filePath);
    return filePath;
  } catch {
    return "";
  }
}

async function loadDevVars(target) {
  try {
    const text = await readFile(fileURLToPath(new URL("../.dev.vars", import.meta.url)), "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      target[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  } catch {
    // Missing .dev.vars just leaves checkout disabled.
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("STRIPE_") || key === "ALLOW_LIVE_CHARGES" || key === "FUNNEL_ALLOWED_ORIGIN") target[key] = value;
  }
}
