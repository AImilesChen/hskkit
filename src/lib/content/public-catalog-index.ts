import publicCatalog from "./public-catalog-index.json" with { type: "json" };
import legacyHsk1 from "./legacy-hsk1-words.json" with { type: "json" };
import legacyHsk23 from "./legacy-hsk23-words.json" with { type: "json" };
import legacyHsk4 from "./legacy-hsk4-words.json" with { type: "json" };
import legacyHsk5 from "./legacy-hsk5-words.json" with { type: "json" };
import {
  CatalogQueryError,
  normalizeCatalogQuery,
  toCatalogWordResponse,
  type CatalogSearchParams,
  type CatalogSearchRow,
} from "./catalog-search.ts";

type PackedWord = [
  id: string,
  standardVersion: string,
  contentVersion: string,
  levelBand: string,
  hanzi: string,
  traditional: string,
  pinyin: string,
  meaning: string,
  partOfSpeech: string,
  searchHanzi: string,
  searchPinyin: string,
  searchEnglish: string,
];

type IndexedWord = CatalogSearchRow & {
  search_hanzi: string;
  search_pinyin: string;
  search_english: string;
  sort_level: number;
};

const packedWords = publicCatalog.words as PackedWord[];
export const publicCatalogReleaseId = publicCatalog.releaseId;
// Ordered by one-based ordinal (checked by build-word-routing). Check the
// complete ID including band and version before unpacking a single row.
const decoded: IndexedWord[] = [];
function wordAt(index: number): IndexedWord {
  const packed = packedWords[index];
  return decoded[index] ??= {
    id: packed[0],
    release_id: publicCatalog.releaseId,
    standard_version: packed[1],
    content_version: packed[2],
    level_band: packed[3],
    hanzi: packed[4],
    traditional: packed[5],
    pinyin: packed[6],
    meaning: packed[7],
    part_of_speech: packed[8],
    search_hanzi: packed[9],
    search_pinyin: packed[10],
    search_english: packed[11],
    sort_level: packed[3] === "7-9" ? 7 : Number(packed[3]),
  };
}

function activeWord(id: string) {
  const match = /^hsk2025\.word\.l[1-7]\.(\d{4,5})\.v\d+$/.exec(id);
  if (!match) return;
  const index = Number(match[1]) - 1;
  if (packedWords[index]?.[0] === id) return wordAt(index);
}

// Retired IDs are lookup-only and must never enter current study lists.
let retired: Map<string, CatalogSearchRow> | undefined;
function legacyWord(id: string) {
  if (!id.startsWith("hsk3.word.")) return;
  if (!retired) {
    const index = new Map<string, CatalogSearchRow>();
    for (const release of [legacyHsk1, legacyHsk23, legacyHsk4, legacyHsk5]) {
      for (const row of release.words) {
        index.set(row[0], {
          id: row[0], release_id: release.releaseId, standard_version: row[1],
          content_version: row[2], level_band: row[3], hanzi: row[4], traditional: row[5],
          pinyin: row[6], meaning: row[7], part_of_speech: row[8],
        });
      }
    }
    retired = index;
  }
  return retired.get(id);
}

let all: IndexedWord[] | undefined;
function allWords() {
  return all ??= packedWords.map((_, i) => wordAt(i));
}

// Build each index once per isolate, only for operations that use it.
function lazyIndex(keys: (word: IndexedWord) => Iterable<string>) {
  let index: Map<string, IndexedWord[]> | undefined;
  return (key: string) => {
    if (!index) {
      const groups = new Map<string, IndexedWord[]>();
      for (const word of allWords()) {
        for (const token of keys(word)) {
          const group = groups.get(token);
          if (group) group.push(word);
          else groups.set(token, [word]);
        }
      }
      index = groups;
    }
    return index.get(key) ?? [];
  };
}

const wordsByCharacter = lazyIndex(word => new Set(word.hanzi));
const wordsBySearchPinyin = lazyIndex(word => [word.search_pinyin]);
const suggestionCandidates = lazyIndex(word => new Set([word.search_pinyin[0], word.search_english[0]].filter(Boolean)));
const levels = new Map<string, IndexedWord[]>();
const wordPositionWithinLevel = new Map<string, number>();
function wordsByLevel(band: string) {
  const existing = levels.get(band);
  if (existing) return existing;
  const group: IndexedWord[] = [];
  for (let i = 0; i < packedWords.length; i++) {
    if (packedWords[i][3] !== band) continue;
    const word = wordAt(i);
    wordPositionWithinLevel.set(word.id, group.length);
    group.push(word);
  }
  levels.set(band, group);
  return group;
}

