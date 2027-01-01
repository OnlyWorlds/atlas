/**
 * The line that says stories can stand in one another (`emptyBookLine`; when and how since 1.172.0): derived, no stored
 * flag. Nothing while a world has one story, nothing over an empty one, nothing once any stands in another.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { emptyBookLine } from '../../src/middle/writing-helpers';

const W = 'w-empty-book';
const LINE = 'Stories can stand inside one another, like chapters in a book.';
const n = (id: string, supertype: string, more: Record<string, unknown> = {}) =>
  ({ id, type: 'narrative', name: id, supertype, story: 'Fog.', ...more }) as unknown as Element;
function world(entry: Partial<WorldRegistryEntry> = {}): void {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
}
const said = (els: Element[], viewOnly = false) => emptyBookLine(els[0], els, W, viewOnly);
afterEach(() => patchSlice('registry', defaultRegistry()));

describe('emptyBookLine', () => {
  it('says so once there is a second story in the tree, whatever its tier and its text', () => {
    world();
    expect(said([n('b', 'Book')])).toBeNull();
    expect(said([n('b', 'Book'), n('x', 'Legend')])).toBeNull();
    expect(said([n('b', 'Book'), n('c', 'Book', { story: '' })])).toBe(LINE);
    expect(said([n('b', 'Book'), n('d', 'Draft')])).toBe(LINE);
  });
  it('nothing while this one\'s text is empty, or no text at all', () => {
    world();
    for (const story of ['', ' \n ', undefined, 7]) expect(said([n('b', 'Book', { story }), n('c', 'Book')]), String(story)).toBeNull();
  });
  it('nothing once any stands in another, this one or two elsewhere', () => {
    world();
    expect(said([n('b', 'Book'), n('c', 'Chapter', { parent_narrative: 'b' })])).toBeNull();
    expect(said([n('b', 'Book'), n('c', 'Book'), n('d', 'Draft', { parent_narrative: 'c' })])).toBeNull();
    expect(said([n('b', 'Book'), n('c', 'Book', { parent_narrative: 'gone' })])).toBe(LINE);
  });
  it('the same words whatever the world calls its tiers', () => {
    world({ writing_labels: { l1: 'Saga', l2: 'Act', l3: 'Story', l4: 'Draft' } } as never);
    expect(said([n('s', 'Saga'), n('t', 'Saga')])).toBe(LINE);
  });
  it('nothing for a Chapter, a Scene, a Draft or a narrative outside the tree, nor in a view-only world', () => {
    world();
    for (const t of ['Chapter', 'Scene', 'Draft', 'Legend']) expect(said([n('a', t), n('b', 'Book'), n('c', 'Book')]), t).toBeNull();
    expect(said([n('b', 'Book'), n('c', 'Book')], true)).toBeNull();
  });
});
