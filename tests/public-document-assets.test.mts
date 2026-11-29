import test from 'node:test';
import assert from 'node:assert/strict';
import { publicDocumentResponse, anonymousLoginQueries } from '../src/lib/runtime/public-document-assets.ts';

const request=(path:string,init?:RequestInit)=>new Request('https://hskkit.com'+path,init);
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
