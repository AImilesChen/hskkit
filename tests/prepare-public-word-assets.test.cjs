const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { prepare } = require('../scripts/prepare-public-word-assets.cjs');
const { edgeRules, preparePublicPageDelivery } = require('../scripts/prepare-public-page-delivery.cjs');
const { keepWorkerHeaders, publicDocumentCampaignParameters, publicDocumentPath, publicGuidePaths, publicToolPaths, restorePublicDocumentRequest } = require('../src/lib/runtime/public-page-delivery.ts');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hskkit-word-assets-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('hskkit-word-assets-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const build = 'TestBuild0123456789ab', slug = 'hsk2025.word.l6.3727.v1';
  for (const dir of ['.next', 'src/lib/dictionary', 'src/lib/content', `.open-next/cache/${build}/word/${slug}`, '.open-next/assets'])
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, '.next/BUILD_ID'), build);
  fs.writeFileSync(path.join(root, 'src/lib/dictionary/word-prebuild-slugs.json'), JSON.stringify([slug]));
  fs.writeFileSync(path.join(root, 'src/lib/dictionary/character-prebuild-slugs.json'), '["学"]');
  const routes = {};
  const studyPages = ['/', ...Array.from({length:7}, (_,i)=>`/vocabulary/${i+1}`)];
  fs.mkdirSync(path.join(root, 'src/lib/runtime'), {recursive:true});
  fs.writeFileSync(path.join(root, 'src/lib/runtime/word-route-validity.json'), '{"hsk3.word.l4.v1:4":[[49,49]]}');
  fs.writeFileSync(path.join(root, 'src/lib/content/legacy-word-redirects.json'), '{}');
  fs.writeFileSync(path.join(root, 'src/lib/runtime/public-study-page-policy.json'), JSON.stringify(studyPages));
  for(const route of studyPages) {
    routes[route] = {initialRevalidateSeconds:false};
    const relative = route === '/' ? 'index' : route.slice(1);
    const file = path.join(root, `.open-next/cache/${build}/${relative}.cache`);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, JSON.stringify({type:'app', html:'<html>HSKKit original study page</html>', rsc:'original study Flight'}));
  }
  routes['/character/学'] = { initialRevalidateSeconds: false };
  fs.mkdirSync(path.join(root, `.open-next/cache/${build}/character`), { recursive: true });
  fs.writeFileSync(path.join(root, `.open-next/cache/${build}/character/学.cache`),
    JSON.stringify({ type: 'app', html: '<html>HSKKit original character</html>', rsc: 'original character Flight' }));
  for (const tail of ['', '/practice']) {
    routes[`/word/${slug}${tail}`] = { initialRevalidateSeconds: false };
    fs.writeFileSync(path.join(root, `.open-next/cache/${build}/word/${slug}${tail}.cache`),
      JSON.stringify({ type: 'app', html: '<html>HSKKit existing renderer</html>', rsc: 'existing Flight data' }));
  }
  routes['/word/hsk3.word.l4.0049.v1'] = { initialRevalidateSeconds: false };
  fs.writeFileSync(path.join(root, `.open-next/cache/${build}/word/hsk3.word.l4.0049.v1.cache`),
    JSON.stringify({ type: 'app', html: '<html>HSKKit retained word</html>', rsc: 'retained word Flight' }));
  fs.writeFileSync(path.join(root, '.next/prerender-manifest.json'), JSON.stringify({ routes }));
  return { root, build, slug };
}
test('packages exact HTML/Flight bytes for both routes with zero planned R2 growth', t => {
  const { root, build, slug } = fixture(t);
  const report = prepare(root);
  assert.equal(report.wordAssets, 3); assert.equal(report.plannedWordR2Bytes, 0);
  assert.equal(report.legacyDetailAssets, 1); assert.ok(report.legacyDetailBytes > 0);
  assert.equal(report.characterAssets, 1); assert.equal(report.totalPublicAssets, 12);
  assert.equal(report.publicStudyPages, 8); assert.equal(report.plannedStudyR2Bytes, 0);
  assert.equal(report.plannedCharacterR2Bytes, 0);
  assert.deepEqual(fs.readFileSync(path.join(root, `.open-next/assets/cdn-cgi/_next_cache/${build}/character/学.cache`)),
    fs.readFileSync(path.join(root, `.open-next/cache/${build}/character/学.cache`)));
  assert.deepEqual(prepare(root, { verify: true }), report);
  const target = path.join(root, `.open-next/assets/cdn-cgi/_next_cache/${build}/word/${slug}.cache`);
  fs.writeFileSync(target, 'corrupt');
  assert.throws(() => prepare(root, { verify: true }), /Stale or corrupt/);
});

