/**
 * rekeyBody: the one reference transform for giving elements new ids.
 *
 * Given an element body and a map old id → new id, return the body with every
 * REFERENCE to an old id replaced, and whether anything changed. Pure,
 * idempotent under the map, copy-on-write (an untouched body comes back as the
 * same object). Used by the re-key kernel (`store/rekey.ts`) for the new
 * elements and for every referrer.
 *
 * What is a reference (the field-path table):
 *   - any top-level string or string[] member EQUAL to an old id, except in
 *     identity/stamp fields and prose (a bare uuid a writer typed is text);
 *   - an `ow://<type>/<id>` link inside ANY top-level string (story,
 *     description, custom text), as the SDK reads it (`rewriteOwLinks`): the
 *     id, and a `?lens=` id, looked up as written and then lowercase; the
 *     type word, a moment and every other byte kept;
 *   - the TipTap sidecar `atlas_richtext_json` (object, or the JSON string
 *     older and foreign files carry): `elementChip` and `mention` nodes'
 *     `attrs.id`, and `link` marks whose href holds an ow:// link (a moment, a
 *     lens and a query kept, through the same rewriter), and the links in what
 *     stands as typed (`core/kept-as-typed.ts`). The serializer
 *     turns them all into `ow://` links, so missing one lets the editor write
 *     the old id back into `story` on the next keystroke, and the relation
 *     derive (#50) then re-links it;
 *   - `atlas_page_blocks`, walked RAW by kind and named field (never through
 *     `parsePageBlocks`, which drops unknown kinds, nor `pageBlocksPatch`,
 *     which recompiles story): card/circle/collection/map ids, `fullPinIds`,
 *     and prose blocks' markdown + richtext. Block ids, chart ids and any
 *     unknown kind are left alone;
 *   - `atlas_told`, what a story was made of (`core/told.ts`): its Event's id;
 *   - inside an `x_` value that is an object or a list, at any depth up to
 *     `NESTED_REKEY_DEPTH` (deeper branches left as they are), a
 *     string that IS an old id, whole and as written (folder spec §3.3: the
 *     one edit a tool may make inside a foreign value), e.g. a layout Map's
 *     `x_layout.settings.ground.map`. Never a substring, an `ow://` link or
 *     an object's key; every other value, and the order of keys, kept;
 *   - one named rule for keys: an Event's `x_record.seats` is keyed by
 *     Character ids, and the record profile (schema-dist `profiles/record.md`,
 *     `seats`) says "a carrier that knows this profile re-keys them with the
 *     Event's `characters` when it re-keys a world". A key in the map is
 *     renamed in place, its value and the key order kept (`rekeyRecordSeats`).
 *   - an `image_url` that is a file in an element's own folder, `media/<old id>/…`
 *     (`core/own-picture.ts`): the kernel moves that folder to the new id.
 * Never touched: `id`, `type`, `name`, stamps, `image_media_id` (a media id),
 * `atlas_page_pub` (the published page's own id), `atlas_calendar`,
 * `atlas_page_theme`, `atlas_page_intent`, `atlas_aliases`, and the profile
 * keys whose pages keep a re-key out (`x_identity_`, `x_packet_`, `x_review_`;
 * `REKEY_EXEMPT_PREFIXES`).
 */
import { GREW_FROM } from '../core/grew-from';
import type { Element, ElementType } from '../core/types';
import { SERVER_AUTHOR_FIELDS, SERVER_SENT_BACK_FIELDS, isRekeyExemptField } from '../core/constants';
import { DECLARED_LINKS } from '@onlyworlds/sdk';
import { namedId, rewriteOwLinks } from '../core/ow-links';
import { isOwnPicture, movedPicture } from '../core/own-picture';
import { isKeptBlock, isPicture } from '../core/kept-as-typed';
import { knownFieldsFor, numberFieldsFor, relationFieldsFor } from '../editor/field-schema';

export type IdMap = ReadonlyMap<string, string>;

const SKIP = new Set<string>([
  ...SERVER_AUTHOR_FIELDS,
  ...SERVER_SENT_BACK_FIELDS, // opaque: never an id to rewrite
  'id', 'type', 'name', 'created_at', 'local_updated_at', 'server_updated_at', 'updated_at',
  'image_media_id', 'atlas_page_pub', 'atlas_calendar', 'atlas_page_theme', 'atlas_page_intent', 'atlas_aliases',
]);
const SIDECAR = 'atlas_richtext_json';
const BLOCKS = 'atlas_page_blocks';
const TOLD = 'atlas_told';
const CHIP_NODES = new Set(['elementChip', 'mention']);

