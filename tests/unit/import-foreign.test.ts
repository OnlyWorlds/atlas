/** Notes and other apps' exports brought to the import: told apart by what is in them, and answered with what one can do. */
import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { bringUrl, exportLine, fileText, foreignFile, foreignJson, foreignText, NOTES_LINE } from '../../src/import/foreign';

const app = (a: string) => ({ kind: 'export', app: a });
const wrong = (a: string, found: string, choose: string) => ({ kind: 'wrong-format', app: a, found, choose });
const NOTES = { kind: 'notes' };

describe('a text', () => {
  it('notes: plain, Markdown, a list of links, one that quotes, a page of a web site, a rich text, a PDF', () => {
    for (const t of ['Marit keeps the light.', '# Greywater\n\n- an inn', '[[Marit]] and [Bram](x.md)', '\uFEFF"Never," she said: and left.', '<p>Greywater</p>', '{\\rtf1 Greywater}', '%PDF-1.7 x', 'Name: Marit\nAge: 40']) {
      expect([t, foreignText(t)]).toEqual([t, NOTES]);
    }
  });
  it('somebody\'s JSON with a fault in it is still JSON, a chat\'s reply round it included', () => {
    for (const t of ['', '  ', '{"Character": [{"name": "A",}]}', '{', '[{"name": "A"}', '"Character": [', 'Here is your world: {"World": {', '```json\n{"a":1,}\n```', '[{\'name\' : 1, "b" : 2']) {
      expect([t, foreignText(t)]).toEqual([t, null]);
    }
  });
  it('World Anvil by its export, one saved page of it by its title, Campfire by its generator; a page that only speaks of them is notes', () => {
    expect(foreignText('<html><body><div class="article-print-container">The quay</div>')).toEqual(app('worldanvil'));
    expect(foreignText(`<html><head>${'<script src="x"></script>'.repeat(40)}<title>The quay world Homepage | World Anvil </title>`)).toEqual(wrong('worldanvil', 'page', 'html'));
    expect(foreignText('<!DOCTYPE html>\n<html><head><meta name="generator" content="Campfire Export Server"><title>x</title>')).toEqual(app('campfire'));
    expect(foreignText('<html><head><title>World Anvil or Campfire?</title></head><p>notes')).toEqual(NOTES);
  });
  it('LegendKeeper by the shape of its JSON; other JSON that reads keeps the answer it had, and is never called notes', () => {
    expect(foreignJson('{"version": 1, "exportId": "q", "resources": []}')).toEqual(app('legendkeeper'));
    for (const t of ['null', '3', '[]', '{}', '"a word"', '{"resources": []}', '{"exportId": "q"}']) expect([t, foreignJson(t)]).toEqual([t, null]);
  });
  it('is quick on a text of millions of characters', () => {
    const t = performance.now();
    for (const s of ['"'.repeat(3_000_000), '<title>'.repeat(400_000), `<meta${' '.repeat(3_000_000)}`, `"${' '.repeat(3_000_000)}`]) foreignText(s);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('a file', () => {
  // Its bytes and its name are all that is asked of a file.
  const file = (name: string, b: Uint8Array): File => ({ name, arrayBuffer: async () => b.slice().buffer }) as unknown as File;
  const zip = (names: string[], text = 'x') => file('x.zip', zipSync(Object.fromEntries(names.map(n => [n, strToU8(text)]))));

  it('Kanka, Notion (a page\'s id in its name, or zips in a zip), CartoVox, notes, a Word document', async () => {
    expect(await foreignFile(zip(['info.json', 'campaign.json', 'settings/modules.json', 'characters/a_1.json']))).toEqual(app('kanka'));
    expect(await foreignFile(zip(['Welcome 403709f00ea18017a588f530db54364f.md']))).toEqual(app('notion'));
    expect(await foreignFile(zip(['ExportBlock-1f-Part-1.zip']))).toEqual(app('notion'));
    expect(await foreignFile(zip(['atlas-project.json']))).toEqual(app('cartovox'));
    expect(await foreignFile(zip(['The quay/Scene.md']))).toEqual(NOTES);
    expect(await foreignFile(zip(['word/document.xml', '[Content_Types].xml']))).toEqual(NOTES);
  });
  it('the right app and the wrong kind of file', async () => {
    expect(await foreignFile(zip(['Welcome 403709f00ea18017a588f530db54364f.html']))).toEqual(wrong('notion', 'html', 'markdown-csv'));
    expect(await foreignFile(zip(['The quay.md'], '<div data-node-type="x">'))).toEqual(wrong('legendkeeper', 'markdown', 'lk'));
  });
  it('a world, also one with notes beside it, pictures and a broken zip go to the world file\'s reader', async () => {
    for (const names of [['w/world.json', 'w/elements/a.json', 'w/README.md'], ['w/elements/character/a.json'], ['a.png'], ['campaign.json']]) expect([names, await foreignFile(zip(names))]).toEqual([names, null]);
    expect(await foreignFile(file('x.zip', strToU8('PK\u0003\u0004 no')))).toBeNull();
    expect(await foreignFile(file('x.zip', new Uint8Array()))).toBeNull();
  });
  it('a document that only its name tells is notes', async () => {
    for (const name of ['a.pages', 'a.DOC', 'a.odt']) expect([name, await foreignFile(file(name, new Uint8Array([1, 2, 255, 0])))]).toEqual([name, NOTES]);
    expect(await foreignFile(file('a.bin', new Uint8Array([1, 2, 255, 0])))).toBeNull();
  });
});

describe('a file in UTF-16, which Notepad calls Unicode', () => {
  const file = (b: Uint8Array): File => ({ name: 'notes.txt', arrayBuffer: async () => b.slice().buffer }) as unknown as File;
  const wide = (text: string, little: boolean): Uint8Array => {
    const out = new DataView(new ArrayBuffer(2 * (text.length + 1)));
    [0xfeff, ...[...Array(text.length).keys()].map(i => text.charCodeAt(i))].forEach((c, i) => out.setUint16(2 * i, c, little));
    return new Uint8Array(out.buffer);
  };
  for (const little of [true, false]) it(`${little ? 'little' : 'big'} end first: read as what it says, JSON and notes alike`, async () => {
    const json = '{"World": {"name": "Zoë \u{1F525}"}}';
    expect(await fileText(file(wide(json, little)))).toBe(json);
    expect(foreignText(await fileText(file(wide('Marit keeps the light.', little))))).toEqual(NOTES);
    expect(await foreignFile(file(wide('Marit keeps the light.', little)))).toEqual(NOTES);
  });
  it('and UTF-8 as ever, with its mark and without, and an empty file', async () => {
    for (const mark of [[], [0xef, 0xbb, 0xbf]]) expect(await fileText(file(new Uint8Array([...mark, ...strToU8('Zoë')])))).toBe('Zoë');
    expect(await fileText(file(new Uint8Array()))).toBe('');
  });
});

describe('the words', () => {
  const said = (f: Parameters<typeof exportLine>[0]) => { const { line, press } = exportLine(f); return `${line}; ${press}.`; };
  const as = (a: string, found?: string, choose?: string) => (found ? wrong(a, found, choose!) : app(a)) as Parameters<typeof exportLine>[0];
  it('say what the file is and which one becomes a world, and nothing about how the other app is used', () => {
    expect(NOTES_LINE).toContain('copy our prompt');
    expect(said(as('kanka'))).toBe("This looks like a Kanka export. Atlas can't open it yet; here's how it becomes a world.");
    expect(said(as('legendkeeper', 'markdown', 'lk'))).toBe("This looks like LegendKeeper's Markdown export. Its .lk file is the one that becomes a world; here's how.");
    expect(said(as('notion', 'html', 'markdown-csv'))).toBe("This looks like Notion's HTML export. Its Markdown and CSV export is the one that becomes a world; here's how.");
    expect(said(as('campfire', 'docx', 'html'))).toBe("This looks like Campfire's Word export. Its .html file is the one that becomes a world; here's how.");
    for (const found of ['page', 'mhtml']) expect(said(as('worldanvil', found, 'html'))).toBe("This looks like one page saved from World Anvil. Only its export of a whole world becomes a world; here's how.");
    // An app or a format a later SDK adds still reads as a sentence.
    expect(said(as('someday', 'yaml', 'toml'))).toBe("This looks like a page saved from another app. It is not the kind that becomes a world; here's how.");
  });
  it('each app has its own line at Bring, and one without leads to its first page', () => {
    expect((['kanka', 'worldanvil', 'legendkeeper', 'campfire', 'notion', 'cartovox'] as const).map(a => bringUrl({ app: a }))).toEqual(['kanka', 'world-anvil', 'legendkeeper', 'campfire', 'notion', 'cartovox'].map(a => `https://bring.onlyworlds.com/${a}`));
    expect(bringUrl({ app: 'someday' as never })).toBe('https://bring.onlyworlds.com/');
  });
});

it('picked as a world file, another app\'s export is said for what it is and leads to Bring', async () => {
  const { openWorldFileFrom } = await import('../../src/ui/open-world-file');
  const said: unknown[][] = [];
  const toasts = { show: (...a: unknown[]) => said.push(a), info: (...a: unknown[]) => said.push(a), error: (...a: unknown[]) => said.push(['error', ...a]) };
  const file = (name: string, b: Uint8Array): File => ({ name, size: b.length, arrayBuffer: async () => b.slice().buffer }) as unknown as File;
  const zip = (files: Record<string, Uint8Array>, name: string) => file(name, zipSync(files));
  await openWorldFileFrom(zip({ 'campaign.json': strToU8('{}'), 'settings/a.json': strToU8('{}') }, 'campaign_1.zip'), toasts as never);
  expect(said[0][0]).toBe("This looks like a Kanka export. Atlas can't open it yet.");
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  (said[0][3] as { actions: Array<{ run(): void }> }).actions[0].run();
  expect(opened).toHaveBeenCalledWith('https://bring.onlyworlds.com/kanka', '_blank', 'noopener');
  await openWorldFileFrom(zip({ 'notes/one.md': strToU8('x') }, 'notes.zip'), toasts as never);
  expect(said[1][0]).toBe(NOTES_LINE);
});
