/**
 * More was told in the Event since this story was made of it (Atlas 1.174.0): one line over the open story with the new
 * words, "Add it at the end" and "Leave it". What is new says `core/told-since.ts`; the added text is an edit in the
 * open editor, saved by the road every letter takes (`open-text.ts`). The Event is only read.
 *
 * It waits while there is a choice between two texts, or one to be copied. It stands over the text, so it neither comes
 * nor goes while somebody is writing (as the line on stories in stories), and never under a press.
 */
import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Selection } from '@tiptap/pm/state';
import { getActiveStore } from '../core/active-store';
import { inText } from '../core/bidi';
import { pressOncePerKey } from '../core/dom-utils';
import { cut } from '../core/excerpt';
import { linkIdsOf } from '../core/link-ids';
import { mayChange } from '../core/may-change';
import { elementHash } from '../core/router';
import { isShown } from '../core/scene-record';
import { getState } from '../core/state';
import { TOLD_FIELD } from '../core/told';
import { toldNoteOf, toldSince, type ToldSince } from '../core/told-since';
import { nameOrUnnamed, typeNameStart } from '../core/type-words';
import type { Element } from '../core/types';
import { namedIn } from '../core/written-of';
import { isKeptHere, refreshElementsAfterWrite } from '../sync/sync-attach';
import { afterPress, pressHeld } from '../ui/press';
import { showProblem } from '../ui/problem-fixes';
import { sayQuietly } from '../ui/say-quietly';
import { toastManager } from '../ui/toast-manager';
import type { AlsoWritten, OpenEditor, Opening, OpenText } from './open-text';
import { readBlocks } from './story-reader';
import { offeredIn } from './told-go-on';
import { caretAfterLastLetter } from './writing-caret-end';
import { markdownToPlainText } from './writing-word-count';
import { linkTargetsIn } from './writing-workspace-derive';

/** A name longer than this is cut: the line stands over the text. */
const NAME = 120;
/** Kept free over the corner with the word count, as the editor does for the line being written. */
const CORNER = 48;

interface Offer extends ToldSince { worldId: string; story: string; event: Element; key: string }

export interface ToldLineRoom {
  text: OpenText;
  body: () => HTMLElement | null;
  editor: () => OpenEditor | null;
  noWrite: () => boolean;
}

/** What goes into the story with the added text: how much was taken over now, and those of the Event's Characters and Locations the new lines name. Nobody else: somebody may have been taken out of the story. */
const written = (offer: Offer): AlsoWritten => next => {
  const note = toldNoteOf(next);
  const { elements } = getState().data;
  const there = linkTargetsIn(elements);
  const namedBy = (text: unknown): Set<string> => new Set(typeof text === 'string' ? namedIn(markdownToPlainText(text, true), elements).map(n => n.el.id) : []);
  // Named in what came, and still there as it is saved.
  const [named, still] = [namedBy(offer.added), namedBy((next as Record<string, unknown>).story)];
  // Left since, with more in it than this: that stands.
  const patch: Record<string, unknown> = note && note.length <= offer.took.length ? { [TOLD_FIELD]: { event: note.event, ...offer.took } } : {};
  for (const [field, type] of [['characters', 'character'], ['locations', 'location']] as const) {
    const held = (next as Record<string, unknown>)[field];
    const has = linkIdsOf(held);
    const more = [...new Set(linkIdsOf((offer.event as Record<string, unknown>)[field]))].filter(id => !has.includes(id) && named.has(id) && still.has(id) && there(type, id));
    if (more.length > 0) patch[field] = [...(Array.isArray(held) ? held : has), ...more];
  }
  return patch as Partial<Element>;
};

/** Put after the last of the text, an empty line at its end filled as by typing there: one step to undo, with nothing typed before or after. */
function addAtEnd(editor: Editor, markdown: string): void {
  const { state, view } = editor;
  const nodes = readBlocks(markdown).map(json => state.schema.nodeFromJSON(json));
  let [from, n] = [state.doc.content.size, state.doc.childCount];
  while (n > 0 && state.doc.child(n - 1).type.name === 'paragraph' && state.doc.child(n - 1).content.size === 0) from -= state.doc.child(--n).nodeSize;
  const tr = closeHistory(state.tr.replaceWith(from, state.doc.content.size, nodes));
  view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
  view.dispatch(closeHistory(view.state.tr));
}