/** Schema text fields per type: prose, never equality-rewritten. */
const proseCache = new Map<ElementType, Set<string>>();
function proseFieldsFor(type: ElementType): Set<string> {
  let set = proseCache.get(type);
  if (!set) {
    set = new Set(['story', 'description']);
    try {
      const rel = new Set<string>();
      for (const r of relationFieldsFor(type)) { rel.add(r.diskField); rel.add(r.schemaField); }
      const nums = numberFieldsFor(type);
      for (const f of knownFieldsFor(type)) if (!rel.has(f) && !nums.has(f)) set.add(f);
    } catch { /* unknown type: story + description only */ }
    proseCache.set(type, set);
  }
  return set;
}

/**
 * Replace the id (and the lens) of every element address in a text whose id is
 * in the map: looked up as written, then by the lowercase reading (the map's
 * keys are ids as held). Only those bytes change; a text where nothing moves
 * comes back as the same string.
 */
export function rekeyOwLinks(text: string, map: IdMap): string {
  const has = (id: string): boolean => map.has(id);
  const moved = (id: string | null): string | null => (id === null ? null : map.get(id) ?? null);
  return rewriteOwLinks(text, l => ({
    id: moved(namedId(l, has)),
    lens: l.lensAsWritten !== null && l.lens !== null
      ? moved(namedId({ idAsWritten: l.lensAsWritten, id: l.lens }, has))
      : null,
  }));
}

function rekeyHref(href: unknown, map: IdMap): unknown {
  return typeof href === 'string' ? rekeyOwLinks(href, map) : href;
}

/** Walk a TipTap JSON node; returns the same node when nothing changed. */
function rekeyDocNode(node: unknown, map: IdMap): unknown {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const n = node as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  const set = (k: string, v: unknown) => { if (!out) out = { ...n }; out[k] = v; };

  if (typeof n.type === 'string' && CHIP_NODES.has(n.type) && n.attrs && typeof n.attrs === 'object') {
    const attrs = n.attrs as Record<string, unknown>;
    // A chip's id names its element as an address does (as written, then lowercase).
    const named = typeof attrs.id === 'string'
      ? namedId({ idAsWritten: attrs.id, id: attrs.id.toLowerCase() }, x => map.has(x))
      : null;
    const next = named !== null ? map.get(named) : undefined;
    if (next) set('attrs', { ...attrs, id: next });
    if (isPicture(attrs)) {
      const label = rekeyHref(attrs.label, map);
      if (label !== attrs.label) set('attrs', { ...attrs, label });
    }
  }
  if (Array.isArray(n.marks)) {
    let changed = false;
    const marks = n.marks.map(mark => {
      if (!mark || typeof mark !== 'object') return mark;
      const mk = mark as Record<string, unknown>;
      if (mk.type !== 'link' || !mk.attrs || typeof mk.attrs !== 'object') return mark;
      const attrs = mk.attrs as Record<string, unknown>;
      const href = rekeyHref(attrs.href, map);
      if (href === attrs.href) return mark;
      changed = true;
      return { ...mk, attrs: { ...attrs, href } };
    });
    if (changed) set('marks', marks);
  }
  if (Array.isArray(n.content)) {
    let changed = false;
    // A block kept as typed holds its links in its text.
    const kept = isKeptBlock(n.type, n.attrs as Record<string, unknown> | null);
    const content = n.content.map(child => {
      const text = kept ? (child as { text?: unknown } | null)?.text : undefined;
      const moved = rekeyHref(text, map);
      const c = moved !== text ? { ...(child as object), text: moved } : rekeyDocNode(child, map);
      if (c !== child) changed = true;
      return c;
    });
    if (changed) set('content', content);
  }
  return out ?? node;
}

/** A sidecar is an object, or a JSON string (older/foreign files); unparseable strings stay untouched. */
export function rekeySidecar(value: unknown, map: IdMap): unknown {
  if (typeof value === 'string') {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { return value; }
    const next = rekeyDocNode(parsed, map);
    return next === parsed ? value : JSON.stringify(next);
  }
  return rekeyDocNode(value, map);
}

/**
 * A list of links names each element once (folder format 0.3.24): a writer
 * that builds a list builds it so, and one served a repeat writes it back as
 * served. The rewrite builds: `[old, new]` would come out `[new, new]`. So an
 * id the rewrite lands on appears as many times as the most any one served
 * entry that lands there appeared, in its first places: `[old, new]` gives one,
 * `[old, old]` and `[new, old, old]` give two (the served repeat, rewritten).
 * Only for a link list: a positional list (a page's `atlas_page_refs`, a
 * block's ids, which mirror each other by place) keeps its length.
 */
