/**
 * Pin tooltip HTML — built on hover, populates the floating tooltip overlay
 * tracked on each map-tab cache entry.
 *
 * Extracted from map-tab.ts. Pure: takes an Element, returns escaped HTML.
 */

import { excerpt } from '../../core/excerpt';
import { nameOrUnnamed, typeNameStart } from '../../core/type-words';
import type { Element } from '../../core/types';
import { escapeText } from '../../core/dom-utils';

export function buildPinTooltipHtml(el: Element): string {
  const parts: string[] = [];
  parts.push(`<div class="atlas-pin-tooltip-name">${escapeText(nameOrUnnamed(el, { start: true }))}</div>`);
  const subBits: string[] = [];
  const supertype = (el as any).supertype;
  const subtype = (el as any).subtype;
  if (supertype) subBits.push(sentenceCase(String(supertype)));
  if (subtype) subBits.push(sentenceCase(String(subtype)));
  const typeLine = subBits.length > 0 ? subBits.join(' · ') : typeNameStart(String(el.type));
  parts.push(`<div class="atlas-pin-tooltip-type">${escapeText(typeLine)}</div>`);
  const desc = excerpt(el.description, 140);
  if (desc) parts.push(`<div class="atlas-pin-tooltip-desc">${escapeText(desc)}</div>`);
  return parts.join('');
}

/**
 * Capitalize the first letter; rest preserved. Used for tooltip type lines —
 * supertype/subtype are free user text and often arrive lowercase.
 */
function sentenceCase(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
