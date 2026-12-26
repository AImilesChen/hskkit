import Link from "next/link";
import data from "@/lib/dictionary/word-guide-links.json";

export function GuideWordLinks({ section, slug }: { section: "guides" | "grammar"; slug: string }) {
  const entry = data[section].find(item => item.slug === slug);
  if (!entry) return null;
  return <p className="my-4 text-sm leading-7">
    <strong>Explore in the dictionary</strong>{" "}
    {entry.words.map(({ id, hanzi, pinyin }, index) => <span key={id}>
      {index > 0 && " · "}
      <Link prefetch={false} href={`/word/${id}`} className="underline underline-offset-4">
        <span lang="zh-Hans">{hanzi}</span> ({pinyin})
      </Link>
    </span>)}
  </p>;
}
