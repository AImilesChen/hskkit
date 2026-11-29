const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('existing ISR queue deployment preserves its production migration and retains every guard',()=>{
 const workflow=fs.readFileSync('.github/workflows/deploy-production.yml','utf8');
 const standard=workflow.indexOf('- name: Upload and deploy Worker version');
 const migration=workflow.indexOf('- name: Reuse existing ISR queue with the verified Worker');
 assert.ok(workflow.indexOf('Verify existing ISR queue migration record before rebuilding')<workflow.indexOf('- name: Build Worker'));
 assert.match(workflow,/body\.result\?\.script\?\.migration_tag !== 'v1'/);
 const config=fs.readFileSync('wrangler.jsonc','utf8');
 assert.match(config,/"migrations": \[\{ "tag": "v1", "new_sqlite_classes": \["DOQueueHandler"\] \}\]/);
 assert.ok(workflow.indexOf('node scripts/run-cache-gate.cjs')<standard);
 assert.match(workflow.slice(standard,migration),/if: "!contains\(github\.event\.head_commit\.message, '\[cpu-cache-recovery\]'\)"/);
 const step=workflow.slice(migration,workflow.indexOf('- name: Verify dashboard API',migration));
 assert.match(step,/if: contains\(github\.event\.head_commit\.message, '\[cpu-cache-recovery\]'\)/);
 assert.match(step,/prepare-public-word-assets\.cjs --verify/);
 assert.match(step,/wrangler deploy --keep-vars/);
 assert.doesNotMatch(step.split('\n').filter(line=>!line.trim().startsWith('#')).join('\n'),/versions upload|r2 object|d1 execute|--force/);
});
