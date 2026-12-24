/**
 * One name on a new world's first page (1.129.0): under Home's first question, a field for one person's
 * name and a press. The name becomes a Character, its page opens, and the guide's line there speaks of a
 * Location. The story's card stays the first of the two; the line is gone once the world holds anything.
 *
 * It holds Home's redraws while the focus is in it, as the strand's cards do, and keeps what was typed
 * per world in memory, so a redraw while the focus is elsewhere gives it back.
 */

import { showProblem } from '../ui/problem-fixes';
import { toastManager } from '../ui/toast-manager';
import { makeFromSquare } from '../ui/home-grid-make';
import { holdWhileFocused } from './home-strand-card';

const typed = new Map<string, string>();

export function buildOnePerson(worldId: string): HTMLElement {
  const form = document.createElement('form');
  form.className = 'atlas-home-one';
  form.noValidate = true;
  form.setAttribute('data-role', 'home-one-person');
  const letGo = holdWhileFocused(form, worldId);
  const label = document.createElement('label');
  label.className = 'atlas-home-one-label';
  label.htmlFor = 'atlas-home-one-name';
  label.textContent = 'Or start with somebody\'s name';
  const name = document.createElement('input');
  name.type = 'text';
  name.id = 'atlas-home-one-name';
  name.className = 'atlas-input';
  name.placeholder = 'A name';
  name.autocomplete = 'off';
  name.value = typed.get(worldId) ?? '';
  name.setAttribute('data-strand-key', 'one:name');
  name.addEventListener('input', () => typed.set(worldId, name.value));
  const make = document.createElement('button');
  make.type = 'submit';
  make.className = 'atlas-btn-ghost';
  make.setAttribute('data-action', 'one-person');
  make.setAttribute('data-strand-key', 'one:make');
  make.textContent = 'Create';
  const note = document.createElement('p');
  note.className = 'atlas-home-one-note';
  note.setAttribute('role', 'status');
  form.append(label, name, make, note);
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (make.disabled) return;
    const n = name.value.trim();
    if (!n) { note.textContent = 'Type a name first'; name.focus(); return; }
    note.textContent = '';
    make.disabled = true;
    letGo();
    void makeFromSquare('character', n, null, { open: true })
      .then(made => { if (made) typed.delete(worldId); })
      .catch(err => showProblem(err, { doing: 'making the element', toasts: toastManager }))
      .finally(() => { make.disabled = false; });
  });
  return form;
}
