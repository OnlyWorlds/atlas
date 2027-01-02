/**
 * One open text in an editor, saved as it is typed, that somebody else may change meanwhile: a scene in the writing
 * room (1.152.1) and an entry in the knowledge room (1.154.0). What is known of it is its record
 * (`core/scene-record.ts`), what is said of it stands over the prose (`writing-theirs.ts`); this is what happens to it:
 * the pause after a letter and the save, a new text from a sync round or another program, the choice between two, and
 * what becomes of a text as it is left. The room draws the editor and says which relation fields go with a text.
 *
 * No text anybody wrote goes without a press. A save asks first: the text in the folder is read in its own lock
 * (`putStory`), and one that this text was not made from is never written over.
 *
 * A write belongs to the opening it was typed in, whose record says which element it is. The route, the mounted editor
 * and the room itself may all have moved on by the time it lands; none of them are consulted.
 */
import { inText } from '../core/bidi';
import type { Editor, JSONContent } from '@tiptap/core';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { sameText } from '../core/same-text';
import { dropMine, isOwn, isShown, keepMine, putChoiceAway, putStory, sceneRecord, storeRecord, type SceneRecord, type SceneText, type Unlinked } from '../core/scene-record';
import { getState } from '../core/state';
import { capitalise } from '../core/type-words';
import type { Element } from '../core/types';
import { worldIsViewOnly } from '../core/view-only';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { pressHeld } from '../ui/press';
import { showProblem } from '../ui/problem-fixes';
import { sayQuietly } from '../ui/say-quietly';
import { toastManager } from '../ui/toast-manager';
import { choiceLine, sceneNotices, type TextWord } from './writing-theirs';
import { serializeDocToMarkdown } from './writing-workspace-markdown';

/** How long after a text was left the one that waits is spoken of. */
const LEFT_MS = 200;
/** The prose is low, in pixels: a phone with its keyboard up and a text unfolded over it. */
const LOW_BODY = 200;
/** How soon a new text that waits for a hand to be free is tried again. */
const BUSY_MS = 300;

/** What a person reads once the editor was drawn from somebody else's text. */
const shownAnew = (word: TextWord): string => `This ${word} was changed elsewhere. You see the new text.`;

/** One opening of a text in the editor. */
export interface Opening {
  /** What outlives the opening: whose text stands in the folder, and mine that doesn't. */
  rec: SceneRecord;
  name: string;
  /** Somebody wrote in it: a save of a chip's new label alone is nobody's text. */
  wrote: boolean;
  /** A save of this opening has landed. */
  kept: boolean;
  /** Somebody wrote what no save has put in the folder yet. */
  unsaved: boolean;
  /** The file is being asked what stands in it; `waiting`: it will be, once a hand is free. */
  asking: boolean;
  waiting: number | null;
  /** One quiet line over the prose, until the next letter. */
  line: string | null;
  /** The folder holds what stands in the editor. */
  saved: boolean;
  /** Nothing of it may be written, as it was opened. */
  shut: boolean;
  /** What else the next text of this opening that lands writes with it, in the same lock; gone once one has. */
  also: AlsoWritten | null;
}

/** Made from the element as it will be with the new text. */
export type AlsoWritten = (next: Element) => Partial<Element>;

export interface OpenEditor {
  editor: Editor;
  getMarkdown(): string;
  getJson(): JSONContent;
  setContent(json: JSONContent | null, markdown: string): void;
}

export interface OpenTextRoom {
  word: TextWord;
  root: HTMLElement;
  /** What scrolls with the prose in it, a child of `root`: what is said of the text stands before it. */
  body: () => HTMLElement | null;
  editor: () => OpenEditor | null;
  /** Nothing may be written here (a view-only world, a stub). */
  noWrite: () => boolean;
  /** Draw the editor anew from this element; `preferStory`: its rich copy is not this text's. */
  draw: (now: Element, preferStory: boolean) => void;
  /** The relation fields made from a text: written with it, or not at all. `el`: the element as its file has it. */
  relationsOf: (el: Element, markdown: string, unlinked: readonly Unlinked[]) => Partial<Element>;
  /** `opening.saved` came or went. */
  savedChanged?: (at: Opening) => void;
  /** Every room on it is closed. */
  left?: (rec: SceneRecord) => void;
  /** What is said of the text was drawn: a choice came or went. */
  said?: () => void;
}

