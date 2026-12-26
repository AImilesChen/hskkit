import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import catalog from "../src/lib/content/public-catalog-index.json" with { type: "json" };
import { getPublishedWordBySlug } from "../src/lib/dictionary/runtime-word.ts";
import { wordSearchMetadata } from "../src/lib/dictionary/word-study.ts";
import { articlePresentation, blogLearningActions, recommendedBlogLearningAction } from "../src/lib/blog/learning-actions.ts";
import { markdownToSafeHtml } from "../src/lib/blog/domain.ts";
import { collectGa4, collectSearchConsole, queryGroup } from "../src/lib/admin/analytics-providers.ts";
import { readOutcomes } from "../src/lib/admin/analytics-storage.ts";
import { consumeSignup, MEASUREMENT_ID, recordStorePayment, trackConversion } from "../src/lib/google-analytics.ts";
import { GOOGLE_ANALYTICS_CONSENT_KEY } from "../src/lib/clarity.ts";

test("search and learning links reuse published articles and four original slots", () => {
  for (const [slug, target] of [
    ["hsk-handwriting-paper-computer-guide", "/tools/chinese-character-practice-sheet-generator"],
    ["hsk-results-not-showing", "https://www.chinesetest.cn/"],
    ["chinese-tones-guide", "/tools/chinese-tone-trainer"],
  ]) {
    const original = { slug, title: "Headline", excerpt: "Old" };
    const post = articlePresentation(original);
    assert.equal(post.title, original.title);
    assert.notEqual(post.searchTitle, original.title);
    assert.notEqual(post.excerpt, "Old");
    const actions = blogLearningActions(1, slug);
    assert.equal(actions[2].emphasis, "primary");
    assert.equal(new Set(actions.map(action => action.href)).size, 4);
    assert.equal(actions.filter(action => action.emphasis === "primary").length, 1);
    assert.equal(recommendedBlogLearningAction(1, slug).href, target);
  }
  assert.equal(blogLearningActions(9, "unrelated")[0].href, "/vocabulary/7");
  assert.equal(recommendedBlogLearningAction(2, "unrelated").href, "/review");
  const html = markdownToSafeHtml("[Score](https://kw.chinesetest.cn/goquery.do?style=current&styleOpt=1) [bad](javascript:alert)");
  assert.match(html, /current&amp;styleOpt=1/);
  assert.doesNotMatch(html, /&amp;amp;|href="javascript/);
});

test("published entries keep their example while disambiguating long-tail queries", async () => {
  for (const [ordinal, expected] of [[3521, "Chinese nation"], [498, "嘴"], [995, "最"], [3595, "罪"], [5400, "醉"]] as const) {
    const word = await getPublishedWordBySlug(catalog.words[ordinal - 1][0]);
    assert.equal(word.status, "published");
    const meta = wordSearchMetadata(word.item);
    assert.ok(meta.description.includes(expected) && meta.description.includes(word.item.examples[0].hanzi));
    assert.ok(meta.description.length <= 160);
  }
});

test("GSC separates operators, never subtracts anonymous traffic or invents missing pages", async () => {
  assert.equal(queryGroup("test SITE: hskkit.com"), "site");
  assert.equal(queryGroup("HSK Kit"), "brand");
  assert.equal(queryGroup("mandarin tones"), "generic");
  const row = (keys: string[], impressions = 100, position = 8) => ({ keys, impressions, position, ctr: 0, clicks: 0 });
  let filters = 0;
  const result = await collectSearchConsole("sc-domain:hskkit.com", "fixture", 7, new Date("2026-11-27T01:00:00Z"), async (_, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.dimensionFilterGroups) {
      filters++;
      const conditions = body.dimensionFilterGroups[0].filters;
      assert.ok(conditions.every((f: {dimension:string}) => f.dimension === "query"));
      if (conditions[0].operator === "includingRegex") return new Response("", {status: 503});
      return Response.json({rows: [row([], 42)]});
    }
    const rows = body.dimensions.length === 2 ? [
      row(["site:x.org", "/"]), row(["hskkit", "/"]), row(["zui", "/word/zui?ignore=true"]),
      row(["mandarin tones", "/tools/chinese-tone-trainer"], 51, 13.9), row(["tiny", "/levels"], 19),
    ] : body.dimensions[0] === "page" ? (body.startDate === "2026-11-17" ?
      [row(["/levels"], 45)] : [row(["/absent"]), row(["/levels"])]) : [row([], 1030)];
    return Response.json({ rows });
  });
  assert.equal(filters, 3);
  assert.equal(result.totals.impressions, 1030);
  assert.equal(result.segments?.generic?.impressions, 42);
  assert.equal(result.segments?.site, undefined);
  assert.deepEqual(result.opportunities?.lowCtr.map(r=>r.page), ["/word/zui"]);
  assert.deepEqual(result.opportunities?.nearTop.map(r=>r.query), ["mandarin tones"]);
  assert.deepEqual(result.declines, [{page:"/levels", before:100, after:45}]);
});

