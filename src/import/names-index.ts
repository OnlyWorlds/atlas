/**
 * What an import holds, by name, for the review that opens into it. Pure.
 *
 * The names of each type in the import's order; what a link in it points at; and, built once when first
 * asked for, what else in the import points at an element. A link goes where the plan sends it
 * (`fateOf`), so the review names what the write links to; records that belong to one element of the
 * world share what points at it.
 */
import type { Element, ElementType } from '../core/types';
import { relationFieldsFor, type RelationField } from '../editor/field-schema';
import { capitalise, nameOrUnnamed, theUnnamed } from '../core/type-words';
import { isEmptyValue, isOthersField } from './add-to';
import { isUuid, normalizeRecord } from './normalize';
import type { ImportPlan, LinkFate, ParseResult, RawRecord } from './types';

export interface ImportEntry { type: ElementType; raw: RawRecord; name: string }
export interface LinkSaid {
  /** The name of what the link points at, or the value itself where nothing answers to it. */
  name: string;
  /** False: neither the import nor the world holds it. */
  found: boolean;
  /** The link is written as an id, which a new element keeps even where nothing answers to it. */
  byId: boolean;
  /** Set when the plan leaves the link out. */
  dropped?: LinkFate['dropped'];
}
export interface FieldSaid { field: string; value: unknown; links?: LinkSaid[] }

export interface NamesIndex {
  byType: Map<ElementType, ImportEntry[]>;
  /** What the import says of an element, in its own order: no empty field, none of another tool's. */
  fieldsOf(entry: ImportEntry): FieldSaid[];
  /** The other elements of the import whose links point at this one, each once, in the import's order. */
  namedBy(entry: ImportEntry): ImportEntry[];
}

export function buildNamesIndex(parsed: ParseResult, plan: ImportPlan, existing: readonly Element[] = []): NamesIndex {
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

  /** The element of the plan a record becomes or belongs to. */
  const idOf = (e: ImportEntry): string | undefined => plan.outcomes.get(e.raw)?.id;
  let nameById: Map<string, string> | null = null;
  const nameAt = (id: string): string | undefined => {
    if (!nameById) {
      nameById = new Map();
      for (const e of existing) nameById.set(e.id.toLowerCase(), nameOrUnnamed(e, { start: true }));
      for (const entries of byType.values()) for (const e of entries) {
        const at = idOf(e)?.toLowerCase();
        if (at !== undefined && !nameById.has(at)) nameById.set(at, e.name || capitalise(theUnnamed(e.type, { world: null })));
      }
    }
    return nameById.get(id.toLowerCase());
  };
  const valuesOf = (v: unknown, kind: RelationField['kind']): string[] =>
    (kind === 'multi' ? (Array.isArray(v) ? v : []) : [v]).filter((x): x is string => typeof x === 'string' && x.trim() !== '');

  const sayLink = (rel: RelationField, raw: RawRecord, value: string): LinkSaid => {
    const byId = isUuid(value);
    const fate = plan.fateOf?.(raw, rel, value);
    const name = fate?.id === undefined || fate.nowhere ? undefined : nameAt(fate.id);
    return { name: name ?? value.trim(), found: name !== undefined && !fate!.dropped, byId, ...(fate?.dropped ? { dropped: fate.dropped } : {}) };
  };

  /** By the element of the plan: the records whose links name it. */
  let pointers: Map<string, ImportEntry[]> | null = null;
  const pointersOf = (): Map<string, ImportEntry[]> => {
    if (pointers) return pointers;
    pointers = new Map();
    for (const [type, entries] of byType) {
      const rels = relationFieldsFor(type);
      for (const from of entries) {
        const seen = new Set<string | undefined>([idOf(from)]);
        for (const rel of rels) {
          for (const value of valuesOf(from.raw[rel.schemaField], rel.kind)) {
            const to = plan.fateOf?.(from.raw, rel, value)?.id;
            if (to === undefined || seen.has(to)) continue;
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
    namedBy: entry => pointersOf().get(idOf(entry) ?? '') ?? [],
  };
}
