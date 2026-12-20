/**
 * The author's preview and the served page draw a published story the same
 * (SHARING_CONTRACT: author preview ≡ served page). Payloads built here by
 * `buildPagePayload` hold every form of an element address a story can carry
 * to the wire (an id in capitals, a moment, a lens, the scheme or the type
 * word in capitals, a wrong type word, angle brackets, a title, a hand id,
 * an element held under an id in capitals, linked as written and in
 * lowercase), a link the scrub took off the page and every mark. Each prose
 * block and circle entry is
 * drawn by `renderPayloadPage` (the preview) and compared, in a canonical
 * form, with `tests/fixtures/prose-parity.fixture.json`. The page viewer
 * (OnlyWorlds/show-tool) keeps a copy of that file and draws the same
 * payloads by its own string half (`scripts/check-prose.mjs`): both sides
 * equal the one file, so they equal each other.
 *
 * The canonical form: a chip is `<chip id="…" icon="…">label</chip>` (the
 * preview's `<span class="atlas-element-chip">` and the viewer's
 * `<a class="show-chip">` differ in tag, never in what they say), and a text's
 * `&#39;`, `&quot;`, `&nbsp;` and marker references are read as their
 * characters, and `&lt;` and `&gt;` inside an attribute's value too (the
 * viewer's string, before its browser parses it; a `<` in text stays `&lt;`,
 * so drawn HTML and text never read alike).
 *
 * The undisclosed rule (a link to an element the page does not hold is its
 * label, and nothing of its address) is not held here: `buildPagePayload`
 * scrubs such a link before the wire, so neither reader meets one in these
 * payloads. It is held by the viewer's own row in `scripts/check-prose.mjs`
 * and by `tests/unit/story-markdown.test.ts` (`'text'` mode and its fuzz).
 *
 * A change to the cases: run with ATLAS_WRITE_PROSE_PARITY=1 to write the
 * file, read its diff, and copy it into the viewer's `scripts/`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ELEMENT_ICONS } from '@onlyworlds/sdk';
import { buildPagePayload, isPopulatedValue, type PagePayload, type PayloadElementEntry } from '../../src/core/share-payload';
import {
  renderPayloadPage, renderPayloadCard, openPinModal, cardFieldPlace, isInlineScalarValue,
} from '../../src/middle/share-page-render';
import { proseFragmentHtml } from '../../src/middle/writing-compiled';
import { humanizeFieldName } from '../../src/middle/element-detail-fields';
import type { ElementCardBlock } from '../../src/core/sharing';
import type { Element } from '../../src/core/types';

const FIXTURE = resolve(__dirname, '../fixtures/prose-parity.fixture.json');
const SDK_VERSION = '4.270.0';

const ADA = 'a1000000-0000-4000-8000-000000000001';
const WREN = 'a2000000-0000-4000-8000-000000000002';
const HARBOUR = 'b1000000-0000-4000-8000-000000000001';
const CIRCLE = 'c1000000-0000-4000-8000-000000000001';
const ENTRY = 'e1000000-0000-4000-8000-000000000001';
const ADA_UP = ADA.toUpperCase();
/** An element held under an id in capitals, as a folder written by another tool may hold one. */
const QUILL_HELD = 'A3000000-0000-4000-8000-00000000000C';

const el = (id: string, name: string, type = 'character', extra: Record<string, unknown> = {}): Element =>
  ({ id, type, name, ...extra }) as unknown as Element;

const page = (id: string, blocks: unknown[], refs: string[]): Element => ({
  id, type: 'narrative', name: 'page', subtype: 'page', atlas_page_blocks: blocks, atlas_page_refs: refs,
} as unknown as Element);

