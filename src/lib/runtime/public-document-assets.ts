import { encodeSignInReturnTo, signInReturnTo } from "../account/sign-in.ts";
import { publicDocumentRoute } from "./public-page-delivery.ts";

type Assets = { fetch(input: Request | string): Promise<Response> };

// Exact URL variants rendered from the existing login page during the build.
export const anonymousLoginQueries = ["", ...["L2FjY291bnQ", "L3RvZGF5", "L3N0YXJ0", "L3Jldmlldw"]
  .map(value => `?returnTo=v1.${value}`)];

// /today and /review have the same guest destination. /start intentionally does not.
export const loginTemplateIndex = 2;
const templateToken = encodeSignInReturnTo("/today");

export function publicLoginToken(search: string) {
  const token = /^\?returnTo=(v1\.[a-zA-Z0-9_-]{1,512})$/.exec(search)?.[1];
  if (!token) return;
  const destination = signInReturnTo(token);
  if (encodeSignInReturnTo(destination) !== token) return;
  try {
    const path = decodeURIComponent(destination);
    if (publicDocumentRoute(path) || /^\/word\/[a-z0-9.-]+\/practice$/.test(path)) return token;
  } catch { /* Noncanonical links stay on the original handler. */ }
}

// Only substitute an already validated base64url token, never decoded request text.
// The build compares every byte against a separately rendered login document.
export function loginTemplateMatches(today: string, review: string) {
  const href = `href="/api/v1/auth/google/start?returnTo=${templateToken}`;
  return today.includes(href + '"') && today.includes(href + '&amp;selectAccount=1"')
    && today.includes('href="/today"') && today.split(templateToken).length === 7
    && today.replaceAll(templateToken, encodeSignInReturnTo("/review")) === review;
}

/** Ordinary anonymous documents only; login state, RSC, actions and preview retain Next. */
export async function publicDocumentResponse(request: Request, assets: Assets | undefined, build: string): Promise<Response | undefined> {
  if (!assets || request.method !== "GET" || request.headers.get("cookie") || request.headers.get("authorization")) return;
  if (["rsc", "next-action", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "x-prerender-revalidate", "x-nextjs-data", "range", "if-none-match", "if-modified-since"]
    .some(header => request.headers.has(header))) return;
  const url = new URL(request.url);
  let loginIndex = url.pathname === "/login" ? anonymousLoginQueries.indexOf(url.search) : -1;
  const token = url.pathname === "/login" && loginIndex < 0 ? publicLoginToken(url.search) : undefined;
  if (token) {
    if (["next-url", "x-prerender-revalidate-if-generated", "x-deployment-id", "if-range", "if-match", "if-unmodified-since"]
      .some(header => request.headers.has(header))) return;
    loginIndex = loginTemplateIndex;
  }
  const home = url.pathname === "/" && !url.search;
  if (!home && loginIndex < 0) return;
  try {
    const key = home ? `cdn-cgi/_next_cache/${build}/index.cache` : `cdn-cgi/_hskkit_login/${build}/${loginIndex}.json`;
    const response = await assets.fetch(`http://assets.local/${key}`);
    if (!response.ok) { await response.body?.cancel(); return; }
    if (home) {
      const cached = await response.json() as { type?: string; html?: string; meta?: { status?: number; headers?: Record<string, string> } };
      if (cached.type !== "app" || !cached.html || (cached.meta?.status ?? 200) !== 200) return;
      const headers = new Headers(cached.meta?.headers);
      if (headers.has("set-cookie")) return;
      headers.set("content-type", "text/html; charset=utf-8");
      headers.set("cache-control", "s-maxage=31536000");
      headers.set("vary", "RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Url");
      return new Response(cached.html, { status: 200, headers });
    }
    const cached = await response.json() as { status?: number; html?: string; headers?: [string, string][]; loginTemplate?: boolean };
    if (cached.status !== 200 || !cached.html || !cached.headers) return;
    const headers = new Headers(cached.headers);
    if (headers.has("set-cookie") || !headers.get("content-type")?.includes("text/html")) return;
    if (token) {
      const policy = headers.get("cache-control") ?? "";
      if (cached.loginTemplate !== true || !policy.includes("private") || !policy.includes("no-store")
        || headers.has("content-encoding") || cached.html.split(templateToken).length !== 7) return;
      for (const key of ["etag", "content-length", "content-md5", "digest", "content-digest"]) headers.delete(key);
      return new Response(cached.html.replaceAll(templateToken, token), { status: 200, headers });
    }
    // Preserve the original private/no-store response policy to the browser.
    return new Response(cached.html, { status: 200, headers });
  } catch { return; } // Missing/corrupt assets retain the existing handler.
}
