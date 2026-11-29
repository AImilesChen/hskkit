// Existing legacy-audio assertions are already failing on the production source.
// Reproduce both versions; reject any new failure instead of changing learning rules.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='b280a5842a6f7f08f964a1d902a81e1306eace90';
const files=['src/app/api/v1/learning/route.ts','src/app/components/learning-dashboard.tsx','src/app/vocabulary/[level]/page.tsx'];
const backups=files.map(file=>fs.readFileSync(path.join(root,file)));
const run=()=>spawnSync(process.execPath,['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','--test','--test-reporter=spec','tests/review-audio-identity.test.mts','tests/review-session-p0-p2.test.mts'],{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});
let before;
try {
  for(const file of files) fs.writeFileSync(path.join(root,file),execFileSync('git',['show',`${base}:${file}`],{cwd:root,maxBuffer:2*1024*1024}));
  before=run();
} finally {for(const [i,file] of files.entries())fs.writeFileSync(path.join(root,file),backups[i]);}
const after=run();
const failures=result=>[...result.stdout.matchAll(/^✖ (.+) \([\d.]+ms\)/gm)].map(match=>match[1]).sort();
assert.ok(!before.error&&!after.error,'Baseline comparison did not execute');
assert.deepEqual(failures(after),failures(before),'New review/audio regression');
assert.equal(after.status,before.status,'Changed review/audio exit status');
console.log(JSON.stringify({base,existingFailures:failures(before),newFailures:[],comparedUnmodifiedProduction:true}));
