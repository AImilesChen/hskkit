import test from 'node:test';
import assert from 'node:assert/strict';
import { publicDocumentResponse, anonymousLoginQueries } from '../src/lib/runtime/public-document-assets.ts';
import { anonymousStudyDocument } from '../src/lib/runtime/anonymous-study-document.ts';
import { keepWorkerHeaders } from '../src/lib/runtime/public-page-delivery.ts';
import { wordPrebuildParams, wordDetailPrebuildParams } from '../src/lib/dictionary/word-prebuild.ts';
import { legacyWordRedirect } from '../src/lib/content/legacy-word-redirect.ts';
import { learningEntryDestination } from '../src/lib/learning/dashboard.ts';

const request=(path:string,init?:RequestInit)=>new Request('https://hskkit.com'+path,init);
const html = '<!doctype html><html><head><link href="original.css"></head><body>学习 xué xí</body></html>';
const snapshot = {type:'app',html,rsc:'original flight',meta:{status:200,headers:{'x-robots-tag':'noindex'}}};
const study = (path:string,init?:RequestInit,assets?:{fetch(key:string):Promise<Response>}) => {
  const r=request(path,init);
  return anonymousStudyDocument(r,new URL(r.url),assets,'build1','original 404');
};

test('every immutable practice uses the existing build key and preserves its exact HTML',async()=>{
  let key='';
  const assets={async fetch(url:string){key=url;return Response.json(snapshot);}};
  for(const {slug} of wordPrebuildParams()){
    const path='/word/'+slug+'/practice';
    const response=await study(path,{},assets);
    assert.equal(response?.status,200,path);
    assert.equal(key,'http://assets.local/cdn-cgi/_next_cache/build1'+path+'.cache');
    assert.equal(response.headers.get('x-robots-tag'),'noindex');
    assert.equal(await response.text(),html);
  }
  for(const {slug} of wordDetailPrebuildParams()){
    const path='/word/'+slug;
    assert.equal(await study(path,{},assets),undefined,path);
    if(legacyWordRedirect(path)) assert.equal(await study(path+'/practice',{},assets),undefined,path);
  }
});

test('only bare guest navigation is eligible, including the existing guest destinations',async()=>{
  for(const [path,location] of [['/start',learningEntryDestination(false,{})],['/dashboard','/login?returnTo=%2Fdashboard']]){
    const result=await study(path);
    assert.equal(result?.status,307);
    assert.equal(result.headers.get('location'),location);
    assert.match(result.headers.get('cache-control')!,/private.*no-store/);
  }
  let reads=0;
  const assets={async fetch(){reads++;return Response.json(snapshot);}};
  for(const path of ['/start','/dashboard','/word/xue-xi/practice','/word/not-in-catalog']){
    for(const name of [...keepWorkerHeaders,'if-none-match','if-modified-since']){
      assert.equal(await study(path,{headers:{[name]:'present'}},assets),undefined,name);
    }
    for(const init of [{method:'POST'},{method:'HEAD'},{headers:{'user-agent':'MJ12bot/1.4'}}]){
      assert.equal(await study(path,init,assets),undefined,path);
    }
    for(const query of ['?dailyItemId=1','?dailySessionId=1','?from=saved','?_rsc=1','?utm_source=x']){
      assert.equal(await study(path+query,{},assets),undefined);
    }
  }
  for(const path of ['/word/withdrawn-sample','/word/%78ue-xi/practice','/word/hsk3.word.l7.5090.v1/practice',
    '/word/foo/practice/extra','/today','/review','/api/v1/learning','/formal-media/file']){
    assert.equal(await study(path,{},assets),undefined,path);
  }
  for(const path of ['/word/not-in-catalog','/word/hsk2025.word.l8.0001.v1/practice','/word/hsk3.word.l7.9999.v1']){
    const result=await study(path,{},assets);
    assert.equal(result?.status,404,path);
    assert.equal(await result.text(),'original 404');
    assert.match(result.headers.get('x-robots-tag')!,/noindex/);
  }
  assert.equal(reads,0);
});

