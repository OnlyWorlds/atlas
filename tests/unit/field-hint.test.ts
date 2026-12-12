import { describe, expect, it } from 'vitest';
import { fieldDescription, ELEMENT_SECTIONS } from '@onlyworlds/sdk';
import { fieldHint } from '../../src/editor/field-hint';

describe('a field\'s hover line', () => {
  it('is the standard\'s sentence, its pointer to the World\'s unit field left out', () => {
    expect(fieldDescription('character', 'height')).toMatch(/\(World length_unit\)/);
    expect(fieldHint('character', 'height')).toBe("The character's approximate or exact height, in the world's length unit");
    expect(fieldHint('creature', 'speed')).toBe("Typical movement speed, in the world's distance unit per round");
  });

  it('is the standard\'s sentence unchanged where it points at nothing', () => {
    expect(fieldHint('character', 'birthplace')).toBe(fieldDescription('character', 'birthplace'));
    expect(fieldHint('narrative', 'events')).toBe('Events relevant to the narrative');
  });

  it('adds what Atlas does of its own after the standard\'s sentence, for a Map\'s fields', () => {
    expect(fieldHint('map', 'background_color')).toBe(`${fieldDescription('map', 'background_color')}. In Atlas it paints a map with no picture, or one whose picture does not load; a map with a picture takes a colour from the picture's border.`);
    expect(fieldHint('map', 'parent_map')).toMatch(/^Map within which this map is contained\. Left empty, Atlas places it under/);
    expect(fieldHint('map', 'location')).toMatch(/click the pin, then Open\.$/);
    expect(fieldHint('map', 'depth')).toBe('In pixels. Atlas does not use it yet.');
    expect(fieldHint('marker', 'map')).toBe(fieldDescription('marker', 'map'));
  });

  it('is none for a field the standard does not define', () => {
    expect(fieldHint('character', 'x_mood')).toBeUndefined();
    expect(fieldHint('character', 'atlas_aliases')).toBeUndefined();
    expect(fieldHint('not_a_type', 'name')).toBeUndefined();
  });

  it('never shows a pointer in brackets, for any field the editor lays out', () => {
    const left: string[] = [];
    let seen = 0;
    for (const [type, sections] of Object.entries(ELEMENT_SECTIONS)) {
      for (const section of sections) {
        for (const f of section.fields) {
          const line = fieldHint(type, f);
          if (line) seen++;
          if (line && /\(World /.test(line)) left.push(`${type}.${f}: ${line}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(300);
    expect(left).toEqual([]);
  });
});