function hasPartOfSpeech(word: IndexedWord, requested?: string) {
  if (!requested) return true;
  return word.part_of_speech.toLowerCase().split("/").includes(requested.toLowerCase());
}

function flashcardScore(word: IndexedWord, seed: number) {
  const sequence = Number(word.id.match(/\.(\d{4,5})\.v\d+$/)?.[1] ?? 0);
  return (Math.imul(sequence + seed, 1_103_515_245) + 12_345) & 0x7fffffff;
}

// One-based offsets from the generated study index refer only to the active release.
export function publicWordAtOrdinal(n: number): CatalogSearchRow | undefined {
  return packedWords[n - 1] ? wordAt(n - 1) : undefined;
}

export function findPublicCatalogWordById(assetId: string): CatalogSearchRow | null {
  return activeWord(assetId) ?? legacyWord(assetId) ?? null;
}

export function findPublicCatalogWordsContainingCharacter(hanzi: string, limit = 36): CatalogSearchRow[] {
  return wordsByCharacter(hanzi).slice(0, Math.max(0, limit));
}

export function findPublicCatalogWordsByIds(assetIds: string[]): CatalogSearchRow[] {
  return [...new Set(assetIds)].flatMap((assetId) => {
    const word = activeWord(assetId) ?? legacyWord(assetId);
    return word ? [word] : [];
  });
}

export function findNextPublicCatalogWordsForToday(level: number, excludedContentIds: ReadonlySet<string>, limit: number): CatalogSearchRow[] {
  const levelBand = level >= 7 ? "7-9" : String(level);
  const result: CatalogSearchRow[] = [];
  for (const word of wordsByLevel(levelBand)) {
    const contentId = `catalog:${word.id.replace(/\.v\d+$/, "")}`;
    if (excludedContentIds.has(contentId)) continue;
    result.push(word);
    if (result.length >= limit) break;
  }
  return result;
}

export function searchPublicCatalogWords(params: CatalogSearchParams, formalAudioIds: readonly string[] = []) {
  const levelBand = params.level === undefined ? undefined : params.level >= 7 ? "7-9" : String(params.level);
  const source = levelBand ? wordsByLevel(levelBand) : allWords();
  const needle = normalizeCatalogQuery(params.q);
  const formalAudioSet = params.audio === "formal" ? new Set(formalAudioIds) : null;
  let filtered = source.filter((word) => {
    if (!hasPartOfSpeech(word, params.partOfSpeech)) return false;
    if (formalAudioSet && !formalAudioSet.has(word.id)) return false;
    if (!needle) return true;
    const haystack = params.field === "hanzi" ? word.search_hanzi
      : params.field === "pinyin" ? word.search_pinyin
      : params.field === "english" ? word.search_english
      : `${word.search_hanzi} ${word.search_pinyin} ${word.search_english}`;
    return haystack.includes(needle);
  });

  if (params.mode === "flashcards") {
    const seed = params.seed ?? 0;
    filtered = [...filtered].sort((left, right) => flashcardScore(left, seed) - flashcardScore(right, seed) || left.id.localeCompare(right.id));
  } else if (params.sort === "pinyin") {
    filtered = [...filtered].sort((left, right) => left.pinyin.localeCompare(right.pinyin, "en", { sensitivity: "base" }) || left.id.localeCompare(right.id));
  }

  const total = filtered.length;
  const offset = (params.page - 1) * params.pageSize;
  if (params.page > 1 && (total === 0 || offset >= total)) {
    throw new CatalogQueryError("page exceeds the available result pages");
  }
  return toCatalogWordResponse({
    rows: filtered.slice(offset, offset + params.pageSize + 1),
    total,
    releaseId: publicCatalog.releaseId,
    releaseVersion: publicCatalog.releaseVersion,
    params,
    formalAudioIds,
  });
}