export function createToldLine({ text, body, editor, noWrite }: ToldLineRoom) {
  let shown: { offer: Offer; node: HTMLElement } | null = null;
  /** The text before and after it was added, while that waits for its save. */
  let added: { at: Opening; before: string; after: string; also: AlsoWritten; undone: boolean } | null = null;
  /** Put away by a press whose write is under way. */
  let away = '';
  let ended = false;

  const standing = (): Offer | null => (shown?.node.isConnected ? shown.offer : null);

  function wanted(at: Opening, ed: OpenEditor): Offer | null {
    const { rec } = at;
    const s = getState();
    if (noWrite() || at.also || rec.theirs || rec.given.length > 0 || s.active?.worldId !== rec.worldId) return null;
    const story = s.data.elements.find(e => e.id === rec.id);
    const note = story ? toldNoteOf(story) : null;
    if (!story || !note || !offeredIn(rec.worldId) || !mayChange(s.registry.worlds.find(w => w.id === rec.worldId), story)) return null;
    // Another text of the story is on its way into the editor: asked again once it stands there.
    if (!isShown(rec, story.story)) return standing();
    const event = s.data.elements.find(e => e.id === note.event);
    const since = toldSince(note, event, ed.getMarkdown(), id => isKeptHere(rec.worldId, id));
    if (!since || !event) return null;
    const key = JSON.stringify([rec.id, event.id, event.name, since.added, since.took]);
    return key === away ? null : { ...since, worldId: rec.worldId, story: rec.id, event, key };
  }

  /** Draw it, keep it or take it away, as the world now reads. `asked`: it follows a press on it, and comes at once. */
  function look(asked = false): void {
    if (ended) return;
    const [at, ed] = [text.opening, editor()];
    const next = at && ed ? wanted(at, ed) : null;
    if (next?.key === standing()?.key) return;
    if (text.inText() && !at?.rec.theirs && !asked) return;
    if (pressHeld()) { afterPress(lookAgain); return; }
    put(next);
    if (next) sayQuietly(shown!.node.getAttribute('aria-label')!);
  }

  const lookAgain = (): void => look();

  function put(offer: Offer | null): void {
    text.keepLines(() => {
      shown?.node.remove();
      shown = offer && { offer, node: drawn(offer) };
      if (shown) body()?.before(shown.node);
    });
  }

  function drawn(offer: Offer): HTMLElement {
    const box = document.createElement('div');
    box.className = 'atlas-writing-notice is-choice atlas-writing-told-since';
    box.dataset.role = 'told-since';
    box.setAttribute('role', 'group');
    const line = document.createElement('p');
    line.className = 'atlas-writing-notice-line';
    const name = document.createElement('a');
    name.href = elementHash(offer.worldId, offer.event.id);
    // The two are often named alike, the one being made from the other: here it is called what it is, its name is on the link.
    name.textContent = `The ${typeNameStart('event')}`;
    name.title = inText(cut(nameOrUnnamed(offer.event), NAME));
    line.append(name, ' has more in it now than when this story was made from it.');
    box.setAttribute('aria-label', line.textContent!);
    const words = document.createElement('p');
    words.className = 'atlas-writing-told-since-words';
    words.dir = 'auto';
    words.textContent = offer.words;
    const acts = document.createElement('div');
    acts.className = 'atlas-writing-notice-acts';
    let finger = false;
    box.addEventListener('pointerdown', e => { finger = e.pointerType === 'touch' || e.pointerType === 'pen'; });
    acts.append(press('Add it at the end', 'told-add', e => add(offer, finger && e.detail !== 0)), press('Leave it', 'told-leave', e => { void leave(offer); text.backToText(e); }));
    box.append(line, words, acts);
    return box;
  }

  function press(label: string, act: string, run: (e: MouseEvent) => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-btn-ghost';
    b.dataset.action = act;
    b.textContent = label;
    pressOncePerKey(b);
    b.addEventListener('click', run);
    return b;
  }

  function add(offer: Offer, finger: boolean): void {
    const [at, ed] = [text.opening, editor()];
    if (!at || !ed || at.rec.id !== offer.story || noWrite()) return;
    // The line stands still while somebody writes. What it offers may be there by now, or the Event gone: asked at the press.
    if (wanted(at, ed)?.key !== offer.key) { look(true); return; }
    const before = ed.getMarkdown();
    const also = written(offer);
    // Before the edit, whose text takes it along to its save.
    at.also = also;
    try {
      addAtEnd(ed.editor, offer.added);
    } catch (err) {
      at.also = null;
      showProblem(err, { doing: 'adding it to the story', toasts: toastManager });
      return;
    }
    added = { at, before, after: ed.getMarkdown(), also, undone: false };
    put(null);
    // A finger gets no keyboard over what it asked for.
    if (finger) inSight(ed.editor); else caretAfterLastLetter(ed.editor);
  }

  /** The last of the text over the room's foot. */
  function inSight(ed: Editor): void {
    const box = body();
    try {
      if (box) box.scrollTop += Math.max(0, ed.view.coordsAtPos(ed.state.selection.head).bottom + CORNER - box.getBoundingClientRect().bottom);
    } catch { /* no layout here */ }
  }

  /** The text of the editor changed. Undone before it was saved, nothing was added, and nothing is written of it. */
  function typed(markdown: string): void {
    if (!added || added.at !== text.opening) return;
    const { at, also } = added;
    if (at.also === also && markdown === added.before) [at.also, added.undone] = [null, true];
    else if (added.undone && !at.also && markdown === added.after) [at.also, added.undone] = [also, false];
  }

  // view-only-ok: the line is drawn only where a story may be made (`offeredIn`), and the press asks the room again.
  async function leave(offer: Offer): Promise<void> {
    const store = getActiveStore();
    if (!store || getState().active?.worldId !== offer.worldId || noWrite()) return;
    away = offer.key;
    put(null);
    try {
      await store.updateElementWith(offer.story, now => {
        const note = toldNoteOf(now);
        return note && { [TOLD_FIELD]: { event: note.event, ...offer.took } } as Partial<Element>;
      });
      await refreshElementsAfterWrite(store);
    } catch (err) {
      showProblem(err, { doing: 'putting this away', toasts: toastManager, retry: () => leave(offer) });
    } finally {
      away = '';
      look(true);
    }
  }

  return {
    look: lookAgain, typed,
    /** The room is closed. */
    end(): void {
      ended = true;
      shown?.node.remove();
    },
  };
}