/** Every mark of the standard's set, and what it never draws, in one story. */
const EVERY_MARK = [
  '# The coast',
  '',
  '## Its people',
  '',
  '#### Deep heading',
  '',
  `**Bold**, *italic*, _under_, __init__, ~~struck~~, \`code <b>\` and [Ada](ow://character/${ADA}).`,
  'Roses are red',
  'Violets are blue',
  'A hard break  ',
  'and a backslash one\\',
  'end.',
  '',
  '- one item',
  '  its second line',
  '- two',
  'lazy line',
  '',
  '1990. The siege',
  '1991. The peace',
  '',
  '| who | where |',
  '|---|:-:|',
  `| [Ada](ow://character/${ADA}) | [the harbour](ow://location/${HARBOUR}) |`,
  `| [Wren](ow://character/${WREN}) | far |`,
  '',
  '> quoted',
  'lazy quote line',
  '',
  '***',
  '',
  '```js',
  'const a = "<b>";',
  '```',
  '',
  '![the map](https://example.com/p.png) and ![her](ow://character/' + ADA + ')',
  '',
  '[mail](mailto:a@b.c), [a@b.c](mailto:a@b.c), [top](#top), [x](javascript:alert(1)), [d](data:text/html,x).',
  '',
  '<img src=x onerror="alert(1)"><script>alert(1)</script>  0  & \' "',
].join('\n');

const ADDRESS_FORMS: Array<[string, string]> = [
  ['plain', `[Ada](ow://character/${ADA}) came.`],
  ['an id in capitals', `[Ada](ow://character/${ADA_UP}) came.`],
  ['a moment', `[Ada then](ow://character/${ADA}@12) came.`],
  ['a lens', `[Ada seen](ow://character/${ADA}?lens=${ADA}) came.`],
  ['the scheme in capitals', `[Ada](OW://character/${ADA}) came.`],
  ['the type word in capitals', `[Ada](ow://Character/${ADA}) came.`],
  ['a wrong type word', `[Ada](ow://location/${ADA}) came.`],
  ['angle brackets', `[Ada](<ow://character/${ADA}>) came.`],
  ['a title', `[Ada](ow://character/${ADA} "her") came.`],
  ['a trailing slash', `[Ada](ow://character/${ADA}/) came.`],
  ['an undisclosed link', `[Wren](ow://character/${WREN}) met [Ada](ow://character/${ADA}).`],
  ['an element held in capitals, linked as written', `[Quill](ow://character/${QUILL_HELD}) came.`],
  ['an element held in capitals, linked in lowercase', `[Quill](ow://character/${QUILL_HELD.toLowerCase()}) came.`],
  ['a no-break space', 'a\u00A0b and [Ada](ow://character/' + ADA + ')\u00A0came.'],
  ['angle brackets in a web address', '[q](https://a.test/?x=<y>) came.'],
  ['a link holding an image', `[![the map](https://example.com/p.png) Ada](ow://character/${ADA}) came.`],
];

function uuidWorld(): { page: Element; elements: Element[] } {
  const elements = [
    el(ADA, 'Ada'),
    el(WREN, 'Wren'),
    el(QUILL_HELD, 'Quill'),
    el(HARBOUR, 'Harbour', 'location'),
    el(CIRCLE, 'the party', 'collective', { subtype: 'circle', characters: [] }),
    el(ENTRY, 'what they know', 'narrative', {
      subtype: 'knowledge', collectives: [CIRCLE],
      story: `[Ada](ow://character/${ADA}) said\nthis, and [Wren](ow://character/${WREN}) heard.\n\n| a | b |\n|---|---|\n| 1 | 2 |`,
    }),
  ];
  const blocks = [
    ...ADDRESS_FORMS.map(([, markdown], i) => ({ id: `p${i}`, kind: 'prose', markdown })),
    { id: 'marks', kind: 'prose', markdown: EVERY_MARK },
    { id: 'circle', kind: 'circle', knowerId: CIRCLE },
    { id: 'card-ada', kind: 'element-card', elementId: ADA, variant: 'compact', fields: [] },
    { id: 'card-harbour', kind: 'element-card', elementId: HARBOUR, variant: 'compact', fields: [] },
    { id: 'card-quill', kind: 'element-card', elementId: QUILL_HELD, variant: 'compact', fields: [] },
  ];
  return { page: page('f1000000-0000-4000-8000-000000000001', blocks, [CIRCLE, ADA, HARBOUR, QUILL_HELD]), elements };
}

