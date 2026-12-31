/**
 * A page's blocks laid along its text (`src/core/page-text.ts`, DESIGN_SHARING.md #74): what somebody else changed in a
 * page is shown where it stands, cards stay cards, and a page whose text says what its blocks write is read as it was.
 */
import { describe, it, expect } from 'vitest';
import { blocksOf, compilePageStory, editedSincePublish, pageBlocksPatch, pageContentSig, pagePubOf, type PageBlock } from '../../src/core/sharing';
import { buildPagePayload, pageSharesOf } from '../../src/core/share-payload';
import type { Element } from '../../src/core/types';

const el = (id: string, name: string, more: Record<string, unknown> = {}): Element => ({ id, type: 'character', name, ...more } as unknown as Element);
const heading = (id: string, text: string, level: 1 | 2 = 1): PageBlock => ({ id, kind: 'heading', text, level });
const prose = (id: string, markdown: string): PageBlock => ({ id, kind: 'prose', markdown, richtextJson: null });
const card = (id: string, elementId: string, more: Record<string, unknown> = {}): PageBlock => ({ id, kind: 'element-card', elementId, variant: 'compact', fields: [], ...more } as PageBlock);
const nameIn = (world: Element[]) => (id: string): string | null => world.find(e => e.id === id)?.name || null;

/** A page saved here with these blocks, in this world. */
const saved = (blocks: PageBlock[], world: Element[] = []): Element =>
  ({ id: 'pg', type: 'narrative', subtype: 'page', name: 'Page', ...pageBlocksPatch(blocks, nameIn(world)) } as unknown as Element);
/** The same page as releases before 1.164.0 saved it: no name kept with a block. */
const savedBefore = (blocks: PageBlock[], world: Element[] = []): Element =>
  ({ id: 'pg', type: 'narrative', subtype: 'page', name: 'Page', ...pageBlocksPatch(blocks, nameIn(world)), atlas_page_blocks: structuredClone(blocks) } as unknown as Element);
const withText = (page: Element, story: string): Element => ({ ...page, story } as unknown as Element);
const textOf = (page: Element): string => String((page as Record<string, unknown>).story);
/** Without the names kept for the next reading, which every save writes anew. */
const plain = (blocks: PageBlock[]): unknown[] => blocks.map(b => { const { said: _said, ...rest } = b as { said?: string }; return rest; });
const ids = (blocks: PageBlock[]): string[] => blocks.map(b => b.id);

const STRAHD = el('e-strahd', 'Strahd');
const IREENA = el('e-ireena', 'Ireena');
const WORLD = [STRAHD, IREENA];
const LINE = '[ Strahd · element card ]';

