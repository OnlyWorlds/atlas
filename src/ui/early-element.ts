/**
 * The element an open link names, shown on the download's overlay as soon as
 * its own list has come down: a person sent to one town of a large world reads
 * that town while the rest arrives.
 *
 * Read only, and never taken for the whole: it holds the element's own words
 * (its name, kind and text fields, drawn as the element page draws them), none
 * of its links, since what they point at is not here yet, and its last line
 * says the rest is on its way. The world opens on the element's page
 * after it, as before; a download that fails takes this down with the overlay.
 */
import { isMarkdownField, markdownToHtml } from '@onlyworlds/sdk';
import { ELEMENT_ICONS } from '../core/constants';
import { humanizeFieldName } from '../core/field-name';
import { capitalise, supertypeWord, theUnnamed, typeName } from '../core/type-words';
import type { Element } from '../core/types';
import { sectionsFor } from '../editor/field-schema';
import { elementPageHeading, focusArrival } from './focus-arrival';

/** Said under the element: the world itself is not here yet. True while it downloads and while it opens. */
export function earlyElementRestLine(worldName: string): string {
  return `The rest of "${worldName}" is on its way.`;
}

/** The most of one text drawn here: it is drawn in the middle of a download, and the element's page shows the whole soon after. */
export const EARLY_TEXT_MAX = 20_000;

/** Shown in the header, or no text of the element's own. */
const NOT_TEXT = new Set(['name', 'supertype', 'subtype', 'image_url']);

/** The element's filled text fields, in the element page's order, the description first. */
export function earlyTextFields(el: Element): Array<{ name: string; text: string }> {
  const out: Array<{ name: string; text: string }> = [];
  for (const section of sectionsFor(el.type)) {
    for (const f of section.fields) {
      if (NOT_TEXT.has(f.name) || !isMarkdownField(el.type, f.name)) continue;
      const value = (el as Record<string, unknown>)[f.name];
      if (typeof value === 'string' && value.trim()) out.push({ name: f.name, text: value });
    }
  }
  return out;
}

/** Location · Settlement · Stronghold, in the world's own words where it has them. */
function kindLine(el: Element, world: object | null): string {
  const own = supertypeWord(el.type, el.supertype, { world });
  const type = own ?? typeName(el.type, { world, start: true });
  const rest = [own === null ? el.supertype : null, (el as Record<string, unknown>).subtype];
  return [type, ...rest.filter((v): v is string => typeof v === 'string' && v.trim() !== '')].join(' · ');
}

let seq = 0;

/** The card. `world` is the world as read (its `x_names` give a type its word). */
export function earlyElementCard(el: Element, worldName: string, world: object | null): HTMLElement {
  const card = document.createElement('section');
  card.className = 'atlas-early-element';
  card.dataset.role = 'early-element';
  card.tabIndex = 0; // a long text scrolls by keyboard
  // The overlay puts the focus here by itself: its ring shows once a key is used.
  card.addEventListener('keydown', () => card.classList.add('by-key'), { once: true });

  const head = document.createElement('div');
  head.className = 'atlas-early-element-head';
  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = ELEMENT_ICONS[el.type] ?? 'category';
  const title = document.createElement('h2');
  title.className = 'atlas-early-element-name';
  title.id = `atlas-early-element-${++seq}`;
  // Unnamed, it takes the word of the world it comes from, not of a world open behind the overlay.
  title.textContent = (typeof el.name === 'string' && el.name.trim()) || capitalise(theUnnamed(el.type, { world, supertype: el.supertype }));
  card.setAttribute('aria-labelledby', title.id);
  head.append(icon, title);

  const kind = document.createElement('div');
  kind.className = 'atlas-early-element-kind';
  kind.textContent = kindLine(el, world);
  card.append(head, kind);

  for (const f of earlyTextFields(el)) {
    if (f.name !== 'description') {
      const label = document.createElement('h3');
      label.className = 'atlas-early-element-label';
      label.textContent = humanizeFieldName(f.name);
      card.append(label);
    }
    const text = document.createElement('div');
    text.className = 'atlas-field-value-drawn atlas-early-element-text';
    text.dataset.field = f.name;
    // A link to another element prints its label: what it names is not here yet.
    text.innerHTML = markdownToHtml(f.text.length > EARLY_TEXT_MAX ? `${f.text.slice(0, EARLY_TEXT_MAX)}…` : f.text, { breaks: true, owLink: () => null });
    card.append(text);
  }

  const rest = document.createElement('p');
  rest.className = 'atlas-early-element-rest';
  rest.textContent = earlyElementRestLine(worldName);
  card.append(rest);
  return card;
}

/**
 * The world is open and the overlay about to go: who was reading the card goes
 * on from the element's name on its page. A person who has moved the focus out
 * of the card keeps their place. The open is done, so a fault here is only logged.
 */
export function handOnFromEarlyElement(id: string): void {
  const at = document.activeElement;
  if (at && at !== document.body && !at.closest('[data-role="early-element"]')) return;
  try {
    focusArrival(elementPageHeading(id));
  } catch (err) {
    console.warn('[early-element] the focus was not handed on:', err); // raw-error-ok: a console record
  }
}
