/**
 * "Where is it all?" on Home: what follows a world's first three. It stands inside the whole line of a three and of a
 * five, above what that says, as two doors of one size (as the first screen's, `home-three-doors.ts`): draw its map,
 * or bring a picture. The rule is `core/map-question.ts`; what the doors do is `ui/first-map.ts`.
 *
 * It takes no focus and moves nothing already drawn: where a linked world is read only after the whole line stood, it
 * waits for Home's next opening.
 */
import { ELEMENT_TYPE_COLORS } from '../core/constants';
import { mapQuestion, mayBeginMap } from '../core/map-question';
import { linesOf, noteStrandLine } from '../core/strand-lines';
import { strandWhole } from '../core/strand-journey';
import type { Element, WorldMap } from '../core/types';
import { worldWasRead } from '../sync/sync-attach';
import { bringPicture, choosePicture, drawItsMap, showShapeInHand } from '../ui/first-map';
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

/** The question as it stands on this draw, with the empty Maps there are; null where nothing is asked. */
export function mapQuestionOf(c: StrandContext): { maps: WorldMap[] } | null {
  const whole = strandWhole(c.strand);
  const wasRead = worldWasRead(c.worldId);
  if (whole && !wasRead) tooEarly = c.worldId;
  if (tooEarly === c.worldId) return null;
  return mapQuestion({ whole, wasRead, mayAct: gridActsIn(c.worldId), later: linesOf(c.entry).hidden.includes(LATER), elements: c.all });
}

/** May this person begin the world's first map now? The line over the Location's box and its ⋯ ask it at any time, the strand whole or not. */
export const mapMayBegin = (c: StrandContext): boolean => gridActsIn(c.worldId) && mayBeginMap(c.all) !== null && !mapNotReadYet(c);

/** A linked world not read in this window, and no Map in this copy: one made elsewhere may be on its way, so nothing is said of a map yet. */
export const mapNotReadYet = (c: StrandContext): boolean => !worldWasRead(c.worldId) && mayBeginMap(c.all)?.maps.length === 0;

/** One press at a time in the panel, every act held while it writes; whether there is anything to begin is asked again now. */
async function press(worldId: string, back: string, redraw: () => void, run: () => Promise<string | null>): Promise<void> {
  if (flying(worldId)) return;
  const now = strandContext(worldId);
  if (!now || !mapMayBegin(now)) { redraw(); return; }
  const key = `${worldId}\u0000map`;
  memory.inFlight.add(key);
  refused = null;
  memory.said = null;
  quietPanel();
  const again = redrawAfter(redraw);
  try {
    const why = await run();
    // Said under the doors, or where none stand on the panel's own line.
    if (why && !mapQuestionOf(strandContext(worldId) ?? now)) memory.said = { worldId, text: why };
    else refused = why ? { worldId, text: why } : null;
  } catch (err) {
    showProblem(err, { doing: 'making the map', toasts: toastManager });
  } finally {
    memory.inFlight.delete(key);
    memory.askFocus = { worldId, key: back };
    again();
  }
}

/**
 * Draw its map: the first door, and the first link of the Location's line and ⋯. `back`: the control the focus comes
 * back to. `of`: the Location it is begun from; `unsaid`, where the door asks for all of it: a first shore round an inn
 * is no inn, so nothing offers that, but a shore somebody names as their Location is it, and isn't asked about.
 */
export function pressDrawMap(worldId: string, redraw: () => void, back: string, of?: { id: string; unsaid?: true }): void {
  void press(worldId, back, redraw, async () => { await drawItsMap(worldId, of); return null; });
}

/** Bring a picture: the second. A shape drawn and not kept is shown first, before anything is chosen: the picture would take its map. */
export function pressBringPicture(worldId: string, redraw: () => void, back: string): void {
  if (flying(worldId) || showShapeInHand(worldId)) return;
  choosePicture(file => { void press(worldId, back, redraw, () => bringPicture(worldId, file)); });
}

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
  const later = act('Later', 'whole:later', () => {
    noteStrandLine(worldId, 'hidden', LATER);
    opts.redraw();
    // Its place is gone: the focus goes to the line it stood in.
    document.querySelector<HTMLElement>('[data-role="strand-whole"]')?.focus({ preventScroll: true });
  }, 'atlas-btn-link');
  const list = document.createElement('div');
  list.className = 'atlas-home-doors-list';
  list.append(
    door('whole:draw', 'gesture', 'Draw its map', 'With a finger or the mouse. A shore is enough.', () => pressDrawMap(worldId, opts.redraw, 'whole:draw', c.strand.location ? { id: c.strand.location.id, unsaid: true } : undefined)),
    door('whole:picture', 'image', 'Bring a picture', 'A map you have, as a photo or a file.', () => pressBringPicture(worldId, opts.redraw, 'whole:picture')),
  );
  // The way out at the head, where one looks for it.
  const head = document.createElement('div');
  head.className = 'atlas-home-map-head';
  head.append(h, later);
  wrap.append(head, list);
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
  paper.append('Want to fly over it? In ', draw, ' you draw by hand or from a photo, and see the land from the air. It comes as a new world, or into one you have on onlyworlds.com.');
  under.append(paper);
  wrap.appendChild(under);
  return wrap;
}
