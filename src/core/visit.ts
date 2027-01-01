/**
 * A visit: the time somebody is at Atlas in this tab. It begins as the page opens, and ends when the page is closed or
 * when nothing was pressed or typed in it for four hours. Whatever asks for "the next time" asks here
 * (`core/find-out.ts`).
 */

export const VISIT_GAP_MS = 4 * 3_600_000;

export class Visits {
  private no = 1;
  private last: number;
  private ended = false;

  constructor(now: number) { this.last = now; }

  /** Which visit it is. Once four hours have gone by it is the next one's number, though nobody is there yet. */
  number(now: number): number {
    if (!this.ended && now - this.last >= VISIT_GAP_MS) { this.ended = true; this.no++; }
    return this.no;
  }

  /** The last visit is over, and nobody has pressed or typed anything since. */
  waiting(now: number): boolean {
    this.number(now);
    return this.ended;
  }

  /** Something was pressed or typed. */
  touch(now: number): void {
    this.number(now);
    this.last = now;
    this.ended = false;
  }
}

let visits = new Visits(Date.now());

export const visitNumber = (): number => visits.number(Date.now());
export const visitWaiting = (): boolean => visits.waiting(Date.now());

if (typeof window !== 'undefined') {
  const touched = (): void => visits.touch(Date.now());
  for (const kind of ['pointerdown', 'keydown', 'input']) window.addEventListener(kind, touched, { capture: true, passive: true });
}

/** Test seam: the page opened anew. */
export function resetVisitForTests(): void {
  visits = new Visits(Date.now());
}
