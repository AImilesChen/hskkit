import type { IncrementalCache } from '@opennextjs/aws/types/overrides.js';
import policy from './public-word-asset-policy.json' with { type: 'json' };
import characterSlugs from '../dictionary/character-prebuild-slugs.json' with { type: 'json' };
import studyPages from './public-study-page-policy.json' with { type: 'json' };
import { knownStructuredWordId } from './word-not-found.ts';

const aliases = new Set(policy.aliases);
const ranges: Record<string, number[][]> = policy.ranges;
const characters = new Set(characterSlugs);
const studies = new Set(studyPages);
export function publicStudyAssetKey(key: string, cacheType = 'cache'): boolean {
  const route = key === '/index' || key === 'index' ? '/' : key.startsWith('/') ? key : `/${key}`;
  return cacheType === 'cache' && studies.has(route);
}

export function publicCharacterAssetKey(key: string, cacheType = 'cache'): boolean {
  if (cacheType !== 'cache') return false;
  // OpenNext decodes path segments before requesting an incremental-cache key.
  const match = /^\/?character\/([^/%?#]+)$/.exec(key);
  return Boolean(match && characters.has(match[1]));
}

const publicAssetKey = (key: string, cacheType = 'cache') =>
  publicWordAssetKey(key, cacheType) || publicCharacterAssetKey(key, cacheType) || publicStudyAssetKey(key, cacheType);

// The compact policy is generated from exactly the same slugs as Next's SSG.
// Do not import the catalog or its runtime indexes into the lightweight worker.
export function publicWordAssetKey(key: string, cacheType = 'cache'): boolean {
  if (cacheType !== 'cache') return false;
  const route = /^\/?word\/([^/%?#]+)(\/practice)?$/.exec(key);
  if (!route) return false;
  const slug = route[1];
  if (aliases.has(slug)) return true;
  if (!route[2] && slug.startsWith('hsk3.word.') && knownStructuredWordId(slug)) return true;
  const match = /^(.*)\.(\d+)(\.v\d+)$/.exec(slug);
  if (!match) return false;
  const number = Number(match[2]);
  return (ranges[`${match[1]}${match[3]}:${match[2].length}`] ?? [])
    .some(([first, last]) => number >= first && number <= last);
}

export function publicWordCache(assets: IncrementalCache, fallback: IncrementalCache): IncrementalCache {
  return {
    name: 'hskkit-public-word-assets',
    async get(key, cacheType) {
      if (!publicAssetKey(key, cacheType)) return fallback.get(key, cacheType);
      const hit = await assets.get(key, cacheType);
      if (hit?.value) hit.value.revalidate = false;
      return hit;
    },
    async set(key, value, cacheType) {
      // These immutable entries must have shipped with the build. Never grow
      // the R2 bucket with another copy, including when Next attempts a write.
      if (!publicAssetKey(key, cacheType)) await fallback.set(key, value, cacheType);
    },
    async delete(key) {
      if (!publicAssetKey(key)) await fallback.delete(key);
    },
  };
}
