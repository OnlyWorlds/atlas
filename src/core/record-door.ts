/**
 * The desktop app's door for a battle's record. Tactical Tangle, in its tab, hands one battle to the shell; the shell
 * hands it to this page (`__owShell.setRecord`, desktop/bridge/adapter.js); and it is written into the open world's
 * folder as an Object, an Event and a Narrative, or the last two for a day with no turning point. The store writes them, so a linked world sends them
 * up as any other. The web build has no such door: `main.ts` loads this file in the app's build alone.
 *
 * What comes is another page's word: it is held to a closed list of fields and values (`readRecord`) before the
 * folder is asked anything, and none of its text is ever logged or shown from here. Nothing is written over. A record
 * that broke off is gone on with when it is asked for again, and one that somebody has taken a part of away is left
 * as it is.
 */
import { recordMarkOf } from '@onlyworlds/sdk';
import { battleOutcomeLine } from '../middle/tangle-cards';
import { FolderAwayError } from '../store/folder-store';
import type { FsFolderStore } from '../store/folder-store-fs';
import { isUnreachableError } from '../store/fs-utils';
import { refreshElementsAfterWrite } from '../sync/sync-attach';
import { getActiveStore } from './active-store';
import { isAtlasOnlyStorage } from './browser-worlds';
import { onLeaveWorld } from './leave-flush';
import { rescanNow } from './live-folder';
import { getState } from './state';
import type { Element, ElementType } from './types';
import { entryIsViewOnly } from './view-only';

/**
 * What became of a record. `written`: all of it lies in the folder. `other`: another world is open than the one it was
 * handed for. `none`: no folder world is open. `gone`: the folder cannot be reached. `removed`: a part of it was there
 * and has been taken away. `refused`: it is not on the list, so asking again changes nothing. `failed`: not now.
 */
export type RecordState = 'written' | 'view_only' | 'other' | 'none' | 'gone' | 'removed' | 'refused' | 'failed';

// ---- the list ----

type Rec = Record<string, unknown>;
type Check = (v: unknown) => boolean;

/** Half of a surrogate pair, or a NUL: a server refuses either, and the element would wait to be sent for good. */
const UNSENDABLE = /[\p{Cs}\0]/u;
const text = (longest: number, shortest = 0): Check => v =>
  typeof v === 'string' && v.length >= shortest && v.length <= longest && !UNSENDABLE.test(v);
const word = (...words: string[]): Check => v => typeof v === 'string' && words.includes(v);
const number: Check = v => typeof v === 'number' && Number.isFinite(v);
const amount: Check = v => number(v) && (v as number) >= 0;
const list = (of: Check, most: number, least = 0): Check => v => Array.isArray(v) && v.length >= least && v.length <= most && v.every(of);
const once: Check = v => new Set(v as unknown[]).size === (v as unknown[]).length;
const both = (...checks: Check[]): Check => v => checks.every(c => c(v));
/** An object with each of these fields, any of those, and no other. */
const fields = (must: Record<string, Check>, may: Record<string, Check> = {}): Check => v => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const own = Object.keys(v);
  return Object.keys(must).every(k => own.includes(k))
    && own.every(k => checkOf(k, must, may)((v as Rec)[k]));
};
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const checkOf = (k: string, must: Record<string, Check>, may: Record<string, Check>): Check => (has(must, k) ? must[k] : has(may, k) ? may[k] : () => false);

const NAME = text(1_000, 1);
const SHORT = text(1_000);
/** The whole record is 256 KB at most, by the shell's own count. */
const LONG = text(256 * 1024);
/** The record's own ids. */
const UUID = both(text(36, 36), v => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v as string));
/** An id of the folder's: whatever its writer chose, it is only ever looked for. */
const LINK = text(200, 1);

const OBJECT = fields({
  id: UUID, name: NAME, description: LONG,
  supertype: word('Chronicle'), subtype: word('Tropaion'),
  x_tangle_trope: fields({ x: number, y: number }),
}, { location: LINK });

const EVENT = fields({
  id: UUID, name: NAME, description: LONG,
  supertype: word('Record'), subtype: word('Battle'),
  x_tangle_battle: fields({
    engineVersion: SHORT, seed: number, durationSeconds: amount,
    winner: v => v === null || NAME(v),
    sides: list(fields({ name: NAME, fallen: amount }), 2, 2),
    units: list(fields({ name: SHORT, side: SHORT, type: SHORT, started: amount, remaining: amount, outcome: SHORT }), 1_000),
  }, { verdict: word('held-the-field', 'withdrew') }),
  x_record: fields(
    { tool: word('tangle'), played_at: text(40, 1), version: SHORT, seed: text(40, 1) },
    { outcome: text(24, 1), seats: v => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(SHORT) },
  ),
}, { objects: list(UUID, 1, 1), characters: both(list(LINK, 10_000), once), locations: list(LINK, 1) });

const NARRATIVE = fields({
  id: UUID, name: NAME, description: LONG, story: LONG,
  supertype: word('Chronicle'), subtype: word('Battle Chronicle'),
  events: list(UUID, 1, 1),
});

/** A day with no turning point raised no trophy: its Object is null, and never only missing. */
const RECORD = fields({ object: v => v === null || OBJECT(v), event: EVENT, narrative: NARRATIVE });

interface Part {
  type: ElementType;
  body: Element;
  /** The links that leave the record: each an element of the folder, of this type. */
  links: Array<{ type: ElementType; id: string }>;
  /** What an element that is there already under this id is: this one, one its mark was taken from, or another. */
  is(there: Rec): 'this' | 'unmarked' | 'another';
}

