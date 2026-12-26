// Inspect the built HTML and XML, offline. Never crawl production or use account data.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { legacyWordRedirect } = require("../src/lib/content/legacy-word-redirect.ts");
const { wordBuildRoutes } = require("./word-build-routes.cjs");

const origin = "https://hskkit.com";
function localPath(href, from) {
  const url = new URL(href.replaceAll("&amp;", "&"), origin + from);
  if (url.origin !== origin) return;
  return decodeURIComponent(url.pathname).replace(/\/$/, "") || "/";
}

function createAudit(routes, dynamic) {
  const errors = new Set();
  // V8 can keep an entire HTML document alive via a captured substring.
  // Keep only copied route bytes and bound the deduplication window.
  const checked = new Set();
  let links = 0;
  const report = message => {
    if (errors.size < 25) errors.add(message);
  };
  const redirects = new Set(["/hsk-levels", "/hsk-level-test", "/new-hsk-3-0"]);
  function inspect(route, from, sitemap = false) {
    if (redirects.has(route) || /^\/hsk-[1-6]-vocabulary$/.test(route) || legacyWordRedirect(route)) {
      report(`Redirected link: ${route} from ${from}`);
    } else if (route === "/word/withdrawn-sample" || route === "/character/撤"
      || (!routes.has(route) && (/^\/(word|character)\//.test(route) || !dynamic.some(pattern => pattern.test(route))))) {
      report(`Missing target: ${route} from ${from}`);
    }
    if (sitemap && /^\/(?:api|login|account|checkout|dashboard|admin|today|review|mock|exports)(?:\/|$)/.test(route))
      report(`Non-public sitemap URL: ${route}`);
  }
  function html(from, text, listed) {
    if (listed) {
      const head = text.split("</head>", 1)[0];
      const canonical = [...head.matchAll(/<link\b[^>]*\brel="canonical"[^>]*>/gi)];
      const href = canonical[0]?.[0].match(/\bhref="([^"]+)"/i)?.[1];
      if (canonical.length !== 1 || !href || (!href.startsWith(origin + "/") && href !== origin)
        || localPath(href, from) !== from || /[?#]/.test(href)) report(`Incorrect canonical: ${from} -> ${href}`);
      if (/<meta\b[^>]*name="(?:robots|googlebot)"[^>]*noindex/i.test(head)) report("Noindex in sitemap: " + from);
    }
    for (const match of text.matchAll(/<a\s[^>]*?\bhref="([^"]+)"/gi)) {
      const href = match[1];
      if (href.startsWith("#")) continue;
      links++;
      if (checked.has(href)) continue;
      const target = localPath(href, from);
      if (!target || /^\/(?:api|_next)\//.test(target)) continue;
      if (href.startsWith("/") && href.length < 2048) {
        if (checked.size >= 4096) checked.clear();
        checked.add(Buffer.from(href, "utf8").toString("utf8"));
      }
      inspect(target, from);
    }
  }
  function finish() {
    assert.equal(errors.size, 0, [...errors].slice(0, 25).join("\n"));
  }
  return { inspect, html, finish, get links() { return links; } };
}

// The deploy build removes prebuilt word and character entries from the Worker
// manifest. Check the complete immutable snapshot produced before compaction.
function buildRoutes(read, build) {
  const proof = JSON.parse(read(".next/cache/public-word-prerender.json"));
  assert.equal(proof.build, build, "Stale full prerender manifest");
  return proof.manifest.routes;
}

function sourceRoutes(root) {
  const routes = new Set();
  const dynamic = [];
  for (const file of fs.readdirSync(path.join(root, "src/app"), { recursive: true })) {
    const normalized = "/" + file.replaceAll("\\", "/");
    // Paper practice is served by [form]/practice/route.ts, not page.tsx.
    const suffix = /\/(?:page\.tsx|route\.ts)$/;
    if (!suffix.test(normalized)) continue;
    const route = normalized.replace(/\/\([^/]+\)/g, "").replace(suffix, "") || "/";
    if (route.includes("[")) {
      const pattern = route.split("/").map(segment => {
        if (segment === "[form]" && /^\/(?:ap-chinese-practice-test|chinese-course-tests)\//.test(route)) return "[abc]";
        if (/^\[[^/]+\]$/.test(segment)) return "[^/]+";
        return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }).join("/");
      dynamic.push(new RegExp("^" + pattern + "$"));
    } else routes.add(route);
  }
  return { routes, dynamic };
}

function run(root) {
  const read = file => fs.readFileSync(path.join(root, file), "utf8");
  const app = ".next/server/app";
  const build = read(".next/BUILD_ID").trim();
  const { routes, dynamic } = sourceRoutes(root);
  for (const file of fs.readdirSync(path.join(root, "public"), {recursive:true})) {
    routes.add("/" + file.replaceAll("\\", "/"));
  }
  const built = buildRoutes(read, build);
  for (const route of Object.keys(built)) routes.add(decodeURIComponent(route));
  const audit = createAudit(routes, dynamic);
  const listed = new Set();
  const locs = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => {
    const url = new URL(match[1]);
    assert.equal(url.origin, origin);
    assert.equal(url.search + url.hash, "");
    return decodeURIComponent(url.pathname);
  });
  const index = read(app + "/sitemap.xml.body");
  assert.match(index, /<sitemapindex /);
  const children = locs(index);
  assert.equal(new Set(children).size, 8);
  for (const child of children) {
    assert.match(child, /^\/sitemap-[a-z-]+\.xml$/);
    const xml = read(app + child + ".body");
    assert.match(xml, /<urlset /);
    const locations = locs(xml);
    assert.ok(locations.length > 0 && locations.length <= 50000);
    for (const route of locations) {
      assert.ok(!listed.has(route), "Duplicate sitemap URL: " + route);
      listed.add(route);
      audit.inspect(route, child, true);
    }
  }

  const words = new Set(wordBuildRoutes(root).entries.map(entry => entry.route).filter(route => !legacyWordRedirect(route)));
  for (const route of listed) {
    if (route.startsWith("/word/")) assert.ok(words.has(route), "Missing sitemap word " + route);
    if (route.startsWith("/character/")) assert.ok(routes.has(route), "Missing sitemap character " + route);
  }
  let pages = 0;
  for (const key of Object.keys(built)) {
    const route = decodeURIComponent(key);
    if (route.startsWith("/_") || legacyWordRedirect(route) || route === "/character/撤") continue;
    const file = route === "/" ? "/index" : route;
    const source = app + file + ".html";
    let html;
    if (fs.existsSync(path.join(root, source))) html = read(source);
    else {
      const cache = ".open-next/cache/" + build + file + ".cache";
      if (fs.existsSync(path.join(root, cache))) html = JSON.parse(read(cache)).html;
    }
    if (typeof html !== "string") continue;
    audit.html(route, html, listed.has(route));
    words.delete(route);
    pages++;
  }
  assert.equal(words.size, 0, "Missing public word HTML: " + [...words].slice(0,5).join(", "));
  audit.finish();
  console.log({ pages, sitemap: listed.size, linksScanned: audit.links });
}

module.exports = { createAudit, buildRoutes, sourceRoutes };
if (require.main === module) run(process.cwd());
