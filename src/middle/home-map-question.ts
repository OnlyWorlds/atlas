/**
 * "Where is it all?" on Home: what follows a world's first three. It stands inside the whole line of a three and of a
 * five, above what that says, as two doors of one size (as the first screen's, `home-three-doors.ts`): draw its map,
 * or bring a picture. The rule is `core/map-question.ts`; what the doors do is `ui/first-map.ts`.
 *
 * It takes no focus and moves nothing already drawn: where a linked world is read only after the whole line stood, it
 * waits for Home's next opening.
 */
import { ELEMENT_TYPE_COLORS } from '../core/constants';
import { mapQuestion } from '../core/map-question';
import { linesOf, noteStrandLine } from '../core/strand-lines';
import { strandWhole } from '../core/strand-journey';
import type { WorldMap } from '../core/types';
import { worldWasRead } from '../sync/sync-attach';
import { bringPicture, choosePicture, drawItsMap } from '../ui/first-map';
import { showProblem } from '../ui/problem-fixes';
import { toastManager } from '../ui/toast-manager';
import { gridActsIn } from './home-grow';
import { act, quietPanel, redrawAfter, type StrandPanelOptions } from './home-strand-acts';
import { flying, memory, strandContext, type StrandContext } from './home-strand-model';

const DRAW_URL = 'https://draw.onlyworlds.com';
/** "Later", in this browser's record of the strand's lines (`core/strand-lines.ts`). */
const LATER = 'whole:map';

/** The world whose whole line this visit to Home drew before the world was read. */
let tooEarly: string | null = null;
/** Why the last picture made nothing. */
let refused: { worldId: string; text: string } | null = null;

/** Home opened: the question may stand again. */
export function resetMapQuestion(): void {
  tooEarly = null;
  refused = null;
}

/** The question as it stands on this draw: the one empty Map to go on with, or none yet; null where nothing is asked. */
export function mapQuestionOf(c: StrandContext): { map: WorldMap | null } | null {
  const whole = strandWhole(c.strand);
  const wasRead = worldWasRead(c.worldId);
  if (whole && !wasRead) tooEarly = c.worldId;
  if (tooEarly === c.worldId) return null;
  return mapQuestion({ whole, wasRead, mayAct: gridActsIn(c.worldId), later: linesOf(c.entry).hidden.includes(LATER), elements: c.all });
}

/** One press at a time in the panel, every act held while it writes; the question is asked again of the world as it is now. */
async function press(worldId: string, back: string, redraw: () => void, run: (map: WorldMap | null) => Promise<string | null>): Promise<void> {
  if (flying(worldId)) return;
  const now = strandContext(worldId);
  const asked = now && mapQuestionOf(now);
  if (!asked) { redraw(); return; }
  const key = `${worldId}\u0000map`;
  memory.inFlight.add(key);
  refused = null;
  quietPanel();
  const again = redrawAfter(redraw);
  try {
    const why = await run(asked.map);
    refused = why ? { worldId, text: why } : null;
  } catch (err) {
    showProblem(err, { doing: 'making the map', toasts: toastManager });
  } finally {
    memory.inFlight.delete(key);
    memory.askFocus = { worldId, key: back };
    again();
  }
}

/** The first door: also what "Create a map" in the Location's menu does while the question stands. */
export const pressDrawMap = (worldId: string, redraw: () => void, back = 'whole:draw'): Promise<void> =>
  press(worldId, back, redraw, async map => { await drawItsMap(worldId, map); return null; });

function door(key: string, icon: string, title: string, under: string, run: () => void): HTMLElement {
  const b = act('', key, run, 'atlas-home-door');
  b.style.setProperty('--type-color', ELEMENT_TYPE_COLORS.map);
  b.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span><span class="atlas-home-door-words"><span class="atlas-home-door-title">${title}</span> <span class="atlas-home-door-under">${under}</span></span>`;
  return b;
}

/** The question, or null where the whole line stands alone. */
export function buildMapQuestion(c: StrandContext, opts: StrandPanelOptions): HTMLElement | null {
  if (!mapQuestionOf(c)) return null;
  const { worldId } = c;
  const wrap = document.createElement('div');
  wrap.className = 'atlas-home-doors is-map';
  wrap.setAttribute('data-role', 'map-question');
  wrap.setAttribute('role', 'group');
  const h = document.createElement('h3');
  h.className = 'atlas-home-doors-title';
  h.id = 'atlas-home-map-question';
  h.textContent = 'Where is it all?';
  wrap.setAttribute('aria-labelledby', h.id);
  const list = document.createElement('div');
  list.className = 'atlas-home-doors-list';
  list.append(
    door('whole:draw', 'gesture', 'Draw its map', 'With a finger or the mouse. A shore is enough.', () => { void pressDrawMap(worldId, opts.redraw); }),
    door('whole:picture', 'image', 'Bring a picture', 'A map you have, as a photo or a file.', () => {
      choosePicture(file => { void press(worldId, 'whole:picture', opts.redraw, map => bringPicture(worldId, map, file)); });
    }),
  );
  wrap.append(h, list);
  if (refused?.worldId === worldId) {
    const why = document.createElement('p');
    why.className = 'atlas-home-map-refused';
    why.setAttribute('data-role', 'map-question-refused');
    why.setAttribute('role', 'alert');
    why.textContent = refused.text;
    wrap.appendChild(why);
  }
  const under = document.createElement('div');
  under.className = 'atlas-home-map-under';
  const paper = document.createElement('p');
  const draw = document.createElement('a');
  draw.className = 'atlas-link-inline';
  draw.href = DRAW_URL;
  draw.target = '_blank';
  draw.rel = 'noopener';
  draw.textContent = 'Draw';
  paper.append('Drawn on paper? ', draw, ' makes a new world out of a photo of it.');
  under.append(act('Later', 'whole:later', () => {
    noteStrandLine(worldId, 'hidden', LATER);
    opts.redraw();
    // Its place is gone: the focus goes to the line it stood in.
    document.querySelector<HTMLElement>('[data-role="strand-whole"]')?.focus({ preventScroll: true });
  }, 'atlas-btn-link'), paper);
  wrap.appendChild(under);
  return wrap;
}
