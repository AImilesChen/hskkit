import { shouldBlockCrawler } from "../traffic/bot-guard.ts";

export const publicDocumentPrefix = "/_hskkit-public";
export const publicDocumentSuffix = "~document";
export const publicGuidePaths = ["/dictionary", "/levels", "/hsk-3-0"] as const;
export const publicStudyPaths = ["/", ...Array.from({ length: 7 }, (_, index) => `/vocabulary/${index + 1}`)];
export const keepWorkerHeaders = [
  "authorization", "cookie", "range", "if-range", "if-match", "if-unmodified-since",
  "rsc", "next-action", "next-router-state-tree", "next-router-prefetch",
  "next-router-segment-prefetch", "next-url", "x-nextjs-data",
  "x-prerender-revalidate", "x-prerender-revalidate-if-generated", "x-deployment-id",
];

export function publicDocumentPath(path: string) {
  return `${publicDocumentPrefix}${path}${publicDocumentSuffix}`;
}

export function publicDocumentRoute(path: string) {
  return publicStudyPaths.includes(path) || publicGuidePaths.some(guide => guide === path)
    || /^\/(?:word\/[a-z0-9.-]+|character\/[\u3400-\u9fff])$/.test(path);
}

// A rewrite whose asset is absent still gets the original canonical Worker path.
// Keep this before OpenNext middleware, which handles existing redirects and 404s.
export function restorePublicDocumentRequest(request: Request): Request | Response {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(`${publicDocumentPrefix}/`)) return request;
  if (url.search || !["GET", "HEAD"].includes(request.method)
    || keepWorkerHeaders.some(header => request.headers.has(header))
    || shouldBlockCrawler(request.headers.get("user-agent"))
    || !url.pathname.endsWith(publicDocumentSuffix)) {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  }
  const restoredPath = url.pathname.slice(publicDocumentPrefix.length, -publicDocumentSuffix.length);
  let decodedPath;
  try { decodedPath = decodeURIComponent(restoredPath); } catch { decodedPath = ""; }
  if (!publicDocumentRoute(decodedPath) && !decodedPath.startsWith("/word/") && !decodedPath.startsWith("/character/")) {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  }
  url.pathname = restoredPath;
  return new Request(url, request);
}
