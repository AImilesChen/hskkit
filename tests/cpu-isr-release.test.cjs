const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('first ISR queue migration uses deploy after the existing guards and keeps all other releases on versions upload',()=>{
 const workflow=fs.readFileSync('.github/workflows/deploy-production.yml','utf8');
 const standard=workflow.indexOf('- name: Upload and deploy Worker version');
 const migration=workflow.indexOf('- name: Apply first ISR queue migration with the verified Worker');
 assert.ok(workflow.indexOf('node scripts/run-cache-gate.cjs')<standard);
 assert.match(workflow.slice(standard,migration),/if: "!contains\(github\.event\.head_commit\.message, '\[cpu-cache-recovery\]'\)"/);
 const step=workflow.slice(migration,workflow.indexOf('- name: Verify dashboard API',migration));
 assert.match(step,/if: contains\(github\.event\.head_commit\.message, '\[cpu-cache-recovery\]'\)/);
 assert.match(step,/prepare-public-word-assets\.cjs --verify/);
 assert.match(step,/wrangler deploy --keep-vars/);
 assert.doesNotMatch(step.split('\n').filter(line=>!line.trim().startsWith('#')).join('\n'),/versions upload|r2 object|d1 execute|--force/);
});
