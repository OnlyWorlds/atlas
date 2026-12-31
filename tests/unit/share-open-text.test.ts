/**
 * A page's text open in one person's builder while the other saves (`src/middle/share-open-text.ts`): one of them has
 * the page's blocks, the other its text alone, and either may be the one who types.
 */
import { describe, it, expect } from 'vitest';
import { asClosed, isNews, learnWritten, meetPage, nowFrom, openText, withOpen, type OpenText } from '../../src/middle/share-open-text';
import { inForms, learnForms } from '../../src/core/page-merge';
import { blocksOf, compilePageStory, pageBlocksPatch, type PageBlock } from '../../src/core/sharing';
import { unitsOf } from '../../src/core/page-units';
import type { Element } from '../../src/core/types';

const WORLD = [{ id: 'e-1', type: 'character', name: 'Strahd' }, { id: 'e-2', type: 'character', name: 'Ireena' }, { id: 'm', type: 'map', name: 'Valley' }] as unknown as Element[];
const nameOf = (id: string): string | null => WORLD.find(e => e.id === id)?.name ?? null;
const page = (more: object): Element => ({ id: 'pg', type: 'narrative', subtype: 'page', name: 'Page', ...more }) as unknown as Element;
const prose = (id: string, markdown: string): PageBlock => ({ id, kind: 'prose', markdown, richtextJson: null });
const card = (id: string, elementId: string): PageBlock => ({ id, kind: 'element-card', elementId, variant: 'full', fields: ['description'] });
const storyOf = (p: Element): string => String((p as Record<string, unknown>).story ?? '');

/** One save of the open text, as the room does it: what it says now, and the page. */
function save(at: OpenText, now: Element, written: string, closing = false): { text: string; page: Element; both: boolean } {
  const met = meetPage(at, now, written, WORLD);
  if (met.merged) nowFrom(at, met);
  let blocks = withOpen(at, met.base, met.text, null);
  const story = compilePageStory(blocks, nameOf);
  at.bases = [{ story, blocks }];
  if (closing) blocks = asClosed(at, now, blocks, story, WORLD);
  return { text: met.text, page: page({ ...now, ...pageBlocksPatch(blocks, nameOf) }), both: !!met.merged?.both };
}

it('a paragraph the editor writes its own way is no change, and is saved as it stands', () => {
  const forms = new Map<string, string>();
  learnForms(forms, '* one\n* two\n\nA  \nB\n\n__bold__', '- one\n- two\n\nA\nB\n\n**bold**');
  expect(inForms(forms, '- one\n- two\n\nA\nB\n\nNew.\n\n**bold**')).toBe('* one\n* two\n\nA\nB\n\nNew.\n\n__bold__');
  // With one the editor leaves out, the others are still told apart.
  const other = new Map<string, string>();
  learnForms(other, 'One.\n\n<!-- x -->\n\n* two', 'One.\n\n- two');
  expect(inForms(other, 'One.\n\n- two')).toBe('One.\n\n* two');
});

it('a page with no text says nothing: the open text and the blocks round it stand', () => {
  const blocks = [{ id: 'h', kind: 'heading', text: 'One', level: 1 } as PageBlock, prose('p', 'Two.')];
  const now = page(pageBlocksPatch(blocks, nameOf));
  const at = openText(now, blocks, 'p');
  const empty = page({ ...now, story: '' });
  expect(isNews(at, empty)).toBe(false);
  expect(storyOf(save(at, empty, 'Two, mine.').page)).toBe('# One\n\nTwo, mine.');
});

it('a list nobody else touched is saved as the editor writes it where it is typed in, and as it stood where it is not', () => {
  const stood = '* rope\n* salt\n\nThen\n\n+ oil\n+ lamp';
  const at = openText(page({ story: stood }), [prose('p', stood)], 'p');
  learnWritten(at, stood, '- rope\n- salt\n\nThen\n\n- oil\n- lamp');
  expect(storyOf(save(at, page({ story: stood }), '- rope\n- salt\n\nThen, mine\n\n- oil\n- lamp\n- nails').page)).toBe('* rope\n* salt\n\nThen, mine\n\n- oil\n- lamp\n- nails');
  // The other changed a point of each meanwhile: none of mine but the one I typed is a change.
  const other = openText(page({ story: stood }), [prose('p', stood)], 'p');
  learnWritten(other, stood, '- rope\n- salt\n\nThen\n\n- oil\n- lamp');
  const both = save(other, page({ story: stood.replace('salt', 'salt, coarse').replace('oil', 'oil, much') }), '- rope\n- salt\n\nThen\n\n- oil\n- lamp\n- nails');
  // What is under a point is indented its own way by the editor.
  const nested = '- rope\n  - tarred\n- salt';
  const third = openText(page({ story: nested }), [prose('p', nested)], 'p');
  learnWritten(third, nested, '- rope\n    - tarred\n- salt');
  const under = save(third, page({ story: nested.replace('tarred', 'dry') }), '- rope\n    - tarred\n- salt\n- oil');
  expect([under.text, under.both]).toEqual(['- rope\n  - dry\n- salt\n- oil', false]);
  expect([both.text, both.both]).toEqual(['* rope\n* salt, coarse\n\nThen\n\n- oil, much\n- lamp\n- nails', false]);
});

