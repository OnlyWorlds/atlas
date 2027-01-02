/**
 * The drawing strip and, once a shape is there, the question of its name (DESIGN_ZONES.md §2.5): two faces of one
 * element in the map's one spot for words (`map-bar-slot.ts`), so there are never two bars.
 *
 * Two sets of words, told by what was last pressed with (`core/last-pointer.ts`), never by the window's width: a
 * finger gets one row with no key names, no count and no degrees; a mouse the whole strip. `stripOf` is that rule,
 * pure. The strip is built once and its parts are shown and hidden, so nothing is swapped under a press.
 */
import { inText } from '../../core/bidi';
import { markEscapeOwned } from '../../core/escape-mark';
import { LEAST, type DrawMode } from './zone-stroke';

export interface StripFacts {
  finger: boolean;
  mode: DrawMode;
  /** Points in hand. */
  count: number;
  trace: boolean;
  /** The empty map says how itself: once is enough. */
  invited?: boolean;
}

export interface StripParts {
  /** The first words: what to do, for a finger. Empty for a mouse. */
  lead: string;
  count: string | null;
  hint: 'snap' | 'trace' | null;
  /** The Trace switch and the names of the keys: a mouse's. */
  trace: boolean;
  keys: boolean;
  undo: boolean;
  /** The press that asks the name; null: not drawn. */
  done: { label: string; ready: boolean } | null;
}

export function stripOf(f: StripFacts): StripParts {
  const ready = f.count >= LEAST[f.mode];
  if (f.finger) {
    return { lead: 'Draw with your finger', count: null, hint: null, trace: false, keys: false, undo: f.count > 0, done: ready ? { label: 'Done', ready } : null };
  }
  return {
    // The switch beside it says which shape; nothing is counted before there is anything.
    lead: '', count: f.count > 0 ? String(f.count) : null, hint: f.invited ? null : f.trace ? 'trace' : 'snap', trace: true, keys: true,
    undo: f.count > 0, done: { label: 'Finish', ready },
  };
}

export const CUT_WORDS = 'Part of that lay outside the map.';

export interface DrawingOverlayHandlers {
  /** The last stroke or point, from the strip and from the question. */
  onUndo: () => void;
  /** Done, or Finish: the name is asked. */
  onDone: () => void;
  onCancel: () => void;
  onTrace: (on: boolean) => void;
  onMode: (mode: DrawMode) => void;
  onKeep: () => void;
  /** It is the Location its map was begun from: kept under its name. */
  onItIs: () => void;
  onAgain: () => void;
  onMore: () => void;
  /** The strip again, the shape in hand. */
  onClose: () => void;
}

/** What the empty field suggests one may have drawn. Kept with nothing typed, a shape takes its numbered name (`defaultName`). */
const SUGGESTS: Record<DrawMode, string> = { polygon: 'an island, a wood, a kingdom', line: 'a road, a river, a border' };

export interface DrawingOverlayRefs {
  root: HTMLDivElement;
  field: HTMLInputElement;
  /** Draw the strip, or with `asking` the question. */
  update(f: StripFacts, asking: boolean): void;
  /** A line under it, or none. */
  say(words: string): void;
  /** "Keep it as Roggeplaat", one press over the question; null for none. */
  itIs(name: string | null): void;
  /** While a Keep writes: nothing on it can be pressed. */
  hold(on: boolean): void;
}

const icon = (name: string): string => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

