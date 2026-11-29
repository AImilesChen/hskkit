/** Coalesce only overlapping calls; settled values are never cached. */
export function runSingleFlight<T>(slot: { current: Promise<T> | null }, read: () => Promise<T>): Promise<T> {
  if (slot.current) return slot.current;
  const pending = Promise.resolve().then(read);
  slot.current = pending;
  const release = () => { if (slot.current === pending) slot.current = null; };
  void pending.then(release, release);
  return pending;
}
