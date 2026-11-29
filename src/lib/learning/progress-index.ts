import type { LearningState } from "./domain.ts";

/** Request-local only: never retained across writes, users or local-day changes. */
export function learningProgressIndex(state: LearningState) {
  const firstCard = new Map<string, LearningState["cards"][number]>();
  const attempted = new Set<string>();
  const genuineAttempt = new Set<string>();
  const reviewed = new Set<string>();
  const completed = new Set<string>();
  const pending = new Set<string>();
  const saved = new Set(state.savedWordIds ?? []);
  const attemptsById = new Map<string, LearningState["attempts"][number]>();
  for (const attempt of state.attempts) {
    // Match Array.find's first-match behavior, including old duplicate records.
    if (!attemptsById.has(attempt.id)) attemptsById.set(attempt.id, attempt);
    attempted.add(attempt.contentId);
    const assetId = attempt.contentId.startsWith("word:") ? attempt.contentId.slice(5) : undefined;
    if (attempt.idempotencyKey !== `dictionary-review:${assetId}:${attempt.contentVersion}`) {
      genuineAttempt.add(attempt.contentId);
    }
  }
  for (const card of state.cards) {
    if (!firstCard.has(card.contentId)) firstCard.set(card.contentId, card);
    if (card.reviewCount > 0 || card.gradeKeys.length > 0) reviewed.add(card.contentId);
  }
  for (const session of state.dailySessions) for (const item of session.items) {
    if (item.status === "completed") completed.add(item.id);
    if (item.status === "pending") pending.add(item.id);
  }
  return {
    attemptsById,
    dictionary(assetId: string, now: string) {
      const contentId = `word:${assetId}`;
      const card = firstCard.get(contentId);
      const itemId = `dictionary:${assetId}`;
      return {
        saved: saved.has(assetId),
        today: completed.has(itemId) ? "completed" as const : pending.has(itemId) ? "pending" as const : "none" as const,
        learned: completed.has(itemId) || attempted.has(contentId) || Boolean(card),
        review: !card ? "none" as const : card.dueAt <= now ? "due" as const : "scheduled" as const,
        dueAt: card?.dueAt,
      };
    },
    topic(assetId: string) {
      const contentId = `word:${assetId}`;
      return { learned: completed.has(`dictionary:${assetId}`) || genuineAttempt.has(contentId) || reviewed.has(contentId) };
    },
  };
}