describe('the rule, on reading', () => {
  const blocks = [heading('h', 'The Domain'), prose('p', 'The mists.\n\nThey never lift.'), card('c', 'e-strahd', { variant: 'full', fields: ['description'] }), prose('q', 'The end.')];
  const page = saved(blocks, WORLD);

  it('no text, and blocks here: the blocks', () => {
    for (const story of ['', '  \n\n ', undefined, null, 7]) expect(plain(blocksOf({ ...page, story } as never, WORLD))).toEqual(blocks);
  });

  it('text and blocks that agree give back the very same blocks, whatever a line ends with', () => {
    for (const text of [textOf(page), textOf(page).replace(/\n/g, '\r\n'), textOf(page).replace(/\n/g, '  \n') + '\n\n']) {
      expect(plain(blocksOf(withText(page, text), WORLD))).toEqual(blocks);
    }
  });

  it('a new paragraph is prose where it stands, and the blocks round it are kept', () => {
    const read = blocksOf(withText(page, textOf(page).replace(LINE, `${LINE}\n\nWolves.\n\nOn the road.`)), WORLD);
    expect(plain(read.filter((_, i) => i !== 3))).toEqual(blocks);
    expect(read[3]).toMatchObject({ kind: 'prose', markdown: 'Wolves.\n\nOn the road.' });
    // The same reading gives the same id, so an edit finds it again.
    expect(ids(blocksOf(withText(page, textOf(page).replace(LINE, `${LINE}\n\nWolves.\n\nOn the road.`)), WORLD))).toEqual(ids(read));
  });

  it('a paragraph put inside a prose block changes that block, which keeps its id', () => {
    const read = blocksOf(withText(page, textOf(page).replace('They never', 'Wolves.\n\nThey never')), WORLD);
    expect(ids(read)).toEqual(['h', 'p', 'c', 'q']);
    expect(read[1]).toMatchObject({ markdown: 'The mists.\n\nWolves.\n\nThey never lift.', richtextJson: null });
  });

  it('a hard line break in what somebody wrote is kept', () => {
    expect(blocksOf(withText(page, textOf(page).replace('The end.', 'The  \nend.')), WORLD)[3]).toMatchObject({ id: 'q', markdown: 'The  \nend.' });
  });

  it('a single # line in the place of a heading is that heading, changed', () => {
    expect(blocksOf(withText(page, textOf(page).replace('# The Domain', '## Barovia')), WORLD)[0]).toEqual({ id: 'h', kind: 'heading', text: 'Barovia', level: 2 });
    const both = blocksOf(withText(page, textOf(page).replace('# The Domain', '# Barovia').replace('The mists.', 'The fog.')), WORLD);
    expect(ids(both)).toEqual(['h', 'p', 'c', 'q']);
    expect(both[1]).toMatchObject({ markdown: 'The fog.\n\nThey never lift.' });
    // Two are no single one: they are prose, and nothing is guessed.
    expect(blocksOf(withText(page, textOf(page).replace('# The Domain', '# Barovia\n\n# Ravenloft')), WORLD).map(b => b.kind)).toEqual(['prose', 'prose', 'element-card', 'prose']);
  });

  it('a block whose text or line is gone is gone', () => {
    expect(ids(blocksOf(withText(page, '# The Domain\n\nThe end.'), WORLD))).toEqual(['h', 'q']);
  });

  it('an empty block stays after its neighbour, or after the one before it', () => {
    const own = saved([prose('e0', ''), ...blocks, prose('e', ' ')], WORLD);
    expect(ids(blocksOf(withText(own, `${textOf(own)}\n\nWolves.`), WORLD)).slice(0, 6)).toEqual(['e0', 'h', 'p', 'c', 'q', 'e']);
    expect(ids(blocksOf(withText(own, '# The Domain'), WORLD))).toEqual(['e0', 'h', 'e']);
  });

  it('blocks somebody moved are kept, in the order of the text', () => {
    const parts = textOf(page).split(LINE);
    expect(plain(blocksOf(withText(page, `${LINE}\n\n${parts[0].trim()}${parts[1]}`), WORLD))).toEqual([blocks[2], blocks[0], blocks[1], blocks[3]]);
  });
});

