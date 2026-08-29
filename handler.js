import worker from "./worker.js";
import { TransformStream as NodeTransformStream } from "node:stream/web";
import { pathToFileURL } from "node:url";

// Polyfill for Node runtimes that lack global TransformStream (e.g. older Scaleway Node runtimes)
if (typeof globalThis.TransformStream === "undefined") {
  globalThis.TransformStream = NodeTransformStream;
}

// ---------------------------------------------------------------------------
// Scaleway event <-> Fetch Request/Response adapter
// Event shape (see @scaleway/serverless-functions framework/local/event.ts):
// {
//   httpMethod, path, headers, queryStringParameters, body, isBase64Encoded,
//   requestContext{ httpMethod, ... },
//   ...
// }
// Response shape:
// { statusCode, headers, body, isBase64Encoded }
// ---------------------------------------------------------------------------

function eventToRequest(event) {
  // Scaleway also invokes function via non-HTTP triggers (cron, queue) where
  // event may not have httpMethod/path. In that case treat as healthz-like GET.
  const methodRaw = event.httpMethod || event.requestContext?.httpMethod || "GET";
  const method = String(methodRaw).toUpperCase();
  let path = event.path || event.resource || "/";
  if (!path.startsWith("/")) path = "/" + path;

  const query = event.queryStringParameters;
  if (query && typeof query === "object" && Object.keys(query).length > 0) {
    const qs = Object.entries(query)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join("&");
    if (qs && !path.includes("?")) path += "?" + qs;
  }

  const rawHeaders = event.headers || {};
  const headers = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v !== undefined && v !== null) headers[k] = String(v);
  }

  // Reconstruct URL for Request constructor. Scaleway injects Forwarded/X-Forwarded-Proto etc,
  // but fallback to https if missing. Host header is present on HTTP triggers.
  const host = headers.host || headers.Host || headers["x-forwarded-host"] || "localhost";
  const proto = headers["x-forwarded-proto"] || headers["X-Forwarded-Proto"] || headers["x-forwarded-protocol"] || "https";
  const url = `${proto}://${host}${path}`;

  let body;
  if (event.body !== undefined && event.body !== null && event.body !== "") {
    if (event.isBase64Encoded) {
      try {
        body = Buffer.from(event.body, "base64").toString("utf-8");
      } catch {
        body = event.body;
      }
    } else if (typeof event.body === "string") {
      body = event.body;
    } else if (typeof event.body === "object") {
      body = JSON.stringify(event.body);
      if (!headers["content-type"] && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
    }
    if (method === "GET" || method === "HEAD") body = undefined;
  }

  return new Request(url, { method, headers, body });
}

async function responseToScaleway(response) {
  const headers = {};
  for (const [k, v] of response.headers.entries()) {
    headers[k] = v;
  }
  // Fastify/scaleway expects headers as { "Content-Type": "application/json" } or array.
  // Worker already sets CORS, keep as is.

  let body = "";
  let isBase64Encoded = false;
  try {
    if (response.body) {
      body = await response.text();
    } else {
      // 204 or empty
      body = await response.text().catch(() => "");
    }
  } catch {
    body = "";
  }

  return {
    statusCode: response.status,
    headers,
    body,
    isBase64Encoded,
  };
}

function buildEnv() {
  // Scaleway injects function env vars into process.env (namespace + function level).
  // We build an env object compatible with Cloudflare worker's `env` param plus
  // fallback to process.env for helpers that read process.env directly.
  const env = {};
  // Copy all process.env (so future vars auto-forward)
  for (const [k, v] of Object.entries(process.env)) env[k] = v;
  // Normalize aliases (FREEBUFF_API_KEY vs API_KEY)
  env.FREEBUFF_TOKEN = process.env.FREEBUFF_TOKEN || env.FREEBUFF_TOKEN || "";
  env.FREEBUFF_API_KEY = process.env.FREEBUFF_API_KEY || process.env.API_KEY || env.FREEBUFF_API_KEY || "";
  env.API_KEY = env.API_KEY || env.FREEBUFF_API_KEY || "";
  env.FREEBUFF_DEBUG = process.env.FREEBUFF_DEBUG || env.FREEBUFF_DEBUG || "";
  env.CODEBUFF_API = process.env.CODEBUFF_API || env.CODEBUFF_API || "";
  env.RELAY_KEY = process.env.RELAY_KEY || env.RELAY_KEY || "";
  return env;
}

export async function handle(event, context, callback) {
  try {
    // Support direct invocation via `scw` CLI where event may be raw JSON not HTTP-wrapped.
    // If event already looks like a Fetch Request (has url/method), pass through.
    // Otherwise convert.
    const env = buildEnv();
    const request = eventToRequest(event || {});
    const response = await worker.fetch(request, env);
    const scwResp = await responseToScaleway(response);
    if (typeof callback === "function") {
      callback(null, scwResp);
      return scwResp;
    }
    return scwResp;
  } catch (e) {
    const errResp = {
      statusCode: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key",
      },
      body: JSON.stringify({ error: { message: String(e?.message || e), type: "handler_error", stack: e?.stack?.slice(0, 500) } }),
      isBase64Encoded: false,
    };
    if (typeof callback === "function") {
      try { callback(null, errResp); } catch {}
      return errResp;
    }
    return errResp;
  }
}

// CommonJS compat for runtimes that use require()
if (typeof module !== "undefined" && module.exports) {
  module.exports.handle = handle;
  module.exports.handler = handle;
}

// Local testing: `node handler.js` starts a compat server on 8080
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    const mod = await import("@scaleway/serverless-functions");
    mod.serveHandler(handle, 8080);
    console.log("[scaleway] local server listening on http://localhost:8080");
  } catch (e) {
    console.error("[scaleway] local test requires @scaleway/serverless-functions (npm i @scaleway/serverless-functions)");
    console.error(e.message);
  }
}
