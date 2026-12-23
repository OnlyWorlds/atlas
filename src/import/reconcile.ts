/**
 * Import reconcile core — pure. No FolderStore, no network.
 *
 * Turns a parsed payload + the target world's existing elements into an
 * ImportPlan (creates / updates / skips + a report). The applier (B2) walks the
 * plan and writes to the folder; FK ordering / id-swap is the SyncEngine's push
 * concern, NOT import's — the local folder has no FK constraints (convention #81).
 *
 * Identity strategy, decided per element (convention #82):
 *   - keep-ids: a relation value that is a valid uuid passes through (after the
 *     incoming-id remap below). A full ow.com world export is uniformly keep-ids.
 *   - resolve-names: a relation value that is a non-uuid string is a NAME,
 *     resolved against the lookup via FIELD_SCHEMA[type][field].target (#84).
 *
 * Matching (convention #83): by uuid id first (only when names agree — a bare
 * uuid collision between unrelated elements must NOT clobber), then normalized
 * name+type. Matched elements skip (default), overwrite, or take what they
 * lack (`add`, whose rule is add-to.ts) per options.
 *
 * Incoming-id remap: when an incoming record's uuid is discarded (it matched an
 * existing element by name, or collided with an unrelated existing id and got a
 * fresh one), uuid references to that discarded id from OTHER records are
 * rewritten to the final id — otherwise they'd dangle silently. Relation fields
 * go through resolveRelations; ow:// prose, sidecar and page blocks through
 * remapProse (the re-key kernel's rekeyBody).
 *
 * Id case (the address profile's writer rule): a new element's id is the
 * incoming id trimmed and lowercased, and every reference to it in the same
 * import follows (the remap holds the id as written → the final id whenever
 * the spelling changes). An id already held in the world is never re-spelled:
 * a match keeps the held id. Ids are compared lowercase, so an incoming id in
 * capitals beside the same id held in lowercase is that element, not a second.
 */

import { relationFieldsFor } from '../editor/field-schema';
import { rekeyBody } from '../store/rekey-body';
import { remapStrandMark, STRAND_KEY } from '../core/strand-mark';
import { newElementId } from '../store/folder-store';
import { ALL_ELEMENT_TYPES, type Element, type ElementType, type WorldMeta } from '../core/types';
import { isUuid, keyNT, normName, normalizeRecord } from './normalize';
import { metaList } from '../core/meta-list';
import { addTo, addToWorld, newThings } from './add-to';
import type { ImportPlan, ImportReport, ParseResult, RawRecord, ReconcileOptions } from './types';

const ALL_ELEMENT_TYPES_SET = new Set<string>(ALL_ELEMENT_TYPES);

interface Incoming {
  type: ElementType;
  record: RawRecord; // normalized; relations still under bare (schema) name
  name: string;
  finalId: string;
  raw: RawRecord; // the record as parsed, the key its outcome is told by
  action: 'insert' | 'update' | 'skip' | 'add';
  targetId: string; // existing id if matched, else finalId
}

