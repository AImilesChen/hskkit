import test from "node:test";
import assert from "node:assert/strict";
import catalog from "../src/lib/content/public-catalog-index.json" with { type: "json" };
import { getPublishedWordBySlug } from "../src/lib/dictionary/runtime-word.ts";
import { studyContext, wordSearchMetadata, sentenceGrammar } from "../src/lib/dictionary/word-study.ts";
import { studyNotes } from "../src/lib/dictionary/word-study-notes.ts";
import { wordDetailContent } from "../src/lib/dictionary/word-detail-content.ts";
import guideLinks from "../src/lib/dictionary/word-guide-links.json" with { type: "json" };
import readingLinks from "../src/lib/dictionary/word-reading-links.json" with { type: "json" };
import context from "../src/lib/dictionary/word-context.json" with { type: "json" };
import { GRAMMAR_CURRICULUM } from "../src/lib/learning/step7-content.ts";
import { READING_ARTICLES } from "../src/lib/learning/reading-articles.ts";

async function published(n: number) {
  const result = await getPublishedWordBySlug(catalog.words[n - 1][0]);
  if (result.status !== "published") throw Error(String(n));
  return result.item;
}

test("usage notes show distinct examples, correct contrasts and all seven bands", async () => {
  const levels = new Set<number>();
  const unique = new Set<string>();
  for (const [n, hanzi, title, tip, sentence, pinyin, meaning, contrast] of studyNotes) {
    const word = await published(n);
    levels.add(word.level);
    assert.equal(word.hanzi, hanzi);
    assert.ok(!unique.has(sentence) && sentence.includes(hanzi) && sentence !== word.example?.hanzi, word.id);
    unique.add(sentence);
    const detail = wordDetailContent(word);
    assert.deepEqual(detail.usage, { title, explanation: tip });
    assert.ok(detail.examples.some(e => e.hanzi === sentence && e.pinyin === pinyin && e.meaning === meaning));
    assert.ok(detail.related.some(item => item.id === catalog.words[contrast - 1][0]), word.id);
  }
  assert.equal(levels.size, 7);
  for (const [n, reading, concept] of [[67, "hái", "left"], [678, "huán", "Returning"], [82, "huì", "skill"],
    [683, "huì", "meeting"], [332, "de", "performs"], [587, "děi", "have to"]] as const) {
    const word = await published(n);
    assert.equal(word.pinyin, reading);
    assert.ok(studyContext(word)?.usage?.title.includes(concept), word.id);
  }
  const word = await published(67);
  assert.equal(studyContext({ ...word, id: "hsk3.word.l1.0067.v1" }), undefined);
  assert.equal(studyContext({ ...word, pinyin: "huán" }), undefined);
});