describe('a card, circle, collection, map or chart is found by its line', () => {
  it('two cards of one element: the one that is left is the one that stood there', () => {
    const page = saved([card('full', 'e-strahd', { variant: 'full', fields: ['description'] }), prose('p', 'One.'), card('small', 'e-strahd'), prose('q', 'Two.')], WORLD);
    expect(ids(blocksOf(withText(page, `One.\n\n${LINE}\n\nTwo, changed.`), WORLD))).toEqual(['p', 'small', 'q']);
  });

  it('a renamed element\'s card is that card, before and after somebody saved the page under the new name', () => {
    const page = saved([card('a', 'e-strahd', { variant: 'full' }), card('b', 'e-ireena')], WORLD);
    const now = [el('e-strahd', 'The Count'), IREENA];
    for (const name of ['Strahd', 'The Count']) {
      expect(ids(blocksOf(withText(page, `[ Ireena · element card ]\n\nWolves.\n\n[ ${name} · element card ]`), now)).filter(id => id.length === 1)).toEqual(['b', 'a']);
    }
    // The page came before the element's new name did.
    expect(ids(blocksOf(withText(page, '[ The Count · element card ]\n\n[ Ireena · element card ]\n\nWolves.'), WORLD)).slice(0, 2)).toEqual(['a', 'b']);
  });

  it('of two renamed elements\' cards the one that is left is told by the name it was saved under', () => {
    const page = saved([card('a', 'e-strahd'), card('b', 'e-ireena', { variant: 'full' })], WORLD);
    const now = [el('e-strahd', 'The Count'), el('e-ireena', 'Tatyana')];
    expect(ids(blocksOf(withText(page, 'Wolves.\n\n[ Ireena · element card ]'), now)).slice(1)).toEqual(['b']);
  });

  it('a card somebody turned to another element is that element\'s, and mine is not written over it', () => {
    const page = saved([card('a', 'e-strahd', { variant: 'full' })], WORLD);
    const read = blocksOf(withText(page, '[ Ireena · element card ]'), WORLD);
    expect(read).toMatchObject([{ kind: 'element-card', elementId: 'e-ireena', variant: 'compact' }]);
    expect(compilePageStory(read, nameIn(WORLD))).toBe('[ Ireena · element card ]');
  });

  it('a name another element took since is no other card where the page was not touched', () => {
    const now = [el('e-strahd', 'The Count'), el('e-new', 'Strahd')];
    expect(ids(blocksOf(saved([card('a', 'e-strahd')], WORLD), now))).toEqual(['a']);
  });

  it('a page saved before the names were kept: one other element with the name is somebody\'s new card, whatever its type, none a rename, several text', () => {
    const page = savedBefore([prose('p', 'One.'), card('a', 'e-strahd', { variant: 'full' })], WORLD);
    const read = (line: string, world: Element[]) => blocksOf(withText(page, `One.\n\n[ ${line} · element card ]`), world);
    expect(read('Ireena', WORLD)).toMatchObject([{ id: 'p' }, { kind: 'element-card', elementId: 'e-ireena', variant: 'compact' }]);
    expect(ids(read('The Count', WORLD))).toEqual(['p', 'a']);
    expect(read('Ravenloft', [...WORLD, el('e-r', 'Ravenloft', { type: 'location' })])).toMatchObject([{ id: 'p' }, { kind: 'element-card', elementId: 'e-r', variant: 'compact' }]);
    expect(read('Ireena', [...WORLD, el('e-2', 'Ireena')])).toMatchObject([{ id: 'p' }, { kind: 'prose', markdown: '[ Ireena · element card ]' }]);
    // The card's own element is gone from the world: the same.
    expect(read('Ireena', [IREENA])).toMatchObject([{ id: 'p' }, { kind: 'element-card', elementId: 'e-ireena' }]);
    expect(ids(read('Strahd', [IREENA]))).toEqual(['p', 'a']);
    expect(ids(read('The Count', [IREENA]))).toEqual(['p', 'a']);
  });

  it('a map, a circle, a collection and a chart keep what is set on them', () => {
    const world = [...WORLD, el('m', 'The $& Valley', { type: 'map' }), el('k', 'The ] Order · map', { type: 'collective' })];
    const blocks: PageBlock[] = [
      { id: 'map', kind: 'map', mapId: 'm', pinIds: ['x'], zoneIds: [], showLabels: false }, { id: 'circle', kind: 'circle', knowerId: 'k' },
      { id: 'set', kind: 'collection', elementIds: ['e-strahd', 'e-ireena'] }, { id: 'chart1', kind: 'chart', chartId: '1' }, { id: 'chart2', kind: 'chart', chartId: '2' },
    ];
    const page = saved(blocks, world);
    const renamed = world.map(e => ({ ...e, name: `${e.name}\nII` })) as Element[];
    for (const now of [world, renamed]) {
      expect(plain(blocksOf(page, now))).toEqual(blocks);
      const read = blocksOf(withText(page, `Before.\n\n${textOf(page)}\n\nAfter.`), now);
      expect(plain(read.slice(1, 6))).toEqual(blocks);
      expect([read[0], read[6]]).toMatchObject([{ markdown: 'Before.' }, { markdown: 'After.' }]);
    }
  });

  it('a text with lines like these by chance loses nothing', () => {
    const page = saved([prose('p', 'One.\n\n[ chart ]\n\nTwo.'), { id: 'c', kind: 'chart', chartId: '1' }], WORLD);
    expect(ids(blocksOf(page, WORLD))).toEqual(['p', 'c']);
    const text = '[ chart ]\n\n[ chart ]\n\n[ ]\n\n[  · map ]\n\n[ x · map ]\n\n[ chart ]\n\none [ chart ] more';
    for (const own of [page, saved([]), saved([prose('p', 'x')])]) {
      expect(compilePageStory(blocksOf(withText(own, text), WORLD), nameIn(WORLD))).toBe(text);
    }
  });
});

