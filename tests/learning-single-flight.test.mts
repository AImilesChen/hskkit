import test from 'node:test';
import assert from 'node:assert/strict';
import { runSingleFlight } from '../src/lib/learning/single-flight.ts';

test('overlapping restores share one read and a later restore obtains fresh state', async () => {
  const slot = { current: null as Promise<number> | null };
  let complete!: (value: number) => void;
  let reads = 0;
  const first = runSingleFlight(slot, () => { reads++; return new Promise(resolve => { complete = resolve; }); });
  const second = runSingleFlight(slot, async () => { reads++; return 2; });
  assert.strictEqual(first, second);
  await Promise.resolve();
  assert.equal(reads, 1);
  complete(1);
  assert.equal(await second, 1);
  assert.equal(slot.current, null);
  assert.equal(await runSingleFlight(slot, async () => ++reads), 2);
});

test('failed restores release the slot and separate components never share pending reads', async () => {
  const a = { current: null as Promise<number> | null };
  const b = { current: null as Promise<number> | null };
  const failed = runSingleFlight(a, async () => { throw Error('offline'); });
  assert.equal(await runSingleFlight(b, async () => 9), 9);
  await assert.rejects(failed, /offline/);
  assert.equal(a.current, null);
  assert.equal(await runSingleFlight(a, async () => 10), 10);
});
