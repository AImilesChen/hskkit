import type { MetadataRoute } from "next";
import { sitemapContentRoutes } from "@/lib/dictionary/catalog";
import { getHsk3LevelStatuses } from "@/lib/content/level-status";
import { GRAMMAR_CURRICULUM, publishedReadingLessons } from "@/lib/learning/step7-content";
import { READING_ARTICLES } from "@/lib/learning/reading-articles";
import { resourceProductDetails } from "@/lib/commercial/resource-products";
import {
  learningTopics,
  publishedTopicRoutesForVerifiedAssets,
  topicsSourceReleaseId,
} from "@/lib/topics/catalog";
import blogManifest from "../../content/blog/manifest.json";
import { TEST_LEVELS, testLevelHref } from "@/lib/tests/test-levels";
import seoWords from "../lib/content/seo-word-sitemap.json";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = "https://hskkit.com";
  const topicAssetIds = [...new Set(learningTopics.flatMap((topic) => topic.wordAssetIds))];
  const verifiedTopicRoutes = publishedTopicRoutesForVerifiedAssets(topicsSourceReleaseId, topicAssetIds);
  const publishedBlogRoutes = blogManifest.articles.filter((post) => Date.parse(post.publishedAt) <= Date.now());
  const existingPublicRoutes = [
    "/tools/hsk-vocabulary-comparison",
    "/tools/chinese-name-generator",
    "/tools/chinese-number-converter",
    "/tools/chinese-stroke-order",
    "/learn",
    "",
    "/tools/chinese-character-practice-sheet-generator",
    "/tools/chinese-tone-trainer",
    "/contact",
    "/hsk-3-0",
    "/chinese-for-travel",
    "/practice",
    "/hsk-test-prep",
    "/ap-chinese-practice-test",
    "/chinese-course-tests",
    "/hsk-test-prep/hsk-1/mock",
    "/hsk-test-prep/hsk-2/mock",
    "/hsk-test-prep/hsk-3/mock",
    "/hsk-test-prep/hsk-4/mock",
    "/hsk-test-prep/hsk-5/mock",
    "/hsk-test-prep/hsk-6/mock",
    "/hsk-placement-test",
    "/hsk-2-0-vs-3-0",
    "/levels",
    "/grammar",
    "/reading",
    "/pricing",
    "/store",
    "/blog",
    "/content-license",

    "/privacy-policy",
    "/terms-of-service",
    "/refund-policy",
    "/disclaimer",
  ];
  const routes = [...new Set([
    ...existingPublicRoutes,
    ...TEST_LEVELS.map(testLevelHref),
    ...sitemapContentRoutes().filter((route) => !route.startsWith("/vocabulary/")),
    ...getHsk3LevelStatuses().filter((entry) => entry.availability === "ready" && entry.level <= 7).map((entry) => `/vocabulary/${entry.level}`),
    ...seoWords.paths,
    ...GRAMMAR_CURRICULUM.map((lesson) => `/grammar/${lesson.slug}`),
    ...publishedReadingLessons.map((lesson) => `/reading/${lesson.slug}`),
    ...READING_ARTICLES.map((article) => `/reading/article/${article.slug}`),
    ...resourceProductDetails.map((product) => `/store/${product.slug}`),
    ...verifiedTopicRoutes,
  ])];
  const staticEntries: MetadataRoute.Sitemap = routes.map((route) => ({
    url: `${baseUrl}${route}`,
    changeFrequency: route.startsWith("/word/") || route.startsWith("/character/") ? "monthly" : "weekly",
  }));
  const blogEntries: MetadataRoute.Sitemap = publishedBlogRoutes.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    lastModified: new Date(post.publishedAt),
    changeFrequency: "monthly",
  }));
  return [...staticEntries, ...blogEntries];
}

export const sections = ["main", "vocabulary", "words", "characters", "grammar", "tools", "blog", "test-prep"] as const;
type Section = typeof sections[number];
const origin = "https://hskkit.com";

export function sectionOf(path: string): Section {
  switch (path.split("/")[1]) {
    case "vocabulary": return "vocabulary";
    case "word": return "words";
    case "character": return "characters";
    case "grammar": return "grammar";
    case "tools": return "tools";
    case "blog": return "blog";
    case "hsk-test-prep":
    case "hsk-placement-test":
    case "ap-chinese-practice-test":
    case "chinese-course-tests": return "test-prep";
    default: return "main";
  }
}

function loc(url: string) {
  const parsed = new URL(url);
  if (parsed.origin !== origin || parsed.search || parsed.hash) throw new Error("Unexpected sitemap URL " + url);
  return `<loc>${parsed.href.replaceAll("&", "&amp;").replaceAll("'", "&apos;")}</loc>`;
}

// Each route is emitted once during next build. No catalog queries per crawl.
export function sitemapResponse(section?: Section) {
  const root = section ? "urlset" : "sitemapindex";
  const rows = section
    ? sitemap().filter(entry => sectionOf(new URL(entry.url).pathname) === section).map(entry => {
      const modified = entry.lastModified ? `<lastmod>${new Date(entry.lastModified).toISOString()}</lastmod>` : "";
      return `<url>${loc(entry.url)}${modified}</url>`;
    })
    : sections.map(name => `<sitemap>${loc(`${origin}/sitemap-${name}.xml`)}</sitemap>`);
  if (!rows.length || rows.length > 50000) throw new Error("Invalid sitemap size for " + root);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</${root}>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
