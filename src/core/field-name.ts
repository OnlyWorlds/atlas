/**
 * A field's name as a person reads it, one copy for the editor and for the
 * words about a sync refusal that names a field.
 */
import { fieldLabel } from '@onlyworlds/sdk';
import { EXTENSION_FIELD_NAMESPACES } from './constants';

/** "image_url" → "Image URL", "x_mood" → "Mood": the SDK's `fieldLabel` after the prefix step. */
export function humanizeFieldName(name: string): string {
  // Drop extension-namespace prefixes (atlas_/x_/shadow_) when surfacing
  // fields in the UI — keeps labels clean ("x_mood" → "Mood"). The on-disk
  // field name still uses the prefix; the row tooltip discloses it (D9).
  const ns = EXTENSION_FIELD_NAMESPACES.find(p => name.startsWith(p));
  const cleaned = ns ? name.slice(ns.length) : name;
  // Sentence case, acronyms kept ("Birth date", "Image URL"): the house rule
  // (Titus, 2026-10-20), one copy for every tool since SDK 4.34
  // (seeded from this function, 2026-10-20); a word in capitals is
  // kept as written since 4.36 ("STR", 2026-10-20).
  return fieldLabel(cleaned);
}
