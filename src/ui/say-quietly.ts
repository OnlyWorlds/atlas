/**
 * A line for whoever hears the page, drawn nowhere: put in the shell's own polite live region (the guide's
 * slot, `layout/app-shell.ts`), beside the guide's note if one stands. For what the eye already sees and no
 * toast says. A new node each time, so the same words twice are said twice; gone again after a while, so
 * nobody reading the page later comes upon it.
 */

const STAYS_MS = 6000;

export function sayQuietly(text: string): void {
  const slot = document.querySelector<HTMLElement>('.atlas-guide-slot');
  if (!slot) return;
  slot.querySelector('[data-role="said-quietly"]')?.remove();
  const line = document.createElement('span');
  line.className = 'atlas-said-quietly';
  line.setAttribute('data-role', 'said-quietly');
  line.textContent = text;
  slot.appendChild(line);
  setTimeout(() => line.remove(), STAYS_MS);
}
