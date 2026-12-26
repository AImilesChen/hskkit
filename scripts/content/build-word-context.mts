import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import catalog from "../../src/lib/content/public-catalog-index.json" with { type: "json" };
import { matchedWordExample } from "../../src/lib/learning/word-example-editorial.ts";
import { studyNotes } from "../../src/lib/dictionary/word-study-notes.ts";
import { WORD_DETAIL_EDITORIAL } from "../../src/lib/dictionary/word-detail-editorial.ts";
import { READING_ARTICLES } from "../../src/lib/learning/reading-articles.ts";
import { readingGuidance } from "../../src/lib/learning/reading-article-guidance.ts";
import { READING_LESSONS } from "../../src/lib/learning/step7-content.ts";
import blog from "../../content/blog/manifest.json" with { type: "json" };

// Only offsets are shipped to word pages. A new release or a reordering must
// regenerate these indexes before deployment. Never use an offset as a URL.
const words = catalog.words.map(([id,,,band,hanzi,,pinyin,meaning,pos], index) => {
  const level = parseInt(band, 10);
  assert.equal(Number(id.split(".")[3]), index + 1, id);
  const example = matchedWordExample(level, hanzi, pinyin, id);
  assert.ok(example, id);
  return { id, n: index + 1, level, hanzi, pinyin, meaning, pos, example };
});
const byText = new Map<string, typeof words[number] | null>();
for (const word of words) byText.set(word.hanzi, byText.has(word.hanzi) ? null : word);
const notes = new Set<number>();
for (const [n, hanzi,,,,,, contrast] of studyNotes) {
  assert.equal(words[n - 1].hanzi, hanzi);
  assert.ok(!notes.has(n) && words[contrast - 1] && n !== contrast);
  notes.add(n);
}

const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’' ]/gu, "");
// Require agreement between forward and backward longest matches. Do not
// infer word boundaries from character overlap, especially inside compounds.
const maxLength = Math.max(...words.map(w => w.hanzi.length));
function boundaries(text: string, reverse: boolean) {
  let i = reverse ? text.length : 0;
  const spans = new Map<number, number>();
  while (reverse ? i > 0 : i < text.length) {
    let len = Math.min(maxLength, reverse ? i : text.length - i);
    while (len > 1 && !byText.has(reverse ? text.slice(i - len, i) : text.slice(i, i + len))) len--;
    spans.set(reverse ? i - len : i, len);
    i += reverse ? -len : len;
  }
  return spans;
}

