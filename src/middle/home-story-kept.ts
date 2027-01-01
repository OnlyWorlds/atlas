/**
 * What somebody is writing on the story's card, kept for this tab through a reload (Atlas 1.169.0): the text and its
 * name, by world, in `sessionStorage`, a moment after each change and when the page is hidden. The panel's memory
 * (`home-strand-model.ts`) writes and drops it, and asks for it once per world. Gone with Create, with the last letter
 * somebody takes out themselves, and with the tab. Nothing of a view-only world is kept, and a storage that refuses is no error: the card works without it.
 */
import { worldIsViewOnly } from '../core/view-only';

export interface KeptStory { name: string; text: string }

const KEEP_AFTER_MS = 400;
const keyOf = (worldId: string): string => `atlas_story_${worldId}`;

/** What is typed and not written down yet, by world. */
const waiting = new Map<string, KeptStory>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Write down what waits. Only that: a page that closes after "forget this browser" puts nothing back. */
function writeDown(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  for (const [worldId, story] of waiting) {
    try { sessionStorage.setItem(keyOf(worldId), JSON.stringify(story)); } catch { /* full or blocked: the card still holds it */ }
  }
  waiting.clear();
}

/** A change to what is typed: kept a moment later, so a fast hand writes once. Nothing typed is nothing kept. */
export function keepStory(worldId: string, { name, text }: KeptStory): void {
  if (name.trim() === '' && text.trim() === '') { dropStory(worldId); return; }
  if (worldIsViewOnly(worldId)) return;
  waiting.set(worldId, { name, text });
  timer ??= setTimeout(writeDown, KEEP_AFTER_MS);
}

export function dropStory(worldId: string): void {
  waiting.delete(worldId);
  try { sessionStorage.removeItem(keyOf(worldId)); } catch { /* blocked: nothing was kept */ }
}

export function keptStory(worldId: string): KeptStory | null {
  if (worldIsViewOnly(worldId)) return null;
  try {
    const kept = JSON.parse(sessionStorage.getItem(keyOf(worldId)) ?? 'null') as Partial<KeptStory> | null;
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const story = { name: str(kept?.name), text: str(kept?.text) };
    return story.name === '' && story.text === '' ? null : story;
  } catch {
    return null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', writeDown);
  document.addEventListener('visibilitychange', () => { if (document.hidden) writeDown(); });
}

/** Test seam: the page gone without a word, as far as what waits is concerned. */
export function forgetWaitingStoriesForTests(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  waiting.clear();
}
