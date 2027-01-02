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
 * lack (`add`, whose rule is add-to.ts, and take-new.ts for what is ticked) per options.
 *
 * Several records of one name (six chats in one paste): on `add` and `skip` a
 * later record with no id of its own belongs to the held element the first one
 * matched; on `overwrite` the first overwrites and a later one is new. A Pin or
 * a Marker is a point, not a person: by name it is the one here only in the same
 * Zone or on the same Map, and a later one of its name is always new. In every
 * case a name or an id that a held element was matched by keeps naming it: a
 * new element never takes a link away from it. Several held elements of one
 * name: a settled one stands before a proposed one; two settled ones, and no id
 * that decides, and nothing is written to either (`unsure`). A record matched by
 * its id settles whom a link by its name means.
 *
 * A link into an element that is already there (`add`, `overwrite`) is written
 * only when its target exists and is one: an id that neither the import nor the
 * world holds stays out, and so do an id of another type than the field takes
 * and a name two held elements answer to. All are reported with the dropped
 * links. A new element keeps an id as written. Nor is anything written into an
 * element this person may not change (`mayChange`), or a parent that would close
 * a loop, or added from a record marked hidden or proposed to one that is not.
 *
 * Incoming-id remap: when an incoming record's uuid is discarded (it matched an
 * existing element by name, or collided with an unrelated existing id and got a
 * fresh one), uuid references to that discarded id from OTHER records are
 * rewritten to the final id — otherwise they'd dangle silently. Relation fields
 * go through resolveRelations; ow:// prose, sidecar and page blocks through
 * remapProse (the re-key kernel's rekeyBody).
 *
 * A picture that is a file of a world's folder (`core/own-picture.ts`): an import
 * brings no files, so its path comes in only where that file is in this world,
 * and never over an address. One that stays out is reported (`picturesOut`).
 *
 * Id case (the address profile's writer rule): a new element's id is the
 * incoming id trimmed and lowercased, and every reference to it in the same
 * import follows (the remap holds the id as written → the final id whenever
 * the spelling changes). An id already held in the world is never re-spelled:
 * a match keeps the held id. Ids are compared lowercase, so an incoming id in
 * capitals beside the same id held in lowercase is that element, not a second.
 */

import { relationFieldsFor, type RelationField } from '../editor/field-schema';
import { rekeyBody } from '../store/rekey-body';
import { remapStrandMark, STRAND_KEY } from '../core/strand-mark';
import { isHiddenMark } from '../core/hidden-mark';
import { handsOnAsProposed, isProposed } from '../core/review-mark';
import { isKnownOf } from '../sync/known-of';
import { newElementId } from '../store/folder-store';
import { ALL_ELEMENT_TYPES, type Element, type ElementType, type WorldMeta } from '../core/types';
import { isUuid, keyNT, normName, normalizeRecord } from './normalize';
import { metaList } from '../core/meta-list';
import { isOwnPicture, ownPictureFile } from '../core/own-picture';
import { addTo, addToWorld, countsOtherwise, holdsDates, isEmptyValue, newThings, togetherOf, type LeftField } from './add-to';
import { parentsGivenUp } from './parent-loops';
import { differsOf, isTicked, takesOf, worldDiffers, type LeavingRecord } from './take-new';
import type { DroppedLink, ImportPlan, ImportReport, LinkFate, ParseResult, RawRecord, ReconcileOptions } from './types';

const ALL_ELEMENT_TYPES_SET = new Set<string>(ALL_ELEMENT_TYPES);

/** Points: unnamed by design, and where they have a name it is no one's own (every zone has corners). */
const isPoint = (type: ElementType): boolean => type === 'pin' || type === 'marker';

interface Incoming {
  type: ElementType;
  record: RawRecord; // normalized; relations still under bare (schema) name
  name: string;
  finalId: string;
  raw: RawRecord; // the record as parsed, the key its outcome is told by
  action: 'insert' | 'update' | 'skip' | 'add' | 'unsure';
  targetId: string; // existing id if matched, else finalId
  twins?: Element[]; // several held elements answer to its name: targetId is only one of them
  noPicture?: string; // the path of a picture whose file is not in this world, taken out of `record`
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
    taken: [],
    worldFilled: [],
    worldClosed: false,
    closed: [],
    marked: [],
    matched: 0,
    otherCalendar: false,
    skippedNew: 0,
    invalidRecords: 0,
    picturesOut: [],
    unknownFieldsDropped: 0,
    droppedLinks: [],
    ambiguousNames: [],
    unsure: [],
    repeatedIds: [],
    heldIds: [],
  };

  const plan: ImportPlan = { creates: [], updates: [], skips: [], adds: [], differs: [], takes: [], outcomes: new Map(), onConflict, report };
  if (!parsed.ok) return plan;

  // --- existing lookups ---
  const existingById = new Map<string, Element>();
  const existingByLowerId = new Map<string, Element>(); // ids compared lowercase
  // Who answers to a name: the settled ones of that name, or the proposed ones when there is no other.
  const answers = new Map<string, Element[]>();
  const pointsByName = new Map<string, Element[]>(); // every Pin and Marker with a name
  for (const e of existing) {
    existingById.set(e.id, e);
    const lower = e.id.toLowerCase();
    if (!existingByLowerId.has(lower)) existingByLowerId.set(lower, e);
    if (!e.name?.trim()) continue;
    const k = keyNT(e.type, e.name);
    const had = answers.get(k);
    if (!had || (isProposed(had[0]) && !isProposed(e))) answers.set(k, [e]);
    else if (isProposed(had[0]) === isProposed(e)) had.push(e);
    if (isPoint(e.type)) { const all = pointsByName.get(k); if (all) all.push(e); else pointsByName.set(k, [e]); }
  }
  /** One of several when no id decides, for a new element's link: the last read, as it always was. */
  const oneOf = (els: Element[]): Element => els[els.length - 1];
  const existingOf = (id: string): Element | undefined =>
    existingById.get(id) ?? existingByLowerId.get(id.toLowerCase());

  // --- pass 1: normalize + decide action + assign final ids + build id remap ---
  const incoming: Incoming[] = [];
  const incomingIdRemap = new Map<string, string>(); // incoming uuid as written → finalId, when they differ
  const lowerRemap = new Map<string, string>(); // the same, keyed lowercase (a fallback for any spelling)
  const assignedIds = new Set<string>(); // final ids already claimed this batch (in-batch dup guard)
  const assignedLower = new Set<string>(); // the same, lowercase (a guard that ignores case)
  const seenLower = new Set<string>(); // the ids this import's records carry, lowercase, for the review's count
  const seenAsWritten = new Set<string>(); // the same, as written: two spellings of one id keep their own references
  const matchedById = new Map<string, string>(); // lowercase ids by which a record matched a held element → the held id
  const twinIds = new Map<string, Element[]>(); // lowercase id of a record that several held elements answer to → those

  /**
   * The held element an id names, when names agree (or a side is unnamed). A bare
   * uuid collision between unrelated elements must not clobber (#83 guard).
   * And only within one type: an element never changes its type, so a record of another type is
   * another element, and lands with an id of its own.
   */
  const byItsId = (type: ElementType, rawId: string | undefined, name: string): { matched?: Element; otherType?: Element } => {
    const ex = rawId ? existingOf(rawId.trim()) : undefined;
    if (!ex) return {};
    const named = !ex.name || normName(ex.name) === normName(name);
    // Within the world's own export an id IS the element, renamed or not.
    if (ex.type === type) return named || opts.sameWorld ? { matched: ex } : {};
    return named ? { otherType: ex } : {};
  };
  // Whom a link by name means: a record matched by its id settles that, when no other record of the import
  // bears the name. It settles no record: beside two held elements of its name, one with no id may be
  // either, and the same paste brought in twice would write the second of two into the first.
  const meant = new Map(answers);
  const settled = new Map<string, Element | null>();
  for (const [type, records] of parsed.byType) {
    if (isPoint(type)) continue;
    for (const raw of records) {
      if (typeof raw.name !== 'string' || !raw.name.trim()) continue;
      const el = byItsId(type, isUuid(raw.id) ? raw.id : undefined, raw.name).matched ?? null;
      const k = keyNT(type, raw.name);
      settled.set(k, settled.has(k) && settled.get(k) !== el ? null : el);
    }
  }
  for (const [k, el] of settled) if (el) meant.set(k, [el]);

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

  const onHeldId = new Map<string, { type: ElementType; name: string; under: Element }>(); // one line for each name
  let newPlaces: Set<string> | undefined; // read when the first point asks, after every Zone and Map was taken
  /**
   * The Zone or the Map a point's record names, as its id in lowercase; '' when it names none that anybody
   * knows; undefined for one this import makes, or one of two, where no held point can be told to lie.
   */
  const placeOf = (place: 'zone' | 'map', value: unknown): string | undefined => {
    if (typeof value !== 'string' || !value.trim()) return '';
    if (isUuid(value)) return twinIds.has(value.trim().toLowerCase()) ? undefined : importIdOf(value).toLowerCase();
    const k = keyNT(place, value);
    const named = meant.get(k);
    if (named) return named.length === 1 ? named[0].id.toLowerCase() : undefined;
    newPlaces ??= new Set(incoming.filter(inc => inc.type === 'zone' || inc.type === 'map').map(inc => keyNT(inc.type, inc.name)));
    return newPlaces.has(k) ? undefined : '';
  };
  /** The held points of a record's name in the Zone it names, else on the Map, else those that lie nowhere too; settled before proposed. */
  const pointsAt = (type: ElementType, name: string, record: RawRecord): Element[] | undefined => {
    const all = pointsByName.get(keyNT(type, name));
    if (!all) return undefined;
    const zone = type === 'marker' ? placeOf('zone', record.zone) : '';
    const place = zone === '' ? 'map' : 'zone';
    const at = zone === '' ? placeOf('map', record.map) : zone;
    if (at === undefined) return undefined;
    const lies = (e: Element, where: 'zone' | 'map'): string => String(e[`${where}_id`] ?? '').toLowerCase();
    const there = all.filter(e => lies(e, place) === at && (at !== '' || lies(e, 'zone') === ''));
    const sure = there.filter(e => !isProposed(e));
    return sure.length > 0 ? sure : there.length > 0 ? there : undefined;
  };

  /** A picture's path, where no such file is in this world. */
  const pictureOut = (value: unknown): string | undefined =>
    (isOwnPicture(value) && ownPictureFile(value, opts.pictures ?? new Set()) === null ? value : undefined);
  /** Said once an element, and only where the picture would have come in: one that is here, or the same path, has nothing to miss. */
  const sayPictureOut = (inc: Incoming, held?: Element): void => {
    if (inc.noPicture === undefined || !isEmptyValue(held?.image_url)) return;
    if (report.picturesOut.some(p => p.path === inc.noPicture && p.type === inc.type && p.name === inc.name)) return;
    report.picturesOut.push({ type: inc.type, name: inc.name, path: inc.noPicture });
  };

  const take = (type: ElementType, records: RawRecord[]): void => {
    const claimed = new Map<string, Set<string>>(); // held ids matched already in this type → the ids those records carried
    for (const raw of records) {
      const name = typeof raw.name === 'string' ? raw.name : '';
      // Pins and markers are unnamed by design (atlas creates them with an
      // empty name) — dropping them here broke export→import round-trips
      // for every unnamed spatial artifact (found via the sample
      // world). Everything else still requires a name.
      if (!name.trim() && !isPoint(type)) {
        report.invalidRecords++;
        continue;
      }
      const { record, droppedUnknown } = normalizeRecord(raw, type, { keepUnknown: parsed.envelope === true });
      report.unknownFieldsDropped += droppedUnknown;
      const noPicture = pictureOut(record.image_url);
      if (noPicture !== undefined) delete record.image_url;

      const rawId = typeof record.id === 'string' && isUuid(record.id) ? record.id : undefined;
      // The writer's spelling of a new id: trimmed and lowercase.
      const newId = rawId?.trim().toLowerCase();

      const { matched: idMatch, otherType: heldOtherType } = byItsId(type, rawId, name);
      let matched = idMatch;
      let twins: Element[] | undefined;
      if (matched) matchedById.set(newId!, matched.id);
      if (!matched && matchByName && name.trim()) {
        // Empty names never name-match (two unnamed pins are not "the same").
        const named = isPoint(type) ? pointsAt(type, name, record) : answers.get(keyNT(type, name));
        if (named && named.length > 1) twins = named;
        else if (named) {
          // The same person again, unless this record says by an id of its own that it is another; never
          // the same point, since the corners of a zone may share a name.
          const by = claimed.get(named[0].id);
          if (!by || (!isPoint(type) && onConflict !== 'overwrite' && (!newId || by.has(newId)))) matched = named[0];
        }
      }
      // The first record with an id is the one a reference to it means, unless a held element is (below).
      const firstOfId = !rawId || !seenAsWritten.has(rawId.trim());
      if (rawId) seenAsWritten.add(rawId.trim());
      if (twins) {
        const one = oneOf(twins);
        if (newId && firstOfId) {
          twinIds.set(newId, twins);
          for (const as of [rawId!, rawId!.trim(), newId]) if (as !== one.id) incomingIdRemap.set(as, one.id);
        }
        if (newId) seenLower.add(newId);
        incoming.push({ type, raw, record, name, finalId: one.id, action: onConflict === 'skip' ? 'skip' : 'unsure', targetId: one.id, twins, noPicture });
        continue;
      }

      let action: Incoming['action'];
      let finalId: string;
      let targetId: string;
      if (matched) {
        const by = claimed.get(matched.id) ?? new Set<string>();
        if (newId) by.add(newId);
        claimed.set(matched.id, by);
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
      // Somebody renamed, or an id used again for somebody else: only the person knows which.
      const under = action === 'insert' && rawId && !isPoint(type) ? existingOf(rawId.trim()) : undefined;
      if (under?.type === type && under.name?.trim()) onHeldId.set(`${under.id}|${normName(name)}`, { type, name, under });
      // A held element of another type that this record's id names, under the same name or none, which
      // an import took for this record until 1.125.69: the record is an element of its own now, and a
      // reference to the id keeps naming the held element, as it did then, so no remap entry is made
      // (links by type are not read here, so none moves). The held id keeps the bookkeeping a match
      // gave it (claimed, and every spelling of it re-spelled to the held one), so no reference
      // resolves otherwise than it did.
      if (heldOtherType) {
        const refId = heldOtherType.id;
        assignedIds.add(refId);
        if (rawId && rawId !== refId) incomingIdRemap.set(rawId, refId);
        if (rawId && rawId.trim() !== rawId && rawId.trim() !== refId) incomingIdRemap.set(rawId.trim(), refId);
        if (newId && newId !== refId && !incomingIdRemap.has(newId) && !lowerRemap.has(newId) && !assignedIds.has(newId)) lowerRemap.set(newId, refId);
        incoming.push({ type, raw, record, name, finalId, action, targetId, noPicture });
        continue;
      }
      if (firstOfId) {
        if (rawId && rawId !== finalId) incomingIdRemap.set(rawId, finalId);
        if (rawId && rawId.trim() !== rawId && rawId.trim() !== finalId) incomingIdRemap.set(rawId.trim(), finalId);
        // Keyed lowercase too, so a reference in any spelling follows a record
        // the import re-minted. The first record wins a lowercase key; an id a
        // record holds (assignedIds) never becomes one, here or after (below).
        if (newId && newId !== finalId && !incomingIdRemap.has(newId) && !lowerRemap.has(newId) && !assignedIds.has(newId)) lowerRemap.set(newId, finalId);
      }
      incoming.push({ type, raw, record, name, finalId, action, targetId, noPicture });
    }
  };
  // An id by which a held element was matched names that element, also where a record of another name
  // carried it first and was given a new one.
  const settleIds = (): void => {
    for (const remap of [incomingIdRemap, lowerRemap]) {
      for (const k of [...remap.keys()]) {
        const held = matchedById.get(k.trim().toLowerCase());
        if (held === undefined) continue;
        if (held === k) remap.delete(k); else remap.set(k, held);
      }
    }
    for (const k of matchedById.keys()) twinIds.delete(k);
  };
  // The points last: which one is meant depends on the Zone or the Map it names, so those are known first.
  for (const [type, records] of parsed.byType) if (!isPoint(type)) take(type, records);
  settleIds();
  for (const [type, records] of parsed.byType) if (isPoint(type)) take(type, records);
  settleIds();

  const heldHere = new Set(incoming.filter(i => i.action !== 'insert').map(i => i.targetId));
  for (const { type, name, under } of onHeldId.values()) {
    report.heldIds.push({ type, name, held: under.name, rename: !heldHere.has(under.id) && opts.mayChange?.(under) !== false });
  }

  // --- name → id resolution lookup: a held element that answers to a name keeps it; among the import's
  // own the last record of a name wins, and the review says that the name stands there several times ---
  const idByNameType = new Map<string, string>();
  for (const [k, els] of meant) idByNameType.set(k, oneOf(els).id);
  const stands = new Map<string, { type: ElementType; name: string; times: number }>();
  for (const inc of incoming) {
    if (!inc.name.trim()) continue;
    const k = keyNT(inc.type, inc.name);
    const had = stands.get(k);
    if (had) had.times++; else if (!isPoint(inc.type)) stands.set(k, { type: inc.type, name: inc.name.trim(), times: 1 });
    if (!(matchByName && meant.has(k))) idByNameType.set(k, inc.finalId);
  }
  report.ambiguousNames = [...stands.values()].filter(s => s.times > 1);

  // --- type-by-final-id (for deriving pin element_type) ---
  const typeById = new Map<string, ElementType>();
  for (const e of existing) typeById.set(e.id, e.type);
  for (const inc of incoming) typeById.set(inc.finalId, inc.type);

  // A record assigned later may hold a lowercase key: then the key is its, never a fallback.
  for (const k of [...lowerRemap.keys()]) if (assignedIds.has(k)) lowerRemap.delete(k);
  // The prose, sidecar and page-block remap: as written, then any spelling's lowercase key.
  const proseRemap = new Map<string, string>(incomingIdRemap);
  for (const [k, v] of lowerRemap) if (!proseRemap.has(k)) proseRemap.set(k, v);
  // A text that goes to somebody who is here is given no address of one of two: that id stays as written.
  const heldProseRemap = new Map([...proseRemap].filter(([k]) => !twinIds.has(k.trim().toLowerCase())));

  // --- pass 2: resolve relations + bucket ---
  // What an earlier record of this import already adds to a held element, so a second record for it is
  // measured against both.
  const grown = new Map<string, Element>();
  const addedIds = new Set<string>();
  const unchangedIds = new Set<string>();
  // A link to an element the world holds keeps the held spelling of its id, so a joined list never names it twice.
  const heldIdOf = (value: string): string => { const id = importIdOf(value); return existingOf(id)?.id ?? id; };
  /** Where a link goes. An element that is already there takes no link to nothing, and no guess between two. */
  const fateOf = (from: Incoming, rel: RelationField, value: string): LinkFate => {
    const into = from.action === 'insert' ? undefined : grown.get(from.targetId) ?? existingById.get(from.targetId);
    const has = (id: string): boolean => {
      const own = into?.[rel.diskField];
      return (Array.isArray(own) ? own : [own]).some(o => typeof o === 'string' && o.toLowerCase() === id.toLowerCase());
    };
    const byId = isUuid(value);
    const target = rel.target ?? polymorphicTarget(from.record);
    const key = !byId && target ? keyNT(target, value) : undefined;
    const twins = byId ? twinIds.get(value.trim().toLowerCase()) ?? [] : matchByName && key !== undefined ? meant.get(key) ?? [] : [];
    if (into && twins.length > 1) {
      const there = twins.find(t => has(t.id));
      return there ? { id: there.id } : { id: oneOf(twins).id, dropped: 'twins' };
    }
    if (twins.length > 1) return { id: oneOf(twins).id, oneOf: twins.length };
    if (!byId) {
      const id = key === undefined ? undefined : idByNameType.get(key);
      return id === undefined ? { dropped: 'name' } : { id };
    }
    const id = into ? heldIdOf(value) : importIdOf(value);
    const is = typeById.get(id) ?? existingOf(id)?.type;
    if (is) return into && rel.target && is !== rel.target && !has(id) ? { id, dropped: 'type', is } : { id };
    return into && !has(id) ? { id, nowhere: true, dropped: 'id' } : { id, nowhere: true };
  };
  const byRaw = new Map(incoming.map(inc => [inc.raw, inc]));
  plan.fateOf = (raw, rel, value) => { const inc = byRaw.get(raw); return inc && fateOf(inc, rel, value); };

  // The parents as the world will hold them: a held element's own (or what this import already gave it),
  // else the one its new record names.
  const madeById = new Map(incoming.filter(inc => inc.action === 'insert').map(inc => [inc.finalId, inc]));
  const parentOf = (id: string, rel: RelationField): unknown => {
    const held = grown.get(id) ?? existingById.get(id);
    if (held) return held[rel.diskField];
    const made = madeById.get(id);
    const v = made?.record[rel.schemaField];
    return made && typeof v === 'string' && v.trim() ? fateOf(made, rel, v).id : undefined;
  };
  const closesLoop = (id: string, rel: RelationField, parent: string): boolean => {
    const seen = new Set<string>();
    for (let at: unknown = parent; typeof at === 'string' && at && !seen.has(at); at = parentOf(at, rel)) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  };

  /** The records of an `add` that bring or leave something. */
  const saying: ImportPlan['adds'] = [];
  const leaving: LeavingRecord[] = [];
  const leftSaid = new Set<string>();
  const closedIds = new Set<string>();
  const close = (inc: Incoming, held: Element): void => {
    plan.outcomes.set(inc.raw, { action: 'closed', id: inc.targetId });
    if (!closedIds.has(inc.targetId)) report.closed.push({ type: inc.type, id: inc.targetId, name: held.name });
    closedIds.add(inc.targetId);
  };
  const newNameById = new Map(incoming.filter(inc => inc.action === 'insert').map(inc => [inc.finalId, inc.name.trim()]));
  const droppedSaid = new Set<string>();
  /** One link that stays out is one, however many records of the element say it. */
  const drop = (owner: string, links: readonly DroppedLink[], ids: ReadonlyMap<DroppedLink, string>): void => {
    for (const l of links) {
      const key = `${owner}|${l.field}|${normName(l.value)}`;
      if (droppedSaid.has(key)) continue;
      droppedSaid.add(key);
      const at = l.why === 'type' ? ids.get(l) : undefined;
      report.droppedLinks.push(at === undefined ? l : { ...l, named: existingOf(at)?.name?.trim() || newNameById.get(at) || '' });
    }
  };
  /** What a record carried and does not bring: read away as no value of its field, or a link that stays out. */
  const lostOf = (inc: Incoming, theirs: RawRecord): string[] => {
    const rels = new Map(relationFieldsFor(inc.type).map(r => [r.schemaField, r.diskField]));
    return Object.entries(inc.raw).filter(([, v]) => !isEmptyValue(v)).map(([f]) => rels.get(f) ?? f).filter(f => isEmptyValue(theirs[f]));
  };
  const matchedIds = new Set<string>();
  const markedIds = new Set<string>();
  let datesComeIn = false;
  const skippedIds = new Set<string>();
  const unsureKeys = new Set<string>();
  for (const inc of incoming) {
    if (inc.action !== 'insert') matchedIds.add(inc.targetId);
    if (inc.twins) {
      plan.outcomes.set(inc.raw, { action: inc.action, id: inc.targetId });
      const k = keyNT(inc.type, inc.name);
      if (inc.action === 'skip') { plan.skips.push({ type: inc.type, id: inc.targetId, name: inc.name }); skippedIds.add(inc.targetId); }
      else if (!unsureKeys.has(k)) {
        unsureKeys.add(k);
        report.unsure.push({ type: inc.type, name: inc.twins[0].name, here: inc.twins.length });
      }
      continue;
    }
    if (inc.action === 'skip' || inc.action === 'add') {
      const adding = inc.action === 'add';
      const held = grown.get(inc.targetId) ?? existingById.get(inc.targetId)!;
      const closed = adding && !isKnownOf(held) && opts.mayChange?.(existingById.get(inc.targetId)!) === false;
      const { out: resolved, dropped, ids } = resolveRelations(inc, fateOf, typeById);
      const theirs = remapProse(inc.type, resolved, heldProseRemap);
      const lost = lostOf(inc, theirs);
      // A parent that would lead back to the element itself stays out.
      const kept: LeftField[] = [];
      for (const rel of parentLinks(inc.type)) {
        const parent = theirs[rel.diskField];
        if (typeof parent !== 'string' || !isEmptyValue(held[rel.diskField]) || !closesLoop(inc.targetId, rel, parent)) continue;
        delete theirs[rel.diskField];
        kept.push({ field: rel.diskField, text: false });
      }
      const { patch, ...added } = addTo(held, theirs, lost);
      added.left.push(...kept);
      if (closed && (newThings(added) > 0 || added.left.length > 0)) { close(inc, held); continue; }
      const news = newThings(added);
      const mark = isHiddenMark(inc.record) && !isHiddenMark(held) ? 'hidden' : handsOnAsProposed(inc.record) && !handsOnAsProposed(held) ? 'proposed' : undefined;
      if (adding && mark && news > 0) {
        plan.outcomes.set(inc.raw, { action: 'marked', id: inc.targetId, mark });
        if (!markedIds.has(inc.targetId)) report.marked.push({ type: inc.type, id: inc.targetId, name: held.name || inc.name, mark });
        markedIds.add(inc.targetId);
        continue;
      }
      // The links of a record that is skipped, closed or marked stay out with it, so they are not counted.
      if (adding && !closed) { drop(inc.targetId, dropped, ids); sayPictureOut(inc, held); }
      plan.outcomes.set(inc.raw, { action: inc.action, id: inc.targetId, added });
      if (news > 0) grown.set(inc.targetId, { ...held, ...patch } as Element);
      if (!adding) {
        plan.skips.push({ type: inc.type, id: inc.targetId, name: inc.name });
        skippedIds.add(inc.targetId);
        report.skippedNew += news;
        continue;
      }
      const name = held.name || inc.name;
      if (added.left.length > 0) leaving.push({ raw: inc.raw, id: inc.targetId, theirs, left: added.left, loops: kept, lost, mark });
      for (const l of added.left) {
        // One field of mine that stays is one, however many records say something else there.
        const key = `${inc.targetId}|${l.field}`;
        if (!leftSaid.has(key)) report.left.push({ type: inc.type, id: inc.targetId, name, ...l });
        leftSaid.add(key);
      }
      if (news > 0 || added.left.length > 0) saying.push({ type: inc.type, id: inc.targetId, name, incoming: theirs, kept, lost });
      datesComeIn ||= holdsDates([{ ...patch, type: inc.type } as unknown as Element]);
      (news > 0 ? addedIds : unchangedIds).add(inc.targetId);
      continue;
    }
    const mine = inc.action === 'update' ? existingById.get(inc.targetId) : undefined;
    if (mine && opts.mayChange?.(mine) === false) { close(inc, mine); continue; }
    plan.outcomes.set(inc.raw, { action: inc.action, id: inc.targetId });

    const { out, dropped, ids } = resolveRelations(inc, fateOf, typeById);
    drop(inc.targetId, dropped, ids);
    sayPictureOut(inc, mine);
    const resolved = remapProse(inc.type, out, inc.action === 'insert' ? proseRemap : heldProseRemap);
    datesComeIn ||= holdsDates([{ ...resolved, type: inc.type } as unknown as Element]);

    if (inc.action === 'insert') {
      plan.creates.push({ type: inc.type, data: { ...resolved, id: inc.finalId } });
      report.created++;
    } else {
      const patch: RawRecord = { ...resolved };
      delete patch.id;
      // What says one thing with a picture that stays out (a Map's size) stays out with it.
      if (inc.noPicture !== undefined) for (const f of togetherOf(inc.type, 'image_url') ?? []) delete patch[f];
      const finalPatch = mergeMultiLinks
        ? unionMultiLinks(patch, existingById.get(inc.targetId), inc.type)
        : patch;
      const read = (opts.firstRead ?? existingById).get(inc.targetId);
      plan.updates.push({ type: inc.type, id: inc.targetId, patch: finalPatch, ...(read ? { read: read as unknown as RawRecord } : {}) });
      report.updated++;
    }
  }

  // With each element that takes something go all its records, also one that only leaves: the write
  // measures them again. An element nothing comes in for is not in the plan.
  plan.adds = saying.filter(a => addedIds.has(a.id));
  // What was ticked comes after all of that and changes none of it: what an add fills and joins is the same
  // with a tick as without.
  plan.differs = differsOf(report.left, leaving, id => existingById.get(id)!, id => grown.get(id) ?? existingById.get(id)!, opts.viewOnly === true);
  const parents = new Map<string, { rel: RelationField; ticked: Map<string, ImportPlan['differs'][number]> }>(); // by type and field
  for (const d of plan.differs) {
    d.ticked = d.taken = isTicked(d, opts.ticks);
    if (!d.taken || d.type === 'world') continue;
    const rel = parentLinks(d.type).find(r => r.diskField === d.fields[0].field);
    if (!rel) continue;
    const of = `${d.type}|${rel.diskField}`;
    const had = parents.get(of) ?? { rel, ticked: new Map() };
    parents.set(of, had);
    had.ticked.set(d.id, d);
  }
  // A parent that leads back to the element itself is not taken.
  for (const { rel, ticked } of parents.values()) {
    const held = (id: string): string | undefined => { const p = parentOf(id, rel); return typeof p === 'string' && p ? p : undefined; };
    for (const id of parentsGivenUp([...ticked.keys()], id => ticked.get(id)!.fields[0].theirs as string, held)) ticked.get(id)!.taken = false;
  }
  const takenFields = new Map<string, Set<string>>();
  const takenFrom = new Map<RawRecord, string[]>();
  for (const d of plan.differs) {
    if (!d.taken) continue;
    const of = takenFields.get(d.id) ?? new Set<string>();
    takenFields.set(d.id, of);
    for (const f of d.fields) of.add(f.field);
    takenFrom.set(d.from, [...takenFrom.get(d.from) ?? [], ...d.fields.map(f => f.field)]);
    addedIds.add(d.id);
    datesComeIn ||= holdsDates([{ ...Object.fromEntries(d.fields.map(f => [f.field, f.theirs])), type: d.type } as unknown as Element]);
  }
  if (takenFields.size > 0) {
    const isTaken = (l: { id: string; field: string }): boolean => takenFields.get(l.id)?.has(l.field) === true;
    report.taken = report.left.filter(isTaken);
    report.left = report.left.filter(l => !isTaken(l));
    for (const [raw, o] of plan.outcomes) {
      if (o.action !== 'add' || !takenFields.has(o.id)) continue;
      const mine = takenFrom.get(raw) ?? [];
      const passed = o.added!.left.map(l => l.field).filter(field => isTaken({ id: o.id, field }) && !mine.includes(field));
      plan.outcomes.set(raw, { ...o, added: { ...o.added!, left: o.added!.left.filter(l => !isTaken({ id: o.id, field: l.field })) }, ...(mine.length ? { taken: mine } : {}), ...(passed.length ? { passed } : {}) });
    }
  }
  report.skipped = skippedIds.size;
  report.added = addedIds.size;
  report.unchanged = [...unchangedIds].filter(id => !addedIds.has(id) && !closedIds.has(id) && !markedIds.has(id)).length;
  for (const m of report.marked) if (addedIds.has(m.id)) m.elsewhere = true;
  report.matched = matchedIds.size;

  // --- world metadata (full-world only) ---
  if (parsed.format === 'full-world' && parsed.world) {
    plan.worldMeta = mapWorldBlock(parsed.world);
    // The strand's mark names elements: an id this import gave a fresh id follows it.
    const meta = plan.worldMeta as Record<string, unknown>;
    const strand = remapStrandMark(meta[STRAND_KEY], incomingIdRemap);
    if (strand.changed) meta[STRAND_KEY] = strand.value;
    const noPicture = pictureOut(meta.image_url);
    if (noPicture !== undefined) {
      delete meta.image_url;
      // Into a world that is here the block goes only as an add, where that world has no picture.
      if (!opts.existingWorld || (onConflict === 'add' && opts.mayChangeWorld !== false && isEmptyValue(opts.existingWorld.image_url))) report.picturesOut.push({ type: 'world', name: plan.worldMeta.name ?? '', path: noPicture });
    }
  }
  if (parsed.envelope === true) plan.envelope = true;
  if (opts.existingWorld && plan.worldMeta) {
    report.otherCalendar = datesComeIn && countsOtherwise(opts.existingWorld, plan.worldMeta, holdsDates(existing));
  }
  if (onConflict === 'add' && opts.existingWorld && plan.worldMeta) {
    const world = addToWorld(opts.existingWorld, plan.worldMeta, holdsDates(existing));
    if (opts.mayChangeWorld === false) report.worldClosed = world.filled.length + world.left.length > 0;
    else {
      report.worldFilled = world.filled;
      const lines = worldDiffers(world.left, opts.existingWorld, plan.worldMeta, parsed.world!, opts.viewOnly === true);
      world.left.forEach((l, i) => {
        lines[i].ticked = lines[i].taken = isTicked(lines[i], opts.ticks);
        (lines[i].taken ? report.taken : report.left).push({ type: 'world', id: '', name: opts.existingWorld!.name ?? '', ...l });
      });
      plan.differs.push(...lines);
    }
  }
  plan.takes = takesOf(plan.differs);

  return plan;
}

/** The links that make a tree of one type: a Location in a Location, a Title under a Title. */
function parentLinks(type: ElementType): RelationField[] {
  return relationFieldsFor(type).filter(r => r.kind === 'single' && r.target === type && (r.schemaField.startsWith('parent_') || r.schemaField === 'superior_title'));
}

/** Resolve relation values to ids; rename spatial relations to disk shape; dedup multi-links. */
function resolveRelations(
  inc: Incoming,
  fateOf: (inc: Incoming, rel: RelationField, value: string) => LinkFate,
  typeById: Map<string, ElementType>,
): { out: RawRecord; dropped: DroppedLink[]; ids: Map<DroppedLink, string> } {
  const out: RawRecord = { ...inc.record };
  const dropped: DroppedLink[] = []; // the links that stay out
  const ids = new Map<DroppedLink, string>(); // the element such a link names, where there is one
  for (const rel of relationFieldsFor(inc.type)) {
    const src = rel.schemaField;
    if (!(src in out)) continue;
    const v = out[src];
    /** The final id, or undefined for a link that stays out. */
    const idFor = (value: string): string | undefined => {
      const f = fateOf(inc, rel, value);
      if (!f.dropped) return f.id;
      const link: DroppedLink = { type: inc.type, element: inc.name, field: rel.diskField, value, ...(f.dropped === 'name' ? {} : { why: f.dropped }), ...(f.is ? { is: f.is } : {}) };
      dropped.push(link);
      if (f.id) ids.set(link, f.id);
      return undefined;
    };

    // What is no link at all stays as it came, for `addTo` to name as left out; it is never written.
    if ((inc.action === 'add' || inc.action === 'skip') && !isEmptyValue(v) && (rel.kind === 'single' ? typeof v !== 'string' : !Array.isArray(v))) {
      if (rel.diskField !== src) delete out[src];
      out[rel.diskField] = v;
      continue;
    }

    if (rel.kind === 'single') {
      const resolved = typeof v === 'string' && v.trim() ? idFor(v) : undefined;
      if (rel.diskField !== src) delete out[src];
      if (resolved !== undefined) out[rel.diskField] = resolved;
      else delete out[rel.diskField];
    } else {
      const arr = Array.isArray(v) ? v : [];
      const ids = new Set<string>();
      let stayedOut = false;
      for (const item of arr) {
        if (typeof item !== 'string' || !item.trim()) continue;
        const id = idFor(item);
        if (id) ids.add(id); else stayedOut = true;
      }
      if (rel.diskField !== src) delete out[src];
      // A list of which nothing is left says nothing, so it does not empty the one that is there.
      if (inc.action !== 'insert' && stayedOut && ids.size === 0) delete out[rel.diskField];
      else out[rel.diskField] = [...ids];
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

  return { out, dropped, ids };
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
  // Nor a picture of the folder: an import brings no files, so the one it names lies where it lay.
  for (const [k, v] of Object.entries(resolved)) if (!rel.has(k) && k !== 'image_url') body[k] = v;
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
