// Package only immutable public word/character caches with the exact build's assets.
// This script has no Cloudflare credentials, network calls or R2 writes.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { wordBuildRoutes } = require('./word-build-routes.cjs');

const CACHE_DIR = 'cdn-cgi/_next_cache';
const MAX_ASSET_FILES = 90000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_WORD_BYTES = 6 * 1024 * 1024 * 1024;
const MAX_CHARACTER_BYTES = 1024 * 1024 * 1024;
const MAX_STUDY_BYTES = 32 * 1024 * 1024;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function filesUnder(root) {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isSymbolicLink()) throw Error('Unexpected symlink in built assets');
    if (entry.isDirectory()) files.push(...filesUnder(file));
    else if (entry.isFile()) files.push(file);
  }
  return files;
}
function prepare(root, { verify = false } = {}) {
  const build = fs.readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim();
  assert.match(build, /^[A-Za-z0-9_-]{21}$/);
  const { entries: wordRoutes, pairedSlugs, legacyDetails } = wordBuildRoutes(root);
  const characters = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/dictionary/character-prebuild-slugs.json'), 'utf8'));
  const studyPages = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/runtime/public-study-page-policy.json'), 'utf8'));
  assert.deepEqual(studyPages, ['/', ...Array.from({length:7}, (_,i)=>`/vocabulary/${i+1}`)]);
  assert.ok(characters.length > 0 && characters.length <= 4000);
  assert.equal(new Set(characters).size, characters.length, 'Duplicate public character');
  const proof = path.join(root, '.next/cache/public-word-prerender.json');
  const snapshot = fs.existsSync(proof) ? JSON.parse(fs.readFileSync(proof, 'utf8')) : null;
  if (snapshot) assert.equal(snapshot.build, build, 'Stale full word-route proof');
  const manifest = snapshot?.manifest ?? JSON.parse(fs.readFileSync(path.join(root, '.next/prerender-manifest.json'), 'utf8'));
  const assets = path.join(root, '.open-next/assets');
  const cache = path.join(root, '.open-next/cache', build);
  let totalBytes = 0;
  let legacyDetailBytes = 0;
  let characterBytes = 0;
  let studyBytes = 0;
  const digest = crypto.createHash('sha256');
  const entries = [];
  const legacyDetailRoutes = new Set(legacyDetails.map(slug => `/word/${slug}`));
  for (const hanzi of characters) assert.match(hanzi, /^[\u3400-\u9fff]$/);
  const routes = [...wordRoutes.map(entry => entry.route),
    ...characters.map(hanzi => `/character/${hanzi}`), ...studyPages];
  for (const route of routes) {
      assert.equal(manifest.routes[route]?.initialRevalidateSeconds, false, `Public page is missing or not immutable: ${route}`);
      const relative = route === '/' ? 'index.cache' : `${route.slice(1)}.cache`;
      const source = path.join(cache, relative);
      const bytes = fs.readFileSync(source);
      assert.ok(bytes.length > 0 && bytes.length <= MAX_FILE_BYTES, `Invalid asset size: ${route}`);
      const value = JSON.parse(bytes);
      assert.equal(value.type, 'app', `Unexpected cache type: ${route}`);
      assert.ok(typeof value.html === 'string' && value.html.includes('HSKKit'), `Missing HTML: ${route}`);
      assert.ok(typeof value.rsc === 'string' && value.rsc.length > 0, `Missing Flight data: ${route}`);
      if (studyPages.includes(route)) studyBytes += bytes.length;
      else if (route.startsWith('/character/')) characterBytes += bytes.length;
      else totalBytes += bytes.length;
      if (legacyDetailRoutes.has(route)) legacyDetailBytes += bytes.length;
      assert.ok(totalBytes <= MAX_WORD_BYTES, 'Public word asset byte budget exceeded');
      assert.ok(characterBytes <= MAX_CHARACTER_BYTES, 'Public character asset byte budget exceeded');
      assert.ok(studyBytes <= MAX_STUDY_BYTES, 'Public study page asset byte budget exceeded');
      const target = path.join(assets, CACHE_DIR, build, relative);
      const hash = sha(bytes);
      entries.push({ route, bytes: bytes.length, sha256: hash });
      digest.update(`${route}\0${hash}\n`);
      if (verify) assert.equal(sha(fs.readFileSync(target)), hash, `Stale or corrupt public word asset: ${route}`);
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
  }
  // Prevent old BUILD_IDs, private caches and other route caches being included.
  const bundled = filesUnder(path.join(assets, CACHE_DIR));
  assert.equal(bundled.length, entries.length, 'Unexpected or obsolete public word assets');
  const totalFiles = filesUnder(assets).length;
  assert.ok(totalFiles <= MAX_ASSET_FILES, `Static asset file budget exceeded: ${totalFiles}`);
  const report = { schemaVersion: 1, build, publicWords: pairedSlugs.length + legacyDetails.length, wordAssets: wordRoutes.length,
    legacyDetailAssets: legacyDetails.length, legacyDetailBytes,
    wordBytes: totalBytes, publicCharacters: characters.length, characterAssets: characters.length,
    characterBytes, publicStudyPages: studyPages.length, studyBytes, plannedStudyR2Bytes: 0,
    totalPublicAssets: entries.length, totalAssetFiles: totalFiles, manifestSha256: digest.digest('hex'),
    plannedWordR2Objects: 0, plannedWordR2Bytes: 0, plannedCharacterR2Objects: 0, plannedCharacterR2Bytes: 0, verified: true };
  fs.writeFileSync(path.join(root, '.open-next/public-word-assets.json'), JSON.stringify(report, null, 2));
  return report;
}
module.exports = { prepare, filesUnder, MAX_ASSET_FILES, MAX_WORD_BYTES, MAX_CHARACTER_BYTES };
if (require.main === module) {
  const root=path.resolve(__dirname, '..'), verify=process.argv.includes('--verify');
  console.log(JSON.stringify(prepare(root,{verify})));
  console.log(JSON.stringify(require('./prepare-public-page-delivery.cjs').preparePublicPageDelivery(root,{verify})));
  require('./prepare-anonymous-login-assets.cjs').prepareLogin(root,{verify})
    .then(report=>console.log(JSON.stringify(report))).catch(error=>{console.error(error);process.exitCode=1;});
}