const contexts = words.map(() => [0]);
const candidates: { from: number; to: number; score: number }[] = [];
for (const source of words) {
  const { hanzi: sentence, pinyin } = source.example;
  const reverse = boundaries(sentence, true);
  const tokens = new Set(pinyin.split(/[^\p{L}\p{M}’']+/u).map(normalize));
  // Some advanced sentences are transcribed syllable by syllable.
  const syllables = pinyin.match(/[\p{L}\p{M}]+/gu) ?? [];
  const aligned = syllables.length === sentence.match(/\p{Script=Han}/gu)?.length;
  const links = new Set<number>();
  for (const [start, len] of boundaries(sentence, false)) {
    if (len < 2 || reverse.get(start) !== len) continue;
    const text = sentence.slice(start, start + len);
    const target = byText.get(text);
    if (!target || source.hanzi.includes(text) || text.includes(source.hanzi)) continue;
    if (target.meaning.length > 110 || !/^(N|V|Adj|Phrase)(\/|$)/.test(target.pos)) continue;
    const reading = normalize(target.pinyin);
    const offset = sentence.slice(0, start).match(/\p{Script=Han}/gu)?.length ?? 0;
    if (!tokens.has(reading) && !(aligned && normalize(syllables.slice(offset, offset + len).join("")) === reading)) continue;
    if (target.level > source.level + 1 || links.has(target.n)) continue;
    links.add(target.n);
    if (source.level > target.level + 1 || target.example.hanzi === sentence ||
        notes.has(target.n) || WORD_DETAIL_EDITORIAL[target.id] || sentence.length > 35) continue;
    candidates.push({ from: source.n, to: target.n, score: Math.abs(target.level - source.level) * 40 + Math.abs(14 - sentence.length) });
  }
  contexts[source.n - 1].push(...[...links].slice(0, 2));
}
// Each existing example can supplement at most one other word.
const used = new Set<string>();
for (const { from, to } of candidates.sort((a, b) => a.score - b.score)) {
  const sentence = words[from - 1].example.hanzi;
  if (contexts[to - 1][0] || used.has(sentence)) continue;
  contexts[to - 1][0] = from;
  used.add(sentence);
}

function emit(name: string, data: unknown) {
  const path = new URL("../../src/lib/dictionary/" + name + ".json", import.meta.url);
  const output = JSON.stringify(data) + "\n";
  if (process.argv.includes("--check")) {
    assert.ok(readFileSync(path, "utf8").replace(/\r\n/g, "\n") === output, "Rebuild " + name);
  } else writeFileSync(path, output);
}

emit("word-context", contexts);
console.log("Additional corpus examples", used.size, "with contextual links", contexts.filter(c => c.length > 1).length);

// Reading and guide pages only need a few link labels. Do not pull the
// dictionary or article bodies into the other route's server bundle.
function link(n: number) {
  const { id, hanzi, pinyin } = words[n - 1];
  return { id, hanzi, pinyin };
}
const glossary = new Map<string, ReturnType<typeof link>>();
function addGlossary(item: {word: string; pinyin: string}) {
  const entry = byText.get(item.word);
  if (!entry || normalize(entry.pinyin) !== normalize(item.pinyin)) return [];
  glossary.set(item.word + "|" + item.pinyin, link(entry.n));
  return [entry.id];
}
for (const lesson of READING_LESSONS) lesson.vocabulary.forEach(addGlossary);
const articles = READING_ARTICLES.map(article => ({
  slug: article.slug, level: article.level, title: article.title,
  ids: readingGuidance(article).words.filter(item => item.example.quote.includes(item.word)).flatMap(addGlossary),
})).filter(article => article.ids.length);
const guideTerms: Record<string, number[]> = {
  "hsk-3-0-levels-explained": [846, 2194, 381],
  "how-long-does-it-take-to-learn-chinese": [186, 1329, 249],
  "is-chinese-hard-to-learn": [818, 1446, 1563],
  "chinese-pinyin-guide": [2831, 2323, 69],
  "chinese-tones-guide": [4771, 116, 117],
  "how-to-memorize-chinese-characters": [70, 2549, 634],
  "chinese-radicals-guide": [5746, 70, 569],
  "how-to-prepare-for-the-hsk": [381, 634, 752],
  "common-chinese-learning-mistakes": [1110, 1898, 4673],
};
const guides = Object.entries(guideTerms).map(([slug, ids]) => {
  const post = blog.articles.find(item => item.slug === slug);
  assert.ok(post, slug);
  return { slug, title: post.title, words: ids.map(link) };
});
const grammarTerms = {
  "basic-shi-negation": [188, 13], "you-meiyou-possession": [263, 122],
  "ma-yes-no-questions": [115, 144], "le-completed-action": [108, 351],
  "zhengzai-action": [286, 490], "comparison-with-bi": [309, 79],
  "bingfei-ershi-correction": [5667], "yuelaiyue-change": [3538, 2895],
  "ba-sentence-basics": [678, 61], "yi-jiu-immediate-sequence": [376],
  "suiran-danshi-contrast": [438, 331], "condition-with-zhiyao": [979, 376],
  "chule-hai-addition": [566, 67], "budan-erqie-addition": [538, 611],
  "contrast-with-jinguan": [1389, 331], "jishi-ye-concession": [1326],
  "formal-causation-yu-youyu": [1888, 3371], "wulun-dou-invariance": [1784],
  "yuqi-buru-preference": [5208, 1058], "advanced-concession-guran": [6856, 1608],
  "yuqishuo-burushuo-reframe": [5208, 1058],
};
const grammar = Object.entries(grammarTerms).map(([slug, ids]) => ({ slug, words: ids.map(link) }));
emit("word-guide-links", { guides, grammar });
emit("word-reading-links", { articles, glossary: Object.fromEntries(glossary) });
console.log("Reading articles", articles.length, "glossary links", glossary.size);
