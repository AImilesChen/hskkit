import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { publicBlogCandidate, publicBlogResponse } from "../src/lib/runtime/public-blog-response.ts";

const request = (path = "/blog", init?: RequestInit) => new Request("https://hskkit.com" + path, { headers: { accept: "text/html" }, ...init });
const imageKey = "blog/2026/11/a796dc2c-4440-495b-82b2-895572441bc5.jpg";
const imagePath = "/api/v1/blog/media/" + imageKey + "?w=640&q=75&tv=2";
function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE blog_posts(id TEXT PRIMARY KEY,slug TEXT,status TEXT,published_at TEXT,updated_at TEXT,published_version_number INTEGER); CREATE TABLE blog_post_versions(post_id TEXT,version_number INTEGER,snapshot_json TEXT);");
  let queries = 0;
  const database = { prepare(query: string) { return { bind(...args: unknown[]) { return { async all<T>() { queries++; return { results: sql.prepare(query).all(...args as never[]) as T[] }; } }; } }; } };
  function publish(id = "p1", version = 1, title = "Published title", when = "2020-01-01T00:00:00.000Z") {
    sql.prepare("INSERT OR REPLACE INTO blog_posts VALUES(?,?,'published',?,?,?)").run(id, "guide-" + id, when, "2026-01-01T00:00:00.000Z", version);
    sql.prepare("INSERT OR REPLACE INTO blog_post_versions VALUES(?,?,?)").run(id, version, JSON.stringify({ title, featuredImageKey: imageKey, contentMarkdown: "Public article" }));
  }
  const values = new Map<string, Response>();
  const cache = {
    async match(key: Request) { return values.get(key.url)?.clone(); },
    async put(key: Request, response: Response) { values.set(key.url, new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers })); },
  };
  let renders = 0;
  const render = async () => {
    renders++;
    const rows = sql.prepare("SELECT v.snapshot_json FROM blog_posts p JOIN blog_post_versions v ON v.post_id=p.id AND v.version_number=p.published_version_number WHERE p.status='published' AND p.published_at<=? ORDER BY p.id").all(new Date().toISOString()) as { snapshot_json: string }[];
    return new Response(rows.map(r => JSON.parse(r.snapshot_json).title).join(" / "), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-cache, no-store, max-age=0, must-revalidate", vary: "RSC, Next-Router-State-Tree, Accept-Encoding" } });
  };
  return { sql, database, cache, values, publish, render, get renders() { return renders; }, get queries() { return queries; } };
}

test("only bounded public list and image URLs are eligible; searches and special forms retain Next", () => {
  assert.equal(publicBlogCandidate(request())?.kind, "index");
  assert.equal(publicBlogCandidate(request("/blog?category=Vocabulary&sort=oldest&page=20"))?.kind, "index");
  assert.equal(publicBlogCandidate(request(imagePath))?.kind, "media");
  for (const path of ["/blog?q=review", "/blog?preview=1", "/blog?category=unknown", "/blog?page=21", "/blog?page=1&page=2", "/blog?sort=title&x=1", "/blog/guide-p1", "/admin/blog", imagePath + "&q=75", imagePath.replace("640", "9999"), imagePath + "&private=1", imagePath.replace("75", "85"), "/api/v1/blog/media/blog/../../private.png"]) {
    assert.equal(publicBlogCandidate(request(path)), undefined, path);
  }
  for (const name of ["cookie", "authorization", "rsc", "next-action", "next-router-state-tree", "next-router-prefetch", "next-url", "range", "if-none-match", "if-modified-since", "x-prerender-revalidate", "x-nextjs-data"]) {
    assert.equal(publicBlogCandidate(request("/blog", { headers: { accept: "text/html", [name]: "x" } })), undefined, name);
  }
  for (const method of ["HEAD", "POST", "PATCH"]) assert.equal(publicBlogCandidate(request("/blog", { method })), undefined);
  assert.equal(publicBlogCandidate(request("/blog", { headers: { accept: "application/json" } })), undefined);
  assert.equal(publicBlogCandidate(request("/blog", { headers: { accept: "text/html", "cache-control": "no-store" } })), undefined);
});

test("repeat visits reuse exact response bytes and original browser cache policy, checking only version stamps", async () => {
  const f = fixture(); f.publish();
  const original = await f.render();
  const first = await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build-a", async () => original.clone(), f.cache);
  const hit = await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build-a", () => { throw Error("Next must not run on a hit"); }, f.cache);
  assert.equal(await first!.text(), "Published title");
  assert.equal(await hit!.text(), "Published title");
  assert.equal(hit!.headers.get("cache-control"), original.headers.get("cache-control"));
  assert.equal(hit!.headers.get("x-hskkit-blog-original-cache-control"), null);
  assert.equal(f.values.size, 1); assert.equal(f.queries, 3);
});

