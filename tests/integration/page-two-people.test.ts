/**
 * A page two people build (DESIGN_SHARING.md #74): two folders on one server, each with the whole sync engine. Ada
 * made the page, so its blocks are in her folder alone; Bram has its text. What each saves is what the page room
 * saves: the blocks as this machine reads them, one of them changed, and the text made from them.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { blocksOf, pageBlocksPatch, type PageBlock } from '../../src/core/sharing';
import type { Element } from '../../src/core/types';

const TEST_BASE = 'https://test-ow.local/api/v2';

class Person {
  folder = new MockFolderStore();
  engine!: SyncEngine;
  pageId = '';

  async sitDown(clock: () => string): Promise<this> {
    this.folder.setClock(clock);
    await this.folder.open(null);
    this.engine = new SyncEngine({ folder: this.folder, client: new OwV2ClientAdapter({ apiKey: 'test-key', apiPin: '1234', baseUrl: TEST_BASE }) });
    return this;
  }
  async sync(): Promise<void> {
    const result = await this.engine.syncNow();
    expect(result.failures, JSON.stringify(result.failures)).toEqual([]);
  }
  async page(): Promise<Element> {
    return (await this.folder.listElements()).find(e => e.id === this.pageId)!;
  }
  /** The page as this machine shows it. */
  async reads(): Promise<PageBlock[]> {
    return blocksOf(await this.page(), await this.folder.listElements());
  }
  async story(): Promise<string> {
    return String((await this.page()).story ?? '');
  }
  /** One save of the page room. */
  async saves(change: (blocks: PageBlock[]) => PageBlock[]): Promise<void> {
    const elements = await this.folder.listElements();
    const nameOf = (id: string): string | null => elements.find(e => e.id === id)?.name || null;
    await this.folder.updateElementWith(this.pageId, now => pageBlocksPatch(change(blocksOf(now, elements)), nameOf) as Partial<Element>);
  }
}

let ada: Person;
let bram: Person;

beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  mswServer.use(...statefulV2Handlers({ baseUrl: TEST_BASE, clock: clock.next }).handlers);
  ada = await new Person().sitDown(clock.next);
  bram = await new Person().sitDown(clock.next);
  const strahd = await ada.folder.createElement('character', { name: 'Strahd', description: 'The count.' });
  const blocks: PageBlock[] = [
    { id: 'h', kind: 'heading', text: 'The Domain', level: 1 },
    { id: 'p', kind: 'prose', markdown: 'The mists never lift.', richtextJson: null },
    { id: 'c', kind: 'element-card', elementId: strahd.id, variant: 'full', fields: ['description'] },
  ];
  const page = await ada.folder.createElement('narrative', {
    name: 'Barovia', subtype: 'page', atlas_page_intent: 'show', ...pageBlocksPatch(blocks, () => 'Strahd'),
  } as Partial<Element>);
  ada.pageId = bram.pageId = page.id;
  await ada.sync();
  await bram.sync();
});

const prose = (id: string, markdown: string): PageBlock => ({ id, kind: 'prose', markdown, richtextJson: null });

describe('Bram, who has only the text, adds a paragraph to Ada\'s page', () => {
  beforeEach(async () => {
    await bram.saves(blocks => [...blocks, prose('b', 'Wolves on the road.')]);
    await bram.sync();
    await ada.sync();
  });

  it('Ada\'s page shows it, her card still a card', async () => {
    const shown = await ada.reads();
    expect(shown.map(b => b.kind)).toEqual(['heading', 'prose', 'element-card', 'prose']);
    expect(shown[3]).toMatchObject({ markdown: 'Wolves on the road.' });
    expect(shown[2]).toMatchObject({ id: 'c', variant: 'full', fields: ['description'] });
  });

  it('her next save keeps it in the world, and he gets both', async () => {
    await ada.saves(blocks => blocks.map(b => (b.id === 'h' ? { ...b, text: 'The Domain of Dread' } as PageBlock : b)));
    await ada.sync();
    await bram.sync();
    for (const who of [ada, bram]) {
      expect(await who.story()).toBe('# The Domain of Dread\n\nThe mists never lift.\n\n[ Strahd · element card ]\n\nWolves on the road.');
    }
  });
});

it('Bram puts another card in the place of hers, on a page she last saved in an earlier release: his stands', async () => {
  await ada.folder.updateElementWith(ada.pageId, now => ({
    atlas_page_blocks: ((now as Record<string, unknown>).atlas_page_blocks as object[]).map(b => { const { said: _said, ...rest } = b as { said?: string }; return rest; }),
  }) as Partial<Element>);
  await ada.sync();
  await bram.sync();
  const ireena = await bram.folder.createElement('character', { name: 'Ireena' });
  await bram.saves(blocks => blocks.map(b => (b.kind === 'element-card' ? { ...b, elementId: ireena.id } : b)));
  await bram.sync();
  await ada.sync();
  expect((await ada.reads()).find(b => b.kind === 'element-card')).toMatchObject({ elementId: ireena.id, variant: 'compact' });
  await ada.saves(blocks => [...blocks, prose('n', 'More.')]);
  await ada.sync();
  await bram.sync();
  expect(await bram.story()).toContain('[ Ireena · element card ]');
});

it('any edits by both, a sync between: every paragraph either wrote and nobody deleted is in both folders at the end', async () => {
  let made = 0;
  for (let seed = 1; seed <= 25; seed++) {
    let a = seed;
    const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
    for (let turn = 0; turn < 6; turn++) {
      const [who, other] = roll(2) ? [ada, bram] : [bram, ada];
      const before = new Set((await who.story()).match(/w\d+\./g) ?? []);
      const wrote = new Set<string>();
      const word = (): string => { const w = `w${++made}.`; wrote.add(w); return w; };
      const dropped = new Set<string>();
      const drop = (text: string): void => { for (const w of text.match(/w\d+\./g) ?? []) { dropped.add(w); wrote.delete(w); } };
      for (let n = roll(3); n >= 0; n--) {
        await who.saves(blocks => {
          const i = roll(blocks.length + 1);
          const b = blocks[i];
          const act = roll(6);
          if (act < 2 || !b) blocks.splice(i, 0, prose(`n${made}`, `${word()}\n\n${word()}`));
          else if (act === 2) blocks.splice(i, 0, { id: `n${++made}`, kind: 'heading', text: word(), level: 2 });
          else if (act === 3 && blocks.length > 6) { blocks.splice(i, 1); drop(b.kind === 'heading' ? b.text : b.kind === 'prose' ? b.markdown : ''); }
          else if (act === 4) { blocks.splice(i, 1); blocks.splice(roll(blocks.length + 1), 0, b); }
          else if (b.kind === 'prose') blocks[i] = { ...b, markdown: `${b.markdown}\n\n${word()}` };
          else if (b.kind === 'heading') { drop(b.text); blocks[i] = { ...b, text: word() }; }
          return blocks;
        });
      }
      await who.sync();
      await other.sync();
      const wanted = [...before].filter(w => !dropped.has(w)).concat([...wrote]).sort();
      for (const p of [who, other]) {
        expect(((await p.story()).match(/w\d+\./g) ?? []).sort(), `seed ${seed}, turn ${turn}`).toEqual(wanted);
        const shown = (await p.reads()).map(b => (b.kind === 'heading' ? b.text : b.kind === 'prose' ? b.markdown : '')).join('\n\n');
        expect((shown.match(/w\d+\./g) ?? []).sort()).toEqual(wanted);
      }
    }
  }
  // Both have one page.
  expect(await ada.story()).toBe(await bram.story());
});