test('a missing character cache cannot silently fall back to expensive runtime generation', t => {
  const { root, build } = fixture(t);
  fs.unlinkSync(path.join(root, `.open-next/cache/${build}/character/学.cache`));
  assert.throws(() => prepare(root), /ENOENT/);
});
test('a missing retained detail prevents publishing the build', t => {
  const { root, build } = fixture(t);
  fs.unlinkSync(path.join(root, `.open-next/cache/${build}/word/hsk3.word.l4.0049.v1.cache`));
  assert.throws(() => prepare(root), /hsk3\.word\.l4\.0049\.v1\.cache/);
});
test('missing or periodically revalidating public pages stop publication', t => {
  const { root, build, slug } = fixture(t);
  const file = path.join(root, `.open-next/cache/${build}/word/${slug}/practice.cache`);
  fs.unlinkSync(file); assert.throws(() => prepare(root), /ENOENT/);
  fs.writeFileSync(path.join(root, '.next/prerender-manifest.json'), JSON.stringify({ routes: {} }));
  assert.throws(() => prepare(root), /missing or not immutable/);
});
test('an old-build or non-word cache accidentally bundled in assets stops publication', t => {
  const { root } = fixture(t); prepare(root);
  const unexpected = path.join(root, '.open-next/assets/cdn-cgi/_next_cache/old/private.cache');
  fs.mkdirSync(path.dirname(unexpected), { recursive: true }); fs.writeFileSync(unexpected, '{}');
  assert.throws(() => prepare(root), /Unexpected or obsolete/);
});
test('compacted runtime uses the full matching build proof and rejects stale proof', t => {
  const { root, build } = fixture(t);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.next/prerender-manifest.json')));
  const proof = path.join(root, '.next/cache/public-word-prerender.json');
  fs.mkdirSync(path.dirname(proof), { recursive: true });
  fs.writeFileSync(proof, JSON.stringify({ build, manifest }));
  fs.writeFileSync(path.join(root, '.next/prerender-manifest.json'), '{"routes":{}}');
  assert.equal(prepare(root).wordAssets, 3);
  fs.writeFileSync(proof, JSON.stringify({ build: 'old-build', manifest }));
  assert.throws(() => prepare(root), /Stale full word-route proof/);
});

function deliveryFixture(t) {
  const setup = fixture(t);
  const { root, build } = setup;
  const file = path.join(root, '.next/prerender-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const route of [...publicGuidePaths, ...publicToolPaths]) {
    manifest.routes[route] = { initialRevalidateSeconds: false };
    const file = path.join(root, '.open-next/cache', build, route.slice(1) + '.cache');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file,
      JSON.stringify({ type: 'app', html: `<html lang="en"><body>HSKKit ${route}</body></html>`, rsc: 'existing Flight' }));
  }
  fs.writeFileSync(file, JSON.stringify(manifest));
  return setup;
}

test('native delivery emits the original HTML and keeps practice and Flight on their existing routes', t => {
  const { root, build, slug } = deliveryFixture(t);
  const report = preparePublicPageDelivery(root);
  assert.deepEqual(report.routeGroups, { guides: 11, tools: 6, wordDetails: 2, characters: 1 });
  assert.equal(report.plannedR2Bytes, 0);
  const assets = path.join(root, '.open-next/assets');
  for (const route of ['/', '/dictionary', '/character/学', '/word/' + slug, '/word/hsk3.word.l4.0049.v1', '/vocabulary/1', ...publicToolPaths]) {
    const cache = JSON.parse(fs.readFileSync(path.join(root, '.open-next/cache', build, (route === '/' ? 'index' : route.slice(1)) + '.cache')));
    assert.deepEqual(fs.readFileSync(path.join(assets, publicDocumentPath(route).slice(1) + '.html')), Buffer.from(cache.html));
  }
  assert.equal(fs.existsSync(path.join(assets, publicDocumentPath('/word/' + slug + '/practice').slice(1) + '.html')), false);
  assert.deepEqual(preparePublicPageDelivery(root, { verify: true }), report);
  fs.writeFileSync(path.join(assets, publicDocumentPath('/levels').slice(1) + '.html'), 'altered');
  assert.throws(() => preparePublicPageDelivery(root, { verify: true }), /Published HTML differs/);
});

