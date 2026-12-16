import { DefaultScheduler } from 'ts-fsrs';
import { z } from 'zod';

/** FSRS card of one rule. Dates are ISO strings, so the card can be stored and synced as JSON. */
export const SrsCardSchema = z.strictObject({
  stability: z.number().nonnegative(),
  difficulty: z.number().nonnegative(),
  state: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  scheduleStatus: z.enum(['new', 'learning', 'review']),
  dueAt: z.iso.datetime(),
  lastReviewAt: z.iso.datetime().nullable(),
  cardId: z.string(),
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  scheduledDays: z.number().nonnegative(),
  learningStep: z.number().int().nonnegative(),
});
export type SrsCard = z.infer<typeof SrsCardSchema>;
export type Rating = 1 | 2 | 3 | 4;

export type Srs = {
  /** Reviews a card; without a card it creates one first. */
  review(card: SrsCard | undefined, rating: Rating, now: Date, ruleId: string): SrsCard;
  /** Probability (0–1) of remembering the rule now. */
  retrievability(card: SrsCard, now: Date): number;
};

/**
 * FSRS-6 with default parameters and whole-day intervals.
 * Short-term steps are off: repetition inside a session is the session queue's job.
 */
export async function createSrs(desiredRetention: number): Promise<Srs> {
  const scheduler = await DefaultScheduler({
    version: 'FSRS-6',
    desiredRetention,
    enableShortTerm: false,
    enableFuzz: false,
  });
  const load = (card: SrsCard) => ({
    ...card,
    dueAt: new Date(card.dueAt),
    lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null,
  });

  return {
    review(card, rating, now, ruleId) {
      const before = card ? load(card) : scheduler.newCard({ now, cardId: ruleId });
      const { card: after } = scheduler.review({ card: before, grade: rating, now });
      return SrsCardSchema.parse({
        ...after,
        dueAt: after.dueAt.toISOString(),
        lastReviewAt: after.lastReviewAt?.toISOString() ?? null,
      });
    },
    retrievability(card, now) {
      if (!card.lastReviewAt) return 0;
      const elapsed = scheduler.chrono.difference(new Date(card.lastReviewAt), now);
      return scheduler.model.forgettingCurve(load(card), Math.max(0, elapsed));
    },
  };
}
