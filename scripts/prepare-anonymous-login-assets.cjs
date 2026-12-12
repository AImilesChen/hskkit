// Render the existing production login page; never hand-author a second UI.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
const {anonymousLoginQueries:queries,loginTemplateIndex,loginTemplateMatches}=require('../src/lib/runtime/public-document-assets.ts');
async function prepareLogin(root,{verify=false}={}) {
  const build=fs.readFileSync(path.join(root,'.next/BUILD_ID'),'utf8').trim();
  const dir=path.join(root,'.open-next/assets/cdn-cgi/_hskkit_login',build);
  const reportFile=path.join(root,'.open-next/anonymous-login-assets.json');
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  if(verify) {
    const report=JSON.parse(fs.readFileSync(reportFile,'utf8'));
    assert.equal(report.build,build);
    const snapshots=report.entries.map(entry=>{
      const bytes=fs.readFileSync(path.join(dir,`${entry.index}.json`));
      assert.equal(hash(bytes),entry.sha256);
      return JSON.parse(bytes);
    });
    if(snapshots[loginTemplateIndex].loginTemplate) assert.ok(loginTemplateMatches(snapshots[loginTemplateIndex].html,snapshots[4].html));
    return report;
  }
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));
  const child=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{
    cwd:root,env:{...process.env,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']});
  let logs='';for(const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{logs=(logs+chunk.toString()).slice(-12000);});
  const entries=[];
  try {
    let ready=false;
    for(let i=0;i<100;i++) {
      if(child.exitCode!==null) throw Error('Production login renderer stopped: '+logs);
      try { await new Promise((resolve,reject)=>{const socket=net.connect(port,'127.0.0.1',()=>{socket.end();resolve();});socket.on('error',reject);});ready=true;break; }catch{}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(ready,'Production login renderer did not start');
    fs.mkdirSync(dir,{recursive:true});
    const snapshots=[];
    for(const query of queries) {
      const response=await fetch(`http://127.0.0.1:${port}/login${query}`,{redirect:'manual',signal:AbortSignal.timeout(30000)});
      assert.equal(response.status,200,'Anonymous login snapshot failed');
      assert.equal(response.headers.get('set-cookie'),null,'Login snapshot must be stateless');
      assert.ok(response.headers.get('content-type')?.includes('text/html'));
      const html=await response.text();
      assert.ok(html.includes('Continue your learning anywhere')&&html.includes('Continue with Google'));
      assert.ok(!html.includes(`127.0.0.1:${port}`),'Local origin leaked into login HTML');
      const headers=[...response.headers].filter(([key])=>!['connection','keep-alive','transfer-encoding','date','content-length','content-encoding'].includes(key));
      snapshots.push({status:200,html,headers});
    }
    // No extra R2 object or per-word HTML. If the renderer changes, keep exact snapshots only.
    const template=snapshots[loginTemplateIndex];
    template.loginTemplate=loginTemplateMatches(template.html,snapshots[4].html);
    if(!template.loginTemplate) console.warn('Login template differs across return destinations; using Next for other links.');
    for(const [index,query] of queries.entries()) {
      const bytes=Buffer.from(JSON.stringify(snapshots[index]));
      assert.ok(bytes.length<1024*1024,'Login snapshot unexpectedly large');
      fs.writeFileSync(path.join(dir,`${index}.json`),bytes);
      entries.push({index,query,bytes:bytes.length,sha256:hash(bytes)});
    }
  } finally {
    if(child.exitCode===null) { child.kill();await new Promise(resolve=>child.once('exit',resolve)); }
  }
  const report={build,entries,source:'Existing /login production renderer; anonymous requests only',plannedR2Bytes:0};
  fs.writeFileSync(reportFile,JSON.stringify(report,null,2));return report;
}
module.exports={prepareLogin};
if(require.main===module)prepareLogin(path.resolve(__dirname,'..'),{verify:process.argv.includes('--verify')}).then(report=>console.log(JSON.stringify(report))).catch(error=>{console.error(error);process.exitCode=1;});