export function reconcile(
  parsed: ParseResult,
  existing: Element[] = [],
  opts: ReconcileOptions = {},
): ImportPlan {
  const matchByName = opts.matchByName ?? true;
  const onConflict = opts.onConflict ?? 'skip';
  const mergeMultiLinks = opts.mergeMultiLinks ?? false;
  // An element born by an import arrives now (the home's grid reads arrival from a v7 id).
  const genId = opts.genId ?? (() => newElementId());

  const report: ImportReport = {
    created: 0,
    updated: 0,
    skipped: 0,
    added: 0,
    unchanged: 0,
    left: [],
    worldFilled: [],
    skippedNew: 0,
    invalidRecords: 0,
    unknownFieldsDropped: 0,
    droppedLinks: [],
    ambiguousNames: [],
    repeatedIds: [],
  };

  const plan: ImportPlan = { creates: [], updates: [], skips: [], adds: [], outcomes: new Map(), onConflict, report };
  if (!parsed.ok) return plan;

  // --- existing lookups ---
  const existingById = new Map<string, Element>();
  const existingByLowerId = new Map<string, Element>(); // ids compared lowercase
  const existingByNameType = new Map<string, Element>();
  for (const e of existing) {
    existingById.set(e.id, e);
    const lower = e.id.toLowerCase();
    if (!existingByLowerId.has(lower)) existingByLowerId.set(lower, e);
    if (e.name) existingByNameType.set(keyNT(e.type, e.name), e);
  }
  const existingOf = (id: string): Element | undefined =>
    existingById.get(id) ?? existingByLowerId.get(id.toLowerCase());

  // --- pass 1: normalize + decide action + assign final ids + build id remap ---
  const incoming: Incoming[] = [];
  const incomingIdRemap = new Map<string, string>(); // incoming uuid as written → finalId, when they differ
  const lowerRemap = new Map<string, string>(); // the same, keyed lowercase (a fallback for any spelling)
  const assignedIds = new Set<string>(); // final ids already claimed this batch (in-batch dup guard)
  const assignedLower = new Set<string>(); // the same, lowercase (a guard that ignores case)
  const seenLower = new Set<string>(); // the ids this import's records carry, lowercase, for the review's count
  for (const [type, records] of parsed.byType) {
    const claimed = new Set<string>(); // existing ids claimed by a name match this type
    for (const raw of records) {
      const name = typeof raw.name === 'string' ? raw.name : '';
      // Pins and markers are unnamed by design (atlas creates them with an
      // empty name) — dropping them here broke export→import round-trips
      // for every unnamed spatial artifact (found via the sample
      // world). Everything else still requires a name.
      const nameOptional = type === 'pin' || type === 'marker';
      if (!name.trim() && !nameOptional) {
        report.invalidRecords++;
        continue;
      }
      const { record, droppedUnknown } = normalizeRecord(raw, type, { keepUnknown: parsed.envelope === true });
      report.unknownFieldsDropped += droppedUnknown;

      const rawId = typeof record.id === 'string' && isUuid(record.id) ? record.id : undefined;
      // The writer's spelling of a new id: trimmed and lowercase.
      const newId = rawId?.trim().toLowerCase();

      let matched: Element | undefined;
      let heldOtherType = false;
      const exById = rawId ? existingOf(rawId.trim()) : undefined;
      if (exById) {
        // Id match — but only when names agree (or a side is unnamed). A bare
        // uuid collision between unrelated elements must not clobber (#83 guard).
        // And only within one type: an element never changes its type, so a record of another type is
        // another element, and lands with an id of its own.
        const ex = exById;
        const named = !ex.name || normName(ex.name) === normName(name);
        if (ex.type === type && named) matched = ex;
        // Within the world's own export an id IS the element, renamed or not.
        else if (opts.sameWorld && ex.type === type) matched = ex;
        else if (ex.type !== type && named) heldOtherType = true;
      }
      if (!matched && matchByName && name.trim()) {
        // Empty names never name-match (two unnamed pins are not "the same").
        const cand = existingByNameType.get(keyNT(type, name));
        if (cand && !claimed.has(cand.id)) matched = cand;
      }

      let action: Incoming['action'];
      let finalId: string;
      let targetId: string;
      if (matched) {
        claimed.add(matched.id);
        finalId = matched.id;
        targetId = matched.id;
        action = onConflict === 'overwrite' ? 'update' : onConflict;
      } else {
        // Insert. Keep the incoming uuid unless it collides with a DIFFERENT
        // existing element OR another incoming record already claimed it this
        // batch — then mint a fresh one. Without the in-batch guard, two records
        // sharing a raw id would both resolve to it and the second would silently
        // overwrite the first on apply.
        finalId = newId && !existingByLowerId.has(newId) && !assignedLower.has(newId) ? newId : genId();
        targetId = finalId;
        action = 'insert';
      }
      assignedIds.add(finalId);
      assignedLower.add(finalId.toLowerCase());
      // An id an earlier record of this import already carries, in any case and any type, that arrives
      // as an element of its own under a new id (above) is named in the review (1.125.69).
      if (newId && seenLower.has(newId) && action === 'insert' && finalId.toLowerCase() !== newId) report.repeatedIds.push({ type, id: rawId!.trim(), name });
      if (newId) seenLower.add(newId);
      // A held element of another type that this record's id names, under the same name or none, which
      // an import took for this record until 1.125.69: the record is an element of its own now, and a
      // reference to the id keeps naming the held element, as it did then, so no remap entry is made
      // (links by type are not read here, so none moves). The held id keeps the bookkeeping a match
      // gave it (claimed, and every spelling of it re-spelled to the held one), so no reference
      // resolves otherwise than it did.
      if (heldOtherType) {
        const refId = exById!.id;
        assignedIds.add(refId);
        if (rawId && rawId !== refId) incomingIdRemap.set(rawId, refId);
        if (rawId && rawId.trim() !== rawId && rawId.trim() !== refId) incomingIdRemap.set(rawId.trim(), refId);
        if (newId && newId !== refId && !incomingIdRemap.has(newId) && !lowerRemap.has(newId) && !assignedIds.has(newId)) lowerRemap.set(newId, refId);
        incoming.push({ type, raw, record, name, finalId, action, targetId });
        continue;
      }
      if (rawId && rawId !== finalId) incomingIdRemap.set(rawId, finalId);
      if (rawId && rawId.trim() !== rawId && rawId.trim() !== finalId) incomingIdRemap.set(rawId.trim(), finalId);
      // Keyed lowercase too, so a reference in any spelling follows a record
      // the import re-minted. The first record wins a lowercase key; an id a
      // record holds (assignedIds) never becomes one, here or after (below).
      if (newId && newId !== finalId && !incomingIdRemap.has(newId) && !lowerRemap.has(newId) && !assignedIds.has(newId)) lowerRemap.set(newId, finalId);
      incoming.push({ type, raw, record, name, finalId, action, targetId });
    }
  }

  // --- name → id resolution lookup (import overrides existing; flag dup names) ---
  const idByNameType = new Map<string, string>();
  for (const e of existing) if (e.name) idByNameType.set(keyNT(e.type, e.name), e.id);
  const seenImportKeys = new Set<string>();
  const flaggedDup = new Set<string>();
  for (const inc of incoming) {
    const k = keyNT(inc.type, inc.name);
    if (seenImportKeys.has(k) && !flaggedDup.has(k)) {
      flaggedDup.add(k);
      report.ambiguousNames.push({ type: inc.type, name: inc.name });
    }
    seenImportKeys.add(k);
    idByNameType.set(k, inc.finalId); // last-wins for resolution
  }

  // --- type-by-final-id (for deriving pin element_type) ---
  const typeById = new Map<string, ElementType>();
  for (const e of existing) typeById.set(e.id, e.type);
  for (const inc of incoming) typeById.set(inc.finalId, inc.type);

  // A uuid value's final id: the remap as written, then an import's own id as
  // written, then the same two lowercase; a value naming no record of this
  // import (an element already in the world) stays as written.
  const importIdOf = (value: string): string => {
    const t = value.trim();
    const hit = incomingIdRemap.get(t) ?? (assignedIds.has(t) ? t : undefined);
    if (hit !== undefined) return hit;
    const lower = t.toLowerCase();
    return incomingIdRemap.get(lower) ?? (assignedIds.has(lower) ? lower : undefined) ?? lowerRemap.get(lower) ?? t;
  };
  // A record assigned later may hold a lowercase key: then the key is its, never a fallback.
  for (const k of [...lowerRemap.keys()]) if (assignedIds.has(k)) lowerRemap.delete(k);
  // The prose, sidecar and page-block remap: as written, then any spelling's lowercase key.
  const proseRemap = new Map<string, string>(incomingIdRemap);
  for (const [k, v] of lowerRemap) if (!proseRemap.has(k)) proseRemap.set(k, v);

  // --- pass 2: resolve relations + bucket ---
  // What an earlier record of this import already adds to a held element, so a second record for it is
  // measured against both.
  const grown = new Map<string, Element>();
  const addedIds = new Set<string>();
  const unchangedIds = new Set<string>();
  // A link to an element the world holds keeps the held spelling of its id, so a joined list never names it twice.
  const heldIdOf = (value: string): string => { const id = importIdOf(value); return existingOf(id)?.id ?? id; };
  for (const inc of incoming) {
    if (inc.action === 'skip' || inc.action === 'add') {
      const adding = inc.action === 'add';
      const held = grown.get(inc.targetId) ?? existingById.get(inc.targetId)!;
      // A skipped record's links drop with it, so they are not counted as dropped.
      const theirs = remapProse(
        inc.type,
        resolveRelations(inc, idByNameType, heldIdOf, typeById, adding ? report : { ...report, droppedLinks: [] }),
        proseRemap,
      );
      const { patch, ...added } = addTo(held, theirs);
      plan.outcomes.set(inc.raw, { action: inc.action, id: inc.targetId, added });
      const news = newThings(added);
      if (news > 0) grown.set(inc.targetId, { ...held, ...patch } as Element);
      if (!adding) {
        plan.skips.push({ type: inc.type, id: inc.targetId, name: inc.name });
        report.skipped++;
        report.skippedNew += news;
        continue;
      }
      for (const l of added.left) report.left.push({ type: inc.type, id: inc.targetId, name: held.name || inc.name, ...l });
      if (news > 0) {
        plan.adds.push({ type: inc.type, id: inc.targetId, incoming: theirs });
        addedIds.add(inc.targetId);
      } else unchangedIds.add(inc.targetId);
      continue;
    }
    plan.outcomes.set(inc.raw, { action: inc.action, id: inc.targetId });

    const resolved = remapProse(
      inc.type,
      resolveRelations(inc, idByNameType, importIdOf, typeById, report),
      proseRemap,
    );

    if (inc.action === 'insert') {
      plan.creates.push({ type: inc.type, data: { ...resolved, id: inc.finalId } });
      report.created++;
    } else {
      const patch: RawRecord = { ...resolved };
      delete patch.id;
      const finalPatch = mergeMultiLinks
        ? unionMultiLinks(patch, existingById.get(inc.targetId), inc.type)
        : patch;
      plan.updates.push({ type: inc.type, id: inc.targetId, patch: finalPatch });
      report.updated++;
    }
  }

  report.added = addedIds.size;
  report.unchanged = [...unchangedIds].filter(id => !addedIds.has(id)).length;

  // --- world metadata (full-world only) ---
  if (parsed.format === 'full-world' && parsed.world) {
    plan.worldMeta = mapWorldBlock(parsed.world);
    // The strand's mark names elements: an id this import gave a fresh id follows it.
    const meta = plan.worldMeta as Record<string, unknown>;
    const strand = remapStrandMark(meta[STRAND_KEY], incomingIdRemap);
    if (strand.changed) meta[STRAND_KEY] = strand.value;
  }
  if (parsed.envelope === true) plan.envelope = true;
  if (onConflict === 'add' && opts.existingWorld && plan.worldMeta) {
    const world = addToWorld(opts.existingWorld, plan.worldMeta);
    report.worldFilled = world.filled;
    for (const l of world.left) report.left.push({ type: 'world', id: '', name: opts.existingWorld.name ?? '', ...l });
  }

  return plan;
}

