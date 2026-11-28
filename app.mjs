import { Hono } from "hono";
import { cors } from "hono/cors";

const facilitator = "https://x402.org/facilitator";
// Payout wallet (user's wallet, proven by signature at publish time).
const payTo = "0x06b7ac3f594774b64a8cf0f44c30f8b464cdcb63";

// Public base URL of this API. PUBLIC_URL env wins; otherwise derive it
// from the incoming request so the same code works on any deployment URL
// (local, tunnel, or Vercel) without a redeploy.
function baseUrl(c) {
  const envUrl = (process.env.PUBLIC_URL || "").replace(/\/$/, "");
  if (envUrl) return envUrl;
  const host = c.req.header("host") || "localhost:4242";
  const proto =
    c.req.header("x-forwarded-proto") ||
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

function makeOffer(c) {
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: `${baseUrl(c)}/paid`,
      description: "A small paid endpoint.",
      mimeType: "application/json",
      serviceName: "Crish API",
    },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "5000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo,
        maxTimeoutSeconds: 120,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
  };
}

export const app = new Hono();

app.use("*", cors({ origin: "*", exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"] }));

app.get("/", (c) => c.json({ service: "Crish API", status: "ok", paidEndpoint: "/paid" }));

app.get("/openapi.json", (c) => {
  const offer = makeOffer(c);
  return c.json({
    openapi: "3.0.3",
    info: { title: "Crish API", version: "1.0.0" },
    paths: {
      "/paid": {
        post: {
          "x-payment-info": offer.accepts[0],
          responses: {
            "200": { description: "Paid response" },
            "402": { description: "Payment required" },
          },
        },
      },
    },
  });
});

app.post("/paid", async (c) => {
  const offer = makeOffer(c);
  const encoded = c.req.header("PAYMENT-SIGNATURE");
  if (!encoded) return c.json(offer, 402, { "PAYMENT-REQUIRED": btoa(JSON.stringify(offer)) });

  let payment;
  try {
    payment = JSON.parse(atob(encoded));
  } catch {
    return c.json({ error: "Invalid payment" }, 400);
  }

  const body = { x402Version: 2, paymentPayload: payment, paymentRequirements: offer.accepts[0] };
  const headers = { "content-type": "application/json" };

  const verify = await fetch(`${facilitator}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const verified = await verify.json();
  if (!verify.ok || !verified.isValid) return c.json({ error: "Payment verification failed" }, 402);

  const settle = await fetch(`${facilitator}/settle`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const settlement = await settle.json();
  if (!settle.ok || !settlement.success) return c.json({ error: "Payment settlement failed" }, 502);

  return c.json(
    {
      message: "Payment received. Here is your paid resource.",
      service: "Crish API",
      time: new Date().toISOString(),
      resource: offer.resource,
    },
    200,
    { "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)) }
  );
});