test("republish, withdrawal and an unpublished edit cannot serve an obsolete or private snapshot", async () => {
  const f = fixture(); f.publish();
  const open = () => publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", f.render, f.cache);
  assert.equal(await (await open())!.text(), "Published title");
  f.sql.prepare("INSERT INTO blog_post_versions VALUES('p1',2,?)").run(JSON.stringify({ title: "PRIVATE DRAFT", featuredImageKey: imageKey }));
  f.sql.exec("UPDATE blog_posts SET updated_at='2026-02-01T00:00:00.000Z'");
  assert.equal(await (await open())!.text(), "Published title");
  f.sql.exec("UPDATE blog_posts SET published_version_number=2");
  assert.equal(await (await open())!.text(), "PRIVATE DRAFT"); // Now explicitly published.
  f.sql.exec("UPDATE blog_posts SET status='withdrawn'");
  assert.equal(await (await open())!.text(), "");
  assert.equal(f.renders, 4);
});

test("scheduled publication becomes visible without waiting for the edge TTL", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T00:00:00.000Z") });
  const f = fixture(); f.publish("scheduled", 1, "Scheduled article", "2026-12-01T01:00:00.000Z");
  const open = () => publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", f.render, f.cache);
  assert.equal(await (await open())!.text(), "");
  t.mock.timers.setTime(new Date("2026-12-01T01:00:00.000Z").getTime());
  assert.equal(await (await open())!.text(), "Scheduled article");
});

test("published images reuse original encoded bytes; shared and withdrawn references are checked before each hit", async () => {
  const f = fixture(); f.publish(); f.publish("p2");
  const bytes = new Uint8Array([82, 73, 70, 70, 0, 7, 9]); let transforms = 0;
  const render = async () => { transforms++; return new Response(bytes, { headers: { "content-type": "image/webp", "cache-control": "public, max-age=86400, s-maxage=31536000, immutable", etag: '"original"' } }); };
  const open = () => publicBlogResponse(request(imagePath), { LEARNING_DB: f.database }, "build", render, f.cache);
  assert.deepEqual(new Uint8Array(await (await open())!.arrayBuffer()), bytes);
  assert.deepEqual(new Uint8Array(await (await open())!.arrayBuffer()), bytes); assert.equal(transforms, 1);
  f.sql.exec("UPDATE blog_posts SET status='withdrawn' WHERE id='p1'");
  assert.equal((await open())!.status, 200); assert.equal(transforms, 2);
  f.sql.exec("UPDATE blog_posts SET status='withdrawn'");
  assert.equal(await open(), undefined); assert.equal(transforms, 2);
});

test("category, sort, page, image width and deployment versions do not share cached bodies", async () => {
  const f = fixture(); f.publish();
  for (const path of ["/blog", "/blog?category=Grammar", "/blog?sort=title", "/blog?page=2"]) {
    const result = await publicBlogResponse(request(path), { LEARNING_DB: f.database }, "build", async () => new Response(path, { headers: { "content-type": "text/html" } }), f.cache);
    assert.equal(await result!.text(), path);
  }
  const result = await publicBlogResponse(request(), { LEARNING_DB: f.database }, "another-build", async () => new Response("another-build", { headers: { "content-type": "text/html" } }), f.cache);
  assert.equal(await result!.text(), "another-build"); assert.equal(f.values.size, 5);
});

test("errors, redirects, Set-Cookie and unaccounted Vary responses never enter the cache", async () => {
  for (const response of [new Response("failed", { status: 500 }), new Response("missing", { status: 404 }), new Response(null, { status: 307, headers: { location: "/login" } }), new Response("private", { headers: { "content-type": "text/html", "set-cookie": "session=private" } }), new Response("private", { headers: { "content-type": "text/html", vary: "Cookie" } })]) {
    const f = fixture(); f.publish();
    const result = await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", async () => response, f.cache);
    assert.equal(result!.status, response.status); assert.equal(f.values.size, 0);
  }
});

test("cache failures fall back safely and a publication racing rendering is not stored", async () => {
  const f = fixture(); f.publish(); let rendered = 0;
  const badRead = { ...f.cache, async match() { throw Error("Cache unavailable"); } };
  assert.equal(await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", async () => { rendered++; return f.render(); }, badRead), undefined);
  assert.equal(rendered, 0);
  const badWrite = { ...f.cache, async put() { throw Error("Write unavailable"); } };
  assert.equal(await (await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", f.render, badWrite))!.text(), "Published title");
  const raced = await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", async () => { const r = await f.render(); f.sql.exec("UPDATE blog_posts SET status='withdrawn'"); return r; }, f.cache);
  assert.equal(await raced!.text(), "Published title"); assert.equal(f.values.size, 0);
  assert.equal(await (await publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", f.render, f.cache))!.text(), "");
});

test("simultaneous misses share one render without consuming each other's response body", async () => {
  const f = fixture(); f.publish(); let renders = 0;
  let release!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; });
  const render = async () => { renders++; await barrier; return f.render(); };
  const calls = [1, 2, 3].map(() => publicBlogResponse(request(), { LEARNING_DB: f.database }, "build", render, f.cache));
  await new Promise(resolve => setTimeout(resolve, 20)); release();
  const results = await Promise.all(calls);
  assert.deepEqual(await Promise.all(results.map(r => r!.text())), ["Published title", "Published title", "Published title"]);
  assert.equal(renders, 1);
});
