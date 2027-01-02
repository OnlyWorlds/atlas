/**
 * Import subsystem types. See DESIGN_IMPORT.md.
 *
 * The reconcile core is pure: it turns a parsed payload + the target world's
 * existing elements into an ImportPlan. The applier (B2) walks the plan and
 * writes to the FolderStore.
 */

import type { Element, ElementType, WorldMeta } from '../core/types';
import type { RelationField } from '../editor/field-schema';
import type { Added, LeftField } from './add-to';
import type { Differ, Take, Ticks } from './take-new';

/** A raw element record from a parsed import (bare/disk-ish field shape). */
export type RawRecord = Record<string, unknown>;

export type ImportFormat = 'full-world' | 'loose';

/** Result of parsing + detecting an import payload. */
export interface ParseResult {
  ok: boolean;
  /** Set when the payload isn't recognizable OnlyWorlds data. */
  error?: string;
  format?: ImportFormat;
  /**
   * True when the payload is the keel `onlyworlds-world-export` envelope
   * (spec §8c). An envelope reader MUST ignore unknown top-level keys AND
   * unknown element fields rather than reject — so envelope imports keep
   * unknown first-class fields (a future additive schema bump) and suppress
   * the unknown-field warning class that hand-pasted JSON still gets.
   */
  envelope?: boolean;
  /** Raw World block (full-world only). */
  world?: RawRecord;
  /** Element records grouped by lowercased element type. */
  byType: Map<ElementType, RawRecord[]>;
  /** Top-level keys that weren't a known element type (warned, not imported). */
  unknownBuckets: string[];
  totalElements: number;
}

/** A user-fixable validation issue. Shape carries all six fields the fix-prompt needs. */
export interface ValidationIssue {
  path: string;        // "Character[2].birthplace"
  field: string;
  value: unknown;
  issue: string;
  expected: string;
  suggestion: string;
}

/** `add` fills what is empty and joins lists of links; where both say something, the held one stays (`add-to.ts`). */
export type ConflictResolution = 'skip' | 'overwrite' | 'add';

export interface ReconcileOptions {
  /** Match incoming → existing by normalized name+type (in addition to id). Default true. */
  matchByName?: boolean;
  /** What a matched (existing) element does. Default 'skip' (non-destructive). */
  onConflict?: ConflictResolution;
  /** On overwrite, union multi-link arrays instead of replacing. Default false. */
  mergeMultiLinks?: boolean;
  /** UUID generator for inserts without a valid id. Default crypto.randomUUID. Inject for deterministic tests. */
  genId?: () => string;
  /**
   * The payload is THIS world's own export (its world id matched the target).
   * Then an id match is the same element even when the names differ:
   * the realistic cause of same id + different name is a rename on one side,
   * and the name guard used to turn every rename into a duplicate.
   */
  sameWorld?: boolean;
  /** The world's own block as it stands, for `add` to say what of the import's comes into it. */
  existingWorld?: Partial<WorldMeta>;
  /** False for a held element this person may not change (`core/may-change.ts`): nothing is written into it. */
  mayChange?: (held: Element) => boolean;
  /** False when this person may not change the world's own block. Default true. */
  mayChangeWorld?: boolean;
  /** `add`: what the person ticked to take instead of theirs (`take-new.ts`). Without one the plan is what it is with none. */
  ticks?: Ticks;
  /** The world is only viewed: nothing in it may be ticked. */
  viewOnly?: boolean;
  /** `overwrite`: the held elements as the review first read them, by id; without it, as `existing` has them. */
  firstRead?: ReadonlyMap<string, Element>;
  /** The files under the world's `media/`, by path: an import brings none, so a picture that names another stays out. Left out: there are none. */
  pictures?: ReadonlySet<string>;
}

/** Something an `add` leaves as it is, because the import says something else there. */
export interface LeftAsYours {
  /** `world`: the world's own block. */
  type: ElementType | 'world';
  id: string;
  name: string;
  field: string;
  text: boolean;
  why?: LeftField['why'];
}

/** What the plan does with one record of the import, for the review that opens it. */
export interface RecordOutcome {
  /**
   * `unsure`: two held elements answer to its name and no id decides, so nothing is written for it.
   * `closed`: it belongs to a held element this person may not change.
   */
  action: 'insert' | 'update' | 'skip' | 'add' | 'unsure' | 'closed' | 'marked';
  /** With `marked`: the mark the record carries and the held element does not, so nothing is added. */
  mark?: 'hidden' | 'proposed';
  id: string;
  /** On `add` and `skip`: what the import brings that the held element does not have, and where the two differ. */
  added?: Omit<Added, 'patch'>;
  /** Fields where the new value of this record is taken instead of the held one. */
  taken?: string[];
  /** Fields where another record's is taken, and this one says something else. */
  passed?: string[];
}

export interface DroppedLink {
  type: ElementType;
  /** Name of the referring element. */
  element: string;
  field: string;
  /** The unresolved value, as the import wrote it. */
  value: string;
  /**
   * Absent: no element has that name. `id`: nothing here has that id, and an element that is already
   * there takes no link to nothing. `twins`: two held elements answer to that name, and it takes no guess.
   * `type`: the id is that of an element of another type than the field takes (`is`, `named`).
   */
  why?: 'id' | 'twins' | 'type';
  is?: ElementType;
  named?: string;
}

