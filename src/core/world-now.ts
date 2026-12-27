/**
 * The world's now, by the SDK's reader (`worldNow`, the standard's calendar page): 0 is what a world holds that nobody
 * ever set, so it says nothing. Read as a date, a 0 hid every Zone that begins later and drew a now-line there.
 */
import { worldNow } from '@onlyworlds/sdk';

/** Null too where no world is open: the SDK's reader takes an object and refuses anything else. */
export function worldNowOf(meta: unknown): number | null {
  return typeof meta === 'object' && meta !== null ? worldNow(meta) : null;
}

/** Said where somebody puts the now at 0. */
export const NOW_AT_ZERO = "The now can't stand at 0: a world with 0 there has no now set. Choose the step before or after it.";