/** A hand-made folder's world: ids that are no id form, which no address names. */
function handIdWorld(): { page: Element; elements: Element[] } {
  const elements = [el('kira', 'Kira'), el('wren', 'Wren')];
  const blocks = [
    { id: 'p0', kind: 'prose', markdown: '[Kira](ow://character/kira) met [Wren](ow://character/wren).' },
    { id: 'card-kira', kind: 'element-card', elementId: 'kira', variant: 'compact', fields: [] },
  ];
  return { page: page('f2000000-0000-4000-8000-000000000002', blocks, ['kira']), elements };
}

const KIRA = 'd1000000-0000-4000-8000-000000000001';
const LONE_A = 'd2000000-0000-4000-8000-000000000001';
const LONE_B = 'd2000000-0000-4000-8000-000000000002';
const LONE_C = 'd2000000-0000-4000-8000-000000000003';
const LONE_D = 'd2000000-0000-4000-8000-000000000004';

/** A card's description holding every mark, links to an element on the page and to one left off, a picture, and what never draws. */
const CARD_MARKS = [
  '# Kira of the coast',
  '',
  '**Bold**, *italic*, ~~struck~~ and `code <b>`.',
  '',
  '- one',
  '- two',
  '',
  '| who | where |',
  '|---|---|',
  '| Ada | the harbour |',
  '',
  `A [web link](https://example.com/about), [Ada](ow://character/${ADA}) and [Wren](ow://character/${WREN}).`,
  '',
  `[![the map](https://example.com/p.png) Wren](ow://character/${WREN})`,
  '',
  '<img src=x onerror="alert(1)"><script>alert(1)</script> [x](javascript:alert(1)) \\[kept\\]',
].join('\n');

/**
 * Cards and modals (1.125.93): a full card of each element and a collection of them (each cell opens its modal),
 * the fields holding every short kind the meta line decides on, an undrawn field holding marks, a number, a token
 * list, and links to an element on the page (a chip in the meta line, in a row and in the description).
 */
function cardWorld(): { page: Element; elements: Element[] } {
  const elements = [
    el(ADA, 'Ada'),
    el(WREN, 'Wren'),
    el(KIRA, 'Kira', 'character', {
      description: CARD_MARKS,
      physicality: 'Tall, *scarred*',
      mentality: '-',
      background: '1984. Founded',
      motivations: '**Calm, patient, and slow to anger with strangers**',
      reputation: '**Calm**',
      height: 180,
      friends: [ADA, WREN],
      supertype: '**not** drawn',
      x_notes: '# raw, *as typed*',
    }),
    el(LONE_A, 'Lone A', 'character', {
      description: '-', physicality: '*', mentality: '1.', background: '#', motivations: '>', reputation: '---',
    }),
    el(LONE_B, 'Lone B', 'character', {
      description: '---', physicality: '***', mentality: '```', background: '[](https://x.test)', motivations: 'a\nb', reputation: 'R&D',
    }),
    el(LONE_C, 'Lone C', 'character', {
      description: 'Line one\n  line two',
      mentality: '-\n-\n-',
      background: 'x'.repeat(49),
      motivations: '# Heading',
      reputation: '> quoted',
    }),
    // Each guards one piece of the meta rule: a hard break draws `<br>` and no newline (the `<br` test); 46 letters
    // and `&&` draw 56 characters as written in HTML, 48 read (the reference decoding); a code span of one space
    // draws white space only (the trim). A hand-made folder's number as a description is undrawn and still the
    // description's row, never the meta line.
    el(LONE_D, 'Lone D', 'character', {
      description: 42,
      physicality: 'a  \nb',
      mentality: 'x'.repeat(46) + '&&',
      background: '` `',
      motivations: `Kin of [Ada](ow://character/${ADA})`,
      reputation: `Known to [Ada, **the elder**](ow://character/${ADA}) and to [Wren](ow://character/${WREN}), who is on no page`,
    }),
  ];
  const all = ['description', 'physicality', 'mentality', 'background', 'motivations', 'reputation'];
  const blocks = [
    { id: 'card-kira', kind: 'element-card', elementId: KIRA, variant: 'full',
      fields: [...all, 'height', 'friends', 'supertype', 'x_notes'] },
    { id: 'card-a', kind: 'element-card', elementId: LONE_A, variant: 'full', fields: all },
    { id: 'card-b', kind: 'element-card', elementId: LONE_B, variant: 'full', fields: all },
    { id: 'card-c', kind: 'element-card', elementId: LONE_C, variant: 'full', fields: all },
    { id: 'card-d', kind: 'element-card', elementId: LONE_D, variant: 'full', fields: all },
    { id: 'card-ada', kind: 'element-card', elementId: ADA, variant: 'compact', fields: [] },
    { id: 'all', kind: 'collection', elementIds: [KIRA, LONE_A, LONE_B, LONE_C, LONE_D] },
  ];
  // The refs mirror the blocks' element ids in block order (`blocksOf`).
  const refs = [KIRA, LONE_A, LONE_B, LONE_C, LONE_D, ADA, KIRA, LONE_A, LONE_B, LONE_C, LONE_D];
  return { page: page('f3000000-0000-4000-8000-000000000003', blocks, refs), elements };
}

