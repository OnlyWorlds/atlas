/**
 * A chat that has gone on with a world is told who is already in it (1.131.0), and what it sends back under
 * those names comes in as them: nobody twice, and a link to somebody it did not write again still lands.
 */
import { describe, expect, it } from 'vitest';
import { heldNames } from '../../src/import/held-names';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { buildConvertNotesPrompt, buildWhatsNewPrompt, buildWhatsNewWithCopyPrompt } from '../../src/middle/import-room';
import type { Element } from '../../src/core/types';

const el = (n: number, type: string, name: string, rest: object = {}): Element => ({ id: `abcdef00-0000-4000-8000-${String(n).padStart(12, '0')}`, type, name, ...rest }) as unknown as Element;
const HERE = [
  el(1, 'character', 'Thea Marsh'), el(2, 'character', 'Osric, called "the Net"'), el(3, 'object', 'No. 1'),
  el(4, 'location', 'Lindmoor'), el(5, 'object', 'No. 1'), el(6, 'relation', '  '), el(7, 'map', 'The lake'),
];

describe('the names a prompt carries', () => {
  it('are said by type, each once, quoted, people first', () => {
    expect(heldNames(HERE)).toBe('Character: "Thea Marsh", "Osric, called \\"the Net\\""\nLocation: "Lindmoor"\nObject: "No. 1"');
    expect(heldNames([])).toBe('');
  });
  it('leave out what is hidden, only proposed, only known of, or a room\'s own', () => {
    expect(heldNames([
      el(1, 'character', 'A secret', { hidden: true }), el(2, 'character', 'A proposal', { x_review_proposed: { by: 'x' } }),
      el(3, 'character', 'A stub', { known_of: true }), el(4, 'narrative', 'A line', { supertype: 'Message', x_room_of: 'w' }), el(5, 'character', 'Thea'),
    ])).toBe('Character: "Thea"');
  });
  it('stop at the room a prompt has, and say how many are left out; 50,000 names take no moment', () => {
    const many = Array.from({ length: 50_000 }, (_, i) => el(i, 'character', `Person ${i}`));
    const at = performance.now();
    const said = heldNames(many);
    expect(performance.now() - at).toBeLessThan(1500);
    expect(said.length).toBeLessThan(40_200);
    const kept = said.split('\n')[0].split('", "').length;
    expect(said).toContain(`(and ${50_000 - kept} more, not listed here)`);
  });
});

describe('the two prompts', () => {
  const held = heldNames(HERE);
  it('say who is here, and nothing against it', () => {
    for (const p of [buildWhatsNewPrompt(held), buildConvertNotesPrompt(held)]) {
      expect(p).toContain(held);
      expect(p).toContain('or one already in my world');
      expect(p).toContain('No "World" block');
      expect(p).not.toContain('Optionally add a "World" block');
    }
    expect(buildWhatsNewPrompt(held)).not.toContain('notes');
  });
  it('the one with the whole copy keeps names and ids, and ends in the world', () => {
    const p = buildWhatsNewWithCopyPrompt('{"Character":[{"name":"Thea Marsh"}]}');
    expect(p).toContain('keeps its name and its "id" exactly as written there');
    expect(p).toContain('No "World" block');
    expect(p.endsWith('My world as it stands:\n{"Character":[{"name":"Thea Marsh"}]}')).toBe(true);
  });
  it('with nobody here, the notes\' prompt is what it was', () => {
    const p = buildConvertNotesPrompt();
    expect(p).toContain('- Only reference elements you also include. Prefer');
    expect(p).toContain('Optionally add a "World" block');
    expect(p).not.toContain('already in my world');
  });
});

it('an answer under those names is them: one new Event, linked to two it does not write again', () => {
  const answer = parsePayload({ Event: [{ name: 'Osric is seen', characters: ['Thea Marsh', 'Osric, called "the Net"'], locations: ['Lindmoor'] }], Object: [{ name: 'No. 1', description: 'Runs again.' }] });
  const plan = reconcile(answer, HERE.filter(e => e.id !== HERE[4].id), { onConflict: 'add' as never });
  expect([plan.report.created, plan.report.droppedLinks.length]).toEqual([1, 0]);
  expect(JSON.stringify(plan)).toContain(HERE[1].id);
});