describe('a card on somebody else\'s machine', () => {
  const text = `# The Domain\n\nThe mists.\n\n${LINE}\n\nThe end.`;
  const read = (world: Element[], story = text) => blocksOf({ id: 'pg', type: 'narrative', subtype: 'page', story } as never, world);

  it('a line one element alone can be is its compact card, and compiles to the same line', () => {
    const blocks = read(WORLD);
    expect(blocks).toMatchObject([
      { id: 'story-pg', kind: 'prose', markdown: '# The Domain\n\nThe mists.' },
      { kind: 'element-card', elementId: 'e-strahd', variant: 'compact', fields: [] },
      { kind: 'prose', markdown: 'The end.' },
    ]);
    expect(ids(read(WORLD))).toEqual(ids(blocks));
    expect(compilePageStory(blocks, nameIn(WORLD))).toBe(text);
  });

  it('the text stays where it isn\'t: a name two share, none has, a hidden or a proposed one, the page\'s own, a line of another sort', () => {
    const whole = [{ id: 'story-pg', kind: 'prose', markdown: text, richtextJson: null }];
    expect(read([STRAHD, el('e-2', 'Strahd', { type: 'location' })])).toEqual(whole);
    expect(read([IREENA])).toEqual(whole);
    expect(read([el('e-1', 'Strahd', { hidden: true })])).toEqual(whole);
    expect(read([el('e-1', 'Strahd', { x_review_proposed: { by: 'x' } })])).toEqual(whole);
    expect(read([el('pg', 'Strahd')])).toEqual(whole);
    for (const other of ['[ Strahd · map ]', '[ Strahd · circle knowledge ]', '[ Strahd · collection ]', '[ chart ]', 'See [ Strahd · element card ]', '[ Strahd · element card ].']) {
      expect(read(WORLD, `One.\r\n\r\n${other}`)).toEqual([{ id: 'story-pg', kind: 'prose', markdown: `One.\r\n\r\n${other}`, richtextJson: null }]);
    }
  });

  it('a name with a line break has its line on one line, and is found again', () => {
    const world = [el('e-1', 'Strahd\r\n\r\nvon · Zarovich ]')];
    const page = saved([prose('p', 'One.'), card('c', 'e-1', { variant: 'full' })], world);
    expect(textOf(page)).toBe('One.\n\n[ Strahd von · Zarovich ] · element card ]');
    expect(read(world, textOf(page))[1]).toMatchObject({ elementId: 'e-1' });
    // As it was saved before, in two paragraphs, it is that card too.
    const before = withText(savedBefore([prose('p', 'One.'), card('c', 'e-1', { variant: 'full' })], world), 'One.\n\n[ Strahd\n\nvon · Zarovich ] · element card ]');
    expect(ids(blocksOf(before, world))).toEqual(['p', 'c']);
    expect(ids(blocksOf(withText(before, `${textOf(before)}\n\nTwo.`), world)).slice(0, 2)).toEqual(['p', 'c']);
  });

  it('a card somebody adds to a page that has blocks here is a card too', () => {
    const page = saved([prose('p', 'One.')], WORLD);
    expect(blocksOf(withText(page, `One.\n\n${LINE}`), WORLD)).toMatchObject([{ id: 'p' }, { kind: 'element-card', elementId: 'e-strahd', variant: 'compact' }]);
  });

  it('it shares no more than a compact card somebody adds', () => {
    const world = [el('e-strahd', 'Strahd', { description: 'SECRET', image_url: 'https://i.example/s.png' })];
    const theirs = { id: 'pg', type: 'narrative', subtype: 'page', name: 'Page', story: LINE } as unknown as Element;
    const mine = saved([card('c', 'e-strahd')], world);
    const [a, b] = [theirs, mine].map(p => buildPagePayload(p, [p, ...world]));
    expect(a.elements).toEqual(b.elements);
    expect(plain(a.blocks as PageBlock[]).map(x => ({ ...(x as object), id: '' }))).toEqual(b.blocks.map(x => ({ ...x, id: '' })));
    expect(JSON.stringify([a, b])).not.toMatch(/SECRET|said/);
    expect(pageSharesOf(theirs, [theirs, ...world]).rows.map(r => r.name)).toEqual(['Strahd']);
  });
});

