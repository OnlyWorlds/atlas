/**
 * The text a person has open on a page, and the page as somebody else changed it meanwhile (DESIGN_SHARING.md #74).
 */
import { saysSame } from './page-text';

/** What each block of the page wrote when the text was opened, or last written: those before it, its own, those after. */
export interface OpenBase { before: readonly string[]; own: string; after: readonly string[] }
/** Before the paragraph `at` of mine come `put`, and `drop` takes that paragraph away. */
export interface MergeEdit { at: number; put: string[]; drop: boolean }
export interface Merged {
  /** What stands in the page of now where the open text stood. */
  stood: string;
  /** Mine with what they changed. */
  text: string;
  /** Some paragraph was changed by both, differently: both are in `text`. */
  both: boolean;
  edits: MergeEdit[];
}

export function mergeOpen(base: OpenBase, theirs: string, mine: string): Merged {
  const both = !saysSame(theirs, base.own) && !saysSame(mine, base.own);
  return { stood: theirs, text: both ? `${theirs}\n\n${mine}` : saysSame(mine, base.own) ? theirs : mine, both, edits: [] };
}