const CASES: Array<[string, () => { page: Element; elements: Element[] }]> = [
  ['a world of UUIDs: every address form, an undisclosed link, every mark, a circle', uuidWorld],
  ['a world of hand ids', handIdWorld],
  ['cards and modals: every mark, each short kind, a blank field, undrawn text, a number, tokens', cardWorld],
];

const ICONS = ELEMENT_ICONS as Record<string, string>;

/** The canonical form both sides are compared in (see the header). */
function canonical(html: string): string {
  return html
    .replace(/<span class="atlas-element-chip" data-id="([^"]*)" data-type="([^"]*)">([^<]*)<\/span>/g,
      (_, id: string, type: string, label: string) => `<chip id="${id}" icon="${ICONS[type] ?? 'category'}">${label}</chip>`)
    .replace(/="([^"]*)"/g, (_, v: string) => `="${v.replace(/&lt;/g, '<').replace(/&gt;/g, '>')}"`)
    .replace(/&nbsp;/g, '\u00A0')
    .replace(/&#39;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/&#x(e000|e001);/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** What the preview draws for each prose block and circle entry, in page order. */
function previewProse(payload: PagePayload): string[] {
  const view = renderPayloadPage(payload);
  // A prose block, or a circle's entry (a card's drawn field wears the same class: its rows are `fields`).
  return [...view.querySelectorAll(':scope > .atlas-writing-compiled-prose, .atlas-share-circle-entry > .atlas-writing-compiled-prose')]
    .map(n => canonical(n.innerHTML));
}

/**
 * Where a card's or a modal's field value sits and what it draws, for one value of the page: `blank` (white space
 * only: no field), `undrawn` (not `cardFieldPlace`'s to answer: today's rule places it, as written, in
 * `textPlace`), `text` (a drawing with no text: as written, in `textPlace`), or `meta`, `plain` or `row` with
 * the drawing in the canonical form. The viewer's `check:prose` computes the same through its own exports.
 */
interface FieldRow { element: string; field: string; place: string; textPlace?: string; html?: string }

function placeOf(type: string, field: string, value: unknown, elements: Record<string, PayloadElementEntry>): Omit<FieldRow, 'element' | 'field'> {
  if (!isPopulatedValue(value)) return { place: 'blank' };
  const map = new Map<string, Element>();
  for (const [id, entry] of Object.entries(elements)) map.set(id, { id, type: entry.type, name: entry.name } as Element);
  const drawn = cardFieldPlace(type, field, value, text => proseFragmentHtml(text, map, { unresolved: 'text' }));
  if (drawn === null) return { place: 'undrawn', textPlace: field === 'description' ? 'plain' : isInlineScalarValue(value) ? 'meta' : 'row' };
  if (drawn.place === 'text') return { place: 'text', textPlace: drawn.textPlace };
  return { place: drawn.place, html: canonical(drawn.html) };
}

/** Every field of every element of the page, placed: a card shows those its block names, a modal all of them. */
function fieldRows(payload: PagePayload): FieldRow[] {
  const rows: FieldRow[] = [];
  for (const [id, entry] of Object.entries(payload.elements)) {
    for (const [field, value] of Object.entries(entry.fields)) {
      rows.push({ element: id, field, ...placeOf(entry.type, field, value, payload.elements) });
    }
  }
  return rows;
}

interface ParityFixture {
  about: string;
  sdk: string;
  cases: Array<{ name: string; payload: PagePayload; prose: string[]; fields: FieldRow[] }>;
}

const built = CASES.map(([name, make]) => {
  const w = make();
  const payload = JSON.parse(JSON.stringify(buildPagePayload(w.page, w.elements))) as PagePayload;
  // A page published before a blank field was left out (what the scrub made of a lone address) still holds one.
  if (make === cardWorld) payload.elements[LONE_C].fields.physicality = ' ';
  return { name, payload, prose: previewProse(payload), fields: fieldRows(payload) };
});

if (process.env.ATLAS_WRITE_PROSE_PARITY === '1') {
  const out: ParityFixture = {
    about: 'Published payloads (built by Atlas\'s buildPagePayload), what each prose block and circle entry draws, and where each card and modal field sits and what it draws (cardFieldPlace), in a canonical form: a chip is <chip id icon>label</chip>. Atlas\'s preview (tests/unit/prose-parity.test.ts) and the page viewer (OnlyWorlds/show-tool, scripts/check-prose.mjs) both read this one file; written by the first with ATLAS_WRITE_PROSE_PARITY=1.',
    sdk: SDK_VERSION,
    cases: built,
  };
  writeFileSync(FIXTURE, JSON.stringify(out, null, 2) + '\n');
}

const fixture = (existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : { cases: [] }) as ParityFixture;

describe('the preview and the served page draw a story the same (one address rule, one renderer)', () => {
  it('the fixture names the SDK both readers pin', () => {
    expect(fixture.sdk).toBe(SDK_VERSION);
  });

  it('the fixture holds every case, its payload as buildPagePayload builds it now', () => {
    expect(fixture.cases.map(c => c.name)).toEqual(built.map(c => c.name));
    built.forEach((b, i) => expect(fixture.cases[i].payload, b.name).toEqual(b.payload));
  });

  it('the preview draws every prose block and circle entry as the fixture holds it', () => {
    built.forEach((b, i) => expect(b.prose, b.name).toEqual(fixture.cases[i].prose));
  });

  it('the cases hold what they are for', () => {
    const [uuid, hand] = built;
    const wire = JSON.stringify(uuid.payload);
    // The undisclosed element is not on the wire; the forms reach it.
    expect(wire).not.toContain(WREN);
    for (const form of [ADA_UP, `${ADA}@12`, `?lens=${ADA}`, `OW://character/${ADA}`, `ow://Character/${ADA}`]) {
      expect(wire, form).toContain(form);
    }
    const p = uuid.prose;
    // plain, capitals id, moment, lens, angle brackets, a title: a chip of Ada's own type
    for (const i of [0, 1, 2, 3, 7, 8]) expect(p[i], ADDRESS_FORMS[i][0]).toContain(`<chip id="${ADA}" icon="${ICONS.character}">`);
    // OW://, ow://Character, a trailing slash: the label as text, no address
    for (const i of [4, 5, 9]) {
      expect(p[i], ADDRESS_FORMS[i][0]).not.toContain('<chip');
      expect(p[i], ADDRESS_FORMS[i][0]).not.toContain('ow://');
    }
    // a wrong type word: the element's own type, not the address's
    expect(p[6]).toContain(`<chip id="${ADA}" icon="${ICONS.character}">Ada</chip>`);
    expect(p[10]).toBe(`<p>Wren met <chip id="${ADA}" icon="${ICONS.character}">Ada</chip>.</p>`);
    // an element held in capitals: a link written so chips it under the id as held (heldId, not the lowercase
    // reading); a link in lowercase names no element (as written, then lowercase: neither is held), so the
    // scrub takes it off the page and both readers draw its label
    const n = ADDRESS_FORMS.length;
    expect(p[11]).toBe(`<p><chip id="${QUILL_HELD}" icon="${ICONS.character}">Quill</chip> came.</p>`);
    expect(p[12]).toBe('<p>Quill came.</p>');
    // a no-break space stays one; a web address keeps its angle brackets as written
    expect(p[13]).toBe(`<p>a\u00A0b and <chip id="${ADA}" icon="${ICONS.character}">Ada</chip>\u00A0came.</p>`);
    expect(p[14]).toBe('<p><a href="https://a.test/?x=<y>" target="_blank" rel="noopener noreferrer">q</a> came.</p>');
    // every mark: headings two down, a kept line, both hard breaks, the table's chips, the picture a link
    const marks = p[n];
    for (const needle of ['<h3>The coast</h3>', '<h4>Its people</h4>', '<h6>Deep heading</h6>', '<em>under</em>',
      '<strong>init</strong>', '<del>struck</del>', 'Roses are red\nViolets are blue', '<br>', '<ol start="1990">',
      '<div class="atlas-md-table"><table>', `<chip id="${HARBOUR}" icon="${ICONS.location}">the harbour</chip>`,
      '<a href="https://example.com/p.png" target="_blank" rel="noopener noreferrer">the map</a>', '<hr>', '<pre><code>',
      '&lt;img src=x onerror="alert(1)"&gt;&lt;script&gt;']) {
      expect(marks, needle).toContain(needle);
    }
    expect(marks.match(/<br>/g)).toHaveLength(2);
    expect(marks).not.toMatch(/<img|<script|javascript:|data:text|href="mailto|href="#/);
    // the circle's entry
    expect(p[n + 1]).toContain('said\nthis');
    expect(p[n + 1]).toContain('<table>');
    expect(p).toHaveLength(n + 2);
    // a hand id is no address: text on both sides
    expect(hand.prose).toEqual(['<p>Kira met Wren.</p>']);
    // a link holding an image is one link, labelled by the image's alt text (SDK 4.260.1)
    expect(p[15]).toBe(`<p><chip id="${ADA}" icon="${ICONS.character}">the map Ada</chip> came.</p>`);
  });
});

describe('the preview and the served page place and draw a card\'s and a modal\'s fields the same (cardFieldPlace)', () => {
  it('every field of every element is placed and drawn as the fixture holds it', () => {
    built.forEach((b, i) => expect(b.fields, b.name).toEqual(fixture.cases[i].fields));
  });

  const cards = built[2];
  const rowOf = (element: string, field: string): FieldRow => cards.fields.find(r => r.element === element && r.field === field)!;

  it('the rows hold what they are for (the meta line\'s rule, a drawing with no text, a blank field)', () => {
    const want: Array<[string, string, string, string?]> = [
      [KIRA, 'description', 'plain'],
      [KIRA, 'physicality', 'meta'], // one paragraph with a mark
      [KIRA, 'mentality', 'text', 'meta'], // `-` draws no text: as typed, in the meta line
      [KIRA, 'background', 'row'], // `1984. Founded` is a list
      [KIRA, 'motivations', 'meta'], // 51 typed, 47 drawn
      [KIRA, 'reputation', 'meta'], // `**Calm**`
      [KIRA, 'height', 'undrawn', 'meta'], // a number
      [KIRA, 'friends', 'undrawn', 'row'], // a token list
      [KIRA, 'supertype', 'undrawn', 'meta'], // undrawn, its marks as written
      [KIRA, 'x_notes', 'undrawn', 'meta'], // a custom field, as written
      [LONE_A, 'description', 'text', 'plain'], [LONE_A, 'physicality', 'text', 'meta'],
      [LONE_A, 'mentality', 'text', 'meta'], [LONE_A, 'background', 'text', 'meta'],
      [LONE_A, 'motivations', 'text', 'meta'], [LONE_A, 'reputation', 'text', 'meta'],
      [LONE_B, 'description', 'text', 'plain'], [LONE_B, 'physicality', 'text', 'meta'],
      [LONE_B, 'mentality', 'text', 'meta'],
      [LONE_B, 'background', 'meta'], // a link with no words draws its address (SDK 4.264.0), so it is drawn text
      [LONE_B, 'motivations', 'row'], // a line in it
      [LONE_B, 'reputation', 'meta'], // `R&D` is 3
      [LONE_C, 'description', 'plain'],
      [LONE_C, 'physicality', 'blank'], // white space after the scrub
      [LONE_C, 'mentality', 'text', 'row'], // no text, and more than one line: its row, as typed
      [LONE_C, 'background', 'row'], // 49 drawn
      [LONE_C, 'motivations', 'row'], [LONE_C, 'reputation', 'row'], // a heading, a quote
      [LONE_D, 'description', 'undrawn', 'plain'], // a number: as written, the description's row
      [LONE_D, 'physicality', 'row'], // a hard break: `<p>a<br>b</p>`, one paragraph with a line in it
      [LONE_D, 'mentality', 'meta'], // 48 drawn once `&amp;` reads as `&` (56 as written in HTML)
      [LONE_D, 'background', 'text', 'meta'], // `<code> </code>`: white space only, no text once trimmed
      [LONE_D, 'motivations', 'meta'], // a link: 61 typed, 10 drawn
      [LONE_D, 'reputation', 'row'],
    ];
    for (const [element, field, place, textPlace] of want) {
      const r = rowOf(element, field);
      expect(r?.place, `${element} ${field}`).toBe(place);
      if (textPlace) expect(r.textPlace, `${element} ${field}`).toBe(textPlace);
    }
    expect(rowOf(KIRA, 'physicality').html).toBe('Tall, <em>scarred</em>');
    expect(rowOf(KIRA, 'reputation').html).toBe('<strong>Calm</strong>');
    expect(rowOf(LONE_B, 'reputation').html).toBe('R&amp;D');
    expect(rowOf(KIRA, 'background').html).toBe('<ol start="1984"><li>Founded</li></ol>');
    // A link to an element on the page is a chip, its label as written; off the page it is its label.
    expect(rowOf(LONE_D, 'motivations').html).toBe(`Kin of <chip id="${ADA}" icon="person">Ada</chip>`);
    expect(rowOf(LONE_D, 'reputation').html).toMatch(/^<p>Known to <chip [^>]*>.*<\/chip> and to Wren, who is on no page<\/p>$/);
    const desc = rowOf(KIRA, 'description').html!;
    for (const needle of ['<h3>Kira of the coast</h3>', '<strong>Bold</strong>', '<em>italic</em>', '<del>struck</del>',
      '<code>code &lt;b&gt;</code>', '<ul><li>one</li>', '<div class="atlas-md-table"><table>',
      '<a href="https://example.com/about" target="_blank" rel="noopener noreferrer">web link</a>',
      // a link to an element on the page is a chip, one off it its label
      `, <chip id="${ADA}" icon="person">Ada</chip> and Wren.`,
      // the scrub's one change in 1.125.93: the picture's link survives as the label law leaves it, drawn as a link
      '<a href="https://example.com/p.png" target="_blank" rel="noopener noreferrer">the map</a> Wren',
      '&lt;img src=x onerror="alert(1)"&gt;&lt;script&gt;', '[kept]']) {
      expect(desc, needle).toContain(needle);
    }
    expect(desc).not.toMatch(/<img|<script|javascript:|ow:\/\//);
    expect(JSON.stringify(cards.payload)).not.toContain(WREN);
  });

  /**
   * Where one card or modal shows a field: its place, the node holding the drawing (the meta item, the modal's
   * description, or a value's `.atlas-writing-compiled-prose` child; null when it holds none) and the node
   * holding the value.
   */
  function shown(host: HTMLElement, field: string, isModalDesc: boolean): { place: string; drawing: HTMLElement | null; value: HTMLElement } | null {
    if (isModalDesc) {
      const d = host.querySelector<HTMLElement>('.atlas-share-pin-modal-desc');
      return d ? { place: 'plain', drawing: d, value: d } : null;
    }
    const title = humanizeFieldName(field);
    const item = [...host.querySelectorAll<HTMLElement>('.atlas-share-card-meta-item')].find(n => n.title === title);
    if (item) return { place: 'meta', drawing: item, value: item };
    const rows = [...host.querySelectorAll<HTMLElement>('.atlas-share-card-field')];
    const row = field === 'description'
      ? rows.find(r => r.classList.contains('atlas-share-card-field-plain'))
      : rows.find(r => r.querySelector('.atlas-share-card-field-label')?.textContent === title);
    if (!row) return null;
    const value = row.querySelector<HTMLElement>('.atlas-share-card-field-value')!;
    return { place: field === 'description' ? 'plain' : 'row', drawing: value.querySelector<HTMLElement>(':scope > .atlas-writing-compiled-prose'), value };
  }

  function expectMounted(host: HTMLElement, element: string, field: string, value: unknown, isModalDesc = false): void {
    const r = rowOf(element, field);
    const got = shown(host, field, isModalDesc);
    const at = `${element} ${field}${isModalDesc ? ' (modal)' : ''}`;
    if (r.place === 'blank') { expect(got, at).toBeNull(); return; }
    expect(got, at).not.toBeNull();
    if (r.place === 'meta' || r.place === 'plain' || r.place === 'row') {
      // drawn: the drawing mounted as cardFieldPlace returned it (the canonical form reads a browser's
      // serialization of quotes and references as the string's)
      expect(got!.place, at).toBe(r.place);
      expect(got!.drawing, at).not.toBeNull();
      expect(canonical(got!.drawing!.innerHTML), at).toBe(r.html);
      return;
    }
    // as written, in today's place: no drawing, the text itself
    expect(got!.place, at).toBe(r.textPlace);
    if (!isModalDesc && r.textPlace !== 'meta') expect(got!.drawing, at).toBeNull();
    if (typeof value === 'string' || typeof value === 'number') {
      expect(got!.value.textContent, at).toBe(String(value));
      expect(got!.value.children.length, at).toBe(0);
    }
  }

  it('renderPayloadCard mounts what cardFieldPlace returns, in its place', () => {
    for (const block of cards.payload.blocks) {
      if (block.kind !== 'element-card' || block.variant !== 'full') continue;
      const card = renderPayloadCard(block as ElementCardBlock, cards.payload.elements);
      const entry = cards.payload.elements[block.elementId];
      for (const field of block.fields) expectMounted(card, block.elementId, field, entry.fields[field]);
    }
  });

  it('openPinModal mounts what cardFieldPlace returns: the description and every field, a blank one skipped', () => {
    for (const id of [KIRA, LONE_A, LONE_B, LONE_C, LONE_D]) {
      const entry = cards.payload.elements[id];
      openPinModal(entry, cards.payload.elements);
      const modal = document.querySelector<HTMLElement>('.atlas-share-pin-modal')!;
      for (const [field, value] of Object.entries(entry.fields)) {
        // A pop-up draws only a text description (both repos); a hand-made number there is left out.
        if (field === 'description' && typeof value !== 'string') continue;
        expectMounted(modal, id, field, value, field === 'description');
      }
      const desc = modal.querySelector('.atlas-share-pin-modal-desc');
      if (typeof entry.fields.description !== 'string') expect(desc).toBeNull();
      else {
        expect(desc!.tagName).toBe('DIV');
        expect(desc!.className).toBe('atlas-share-pin-modal-desc atlas-writing-compiled-prose');
      }
      document.querySelector('.atlas-share-pin-modal-overlay')!.remove();
    }
    // the blank field is on the wire, and neither the card nor the modal draws a row for it
    expect(cards.payload.elements[LONE_C].fields.physicality).toBe(' ');
  });

  // A hand-made payload can hold an empty list or an object, which the wire never ships: the modal skips them
  // by the card's rule (`isPopulatedValue`), as the served page does, so the preview equals the page there too.
  it('openPinModal skips an empty list and an object, as the card and the served page do', () => {
    const entry = { name: 'Hand', type: 'character', fields: { x_notes: [], x_more: {}, x_none: null, physicality: 'Tall' } } as unknown as PayloadElementEntry;
    openPinModal(entry, { h: entry });
    const modal = document.querySelector<HTMLElement>('.atlas-share-pin-modal')!;
    expect([...modal.querySelectorAll('.atlas-share-card-field-label')].map(n => n.textContent)).toEqual([]);
    expect([...modal.querySelectorAll('.atlas-share-card-meta-item')].map(n => n.textContent)).toEqual(['Tall']);
    document.querySelector('.atlas-share-pin-modal-overlay')!.remove();
  });
});
