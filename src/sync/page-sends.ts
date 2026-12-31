/**
 * The one way a page's text goes up (DESIGN_SHARING.md #74). An engine, and Make online, hold OnlyWorlds' client only
 * wrapped in this, so every update of a page, whoever sends it, is noted on the page's file before it goes: where no
 * answer comes, the text is known again. An answer that says it wasn't taken takes the note back; one that says it was
 * is followed by a stamp, which does. A create needs none: a new page has no copy on OnlyWorlds that both began from, and
 * one whose answer was lost meets its own id (conv. 192).
 */
import type { FolderStore } from '../store/folder-store';
import { storyOf, sumOf } from '../core/page-base';
import { isPageNarrative } from '../core/sharing';
import type { Element, ElementType } from '../core/types';
import { isMoved, preconditionCurrent, type ServedElement } from './change-seq';
import { isOwProposed } from './proposals';

type Update = (type: ElementType, id: string, body: Record<string, unknown>, opts?: { ifMatch?: number }) => Promise<ServedElement>;
interface Client { updateElement: Update; getElement(type: ElementType, id: string): Promise<ServedElement | null> }

/** Answered, by OnlyWorlds or the host before it, that a write was not taken: a 4xx but for a timeout, or a proposal. A broken line and a 5xx say nothing. */
function wasNotTaken(err: unknown): boolean {
  if (isOwProposed(err)) return true;
  if (!(err instanceof Error)) return false;
  const status = (err as Error & { status?: unknown }).status ?? Number(/api error (\d{3})/i.exec(err.message)?.[1]);
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
}

export function notingSends<C extends Client>(client: C, folder: Pick<FolderStore, 'noteSent' | 'forgetSent'>): C {
  const updateElement: Update = async (type, id, body, opts) => {
    const story = storyOf(body);
    const noted = isPageNarrative({ ...body, type } as Element) && await folder.noteSent(id, story);
    try {
      return await client.updateElement(type, id, body, ...(opts ? [opts] : []));
    } catch (err) {
      if (!noted || !wasNotTaken(err)) throw err;
      // A line can send one push twice: the first lands, and the second is refused over it, by the very text sent.
      if (isMoved(err)) {
        const live = preconditionCurrent(err) ?? await client.getElement(type, id).catch(() => undefined);
        if (live === undefined || (live && sumOf(storyOf(live)) === sumOf(story))) throw err;
        if (live) (err as Error & { current?: unknown }).current = live;
      }
      // A note that can't be taken back stays, and asks.
      await folder.forgetSent(id, story).catch(() => undefined);
      throw err;
    }
  };
  return new Proxy(client, {
    get(of, key) {
      if (key === 'updateElement') return updateElement;
      const value = Reflect.get(of, key, of) as unknown;
      return typeof value === 'function' ? value.bind(of) as unknown : value;
    },
  });
}