export function rekeyIdList(value: readonly unknown[], rewrite: (v: unknown) => unknown): unknown[] | null {
  const outs = value.map(rewrite);
  if (outs.every((o, i) => o === value[i])) return null;
  const served = new Map<string, Map<unknown, number>>();
  outs.forEach((o, i) => {
    if (typeof o !== 'string') return;
    const by = served.get(o) ?? new Map<unknown, number>();
    by.set(value[i], (by.get(value[i]) ?? 0) + 1);
    served.set(o, by);
  });
  const left = new Map<string, number>();
  for (const [o, by] of served) {
    let most = 0;
    for (const n of by.values()) if (n > most) most = n;
    left.set(o, most);
  }
  const out: unknown[] = [];
  for (const o of outs) {
    if (typeof o === 'string') {
      const n = left.get(o)!;
      if (n === 0) continue;
      left.set(o, n - 1);
    }
    out.push(o);
  }
  return out;
}

const rewriteId = (map: IdMap) => (v: unknown): unknown => (typeof v === 'string' ? map.get(v) ?? v : v);

function rekeyIdArray(value: unknown, map: IdMap): unknown {
  if (!Array.isArray(value)) return value;
  let changed = false;
  const out = value.map(v => {
    const next = typeof v === 'string' ? map.get(v) : undefined;
    if (next) { changed = true; return next; }
    return v;
  });
  return changed ? out : value;
}

/** What a story was made of: the Event's id. */
function rekeyTold(value: unknown, map: IdMap): unknown {
  const event = value && typeof value === 'object' && !Array.isArray(value) ? (value as { event?: unknown }).event : undefined;
  return typeof event === 'string' && map.has(event) ? { ...(value as object), event: map.get(event) } : value;
}

/** A schema multi-link's list: rewritten, each element once. */
function rekeyLinkList(value: unknown, map: IdMap): unknown {
  if (!Array.isArray(value)) return value;
  return rekeyIdList(value, rewriteId(map)) ?? value;
}

const multiCache = new Map<ElementType, Set<string>>();
function multiLinkFieldsFor(type: ElementType): Set<string> {
  let set = multiCache.get(type);
  if (!set) {
    set = new Set();
    try {
      for (const r of relationFieldsFor(type)) if (r.kind === 'multi') { set.add(r.diskField); set.add(r.schemaField); }
    } catch { /* unknown type: no multi-links */ }
    multiCache.set(type, set);
  }
  return set;
}

function rekeyIdString(value: unknown, map: IdMap): unknown {
  return typeof value === 'string' ? map.get(value) ?? value : value;
}

/**
 * How deep the nested walk goes inside one `x_` value. A list or object nested
 * deeper than this is left exactly as it is, ids included: a value that deep is
 * no reference anyone wrote by hand, and walking it would exhaust the stack
 * (a re-key that throws after its journal is written throws again at every
 * recovery). `JSON.stringify` with an indent gives up near 3,000 levels anyway.
 */
export const NESTED_REKEY_DEPTH = 1000;

/**
 * An `x_` value's ids at any depth up to `NESTED_REKEY_DEPTH`: a string equal
 * to an old id, whole, in a list or as an object's value. Keys, numbers,
 * booleans, nulls and every other string stay as they are; an untouched branch
 * comes back as the same object, and a touched object keeps its keys in their
 * order (an own `__proto__` key stays an own key).
 */
function rekeyNested(value: unknown, map: IdMap, depth = 0): unknown {
  if (typeof value === 'string') return map.get(value) ?? value;
  if (depth >= NESTED_REKEY_DEPTH) return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map(v => {
      const next = rekeyNested(v, map, depth + 1);
      if (next !== v) changed = true;
      return next;
    });
    return changed ? out : value;
  }
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    let out: Record<string, unknown> | null = null;
    for (const [k, v] of Object.entries(src)) {
      const next = rekeyNested(v, map, depth + 1);
      if (next !== v) {
        if (!out) out = { ...src };
        Object.defineProperty(out, k, { value: next, enumerable: true, writable: true, configurable: true });
      }
    }
    return out ?? value;
  }
  return value;
}

/**
 * What an element grew from (`x_grew_from`): a seed of this world is named by its address, which follows it to a new id;
 * one into another world names that world's element, and stays (the grew-from profile, "What a writer does").
 */
export function rekeyGrewFrom(value: unknown, map: IdMap): unknown {
  if (!Array.isArray(value)) return value;
  let changed = false;
  const out = value.map(entry => {
    const at = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).at : undefined;
    const next = typeof at === 'string' ? rekeyOwLinks(at, map) : at;
    if (next === at) return entry;
    changed = true;
    return { ...entry, at: next };
  });
  return changed ? out : value;
}