test("search snippets and study links cover the live catalog without crossing release IDs", async () => {
  const titles = new Set<string>();
  const used = new Set<string>();
  const grammar = new Set(GRAMMAR_CURRICULUM.map(lesson => lesson.slug));
  let related = 0, patterns = 0, count = 0, withExamples = 0;
  for (let n = 1; n <= catalog.words.length; n++) {
    const word = await published(n);
    const meta = wordSearchMetadata(word);
    const study = studyContext(word);
    assert.ok(study, word.id);
    assert.ok(meta.title.startsWith(word.hanzi) && meta.title.includes(word.pinyin));
    assert.ok(meta.title.includes(word.level === 7 ? "HSK 7–9" : "HSK " + word.level));
    assert.ok(meta.description.includes(word.hanzi) && meta.description.length <= 160, meta.description);
    assert.doesNotMatch(meta.title + meta.description, /undefined|null|\[|Taiwan pr\.|CL:/);
    titles.add(meta.title);
    if (meta.description.includes(word.examples[0].hanzi)) withExamples++;
    if (study.contextWords.length) related++;
    for (const item of study.contextWords) {
      assert.notEqual(item.id, word.id);
      assert.ok(item.hanzi.length > 1 && word.examples[0].hanzi.includes(item.hanzi));
    }
    if (study.example) {
      assert.ok(study.example.hanzi.includes(word.hanzi));
      assert.notEqual(study.example.hanzi, word.examples[0].hanzi);
      if (context[n - 1][0]) {
        const source = await published(context[n - 1][0]);
        assert.deepEqual(study.example, source.examples[0]);
        assert.ok(!used.has(study.example.hanzi));
        used.add(study.example.hanzi);
      }
      count++;
    }
    const examples = study.example ? [...word.examples, study.example] : word.examples;
    for (const link of sentenceGrammar(examples)) {
      assert.ok(grammar.has(link.slug) && examples.some(e => e.hanzi === link.sentence));
      patterns++;
    }
  }
  console.log({ uniqueTitles: titles.size, withExamples, related, patterns, count, borrowed: used.size });
  assert.equal(titles.size, catalog.words.length);
  assert.equal(withExamples, catalog.words.length);
  assert.ok(related > 8000 && used.size > 2000);
});

test("guide, grammar and reading links resolve to the correct words and lessons", async () => {
  for (const lesson of guideLinks.grammar) assert.ok(GRAMMAR_CURRICULUM.some(g => g.slug === lesson.slug));
  for (const group of [...guideLinks.guides, ...guideLinks.grammar]) {
    for (const term of group.words) {
      const word = await published(Number(term.id.split(".")[3]));
      assert.equal(word.hanzi, term.hanzi);
      assert.equal(word.pinyin, term.pinyin);
      if (guideLinks.guides.some(item => item.slug === group.slug)) {
        assert.ok(studyContext(word)?.guides.some(guide => guide.slug === group.slug));
      }
    }
  }
  for (const article of readingLinks.articles) {
    const source = READING_ARTICLES.find(a => a.slug === article.slug);
    for (const id of article.ids) {
      const word = await published(Number(id.split(".")[3]));
      assert.ok(source?.paragraphs.some(text => text.includes(word.hanzi)));
      assert.ok(Object.values(readingLinks.glossary).some(term => term.id === word.id));
    }
  }
});

test("server HTML exposes learning links without requiring a client-side lookup", async () => {
  const { build } = await import("esbuild");
  const { createRequire } = await import("node:module");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const bundle = await build({
    entryPoints: ["src/app/word/[slug]/page.tsx"], bundle: true, write: false,
    platform: "node", format: "cjs", jsx: "automatic", external: ["react", "react/*", "next/*"],
    loader: { ".css": "empty" },
    plugins: [{
      name: "static-word-body",
      setup(builder) {
        builder.onResolve({ filter: /^(server-only|.*\/study-shell|next\/navigation)$/ },
          args => ({ path: args.path, namespace: "standalone" }));
        builder.onLoad({ filter: /.*/, namespace: "standalone" }, () => ({
          contents: "export const StudyPage = ({ children }) => children; export const useSearchParams = () => new URLSearchParams(); export function notFound(){ throw Error('404'); }",
        }));
      },
    }],
  });
  const mod = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  const legacy = await mod.exports.generateMetadata({ params: Promise.resolve({ slug: "hsk3.word.l2.0001.v1" }) });
  assert.match(legacy.description, /browser voice preview/);
  assert.doesNotMatch(legacy.description, /published synthesized pronunciation/);
  for (const [n, expected] of [[678, "/grammar/ba-sentence-basics"], [116, "/blog/chinese-tones-guide"],
      [8762, "Making a decision"], [352, "/word/hsk2025.word.l3.0686.v1"]] as const) {
    const props = { params: Promise.resolve({ slug: catalog.words[n - 1][0] }) };
    const html = renderToStaticMarkup(await mod.exports.default(props));
    const metadata = await mod.exports.generateMetadata(props);
    assert.equal(metadata.alternates.canonical, "/word/" + catalog.words[n - 1][0]);
    assert.ok(html.includes(expected), expected);
    assert.ok(html.includes("Practice this word") && html.includes("Add to Today") && html.includes("Add to Review"));
    assert.ok(!html.includes("Switched to client rendering"));
  }
});
