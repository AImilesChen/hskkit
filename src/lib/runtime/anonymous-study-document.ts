import { legacyWordRedirect } from '../content/legacy-word-redirect.ts';
import { shouldBlockCrawler } from '../traffic/bot-guard.ts';
import { keepWorkerHeaders } from './public-page-delivery.ts';
import { bundledPracticeSlug, missingWordResponse } from './word-not-found.ts';

type Assets = { fetch(url: string): Promise<Response> };
const bypassHeaders = [...keepWorkerHeaders, 'if-none-match', 'if-modified-since', 'x-middleware-prefetch',
  'x-middleware-subrequest', 'x-nextjs-prerender', 'x-nextjs-postponed'];
const vary = 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Url';

// Runs after skew protection but before the adapter's middleware/cache lookup.
// Only exact guest documents are eligible. Never short-circuit a gameplay API.
export async function anonymousStudyDocument(request: Request, url: URL, assets: Assets | undefined,
  build: string, notFoundHtml: string): Promise<Response | undefined> {
  const path = url.pathname;
  if (request.method !== 'GET' || url.search || bypassHeaders.some(name => request.headers.has(name))
    || shouldBlockCrawler(request.headers.get('user-agent'))) return;

  // With neither identity cookie nor authorization these routes always redirect.
  if (path === '/start' || path === '/dashboard') {
    return new Response(null, { status: 307, headers: {
      location: '/login?returnTo=' + encodeURIComponent(path),
      'cache-control': 'private, no-cache, no-store, max-age=0, must-revalidate',
      vary,
    } });
  }
  if (!path.startsWith('/word/') || legacyWordRedirect(path)) return;
  const missing = missingWordResponse(request, notFoundHtml, true);
  if (missing) return missing;
  const practice = /^\/word\/([a-z0-9.-]{1,96})\/practice$/.exec(path);
  if (!practice || !assets || !bundledPracticeSlug(practice[1])) return;

  // Read the current build's existing immutable app cache. The original Flight
  // payload remains available via OpenNext. No new document or R2 key is needed.
  try {
    const file = await assets.fetch('http://assets.local/cdn-cgi/_next_cache/' + build + path + '.cache');
    if (file.status !== 200) { await file.body?.cancel(); return; }
    const page = await file.json() as { type?: string; html?: string; rsc?: string;
      meta?: { status?: number; headers?: Record<string, string> } };
    if (page.type !== 'app' || (page.meta?.status ?? 200) !== 200 || typeof page.html !== 'string'
      || !page.html.includes('</html>') || typeof page.rsc !== 'string' || !page.rsc) return;
    const headers = new Headers(page.meta?.headers);
    if (['set-cookie', 'location', 'x-nextjs-postponed', 'www-authenticate', 'content-encoding', 'content-range']
      .some(name => headers.has(name)) || /\b(?:private|no-store)\b/i.test(headers.get('cache-control') ?? '')) return;
    if (headers.has('content-type') && !headers.get('content-type')!.startsWith('text/html')) return;
    headers.delete('x-next-cache-tags');
    headers.delete('content-length');
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('vary', vary);
    if (!headers.has('cache-control')) headers.set('cache-control', 's-maxage=31536000, stale-while-revalidate=2592000');
    return new Response(page.html, { headers });
  } catch { return; } // The adapter still owns missing, invalid or unavailable assets.
}
