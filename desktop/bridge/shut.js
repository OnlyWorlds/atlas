/*
 * The shell's own script in every frame of a tool's view, before the tool's code runs: three things
 * that no line of the page's policy governs.
 * - WebRTC sends datagrams to any address it is given, so it is taken off;
 * - a navigation off the tool's page is refused by the shell, but by then the browser has opened a
 *   connection to its address (a look-up of its name included). Refused here, it opens none;
 * - `window.close()` would end the view's window and leave its tab on with nothing there: it does nothing.
 * The shell answers every request itself all the same (`own_rules`, tools.rs), and finds a view whose
 * window is gone at its tab's next press (`give_up_closed`): this is neither of those walls.
 */
(() => {
  'use strict';
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[name];
  Object.defineProperty(window, 'close', { value: function close() {}, writable: false, configurable: false, enumerable: true });
  // the tool's own origin, written here by the shell
  const home = '__OW_TOOL_ORIGIN__/';
  if (window.navigation) navigation.addEventListener('navigate', (e) => { if (!e.destination.url.startsWith(home)) e.preventDefault(); });
})();