/** Its elements as they are to be written, in the order they are: each names only what comes before it. Null: not on the list. */
export function readRecord(json: string): Part[] | null {
  let said: unknown;
  try { said = JSON.parse(json); } catch { return null; }
  if (!RECORD(said)) return null;
  const { object, event, narrative } = said as { object: Rec | null; event: Rec; narrative: Rec };
  const characters = (event.characters ?? []) as string[];
  const [field] = (event.locations ?? []) as string[];
  const mark = event.x_record as { seats?: Rec };
  if (new Set([object?.id, event.id, narrative.id]).size !== 3) return null;
  if ((event.objects as string[] | undefined)?.[0] !== object?.id || (narrative.events as string[])[0] !== event.id) return null;
  // one battle, one field
  if (field !== undefined && object?.location !== undefined && field !== object.location) return null;
  const named = new Set(characters);
  if (!Object.keys(mark.seats ?? {}).every(id => named.has(id))) return null;
  // and as those read them who will: Records on a Character's page, and the battle's card
  if (recordMarkOf({ ...event, type: 'event' }) === null || battleOutcomeLine(event.x_tangle_battle) === null) return null;

  const at = (id: unknown): Part['links'] => (typeof id === 'string' ? [{ type: 'location', id }] : []);
  const seed = (e: Rec) => (e.x_tangle_battle as Rec | null | undefined)?.seed;
  const trophy: Part[] = object
    ? [{ type: 'object', body: object as unknown as Element, links: at(object.location), is: e => (e.x_tangle_trope ? 'this' : 'unmarked') }]
    : [];
  return [
    ...trophy,
    {
      type: 'event', body: event as unknown as Element,
      links: [...characters.map(id => ({ type: 'character' as const, id })), ...at(field)],
      is: e => (seed(e) === undefined ? 'unmarked' : seed(e) === seed(event) ? 'this' : 'another'),
    },
    {
      type: 'narrative', body: narrative as unknown as Element, links: [],
      is: e => (Array.isArray(e.events) && e.events.includes(event.id) ? 'this' : 'unmarked'),
    },
  ];
}

// ---- the writing ----

let before: Promise<unknown> = Promise.resolve();

/** Writes a record, `json` its text, into the folder of the world `world` (its entry's id). One at a time; never rejected. */
export function recordIntoFolder(world: string, json: string): Promise<RecordState> {
  const mine = before.then(() => record(world, json)).catch((err: unknown): RecordState => {
    // its name alone: a message can hold a file's name, and that one of the record's own
    const name = (err as { name?: unknown } | null)?.name;
    console.warn(`[atlas] a battle's record was not written: ${typeof name === 'string' ? name : typeof err}`);
    return err instanceof FolderAwayError || isUnreachableError(err) || name === 'NotFoundError' ? 'gone' : 'failed';
  });
  before = mine;
  return mine;
}

/** The store of the open world when it is this one and takes a record; else why not. */
function storeOf(world: string): FsFolderStore | RecordState {
  const { active, registry } = getState();
  const entry = registry.worlds.find(w => w.id === active?.worldId);
  if (!active || !entry || isAtlasOnlyStorage(entry)) return 'none';
  if (active.worldId !== world) return 'other';
  if (entryIsViewOnly(entry)) return 'view_only';
  return getActiveStore() ?? 'failed';
}

async function record(world: string, json: string): Promise<RecordState> {
  const parts = readRecord(json);
  if (!parts) return 'refused';
  const store = storeOf(world);
  if (typeof store === 'string') return store;

  // The store answers from memory: what another program did in the folder is taken in first. (The pass asks every
  // room to save, `flushBeforeLeavingWorld`: so this door is registered there only after it, or each waits for the other.)
  const { skipped } = await rescanNow({ force: true });
  const now = storeOf(world);
  if (now !== store) return typeof now === 'string' ? now : 'failed';
  if (skipped) return 'failed';

  const there: Array<Element | null> = [];
  for (const p of parts) there.push(await store.getElement(p.body.id));
  const are = there.map((e, i) => (e === null ? 'missing' : e.type !== parts[i].type ? 'another' : parts[i].is(e as unknown as Rec)));
  if (are.includes('another')) return 'refused';
  if (are.includes('unmarked')) return 'removed';
  // Only a beginning is gone on with. A delete that waits for the server would go up after the new file did, and
  // take it away there; and a later one without an earlier says that the earlier was here.
  const deleted = new Set((await store.listTombstonesSince(null)).map(t => t.id));
  if (parts.some(p => deleted.has(p.body.id))) return 'removed';
  const from = are.indexOf('missing');
  if (from < 0) return 'written';
  if (are.slice(from).includes('this')) return 'removed';

  const left = parts.slice(from);
  for (const { type, id } of left.flatMap(p => p.links)) {
    if ((await store.getElement(id))?.type !== type) return 'refused';
  }

  const writing = write(store, left);
  // a close, a reload and a switch to another world wait until the last file is there
  const done = onLeaveWorld(() => writing.catch(() => {}));
  try { await writing; } finally { done(); }
  return 'written';
}

/** Each part once. Then the lists on the page and the round to the server hear of them, all together. */
async function write(store: FsFolderStore, parts: Part[]): Promise<void> {
  let made = false;
  try {
    for (const p of parts) made = (await store.createElementVerbatim(p.type, p.body)).created || made;
  } finally {
    // what is there is shown, when it broke off too; a list that cannot be read now changes nothing of what was written
    if (made) await refreshElementsAfterWrite(store).catch(() => null);
  }
}
