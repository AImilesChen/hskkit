const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const base = 'ee20bd7762049d802383334493e8432840530084';
const allowed = new Set(['src/app/api/v1/learning/route.ts','src/lib/learning/audio.ts','src/lib/learning/review-content-resolver.ts','src/lib/runtime/anonymous-account.ts']);
const git = (...args) => execFileSync('git', args, {encoding:'utf8', maxBuffer:32*1024*1024});
const norm = text => text.replaceAll('\r\n','\n');
const targets=['src','public','content','next.config.ts','open-next.config.ts','wrangler.jsonc','package.json','package-lock.json'];
// Generated local media can be hydrated separately. Compare committed public
// assets by tree, and both staged and working application changes separately.
const changed=[git('diff','--name-only',base,'HEAD','--',...targets),git('diff','--cached','--name-only','--',...targets),
  git('diff','--name-only','--','src','next.config.ts','open-next.config.ts','wrangler.jsonc','package.json','package-lock.json')].join('\n');
for (const file of changed.trim().split('\n').filter(Boolean)) {
  assert.ok(allowed.has(file), 'Page, font, content, configuration or unexpected source changed: '+file);
}
const route='src/app/api/v1/learning/route.ts';
let original=norm(git('show',base+':'+route));
original=original.replace('import { resolvedReviewSnapshotForAttempt, trustedReviewAudioExerciseForAttempt }','import { createReviewContentResolver, resolvedReviewSnapshotForAttempt }')
 .replace('  const progress = learningProgressIndex(built.state);','  const progress = learningProgressIndex(built.state);\n  const reviewContent = createReviewContentResolver();')
 .replaceAll('const snapshot = attempt ? resolvedReviewSnapshotForAttempt(attempt) : undefined;', (line, offset, source) => offset < source.indexOf('function response(') ? line.replace('resolvedReviewSnapshotForAttempt','reviewContent.snapshot') : line)
 .replace('const audio = attempt && card.dimension !== "reading" ? trustedReviewAudioExerciseForAttempt(attempt) : undefined;','const audio = attempt && card.dimension !== "reading" ? reviewContent.audio(attempt) : undefined;');
assert.equal(norm(fs.readFileSync(route,'utf8')),original,'Learning route may only reuse its existing pure review lookups; fields, writes, permissions and rules must match production');
console.log(JSON.stringify({base,passed:true,pageFontLayoutCopyUnchanged:true,learningResponseFieldsAndWritesUnchanged:true,noR2OrConfigurationChanges:true}));
