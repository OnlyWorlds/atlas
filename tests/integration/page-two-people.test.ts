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