test('missing, private, broken and partial practice assets retain the adapter fallback',async()=>{
  for(const value of [{}, {...snapshot,html:'truncated'}, {...snapshot,rsc:''}, {...snapshot,meta:{status:404}},
    ...[{'set-cookie':'session=x'},{'cache-control':'private'},{location:'/other'},{'x-nextjs-postponed':'1'}]
      .map(headers=>({...snapshot,meta:{headers}}))]){
    assert.equal(await study('/word/xue-xi/practice',{}, {async fetch(){return Response.json(value);}}),undefined);
  }
  for(const assets of [undefined,{async fetch(){return new Response(null,{status:404});}},{async fetch(){throw Error('down');}}]){
    assert.equal(await study('/word/xue-xi/practice',{},assets),undefined);
  }
});
test('anonymous login serves the original renderer bytes and original private response policy', async () => {
  for(const [index,query] of anonymousLoginQueries.entries()) {
    let asset='';
    const assets={async fetch(url:Request|string){asset=String(url);return Response.json({status:200,html:'<html>EXACT ORIGINAL LOGIN</html>',headers:[['content-type','text/html; charset=utf-8'],['cache-control','private, no-cache, no-store, max-age=0, must-revalidate']]});}};
    const result=await publicDocumentResponse(request('/login'+query),assets,'build1');
    assert.ok(asset.endsWith(`/build1/${index}.json`));
    assert.equal(await result?.text(),'<html>EXACT ORIGINAL LOGIN</html>');
    assert.match(result!.headers.get('cache-control')!,/private.*no-store/);
    assert.equal(result!.headers.get('set-cookie'),null);
  }
});
test('root documents preserve built HTML and require no R2 or Next handler', async () => {
  let key='';
  const assets={async fetch(url:Request|string){key=String(url);return Response.json({type:'app',html:'<html>EXACT CURRENT HOME</html>',rsc:'Flight',meta:{status:200,headers:{'x-nextjs-cache':'HIT'}}});}};
  const result=await publicDocumentResponse(request('/'),assets,'build2');
  assert.ok(key.endsWith('/build2/index.cache'));
  assert.equal(await result?.text(),'<html>EXACT CURRENT HOME</html>');
});
test('sessions, errors, referrals, query variants, actions, preview and RSC never use document snapshots', async () => {
  const forbidden={async fetch(){throw Error('Private/special request touched assets');}};
  const paths=['/login?error=google_failed','/login?logout=success','/login?deleted=success','/login?selectAccount=1','/login?ref=ABC','/login?returnTo=/today','/login?returnTo=v1.L3RvZGF5&returnTo=v1.L3N0YXJ0','/login/','/today','/api/v1/learning','/?utm_source=mail'];
  for(const path of paths) assert.equal(await publicDocumentResponse(request(path),forbidden,'b'),undefined,path);
  for(const key of ['cookie','authorization','rsc','next-action','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','x-prerender-revalidate','x-nextjs-data','range','if-none-match','if-modified-since']) {
    for(const path of ['/','/login']) assert.equal(await publicDocumentResponse(request(path,{headers:{[key]:'present'}}),forbidden,'b'),undefined,key);
  }
  for(const method of ['HEAD','POST']) assert.equal(await publicDocumentResponse(request('/login',{method}),forbidden,'b'),undefined);
});
test('missing, malformed, personalized and error snapshots always retain the original handler', async () => {
  for(const value of [{status:500,html:'error',headers:[]},{status:200,html:'personal',headers:[['set-cookie','session=x'],['content-type','text/html']]},{}]) {
    assert.equal(await publicDocumentResponse(request('/login'),{async fetch(){return Response.json(value);}},'b'),undefined);
  }
  for(const assets of [{async fetch(){return new Response('missing',{status:404});}},{async fetch(){return new Response('invalid JSON');}},{async fetch(){throw Error('unavailable');}}]) {
    assert.equal(await publicDocumentResponse(request('/login'),assets,'b'),undefined);
  }
});
