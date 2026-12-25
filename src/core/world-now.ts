/**
 * The world's now: the one place Atlas reads it. The rule is the standard's calendar page, by the SDK's reader: 0 is
 * what a world holds that nobody ever set, so it says nothing, and neither does anything that is no whole number.
 * Read as a date it hid every Zone that begins later and drew a now-line at 0.
 */

import { worldNow } from '@onlyworlds/sdk';

export function worldNowOf(meta: unknown): number | null {
  return worldNow(typeof meta === 'object' && meta !== null ? meta : {});
}

/** Said where somebody puts the now at 0. */
export const NOW_AT_ZERO = "The now can't stand at 0: a world with 0 there has no now set. Choose the step before or after it.";
