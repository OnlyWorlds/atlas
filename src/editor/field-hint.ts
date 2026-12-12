/**
 * A field's hover line: the OnlyWorlds standard's own sentence for it (the SDK's
 * `fieldDescription`), as a person reads it. The standard's sentences point a developer
 * at the World's unit fields, "in the world's length unit (World length_unit)": the words
 * stay, the pointer in brackets is left out. `undefined` for a field the standard does not
 * define (a custom field among them).
 */

import { fieldDescription } from '@onlyworlds/sdk';

const UNIT_POINTER = /\s*\(World [a-z_]+\)/g;

export function fieldHint(type: string, field: string): string | undefined {
  const line = fieldDescription(type, field)?.replace(UNIT_POINTER, '').trim();
  return line || undefined;
}