it('published, a line of a card\'s form names no hidden or proposed element, and any other line stays', () => {
  const secret = [el('e-1', 'Strahd', { hidden: true }), el('e-2', 'Vasili', { x_review_proposed: { by: 'x' } }), el('e-3', 'Two', { hidden: true }), el('e-4', 'Two')];
  const text = `One.\n\n${LINE}\n\n[ Vasili · map ]\n\n[ Two · element card ]\n\n[ Nobody · element card ]\n\nOf Strahd.`;
  const page = saved([prose('p', text), prose('q', LINE)], secret);
  const { blocks } = buildPagePayload(page, [page, ...secret]);
  expect(blocks).toMatchObject([{ id: 'p', markdown: 'One.\n\n[ Two · element card ]\n\n[ Nobody · element card ]\n\nOf Strahd.' }]);
  expect(buildPagePayload(page, [page, el('e-1', 'Strahd')]).blocks).toMatchObject([{ markdown: text }, { markdown: LINE }]);
});

describe('edited since publish', () => {
  const pub = (sig: string) => pagePubOf({ atlas_page_pub: { id: 's', slug: 'a-page', content_sig: sig } } as never)!;
  /** The signature 1.161.0 stored. */
  const sigBefore = (page: Element, blocks: unknown): string => {
    const m = JSON.stringify({ name: page.name, blocks, theme: null, intent: null });
    let h = 5381;
    for (let i = 0; i < m.length; i++) h = ((h << 5) + h + m.charCodeAt(i)) | 0;
    return `${(h >>> 0).toString(36)}-${m.length.toString(36)}`;
  };

  it('a page published before says nothing until its text or its blocks change', () => {
    const raw = [{ id: 'p', kind: 'prose', markdown: 'One.' }, { id: 'c', kind: 'element-card', elementId: 'e-strahd', variant: 'full', fields: [] }];
    const page = savedBefore(raw as PageBlock[], WORLD);
    const was = pub(sigBefore(page, raw));
    for (const same of [page, withText(page, textOf(page).replace(/\n/g, '\r\n'))]) expect(editedSincePublish(same, was, WORLD)).toBe(false);
    expect(editedSincePublish(page, was, [el('e-strahd', 'The Count')])).toBe(false);
    expect(editedSincePublish(withText(page, `${textOf(page)}\n\nTwo.`), was, WORLD)).toBe(true);
    expect(editedSincePublish({ ...page, name: 'Other' }, was, WORLD)).toBe(true);
  });

  it('the name kept with a card is no edit, nor is a save under its element\'s new name', () => {
    const blocks = [prose('p', 'One.'), card('c', 'e-strahd')];
    const was = pub(sigBefore(savedBefore(blocks, WORLD), blocks));
    for (const now of [WORLD, [el('e-strahd', 'The Count')]]) expect(editedSincePublish(saved(blocks, now), was, now)).toBe(false);
  });

  it('what is published as it is shown is no edit once it is saved', () => {
    const page = withText(saved([prose('p', 'One.'), card('c', 'e-strahd')], WORLD), `One.\n\nTwo.\n\n${LINE}`);
    const was = pub(pageContentSig(page, WORLD));
    expect(editedSincePublish({ ...page, ...pageBlocksPatch(blocksOf(page, WORLD), nameIn(WORLD)) } as Element, was, WORLD)).toBe(false);
  });

  it('with no blocks here it was signed without its text: that alone is no edit, a line that is a card now is one', () => {
    const page = (story: string) => ({ id: 'pg', type: 'narrative', subtype: 'page', name: 'Page', story } as unknown as Element);
    const was = pub(sigBefore(page(''), null));
    expect(editedSincePublish(page('One.'), was, WORLD)).toBe(false);
    expect(editedSincePublish(page(`One.\n\n${LINE}`), was, WORLD)).toBe(true);
    const now = pub(pageContentSig(page('One.'), WORLD));
    expect(editedSincePublish(page('One.'), now, WORLD)).toBe(false);
    expect(editedSincePublish(page('Two.'), now, WORLD)).toBe(true);
  });
});

