import { describe, expect, it } from 'vitest';
import { blockWeights, pageWeightLine } from '../../src/core/page-weight';
import type { PagePayload } from '../../src/core/share-payload';

/** Sikelia's shape at small scale: one card, and an island map whose zones carry the weight. */
function sikeliaLike(zones: number, pins: number): PagePayload {
  const ring = Array.from({ length: 400 }, (_, i) => ({ xPct: (i * 7) % 100, yPct: (i * 13) % 100 }));
  const elements: PagePayload['elements'] = {
    gelon: { name: 'Gelon', type: 'character', fields: { description: 'Hipparch of all the Geloan horse.' } },
  };
  for (let i = 0; i < pins; i++) elements[`loc${i}`] = { name: `Place ${i}`, type: 'location', fields: { description: 'A town.' } };
  return {
    schema_version: 1, title: 'Gelon of Gela', intent: 'show', theme: {} as PagePayload['theme'],
    blocks: [
      { id: 'b1', kind: 'element-card', elementId: 'gelon', variant: 'full', fields: ['description'] } as PagePayload['blocks'][number],
      {
        id: 'b2', kind: 'map', title: 'Sikelia', image_url: 'https://media.example/sikelia.jpg',
        pins: Array.from({ length: pins }, (_, i) => ({ xPct: i % 100, yPct: 50, name: `Place ${i}`, type: 'location', ref: `loc${i}` })),
        zones: Array.from({ length: zones }, (_, i) => ({ name: `Chora ${i}`, shape: 'polygon' as const, points: ring })),
      },
    ],
    elements,
  };
}

describe('page weight (2026-12-20)', () => {
  it('names the map and its zones when they carry the page', () => {
    const line = pageWeightLine(sikeliaLike(30, 225));
    expect(line).toMatch(/^This page is \d+ KB, and a published page can be up to 256 KB\./);
    expect(line).toContain('Most of it is the map Sikelia (');
    expect(line).toContain('turn off some of its zones under Visible zones, or show fewer pins');
  });

  it('asks for fewer pins on a map with no zones', () => {
    expect(pageWeightLine(sikeliaLike(0, 3000))).toContain('the map Sikelia (');
    expect(pageWeightLine(sikeliaLike(0, 3000))).toContain('show fewer of its pins');
  });

  it("counts a pin's element to the map that alone brings it", () => {
    const p = sikeliaLike(0, 50);
    const [top] = blockWeights(p);
    expect(top.block.kind).toBe('map');
    const mapOnly = new TextEncoder().encode(JSON.stringify(p.blocks[1])).length;
    expect(top.bytes).toBeGreaterThan(mapOnly);
  });

  it("quotes keel's own figures when its refusal gives them", () => {
    const line = pageWeightLine(sikeliaLike(30, 225), 'Payload is 300897 bytes; the limit is 262144 bytes.');
    expect(line).toMatch(/^This page is 294 KB, and a published page can be up to 256 KB\./);
  });

  it('names a card by its element when the card is the heavy part', () => {
    const p = sikeliaLike(0, 0);
    p.elements.gelon.fields.description = 'x'.repeat(300_000);
    expect(pageWeightLine(p)).toContain('Most of it is the card for Gelon (');
    expect(pageWeightLine(p)).toContain('show fewer of its fields');
  });
});
