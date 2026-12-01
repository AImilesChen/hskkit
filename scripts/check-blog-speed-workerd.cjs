const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, '.next'), { recursive: true });
const temp = fs.mkdtempSync(path.join(root, '.next', '.blog-cache-check-'));
for (const key of ['CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY','CLOUDFLARE_ACCOUNT_ID']) delete process.env[key];
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_LOG_PATH = path.join(temp, 'logs');
process.env.XDG_CONFIG_HOME = path.join(temp, 'config');
const { unstable_startWorker } = require('wrangler');
const captured = path.join(root, '../output/speed-check-20261201/blog-1.html');
const html = fs.existsSync(captured) ? fs.readFileSync(captured, 'utf8') : '<!doctype html><html><body><h1>Published HSKKit articles</h1></body></html>';
(async () => {
  await build({ stdin: { resolveDir: root, sourcefile: 'blog-cache-probe.ts', contents: `
import { publicBlogResponse } from './src/lib/runtime/public-blog-response.ts';
const html=${JSON.stringify(html)};
let visible=true,version=1,renders=0;
const database={prepare(){return {bind(){return {async all(){return {results:visible?[{id:'published',slug:'guide',published_at:'2020-01-01',updated_at:String(version),published_version_number:version}]:[]}}}}}}};
export default {async fetch(request){
 const url=new URL(request.url);
 if(url.pathname==='/__fixture'){if(url.searchParams.has('visible'))visible=url.searchParams.get('visible')==='1';if(url.searchParams.has('version'))version=Number(url.searchParams.get('version'));return Response.json({renders,visible,version});}
 const render=async()=>{renders++;const media=url.pathname.startsWith('/api/');return new Response(media?(visible?new Uint8Array([82,73,70,70,7,8,9]):'Not found'):(visible?html:'No published articles'),{status:media&&!visible?404:200,headers:{'content-type':media?'image/webp':'text/html; charset=utf-8','cache-control':media?'public, max-age=86400, s-maxage=31536000, immutable':'private, no-store','x-fixture-render':String(renders)}})};
 return await publicBlogResponse(request,{LEARNING_DB:database},'fixture-build',render)||await render();
}};` }, bundle: true, format: 'esm', platform: 'browser', outfile: path.join(temp, 'worker.mjs'), logLevel: 'silent' });
  const worker = await unstable_startWorker({ name: 'hskkit-blog-speed-local', config: '', entrypoint: path.join(temp, 'worker.mjs'), compatibilityDate: '2026-05-24', compatibilityFlags: ['nodejs_compat'], sendMetrics: false, envFiles: [], dev: { remote: false, persist: path.join(temp, 'state'), server: { port: 0 }, inspector: { hostname: '127.0.0.1', port: 0 }, watch: false, liveReload: false, logLevel: 'error' } });
  const base = await worker.url;
  const get = (p, headers = {}) => fetch(new URL(p, base), { headers: { accept: 'text/html', connection: 'close', ...headers }, signal: AbortSignal.timeout(15000) });
  try {
    let response = await get('/blog'); assert.equal(response.status, 200); assert.equal(await response.text(), html); assert.equal(response.headers.get('x-fixture-render'), '1');
    response = await get('/blog'); assert.equal(await response.text(), html); assert.equal(response.headers.get('x-fixture-render'), '1'); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    response = await get('/blog', { cookie: 'private=session' }); await response.text(); assert.equal(response.headers.get('x-fixture-render'), '2');
    const image = '/api/v1/blog/media/blog/2026/11/public-image.jpg?w=640&q=75&tv=2';
    response = await get(image); assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [82,73,70,70,7,8,9]); assert.equal(response.headers.get('x-fixture-render'), '3');
    response = await get(image); await response.arrayBuffer(); assert.equal(response.headers.get('x-fixture-render'), '3');
    await (await get('/__fixture?visible=0')).text();
    response = await get(image); assert.equal(response.status, 404); await response.text();
    response = await get('/blog'); assert.equal(await response.text(), 'No published articles');
    await (await get('/__fixture?visible=1&version=2')).text();
    response = await get('/blog'); assert.equal(await response.text(), html);
    const counts = await (await get('/__fixture')).json(); assert.equal(counts.renders, 6);
    console.log(JSON.stringify({ passed: true, runtime: 'local workerd', nativeCacheHitHtmlBytesIdentical: true, nativeImageCacheHitBytesIdentical: true, cookieBypassVerified: true, withdrawalAndRepublishVerified: true, renders: counts.renders, productionAccessed: false }));
  } finally { await worker.dispose(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
