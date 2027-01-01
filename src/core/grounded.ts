/**
 * Is Atlas SET UP? It used to mean "has a home folder" (the atlas
 * root), and every first-launch surface asked `!atlasRoot`. Since a world
 * folder can be opened in place on a first visit, a user can have worlds and
 * no home folder; they must then get the sidebar and the world list, not the
 * landing splash again. Grounded = a home folder, or any world of the user's
 * own (the tour's sandbox does not count, nor a world only read from memory).
 */

import { getState } from './state';
import { hasHeldSeats } from './held-seats';

export function isAtlasGrounded(state = getState()): boolean {
  // A seat a link left held counts too: on a
  // fresh browser the worlds list, with its Download, is the landing.
  return !!state.atlasRoot || state.registry.worlds.some(w => !w.demo && w.where !== 'memory') || hasHeldSeats(state.registry);
}
