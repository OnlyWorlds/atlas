/** Notes and other apps' exports brought to the import: told apart by what is in them, and answered with what one can do. */
import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { bringUrl, exportLine, foreignFile, foreignText, foreignZip, NOTES_LINE } from '../../src/import/foreign';

const app = (a: string) => ({ kind: 'export', app: a });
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
  it('World Anvil by its page\'s title behind scripts, Campfire by its generator; a page that only speaks of them is notes', () => {
    expect(foreignText(`<html><head>${'<script src="x"></script>'.repeat(40)}<title>The quay world Homepage | World Anvil </title>`)).toEqual(app('World Anvil'));
    expect(foreignText('<!DOCTYPE html>\n<html><head><meta name="generator" content="Campfire Export Server"><title>x</title>')).toEqual(app('Campfire'));
    expect(foreignText('<html><head><title>World Anvil or Campfire?</title></head><p>notes')).toEqual(NOTES);
  });
  it('LegendKeeper by the shape of its JSON; other JSON keeps the answer it had', () => {
    expect(foreignText('', { version: 1, exportId: 'q', resources: [] })).toEqual(app('LegendKeeper'));
    for (const raw of [null, 3, [], {}, { resources: [] }, { exportId: 'q' }]) expect(foreignText('', raw)).toBeNull();
  });
  it('is quick on a text of millions of characters', () => {
    const t = performance.now();
    for (const s of ['"'.repeat(3_000_000), '<title>'.repeat(400_000), `<meta${' '.repeat(3_000_000)}`, `"${' '.repeat(3_000_000)}`]) foreignText(s);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('a zip', () => {
  it('Kanka, Notion (a page\'s id in its name, or zips in a zip), notes, a Word document', () => {
    expect(foreignZip(['info.json', 'campaign.json', 'settings/modules.json', 'characters/a_1.json'])).toEqual(app('Kanka'));
    expect(foreignZip(['Welcome 403709f00ea18017a588f530db54364f.md'])).toEqual(app('Notion'));
    expect(foreignZip(['ExportBlock-1f-Part-1.zip'])).toEqual(app('Notion'));
    expect(foreignZip(['The quay/', 'The quay/Scene.md'])).toEqual(NOTES);
    expect(foreignZip(['word/document.xml', '[Content_Types].xml'])).toEqual(NOTES);
  });
  it('a world, also one with notes beside it, a broken world and pictures go to the world file\'s reader', () => {
    for (const names of [['w/world.json', 'w/elements/a.json', 'w/README.md'], ['w/elements/character/a.json'], ['a.png'], [], ['campaign.json']]) expect(foreignZip(names)).toBeNull();
  });
  it('is read by its names alone, and one that is no zip is nobody\'s', async () => {
    // Its bytes and its name are all that is asked of a file.
    const file = (name: string, b: Uint8Array): File => ({ name, arrayBuffer: async () => b.slice().buffer }) as unknown as File;
    expect(await foreignFile(file('x.zip', zipSync({ 'info.json': strToU8('{}'), 'campaign.json': strToU8('{}') })))).toEqual(app('Kanka'));
    expect(await foreignFile(file('x.zip', strToU8('PK no')))).toBeNull();
    expect(await foreignFile(file('quay.lk', strToU8('x')))).toEqual(app('LegendKeeper'));
  });
});

it('the lines hold the words their press is made of', () => {
  expect(NOTES_LINE).toContain('copy our prompt');
  expect(exportLine('Kanka')).toBe("This looks like a Kanka export. Atlas can't open it yet; here's how it becomes a world.");
});

it('each app has its own line at Bring', () => {
  expect(['Kanka', 'World Anvil', 'LegendKeeper', 'Campfire', 'Notion'].map(bringUrl)).toEqual(['kanka', 'world-anvil', 'legendkeeper', 'campfire', 'notion'].map(a => `https://bring.onlyworlds.com/${a}`));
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
