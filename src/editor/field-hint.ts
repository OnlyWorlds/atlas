/**
 * A field's hover line: the OnlyWorlds standard's own sentence for it (the SDK's
 * `fieldDescription`), as a person reads it. The standard's sentences point a developer
 * at the World's unit fields, "in the world's length unit (World length_unit)": the words
 * stay, the pointer in brackets is left out. Where Atlas does something of its own with a
 * field, a short note follows the standard's sentence. `undefined` for a field the standard
 * does not define (a custom field among them).
 */

import { fieldDescription } from '@onlyworlds/sdk';

const UNIT_POINTER = /\s*\(World [a-z_]+\)/g;

/** What Atlas does with a field beyond the standard's sentence, by type and field. */
const ATLAS_NOTES: Readonly<Record<string, string>> = {
  'map.background_color': 'In Atlas it paints a map with no picture, or one whose picture does not load; a map with a picture takes a colour from the picture\'s border.',
  'map.parent_map': 'Left empty, Atlas places it under the map of its location\'s parent location.',
  'map.location': 'Its pin on another map opens this one: click the pin, then Open.',
  'map.depth': 'Atlas does not use it yet.',
};

export function fieldHint(type: string, field: string): string | undefined {
  const line = fieldDescription(type, field)?.replace(UNIT_POINTER, '').trim();
  if (!line) return undefined;
  const note = ATLAS_NOTES[`${type}.${field}`];
  return note ? `${line.replace(/\.$/, '')}. ${note}` : line;
}
