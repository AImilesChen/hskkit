import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import * as policy from "../src/lib/account/access-policy.ts";
import { FREE_CAPABILITIES } from "../src/lib/commercial/capabilities.ts";
import * as domain from "../src/lib/learning/domain.ts";
import * as progress from "../src/lib/learning/progress.ts";
import * as progressIndex from "../src/lib/learning/progress-index.ts";
import * as projection from "../src/lib/learning/projection.ts";
import * as todayPlan from "../src/lib/learning/today-plan.ts";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../src/app/api/v1/learning/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

// Exercise the actual route with in-memory storage and a fixed calendar day.
function fixture() {
  const calls: string[] = [];
  const context = { guest: "", account: undefined as undefined | { userId: string; status: string; timezone: string } };
  const day = "2026-12-11";
  const word = { assetId: "word-a", contentId: "word:word-a", contentVersion: "v1", level: 1,
    levelBand: "1", hanzi: "爱", traditional: "愛", pinyin: "ài", meaning: "love" };
  const state = domain.addWordToReview(domain.emptyLearningState(), { word, observedAt: "2020-01-01T00:00:00Z" });
  state.savedWordIds = ["word-a"];
  state.recentDictionarySearches = [{ query: "学习", searchedAt: day + "T10:00:00Z" }];
  const deps: Record<string, unknown> = {
    "node:crypto": require("node:crypto"),
    "next/server": require("next/server"),
    "next/headers": { cookies: async () => ({ get: () => ({ value: context.guest }) }) },
    "@/lib/d1/user-protection": { withUserD1ReadProtection: (run: () => unknown) => run() },
    "account/identity": { GUEST_COOKIE: "hskkit_guest", requestIdentity: async () => context },
    "account/access-policy": policy,
    "account/audit-storage": { recordPolicyAudit: () => calls.push("audit") },
    "account/domain": { computeSessionStreak: () => 0 },
    "learning/domain": domain,
    "learning/progress": { ...progress, learningLocalDay: () => day },
    "learning/progress-index": progressIndex,
    "learning/projection": projection,
    "learning/today-plan": todayPlan,
    "learning/today-content": {
      todayWordHistory: () => ({}),
      selectTodayContent: () => { calls.push("plan"); return { status: "empty", startLevel: 1, releaseId: "test" }; },
      todayContentByAssetId: () => undefined,
    },
    "learning/storage": {
      loadState: (id: string) => { calls.push("read:" + id); return { state, revision: 12 }; },
      usageSnapshot: () => { calls.push("usage"); return {}; },
    },
    "commercial/storage": { resolveCapabilities: () => { calls.push("access"); return FREE_CAPABILITIES; } },
    "dictionary/p2-server": { getDictionaryWordsByIds: () => { calls.push("words"); return []; } },
    "learning/review-content-resolver": { createReviewContentResolver: () => ({ snapshot: () => undefined }) },
    "learning/review-session": { reviewLevelControl: () => ({}) },
    "learning/grammar-progress": { grammarProgressSnapshot: () => { calls.push("grammar"); return {}; } },
    "topics/catalog": { learningTopics: [] },
  };
  const route = {} as { GET: (request: unknown) => Promise<Response>; POST: (request: unknown) => Promise<Response> };
  new Function("require", "exports", compiled)((name: string) => deps[name.replace("../../../../lib/", "")] ?? {}, route);
  const get = (view = "") => route.GET({ nextUrl: new URL("https://hskkit.com/api/v1/learning?view=" + view) });
  return { get, route, context, calls, state, day };
}

test("dictionary history keeps the guest queue while skipping all planning, usage and word reads", async () => {
  const { get, context, calls, state } = fixture();
  const first = await get("dictionary-history");
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  const cookie = first.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  context.guest = cookie.match(/hskkit_guest=([^;]+)/)![1];
  const history = await first.json();
  assert.deepEqual(calls, ["read:" + context.guest]);
  assert.deepEqual(history, { recentDictionarySearches: state.recentDictionarySearches, revision: 12, queueBinding: history.queueBinding });
  assert.ok(history.queueBinding);
  const next = await get("dictionary-word");
  assert.equal(next.headers.has("set-cookie"), false);
  assert.equal((await next.json()).queueBinding, history.queueBinding);
});

test("word actions use the same Today identifiers, progress and revision as the full view", async () => {
  const { get, calls, context, state, day } = fixture();
  context.account = { userId: "reader", status: "active", timezone: "America/Los_Angeles" };
  const built = domain.buildDailySession(state, { ownerId: "user:reader", localDay: day, ruleVersion: "today-v8", now: day + "T01:00:00Z" });
  state.dailySessions = domain.addWordToToday(built.state, { sessionId: built.session.id, assetId: "word-b",
    contentId: "word:word-b", contentVersion: "1", title: "八", href: "/word/word-b" }).dailySessions;
  const res = await get("dictionary-word");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.has("set-cookie"), false);
  assert.deepEqual(calls, ["read:user:reader", "access", "plan"]);
  const word = await res.json();
  const full = await (await get()).json();
  assert.ok(calls.includes("usage") && calls.includes("words") && calls.includes("grammar"));
  assert.equal(word.dictionaryProgress["word-a"].review, "due");
  assert.equal(word.dictionaryProgress["word-b"].today, "pending");
  assert.equal(word.session.id, built.session.id);
  assert.deepEqual(word, {
    session: { id: full.session.id, items: full.session.items.map(({ id }: { id: string }) => ({ id })) },
    savedWordIds: full.savedWordIds, dictionaryProgress: full.dictionaryProgress,
    revision: full.revision, queueBinding: full.queueBinding,
  });
});

test("both compact views reject revoked accounts and queue changes still block writes", async () => {
  const { get, calls, context, route } = fixture();
  context.account = { userId: "blocked", status: "revoked", timezone: "UTC" };
  for (const view of ["dictionary-history", "dictionary-word"]) assert.equal((await get(view)).status, 403);
  assert.deepEqual(calls, ["audit", "audit"]);
  context.account = undefined;
  context.guest = "first";
  const { queueBinding, revision } = await (await get("dictionary-history")).json();
  context.guest = "second";
  const result = await route.POST({ text: async () => JSON.stringify({ action: "dictionary_search", queueBinding, clientRevision: revision }) });
  assert.equal(result.status, 409);
  assert.equal((await result.json()).error, "IDENTITY_CHANGED");
});
