const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createAudit } = require("../scripts/check-seo-links.cjs");
const page = '<head><link rel="canonical" href="https://hskkit.com/levels"></head>';
function check(content) {
  const audit = createAudit(new Set(["/levels", "/word/xue-xi", "/character/学"]), [/^\/word\/[^/]+$/]);
  audit.html("/levels", content, true);
  audit.finish();
}
test("internal URLs must resolve, including dynamic words and encoded characters", () => {
  check(page + '<a href="/word/xue-xi?utm_source=a">Learn</a><a href="/character/%E5%AD%A6">学</a>');
  for (const href of ["/word/missing", "/word/withdrawn-sample", "/word/hsk3.word.l7.5090.v1", "/broken"]) {
    assert.throws(() => check(page + `<a href="${href}">Go</a>`), /Missing target|Redirected link/);
  }
});
test("sitemap cannot contain private, duplicate-canonical or noindex pages", () => {
  assert.throws(() => check(page.replace("levels", "practice")), /Incorrect canonical/);
  assert.throws(() => check(page.replace("</head>", '<meta name="robots" content="noindex, follow"></head>')), /Noindex/);
  const audit = createAudit(new Set(["/login"]), []);
  audit.inspect("/login", "/sitemap-main.xml", true);
  assert.throws(() => audit.finish(), /Non-public/);
});

test("link audit requires the full manifest from this exact build, even after Worker compaction", () => {
  const { buildRoutes } = require("../scripts/check-seo-links.cjs");
  const routes = { "/character/学": {}, "/word/hsk2025.word.l1.0001.v1": {} };
  const read = file => {
    assert.equal(file, ".next/cache/public-word-prerender.json");
    return JSON.stringify({ build: "current", manifest: { routes } });
  };
  assert.deepEqual(buildRoutes(read, "current"), routes);
  assert.throws(() => buildRoutes(read, "previous"), /Stale full prerender/);
});