/** Seeded dice (mulberry32). */
function dice(seed: number): (n: number) => number {
  let a = seed;
  return n => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

const NAMES = ['Strahd', 'Strahd', 'Ireena · element card ]', 'A $& B', '[ chart ]', 'Two\nlines', 'Two\n\nparagraphs', '', '# Not a heading', ' spaced '];

describe('with dice', () => {
  it('two people, any edits that reach each other in turn: nothing either wrote is lost, and both have one page', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed);
      let world = NAMES.map((name, i) => el(`e-${i}`, name));
      const nameOf = (id: string): string | null => nameIn(world)(id);
      const people = [0, 1].map(() => ({ id: 'pg', type: 'narrative', subtype: 'page', name: 'Page' }) as unknown as Element);
      const kept = new Set<string>();
      let made = 0;
      const word = (): string => { const w = `w${++made}.`; kept.add(w); return w; };
      const gone = (text: string): void => { for (const w of text.match(/w\d+\./g) ?? []) kept.delete(w); };
      const text = (b: PageBlock): string => (b.kind === 'heading' ? b.text : b.kind === 'prose' ? b.markdown : '');
      for (let turn = 0; turn < 14; turn++) {
        const me = roll(2);
        for (let n = roll(3); n >= 0; n--) {
          const blocks = blocksOf(people[me], world);
          const i = roll(blocks.length + 1);
          const b = blocks[i];
          const act = roll(10);
          if (act < 3 || !b) {
            const paragraphs = Array.from({ length: 1 + roll(3) }, () => word());
            blocks.splice(i, 0, act === 0 ? heading(`n${made}`, word(), roll(2) ? 1 : 2) : prose(`n${made}`, paragraphs.join('\n\n')));
            if (act === 0) paragraphs.forEach(gone);
          } else if (act === 3) blocks.splice(i, 0, card(`n${++made}`, world[roll(world.length)].id, { variant: roll(2) ? 'full' : 'compact' }));
          else if (act === 4) { gone(text(b)); blocks.splice(i, 1); }
          else if (act === 5) { blocks.splice(i, 1); blocks.splice(roll(blocks.length + 1), 0, b); }
          else if (act === 6) { const at = roll(world.length); world = world.map((e, k) => (k === at ? { ...e, name: NAMES[roll(NAMES.length)] } as Element : e)); }
          else if (act === 7) blocks.splice(i, 0, prose(`n${++made}`, ['', '[ chart ]', '[ Strahd · element card ]'][roll(3)]));
          else if (b.kind === 'heading') { gone(b.text); blocks[i] = { ...b, text: word() }; }
          else if (b.kind === 'prose') {
            const parts = b.markdown.split('\n\n');
            const at = roll(parts.length + 1);
            if (roll(2) && at < parts.length) { gone(parts[at]); parts[at] = word(); } else parts.splice(at, 0, word());
            blocks[i] = { ...b, markdown: parts.join('\n\n') };
          }
          // A page left with no text says nothing to the other: their blocks stand (the rule's second point).
          if (!compilePageStory(blocks, nameOf).trim()) blocks.push(prose(`n${++made}`, word()));
          people[me] = { ...people[me], ...pageBlocksPatch(blocks, nameOf) } as Element;
        }
        people[1 - me] = withText(people[1 - me], textOf(people[me]).replace(/\r?\n/g, roll(2) ? '\n' : '\r\n'));
        for (const p of people) {
          const shown = blocksOf(p, world);
          const all = shown.map(text).join('\n\n').match(/w\d+\./g) ?? [];
          expect(all.slice().sort(), `seed ${seed}, turn ${turn}`).toEqual([...kept].sort());
          // Nor a line of a card, a map or a chart: each paragraph of the text is one of what is shown.
          expect(compilePageStory(shown, nameOf).replace(/\r/g, '').split('\n\n').length, `seed ${seed}, turn ${turn}`).toBe(textOf(p).replace(/\r/g, '').split('\n\n').length);
          // In the order of the text, each block once.
          expect(all).toEqual(textOf(p).match(/w\d+\./g) ?? []);
          expect(new Set(ids(shown)).size).toBe(shown.length);
          expect(ids(blocksOf(p, world))).toEqual(ids(shown));
        }
      }
    }
  });

  it('any page as it was saved before reads block for block the same, its elements renamed, unnamed or gone', () => {
    for (let seed = 1; seed <= 600; seed++) {
      const roll = dice(seed);
      const world = NAMES.map((name, i) => el(`e-${i}`, name));
      const id = (): string => world[roll(world.length)].id;
      const blocks = Array.from({ length: roll(9) }, (_, i): PageBlock => [
        () => heading(`${i}`, ['A', '', 'B  '][roll(3)], roll(2) ? 1 : 2), () => prose(`${i}`, ['One.', '', 'One.\n\nTwo.', '[ chart ]', '    code\n\n\n\n# x  \ny'][roll(5)]),
        () => card(`${i}`, id()), () => card(`${i}`, id(), { variant: 'full', fields: ['description'], showImage: false }),
        (): PageBlock => ({ id: `${i}`, kind: 'collection', elementIds: [id(), id()].slice(roll(3)) }), (): PageBlock => ({ id: `${i}`, kind: 'map', mapId: id(), pinIds: [id()] }),
        (): PageBlock => ({ id: `${i}`, kind: 'circle', knowerId: id() }), (): PageBlock => ({ id: `${i}`, kind: 'chart', chartId: 'x' }),
      ][roll(8)]());
      // Each name goes to one that nothing on the page had, or away with its element.
      const later = (from: Element[]): Element[] => from.filter(() => roll(4) > 0).map((e, i) => (roll(3) ? e : { ...e, name: roll(3) ? `New ${i}` : '' }) as Element);
      for (const now of [world, later(world), []]) expect(plain(blocksOf(saved(blocks, world), now)), `seed ${seed}`).toEqual(blocks);
      // Saved before, a name that another element has too tells nothing: here each has its own.
      const apart = world.map((e, i) => (e.name && i > 0 ? { ...e, name: `${i} ${e.name}` } : e) as Element);
      for (const now of [apart, later(apart), []]) expect(plain(blocksOf(savedBefore(blocks, apart), now)), `seed ${seed}`).toEqual(blocks);
    }
  });
});

