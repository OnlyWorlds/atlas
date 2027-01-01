/**
 * What a Character wants, asked in one line (Atlas 1.171.0): "What does Marit Oske want?", once it is written who
 * they are to somebody. Its pure rules: the field it fills, what it asks, and when a text may be written there. The
 * page draws it under the line for that word (`middle/element-detail-want.ts`), `ui/want-write.ts` writes it.
 */
import type { Element } from './types';
import { nameIn } from './strand-ties';

/** The one field the line writes. */
export const WANT_FIELD = 'motivations';

/** What the field holds: null for nothing, or for spaces alone. */
export function wantOf(el: Element | undefined): unknown {
  const raw = (el as Record<string, unknown> | undefined)?.[WANT_FIELD];
  return raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '') ? null : raw;
}

export const wantQuestion = (el: Element): string => `What does ${nameIn(el)} want?`;

/**
 * May `text` be written over what the field holds now? `sent`: what this line sent there itself, from whatever
 * opening of the page, and may stand there still, each with its turn; `turn`: this one's. A field that is empty, or says one of those, takes it;
 * the very same text stands there already; any other is somebody else's, and is never written over. An older text
 * tried again never goes over a newer one of one's own.
 */
export function wantTakes(now: unknown, text: string, sent: ReadonlyMap<unknown, number>, turn: number): 'write' | 'there' | 'newer' | 'theirs' {
  if (now === text) return 'there';
  if (now === null) return 'write';
  const at = sent.get(now);
  return at === undefined ? 'theirs' : at <= turn ? 'write' : 'newer';
}
