import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundled = await build({
  entryPoints: ["src/app/api/v1/blog/media/[...key]/route.ts"],
  bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
  plugins: [{ name: "isolated-blog-media-bindings", setup(plugin) {
    const sources: Record<string, string> = {
      "@opennextjs/cloudflare": "export function getCloudflareContext(){return {env:globalThis.__blogMediaRouteTest.env}}",
      "@/lib/blog/repository": "export async function getBlogMedia(key,admin){const f=globalThis.__blogMediaRouteTest;f.reads.push({key,admin});return f.publicVisible||admin?f.object:undefined}",
      "@/lib/blog/access": "export async function requireBlogAdmin(){const f=globalThis.__blogMediaRouteTest;f.authCalls++;if(!f.admin)throw Error('AUTH_REQUIRED');return {account:{userId:'verified-admin'}}}",
    };
    plugin.onResolve({ filter: /^(?:@opennextjs\/cloudflare|@\/lib\/blog\/(?:repository|access))$/ }, args => ({ path: args.path, namespace: "bindings" }));
    plugin.onLoad({ filter: /.*/, namespace: "bindings" }, args => ({ contents: sources[args.path], loader: "js" }));
  } }],
});
const { GET } = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));
const imageKey = ["blog", "2026", "11", "a796dc2c-4440-495b-82b2-895572441bc5.jpg"];
function setup(admin = false, publicVisible = true) {
  const f = {
    admin, publicVisible, authCalls: 0, reads: [] as { key: string; admin: boolean }[], transforms: [] as unknown[],
    object: { body: new Uint8Array([1, 2, 3]), httpEtag: '"unchanged-etag"', writeHttpMetadata(h: Headers) { h.set("content-type", "image/jpeg"); } },
    env: { IMAGES: { input() { return { transform(options: unknown) { f.transforms.push(options); return { output(options: unknown) { f.transforms.push(options); return { response() { return new Response(new Uint8Array([7, 8, 9]), { headers: { "content-type": "image/webp" } }); } }; } }; } }; } } },
  };
  (globalThis as unknown as { __blogMediaRouteTest: typeof f }).__blogMediaRouteTest = f;
  return f;
}
const open = (headers?: HeadersInit) => GET(new Request("https://hskkit.com/api/v1/blog/media/" + imageKey.join("/") + "?w=640&q=75&tv=2", { headers }), { params: Promise.resolve({ key: imageKey }) }) as Promise<Response>;

test("anonymous published media skips account lookup and keeps the same transformation and cache headers", async () => {
  const f = setup(); const response = await open();
  assert.equal(response.status, 200); assert.equal(f.authCalls, 0);
  assert.deepEqual(f.reads, [{ key: imageKey.join("/"), admin: false }]);
  assert.deepEqual(f.transforms, [{ width: 640, fit: "scale-down", dpr: 1 }, { format: "image/webp", quality: 75 }]);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([7, 8, 9]));
  assert.equal(response.headers.get("etag"), '"unchanged-etag"');
  assert.equal(response.headers.get("cache-control"), "public, max-age=86400, s-maxage=31536000, immutable");
});

test("unpublished images stay inaccessible anonymously and to an unverified cookie holder", async () => {
  const f = setup(false, false);
  assert.equal((await open()).status, 404); assert.equal(f.authCalls, 0);
  assert.equal((await open({ cookie: "unverified=session" })).status, 404); assert.equal(f.authCalls, 1);
  assert.equal(f.transforms.length, 0); assert.ok(f.reads.every(read => !read.admin));
});

test("verified administrator previews retain original bytes and private no-store policy", async () => {
  const f = setup(true, false); const response = await open({ cookie: "verified=session" });
  assert.equal(f.authCalls, 1); assert.equal(response.status, 200);
  assert.deepEqual(f.reads, [{ key: imageKey.join("/"), admin: true }]);
  assert.equal(f.transforms.length, 0);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
