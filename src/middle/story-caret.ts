/**
 * The caret a press on a story asks for: whoever presses the words of their story, or its name, on Home comes to write
 * on, so the writing room opens it with the caret after its last letter. Asked by that one press, taken once by the
 * story it was asked for (`writing-workspace.ts`), and dropped when the address goes anywhere else: a reload, Back,
 * the book icon and a link from elsewhere set no caret. Nothing is asked under the guided tour.
 */
import type { Element } from '../core/types';
import { openElementTarget, roomOf } from '../core/element-room';
import { navigate, parseHash, writingHash } from '../core/router';
import { isTourFlagActive } from '../tour/tour-flag';

let asked: { worldId: string; id: string } | null = null;

function drop(): void {
  asked = null;
  window.removeEventListener('hashchange', onMove);
}

function onMove(): void {
  const r = parseHash(window.location.hash);
  if (r.mode !== 'writing' || r.worldId !== asked?.worldId || r.narrativeId !== asked.id) drop();
}

/** Ask it for a story that is about to be opened. */
function askStoryCaret(worldId: string, id: string): void {
  if (isTourFlagActive()) return;
  drop();
  asked = { worldId, id };
  window.addEventListener('hashchange', onMove);
}

/** Was it asked for this story? It is gone with the answer. */
export function takeStoryCaret(worldId: string, id: string): boolean {
  const mine = asked?.worldId === worldId && asked.id === id;
  drop();
  return mine;
}

/** Open a story in the writing room, the caret after its last letter. */
export function openStoryToWrite(worldId: string, id: string): void {
  askStoryCaret(worldId, id);
  navigate(writingHash(worldId, id));
}

/** Open what a box on Home holds, as its name does; a story that the writing room keeps, to write on. */
export function openFromBox(el: Element, worldId: string): void {
  if (roomOf(el, worldId).label === 'writing') askStoryCaret(worldId, el.id);
  openElementTarget(el, worldId);
}
