import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { listAudioAssets, trustedAudioExercise, trustedTodayAudioExercise } from "../src/lib/learning/audio.ts";
import { selectTodayContent } from "../src/lib/learning/today-content.ts";
import * as review from "../src/lib/learning/review-content-resolver.ts";
import type { Attempt } from "../src/lib/learning/domain.ts";

const inputs: Attempt[] = [];
const exercises = [];
for (let level = 1; level <= 9; level++) {
  const plan = selectTodayContent(level, 5);
  if (plan.status !== "ready") continue;
  for (const item of plan.items) for (const mode of ["audio", "context_audio"] as const) {
    const exercise = trustedTodayAudioExercise(item.assetId, mode);
    if (exercise) exercises.push(exercise);
  }
}
for (const item of listAudioAssets()) for (const mode of ["audio", "context_audio"] as const) {
  const exercise = trustedAudioExercise(item.id, mode);
  if (exercise) exercises.push(exercise);
}
for (const [index, exercise] of exercises.entries()) {
  const base: Attempt = { id: `synthetic-${index}`, idempotencyKey: `synthetic-${index}`, contentId: exercise.contentId,
    contentVersion: exercise.contentVersion, dimension: exercise.dimension, answer: "A", correctAnswer: exercise.correctAnswer,
    correct: false, observedAt: "2026-12-02T00:00:00Z" };
  inputs.push(base, { ...base, contentVersion: "unknown-version" }, { ...base, reviewSnapshot: {
    level: exercise.word.level, levelBand: String(exercise.word.level), skillLabel: "Listening", prompt: "Preserve the earlier prompt",
    answerMode: "choice", options: { ...exercise.options }, correctAnswer: exercise.correctAnswer,
    correctAnswerText: exercise.options[exercise.correctAnswer], explanation: "Preserve the earlier explanation", audioText: "Earlier audio" } });
}
inputs.push({ id: "unknown", idempotencyKey: "unknown", contentId: "catalog:missing", contentVersion: "unknown", dimension: "audio",
  answer: "A", correctAnswer: "B", correct: false, observedAt: "2026-12-02T00:00:00Z" });

function project() {
  const factory = (review as typeof review & { createReviewContentResolver?: () => {
    snapshot: typeof review.resolvedReviewSnapshotForAttempt; audio: typeof review.trustedReviewAudioExerciseForAttempt;
  } }).createReviewContentResolver;
  const resolver = factory ? factory() : {snapshot: review.resolvedReviewSnapshotForAttempt, audio: review.trustedReviewAudioExerciseForAttempt};
  return inputs.map(attempt => ({ snapshot: resolver.snapshot(attempt), audio: resolver.audio(attempt) }));
}
const output = project();
const signature = createHash("sha256").update(JSON.stringify(output)).digest("hex");
const rounds = [];
const repetitions = 20;
for (let i = 0; i < 5; i++) {
  const before = process.cpuUsage();
  let next = output;
  for (let repeat=0; repeat<repetitions; repeat++) next = project();
  const used = process.cpuUsage(before);
  assert.deepEqual(next, output);
  rounds.push((used.user + used.system) / 1000 / repetitions);
}
const report = { synthetic: true, inputs: inputs.length, repetitions, signature, cpu_ms: rounds,
  median_cpu_ms: [...rounds].sort((a,b) => a-b)[2], note: "Node process CPU for review snapshot/audio projection only; not production invocation CPU or billing savings" };
if (process.argv[3]) assert.equal(signature, JSON.parse(readFileSync(process.argv[3], "utf8")).signature);
writeFileSync(process.argv[2], JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
