/**
 * The world's now: the one place Atlas reads it. The rule is the standard's calendar page: 0 is what a world holds
 * that nobody ever set, so it says nothing, and neither does anything that is no whole number; the other name of the
 * setting (the wire's) is read then. Read as a date, a 0 hid every Zone that begins later and drew a now-line there.
 * The SDK has the same reader from 4.281.0 on (`worldNow`): this one goes when the pin is there.
 */
export function worldNowOf(meta: unknown): number | null {
  const m = (typeof meta === 'object' && meta !== null ? meta : {}) as Record<string, unknown>;
  const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  return whole(m.time_current) || whole(m.time_range_current) || null;
}

/** Said where somebody puts the now at 0. */
export const NOW_AT_ZERO = "The now can't stand at 0: a world with 0 there has no now set. Choose the step before or after it.";
