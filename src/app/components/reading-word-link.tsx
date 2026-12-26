import Link from "next/link";
import data from "@/lib/dictionary/word-reading-links.json";

const glossary: Record<string, { id: string }> = data.glossary;

export function ReadingWordLink({ word, pinyin }: { word: string; pinyin: string }) {
  const target = glossary[word + "|" + pinyin];
  return target ? <Link prefetch={false} href={`/word/${target.id}`} className="underline underline-offset-4">{word}</Link> : word;
}
