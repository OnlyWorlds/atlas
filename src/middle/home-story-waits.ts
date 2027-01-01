/**
 * What the strand's panel says of what somebody typed in it, read off the panel as it was just drawn (Atlas 1.169.0), so
 * that neither sentence can be false where it stands:
 *
 *   - A story written here and not created is never out of sight without a word. Whatever drew something else in the
 *     place of its card (somebody else's story in the slot, one picked from the world, the Character asked first, a
 *     reload over a filled box), its cell says that it waits, and one press draws the card with it again.
 *   - "What you typed is still here." stands only beside a card that holds it.
 */
import { STORY_COPY, STORY_GO_ON, STORY_WAITS, threeSlot } from '../core/strand-ties';
import { TYPED_KEPT } from '../ui/strand-write';
import { toastManager } from '../ui/toast-manager';
import { act, type StrandPanelOptions } from './home-strand-acts';
import { askSlot, caretKey, flying, holdsStory, keepThreeDraft, memory, putSecondAway, threeDraftOf, type StrandContext } from './home-strand-model';
import { isKeeper } from './home-three-acts';

/** The key of its press, where the focus goes when a press was refused and its card is gone. */
export const GO_ON_KEY = 'story:go-on';

/** The story's card again, with its text: over a filled box as its Use another opens it. */
function goOn(c: StrandContext, opts: StrandPanelOptions): void {
  memory.said = null;
  memory.ask = null;
  memory.opened = null;
  keepThreeDraft(c.worldId, 'opener', { pick: null, pickTicks: {}, pickWho: {} });
  const filled = threeSlot(c.strand, 'opener');
  putSecondAway(c.worldId);
  if (filled) memory.another = { worldId: c.worldId, slot: 'opener', id: filled.id };
  else askSlot(c.worldId, 'opener');
  memory.askFocus = { worldId: c.worldId, key: caretKey('opener') };
  opts.redraw();
}

/** Call it on the panel once its cells are in it. */
export function sayWhatWaits(section: HTMLElement, c: StrandContext, opts: StrandPanelOptions): void {
  const { worldId } = c;
  const said = memory.said?.worldId === worldId ? memory.said : null;
  const still = !!said?.typed && [...section.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-mode="make"][data-card-slot="${said.typed}"] [data-field]`)].some(f => f.value !== '');
  section.querySelector('[data-role="strand-say"]')!.textContent = said ? `${said.text}${still ? ` ${TYPED_KEPT}` : ''}` : '';
  // While a write runs its story may stand in the box already, and is let go of right after.
  if (flying(worldId) || !holdsStory(worldId, 'opener') || section.querySelector('[data-card-slot="opener"] [data-field="text"]')) return;
  const p = document.createElement('p');
  p.className = 'atlas-home-strand-waits';
  p.setAttribute('data-role', 'strand-story-waits');
  p.append(STORY_WAITS);
  // Who may no longer choose the strand has no card to go back to, and takes the text along.
  p.append(' ', isKeeper(c)
    ? act(STORY_GO_ON, GO_ON_KEY, () => goOn(c, opts), 'atlas-btn-link')
    : act(STORY_COPY, 'story:copy', () => {
      navigator.clipboard.writeText(threeDraftOf(worldId, 'opener').values.text)
        .then(() => toastManager.info('Copied'), () => toastManager.error('The browser did not let Atlas copy it. Try again.'));
    }, 'atlas-btn-link'));
  const cell = section.querySelector<HTMLElement>('[data-slot="opener"], [data-slot="narrative"]');
  if (cell) {
    cell.classList.remove('is-empty');
    cell.removeAttribute('aria-hidden');
    cell.appendChild(p);
  } else (section.querySelector('[data-role="strand-doors"]') ?? section.querySelector('[data-role="strand-say"]')!.previousElementSibling ?? section.firstElementChild!).after(p);
}
