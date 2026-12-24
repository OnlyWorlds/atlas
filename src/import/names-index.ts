/**
 * What an import holds, by name, for the review that opens into it. Pure.
 *
 * The names of each type in the import's order; what a link in it points at; and, built once when first
 * asked for, what else in the import links to an element. A link goes where the plan sends it
 * (`fateOf`), so the review names what the write links to; records that belong to one element of the
 * world share what links to it. Whose text speaks of a name is looked up for that name alone.
 */
import { nameFinder } from '@onlyworlds/sdk';
import type { Element, ElementType } from '../core/types';
import { relationFieldsFor, scalarKindsFor, type RelationField } from '../editor/field-schema';
import { capitalise, nameOrUnnamed, theUnnamed } from '../core/type-words';
import { isCustomEditableField, isExtensionField, SERVER_MARK_FIELDS } from '../core/constants';
import { isEmptyValue } from './add-to';
import { isUuid, normalizeRecord, normName } from './normalize';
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
  /** With `dropped: 'type'`: what the element is. */
  is?: LinkFate['is'];
  /** How many of the world answer to the name, when the plan takes one of them. */
  oneOf?: number;
}
export interface FieldSaid { field: string; value: unknown; links?: LinkSaid[] }

export interface NamesIndex {
  byType: Map<ElementType, ImportEntry[]>;
  /** What the import says of an element, in its own order: no empty field, none a tool keeps for itself. */
  fieldsOf(entry: ImportEntry): FieldSaid[];
  /** The other elements of the import whose links point at this one, each once, in the import's order. */
  linkedFrom(entry: ImportEntry): ImportEntry[];
  /** The other elements of the import with this one's name in a text of theirs, each once, in the import's order. */
  spokenOfIn(entry: ImportEntry): ImportEntry[];
}

/** A field of the standard, or a person's own `x_` field; not Atlas's, a profile's, or the server's marks. */
function isShown(field: string): boolean {
  if ((SERVER_MARK_FIELDS as readonly string[]).includes(field)) return false;
  return !isExtensionField(field) || (field.startsWith('x_') && isCustomEditableField(field));
}

/** Texts that are no words about anybody. */
const NO_WORDS = new Set(['image_url', 'element_type']);

/**
 * Does a text speak of this name: the SDK's finder (conv. 197: a whole name in any script, three
 * characters at least), in the same case, since a name like Will folds into a common word. The finder
 * reads nothing inside a link, so a link is read as its label.
 */
function speaksOf(name: string): (text: string) => boolean {
  const find = nameFinder([{ id: 'it', name }], { case: 'exact' });
  return text => text.includes(name) && find(text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')).length > 0;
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
    return { name: name ?? value.trim(), found: name !== undefined && !fate!.dropped, byId, ...(fate?.dropped ? { dropped: fate.dropped } : {}), ...(fate?.is ? { is: fate.is } : {}), ...(fate?.oneOf ? { oneOf: fate.oneOf } : {}) };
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
        if (field === 'id' || field === 'name' || !isShown(field) || isEmptyValue(value)) continue;
        const rel = rels.get(field);
        if (!rel) { out.push({ field, value }); continue; }
        const links = valuesOf(value, rel.kind).map(v => sayLink(rel, entry.raw, v));
        if (links.length > 0) out.push({ field, value, links });
      }
      return out;
    },
    linkedFrom: entry => pointersOf().get(idOf(entry) ?? '') ?? [],
    spokenOfIn(entry) {
      const speaks = speaksOf(entry.name);
      const inValue = (v: unknown): boolean => (typeof v === 'string' ? speaks(v) : Array.isArray(v) ? v.some(inValue) : !!v && typeof v === 'object' && Object.values(v).some(inValue));
      const out: ImportEntry[] = [];
      for (const [type, entries] of byType) {
        const kinds = scalarKindsFor(type);
        for (const from of entries) {
          // Never itself: this record, another of the same element, or another of the same name.
          if (from === entry || idOf(from) === idOf(entry) || (type === entry.type && normName(from.name) === normName(entry.name))) continue;
          const says = Object.entries(from.raw).some(([field, v]) =>
            field !== 'name' && !NO_WORDS.has(field) && (kinds.get(field) === 'text' || (isExtensionField(field) && isShown(field))) && inValue(v));
          if (says) out.push(from);
        }
      }
      return out;
    },
  };
}
