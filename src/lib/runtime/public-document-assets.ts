type Assets = { fetch(input: Request | string): Promise<Response> };

// Exact URL variants rendered from the existing login page during the build.
export const anonymousLoginQueries = ["", ...["L2FjY291bnQ", "L3RvZGF5", "L3N0YXJ0", "L3Jldmlldw"]
  .map(value => `?returnTo=v1.${value}`)];

/** Ordinary anonymous documents only; login state, RSC, actions and preview retain Next. */
export async function publicDocumentResponse(request: Request, assets: Assets | undefined, build: string): Promise<Response | undefined> {
  if (!assets || request.method !== "GET" || request.headers.get("cookie") || request.headers.get("authorization")) return;
  if (["rsc", "next-action", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "x-prerender-revalidate", "x-nextjs-data", "range", "if-none-match", "if-modified-since"]
    .some(header => request.headers.has(header))) return;
  const url = new URL(request.url);
  const loginIndex = url.pathname === "/login" ? anonymousLoginQueries.indexOf(url.search) : -1;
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
    const cached = await response.json() as { status?: number; html?: string; headers?: [string, string][] };
    if (cached.status !== 200 || !cached.html || !cached.headers) return;
    const headers = new Headers(cached.headers);
    if (headers.has("set-cookie") || !headers.get("content-type")?.includes("text/html")) return;
    // Preserve the original private/no-store response policy to the browser.
    return new Response(cached.html, { status: 200, headers });
  } catch { return; } // Missing/corrupt assets retain the existing handler.
}
