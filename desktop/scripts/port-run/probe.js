// The desktop-port job's small run (run.sh): the page asks alert(), confirm() and prompt() as Atlas
// does, and writes what each call came back with into the address the shell keeps (`shell_hash`,
// the data folder's `address`). The test build presses each dialog's OK by itself
// (OW_DESKTOP_TEST_DIALOG_PRESS). On macOS it then waits for the close gate: the gate's flush adds
// `&gate=ran`, so a Quit that ended the app without the gate leaves no such mark.
(() => {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || !window.__owShell) return; // not in the shell (a check that only compiles)
  const say = (hash) => internals.invoke('shell_hash', { hash });
  const a = alert('Saved. (port run)');
  const c = confirm('Delete it? (port run)');
  const p = prompt('Name it (port run)', 'Moppetopia');
  const r = '#probe=' + encodeURIComponent(JSON.stringify({ alert: a === undefined ? 'ok' : a, confirm: c, prompt: p }));
  window.__owShell.setLeaveFlush(async () => {
    await say(r + '&gate=ran');
    return true;
  });
  say(r);
})();
