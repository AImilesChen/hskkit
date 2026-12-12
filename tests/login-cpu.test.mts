import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import robots from "../src/app/robots.ts";
import { encodeSignInReturnTo, signInReturnTo } from "../src/lib/account/sign-in.ts";
import { loginTemplateMatches, publicDocumentResponse, publicLoginToken } from "../src/lib/runtime/public-document-assets.ts";

const token = encodeSignInReturnTo("/today");
const query = (path: string) => "?returnTo=" + encodeSignInReturnTo(path);
const request = (q: string, init?: RequestInit) => new Request("https://hskkit.com/login" + q, init);
function rendered(t: string) {
  return '<a href="/api/v1/auth/google/start?returnTo=' + t + '">Continue</a>' +
    '<a href="/api/v1/auth/google/start?returnTo=' + t + '&amp;selectAccount=1">Switch</a>' +
    '<a href="/today">Guest</a><script>' + JSON.stringify([t, t, t, t]) + '</script>';
}
const sample = {
  status: 200, loginTemplate: true, html: rendered(token),
  headers: [["content-type", "text/html"], ["cache-control", "private, no-store"], ["etag", "old"], ["content-length", "500"]],
};
const assets = { async fetch(path: Request | string) {
  assert.equal(String(path), "http://assets.local/cdn-cgi/_hskkit_login/build/2.json");
  return Response.json(sample);
} };

test("Semrush rules are limited to verified SEO requests for login and preserve the private exclusions", () => {
  const rule = JSON.parse(readFileSync(new URL("../ops/cloudflare/semrush-login.json", import.meta.url), "utf8"));
  assert.equal(rule.action, "block");
  assert.equal(rule.expression, '(http.host eq "hskkit.com" and http.request.method in {"GET" "HEAD"} and http.request.uri.path in {"/login" "/login/"} and cf.verified_bot_category eq "Search Engine Optimization" and lower(http.user_agent) contains "semrushbot/")');
  const { rules, sitemap } = robots();
  const named = rules.find(r => r.userAgent === "SemrushBot");
  const general = rules.find(r => r.userAgent === "*");
  assert.deepEqual(general?.disallow, ["/admin/", "/api/", "/account/"]);
  assert.deepEqual(named?.disallow, ["/admin/", "/api/", "/account/", "/login"]);
  assert.equal(rules.find(r => r.userAgent === "MJ12bot")?.disallow, "/");
  assert.equal(sitemap, "https://hskkit.com/sitemap.xml");
});

test("both login links, guest destination and hydration data must agree in two independently rendered pages", () => {
  const today = rendered(token), review = rendered(encodeSignInReturnTo("/review"));
  assert.ok(loginTemplateMatches(today, review));
  assert.ok(!loginTemplateMatches(today, review + "different"));
  assert.ok(!loginTemplateMatches(today, review.replace("/today", "/placement")));
  assert.ok(!loginTemplateMatches(today.replace(token, "missing"), review));
  assert.ok(!loginTemplateMatches("same", "same"));
});

test("public documents use the original login with the exact safe destination on every request", async () => {
  for (const path of ["/", "/dictionary", "/levels", "/vocabulary/6", "/tools/chinese-tone-trainer",
    "/word/hsk2025.word.l1.0102.v1", "/word/hsk3.word.l4.0153.v1/practice", "/character/%E5%AD%A6"]) {
    const res = await publicDocumentResponse(request(query(path)), assets, "build");
    assert.ok(res, path);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text, rendered(encodeSignInReturnTo(path)));
    assert.equal(signInReturnTo(text.match(/returnTo=([\w.-]+)/)![1]), path);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    for (const h of ["etag", "set-cookie", "content-length"]) assert.equal(res.headers.get(h), null);
  }
});

test("special logins, noncanonical and unsafe return URLs bypass the new shortcut", async () => {
  const encoded = (path: string) => "?returnTo=v1." + Buffer.from(path).toString("base64url");
  for (const path of ["/start", "/account", "/login", "/admin", "/api/v1/learning", "/dictionary?q=private",
    "/dictionary#text", "/word/a/../../dictionary", "//outside.example", "https://outside.example/", "/word/%22%3E", "/character/%zz"]) {
    assert.equal(publicLoginToken(encoded(path)), undefined, path);
  }
  const q = query("/dictionary");
  let touched = 0;
  const never = { async fetch() { touched++; return Response.json(sample); } };
  for (const suffix of ["&returnTo=v1.Lw", "&error=google_failed", "&ref=someone", "&logout=success", "&deleted=success", "&selectAccount=1", "&_rsc=x", "%00", "=="]) {
    assert.equal(await publicDocumentResponse(request(q + suffix), never, "build"), undefined);
  }
  for (const key of ["authorization","cookie","rsc","next-action","next-url","next-router-prefetch","next-router-state-tree","range","if-none-match","if-modified-since","x-deployment-id","x-nextjs-data","x-prerender-revalidate"]) {
    assert.equal(await publicDocumentResponse(request(q, {headers:{[key]:"present"}}), never, "build"), undefined);
  }
  for (const method of ["HEAD", "POST"]) assert.equal(await publicDocumentResponse(request(q, {method}), never, "build"), undefined);
  assert.equal(touched, 0);
});

test("unverified, public, or incomplete snapshots fall back to the original renderer", async () => {
  for (const patch of [{loginTemplate:false}, {html:"broken"}, {headers:[["content-type","text/html"],["cache-control","public"]]},
    {headers:[...sample.headers,["set-cookie","x=1"]]}, {headers:[...sample.headers,["content-encoding","gzip"]]}]) {
    const bad = {async fetch(){return Response.json({...sample,...patch});}};
    assert.equal(await publicDocumentResponse(request(query("/dictionary")),bad,"build"),undefined);
  }
});
