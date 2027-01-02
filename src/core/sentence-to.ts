/**
 * A sentence on its way to an element's text (Atlas 1.183.0): pressed for somebody in an answer on Home, their page opens
 * with the text's editor up and the sentence at its end. Nothing is written until the person keeps it there. `kept` is
 * told once they have.
 */
export interface SentenceTo { elementId: string; field: string; text: string; kept: () => void }

/** A page that never came (its element gone meanwhile) gets nothing later. */
const WAITS_MS = 10_000;
let waiting: (SentenceTo & { since: number }) | null = null;

export function sendSentence(s: SentenceTo): void { waiting = { ...s, since: Date.now() }; }

/** Is there one for this field? */
export const sentenceWaits = (elementId: string, field: string): boolean => waiting !== null && waiting.elementId === elementId && waiting.field === field;

/** Handed over once, to the field it is for. */
export function takeSentence(elementId: string, field: string): SentenceTo | null {
  if (!sentenceWaits(elementId, field)) return null;
  const s = waiting!;
  waiting = null;
  return Date.now() - s.since > WAITS_MS ? null : s;
}
