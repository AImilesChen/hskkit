type Publication = { id: string; slug: string; published_at: string; updated_at: string; published_version_number: number };
type Database = {
  prepare(sql: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
};
type ResponseCache = { match(request: Request): Promise<Response | undefined>; put(request: Request, response: Response): Promise<void> };
type Candidate = { kind: "index" | "media"; mediaKey?: string };
const publishedFrom = ` FROM blog_posts p JOIN blog_post_versions v ON v.post_id=p.id AND v.version_number=p.published_version_number
  WHERE p.status='published' AND p.published_at<=? AND p.published_version_number IS NOT NULL`;
const categories = new Set(["Study Guides", "Vocabulary", "Grammar", "Reading", "Listening", "Exam Preparation"]);
const inFlight = new WeakMap<Database, Map<string, Promise<Response>>>();
const originalCacheControl = "x-hskkit-blog-original-cache-control";

/** Only ordinary anonymous documents and bounded public image variants. */
export function publicBlogCandidate(request: Request): Candidate | undefined {
  if (request.method !== "GET" || request.headers.has("cookie") || request.headers.has("authorization")) return;
  if (["rsc", "next-action", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "next-url",
    "x-prerender-revalidate", "x-nextjs-data", "range", "if-none-match", "if-modified-since"]
    .some(name => request.headers.has(name))) return;
  if (/\b(?:no-cache|no-store)\b/i.test(request.headers.get("cache-control") || "")) return;
  const url = new URL(request.url);
  if (url.pathname === "/blog") {
    if (!request.headers.get("accept")?.includes("text/html")) return;
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return;
      if (key === "category" && categories.has(value)) continue;
      if (key === "sort" && ["newest", "oldest", "title"].includes(value)) continue;
      if (key === "page" && /^(?:[1-9]|1\d|20)$/.test(value)) continue;
      return; // Search, preview and unknown query forms retain the original handler.
    }
    return { kind: "index" };
  }
  const prefix = "/api/v1/blog/media/";
  if (!url.pathname.startsWith(prefix)) return;
  let key: string;
  try { key = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return; }
  // Uploaded image keys only; other forms continue through the original validator.
  if (!/^blog\/\d{4}\/\d{2}\/[a-zA-Z0-9-]+\.(?:jpg|png)$/.test(key)) return;
  if (url.search) {
    if (url.searchParams.getAll("w").length !== 1 || !["480", "640", "960"].includes(url.searchParams.get("w") || "")) return;
    if (url.searchParams.getAll("q").length !== 1 || url.searchParams.get("q") !== "75") return;
    for (const [name, value] of url.searchParams) {
      if (name === "w" || name === "q") continue;
      if (name !== "tv" || value !== "2" || url.searchParams.getAll(name).length !== 1) return;
    }
  }
  return { kind: "media", mediaKey: key };
}

async function publications(database: Database, candidate: Candidate): Promise<Publication[]> {
  const bindings: unknown[] = [new Date().toISOString()];
  let from = publishedFrom;
  if (candidate.mediaKey) {
    // Same public-reference rule as getBlogMedia; never trust a previous cache entry
    // after withdrawal, including images that are shared by several articles.
    from += " AND (json_extract(v.snapshot_json,'$.featuredImageKey')=? OR instr(json_extract(v.snapshot_json,'$.contentMarkdown'),?)>0)";
    bindings.push(candidate.mediaKey, candidate.mediaKey);
  }
  const { results } = await database.prepare(`SELECT p.id,p.slug,p.published_at,p.updated_at,p.published_version_number${from} ORDER BY p.id LIMIT 1001`)
    .bind(...bindings).all<Publication>();
  if (results.length > 1000) throw new Error("Public blog cache publication budget exceeded");
  return results;
}

function stamp(rows: Publication[]) {
  return JSON.stringify(rows.map(row => [row.id, row.slug, row.published_at, row.updated_at, row.published_version_number]));
}

function cacheable(response: Response, candidate: Candidate) {
  if (response.status !== 200 || response.headers.has("set-cookie")) return false;
  const type = response.headers.get("content-type") || "";
  if (candidate.kind === "index" ? !type.startsWith("text/html") : !/^image\/(?:webp|jpeg|png)(?:;|$)/.test(type)) return false;
  const safeVary = new Set(["rsc", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "next-url", "accept-encoding"]);
  return (response.headers.get("vary") || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean).every(value => safeVary.has(value));
}

function outward(response: Response): Response {
  const headers = new Headers(response.headers);
  const original = headers.get(originalCacheControl);
  if (original === "") headers.delete("cache-control");
  else if (original !== null) headers.set("cache-control", original);
  headers.delete(originalCacheControl);
  headers.delete("age");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Cache original response bytes at the edge, without R2 writes or a TTL visibility gap.
 * Every lookup first reads current public version stamps; publishing, scheduling and
 * withdrawal therefore select a new key immediately in every data center.
 * The callback imports Next only on a miss. Authenticated/preview/RSC requests bypass.
 */
export async function publicBlogResponse(
  request: Request,
  env: { LEARNING_DB?: Database },
  build: string,
  render: () => Promise<Response>,
  cacheOverride?: ResponseCache,
): Promise<Response | undefined> {
  const candidate = publicBlogCandidate(request);
  if (!candidate || !env.LEARNING_DB) return;
  const database = env.LEARNING_DB;
  let cache: ResponseCache;
  let rows: Publication[];
  let key: Request;
  let initial: string;
  try {
    cache = cacheOverride || (caches as CacheStorage & { default: ResponseCache }).default;
    if (!cache) return;
    rows = await publications(database, candidate);
    if (candidate.kind === "media" && rows.length === 0) return;
    initial = stamp(rows);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(initial)));
    const version = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    const url = new URL(request.url);
    const originalUrl = url.pathname + url.search;
    url.pathname = "/cdn-cgi/_hskkit_blog_cache/" + encodeURIComponent(build) + "/" + version;
    url.search = "?resource=" + encodeURIComponent(originalUrl);
    key = new Request(url, { method: "GET" });
    const hit = await cache.match(key);
    if (hit && cacheable(hit, candidate)) return outward(hit);
  } catch { return; } // Cache/database failures retain the original error handling.

  let pending = inFlight.get(database);
  if (!pending) { pending = new Map(); inFlight.set(database, pending); }
  const existing = pending.get(key.url);
  if (existing) return (await existing).clone();
  const produce = async () => {
    const response = await render();
    if (!cacheable(response, candidate)) return response;
    try {
      // Do not store a render that raced a publication change under its old stamp.
      if (stamp(await publications(database, candidate)) !== initial) return response;
      const stored = response.clone();
      const headers = new Headers(stored.headers);
      headers.set(originalCacheControl, headers.get("cache-control") || "");
      headers.set("cache-control", "public, max-age=300");
      await cache.put(key, new Response(stored.body, { status: stored.status, statusText: stored.statusText, headers }));
    } catch { /* A cache write failure must not fail an otherwise valid page/image. */ }
    return response;
  };
  // Bound concurrent regeneration state; no durable per-query/user snapshots.
  if (pending.size >= 32) return produce();
  const work = produce(); pending.set(key.url, work);
  try { return (await work).clone(); } finally { pending.delete(key.url); }
}
