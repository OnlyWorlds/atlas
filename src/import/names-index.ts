/**
 * What an import holds, by name, for the review that opens into it. Pure.
 *
 * The names of each type in the import's order; what a link in it points at; and, built once when first
 * asked for, what else in the import points at an element. A link resolves as reconcile resolves it: an
 * id to the first record that carries it, a name to the last record of the field's type under that name,
 * then to the world the import would go into.
 */
import type { Element, ElementType } from '../core/types';
import { ALL_ELEMENT_TYPES } from '../core/types';
import { relationFieldsFor, type RelationField } from '../editor/field-schema';
import { capitalise, nameOrUnnamed, theUnnamed } from '../core/type-words';
import { isEmptyValue, isOthersField } from './add-to';
import { isUuid, keyNT, normalizeRecord } from './normalize';
import type { ParseResult, RawRecord } from './types';

export interface ImportEntry { type: ElementType; raw: RawRecord; name: string }
export interface LinkSaid {
  /** The name of what the link points at, or the value itself where nothing answers to it. */
  name: string;
  /** False: neither the import nor the world holds it. */
  found: boolean;
  /** The link is written as an id, which the import keeps even where nothing answers to it. */
  byId: boolean;
}
export interface FieldSaid { field: string; value: unknown; links?: LinkSaid[] }

export interface NamesIndex {
  byType: Map<ElementType, ImportEntry[]>;
  /** What the import says of an element, in its own order: no empty field, none of another tool's. */
  fieldsOf(entry: ImportEntry): FieldSaid[];
  /** The other elements of the import whose links point at this one, each once, in the import's order. */
  namedBy(entry: ImportEntry): ImportEntry[];
}

export function buildNamesIndex(parsed: ParseResult, existing: readonly Element[] = []): NamesIndex {
  const byType = new Map<ElementType, ImportEntry[]>();
  for (const [type, records] of parsed.byType) {
    const entries: ImportEntry[] = [];
    for (const raw of records) {
      const name = typeof raw.name === 'string' ? raw.name.trim() : '';
      // A record without a name is left out by the import (a pin's or a marker's is optional).
      if (name || type === 'pin' || type === 'marker') entries.push({ type, raw, name });
    }
    if (entries.length > 0) byType.set(type, entries);
  }

  let lookup: { byId: Map<string, ImportEntry>; byName: Map<string, ImportEntry>; heldById: Map<string, Element>; heldByName: Map<string, Element> } | null = null;
  const look = () => {
    if (lookup) return lookup;
    lookup = { byId: new Map(), byName: new Map(), heldById: new Map(), heldByName: new Map() };
    for (const entries of byType.values()) {
      for (const e of entries) {
        if (isUuid(e.raw.id)) { const id = e.raw.id.trim().toLowerCase(); if (!lookup.byId.has(id)) lookup.byId.set(id, e); }
        if (e.name) lookup.byName.set(keyNT(e.type, e.name), e);
      }
    }
    for (const e of existing) {
      lookup.heldById.set(e.id.toLowerCase(), e);
      if (e.name) lookup.heldByName.set(keyNT(e.type, e.name), e);
    }
    return lookup;
  };

  const targetTypeOf = (rel: RelationField, raw: RawRecord): ElementType | null => {
    if (rel.target) return rel.target;
    const said = typeof raw.element_type === 'string' ? raw.element_type.toLowerCase() : '';
    return (ALL_ELEMENT_TYPES as readonly string[]).includes(said) ? said as ElementType : null;
  };
  const entryAt = (rel: RelationField, raw: RawRecord, value: string): ImportEntry | undefined => {
    if (isUuid(value)) return look().byId.get(value.trim().toLowerCase());
    const target = targetTypeOf(rel, raw);
    return target ? look().byName.get(keyNT(target, value)) : undefined;
  };
  const valuesOf = (v: unknown, kind: RelationField['kind']): string[] =>
    (kind === 'multi' ? (Array.isArray(v) ? v : []) : [v]).filter((x): x is string => typeof x === 'string' && x.trim() !== '');

  const sayLink = (rel: RelationField, raw: RawRecord, value: string): LinkSaid => {
    const byId = isUuid(value);
    const entry = entryAt(rel, raw, value);
    if (entry) return { name: entry.name || capitalise(theUnnamed(entry.type, { world: null })), found: true, byId };
    const target = targetTypeOf(rel, raw);
    const held = byId ? look().heldById.get(value.trim().toLowerCase()) : target ? look().heldByName.get(keyNT(target, value)) : undefined;
    return held ? { name: nameOrUnnamed(held, { start: true }), found: true, byId } : { name: value.trim(), found: false, byId };
  };

  let pointers: Map<ImportEntry, ImportEntry[]> | null = null;
  const pointersOf = (): Map<ImportEntry, ImportEntry[]> => {
    if (pointers) return pointers;
    pointers = new Map();
    for (const [type, entries] of byType) {
      const rels = relationFieldsFor(type);
      for (const from of entries) {
        const seen = new Set<ImportEntry>([from]);
        for (const rel of rels) {
          for (const value of valuesOf(from.raw[rel.schemaField], rel.kind)) {
            const to = entryAt(rel, from.raw, value);
            if (!to || seen.has(to)) continue;
            seen.add(to);
            const list = pointers.get(to);
            if (list) list.push(from); else pointers.set(to, [from]);
          }
        }
      }
    }
    return pointers;
  };

  return {
    byType,
    fieldsOf(entry) {
      const { record } = normalizeRecord(entry.raw, entry.type, { keepUnknown: parsed.envelope === true });
      const rels = new Map(relationFieldsFor(entry.type).map(r => [r.schemaField, r]));
      const out: FieldSaid[] = [];
      for (const [field, value] of Object.entries(record)) {
        if (field === 'id' || field === 'name' || isOthersField(field) || isEmptyValue(value)) continue;
        const rel = rels.get(field);
        if (!rel) { out.push({ field, value }); continue; }
        const links = valuesOf(value, rel.kind).map(v => sayLink(rel, entry.raw, v));
        if (links.length > 0) out.push({ field, value, links });
      }
      return out;
    },
    namedBy: entry => pointersOf().get(entry) ?? [],
  };
}
