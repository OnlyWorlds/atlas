/**
 * The message line's words, by the message profile: an unproved sender never
 * reads as a proved one, an empty list is everyone, an id the world does not
 * hold is counted and never named. The rule: tests/unit/message-and-charter.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { messageParties } from '../../src/core/message-parties';
import { fillMessageParties, readsWholeWorld } from '../../src/middle/element-detail-message';
import type { Element, WorldRegistryEntry } from '../../src/core/types';

const el = (o: Record<string, unknown>): Element => o as unknown as Element;
const world = [
  el({ id: 'c1', type: 'character', name: 'Codex' }),
  el({ id: 'c2', type: 'character', name: 'Bea' }),
  el({ id: 'c3', type: 'character', name: 'Kit' }),
];
const members = [{ id: null, character: 'c1' }, { id: 'm2', character: 'c2' }, { id: 'm3', character: 'c3' }];

function said(o: Record<string, unknown>, roster: typeof members | null = null, wholeWorld = true): string {
  // As keel served it: a pull writes both stamps.
  const body = { id: 'n1', type: 'narrative', supertype: 'Message', server_updated_at: '2026-10-26T10:00:00Z', local_updated_at: '2026-10-26T10:00:00Z', ...o };
  const parties = messageParties(el(body), world, { members: roster, wholeWorld });
  if (!parties) return '(no line)';
  const line = document.createElement('p');
  fillMessageParties(line, parties, 'w1');
  return line.textContent ?? '';
}

describe('the message line says what the profile proves', () => {
  it('who wrote one nobody can confirm, where the members list knows: a seat by its name, as text and never as markup', () => {
    const seat = (kind: string, name: string | null) => [{ id: 'm9', character: null, kind, name }] as unknown as typeof members;
    const by = (kind: string, name: string | null): string => said({ narrator: 'c2', created_by: 'm9', characters: ['c3'] }, seat(kind, name));
    expect(by('agent', 'Lookout')).toBe('From Bea (not confirmed), written by the AI seat "Lookout" · To Kit');
    expect(by('agent', null)).toBe('From Bea (not confirmed), written by an AI seat · To Kit');
    expect(by('agent', '<img src=x onerror=alert(1)>')).toBe('From Bea (not confirmed), written by the AI seat "<img src=x onerror=alert(1)>" · To Kit');
    const line = document.createElement('p');
    fillMessageParties(line, messageParties(el({ id: 'n1', type: 'narrative', supertype: 'Message', narrator: 'c2', created_by: 'm9', characters: [], server_updated_at: '2026-10-26T10:00:00Z', local_updated_at: '2026-10-26T10:00:00Z' }), world, { members: seat('agent', '<b>Bea</b>') })!, 'w1');
    expect(line.querySelector('b')).toBeNull();
    expect([...line.querySelectorAll('a')].map(x => x.textContent)).toEqual(['Bea']);
  });
  it('a proved sender reads plainly, and only then', () => {
    expect(said({ narrator: 'c2', created_by: 'm2', characters: ['c3'] }, members)).toBe('From Bea · To Kit');
    expect(said({ narrator: 'c2', created_by: 'm2', characters: ['c3'] })).toBe('From Bea (not confirmed) · To Kit');
    expect(said({ narrator: 'c2', characters: ['c3'] }, members)).toBe('From Bea (not confirmed) · To Kit');
  });

  it('a mismatch names the key that wrote it', () => {
    expect(said({ narrator: 'c1', created_by: 'm3', characters: ['c2'] }, members))
      .toBe("Claims to be from Codex, written by Kit's key · To Bea");
    expect(said({ narrator: 'c1', created_by: 'm9', characters: ['c2'] }, [...members, { id: 'm9', character: 'c9' }]))
      .toBe("Claims to be from Codex, written by another member's key · To Bea");
  });

  it('an empty list is everyone, a list of nothing valid is nobody', () => {
    expect(said({ narrator: 'c1', characters: [] })).toBe('From Codex (not confirmed) · To everyone');
    expect(said({ narrator: 'c1', characters: [''] })).toBe('From Codex (not confirmed) · To nobody');
  });

  it('ids Atlas holds no Character for are counted, never named', () => {
    expect(said({ narrator: 'gone', characters: ['c2', 'x1', 'x2'] })).toBe('From someone not shown here (not confirmed) · To Bea and 2 others not shown here');
    expect(said({ narrator: 'c1', characters: ['x1'] })).toBe('From Codex (not confirmed) · To someone not shown here');
  });

  it('no Narrator is from nobody, never to everyone', () => {
    expect(said({ characters: ['c2'] })).toBe('From nobody · To Bea');
    expect(said({ characters: [] })).toBe('(no line)');
  });

  it('who reads the whole world: an owner or co-builder key, a world made here, an owner\'s export', () => {
    const linked = (member_role?: string) => ({ state: 'api-linked', api: { member_role } }) as unknown as WorldRegistryEntry;
    const local = { state: 'local-only' } as unknown as WorldRegistryEntry;
    expect(readsWholeWorld(linked('owner'), {})).toBe(true);
    expect(readsWholeWorld(linked('co_builder'), {})).toBe(true);
    expect(readsWholeWorld(linked('contributor'), {})).toBe(false);
    expect(readsWholeWorld(linked('guest'), {})).toBe(false);
    expect(readsWholeWorld(linked(undefined), {})).toBe(false);
    expect(readsWholeWorld(local, {})).toBe(true);
    expect(readsWholeWorld(local, { exported_as: { kind: 'owner' } })).toBe(true);
    expect(readsWholeWorld(local, { exported_as: { kind: 'member', role: 'co_builder' } })).toBe(true);
    expect(readsWholeWorld(local, { exported_as: { kind: 'member', role: 'contributor' } })).toBe(false);
    expect(readsWholeWorld(local, { exported_as: { kind: 'character' } })).toBe(false);
  });

  it('a key that does not read the whole world never says everyone or nobody alone (review gate G1)', () => {
    // keel strips links to what the key cannot see, so an empty list may be a private message.
    expect(said({ narrator: 'c1', characters: [] }, null, false)).toBe('From Codex (not confirmed) · To everyone, or someone hidden from you');
    expect(said({ characters: ['c2'] }, null, false)).toBe('From nobody, or someone hidden from you · To Bea');
  });

  // #888: keel names in `x_served_trimmed` each field it served with ids this key may not see left out.
  it('a list served trimmed says someone you cannot see, never everyone or nobody', () => {
    const trimmed = { x_served_trimmed: ['characters'] };
    expect(said({ narrator: 'c1', characters: [], ...trimmed }, null, false)).toBe('From Codex (not confirmed) · To someone you cannot see');
    expect(said({ narrator: 'c1', characters: [], ...trimmed })).toBe('From Codex (not confirmed) · To someone you cannot see');
    expect(said({ narrator: 'c1', ...trimmed }, null, false)).toBe('From Codex (not confirmed) · To someone you cannot see');
    expect(said({ narrator: 'c1', characters: ['c2'], ...trimmed }, null, false)).toBe('From Codex (not confirmed) · To Bea and someone you cannot see');
    expect(said({ narrator: 'c1', characters: ['c2', 'x1'], ...trimmed }, null, false))
      .toBe('From Codex (not confirmed) · To Bea, someone not shown here and someone you cannot see');
  });

  it('a sender served trimmed is from someone you cannot see, never from nobody, proved or not', () => {
    const trimmed = { narrator: null, x_served_trimmed: ['narrator'] };
    expect(said({ characters: ['c2'], ...trimmed }, null, false)).toBe('From someone you cannot see · To Bea');
    expect(said({ characters: ['c2'], created_by: 'm2', ...trimmed }, members, false)).toBe('From someone you cannot see · To Bea');
    // A field the mark does not name lost nobody: an empty list is everyone, unhedged (the gate's G2), and the line is drawn.
    expect(said({ characters: [], ...trimmed }, null, false)).toBe('From someone you cannot see · To everyone');
    expect(said({ narrator: null, characters: ['c2'], x_served_trimmed: ['characters'] }, null, false))
      .toBe('From nobody · To Bea and someone you cannot see');
    expect(said({ characters: [], narrator: null, x_served_trimmed: ['narrator', 'characters'] }, null, false))
      .toBe('From someone you cannot see · To someone you cannot see');
  });

  it('named recipients join with commas as before; " and " only before what is not named (the #888 gate\'s G1)', () => {
    expect(said({ narrator: 'c1', characters: ['c2', 'c3'] })).toBe('From Codex (not confirmed) · To Bea, Kit');
    expect(said({ narrator: 'c1', characters: ['c2', 'c3', 'c1'] })).toBe('From Codex (not confirmed) · To Bea, Kit, Codex');
    expect(said({ narrator: 'c1', characters: ['c2', 'c3'], x_served_trimmed: ['characters'] })).toBe('From Codex (not confirmed) · To Bea, Kit and someone you cannot see');
    expect(said({ narrator: 'c1', characters: ['x1', 'x2'], x_served_trimmed: ['characters'] })).toBe('From Codex (not confirmed) · To 2 not shown here and someone you cannot see');
  });

  it('a mark that names neither field changes nothing', () => {
    expect(said({ narrator: 'c1', characters: [], x_served_trimmed: [] })).toBe('From Codex (not confirmed) · To everyone');
    expect(said({ characters: ['c2'], x_served_trimmed: ['characters'].slice(1) })).toBe('From nobody · To Bea');
  });
});
