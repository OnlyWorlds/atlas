/**
 * What makes a page too heavy to publish (2026-12-20). keel refuses a page whose
 * payload is over 256 KB; the refusal names only the total. A person needs to
 * know which block to change, and how: Sikelia's island map with its zones made
 * a page of two blocks 300 KB, and "Remove some blocks" pointed at nothing.
 *
 * A block's weight is its own JSON plus the element entries that only it brings
 * into the payload (a card's element, a collection's members, a map's pinned
 * and zoned elements). An element two blocks share is counted in neither: it
 * stays whichever one goes.
 */

import type { PagePayload, PayloadBlock } from './share-payload';

/** keel's limit on a page's payload, in bytes (its 400 says the same number). */
export const PAGE_PAYLOAD_LIMIT = 262_144;

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
const kb = (n: number): string => `${Math.ceil(n / 1024)} KB`;

function idsOf(block: PayloadBlock): string[] {
  switch (block.kind) {
    case 'element-card': return [block.elementId];
    case 'collection': return [...block.elementIds];
    case 'map': return [
      ...block.pins.flatMap(p => (p.ref ? [p.ref] : [])),
      ...(block.zones ?? []).flatMap(z => (z.ref ? [z.ref] : [])),
    ];
    default: return [];
  }
}

export interface BlockWeight { block: PayloadBlock; bytes: number }

/** Each block's weight, heaviest first. */
export function blockWeights(payload: PagePayload): BlockWeight[] {
  const users = new Map<string, number>();
  const each = payload.blocks.map(b => ({ block: b, ids: [...new Set(idsOf(b))] }));
  for (const { ids } of each) for (const id of ids) users.set(id, (users.get(id) ?? 0) + 1);
  return each
    .map(({ block, ids }) => ({
      block,
      bytes: bytes(block) + ids.filter(id => users.get(id) === 1).reduce((n, id) => n + (payload.elements[id] ? bytes(payload.elements[id]) : 0), 0),
    }))
    .sort((a, b) => b.bytes - a.bytes);
}

function nameAndAdvice(block: PayloadBlock, payload: PagePayload): { what: string; advice: string } {
  switch (block.kind) {
    case 'map':
      return {
        what: `the map ${block.title || 'without a name'}`,
        advice: (block.zones?.length ?? 0) > 0
          ? 'turn off some of its zones under Visible zones, or show fewer pins'
          : 'show fewer of its pins',
      };
    case 'element-card': {
      const name = payload.elements[block.elementId]?.name;
      return { what: name ? `the card for ${name}` : 'a card', advice: 'show fewer of its fields' };
    }
    case 'collection': return { what: 'a collection', advice: 'hold fewer elements in it' };
    case 'circle': return { what: `the circle ${block.title}`, advice: 'remove it, or put it on a page of its own' };
    case 'prose': return { what: 'a text block', advice: 'shorten it, or move part of it to a page of its own' };
    default: return { what: 'one block', advice: 'remove it, or move it to a page of its own' };
  }
}

/** keel's own figures from its refusal ("Payload is N bytes; the limit is M bytes."), when it gave them. */
function keelFigures(detail: string | undefined): { size?: number; limit?: number } {
  const size = detail?.match(/Payload is (\d+) bytes/)?.[1];
  const limit = detail?.match(/limit is (\d+) bytes/)?.[1];
  return { size: size ? Number(size) : undefined, limit: limit ? Number(limit) : undefined };
}

/** The sentence for a page keel refused as too large, from the payload that was sent and keel's detail. */
export function pageWeightLine(payload: PagePayload, detail?: string): string {
  const said = keelFigures(detail);
  const total = said.size ?? bytes(payload);
  const head = `This page is ${kb(total)}, and a published page can be up to ${kb(said.limit ?? PAGE_PAYLOAD_LIMIT)}.`;
  const [top] = blockWeights(payload);
  if (!top || top.bytes === 0) return `${head} Remove a block, or move some to a page of its own.`;
  const { what, advice } = nameAndAdvice(top.block, payload);
  return `${head} Most of it is ${what} (${kb(top.bytes)}): ${advice}.`;
}
