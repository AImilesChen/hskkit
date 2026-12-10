const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { wordBuildRoutes } = require('./word-build-routes.cjs');
const {
  keepWorkerHeaders, publicDocumentPath, publicDocumentPrefix, publicDocumentRoute,
  publicDocumentSuffix, publicGuidePaths, publicStudyPaths, publicToolPaths, publicDocumentCampaignParameters,
} = require('../src/lib/runtime/public-page-delivery.ts');

const HEADER_BLOCK = `${publicDocumentPrefix}/*
  Cache-Control: private, no-store
  X-Content-Type-Options: nosniff
  X-HSKKit-Public-Document: 1
`;

function edgeRules() {
  const host = 'http.host eq "hskkit.com"';
  const uri = 'http.request.uri.path';
  const decoded = `url_decode(${uri})`;
  const namespace = `starts_with(lower(${decoded}), "${publicDocumentPrefix}/")`;
  const canonicalPaths = [...publicStudyPaths, ...publicGuidePaths].map(value => JSON.stringify(value)).join(' ');
  const routeGroups = `(${uri} in {${canonicalPaths}} or starts_with(${uri}, "/word/") or starts_with(${uri}, "/character/"))`;
  const toolPaths = `${uri} in {${publicToolPaths.map(value => JSON.stringify(value)).join(' ')}}`;
  const campaignNames = `http.request.uri.args.names[*] in {${publicDocumentCampaignParameters.map(value => JSON.stringify(value)).join(' ')}}`;
  const eligibleHeaders = [
    'not (ends_with(http.request.uri.path, "/") and http.request.uri.path ne "/")',
    'not lower(http.user_agent) contains "mj12bot"', 'not http.request.headers.truncated',
    ...keepWorkerHeaders.map(name => `not any(http.request.headers.names[*] wildcard "${name}")`),
  ];
  const exactDetails = 'not (http.request.uri.path wildcard "/word/*/*" or http.request.uri.path wildcard "/character/*/*")';
  const documentRule = (ref, description, query, routes, other = []) => ({
    ref,
    description,
    expression: `(${[host, 'http.request.method in {"GET" "HEAD"}', query, routes, ...other, ...eligibleHeaders].join(' and ')})`,
    action: 'rewrite',
    action_parameters: { uri: { path: { expression: `concat("${publicDocumentPrefix}", ${uri}, "${publicDocumentSuffix}")` } } },
  });
  return [
    {
      ref: 'hskkit_public_document_namespace',
      expression: `(${host} and ${namespace})`,
      description: 'HSKKit: keep the public document asset namespace off the public URLs',
      action: 'rewrite',
      action_parameters: { uri: { path: { value: `${publicDocumentPrefix}/denied` } } },
    },
    documentRule('hskkit_public_document_delivery', 'HSKKit: deliver immutable anonymous HTML before invoking the Worker',
      'http.request.uri.query eq ""', routeGroups, [exactDetails]),
    documentRule('hskkit_public_tool_delivery', 'HSKKit: deliver anonymous public tool HTML',
      'http.request.uri.query eq ""', toolPaths),
    documentRule('hskkit_public_campaign_delivery', 'HSKKit: deliver public HTML with campaign parameters',
      `any(${campaignNames}) and all(${campaignNames})`, `(${routeGroups} or ${toolPaths})`, [exactDetails]),
  ];
}

