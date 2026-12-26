export type BlogLearningAction = {
  id: "scores" | "exam" | "writing" | "worksheet" | "levels" | "tones" | "dictionary" | "vocabulary" | "practice" | "review" | "store";
  label: string;
  description: string;
  href: string;
  emphasis: "primary" | "secondary";
};

const searchCopy = new Map([
  ["hsk-handwriting-paper-computer-guide", {
    title: "Does HSK Require Handwriting? Paper vs Computer Test",
    excerpt: "For writing tasks, you write characters by hand on paper and type them on a computer. Check your level, test format and test centre instructions before you practise.",
  }],
  ["hsk-results-not-showing", {
    title: "HSK Results Not Showing? Check Your Score and Test Date",
    excerpt: "Check the release date for your test format first. If it has passed, enter your admission ticket number and name exactly as registered, then contact your test centre if the score is still missing.",
  }],
  ["chinese-tones-guide", {
    title: "Mandarin Tones: The Four Tones and the Neutral Tone",
    excerpt: "Listen for pitch direction. Compare mā (mother), má (hemp), mǎ (horse) and mà (to scold), then see how a light, neutral ma can turn a statement into a question.",
  }],
]);

export function articlePresentation<T extends { slug: string; title: string; excerpt: string }>(post: T) {
  const copy = searchCopy.get(post.slug);
  return { ...post, searchTitle: copy?.title ?? post.title, excerpt: copy?.excerpt ?? post.excerpt };
}

const topics = {
  scores: ["Check HSK results", "Open Chinese Test Service and choose Score Inquiry. Have your admission ticket ready.", "https://www.chinesetest.cn/"],
  exam: ["Check the syllabus", "Compare exam requirements and vocabulary by level.", "/hsk-3-0"],
  writing: ["Check stroke order", "Watch each stroke, then draw the character yourself.", "/tools/chinese-stroke-order"],
  worksheet: ["Print a worksheet", "Turn the characters you find hardest into a handwriting practice sheet.", "/tools/chinese-character-practice-sheet-generator"],
  practice: ["Try a mock test", "Choose a timed paper or a short skills check for your level.", "/hsk-test-prep"],
  levels: ["Compare HSK levels", "Choose the next word list for your study goal.", "/levels"],
  tones: ["Practise tones", "Listen to a tone pair and check what you heard.", "/tools/chinese-tone-trainer"],
  dictionary: ["Look up a word", "Check the pinyin and meaning of a word in context.", "/dictionary"],
} as const;

function destinations(slug: string): (keyof typeof topics)[] | undefined {
  if (slug === "hsk-results-not-showing") return ["exam", "levels", "scores", "practice"];
  if (slug === "hsk-handwriting-paper-computer-guide") return ["writing", "exam", "worksheet", "practice"];
  if (/(?:^|-)(?:tones?|pinyin|pronunciation)(?:-|$)/.test(slug)) return ["dictionary", "practice", "tones", "levels"];
  if (/(?:^|-)(?:handwriting|stroke-order)(?:-|$)/.test(slug)) return ["worksheet", "dictionary", "writing", "levels"];
  if (/^hsk-(?:exam|test|mock|registration|score|results)(?:-|$)/.test(slug)) return ["exam", "levels", "practice", "dictionary"];
}

export function blogLearningActions(hskLevel?: number, slug = ""): BlogLearningAction[] {
  const ids = destinations(slug) ?? (slug && !hskLevel ? ["dictionary", "practice", "levels", "tones"] as const : undefined);
  if (ids) return ids.map((id, index) => {
    const [label, description, href] = topics[id];
    return { id, label, description, href, emphasis: index === 2 ? "primary" : "secondary" };
  });
  const requestedLevel = hskLevel && hskLevel >= 1 && hskLevel <= 9 ? hskLevel : 1;
  const routeLevel = requestedLevel >= 7 ? 7 : requestedLevel;
  const levelLabel = requestedLevel >= 7 ? "HSK 7–9" : `HSK ${requestedLevel}`;
  return [
    { id: "vocabulary", label: `Open ${levelLabel} vocabulary`, description: "Browse the published word catalog for this level.", href: `/vocabulary/${routeLevel}`, emphasis: "secondary" },
    { id: "practice", label: `Practise ${levelLabel} vocabulary`, description: "Use an eight-question levelled practice session.", href: `/practice/${routeLevel}/vocabulary`, emphasis: "secondary" },
    { id: "review", label: "Start due Review", description: "Continue the memory queue already due in your learning record.", href: "/review", emphasis: "primary" },
    { id: "store", label: "Browse study resources", description: "Compare one-time HSK 3.0 PDFs and practical study packs.", href: "/store", emphasis: "secondary" },
  ];
}

export function recommendedBlogLearningAction(hskLevel?: number, slug = "") {
  return blogLearningActions(hskLevel, slug).find((action) => action.emphasis === "primary")!;
}
