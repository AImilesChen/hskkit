import test from 'node:test';
import assert from 'node:assert/strict';
import { learningProgressIndex } from '../src/lib/learning/progress-index.ts';
import { dictionaryWordProgress } from '../src/lib/dictionary/p2-learning.ts';
import { topicWordProgressFromState } from '../src/lib/topics/progress.ts';
import type { LearningState } from '../src/lib/learning/domain.ts';

const now = '2026-11-29T12:00:00.000Z';
function fixture(seed: number): LearningState {
  let value = seed;
  const pick = (n: number) => ((value = (value * 1664525 + 1013904223) >>> 0) % n);
  const attempts = Array.from({ length: 180 }, (_, i) => {
    const assetId = `test-${pick(75)}`;
    const contentVersion = `v${pick(3)}`;
    return { id: `attempt-${i % 140}`, contentId: `word:${assetId}`, contentVersion,
      idempotencyKey: pick(3) ? `answered-${i}` : `dictionary-review:${assetId}:${contentVersion}` };
  });
  const cards = Array.from({ length: 90 }, (_, i) => ({ id: `card-${i}`, contentId: `word:test-${pick(75)}`,
    dueAt: i % 2 ? now : '2026-11-30T00:00:00Z', reviewCount: pick(3), gradeKeys: pick(2) ? ['grade'] : [] }));
  const dailySessions = Array.from({ length: 30 }, () => ({ items: Array.from({ length: 25 }, () => ({
    id: `dictionary:test-${pick(75)}`, status: ['pending', 'completed', 'skipped'][pick(3)],
  })) }));
  return { attempts, cards, dailySessions, mistakes: [], savedWordIds: ['test-1', 'test-1', 'test-70'] } as unknown as LearningState;
}

test('indexed results match existing dictionary and topic rules for mixed histories and duplicate records', () => {
  for (let seed = 1; seed <= 24; seed++) {
    const state = fixture(seed);
    const index = learningProgressIndex(state);
    for (let word = 0; word < 85; word++) {
      const assetId = `test-${word}`;
      assert.deepEqual(index.dictionary(assetId, now), dictionaryWordProgress(state, assetId, now));
      assert.deepEqual(index.topic(assetId), topicWordProgressFromState(state, assetId));
    }
    for (const attempt of state.attempts) assert.strictEqual(index.attemptsById.get(attempt.id), state.attempts.find(a => a.id === attempt.id));
  }
});

test('rebuilding after writes and for another owner never reuses an earlier snapshot', () => {
  const state: LearningState = { attempts: [], cards: [], mistakes: [], dailySessions: [] };
  const before = learningProgressIndex(state);
  state.savedWordIds = ['new'];
  assert.equal(learningProgressIndex(state).dictionary('new', now).saved, true);
  assert.equal(before.dictionary('new', now).saved, false);
  assert.equal(learningProgressIndex({ attempts: [], cards: [], mistakes: [], dailySessions: [] }).dictionary('new', now).saved, false);
});

test('word lookups do not rescan history after the request-local index has been built', () => {
  const state = fixture(42);
  const index = learningProgressIndex(state);
  for (const entries of [state.attempts, state.cards, state.dailySessions]) {
    entries.find = entries.some = entries.map = (() => { throw Error('History rescanned'); }) as never;
  }
  for (let word = 0; word < 1000; word++) {
    index.dictionary(`test-${word}`, now);
    index.topic(`test-${word}`);
  }
});
