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
import { buildPagePayload, type PagePayload } from '../../src/core/share-payload';
import { renderPayloadPage } from '../../src/middle/share-page-render';
import type { Element } from '../../src/core/types';

const FIXTURE = resolve(__dirname, '../fixtures/prose-parity.fixture.json');
const SDK_VERSION = '4.259.1';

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

const CASES: Array<[string, () => { page: Element; elements: Element[] }]> = [
  ['a world of UUIDs: every address form, an undisclosed link, every mark, a circle', uuidWorld],
  ['a world of hand ids', handIdWorld],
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
  return [...view.querySelectorAll('.atlas-writing-compiled-prose')].map(n => canonical(n.innerHTML));
}

interface ParityFixture {
  about: string;
  sdk: string;
  cases: Array<{ name: string; payload: PagePayload; prose: string[] }>;
}

const built = CASES.map(([name, make]) => {
  const w = make();
  const payload = JSON.parse(JSON.stringify(buildPagePayload(w.page, w.elements))) as PagePayload;
  return { name, payload, prose: previewProse(payload) };
});

if (process.env.ATLAS_WRITE_PROSE_PARITY === '1') {
  const out: ParityFixture = {
    about: 'Published payloads (built by Atlas\'s buildPagePayload) and what each prose block and circle entry draws, in a canonical form: a chip is <chip id icon>label</chip>. Atlas\'s preview (tests/unit/prose-parity.test.ts) and the page viewer (OnlyWorlds/show-tool, scripts/check-prose.mjs) both read this one file; written by the first with ATLAS_WRITE_PROSE_PARITY=1.',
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
  });
});