/** Raw walk of `atlas_page_blocks`, by kind and named field only. */
function rekeyBlocks(value: unknown, map: IdMap): unknown {
  if (!Array.isArray(value)) return value;
  let changed = false;
  const out = value.map(block => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return block;
    const b = block as Record<string, unknown>;
    const next: Record<string, unknown> = { ...b };
    switch (b.kind) {
      case 'element-card': next.elementId = rekeyIdString(b.elementId, map); break;
      case 'circle': next.knowerId = rekeyIdString(b.knowerId, map); break;
      case 'collection': next.elementIds = rekeyIdArray(b.elementIds, map); break;
      case 'map':
        next.mapId = rekeyIdString(b.mapId, map);
        next.pinIds = rekeyIdArray(b.pinIds, map);
        next.zoneIds = rekeyIdArray(b.zoneIds, map);
        next.fullPinIds = rekeyIdArray(b.fullPinIds, map);
        break;
      case 'prose':
        next.markdown = typeof b.markdown === 'string' ? rekeyOwLinks(b.markdown, map) : b.markdown;
        next.richtextJson = rekeySidecar(b.richtextJson, map);
        break;
      default:
        return block; // headings, charts, and kinds a newer atlas wrote
    }
    const touched = Object.keys(next).some(k => next[k] !== b[k]);
    if (!touched) return block;
    // Keep absent keys absent (a map block without zoneIds means "all zones").
    for (const k of Object.keys(next)) if (!(k in b)) delete next[k];
    changed = true;
    return next;
  });
  return changed ? out : value;
}

/**
 * The record profile's seats rule: an Event's `x_record.seats` keys that are old ids take their new ids,
 * in place (key order and every value kept). A key whose new id is already a key of its own is left as
 * it is, so no seat is lost. Anything that is not an object with an object `seats` comes back as given.
 */
export function rekeyRecordSeats(record: unknown, map: IdMap): unknown {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  const rec = record as Record<string, unknown>;
  const seats = rec.seats;
  if (!seats || typeof seats !== 'object' || Array.isArray(seats)) return record;
  const keys = Object.keys(seats);
  if (!keys.some(k => map.has(k) && !Object.prototype.hasOwnProperty.call(seats, map.get(k)!))) return record;
  const next: Record<string, unknown> = {};
  for (const k of keys) {
    const to = map.get(k);
    const key = to !== undefined && !Object.prototype.hasOwnProperty.call(seats, to) ? to : k;
    Object.defineProperty(next, key, { value: (seats as Record<string, unknown>)[k], enumerable: true, writable: true, configurable: true });
  }
  return { ...rec, seats: next };
}

export function rekeyBody(body: Element, map: IdMap): { body: Element; changed: boolean } {
  if (map.size === 0) return { body, changed: false };
  const prose = proseFieldsFor(body.type);
  let out: Record<string, unknown> | null = null;
  const src = body as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(src)) {
    // An exempt profile key is never an id, even when it equals one (the identity
    // profile's rule 9, folder spec v0.3.11): rewriting it splits the being.
    if (SKIP.has(key) || isRekeyExemptField(key)) continue;
    let next: unknown = value;
    if (key === SIDECAR) next = rekeySidecar(value, map);
    else if (key === BLOCKS) next = rekeyBlocks(value, map);
    else if (key === TOLD) next = rekeyTold(value, map);
    else if (key === GREW_FROM) next = rekeyGrewFrom(value, map);
    else if (key === 'image_url' && isOwnPicture(value)) next = movedPicture(value, map);
    else if (typeof value === 'string') {
      next = !prose.has(key) && map.has(value) ? map.get(value)! : rekeyOwLinks(value, map);
    } else if (key.startsWith('x_') && value !== null && typeof value === 'object') {
      next = DECLARED_LINKS.includes(key) && Array.isArray(value)
        ? rekeyIdList(value, v => rekeyNested(v, map, 1)) ?? value
        : rekeyNested(value, map);
      if (key === 'x_record' && body.type === 'event') next = rekeyRecordSeats(next, map);
    }
    else if (Array.isArray(value)) next = multiLinkFieldsFor(body.type).has(key) ? rekeyLinkList(value, map) : rekeyIdArray(value, map);
    if (next !== value) {
      if (!out) out = { ...src };
      out[key] = next;
    }
  }
  return out ? { body: out as unknown as Element, changed: true } : { body, changed: false };
}
