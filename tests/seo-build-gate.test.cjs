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

test("bounded link deduplication releases prior documents without skipping late failures", () => {
  const { execFileSync } = require("node:child_process");
  execFileSync(process.execPath, ["--max-old-space-size=64", "-e", `
    const {createAudit} = require("./scripts/check-seo-links.cjs");
    const audit = createAudit(new Set(["/levels"]), []);
    const padding = "学".repeat(35000);
    for (let i = 0; i < 9000; i++) {
      audit.html("/levels", '<a href="/levels?source=' + i + '">Link</a>' + padding, false);
    }
    audit.finish();
    const assert = require("node:assert/strict");
    assert.equal(audit.links, 9000);
    audit.html("/levels", '<a href="/missing">Missing</a>', false);
    assert.throws(() => audit.finish(), /Missing target/);
  `], {cwd: require("node:path").resolve(__dirname, "..")});
});

test("dynamic AP and course practice GET handlers only accept actual papers", () => {
  const { sourceRoutes } = require("../scripts/check-seo-links.cjs");
  const { routes, dynamic } = sourceRoutes(require("node:path").resolve(__dirname, ".."));
  const audit = createAudit(routes, dynamic);
  for (const base of ["/ap-chinese-practice-test", ...[1,2,3,4].map(n => "/chinese-course-tests/chinese-" + n)]) {
    for (const form of ["a", "b", "c"]) audit.inspect(base + "/" + form + "/practice", base);
  }
  audit.finish();
  audit.inspect("/ap-chinese-practice-test/missing/practice", "/");
  assert.throws(() => audit.finish(), /Missing target/);
});