/** Resolve relation values to ids; rename spatial relations to disk shape; dedup multi-links. */
function resolveRelations(
  inc: Incoming,
  idByNameType: Map<string, string>,
  importIdOf: (value: string) => string,
  typeById: Map<string, ElementType>,
  report: ImportReport,
): RawRecord {
  const out: RawRecord = { ...inc.record };
  for (const rel of relationFieldsFor(inc.type)) {
    const src = rel.schemaField;
    if (!(src in out)) continue;
    const v = out[src];
    const target = rel.target ?? polymorphicTarget(inc.record);

    if (rel.kind === 'single') {
      let resolved: string | undefined;
      if (typeof v === 'string' && v.trim()) {
        if (isUuid(v)) {
          resolved = importIdOf(v);
        } else {
          const id = target ? idByNameType.get(keyNT(target, v)) : undefined;
          if (id) resolved = id;
          else report.droppedLinks.push({ type: inc.type, element: inc.name, field: rel.diskField, value: v });
        }
      }
      if (rel.diskField !== src) delete out[src];
      if (resolved !== undefined) out[rel.diskField] = resolved;
      else delete out[rel.diskField];
    } else {
      const arr = Array.isArray(v) ? v : [];
      const seen = new Set<string>();
      const resolvedArr: string[] = [];
      for (const item of arr) {
        if (typeof item !== 'string' || !item.trim()) continue;
        let id: string | undefined;
        if (isUuid(item)) {
          id = importIdOf(item);
        } else {
          id = target ? idByNameType.get(keyNT(target, item)) : undefined;
          if (!id) {
            report.droppedLinks.push({ type: inc.type, element: inc.name, field: rel.diskField, value: item });
            continue;
          }
        }
        if (id && !seen.has(id)) {
          seen.add(id);
          resolvedArr.push(id);
        }
      }
      if (rel.diskField !== src) delete out[src];
      out[rel.diskField] = resolvedArr;
    }
  }

  // Pin: derive element_type from the referenced element. ow.com exports it as a
  // numeric ContentType pk (e.g. "7"), useless to atlas; drop it when we can't
  // derive so the map-tab self-heal owns it.
  if (inc.type === 'pin') {
    const eid = typeof out.element_id === 'string' ? out.element_id : undefined;
    const t = eid ? typeById.get(eid) : undefined;
    if (t) out.element_type = t;
    else delete out.element_type;
  }

  return out;
}