/** Where a link of the import goes: the review says it with this, and the plan is made with it. */
export interface LinkFate {
  /** The element it names, in its final id; absent when no name answers. */
  id?: string;
  /** Neither the import nor the world holds that id. */
  nowhere?: boolean;
  /** Set when the link stays out. */
  dropped?: 'name' | 'id' | 'twins' | 'type';
  /** With `type`: what the element is. */
  is?: ElementType;
  /** A new element's link by a name that several held elements answer to: how many, one of which it takes. */
  oneOf?: number;
}

export interface ImportReport {
  created: number;
  updated: number;
  skipped: number;
  /** `add`: held elements something comes in for. */
  added: number;
  /** `add`: held elements nothing comes in for; they are not written. */
  unchanged: number;
  /** `add`: what stays as it is although the import says something else. */
  left: LeftAsYours[];
  /** `add`: what was ticked, so that the import's comes in instead. */
  taken: LeftAsYours[];
  /** `add`: the parts of the world's own block that were empty and are filled. */
  worldFilled: string[];
  /** `add`: the import says something of the world's own block, which this person may not change. */
  worldClosed: boolean;
  /** Held elements the import would write into, which this person may not change. */
  closed: Array<{ type: ElementType; id: string; name: string }>;
  /** `add`: held elements that take nothing from a record marked hidden or proposed, since they are neither. `elsewhere`: another record of the import adds to it. */
  marked: Array<{ type: ElementType; id: string; name: string; mark: 'hidden' | 'proposed'; elsewhere?: boolean }>;
  /** How many held elements the import's records belong to. */
  matched: number;
  /** Dates come in that the import counts in another calendar than the world's, which does not come in. */
  otherCalendar: boolean;
  /** `skip`: how many new things the skipped records carry, which stay out. */
  skippedNew: number;
  /** Records dropped for being structurally invalid (no usable name). */
  invalidRecords: number;
  /** Pictures that stay out: each is the path of a file in a world's folder (`core/own-picture.ts`), and no such file is in this one. */
  picturesOut: Array<{ type: ElementType | 'world'; name: string; path: string }>;
  /** Count of unknown fields stripped across all records. */
  unknownFieldsDropped: number;
  /** Relation values that couldn't be resolved to an id (name not found). */
  droppedLinks: DroppedLink[];
  /** Names that stand on several records of one type in the import, with how many; no Pin's and no Marker's. */
  ambiguousNames: Array<{ type: ElementType; name: string; times: number }>;
  /** Names of the import that several held elements answer to, with how many: nothing is written to any of them. */
  unsure: Array<{ type: ElementType; name: string; here: number }>;
  /**
   * Records carrying an id an earlier record of this import already carries (in any type): each is
   * kept as an element of its own under a new id, so no text is lost and no id reaches the folder
   * under two types. A reference to the id means the first of them. The review names the count.
   */
  repeatedIds: Array<{ type: ElementType; id: string; name: string }>;
  /** New elements that came with the id of a held one of their type under another name: the name decides, and the review says so. */
  /** `rename`: the held one may be renamed by this person, and no other record of the import is it. */
  heldIds: Array<{ type: ElementType; name: string; held: string; rename: boolean }>;
}

export interface ImportPlan {
  creates: Array<{ type: ElementType; data: RawRecord }>;
  /** `read`: the held element as the review first read it, whose values the import may take the place of; absent where no review read it. */
  updates: Array<{ type: ElementType; id: string; patch: RawRecord; read?: RawRecord }>;
  skips: Array<{ type: ElementType; id: string; name: string }>;
  /**
   * `add`: the records that say something to a held element something comes in for, links resolved;
   * `addTo` decides again at the write. `kept`: what the plan itself took out of `incoming` and left as yours. `lost`: fields the record
   * carried that did not come through the reading (a word for a date, a link that stays out).
   */
  adds: Array<{ type: ElementType; id: string; name: string; incoming: RawRecord; kept: LeftField[]; lost: string[] }>;
  /** `add`: where both say something else, a line each in the import's order, ticked or not (`take-new.ts`). */
  differs: Differ[];
  /** `add`: of those, what is taken, by element. The review counts these and the applier writes these. */
  takes: Take[];
  /** By the parsed record itself: what happens to it. A record left out as invalid is not in it. */
  outcomes: Map<RawRecord, RecordOutcome>;
  /** Where a link value of a parsed record goes, by the same rule the plan was made with. */
  fateOf?: (record: RawRecord, rel: RelationField, value: string) => LinkFate | undefined;
  /** What was asked for the elements the world already holds. */
  onConflict?: ConflictResolution;
  /** Full-world only: world metadata to apply to a new (or target) world. */
  worldMeta?: Partial<WorldMeta>;
  /** True when the payload was an export envelope: a copy, which never gets a producer line it did not carry (spec §4.2). */
  envelope?: boolean;
  report: ImportReport;
}