test("GA4 only attributes organic events to public landing paths, preserving missing data", async () => {
  for (const failed of [true, false]) {
    const report = await collectGa4("123","fixture",28,new Date(),async (_, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.dimensions[0]?.name !== "landingPage" || !body.dimensionFilter) return Response.json({});
      const row = (path:string, value:number, event?:string) => ({dimensionValues:[{value:path},{value:event}],metricValues:[{value:String(value)}]});
      if (body.dimensions[1]?.name === "eventName") {
        const expressions = body.dimensionFilter.andGroup.expressions;
        assert.equal(expressions[0].filter.stringFilter.value, "Organic Search");
        assert.ok(expressions[1].filter.inListFilter.values.includes("sign_up"));
        return failed ? new Response("",{status:500}) : Response.json({rows:[
          row("/levels",4,"save_word"), row("/levels",2,"word_practice_answered"), row("/levels",1,"sign_up"),
          row("/levels",5,"unknown"), row("/levels",3,"blog_learning_action"), row("/levels",2,"begin_checkout"), row("/levels",1,"store_payment_confirmed")
        ]});
      }
      return Response.json({rows:[row("/levels?token=private",20),row("/account",4),row("/checkout/success",1)]});
    });
    assert.equal(report.organic?.eventsAvailable,!failed);
    assert.doesNotMatch(JSON.stringify(report), /private|checkout\/success|account/);
    if (!failed) assert.deepEqual(report.organic?.rows,[{page:"/levels",sessions:20,referrals:3,learning:6,registrations:1,checkouts:2,payments:1}]);
  }
});

test("UTC site totals exclude tests, unpaid and fully refunded orders and include last day", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE accounts(created_at TEXT);
      INSERT INTO accounts VALUES('2026-12-24T23:59:59.999Z'),('2026-12-25T00:00:00.000Z');
      CREATE TABLE digital_product_orders(stripe_livemode INTEGER,status TEXT,amount_cents INTEGER,paid_at TEXT);
      INSERT INTO digital_product_orders VALUES(1,'paid',100,'2026-12-22T00:00:00.000Z'),(0,'paid',150,'2026-12-23'),(1,'pending',100,'2026-12-24');
      CREATE TABLE subscription_charges(stripe_livemode INTEGER,status TEXT,amount_cents INTEGER,amount_refunded_cents INTEGER,charged_at TEXT);
      INSERT INTO subscription_charges VALUES(1,'paid',100,0,'2026-12-23'),(1,'partially_refunded',150,50,'2026-12-23'),(1,'refunded',300,300,'2026-12-23');`);
    const adapter = {prepare: (sql:string) => ({bind: (from:string, until:string) => ({
      first: async () => db.prepare(sql).get({"1": from, "2":until}),
    })})};
    const counts = await readOutcomes(adapter as never,"2026-12-22","2026-12-24");
    assert.deepEqual({...counts},{registrations:1,purchases:1,charges:2});
  } finally { db.close(); }
});

test("consent, live receipts, deduplication and tracker failures cannot affect study or reveal identifiers", async () => {
  const calls:unknown[][] = [];
  const items = new Map<string,string>();
  const key = "ga-disable-" + MEASUREMENT_ID;
  const browser = { [key]:false, gtag:(...args:unknown[])=>{calls.push(args);}, localStorage:{
    getItem:(key:string)=>items.get(key) ?? null, setItem:(key:string,value:string)=>items.set(key,value),
  }};
  const page = {cookie:"__Host-hskkit_registration=1",referrer:"https://hskkit.com/path?private=true"};
  Object.assign(globalThis, {window:browser,document:page,location:{origin:"https://hskkit.com",pathname:"/checkout/success",search:"?session_id=secret"}});
  try {
    assert.equal(trackConversion("save_word"),false);
    items.set(GOOGLE_ANALYTICS_CONSENT_KEY,"accepted");
    consumeSignup(true); consumeSignup(true);
    const paid = {order_id:"private-order",order_status:"paid"};
    await recordStorePayment("cs_test_sample",paid);
    await recordStorePayment("cs_live_sample",{...paid,order_status:"pending"});
    await Promise.all([recordStorePayment("cs_live_sample",paid),recordStorePayment("cs_live_sample",paid)]);
    browser[key] = true;
    assert.equal(trackConversion("save_word"),false);
    assert.deepEqual(calls.map(c=>c[1]),["sign_up","store_payment_confirmed"]);
    assert.doesNotMatch(JSON.stringify(calls),/private|secret|cs_live/);
    browser[key] = false;
    browser.gtag = ()=>{throw Error("blocked")};
    assert.equal(trackConversion("begin_checkout"),false);
  } finally { for(const key of ["window","document","location"]) Reflect.deleteProperty(globalThis,key); }
});
