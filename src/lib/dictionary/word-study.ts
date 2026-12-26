import type { StudyWord } from "./catalog.ts";
import { publicWordAtOrdinal } from "../content/public-catalog-index.ts";
import { matchedWordExample } from "../learning/word-example-editorial.ts";
import { studyNotes } from "./word-study-notes.ts";
import contexts from "./word-context.json" with { type: "json" };
import guideLinks from "./word-guide-links.json" with { type: "json" };
import readingLinks from "./word-reading-links.json" with { type: "json" };

const notes = new Map(studyNotes.map(note => [note[0], note]));

export function studyContext(word: StudyWord) {
  const n = Number(/^hsk2025\.word\.l\d\.(\d+)\.v\d+$/.exec(word.id)?.[1]);
  const row = publicWordAtOrdinal(n);
  if (!row || row.id !== word.id || row.hanzi !== word.hanzi || row.pinyin !== word.pinyin) return;
  const note = notes.get(n);
  // Friendly aliases can have a different first sentence.
  const [source, ...links] = word.id === word.slug ? contexts[n - 1] : [0];
  const extra = publicWordAtOrdinal(source);
  const example = note ? { hanzi: note[4], pinyin: note[5], meaning: note[6] }
    : extra && matchedWordExample(parseInt(extra.level_band, 10), extra.hanzi, extra.pinyin, extra.id);
  const contextWords = links.flatMap(index => {
    const item = publicWordAtOrdinal(index);
    return item && word.examples[0]?.hanzi.includes(item.hanzi) ? [item] : [];
  });
  return {
    example: example?.hanzi.includes(word.hanzi) ? example : undefined,
    usage: note && { title: note[2], explanation: note[3] },
    contrast: note && publicWordAtOrdinal(note[7]),
    contextWords,
    articles: readingLinks.articles.filter(article => article.ids.includes(word.id)).slice(0, 2),
    guides: guideLinks.guides.filter(guide => guide.words.some(item => item.id === word.id)),
  };
}

const wordSearchHints = new Map([
  ["中华民族", "Chinese nation. 中华 refers to China and 民族 to a people"],
  ["嘴", "mouth (zuǐ, third tone), unlike 最 (zuì, most)"],
  ["最", "most, as in 最好 (best). Compare 嘴 (zuǐ, mouth)"],
  ["醉", "drunk, as in 喝醉 (get drunk). Compare 罪 (crime)"],
  ["罪", "crime or guilt. Compare 醉 (drunk), also pronounced zuì"],
]);

export function wordSearchMetadata(word: StudyWord) {
  const label = word.hanzi + " (" + word.pinyin + ")";
  const level = "HSK " + (word.level >= 7 ? "7–9" : word.level);
  const senses = word.meaning.split(";")
    .filter(s => !/^\s*(?:CL:|(?:Taiwan |also )?pr\.|(?:old )?variant of )/i.test(s))
    .map(s => s.replace(/\s*\((?:CL:|Taiwan pr\.)[^)]*\)/g, "").replace(/\[[^\]]*\]/g, "").replace(/[\u3400-\u9fff]+\|/g, "").trim())
    .filter(Boolean);
  const gloss = senses[0] || "meaning and usage";
  const short = gloss.replace(/^\(idiom\) | \(idiom\)$/g, "");
  const title = label + " – " + (short.length <= 34 ? short : "meaning and usage") + " | " + level + " | HSKKit";
  const start = label + " · " + level + " · ";
  const example = word.examples[0];
  const choices = [senses.slice(0, 2).join(", ") || gloss, gloss];
  const distinction = wordSearchHints.get(word.hanzi);
  if (distinction) choices.unshift(distinction);
  if (example) {
    // Keep both sides of the example whenever possible. Omit a secondary
    // definition before dropping the translation. Never cut a sentence in half.
    for (const suffix of [example.hanzi + " " + example.meaning, example.hanzi]) {
      for (const definition of choices) {
        const description = start + definition.replace(/[.]+$/, "") + ". " + suffix;
        if (description.length <= 160) return { title, description };
      }
    }
  }
  const intro = start + gloss.replace(/[.]+$/, "") + ".";
  return { title, description: intro.length <= 160 ? intro :
    start + "English definitions and pronunciation for " + word.hanzi + "." };
}

// Only link patterns with visible evidence in a rendered sentence. Specific
// paired constructions take precedence over sentence-final particles.
const patterns: [RegExp, string, string][] = [
  [/^我买了两张票。$/, "le-completed-action", "了 follows 买 to show the purchase is complete."],
  [/^这件比那件便宜十块钱。$/, "comparison-with-bi", "The price difference follows 便宜."],
  [/^我明天把书还给你。$/, "ba-sentence-basics", "把 brings the borrowed book forward before 还给你."],
  [/^我没有零钱，/, "you-meiyou-possession", "没有 before 零钱 expresses a lack of change."],
  [/^她是我们的新老师。$/, "basic-shi-negation", "是 links 她 to her role as the new teacher."],
  [/与其说.+不如说/, "yuqishuo-burushuo-reframe", "The second description refines the first one."],
  [/与其.+不如/, "yuqi-buru-preference", "The speaker prefers the option after 不如."],
  [/并非.+而是/, "bingfei-ershi-correction", "The clause after 而是 gives the correction."],
  [/固然.+然而/, "advanced-concession-guran", "The speaker accepts one point before giving more weight to another."],
  [/由于.+因而/, "formal-causation-yu-youyu", "Trace the result after 因而 back to the cause after 由于."],
  [/虽然.+但是/, "suiran-danshi-contrast", "Look for the unexpected outcome after 但是."],
  [/尽管.+但是/, "contrast-with-jinguan", "The second clause holds despite the obstacle in the first."],
  [/即使.+也/, "jishi-ye-concession", "The outcome after 也 holds even under this condition."],
  [/不但.+而且/, "budan-erqie-addition", "The point after 而且 builds on the first one."],
  [/除了.+以外.+还/, "chule-hai-addition", "还 adds another item to the one already mentioned."],
  [/只要.+就/, "condition-with-zhiyao", "The condition after 只要 is enough for the result."],
  [/无论.+都/, "wulun-dou-invariance", "都 marks what stays true across the alternatives."],
  [/越来越[^，。？！]/, "yuelaiyue-change", "The quality after 越来越 grows stronger over time."],
  [/正在[^，。？！]/, "zhengzai-action", "正在 places the next action in progress."],
  [/吗[？?]$/, "ma-yes-no-questions", "Remove the final 吗 to hear the statement behind the question."],
];
export function sentenceGrammar(examples: StudyWord["examples"]) {
  for (const [pattern, slug, reason] of patterns) {
    const match = examples.find(item => pattern.test(item.hanzi));
    if (match) return [{ slug, reason, sentence: match.hanzi }];
  }
  return [];
}
