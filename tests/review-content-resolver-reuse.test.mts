import test from "node:test";
import assert from "node:assert/strict";
import { createReviewContentResolver, resolvedReviewSnapshotForAttempt, trustedReviewAudioExerciseForAttempt } from "../src/lib/learning/review-content-resolver.ts";
import { trustedTodayAudioExercise } from "../src/lib/learning/audio.ts";
import { selectTodayContent } from "../src/lib/learning/today-content.ts";
import type { Attempt } from "../src/lib/learning/domain.ts";

test("one learning projection reuses audio while preserving versions, choices and prompt", () => {
  for (let level=1; level<=9; level++) {
    const plan=selectTodayContent(level,5);
    if(plan.status!=="ready") continue;
    for(const item of plan.items) for(const mode of ["audio","context_audio"] as const) {
      const exercise=trustedTodayAudioExercise(item.assetId,mode);
      if(!exercise) continue;
      const attempt: Attempt={id:"same-id",idempotencyKey:"same-key",contentId:exercise.contentId,contentVersion:exercise.contentVersion,
        dimension:mode,answer:"A",correctAnswer:exercise.correctAnswer,correct:false,observedAt:"2026-12-02T00:00:00Z"};
      const resolver=createReviewContentResolver();
      assert.deepEqual(resolver.snapshot(attempt),resolvedReviewSnapshotForAttempt(attempt));
      assert.deepEqual(resolver.audio(attempt),trustedReviewAudioExerciseForAttempt(attempt));
      assert.equal(resolver.audio(attempt),resolver.audio(attempt));
      const wrongVersion={...attempt,contentVersion:"withdrawn-version"};
      assert.equal(resolver.audio(wrongVersion),undefined);
      assert.equal(resolver.snapshot(wrongVersion),undefined);
      assert.notEqual(createReviewContentResolver().audio(attempt),resolver.audio(attempt));
    }
  }
});
