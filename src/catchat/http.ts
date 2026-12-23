// "http" tool: the model can send an HTTP request, for example to read docs or to test a local server.
// permissions.ts decides if the student must allow the request first.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isIPv4 } from "node:net";
import { Type } from "typebox";

const MAX_CHARS = 50_000;
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;

// Link-local addresses (169.254.x.x and fe80::/10) include the cloud metadata service. Block them in all modes.
// The URL parser gives IPv4 as dotted numbers, and IPv6 in brackets, lower case, with IPv4 in hex (::ffff:a9fe:a9fe).
// Limit: a DNS name that resolves to a link-local address is not blocked.
export function isLinkLocal(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIPv4(host)) return host.startsWith("169.254.");
  if (/^fe[89ab][0-9a-f]?:/.test(host)) return true;
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses: check the IPv4 part.
  const m = host.match(/^::(?:ffff:)?(?:([0-9a-f]{1,4}):([0-9a-f]{1,4})|(\d+\.\d+\.\d+\.\d+))$/);
  if (!m) return false;
  if (m[3]) return m[3].startsWith("169.254.");
  return Number.parseInt(m[1], 16) === 0xa9fe;
}

function checkUrl(url: URL) {
  if (isLinkLocal(url.hostname)) {
    throw new Error(`Blocked: ${url.href} is a link-local address. The http tool cannot send requests to 169.254.x.x or fe80::.`);
  }
}

const PARAMS = Type.Object({
  url: Type.String({ description: "Full URL, for example https://example.com/page or http://localhost:3000/api" }),
  method: Type.Optional(Type.String({ description: "HTTP method. Default: GET" })),
  headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Request headers" })),
  body: Type.Optional(Type.String({ description: "Request body, for example JSON text" })),
  raw: Type.Optional(Type.Boolean({ description: "If true, return HTML as it is. Default: HTML becomes plain text" })),
});

// Plain text from HTML, so a web page does not fill the context with markup.
function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/title)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function registerHttpTool(pi: ExtensionAPI) {
  pi.registerTool({
    name: "http",
    label: "HTTP",
    description: `Send an HTTP request and return the status, the content type, and the body (at most ${MAX_CHARS} characters).`,
    promptSnippet: "Send HTTP requests (read web pages and docs, call APIs, test local servers)",
    parameters: PARAMS,
    async execute(_id, params, signal) {
      let method = (params.method ?? "GET").toUpperCase();
      let url = new URL(params.url);
      const headers = params.headers;
      let body = params.body;
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      // Follow the redirects here, not in fetch, so each new URL gets the link-local check.
      let res: Response;
      let redirect: string | undefined;
      for (let hops = 0; ; hops++) {
        checkUrl(url);
        res = await fetch(url, { method, headers, body, redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        const location = res.headers.get("location");
        if (res.status < 300 || res.status > 399 || res.status === 304 || !location) break;
        await res.body?.cancel();
        const next = new URL(location, url);
        checkUrl(next);
        if (next.origin !== url.origin) {
          redirect = next.href;
          break;
        }
        if (hops >= MAX_REDIRECTS) throw new Error(`Too many redirects: more than ${MAX_REDIRECTS} from ${params.url}.`);
        // Like fetch: 303, and 301 or 302 after a POST, become GET with no body.
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
          if (method !== "HEAD") method = "GET";
          body = undefined;
        }
        url = next;
      }
      if (redirect) {
        const message = `${method} ${url.href}\nStatus: ${res.status} ${res.statusText}\nLocation: ${redirect}\n\nThe redirect changes origin. Make a separate HTTP request to follow it.`;
        return { content: [{ type: "text", text: message }], details: { status: res.status, redirect } };
      }
      const type = res.headers.get("content-type") ?? "";
      let text = await res.text();
      if (type.includes("html") && !params.raw) text = htmlToText(text);
      const cut = text.length > MAX_CHARS;
      if (cut) text = text.slice(0, MAX_CHARS);
      const result = [
        `${method} ${url.href}`,
        `Status: ${res.status} ${res.statusText}`,
        `Content-Type: ${type || "unknown"}`,
        "",
        text,
        cut ? `\n[Body cut at ${MAX_CHARS} characters.]` : "",
      ].join("\n");
      return { content: [{ type: "text", text: result }], details: { status: res.status } };
    },
  });
}
