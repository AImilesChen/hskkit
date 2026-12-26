import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8");
const json = (path: string) => JSON.parse(read(path));
const catalog = json("src/lib/content/public-catalog-index.json");
const archive = json("src/lib/content/catalog.json");
const manifest = json("src/lib/content/seo-word-sitemap.json");
import { legacyWordRedirect, replacementId } from "../src/lib/content/legacy-word-redirect.ts";
import { buildDictionaryPractice, resolveDictionaryPractice } from "../src/lib/dictionary/p2-learning.ts";
import { getPublishedWordBySlug } from "../src/lib/dictionary/runtime-word.ts";

async function bundle(entry: string, stubUI = false) {
  const result = await build({
    entryPoints: [root + entry], bundle: true, write: false, platform: "node",
    format: "cjs", external: ["react", "next", "next/*"], metafile: true,
    plugins: [{
      name: "server-test",
      setup(builder) {
        builder.onResolve({ filter: /^server-only$/ }, () => ({ path: "empty", namespace: "stub" }));
        if (stubUI) builder.onResolve({ filter: /study-shell|word-practice-client/ }, () => ({ path: "ui", namespace: "stub" }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const StudyPage = () => null; export const WordPracticeClient = () => null;", loader: "js" }));
      },
    }],
  });
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return { exports: module.exports, inputs: Object.keys(result.metafile!.inputs), bytes: result.outputFiles[0].contents.length };
}

test("phased sitemap contains exactly the approved active HSK 1–3 words", () => {
  assert.equal(manifest.releaseId, catalog.releaseId);
  assert.deepEqual(manifest.levelBands, ["1", "2", "3"]);
  const expected = catalog.words.filter((row: string[]) => ["1", "2", "3"].includes(row[3])).map((row: string[]) => "/word/" + row[0]).sort();
  assert.equal(expected.length, 1000);
  assert.deepEqual(manifest.paths, expected);
  const assets = new Map(archive.contentAssets.map((asset: any) => [asset.id, asset]));
  for (const path of manifest.paths) {
    const asset: any = assets.get(path.split("/")[2]);
    assert.equal(asset.publish_status, "published");
    assert.equal(asset.qaStatus, "approved");
    assert.equal(asset.authorization.status, "authorized");
  }
});

test("real sitemap includes the new URLs once and excludes noindex level aliases", async () => {
  const { exports } = await bundle("src/app/site-map.ts");
  const entries = exports.default();
  const urls = entries.map((entry: {url: string}) => entry.url);
  assert.equal(new Set(urls).size, urls.length);
  for (const path of manifest.paths) assert.ok(urls.includes("https://hskkit.com" + path));
  for (const level of [8, 9]) assert.ok(!urls.includes("https://hskkit.com/vocabulary/" + level));
  for (const level of [1, 2, 3, 4, 5, 6, 7]) assert.ok(urls.includes("https://hskkit.com/vocabulary/" + level));
  assert.equal(exports.dynamic, "force-static");
});

test("the XML index partitions canonical public URLs without omissions or overlaps", async () => {
  const { exports } = await bundle("src/app/site-map.ts");
  const children = exports.sections.map((name: string) => "https://hskkit.com/sitemap-" + name + ".xml");
  const locations = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const index = await exports.sitemapResponse().text();
  assert.deepEqual(locations(index), children);
  const urls: string[] = [];
  for (const name of ["", ...exports.sections]) {
    const route = read("src/app/sitemap" + (name ? "-" + name : "") + ".xml/route.ts");
    assert.ok(route.includes('dynamic = "force-static"'));
    assert.ok(route.includes("return sitemapResponse(" + (name ? JSON.stringify(name) : "") + ")"));
    if (!name) continue;
    const response = exports.sitemapResponse(name);
    assert.match(response.headers.get("content-type"), /application\/xml/);
    const group = locations(await response.text());
    assert.ok(group.length > 0 && group.length < 50000);
    if (name === "words") assert.equal(group.length, 1013);
    if (name === "grammar") assert.equal(group.length, 22);
    if (name === "vocabulary") assert.equal(group.length, 7);
    for (const url of group) {
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://hskkit.com");
      assert.equal(parsed.search + parsed.hash, "");
      assert.doesNotMatch(parsed.pathname, /^\/(api|admin|account|login|today|review|checkout|dashboard|mock)(\/|$)|hsk3\.word|\/.+\/practice$/);
      assert.equal(exports.sectionOf(parsed.pathname), name);
    }
    urls.push(...group);
  }
  assert.deepEqual(urls.sort(), exports.default().map((entry: any) => new URL(entry.url).href).sort());
  assert.equal(new Set(urls).size, urls.length);
  console.log("Sitemap URLs:", urls.length);
});

test("canonical practice URLs identify the exercise, legacy fallback stays out of search", async () => {
  const { exports } = await bundle("src/app/word/[slug]/practice/page.tsx", true);
  for (const slug of ["hsk2025.word.l1.0001.v1", "hsk2025.word.l5.2293.v1", "xue-xi", "hsk3.word.l4.0672.v1"]) {
    const metadata = await exports.generateMetadata({ params: Promise.resolve({ slug }) });
    const target = slug === "xue-xi" ? "hsk2025.word.l1.0249.v1" : slug;
    assert.equal(metadata.alternates.canonical, "/word/" + target + "/practice");
    assert.equal(metadata.robots?.index === false, slug.startsWith("hsk3."));
  }
});

test("all old detail and practice routes have one verified replacement or no redirect", () => {
  const active = new Map(catalog.words.map((row: string[]) => [row[0], row]));
  const reviewed = new Map([["l1.0376","l4.1768"],["l4.0788","l5.3230"],["l3.0928","l5.3521"]]);
  const targets = new Set<string>();
  for (const asset of archive.contentAssets) {
    const id = asset.id;
    if (!id.startsWith("hsk3.word.")) continue;
    const target = replacementId(id);
    if (!target) continue;
    const row: any = active.get(target);
    assert.ok(row, id);
    assert.equal(asset.publish_status, "published");
    assert.equal(asset.qaStatus, "approved");
    assert.equal(asset.authorization.status, "authorized");
    assert.deepEqual([asset.payload.hanzi, asset.payload.pinyin], [row[4], row[6]]);
    if (asset.payload.meaning !== row[7]) {
      assert.equal(reviewed.get(id.split(".").slice(2, 4).join(".")), target.split(".").slice(2, 4).join("."));
    }
    assert.ok(!targets.has(target));
    targets.add(target);
    for (const tail of ["", "/practice"]) {
      const to = "/word/" + target + tail;
      assert.equal(legacyWordRedirect("/word/" + id + tail), to);
      assert.equal(legacyWordRedirect(to), undefined);
    }
  }
  assert.equal(targets.size, 5283);
  for (const path of ["/word/hsk3.word.l3.0124.v1/practice", "/word/withdrawn-sample",
    "/word/hsk3.word.l1.0000.v1", "/word/hsk3.word.l7.5090.v1/practice/foo", "/word/hsk3.word.l4.0672.v1"])
    assert.equal(legacyWordRedirect(path), undefined);
});

test("every prebuilt practice has a valid word and server-gradable exercises", async () => {
  const { exports } = await bundle("src/lib/dictionary/p2-server.ts");
  const slugs = json("src/lib/dictionary/word-prebuild-slugs.json");
  let retained = 0;
  for (const slug of slugs) {
    const result = await getPublishedWordBySlug(slug);
    assert.equal(result.status, "published", slug);
    const { current, candidates } = await exports.getDictionaryLearningContext(result.item.id, "practice");
    assert.equal(current.assetId, result.item.id);
    const exercises = buildDictionaryPractice(current, candidates);
    assert.ok(exercises.length >= 2, slug);
    if (!slug.startsWith("hsk3.")) continue;
    retained++;
    for (const item of exercises) {
      assert.equal(resolveDictionaryPractice(current, candidates, item.mode, item.correctAnswer).id, item.id);
    }
  }
  assert.equal(retained, 3583);
});

test("real middleware preserves query parameters and existing pages while redirecting known 404s", async () => {
  const { NextRequest } = createRequire(import.meta.url)("next/server");
  const { exports, inputs, bytes } = await bundle("src/middleware.ts");
  const from = "/word/hsk3.word.l6.0205.v1";
  const response = exports.middleware(new NextRequest("https://hskkit.com" + from + "?from=dictionary"));
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://hskkit.com" + legacyWordRedirect(from) + "?from=dictionary");
  for (const path of ["/word/hsk2025.word.l1.0001.v1", "/word/hsk3.word.l2.0371.v1?from=saved", "/word/hsk3.word.l2.0371.v1?dailyItemId=test", "/word/hsk3.word.l2.0371.v1?dailySessionId=123", "/word/unknown", "/word/hsk3.word.l3.0124.v1/practice"]) {
    assert.equal(exports.middleware(new NextRequest("https://hskkit.com" + path)).headers.get("location"), null);
  }
  assert.equal(exports.middleware(new NextRequest("https://hskkit.com/character/%E6%92%A4")).status, 410);
  assert.ok(inputs.every((path) => !/public-catalog-index|runtime-content-index|\/catalog.json/.test(path)));
  assert.ok(bytes < 40_000, "redirect lookup must stay small and avoid loading the catalog");
});

test("word and character recommendations, grammar and reading links resolve in the same release", async () => {
  const { characterLink } = await import("../src/lib/dictionary/character-link.ts");
  const { getPublishedCharacterByHanzi } = await import("../src/lib/dictionary/runtime-character.ts");
  const { exports: content } = await bundle("src/lib/dictionary/word-detail-content.ts");
  const { exports: maps } = await bundle("src/app/site-map.ts");
  const listed = new Set(maps.default().map((row: any) => new URL(row.url).pathname));
  const words = new Set<string>(json("src/lib/dictionary/word-prebuild-slugs.json"));
  const characters = new Set<string>(json("src/lib/dictionary/character-prebuild-slugs.json"));
  let links = 0;
  function checkCharacter(hanzi: string) {
    const link = characterLink(hanzi);
    assert.ok(characters.has(hanzi));
    if (hanzi === "撤") assert.equal(new URL(link, "https://hskkit.com").searchParams.get("q"), hanzi);
    else assert.equal(decodeURIComponent(link), "/character/" + hanzi);
    links++;
  }
  for (const hanzi of characters) {
    const result = await getPublishedCharacterByHanzi(hanzi);
    assert.equal(result.status, "published", hanzi);
    for (const row of result.item.wordsContainingCharacter) {
      assert.ok(words.has(row.id), row.id);
      links++;
    }
    for (const item of [...result.item.sameRadical, ...result.item.samePinyin]) checkCharacter(item.hanzi);
  }
  for (const slug of words) {
    const result = await getPublishedWordBySlug(slug);
    assert.equal(result.status, "published", slug);
    const detail = content.wordDetailContent(result.item);
    for (const character of detail.characters) checkCharacter(character.hanzi);
    for (const word of [...detail.related, ...detail.containing.flatMap((group: any) => group.words)]) {
      assert.ok(words.has(word.id), word.id);
      links++;
    }
    for (const lesson of detail.grammar) {
      assert.ok(listed.has("/grammar/" + lesson.slug), lesson.slug);
      links++;
    }
    for (const lesson of detail.readings) {
      assert.ok(listed.has("/reading/" + lesson.slug), lesson.slug);
      links++;
    }
  }
  console.log("Checked internal recommendations:", links);
});