/**
 * Apply the incoming-id remap to everything EXCEPT relation fields (already
 * resolved above; a second pass could chain X to Y to W): ow:// links in
 * prose, the TipTap sidecar, page blocks. The re-key kernel's transform, so
 * import and re-key agree on what a reference is.
 */
function remapProse(type: ElementType, resolved: RawRecord, map: Map<string, string>): RawRecord {
  if (map.size === 0) return resolved;
  const rel = new Set<string>();
  for (const r of relationFieldsFor(type)) { rel.add(r.schemaField); rel.add(r.diskField); }
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resolved)) if (!rel.has(k)) body[k] = v;
  body.type = type;
  const { body: next, changed } = rekeyBody(body as unknown as Element, map);
  if (!changed) return resolved;
  const out: RawRecord = { ...resolved };
  const nextRec = next as unknown as Record<string, unknown>;
  for (const k of Object.keys(body)) if (k !== 'type') out[k] = nextRec[k];
  return out;
}

/** Polymorphic pin.element_id target: the element_type field, iff it's a real type name. */
function polymorphicTarget(record: RawRecord): ElementType | null {
  const et = record.element_type;
  if (typeof et === 'string' && ALL_ELEMENT_TYPES_SET.has(et.toLowerCase())) {
    return et.toLowerCase() as ElementType;
  }
  return null;
}