export function buildDrawingOverlay(handlers: DrawingOverlayHandlers): DrawingOverlayRefs {
  const root = document.createElement('div');
  root.className = 'atlas-zone-draft-overlay';
  root.setAttribute('data-zone-draft-overlay', '');
  root.innerHTML = `
    <div class="atlas-zone-draft-row" data-face="draw">
      <span class="atlas-zone-draft-mode" data-part="lead"></span>
      <span class="atlas-zone-draft-count" data-part="count"><span class="atlas-zone-draft-count-num">0</span> markers</span>
      <span class="atlas-zone-draft-shapes" role="group" aria-label="Shape">
        <button type="button" class="atlas-zone-draft-btn" data-action="shape-polygon">Area</button>
        <button type="button" class="atlas-zone-draft-btn" data-action="shape-line">Line</button>
      </span>
      <button type="button" class="atlas-zone-draft-btn" data-action="trace" aria-pressed="false" title="Drag on the map to trace a stretch; it keeps the few points that carry its shape. Clicks still place single points.">${icon('gesture')}Trace</button>
      <span class="atlas-zone-draft-hint" data-part="hint"></span>
      <span class="atlas-zone-draft-spacer"></span>
      <span class="atlas-zone-draft-keys" data-part="keys"><kbd>Enter</kbd> finish · <kbd>Esc</kbd> cancel</span>
      <button type="button" class="atlas-zone-draft-btn" data-action="undo" aria-label="Undo" title="Undo">${icon('undo')}<span data-part="undo">Undo</span></button>
      <button type="button" class="atlas-zone-draft-btn atlas-zone-draft-btn-primary" data-action="finish">${icon('check')}<span data-part="done"></span></button>
      <button type="button" class="atlas-zone-draft-btn atlas-zone-draft-btn-secondary" data-action="cancel" aria-label="Cancel" title="Cancel">${icon('close')}<span data-part="cancel">Cancel</span></button>
    </div>
    <form class="atlas-zone-draft-row" data-face="ask" role="group" aria-labelledby="zone-draft-ask" novalidate>
      <button type="button" class="atlas-zone-draft-btn atlas-zone-draft-is" data-action="it-is" hidden></button>
      <label class="atlas-zone-draft-ask" id="zone-draft-ask" for="zone-draft-name">What is this?</label>
      <input type="text" id="zone-draft-name" class="atlas-input" data-role="zone-draft-name" autocomplete="off" enterkeyhint="done" />
      <span class="atlas-zone-draft-ask-acts">
        <button type="button" class="atlas-zone-draft-btn" data-action="ask-undo">Undo</button>
        <button type="submit" class="atlas-zone-draft-btn atlas-zone-draft-btn-primary" data-action="keep">Keep</button>
        <button type="button" class="atlas-zone-draft-btn" data-action="again">Again</button>
        <button type="button" class="atlas-zone-draft-btn" data-action="more">More</button>
      </span>
    </form>
    <p class="atlas-zone-draft-say" role="status"></p>
  `;
  const get = <T extends HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
  const part = (name: string): HTMLElement => get(`[data-part="${name}"]`);
  const btn = (action: string): HTMLButtonElement => get<HTMLButtonElement>(`[data-action="${action}"]`);
  const faces = { draw: get('[data-face="draw"]'), ask: get('[data-face="ask"]') };
  const field = get<HTMLInputElement>('[data-role="zone-draft-name"]');
  const said = get('.atlas-zone-draft-say');
  let held = false;

  const on = (action: string, run: () => void): void => btn(action).addEventListener('click', run);
  on('undo', handlers.onUndo);
  on('ask-undo', handlers.onUndo);
  on('finish', handlers.onDone);
  on('cancel', handlers.onCancel);
  on('shape-polygon', () => handlers.onMode('polygon'));
  on('shape-line', () => handlers.onMode('line'));
  on('trace', () => handlers.onTrace(btn('trace').getAttribute('aria-pressed') !== 'true'));
  on('again', handlers.onAgain);
  on('more', handlers.onMore);
  on('it-is', () => { if (!held) handlers.onItIs(); });
  faces.ask.addEventListener('submit', e => { e.preventDefault(); if (!held) handlers.onKeep(); });
  field.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    // The field's own: it lets the caret go, and neither the shape nor the drawer hears of it. With nothing typed there
    // is nothing to go back to: the question closes with it, and the next Escape is the drawing's.
    e.preventDefault();
    markEscapeOwned(e);
    field.blur();
    if (!held && field.value.trim() === '') handlers.onClose();
  });

  const HINTS = {
    snap: '<span title="Hold shift while clicking to snap the new marker to a 45° axis from the previous marker; chain four shift-clicks for a perfect rectangle">Hold <kbd>Shift</kbd> to snap to 45° axis</span>',
    trace: 'Hold and move to draw · the wheel zooms',
  };
  let hint: string | null = null;

  function update(f: StripFacts, asking: boolean): void {
    const s = stripOf(f);
    root.classList.toggle('is-finger', f.finger);
    root.classList.toggle('is-asking', asking);
    faces.draw.hidden = asking;
    faces.ask.hidden = !asking;
    field.placeholder = SUGGESTS[f.mode];
    part('lead').textContent = s.lead;
    part('lead').hidden = s.lead === '';
    part('count').hidden = s.count === null;
    get('.atlas-zone-draft-count-num').textContent = s.count ?? '';
    part('hint').hidden = s.hint === null;
    if (s.hint && s.hint !== hint) part('hint').innerHTML = HINTS[s.hint];
    hint = s.hint ?? hint;
    part('keys').hidden = !s.keys;
    // A finger's strip says Undo in a word and Cancel by its sign; a mouse's the other way about, as it always has.
    part('cancel').hidden = f.finger;
    part('undo').hidden = !f.finger;
    btn('trace').hidden = !s.trace;
    btn('trace').setAttribute('aria-pressed', String(f.trace));
    btn('trace').classList.toggle('is-active', f.trace);
    for (const mode of ['polygon', 'line'] as const) {
      const b = btn(`shape-${mode}`);
      b.setAttribute('aria-pressed', String(f.mode === mode));
      b.classList.toggle('is-active', f.mode === mode);
    }
    btn('undo').disabled = !s.undo;
    const done = btn('finish');
    done.hidden = s.done === null;
    done.disabled = !s.done?.ready;
    done.title = s.done?.ready ? 'Finish drawing' : `Need at least ${LEAST[f.mode]} markers`;
    part('done').textContent = s.done?.label ?? '';
    root.classList.toggle('has-done', f.finger && s.done !== null);
  }

  function hold(yes: boolean): void {
    held = yes;
    root.setAttribute('aria-busy', String(yes));
    field.readOnly = yes;
    for (const b of faces.ask.querySelectorAll('button')) b.disabled = yes;
  }

  /** Lit is the press that would be the right one now: with nothing typed the one that has a name already, from the first letter on Keep. */
  function light(): void {
    const is = !btn('it-is').hidden && field.value.trim() === '';
    btn('it-is').classList.toggle('atlas-zone-draft-btn-primary', is);
    btn('keep').classList.toggle('atlas-zone-draft-btn-primary', !is);
  }
  field.addEventListener('input', light);

  function itIs(name: string | null): void {
    const b = btn('it-is');
    b.hidden = name === null;
    const words = document.createElement('span');
    words.textContent = name === null ? '' : `Keep it as ${inText(name)}`;
    b.replaceChildren(words);
    light();
  }

  return { root, field, update, itIs, say: words => { if (said.textContent !== words) said.textContent = words; }, hold };
}
