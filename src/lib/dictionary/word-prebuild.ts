import slugs from './word-prebuild-slugs.json' with { type: 'json' };
import validity from '../runtime/word-route-validity.json' with { type: 'json' };
import { retainedWordDetailSlugs } from './retained-word-detail-slugs.ts';

// Both routes retain their existing renderers. Content changes ship with the
// same versioned JS/CSS and public word assets, rather than regenerating in R2.
export function wordPrebuildParams() {
  return slugs.map(slug => ({ slug }));
}

export function wordDetailPrebuildParams() {
  return [...wordPrebuildParams(), ...retainedWordDetailSlugs(validity, slugs).map(slug => ({ slug }))];
}