function preparePublicPageDelivery(root, { verify = false } = {}) {
  const output = path.join(root, '.open-next');
  const assets = path.join(output, 'assets');
  const assetRoot = path.join(assets, publicDocumentPrefix.slice(1));
  const build = fs.readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim();
  assert.match(build, /^[A-Za-z0-9_-]{21}$/);
  const proof = path.join(root, '.next/cache/public-word-prerender.json');
  const { manifest, build: proofBuild } = fs.existsSync(proof)
    ? JSON.parse(fs.readFileSync(proof, 'utf8'))
    : { manifest: JSON.parse(fs.readFileSync(path.join(root, '.next/prerender-manifest.json'), 'utf8')), build };
  assert.equal(proofBuild, build, 'Cannot package documents from a different build');
  const { pairedSlugs, legacyDetails } = wordBuildRoutes(root);
  const characters = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/dictionary/character-prebuild-slugs.json'), 'utf8'));
  const redirects = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/content/legacy-word-redirects.json'), 'utf8'));
  const routeGroups = {
    guides: [...publicStudyPaths, ...publicGuidePaths],
    tools: publicToolPaths,
    wordDetails: [...pairedSlugs, ...legacyDetails].map(slug => `/word/${slug}`),
    characters: characters.map(hanzi => `/character/${hanzi}`),
  };
  const digest = crypto.createHash('sha256');
  const totals = {};
  let count = 0;
  let bytes = 0;
  for (const [group, routes] of Object.entries(routeGroups)) {
    totals[group] = 0;
    for (const route of routes) {
      assert.ok(publicDocumentRoute(route), `Unsupported public document URL: ${route}`);
      // Existing redirects, intentionally withdrawn URLs and aliases which
      // redirect must always reach the original middleware.
      if (Object.hasOwn(redirects, route) || route === '/word/withdrawn-sample' || route === '/character/撤') continue;
      const entry = manifest.routes[route] || manifest.routes[encodeURI(route)];
      assert.equal(entry?.initialRevalidateSeconds, false, `Document is not immutable: ${route}`);
      const source = path.join(output, 'cache', build, `${route === '/' ? 'index' : route.slice(1)}.cache`);
      const value = JSON.parse(fs.readFileSync(source, 'utf8'));
      const headers = new Headers(value.meta?.headers);
      assert.equal(value.type, 'app', `Invalid Next document type: ${route}`);
      assert.equal(value.meta?.status ?? 200, 200, `Invalid public response status: ${route}`);
      assert.ok(!['set-cookie', 'location', 'x-nextjs-postponed', 'www-authenticate', 'content-security-policy',
        'content-security-policy-report-only', 'x-frame-options', 'permissions-policy', 'x-robots-tag'].some(name => headers.has(name)),
        `Stateful or partial response cannot be served as a static document: ${route}`);
      assert.ok(!/\b(?:private|no-store)\b/i.test(headers.get('cache-control') || ''), `Private document: ${route}`);
      assert.ok(typeof value.html === 'string' && /<html[ >]/i.test(value.html) && value.html.includes('</html>'),
        `Incomplete built HTML: ${route}`);
      const content = Buffer.from(value.html);
      assert.ok(content.length <= 25 * 1024 * 1024, `Public document exceeds the asset size limit: ${route}`);
      const target = path.join(assets, `${publicDocumentPath(route).slice(1)}.html`);
      if (verify) assert.deepEqual(fs.readFileSync(target), content, `Published HTML differs from original build: ${route}`);
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      digest.update(route).update('\0').update(crypto.createHash('sha256').update(content).digest());
      totals[group]++;
      count++;
      bytes += content.length;
    }
  }
  const files = fs.readdirSync(assetRoot, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory());
  assert.ok(files.every(entry => entry.isFile()) && files.length === count, 'Unexpected or stale public document assets');
  const totalAssetFiles = fs.readdirSync(assets, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length;
  assert.ok(totalAssetFiles <= 90000, `Static asset file budget exceeded: ${totalAssetFiles}`);

  const headersPath = path.join(assets, '_headers');
  const original = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, 'utf8') : '';
  if (verify) assert.ok(original.endsWith(HEADER_BLOCK), 'Missing public document headers');
  else if (!original.endsWith(HEADER_BLOCK)) fs.writeFileSync(headersPath, original.trimEnd() + '\n\n' + HEADER_BLOCK);

  const report = { build, count, bytes, routeGroups: totals, sha256: digest.digest('hex'), plannedR2Bytes: 0 };
  const outputs = { 'public-page-delivery.json': report, 'public-page-delivery-rules.json': edgeRules() };
  for (const [file, object] of Object.entries(outputs)) {
    const target = path.join(output, file);
    if (verify) assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), object);
    else fs.writeFileSync(target, JSON.stringify(object, null, 2) + '\n');
  }
  return report;
}

module.exports = { edgeRules, preparePublicPageDelivery };
if (require.main === module) {
  console.log(JSON.stringify(preparePublicPageDelivery(path.resolve(__dirname, '..'), { verify: process.argv.includes('--verify') })));
}