describe('of any length', () => {
  const timed = (run: () => unknown): number => {
    let best = Infinity;
    for (let i = 0; i < 5; i++) { const at = performance.now(); run(); best = Math.min(best, performance.now() - at); }
    return best;
  };

  it('500 paragraphs in 100 blocks, somebody\'s among them, are read in under 5 ms', () => {
    const world = Array.from({ length: 2000 }, (_, i) => el(`e-${i}`, `Element ${i}`));
    const blocks = Array.from({ length: 100 }, (_, i) => (i % 4 ? prose(`p${i}`, Array.from({ length: 6 }, (_, k) => `Paragraph ${i}.${k} of the page, and some words more.`).join('\n\n')) : card(`c${i}`, `e-${i}`)));
    const page = saved(blocks, world);
    const changed = withText(page, `First.\n\n${textOf(page).replace('Paragraph 50.3', 'Changed')}\n\nLast.`);
    expect(blocksOf(changed, world)).toHaveLength(102);
    expect(timed(() => blocksOf(changed, world))).toBeLessThan(5);
    expect(timed(() => blocksOf(page, world))).toBeLessThan(1.5);
  });

  it('no text takes longer by the square', () => {
    const n = 40_000;
    const many = Array.from({ length: n }, (_, i) => `w${i}`).join('\n\n');
    const alike = Array.from({ length: n }, () => 'la').join('\n\n');
    const own = [saved([prose('p', many)]), saved([prose('p', alike)]), saved(Array.from({ length: 2000 }, (_, i) => prose(`p${i}`, 'la\n\nla\n\nlo'))), saved(Array.from({ length: 2000 }, (_, i) => card(`c${i}`, 'e-strahd')), WORLD)];
    const texts = [`${many}\n\nx`, `x\n\n${alike}\n\nx`, Array.from({ length: n }, () => LINE).join('\n\n'), `x${' '.repeat(400_000)}y\n\nz`, '[ '.repeat(200_000), '\n '.repeat(200_000) + 'x', '#'.repeat(400_000)];
    // A block of the same paragraph over and over, half as long as the text.
    const half = saved([prose('p', Array.from({ length: 100_000 }, () => 'la').join('\n\n'))]);
    const start = performance.now();
    expect(blocksOf(withText(half, `x\n\n${Array.from({ length: 200_000 }, () => 'la').join('\n\n')}`), WORLD).some(b => b.id === 'p')).toBe(true);
    expect(performance.now() - start).toBeLessThan(4000);
    for (const page of own) for (const text of texts) {
      const at = performance.now();
      const read = blocksOf(withText(page, text), WORLD);
      expect(performance.now() - at).toBeLessThan(4000);
      expect(read.length).toBeGreaterThan(0);
    }
  });
});
