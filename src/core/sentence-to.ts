/**
 * A sentence on its way to an element's Description (Atlas 1.183.0): pressed for somebody in an answer on Home, their
 * page opens with an editor over their text and the sentence at its end. Nothing is written until the person saves it
 * there. `kept` is told once a text that holds the sentence stands in the world.
 */
export interface SentenceTo { elementId: string; text: string; kept: () => void }

/** A page that never came (its element gone meanwhile) gets nothing later. */
const WAITS_MS = 10_000;
let waiting: (SentenceTo & { since: number }) | null = null;

export function sendSentence(s: SentenceTo): void { waiting = { ...s, since: Date.now() }; }

/** Is there one for this element's page? */
export const sentenceWaits = (elementId: string): boolean => waiting?.elementId === elementId;

/** Handed over once, to the page it is for. */
export function takeSentence(elementId: string): SentenceTo | null {
  if (!waiting || waiting.elementId !== elementId) return null;
  const s = waiting;
  waiting = null;
  return Date.now() - s.since > WAITS_MS ? null : s;
}

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim();

/** The text with the sentence at its end, on a line of its own. */
export const withSentence = (text: string, sentence: string): string => (text.trim() === '' ? sentence : `${text.trimEnd()}\n\n${sentence}`);
/** Does a text hold the sentence, however its lines break? One that was reworded is not it: then it stays where it came from too. */
export const holdsSentence = (text: unknown, sentence: string): boolean => typeof text === 'string' && oneLine(text).includes(oneLine(sentence));