function boundedEditDistance(left: string, right: string): number {
  const a = left.slice(0, 120);
  const b = right.slice(0, 120);
  const row = Array.from({ length: a.length + 1 }, (_, index) => index);
  for (let column = 1; column <= b.length; column += 1) {
    let previous = row[0];
    row[0] = column;
    for (let index = 1; index <= a.length; index += 1) {
      const current = row[index];
      row[index] = a[index - 1] === b[column - 1]
        ? previous
        : Math.min(previous + 1, row[index] + 1, row[index - 1] + 1);
      previous = current;
    }
  }
  return row[a.length];
}

export function suggestPublicCatalogWords(input: {
  q: string;
  level?: number;
  partOfSpeech?: string;
  formalAudioIds?: readonly string[];
  limit?: number;
}): CatalogSearchRow[] {
  const needle = normalizeCatalogQuery(input.q.trim()).slice(0, 100);
  if (!needle) return [];
  const first = needle[0];
  const isHanQuery = /\p{Script=Han}/u.test(first);
  if (!isHanQuery && !/[a-z0-9]/.test(first)) return [];
  const prefixCandidates = isHanQuery ? wordsByCharacter(first) : suggestionCandidates(first);
  const directCandidates = allWords().filter((word) =>
    word.search_hanzi.includes(needle)
    || word.search_pinyin.includes(needle)
    || word.search_english.includes(needle),
  );
  const source = [...new Set([...directCandidates, ...prefixCandidates])];
  const levelBand = input.level === undefined ? undefined : input.level >= 7 ? "7-9" : String(input.level);
  const formalAudioSet = input.formalAudioIds ? new Set(input.formalAudioIds) : null;
  if (formalAudioSet?.size === 0) return [];
  const limit = Math.max(1, Math.min(input.limit ?? 4, 10));

  return source.filter((word) =>
    (!levelBand || word.level_band === levelBand)
    && hasPartOfSpeech(word, input.partOfSpeech)
    && (!formalAudioSet || formalAudioSet.has(word.id)),
  ).map((word) => {
    const forms = [word.hanzi, word.pinyin, word.meaning].map(normalizeCatalogQuery).filter(Boolean);
    const score = Math.min(...forms.map((form) => {
      if (form === needle) return 0;
      if (form.startsWith(needle)) return 0.05 + Math.min(Math.abs(form.length - needle.length) * 0.005, 0.2);
      if (form.includes(needle)) return 0.15 + Math.min(form.indexOf(needle) * 0.01, 0.2);
      return boundedEditDistance(needle, form) / Math.max(needle.length, Math.min(form.length, 120), 1);
    }));
    return { word, score };
  }).filter(({ score }) => score <= 0.55)
    .sort((left, right) => left.score - right.score || left.word.id.localeCompare(right.word.id))
    .slice(0, limit)
    .map(({ word }) => word);
}

export function findPublicCatalogWordLearningContext(assetId: string, purpose: "learning" | "practice" = "learning") {
  const current = activeWord(assetId);
  if (!current) {
    // Only standalone practice can use retired content. Today, Saved and batch
    // mutations keep their original release and progress validation.
    if (purpose !== "practice") return null;
    const retained = legacyWord(assetId);
    if (!retained) return null;
    const pool = wordsByLevel(retained.level_band);
    const candidates: IndexedWord[] = [];
    const start = Number(assetId.split(".")[3]);
    for (let i = 0; i < pool.length && candidates.length < 8; i++) {
      const other = pool[(start + i) % pool.length];
      if (other.hanzi === retained.hanzi || other.pinyin === retained.pinyin || other.meaning === retained.meaning
        || candidates.some(word => word.hanzi === other.hanzi || word.meaning === other.meaning)) continue;
      candidates.push(other);
    }
    return { current: retained, candidates, nextWord: null, toneComparisons: [] };
  }
  const levelWords = wordsByLevel(current.level_band);
  const currentIndex = wordPositionWithinLevel.get(current.id) ?? -1;
  const candidates = Array.from({ length: Math.min(8, Math.max(0, levelWords.length - 1)) }, (_, offset) =>
    levelWords[(currentIndex + offset + 1) % levelWords.length],
  );
  const toneComparisons = wordsBySearchPinyin(current.search_pinyin)
    .filter((word) => word.id !== current.id)
    .slice(0, 8);
  return { current, candidates, nextWord: candidates[0] ?? null, toneComparisons };
}
