const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { retainedWordDetailSlugs } = require('../src/lib/dictionary/retained-word-detail-slugs.ts');

function wordBuildRoutes(root) {
  const read = file => JSON.parse(fs.readFileSync(path.join(root, 'src/lib', file), 'utf8'));
  const pairedSlugs = read('dictionary/word-prebuild-slugs.json');
  const legacyDetails = retainedWordDetailSlugs(read('runtime/word-route-validity.json'), pairedSlugs);
  const redirects = read('content/legacy-word-redirects.json');
  assert.ok(pairedSlugs.length > 0 && pairedSlugs.length <= 15000);
  const entries = [
    ...pairedSlugs.flatMap(slug => [
      { route: `/word/${slug}`, source: '/word/[slug]' },
      { route: `/word/${slug}/practice`, source: '/word/[slug]/practice' },
    ]),
    ...legacyDetails.map(slug => ({ route: `/word/${slug}`, source: '/word/[slug]' })),
  ];
  assert.equal(new Set(entries.map(entry => entry.route)).size, entries.length, 'Duplicate public word route');
  for (const slug of [...pairedSlugs, ...legacyDetails]) {
    assert.match(slug, /^(?:[a-z]+(?:-[a-z]+)*|(?:hsk3|hsk2025)\.word\.l[1-7]\.\d{4,5}\.v\d+)$/);
  }
  for (const slug of legacyDetails) {
    assert.ok(!Object.hasOwn(redirects, `/word/${slug}`), `New static detail conflicts with an existing redirect: ${slug}`);
  }
  return { entries, pairedSlugs, legacyDetails };
}

module.exports = { wordBuildRoutes };