/** What the editor is to be drawn from. */
export interface DrawFrom { json: JSONContent | null; markdown: string; waits: boolean }

type PendingWrite = SceneText & { json: JSONContent; at: Opening; also: AlsoWritten | null };

export function parseRichtextJson(raw: unknown): JSONContent | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as JSONContent; } catch { return null; }
  }
  return typeof raw === 'object' ? raw as JSONContent : null;
}

export type OpenText = ReturnType<typeof createOpenText>;

/** What goes along with a text that waits for its save, while this page is open: it is no text, so it is kept nowhere else. */
const alongWith = new WeakMap<SceneRecord, AlsoWritten>();
/** A text of mine that is in no file waits, with what goes along with it. */
function keep(rec: SceneRecord, text: PendingWrite): void {
  keepMine(rec, text);
  if (text.also) alongWith.set(rec, text.also); else alongWith.delete(rec);
}

export function createOpenText(room: OpenTextRoom) {
  const { word, noWrite } = room;
  // Rooms are drawn anew on a world switch, so one read holds.
  const viewed = worldIsViewOnly();
  let opening: Opening | null = null;
  let pendingSaveTimer: number | null = null;
  let pendingSnapshot: PendingWrite | null = null;
  // The latest save started per text: "Retry now" on a failed save runs only while no later save of it has started,
  // so an older text never overwrites a newer one.
  const latestSave = new Map<string, number>();
  let saveSeq = 0;
  // The desktop shell's build: the saves that did not reach the folder, counted for its close gate, and the last
  // one's error (already said by its toast).
  let persistFailure: { n: number; err: unknown } = { n: 0, err: null };
  /** Atlas itself is changing the editor (a chip's new label), which the editor reports as writing. */
  let quiet = false;
  /** An editor just drawn is brought up to date: that is its beginning, and no change of it. */
  let settling = false;

  /** The text as it stands in the editor, with what was unlinked in it. */
  const textOf = (ed: OpenEditor, at: Opening): PendingWrite => ({ at, markdown: ed.getMarkdown(), json: ed.getJson(), unlinked: at.rec.unlinked, also: at.also });

  // ---- one opening --------------------------------------------------------------------------------------------

  /** Begin with this element, before its editor is drawn: what to draw it from. */
  function begin(el: Element, name: string, preferStory = false): DrawFrom {
    const rec = sceneRecord(getState().active!.worldId, el.id);
    rec.open++;
    opening = { rec, name: inText(name), wrote: false, kept: false, unsaved: false, asking: false, waiting: null, line: null, saved: false, shut: noWrite(), also: null };
    rec.unlinked = [];
    rec.stands = el.story;
    // One that may have reached the file unanswered matters to the text of mine that was typed on it alone.
    if (!rec.mine && rec.running === 0) rec.handed = [];
    rec.theirs = null;
    // A text that waited for its writer to choose stands in the editor again, with the choice over it.
    if (rec.mine && sameText(rec.mine.markdown, el.story)) {
      // In the file by another road, which took nothing out of a field: that is still to be done (`ready`).
      opening.rec.unlinked = stillIn(el, rec.mine.unlinked);
      dropMine(rec);
    }
    if (rec.mine && !noWrite()) {
      opening.rec.unlinked = rec.mine.unlinked ?? [];
      opening.also = alongWith.get(rec) ?? null;
      return { json: rec.mine.json, markdown: rec.mine.markdown, waits: true };
    }
    // A reload after an outside `story` edit skips the stale rich-text copy.
    return { json: preferStory ? null : parseRichtextJson(el.atlas_richtext_json), markdown: typeof el.story === 'string' ? el.story : '', waits: false };
  }

  /**
   * The editor stands. The "unsaved?" baseline is the EDITOR's serialisation of what it loaded, not the raw `story`:
   * TipTap re-serialises (a trailing newline, `*` bullets), so an untouched text read as dirty and every flush, now
   * run before each live-folder pass, wrote Atlas's stale text over the outside edit it was about to show.
   *
   * `relabel`: the chips' labels brought up to the elements' names by a room whose untouched text never writes. After
   * the words were compared, never before: a waiting text with an old label was no longer itself, and lost its formatting.
   */
  function drawn(from: DrawFrom, relabel?: () => void): void {
    const ed = room.editor();
    if (!opening || !ed) return;
    const { rec } = opening;
    // The kept copy may be another hand's, or an older Atlas's: the words decide.
    if (from.waits && !sameText(ed.getMarkdown(), from.markdown)) ed.setContent(null, from.markdown);
    settling = true;
    try { relabel?.(); } finally { settling = false; }
    rec.read = ed.getMarkdown();
    if (!from.waits) return;
    rec.read = null;
    opening.wrote = true;
    opening.unsaved = true;
  }

  /** The room stands: a text that waited is saved, or the person chooses. */
  function ready(el: Element): void {
    // Whatever is done with it: a text given up stands there to be copied.
    drawNotices();
    const ed = room.editor();
    if (opening?.rec.unlinked.length && !opening.unsaved && ed) { scheduleSave(textOf(ed, opening)); return; }
    if (!opening?.unsaved || !ed) return;
    const { rec } = opening;
    // Typed over the text that stands there still, and only its save failed: it is saved now. Else the person chooses.
    if (sameText(el.story, rec.base) || rec.handed.some(t => sameText(el.story, t))) scheduleSave(textOf(ed, opening));
    else meet(opening, el, rec.base);
  }

  /** The editor is about to go: what is pending has been handed to a save, or to the record, before. */
  function end(): void {
    const at = opening;
    opening = null;
    if (!at) return;
    const ed = room.editor();
    // Left with the choice open: what stands in the editor is kept, the last letters too.
    if (at.rec.theirs && ed) keep(at.rec, textOf(ed, at));
    if (at.waiting !== null) window.clearTimeout(at.waiting);
    leave(at);
  }

  /**
   * Its rooms closed: a moment later, since it may only be drawn again. Left, what was given up goes, and where a
   * text of mine waits is said once.
   */
  function leave(at: Opening): void {
    const { rec } = at;
    rec.open--;
    window.setTimeout(() => {
      if (rec.open > 0) return;
      putChoiceAway(rec);
      room.left?.(rec);
      // A world only viewed goes on showing it.
      if (rec.given.length > 0 && !viewed) { rec.given = []; storeRecord(rec); }
      sayLeft(at);
    }, LEFT_MS);
  }

  function sayLeft(at: Opening): void {
    const { rec, name } = at;
    if (!rec.mine || !rec.tell) return;
    rec.tell = false;
    const mine = rec.mine.markdown;
    const copy = { actions: [{ label: 'Copy the text', run: () => { navigator.clipboard.writeText(mine).catch(() => toastManager.error('The text could not be copied.')); } }] };
    const s = getState();
    const listed = s.active?.worldId !== rec.worldId || s.data.loading || s.data.elements.some(e => e.id === rec.id);
    if (!rec.stored) toastManager.show(`Your text of ${name} is not saved, and this browser has no room to keep it.`, 'info', 0, copy);
    else if (listed) toastManager.info(`Your text of ${name} waits there.`);
    // Deleted, or a file that can't be read just now: the list doesn't say which, so nothing is thrown away.
    else toastManager.show(`${capitalise(name)} is not in this world just now. Your text of it is kept in this browser.`, 'info', 0, copy);
  }

  /**
   * The person deletes the element whose text is open: nothing of it is saved on the way out, and what no save had
   * put in the folder waits, in case the element stays after all. The answer is called once it is gone.
   */
  function letGo(): () => void {
    const at = opening;
    const ed = room.editor();
    letPendingGo();
    opening = null;
    if (!at) return () => {};
    const { rec } = at;
    if ((at.unsaved || rec.theirs) && ed) keep(rec, textOf(ed, at));
    // No save still under way says anything of it.
    latestSave.set(rec.id, ++saveSeq);
    if (at.waiting !== null) window.clearTimeout(at.waiting);
    rec.open--;
    putChoiceAway(rec);
    rec.tell = false;
    return () => {
      rec.mine = null;
      rec.given = [];
      storeRecord(rec);
    };
  }

  // ---- typing and saving --------------------------------------------------------------------------------------

  /** Match the existing sync debounce window: the same pause as inline field edits. */
  function getSaveDebounceMs(): number {
    const ms = getState().registry.sync_debounce_ms;
    return typeof ms === 'number' && ms >= 200 ? ms : 1000;
  }

  function scheduleSave(snapshot: { markdown: string; json: JSONContent }): void {
    // Address the write NOW, while we still know who it belongs to.
    // A view-only world never saves: the chip-label sync's transaction lands here too (conv. 149).
    if (!opening || noWrite()) return;
    pendingSnapshot = { at: opening, markdown: snapshot.markdown, json: snapshot.json, unlinked: opening.rec.unlinked, also: opening.also };
    if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = window.setTimeout(() => {
      pendingSaveTimer = null;
      const snap = pendingSnapshot;
      pendingSnapshot = null;
      if (snap) void persistSnapshot(snap);
    }, getSaveDebounceMs());
  }

  /** The editor's text changed. */
  function typed(snapshot: { markdown: string; json: JSONContent }): void {
    if (settling) return;
    scheduleSave(snapshot);
    if (!opening || quiet) return;
    // A letter: the folder no longer holds what stands here.
    opening.wrote = true;
    opening.unsaved = true;
    // The quiet line has been read; a choice, and a text to be copied, stay.
    if (opening.line) { opening.line = null; drawNotices(); }
    unsay(opening);
  }

  /** What an element holds of these still. */
  const stillIn = (el: Element, all: readonly Unlinked[] = []): readonly Unlinked[] =>
    all.filter(({ id, field }) => { const held = (el as Record<string, unknown>)[field]; return Array.isArray(held) && held.includes(id); });

  /** The last mention of an element was unlinked in this text: its id leaves that field with it, or not at all. */
  function unlink(id: string, field: string): void { setUnlinked(all => [...all.filter(u => u.id !== id), { id, field }]); }
  /** Put into its field by hand: no text of mine takes it out. */
  function linkedByHand(id: string): void { setUnlinked(all => all.filter(u => u.id !== id)); }
  function setUnlinked(change: (all: readonly Unlinked[]) => readonly Unlinked[]): void {
    if (!opening) return;
    opening.rec.unlinked = change(opening.rec.unlinked);
    if (pendingSnapshot?.at === opening) pendingSnapshot.unlinked = opening.rec.unlinked;
    const { rec } = opening;
    if (rec.mine) { rec.mine.unlinked = change(rec.mine.unlinked ?? []); storeRecord(rec); }
  }

  /** A change of Atlas's own, never somebody's text: the chips' labels brought up to the elements' names. */
  function quietly(change: () => void): void {
    quiet = true;
    try { change(); } finally { quiet = false; }
  }

  function unsay(at: Opening): void {
    if (!at.saved) return;
    at.saved = false;
    if (at === opening) room.savedChanged?.(at);
  }

  /** A save of `at` landed. It is said only on the opening the text came from, and only while nothing was typed since. */
  function noteSaved(at: Opening): void {
    if (at !== opening || !at.wrote || at.saved || pendingSnapshot !== null || listSaysOther(at)) return;
    at.saved = true;
    room.savedChanged?.(at);
  }

  /** Typed and taken back after a save of this opening: said again once the file itself says it holds that text. */
  async function noteTakenBack(at: Opening, markdown: string, seq: number): Promise<void> {
    if (at !== opening || !at.kept || !sameText(at.rec.stands, markdown)) return;
    const now = await readFile(at.rec);
    if (!now || latestSave.get(at.rec.id) !== seq) return;
    if (sameText(now.story, markdown)) noteSaved(at); else receive(at, now);
  }

  /** The element as its file has it, whatever the list says; null where it can't be read. */
  async function readFile(rec: SceneRecord): Promise<Element | null> {
    const folder = getActiveStore();
    if (!folder) return null;
    // A view-only world's store takes no write, an empty one included; it is written by Atlas alone.
    try { return noWrite() ? await folder.getElement(rec.id) : await folder.updateElementWith(rec.id, () => null); } catch { return null; }
  }

  function letPendingGo(): void {
    if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
    pendingSnapshot = null;
  }

  /** Save what is pending, now. */
  async function flush(): Promise<void> {
    const snap = pendingSnapshot;
    letPendingGo();
    if (snap) await persistSnapshot(snap);
  }

  /** What stands in the editor and in no save, where no letter has scheduled one. */
  function captureUnsaved(): void {
    const ed = room.editor();
    if (!ed || !opening || pendingSnapshot) return;
    const markdown = ed.getMarkdown();
    if (markdown !== opening.rec.read) pendingSnapshot = textOf(ed, opening);
  }

  /**
   * The page or the world is left: capture what the editor holds and save it. Best effort: there is no fully
   * synchronous file-system write in the browser, so any guarantee weaker than "we tried" is a lie.
   *
   * The desktop shell's build: it rejects when its text did not reach the folder, so the shell's close waits
   * (contract §8). It rejects with the save's own error, which its toast already said (`showProblem` marks it shown),
   * so the flush does not say it again: a stand-in error here was said a second time, as a problem Atlas "did not
   * expect". Not left to the adapter's write watch alone: a save refused before any write (a damaged file, a refusal
   * by the store) writes nothing the watch could see.
   */
  function flushAll(): Promise<void> {
    captureUnsaved();
    if (import.meta.env.VITE_ATLAS_SHELL) {
      const failedBefore = persistFailure.n;
      return flush().then(() => { if (persistFailure.n !== failedBefore) throw persistFailure.err; });
    }
    return flush();
  }

  function persistSnapshot(snap: PendingWrite): Promise<void> {
    const { rec } = snap.at;
    const run = persist(snap);
    // The next opening of the text waits for this: it is drawn from what the folder holds then.
    rec.settled = Promise.all([rec.settled, run]).then(() => {});
    return run;
  }

  async function persist(snap: PendingWrite): Promise<void> {
    const { at } = snap;
    if (at.shut) return; // the unmount and pagehide captures reach here too (conv. 149)
    const { rec } = at;
    // Neither text goes without a press: until then this one waits beside the folder.
    if (rec.theirs) { keep(rec, snap); return; }
    const seq = ++saveSeq;
    latestSave.set(rec.id, seq);
    const el = getState().data.elements.find(e => e.id === rec.id) ?? null;
    const folder = getState().active?.worldId === rec.worldId ? getActiveStore() : null;
    // The element isn't in the list just now, or its world is not the open one: nowhere to write to.
    if (!el || !folder) { keep(rec, snap); if (rec.open === 0) sayLeft(at); return; }

    // Nothing to write where the folder holds this very text as the editor
    // writes it. Never while a save of it is under way: letters taken back
    // meanwhile stayed in the file.
    if (rec.running === 0 && snap.markdown === rec.read && !snap.unlinked?.length) {
      at.unsaved = false;
      dropMine(rec);
      await noteTakenBack(at, snap.markdown, seq);
      return;
    }

    try {
      const theirs = await putStory(folder, rec, snap.markdown, now => {
        const made: Partial<Element> = { story: snap.markdown, atlas_richtext_json: snap.json, ...room.relationsOf(now, snap.markdown, snap.unlinked ?? []) };
        return snap.also ? { ...made, ...snap.also({ ...now, ...made }) } : made;
      });
      if (theirs) {
        if (at === opening) receive(at, theirs);
        // It was left while this ran: the choice stands when it is opened again.
        else if (!rec.theirs) { keep(rec, snap); if (rec.open === 0) sayLeft(at); }
        return;
      }
      // What the folder holds is this text, and a later save says the rest for itself.
      rec.read = snap.markdown;
      at.rec.unlinked = at.rec.unlinked.filter(u => !snap.unlinked?.includes(u));
      at.kept = true;
      if (snap.also && at.also === snap.also) at.also = null;
      const latest = latestSave.get(rec.id) === seq;
      if (latest && !rec.theirs) dropMine(rec);
      if (latest && pendingSnapshot === null) at.unsaved = false;
      await refreshElementsAfterWrite(folder);
      requestPushIfLinked();
      if (latestSave.get(rec.id) === seq) noteSaved(at);
    } catch (err) {
      // Kept until a save lands: a text left, a page closed, the next opening saves it.
      if (latestSave.get(rec.id) === seq && rec.read !== snap.markdown) {
        keep(rec, snap);
        // It may have reached the file all the same, so letters taken back are a text to write, not one that stands.
        rec.read = null;
      }
      unsay(at);
      if (import.meta.env.VITE_ATLAS_SHELL) persistFailure = { n: persistFailure.n + 1, err };
      console.error(`[open-text] the text of this ${word} was not saved`, err);
      showProblem(err, {
        doing: word === 'scene' ? 'saving this scene' : 'saving this knowledge entry',
        dedupeKey: `scene-save:${rec.id}`,
        // Only while this text is still the one that waits: given up since, saved or written on, there is nothing to try.
        retry: () => { if (latestSave.get(rec.id) === seq && rec.mine?.markdown === snap.markdown) void persistSnapshot({ ...snap, unlinked: rec.mine.unlinked }); },
      });
    }
  }

  // ---- somebody else's text -----------------------------------------------------------------------------------

  /** The world's list holds another text than the editor was drawn from or saved. */
  function listSaysOther(at: Opening): boolean {
    const el = getState().data.elements.find(e => e.id === at.rec.id);
    return el !== undefined && !isShown(at.rec, el.story);
  }

  /**
   * SOMEBODY ELSE'S TEXT: a sync round, or another program on disk, changed the open text. One road for both, asked
   * at every tick of the state: the world's list says another text than this opening knows, and the file itself is
   * asked, since a list may be older than the save it is read beside. With nothing unsaved the editor is drawn from
   * the new text; with something unsaved neither text goes without a press (`meet`).
   */
  function look(): void {
    if (!opening || !listSaysOther(opening)) return;
    unsay(opening);
    void weigh(opening);
  }

  async function weigh(at: Opening): Promise<void> {
    // One question at a time, and while a hand is busy only the timer asks.
    if (at.asking || at.waiting !== null || at.rec.theirs || at !== opening) return;
    at.asking = true;
    const now = await readFile(at.rec);
    at.asking = false;
    if (now) receive(at, now);
  }

  /** `now`: the element as the file has it. */
  function receive(at: Opening, now: Element): void {
    const { rec } = at;
    const ed = room.editor();
    if (at !== opening || !ed || rec.theirs || isShown(rec, now.story)) return;
    // The very same text, written by both.
    const markdown = ed.getMarkdown();
    if (sameText(now.story, markdown)) { rec.stands = now.story; rec.read = markdown; at.kept = true; dropMine(rec); return; }
    if (at.unsaved) {
      meet(at, now);
      return;
    }
    if (handBusy(ed)) {
      at.waiting ??= window.setTimeout(() => { at.waiting = null; void weigh(at); }, BUSY_MS);
      return;
    }
    showAnew(now, isOwn(rec, now.story) ? null : shownAnew(word));
  }

  /** Something is held that a new text would take: a word being composed, a menu, a picker, a name or a search being typed, a finger down. */
  function handBusy(ed: OpenEditor): boolean {
    const a = document.activeElement;
    return !!ed.editor.view.composing || pressHeld()
      || document.querySelector('.atlas-mention-popover, .atlas-prose-context-menu, .atlas-modal-overlay') !== null
      || (a instanceof HTMLElement && room.root.contains(a) && a.matches('input, textarea, select'));
  }

  /**
   * Somebody else's text stands in the folder and the person has written something no save has put there: they
   * choose, whenever they like. Typing goes on meanwhile and is kept in this browser; nothing is written to the
   * folder, and no pause and no timer decides it.
   */
  function meet(at: Opening, theirs: Element, base: unknown = at.rec.stands): void {
    const ed = room.editor()!;
    at.rec.base = base;
    at.rec.theirs = theirs;
    keep(at.rec, textOf(ed, at));
    unsay(at);
    drawNotices();
    sayQuietly(choiceLine(at.rec, word));
    void readListBack();
  }

  const caretInText = (): boolean => !!room.editor()?.editor.view.dom.contains(document.activeElement);

  /** The press took itself away: a keyboard goes back to the prose. */
  const backToText = (e: MouseEvent): void => { if (e.detail === 0) room.editor()?.editor.view.focus(); };

  /** Mine, against the text that was shown: one newer still is met in its turn. */
  function saveMine(e: MouseEvent): void {
    const at = opening;
    const ed = room.editor();
    if (!at?.rec.theirs || !ed) return;
    at.rec.stands = at.rec.theirs.story;
    at.rec.read = null;
    at.rec.theirs = null;
    drawNotices();
    backToText(e);
    letPendingGo();
    void persistSnapshot(textOf(ed, at));
  }

  /** Theirs, as the file has it now; mine stands over it to be copied until the text is left. */
  async function keepTheirs(e: MouseEvent): Promise<void> {
    const at = opening;
    const theirs = at?.rec.theirs;
    if (!at || !theirs) return;
    const now = await readFile(at.rec) ?? theirs;
    const ed = room.editor();
    if (at !== opening || at.rec.theirs !== theirs || !ed) return;
    at.rec.given.push(ed.getMarkdown());
    at.rec.mine = null;
    at.rec.theirs = null;
    at.rec.tell = false;
    storeRecord(at.rec);
    showAnew(now, null);
    backToText(e);
  }

  /** The editor drawn from the new text: the scroll and the caret stay where they were, as near as can be. */
  function showAnew(now: Element, line: string | null): void {
    // What waits to be written here is a chip's new label at the most: it is brought up to date in the new text anyway.
    letPendingGo();
    const hadFocus = caretInText();
    const caret = room.editor()!.editor.state.selection.from;
    const [scroll, top] = [room.body()?.scrollTop ?? 0, room.body()?.getBoundingClientRect().top ?? 0];
    const side = parseRichtextJson(now.atlas_richtext_json);
    // Atlas's own copy beside a text it wasn't saved with is the old text.
    room.draw(now, !side || !sameText(serializeDocToMarkdown(side), now.story));
    const ed = room.editor();
    if (!ed) return;
    ed.editor.commands.setTextSelection(Math.min(caret, ed.editor.state.doc.content.size - 1));
    // At once, not a frame later as the editor's own command does: a key pressed between would be the page's.
    if (hadFocus) ed.editor.view.focus();
    // What stands over the prose may be more or less than before: the lines stay where they were on the screen.
    const body = room.body();
    if (body) body.scrollTop = scroll + body.getBoundingClientRect().top - top;
    if (line && opening) { opening.line = line; drawNotices(); }
    if (line) sayQuietly(line);
    void readListBack();
  }

  /** Read by itself after a text was met in the file before the world's list had it. */
  async function readListBack(): Promise<void> {
    const folder = getActiveStore();
    if (!folder) return;
    try { patchElementsFrom(folder, await folder.listElements()); } catch { /* the next read says it */ }
  }

  // ---- what is said of it ---------------------------------------------------------------------------------------

  /**
   * What is said of the text itself, before what scrolls: it covers no line, and the lines under it stay where they
   * are on the screen as far as the scroll allows. Drawn from the record.
   */
  function drawNotices(): void {
    const at = opening;
    const node = at && sceneNotices(at.rec, { word, line: at.line, viewOnly: noWrite(), keepTheirs: e => { void keepTheirs(e); }, saveMine, keepLines });
    keepLines(() => {
      room.root.querySelector(':scope > .atlas-writing-notices')?.remove();
      if (node) room.body()?.before(node);
    });
    room.said?.();
  }

  /** `change` moves the prose's top: the lines stay where they are on the screen, and the caret's line in sight. */
  function keepLines(change: () => void): void {
    const body = room.body();
    const was = body?.getBoundingClientRect().top ?? 0;
    const inSight = (c: { top: number; bottom: number } | null, b: DOMRect): boolean => !!c && c.top >= b.top - 1 && c.bottom <= b.bottom + 1;
    const seen = !!body && inSight(caretLine(), body.getBoundingClientRect());
    change();
    if (!body) return;
    body.scrollTop += body.getBoundingClientRect().top - was;
    const [now, caret] = [body.getBoundingClientRect(), caretLine()];
    // Little is left on a low screen: two lines over the caret's stand there too, for who writes on.
    if (!seen || !caret || (now.height >= LOW_BODY && inSight(caret, now))) return;
    const over = 2 * parseFloat(getComputedStyle(room.editor()!.editor.view.dom).lineHeight) || 0;
    if (caret.top - over < now.top) body.scrollTop -= now.top - (caret.top - over);
    else if (caret.bottom > now.bottom) body.scrollTop += caret.bottom - now.bottom;
  }

  /** Where the caret's line stands on the screen, where the page has a layout. */
  function caretLine(): { top: number; bottom: number } | null {
    const view = room.editor()?.editor.view;
    try { return view ? view.coordsAtPos(view.state.selection.head) : null; } catch { return null; }
  }

  return {
    /** The opening on screen, or null. */
    get opening() { return opening; },
    get pending() { return pendingSnapshot !== null; },
    begin, drawn, ready, end, letGo, typed, unlink, linkedByHand, quietly, look, flush, flushAll, captureUnsaved, readFile, inText: caretInText, keepLines, backToText,
  };
}
