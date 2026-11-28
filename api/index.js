// Vercel serverless entry point.
//
// The deployed function runs on Vercel's Node runtime, which calls the
// default export as (req, res) => void with a Node IncomingMessage /
// ServerResponse — it does NOT understand a Web fetch-style handler.
// The previous version exported `handle(app)` from "hono/vercel": that
// fed the raw Node req straight into app.fetch (crashing CORS with
// "this.raw.headers.get is not a function") and returned a Response the
// Node runtime ignores, so every request hung until the 300s timeout.
//
// This adapter converts the Node request into a real Web Request, calls
// app.fetch, and writes the Web Response back through res.
import { app } from "../app.mjs";

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function buildRequest(req, body) {
  const host = req.headers.host || "localhost:4242";
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto = forwardedProto
    ? String(forwardedProto).split(",")[0].trim()
    : host.startsWith("localhost") || host.startsWith("127.")
      ? "http"
      : "https";
  const url = `${proto}://${host}${req.url}`;

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }

  const init = { method: req.method, headers };
  if (body && body.length > 0) init.body = body;
  return new Request(url, init);
}

export default async function handler(req, res) {
  try {
    const hasBody = !["GET", "HEAD"].includes(req.method || "GET");
    const body = hasBody ? await readBody(req) : null;

    const request = buildRequest(req, body);
    const response = await app.fetch(request);

    const responseHeaders = {};
    response.headers.forEach((value, name) => {
      responseHeaders[name] = value;
    });
    const setCookie =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [];
    if (setCookie.length > 0) responseHeaders["set-cookie"] = setCookie;

    const buf = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, responseHeaders);
    res.end(buf);
  } catch (err) {
    console.error("crish-api handler error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
    }
    res.end(JSON.stringify({ error: "Internal server error" }));
  }
      }