/** Union multi-link arrays with the existing element's current values (overwrite + mergeMultiLinks). */
function unionMultiLinks(
  patch: RawRecord,
  existingEl: Element | undefined,
  type: ElementType,
): RawRecord {
  if (!existingEl) return patch;
  const out = { ...patch };
  for (const rel of relationFieldsFor(type)) {
    if (rel.kind !== 'multi') continue;
    const incoming = out[rel.diskField];
    if (!Array.isArray(incoming)) continue;
    const current = Array.isArray(existingEl[rel.diskField]) ? (existingEl[rel.diskField] as string[]) : [];
    out[rel.diskField] = Array.from(new Set([...current, ...(incoming as string[])]));
  }
  return out;
}

/** Map a full-world `World` block to WorldMeta. Drops api_key + world id (convention #85). */
function mapWorldBlock(world: RawRecord): Partial<WorldMeta> {
  const out: Partial<WorldMeta> = {};
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  const strArr = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
    return undefined;
  };

  const name = str(world.name);
  if (name && name.trim()) out.name = name.trim(); // empty name → let caller default it
  const description = str(world.description);
  if (description) out.description = description;
  const version = str(world.version);
  if (version) out.version = version;
  const image_url = str(world.image_url);
  if (image_url) out.image_url = image_url;
  const tfn = strArr(world.time_format_names);
  if (tfn) out.time_format_names = tfn;
  // Equivalents keep whole numbers as the standard types them (keel ca181a3).
  const tfe = Array.isArray(world.time_format_equivalents) ? metaList(world.time_format_equivalents) : undefined;
  if (tfe) out.time_format_equivalents = tfe;
  const tbu = str(world.time_basic_unit);
  if (tbu) out.time_basic_unit = tbu;
  // The now under either spelling (folder-format v0.3.5): the standard's
  // `time_current` first, then keel's wire name, which the site's download
  // carries since its world block became the World whole (dist.50).
  const tc = num(world.time_current) ?? num(world.time_range_current);
  if (tc !== undefined) out.time_current = tc;
  const trmin = num(world.time_range_min);
  if (trmin !== undefined) out.time_range_min = trmin;
  const trmax = num(world.time_range_max);
  if (trmax !== undefined) out.time_range_max = trmax;
  for (const f of ['length_unit', 'mass_unit', 'distance_unit'] as const) {
    const unit = str(world[f])?.trim();
    if (unit) out[f] = unit;
  }
  // Where the copy came from and which slice it is (folder spec §4.2): keel's
  // one-file export is this envelope, so a Character's view imported as a new
  // world stays one and is never offered to go online as the whole.
  // Kept only as objects; their parts are read defensively later.
  const lines = out as Record<string, unknown>;
  if (world.source && typeof world.source === 'object' && !Array.isArray(world.source)) lines.source = world.source;
  if (world.exported_as && typeof world.exported_as === 'object' && !Array.isArray(world.exported_as)) lines.exported_as = world.exported_as;
  // And who made it (v0.3.14): verbatim, so a new world from keel's export
  // says keel made it, never Atlas.
  if (world.producer && typeof world.producer === 'object' && !Array.isArray(world.producer)) lines.producer = world.producer;
  // And where the world first came from, as the server served it
  // (v0.3.16): kept, nulls and all, never derived.
  if (world.origin && typeof world.origin === 'object' && !Array.isArray(world.origin)) lines.origin = world.origin;
  // A profile's keys on the World (`x_names`, a world's own words for the
  // types; names.md): verbatim, as §4.1 keeps every key a writer did not
  // change, so a work world opened from its file still says Employee.
  for (const [key, value] of Object.entries(world)) {
    if (key.startsWith('x_') && value !== undefined) lines[key] = value;
  }
  // api_key + id intentionally dropped — never auto-arm sync (convention #85);
  // atlas generates its own WorldMeta.id.
  return out;
}

export { normName };
