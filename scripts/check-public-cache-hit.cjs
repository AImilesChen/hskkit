// Exercise built Worker cache hits and private-media guards in local workerd.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const S=path.resolve(__dirname,'..'),root=path.join(S,'.open-next'),T=fs.mkdtempSync(path.join(root,'.cache-check-'));
process.chdir(S);process.env.WRANGLER_SEND_METRICS='false';process.env.WRANGLER_LOG_PATH=path.join(T,'logs');
// This is a local-only test. Do not let production credentials affect Wrangler
// discovery or local binding startup inside the production job environment.
for(const key of ['CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY','CLOUDFLARE_ACCOUNT_ID'])delete process.env[key];
const {unstable_startWorker}=require('wrangler');
const {publicDocumentPath,publicToolPaths}=require('../src/lib/runtime/public-page-delivery.ts');
const common={compatibilityDate:'2026-05-24',compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],sendMetrics:false,envFiles:[],dev:{remote:false,persist:path.join(T,'state'),server:{port:0},inspector:{hostname:'127.0.0.1',port:0},watch:false,liveReload:false,logLevel:'info'}};
const checkStarted=Date.now();
const wordRoutes=['/word/hsk2025.word.l1.0102.v1','/word/hsk2025.word.l1.0102.v1/practice','/word/hsk2025.word.l4.1763.v1','/word/hsk2025.word.l6.3727.v1','/word/hsk2025.word.l7.09094.v1/practice','/word/xue-xi','/word/hsk3.word.l4.0672.v1/practice'];
const legacyDetailRoutes=['/word/hsk3.word.l1.0035.v1','/word/hsk3.word.l2.0001.v1','/word/hsk3.word.l3.0001.v1','/word/hsk3.word.l4.0049.v1','/word/hsk3.word.l5.0425.v1'];
const characterRoutes=['/character/学','/character/半','/character/爱','/character/餐'];
const studyRoutes=Array.from({length:7},(_,i)=>`/vocabulary/${i+1}`);
const assetRoutes=[...wordRoutes,...legacyDetailRoutes,...characterRoutes,...studyRoutes];
const nativeDocumentRoutes=['/','/dictionary','/levels','/hsk-3-0','/vocabulary/1','/vocabulary/7',wordRoutes[0],legacyDetailRoutes[0],'/character/学',...publicToolPaths];
const progress=message=>console.log(`cache-check (${Math.round((Date.now()-checkStarted)/1000)}s): ${message}`);
async function bounded(label,promise,ms=30000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(`Local verification timed out: ${label}`)),ms);})]);}finally{clearTimeout(timer);}}
const workerAddresses=new WeakMap();
async function checkedFetch(worker,url,init){
 progress('request '+url);
 // Use workerd's HTTP listener, as for the cache writer below. The unstable
 // RPC fetch proxy can stall when a lazily loaded Next response is streamed.
 const requested=new URL(url);
 if (!workerAddresses.has(worker)) workerAddresses.set(worker,worker.url);
 const target=new URL(requested.pathname+requested.search,await workerAddresses.get(worker));
 const headers=new Headers(init?.headers);headers.set('host',requested.host);
 // Keep the transport independent between local assertions. Early anonymous
 // POST rejections do not consume a request body; reusing that emulator socket
 // can otherwise stall the following cookie-bearing GET before dispatch.
 headers.set('connection','close');
 const result=await bounded(url,fetch(target,{...init,headers,redirect:init?.redirect ?? 'follow'}));
 assert.equal(new URL(result.url).origin,target.origin,'Local verification left its isolated HTTP listener');
 progress('received '+result.status+' '+url);return result;
}
async function discard(response){if(response.body)await bounded('drain response body',response.arrayBuffer(),10000);}
(async()=>{
 // Bundling, hashing the growing media inventory and starting local workerd have
 // their own cost. Keep individual requests bounded instead of conflating setup
 // with a hung request. No production setting or application timeout is changed.
 const deadline=setTimeout(()=>{console.error('Local verification exceeded six minutes including setup.');process.exit(1);},360000);deadline.unref();
 progress('bundling local probe');
 const src=fs.readFileSync(path.join(root,'worker.js'),'utf8');assert.ok(src.includes('return reqOrResp;')&&src.includes('return handler(reqOrResp, env, ctx, request.signal);'));
 assert.ok(src.includes('if (anonymousResponse) return anonymousResponse;'));
 const importAnchor='const { handler } = await import("./server-functions/default/handler.mjs");';
 assert.ok(src.includes(importAnchor));
 const contextAnchor='return runWithCloudflareRequestContext(request, env, ctx, async () => {';
 assert.ok(src.includes(contextAnchor));
 const requestAnchor='async fetch(request, env, ctx) {';
 assert.ok(src.includes(requestAnchor));
 const isrProbe=`
 if (new URL(request.url).pathname === '/_local_isr_count') return Response.json({count:Number(await env.NEXT_INC_CACHE_R2_BUCKET.get('__local_isr_count').then(x=>x?.text())||0)});
 if (request.headers.get('x-isr') === '1' && new URL(request.url).pathname === '/levels') {
   const count=Number(await env.NEXT_INC_CACHE_R2_BUCKET.get('__local_isr_count').then(x=>x?.text())||0);
   await env.NEXT_INC_CACHE_R2_BUCKET.put('__local_isr_count',String(count+1));
   return new Response(null,{status:200,headers:{'x-nextjs-cache':'REVALIDATED'}});
 }
 if (new URL(request.url).pathname === '/levels') {
   const original=env.NEXT_INC_CACHE_R2_BUCKET;
   env={...env,NEXT_INC_CACHE_R2_BUCKET:new Proxy(original,{get(target,key){if(key==='get')return async(...args)=>{const item=await target.get(...args);return item?{json:async()=>({...await item.json(),revalidate:60}),uploaded:new Date(0)}:null;};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}})};
 }
 `;
 const observedSource=src.replace('if (study) return study;', 'if (study) { study.headers.set("x-local-next-dispatched","0"); study.headers.set("x-local-study-document","1"); return study; }')
  .replace(requestAnchor,requestAnchor+isrProbe+' console.error("local-probe: request received",new URL(request.url).pathname,Boolean(request.headers.get("cookie")));').replace(importAnchor,'console.error("local-probe: Next import starting"); '+importAnchor+' console.error("local-probe: Next import ready");').replace(contextAnchor,
  'if (/^\\/(word|character|vocabulary)\\//.test(new URL(request.url).pathname)) { const deny = () => { throw Error("Public immutable request touched R2"); }; env = { ...env, NEXT_INC_CACHE_R2_BUCKET: { get: deny, put: deny, head: deny, delete: deny, list: deny } }; } '+contextAnchor);
 const probe=path.join(root,'worker.cache-probe.js');fs.writeFileSync(probe,observedSource.replace('return reqOrResp;','reqOrResp.headers.set("x-local-next-dispatched","0"); return reqOrResp;').replace('if (documentResponse) return documentResponse;', 'if (documentResponse) { documentResponse.headers.set("x-local-next-dispatched","0"); return documentResponse; }').replace('if (anonymousResponse) return anonymousResponse;','if (anonymousResponse) { anonymousResponse.headers.set("x-local-next-dispatched","0"); return anonymousResponse; }').replace('if (missingWord) return missingWord;', 'if (missingWord) { missingWord.headers.set("x-local-next-dispatched","0"); return missingWord; }').replace('return handler(reqOrResp, env, ctx, request.signal);','console.error("local-probe: Next handler starting"); const result=await handler(reqOrResp, env, ctx, request.signal); console.error("local-probe: Next handler ready"); result.headers.set("x-local-next-dispatched","1"); return result;'));
 // Full coverage, byte integrity and the asset limit are checked separately by
 // prepare-public-word-assets --verify. The runtime probe needs only the exact
 // selected built entries, avoiding a second hash of the entire media library.
 const probeAssets=path.join(T,'assets'),fixtureBuild=fs.readFileSync(path.join(S,'.next/BUILD_ID'),'utf8').trim();
 const interSource=path.join(S,'public/fonts/inter');
 const interFiles=fs.readdirSync(interSource).filter(file=>file.endsWith('.woff2'));
 assert.equal(interFiles.length,7,'All approved Inter subsets must ship together');
 for(const file of interFiles){
  assert.deepEqual(fs.readFileSync(path.join(root,'assets/fonts/inter',file)),fs.readFileSync(path.join(interSource,file)),file);
 }
 for(const relative of ['_headers',...nativeDocumentRoutes.map(route=>publicDocumentPath(route).slice(1)+'.html')]) {
  const target=path.join(probeAssets,relative);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.join(root,'assets',relative),target);
 }
 for(const route of assetRoutes){const relative=`cdn-cgi/_next_cache/${fixtureBuild}${route}.cache`,target=path.join(probeAssets,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,'assets',relative),target);}
 for(const relative of [`cdn-cgi/_next_cache/${fixtureBuild}/index.cache`,...Array.from({length:5},(_,i)=>`cdn-cgi/_hskkit_login/${fixtureBuild}/${i}.json`)]) { const target=path.join(probeAssets,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,'assets',relative),target); }
 for(const relative of ['formal-media/course-chinese-1-b-v1/index.coursedoc','formal-media/course-chinese-2-b-v1/index.coursedoc','formal-media/course-chinese-2-c-v1/paper-data.json']){const file=path.join(probeAssets,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'LOCAL PRIVATE GUARD FIXTURE');}
 const localConfig=path.join(T,'wrangler.json');fs.writeFileSync(localConfig,JSON.stringify({name:'hskkit-local-cache-check',main:probe,minify:true,compatibility_date:'2026-05-24',compatibility_flags:common.compatibilityFlags,assets:{directory:probeAssets,binding:'ASSETS',run_worker_first:['/formal-media/*']},services:[{binding:'WORKER_SELF_REFERENCE',service:'hskkit-local-cache-check'}],durable_objects:{bindings:[{name:'NEXT_CACHE_DO_QUEUE',class_name:'DOQueueHandler'}]},migrations:[{tag:'local-v1',new_sqlite_classes:['DOQueueHandler']}],vars:{NEXT_INC_CACHE_R2_PREFIX:'system/opennext-cache'},r2_buckets:[{binding:'NEXT_INC_CACHE_R2_BUCKET',bucket_name:'hskkit-page-cache'}]}));
 const out=spawnSync(process.execPath,[path.join(S,'node_modules/wrangler/bin/wrangler.js'),'deploy',probe,'--config',localConfig,'--dry-run','--outdir',path.join(T,'bundle')],{cwd:S,encoding:'utf8',env:process.env,timeout:120000});assert.equal(out.status,0,((out.stdout||'')+(out.stderr||'')).slice(-4000));
 const measured=/Total Upload:\s*([\d.]+)\s*KiB/.exec(out.stdout||'');
 assert.ok(measured,'Wrangler did not report uncompressed bundle size');
 const uncompressedBytes=Math.ceil(Number(measured[1])*1024);
 assert.ok(uncompressedBytes<63*1024*1024,`Worker bundle must fit before any asset upload: ${uncompressedBytes} bytes`);
 fs.writeFileSync(path.join(root,'worker-size-check.json'),JSON.stringify({uncompressedBytes,maxBytes:63*1024*1024,passed:true}));
 progress('uncompressed Worker bundle '+uncompressedBytes+' bytes fits release budget');
 progress('seeding isolated local R2');
 const cacheRoot=path.join(root,'cache'),build=fs.readdirSync(cacheRoot).find(f=>!f.startsWith('__'));
 const files=['dictionary.cache','levels.cache','hsk-test-prep.cache','pricing.cache','chinese-course-tests.cache'];
 // Public words are deliberately absent from local R2. Exercise the expensive
 // paths observed in production as well as foundation words and legacy aliases.
 const writer=await unstable_startWorker({...common,name:'local-cache-fixture',config:'',entrypoint:path.join(S,'node_modules/@opennextjs/cloudflare/dist/cli/workers/r2-cache.js'),bindings:{R2:{type:'r2_bucket',bucket_name:'hskkit-page-cache'}}});
 try{for(const file of files){const key='/'+file.slice(0,-6),hash=crypto.createHash('sha256').update(key).digest('hex'),body=fs.readFileSync(path.join(cacheRoot,build,file));const r=await fetch(new URL('/populate',await writer.url),{method:'POST',headers:{'content-length':String(body.length),'x-opennext-cache-key':`system/opennext-cache/${build}/${hash}.cache`},body});assert.equal(r.status,200,await r.text());}}finally{await writer.dispose();}
 progress('starting built local worker');
 const worker=await unstable_startWorker({...common,name:'hskkit-local-cache-check',config:localConfig,entrypoint:path.join(T,'bundle/worker.cache-probe.js'),build:{bundle:false},assets:probeAssets});
 const checks=[];
 try{
  for(const route of nativeDocumentRoutes) {
   const rewriteTarget=publicDocumentPath(route);
   const r=await checkedFetch(worker,'http://localhost'+rewriteTarget);
   assert.equal(r.status,200,route);
   assert.equal(r.headers.get('x-hskkit-public-document'),'1',route);
   assert.equal(r.headers.get('x-local-next-dispatched'),null,route);
   assert.match(r.headers.get('content-type'),/text\/html/);
   assert.match(r.headers.get('cache-control'),/private.*no-store/);
   assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(path.join(probeAssets,rewriteTarget.slice(1)+'.html')));
   checks.push({route,status:200,delivery:'native-static-asset',exactBuiltBytes:true});
  }
  const campaignRoute=publicToolPaths[0];
  const campaignTarget=publicDocumentPath(campaignRoute);
  const campaign=await checkedFetch(worker,'http://localhost'+campaignTarget+'?utm_source=release-check&utm_campaign=campaign');
  assert.equal(campaign.status,200);
  assert.equal(campaign.headers.get('x-hskkit-public-document'),'1');
  assert.equal(campaign.headers.get('x-local-next-dispatched'),null);
  assert.deepEqual(Buffer.from(await campaign.arrayBuffer()),fs.readFileSync(path.join(probeAssets,campaignTarget.slice(1)+'.html')));
  checks.push({route:campaignRoute,status:200,delivery:'native-static-asset',campaignQuery:true,exactBuiltBytes:true});
  for (const suffix of ['', '/practice']) {
    const old = '/word/hsk3.word.l7.5090.v1' + suffix;
    for (const route of suffix ? [old] : [old, publicDocumentPath(old)]) {
      const r = await checkedFetch(worker, 'http://localhost' + route + '?utm_source=check', {redirect:'manual'});
      assert.equal(r.status, 301, route);
      const location = new URL(r.headers.get('location'), r.url);
      assert.equal(location.pathname + location.search, '/word/hsk2025.word.l7.10395.v1' + suffix + '?utm_source=check');
      assert.equal(r.headers.get('x-local-next-dispatched'), '0');
      await discard(r);
    }
  }
  const missingDocument=await checkedFetch(worker,'http://localhost'+publicDocumentPath('/word/hsk3.word.l7.9999.v1'));
  assert.equal(missingDocument.status,404);assert.match(missingDocument.headers.get('x-robots-tag'),/noindex/);
  assert.equal(await missingDocument.text(),fs.readFileSync(path.join(S,'.next/server/app/_not-found.html'),'utf8'));
  const deniedDocument=await checkedFetch(worker,'http://localhost/_hskkit-public/denied');
  assert.equal(deniedDocument.status,404);await discard(deniedDocument);
  for(const [index,query] of ['',...['L2FjY291bnQ','L3RvZGF5','L3N0YXJ0','L3Jldmlldw'].map(v=>`?returnTo=v1.${v}`)].entries()) {
   const snapshot=JSON.parse(fs.readFileSync(path.join(root,`assets/cdn-cgi/_hskkit_login/${fixtureBuild}/${index}.json`),'utf8'));
   const r=await checkedFetch(worker,'http://localhost/login'+query);
   assert.equal(r.status,200);assert.equal(r.headers.get('x-local-next-dispatched'),'0');
   assert.equal(await r.text(),snapshot.html);assert.match(r.headers.get('cache-control'),/private.*no-store/);
   checks.push({route:'/login'+query,status:200,nextServerDispatch:0,exactBuiltBytes:true});
  }
  const loginTemplate=JSON.parse(fs.readFileSync(path.join(root,`assets/cdn-cgi/_hskkit_login/${fixtureBuild}/2.json`),'utf8'));
  if(loginTemplate.loginTemplate){
   for(const destination of ['/dictionary',wordRoutes[0],wordRoutes[1],'/tools/chinese-stroke-order']){
    const token='v1.'+Buffer.from(destination).toString('base64url');
    const r=await checkedFetch(worker,'http://localhost/login?returnTo='+token);
    assert.equal(r.status,200);assert.equal(r.headers.get('x-local-next-dispatched'),'0');
    assert.equal(r.headers.get('set-cookie'),null);assert.match(r.headers.get('cache-control'),/private.*no-store/);
    assert.equal(await r.text(),loginTemplate.html.replaceAll('v1.L3RvZGF5',token));
    checks.push({route:'/login',destination,status:200,nextServerDispatch:0,verifiedReturnTo:true});
   }
  }
  const home=await checkedFetch(worker,'http://localhost/');assert.equal(home.status,200);assert.equal(home.headers.get('x-local-next-dispatched'),'0');
  assert.equal(await home.text(),JSON.parse(fs.readFileSync(path.join(cacheRoot,build,'index.cache'),'utf8')).html);
  checks.push({route:'/',status:200,nextServerDispatch:0,exactBuiltBytes:true});
  for(const file of files){const route='/'+file.slice(0,-6);progress(route);const r=await checkedFetch(worker,'http://localhost'+route),body=await bounded('read '+route,r.text());assert.equal(r.status,200,route);assert.equal(r.headers.get('x-local-next-dispatched'),'0',route);assert.ok(body.includes('HSKKit'));checks.push({route,status:200,nextServerDispatch:0});}
  // This is intentionally stale and uses the production queue, not a no-op.
  const stale=await checkedFetch(worker,'http://localhost/levels');assert.equal(stale.status,200);assert.equal(stale.headers.get('x-opennext-cache'),'STALE');await discard(stale);
  for(const route of assetRoutes){
   const cache=JSON.parse(fs.readFileSync(path.join(cacheRoot,build,route.slice(1)+'.cache'),'utf8'));
   if(route.endsWith('/practice')) {
    const direct=await checkedFetch(worker,'http://localhost'+route);
    assert.equal(direct.status,200,route);
    assert.equal(direct.headers.get('x-local-study-document'),'1',route);
    assert.equal(await direct.text(),cache.html,route+' original guest HTML');
    checks.push({route,status:200,delivery:'existing-practice-asset',exactBuiltBytes:true});
   }
   for(const flight of [false,true]){
    const r=await checkedFetch(worker,'http://localhost'+route+(flight?'?_rsc=fixture':'?source=local'),flight?{headers:{rsc:'1','next-router-prefetch':'1'}}:undefined);
    assert.equal(r.status,200,route);assert.equal(r.headers.get('x-local-next-dispatched'),'0',route);
    assert.equal(await bounded('read word '+route,r.text()),flight?cache.rsc:cache.html,route+' exact '+(flight?'Flight':'HTML'));
    if(flight)assert.ok(r.headers.get('content-type')?.includes('text/x-component'));
    checks.push({route,status:200,nextServerDispatch:0,flight,publicAssetR2Access:'blocked',exactBuiltBytes:true});
   }
  }
  const preview=await checkedFetch(worker,'http://localhost/word/hsk2025.word.l1.0102.v1',{headers:{cookie:'__prerender_bypass=fixture'}});
  assert.equal(preview.status,200,'Word full-server fallback remains readable');
  assert.equal(preview.headers.get('x-local-next-dispatched'),'1');
  assert.equal(await preview.text(),JSON.parse(fs.readFileSync(path.join(cacheRoot,build,'word/hsk2025.word.l1.0102.v1.cache'),'utf8')).html,'Word full-server fallback preserves exact HTML');
  const characterPreview=await checkedFetch(worker,'http://localhost/character/'+encodeURIComponent('学'),{headers:{cookie:'__prerender_bypass=fixture'}});
  assert.equal(characterPreview.status,200,'Character full-server fallback remains readable');
  assert.equal(characterPreview.headers.get('x-local-next-dispatched'),'1');
  assert.equal(await characterPreview.text(),JSON.parse(fs.readFileSync(path.join(cacheRoot,build,'character/学.cache'),'utf8')).html,'Character full-server fallback preserves exact HTML');
  for(const route of ['/formal-media/course-chinese-1-b-v1/index.coursedoc','/%66ormal-media/course-chinese-1-b-v1/index.coursedoc','/api/v1/course-tests/chinese-1/b/file/paper-data.json','/api/v1/course-tests/chinese-1/c/file/teacher.pdf','/formal-media/course-chinese-2-b-v1/index.coursedoc','/%66ormal-media/course-chinese-2-c-v1/paper-data.json','/api/v1/course-tests/chinese-2/b/file/paper-data.json','/api/v1/course-tests/chinese-2/c/file/teacher.pdf']){progress('guard '+route);const expected=route.startsWith('/api/')?401:404,r=await checkedFetch(worker,'http://localhost'+route);assert.equal(r.status,expected,route);await discard(r);checks.push({route,status:expected});}
  for(const query of ['?x=1','?_rsc=fixture']){const r=await checkedFetch(worker,'http://localhost/chinese-course-tests'+query);assert.equal(r.status,200);await discard(r);}
  progress('RSC response');const flight=await checkedFetch(worker,'http://localhost/chinese-course-tests?_rsc=fixture',{headers:{rsc:'1','next-router-prefetch':'1'}});assert.equal(flight.status,200);assert.ok(flight.headers.get('content-type')?.includes('text/x-component'));await discard(flight);
  progress('missing word document bypasses Next');
  for(const route of ['/word/not-a-published-word','/word/hsk3.word.l7.9999.v1','/word/hsk3.word.l7.9999.v1/practice',
   '/word/hsk3.word.l5.9999.v1/practice','/word/hsk3.word.l1.9999.v1/practice']){
   const response=await checkedFetch(worker,'http://localhost'+route);
   assert.equal(response.status,404);assert.equal(response.headers.get('x-local-next-dispatched'),'0');
   assert.match(response.headers.get('x-robots-tag'),/noindex/);
   assert.equal(await response.text(),fs.readFileSync(path.join(S,'.next/server/app/_not-found.html'),'utf8'));
   checks.push({route,status:404,nextServerDispatch:0});
  }
  progress('stateless account');const anon=await checkedFetch(worker,'http://localhost/api/v1/account');assert.equal(anon.headers.get('x-local-next-dispatched'),'0');assert.equal(anon.headers.get('cache-control'),'private, no-store');assert.equal((await anon.json()).account,null);
  const session=await checkedFetch(worker,'http://localhost/api/v1/account/session');assert.equal(session.status,200);assert.equal(session.headers.get('x-local-next-dispatched'),'0');assert.equal(session.headers.get('cache-control'),'private, no-store');assert.deepEqual(await session.json(),{account:null});
  const cookieSession=await checkedFetch(worker,'http://localhost/api/v1/account/session',{headers:{cookie:'consent=fixture'}});assert.equal(cookieSession.status,200);assert.equal(cookieSession.headers.get('x-local-next-dispatched'),'0');assert.equal(cookieSession.headers.get('cache-control'),'private, no-store');assert.deepEqual(await cookieSession.json(),{account:null});
  const guestSession=await checkedFetch(worker,'http://localhost/api/v1/account/session',{headers:{cookie:'hskkit_guest=fixture; _ga=fixture'}});assert.equal(guestSession.status,200);assert.equal(guestSession.headers.get('x-local-next-dispatched'),'0');assert.deepEqual(await guestSession.json(),{account:null});
  // Even an invalid identity credential must still reach the existing parser
  // and authentication route. The short fixture never reads a real database.
  for(const credential of ['hskkit_session=invalid','hskkit_account=invalid']){
   const identitySession=await checkedFetch(worker,'http://localhost/api/v1/account/session',{headers:{cookie:credential}});assert.equal(identitySession.status,200);assert.equal(identitySession.headers.get('x-local-next-dispatched'),'1');assert.deepEqual(await identitySession.json(),{account:null});
  }
  // These are independent assertions. Run the cookie-bearing request before
  // the early body-rejecting POST, which can leave the local emulator draining.
  const cookie=await checkedFetch(worker,'http://localhost/api/v1/account',{headers:{cookie:'consent=fixture'}});assert.equal(cookie.status,200);assert.equal(cookie.headers.get('x-local-next-dispatched'),'1');await discard(cookie);
  const queued=await checkedFetch(worker,'http://localhost/_local_isr_count');
  assert.equal((await queued.json()).count,1,'Stale ISR must schedule exactly one deduplicated refresh');
  checks.push({route:'/levels',staleCache:true,status:200,deduplicatedRevalidations:1});
  const reward=await checkedFetch(worker,'http://localhost/api/v1/account/learning-rewards',{method:'POST',body:'invalid-json'});assert.equal(reward.status,401);assert.equal(reward.headers.get('x-local-next-dispatched'),'0');await discard(reward);
 }finally{await worker.dispose();}
 console.log(JSON.stringify({environment:'local workerd',checks,queryChecks:2,flightResponse:true,statelessAccountChecks:8,identityCookiePreservesNext:true,nonIdentitySessionCookiesSkipNext:true,productionProbeHeaders:false}));
})().catch(error=>{console.error(error);process.exitCode=1});