describe('with dice', () => {
  /** The paragraphs and points of a text, and one text of them again: points of one list with nothing between. */
  const partsOf = (text: string): string[] => unitsOf(text).map(u => text.slice(u.from, u.to));
  const oneOf = (parts: string[]): string => parts.map((p, i) => {
    const [mine, before] = [unitsOf(p)[0].list, i > 0 ? unitsOf(parts[i - 1])[0].list : ''];
    // A list stands right under the paragraph before it.
    return (i === 0 ? '' : mine && (mine === before || (mine === '-' && !before && !parts[i - 1].startsWith('['))) ? '\n' : '\n\n') + p;
  }).join('');
  function run(seed: number, moves: boolean, lists: boolean): void {
    let a = seed;
    const roll = (n: number): number => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
    let made = 0;
    const removed = new Set<string>();
    const drop = (text: string): void => { for (const w of text.match(/w\d+\./g) ?? []) removed.add(w); };
    const word = (): string => `w${++made}.`;
    const sentence = (): string => `Here is what ${word()} says of the valley and of all who live in it`;
    const paragraph = (): string => {
      const kind = lists ? roll(4) : 0;
      return kind === 1 || kind === 2 ? `- ${sentence()}${roll(4) ? '' : `\n    - ${sentence()}`}` : kind === 3 ? `${1 + roll(9)}. ${sentence()}` : sentence();
    };
    const wrote = new Set<string>();
    const writes = (text: string): void => { for (const w of text.match(/w\d+\./g) ?? []) wrote.add(w); };
    const start: PageBlock[] = [{ id: 'h', kind: 'heading', text: `Part ${word()}`, level: 1 }, prose('p', oneOf([paragraph(), paragraph(), paragraph(), ...(lists ? [paragraph(), paragraph()] : [])])), card('c', 'e-1'), prose('q', paragraph()), { id: 'v', kind: 'map', mapId: 'm', pinIds: ['x'] }];
    const people = [page(pageBlocksPatch(start, nameOf)), page({ story: compilePageStory(start, nameOf) })];
    let both = false;
    for (let sitting = 0; sitting < 3; sitting++) {
      const me = roll(2);
      const blocks = blocksOf(people[me], WORLD);
      const texts = blocks.filter(b => b.kind === 'prose' && b.markdown.trim());
      const own = texts[roll(texts.length)] as Extract<PageBlock, { kind: 'prose' }> | undefined;
      if (!own) continue;
      const at = openText(people[me], blocks, own.id);
      let typed = own.markdown;
      for (let step = 0; step < 6; step++) {
        const act = roll(5);
        if (act < 2) {
          const parts = partsOf(typed);
          const i = roll(parts.length + 1);
          if (i === parts.length || roll(3) === 0) parts.splice(i, 0, paragraph());
          else if (roll(4) === 0 && !parts[i].startsWith('[ ')) { drop(parts[i]); parts.splice(i, 1); } else if (!parts[i].startsWith('[ ')) parts[i] = parts[i].replace(/(w\d+\.)/, `$1 ${word()}`);
          typed = oneOf(parts);
          writes(typed);
        } else if (act < 4) {
          // The other saves meanwhile.
          const theirs = blocksOf(people[1 - me], WORLD);
          const i = roll(theirs.length + 1);
          const b = theirs[i];
          const what = roll(6);
          if (!b || what === 0) theirs.splice(i, 0, prose(`n${made}`, paragraph()));
          else if (what === 1) theirs.splice(i, 0, card(`k${seed}-${sitting}-${step}`, 'e-2'));
          else if (what === 2 && moves) { theirs.splice(i, 1); theirs.splice(roll(theirs.length + 1), 0, b); } else if (what === 3 && theirs.length > 3) { drop(b.kind === 'prose' ? b.markdown : b.kind === 'heading' ? b.text : ''); theirs.splice(i, 1); } else if (b.kind === 'prose') {
            const parts = partsOf(b.markdown);
            const k = roll(parts.length + 1);
            if (k === parts.length || roll(3) === 0) parts.splice(k, 0, roll(5) ? paragraph() : '[ Ireena · element card ]');
            else parts[k] = parts[k].replace(/(w\d+\.)/, `$1 ${word()}`);
            theirs[i] = { ...b, markdown: oneOf(parts) };
          }
          people[1 - me] = page({ ...people[1 - me], ...pageBlocksPatch(theirs, nameOf) });
          people[me] = page({ ...people[me], story: storyOf(people[1 - me]) });
          writes(storyOf(people[me]));
          if (roll(2) && isNews(at, people[me])) {
            const met = meetPage(at, people[me], typed, WORLD);
            nowFrom(at, met);
            typed = met.text;
            both ||= !!met.merged?.both;
          }
        }
        if (act === 4 || step === 5) {
          const done = save(at, people[me], typed, step === 5);
          typed = done.text;
          both ||= done.both;
          people[me] = done.page;
          people[1 - me] = page({ ...people[1 - me], story: storyOf(done.page) });
        }
      }
      for (const p of people) {
        for (const text of [storyOf(p), compilePageStory(blocksOf(p, WORLD), nameOf)]) {
          const said: string[] = text.match(/w\d+\./g) ?? [];
          expect([...wrote].filter(w => !removed.has(w) && !said.includes(w)), `seed ${seed}, sitting ${sitting}`).toEqual([]);
          if (!both && !moves) expect(new Set(said).size, `seed ${seed}, sitting ${sitting}: ${text}`).toBe(said.length);
        }
      }
    }
  }
  it('no word either wrote and nobody removed is lost, and none stands twice unless both changed its paragraph', () => {
    for (let seed = 1; seed <= 1500; seed++) { run(seed, false, false); run(seed, false, true); }
  });
  it('nor is one lost where whole blocks are moved', () => {
    for (let seed = 1; seed <= 1500; seed++) { run(seed, true, false); run(seed, true, true); }
  });
});
