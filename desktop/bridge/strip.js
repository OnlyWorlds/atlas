/*
 * One road to the disk, in every frame and every window of the app (§2b; the
 * owner's ruling on SHOULD-6): WebView2's own File System Access roads are
 * taken off before any page script runs. In the main window's main frame the
 * adapter (adapter.js) then puts the shell's own two pickers back; anywhere
 * else none is left. Installed for all frames (Tauri's
 * initialization_script_for_all_frames); measured on the second machine, it
 * runs in an about:blank or srcdoc frame the page makes before the page can
 * reach that frame.
 */
(function strip(w) {
  'use strict';
  // the main frame of the main window: the adapter's own pickers stay
  try { if (w.__owShell) return; } catch (_) { return; }
  const take = (obj, key) => {
    if (!obj) return;
    try { delete obj[key]; } catch (_) { /* */ }
    try { if (key in obj) Object.defineProperty(obj, key, { value: undefined, configurable: true, writable: false }); } catch (_) { /* */ }
  };
  try {
    for (const k of ['showOpenFilePicker', 'showDirectoryPicker', 'showSaveFilePicker']) {
      take(w.Window && w.Window.prototype, k);
      take(w, k);
    }
    if (w.DataTransferItem) take(w.DataTransferItem.prototype, 'getAsFileSystemHandle');
  } catch (_) { /* a frame that is not ours to reach */ }
})(window);