test('native delivery rejects private responses and retains existing legacy redirects', t => {
  const { root, build, slug } = deliveryFixture(t);
  // Retained learning IDs must never shadow redirects with a public rewrite asset.
  fs.writeFileSync(path.join(root, 'src/lib/runtime/word-route-validity.json'), '{"hsk3.word.l1.v1:4":[[421,421]]}');
  const report = preparePublicPageDelivery(root);
  assert.equal(report.routeGroups.wordDetails, 1);
  const file = path.join(root, '.open-next/cache', build, 'levels.cache');
  const original = JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify({ ...original, meta: { headers: { 'Set-Cookie': 'session=fixture' } } }));
  assert.throws(() => preparePublicPageDelivery(root), /Stateful or partial response/);
});

test('edge rewrites bypass stateful requests and fallback keeps canonical paths and status handling', () => {
  const [guard, delivery, tools, campaign] = edgeRules();
  assert.equal(guard.action_parameters.uri.path.value, '/_hskkit-public/denied');
  for (const rule of [delivery, tools, campaign]) {
    for (const name of keepWorkerHeaders) assert.ok(rule.expression.includes(`names[*] wildcard "${name}"`));
    assert.equal(rule.action_parameters.uri.path.expression, delivery.action_parameters.uri.path.expression);
    assert.equal(rule.action_parameters.uri.query, undefined);
  }
  for (const route of publicToolPaths) {
    assert.ok(tools.expression.includes(JSON.stringify(route)));
    assert.ok(campaign.expression.includes(JSON.stringify(route)));
    assert.ok(!delivery.expression.includes(JSON.stringify(route)));
  }
  assert.ok(tools.expression.includes('http.request.uri.query eq ""'));
  const allowed = `http.request.uri.args.names[*] in {${publicDocumentCampaignParameters.map(JSON.stringify).join(' ')}}`;
  assert.ok(campaign.expression.includes(`any(${allowed}) and all(${allowed})`));
  for (const target of ['/', '/levels', '/word/unavailable', '/character/%E5%AD%A6', ...publicToolPaths]) {
    const request = new Request('https://hskkit.com' + publicDocumentPath(target));
    const restored = restorePublicDocumentRequest(request);
    assert.equal(restored.url, 'https://hskkit.com' + target);
    const query = '?utm_source=test%26mode%3Dkeep&utm_campaign=demo&utm_source=repeat';
    const campaignRequest = new Request(request.url + query);
    assert.equal(restorePublicDocumentRequest(campaignRequest).url, restored.url + query);
  }
  for (const [target, init] of [
    ['/denied'], [publicDocumentPath('/account')], [publicDocumentPath('/levels') + '?preview=1'],
    [publicDocumentPath('/tools/unpublished')],
    [publicDocumentPath('/dictionary') + '?utm_source=test&q=learn'],
    [publicDocumentPath('/levels') + '?UTM_SOURCE=test'],
    [publicDocumentPath('/levels') + '?%75tm_source=test'],
    [publicDocumentPath('/levels') + '?&&'],
    [publicDocumentPath('/levels'), { headers: { Cookie: 'session=fixture' } }],
    [publicDocumentPath('/levels') + '?utm_source=test', { headers: { Cookie: 'session=fixture' } }],
    [publicDocumentPath('/levels'), { headers: { RSC: '1' } }],
    [publicDocumentPath('/levels'), { method: 'POST', body: 'fixture' }],
  ]) {
    const url = 'https://hskkit.com' + (target === '/denied' ? '/_hskkit-public' : '') + target;
    assert.equal(restorePublicDocumentRequest(new Request(url, init)).status, 404);
  }
  const original = new Request('https://hskkit.com/vocabulary/1?mode=flashcards', { headers: { RSC: '1' } });
  assert.equal(restorePublicDocumentRequest(original), original);
});
