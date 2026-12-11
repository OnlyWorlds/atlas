// The desktop-port job's small run (run.sh): the page asks alert(), confirm() and prompt() as Atlas
// does, and writes what each call came back with into the address the shell keeps (`shell_hash`,
// the data folder's `address`). The test build presses each dialog's OK by itself
// (OW_DESKTOP_TEST_DIALOG_PRESS). Then `&ready=click`: in the run that clicks
// (OW_DESKTOP_TEST_LEAVE_CLICK), the click asks for a reload while a world would be landing (a
// `beforeunload` that asks, as Atlas's does); the shell's leave dialog is pressed Reload, and the
// page loaded again writes `&left=reload`. On macOS it then waits for the close gate: the gate's
// flush adds `&gate=ran`, so a quit that ended the app without the gate leaves no such mark (and
// `&gate=unsaved` while the test build holds an unsaved change).
(() => {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || !window.__owShell) return; // not in the shell (a check that only compiles)
  const say = (hash) => internals.invoke('shell_hash', { hash });
  // window.name lives on through a reload of the same window
  const MARK = 'ow-port-run:';
  const again = window.name.startsWith(MARK);
  let r;
  if (again) {
    r = window.name.slice(MARK.length) + '&left=reload';
  } else {
    const a = alert('Saved. (port run)');
    const c = confirm('Delete it? (port run)');
    const p = prompt('Name it (port run)', 'Moppetopia');
    r = '#probe=' + encodeURIComponent(JSON.stringify({ alert: a === undefined ? 'ok' : a, confirm: c, prompt: p }));
    // what the app's origin is given here (read, not checked): Atlas calls crypto.randomUUID() as
    // its modules load, and the web gives it only to a secure context
    r += '&secure=' + window.isSecureContext + '&uuid=' + typeof (window.crypto && crypto.randomUUID) + '&idb=' + typeof window.indexedDB;
    const first = r;
    document.addEventListener('click', () => {
      window.name = MARK + first;
      window.addEventListener('beforeunload', (e) => {
        e.preventDefault();
        e.returnValue = '';
      });
      location.reload();
    }, { once: true });
  }
  // an unsaved change the test build holds (OW_DESKTOP_TEST_UNSAVED): the flush fails, as Atlas's
  // does when a write did not land, and says so with `&gate=unsaved`
  window.__owShell.setLeaveFlush(async () => {
    if (window.__owPortRunUnsaved) {
      await say(r + '&gate=unsaved');
      return false;
    }
    await say(r + '&gate=ran');
    return true;
  });
  say(again ? r : r + '&ready=click');
})();
