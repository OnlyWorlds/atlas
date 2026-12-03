/**
 * P14 with a visible window (the owner's ruling: OW_SUITE_VISIBLE=1 only): a question carries the
 * app's name. The dialog the shell shows for the page's confirm() and prompt() is read from outside
 * by UI Automation: its title is "OnlyWorlds", never the page's address; confirm is true only on
 * OK, prompt the typed text or null; a delete asked with confirm deletes only on yes. The hidden
 * half (the routing, every answer no) is round-b.spec.ts.
 *
 * Sites reached here: the page's own confirm and prompt (the shape every one of Atlas's 26
 * confirm sites and its one prompt uses), and Settings' "Forget world" (settings-world.ts, a
 * confirm Atlas asks before it forgets a folder world). The other sites are listed in the report
 * by file and line and shown by their source: each calls window.confirm / window.prompt, which the
 * shell answers in one place (desktop/src-tauri/src/dialogs.rs).
 */
import { test, expect } from 'playwright/test';
import { spawnSync } from 'node:child_process';
import { launchApp, NEEDS_VISIBLE, sleep, VISIBLE, type App } from '../lib/app';
import { pressDialog, waitDialog, win32Type } from '../lib/native-dialog';
import { freshAtlas, makeFolderWorld } from '../lib/world';

test.skip(!VISIBLE, NEEDS_VISIBLE);
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

/** Type into the prompt dialog's text field (UI Automation's ValuePattern, no keystroke). */
function typeInDialog(pid: number, text: string): boolean {
  const ps = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$cond = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, ${pid})
foreach ($w in $ae::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) {
  foreach ($e in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)))) {
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { $p.SetValue('${text.replace(/'/g, "''")}'); 'typed'; exit 0 }
  }
}
'none'`;
  if (spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.includes('typed')) return true;
  // The prompt's field is not in UI Automation's tree on this shell: set by Win32 (native-dialog.ts PS_W32).
  return win32Type(pid, text);
}

/** The page's call, started and not awaited: the dialog is modal while it waits for its answer. */
function ask(app: App, expr: string): Promise<unknown> {
  return app.page.evaluate((e) => new Function(`return (${e});`)(), expr);
}

let app: App;
test.beforeAll(async () => { app = await launchApp(); app.page.on('dialog', () => {}); await freshAtlas(app.page); });
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

test('confirm: titled OnlyWorlds; OK answers true, Cancel false', async () => {
  for (const [button, want] of [['OK', true], ['Cancel', false]] as const) {
    const answer = ask(app, `window.confirm('Delete "probe"? This cannot be undone.')`);
    // the confirm alone waits for a settled dialog and reads its Static text (gate 3's NOTE-Z)
    const d = await waitDialog(app.pid, 15000, { settled: true });
    expect(d.title).toBe('OnlyWorlds');
    expect(d.title).not.toMatch(/tauri\.localhost|http/);
    expect(d.texts.join(' ')).toContain('Delete "probe"?');
    expect(pressDialog(app.pid, button)).toBe(true);
    expect(await answer).toBe(want);
  }
});

test('prompt: titled OnlyWorlds; OK answers the typed text, Cancel null', async () => {
  let answer = ask(app, `window.prompt('New zone name', 'Old name')`);
  let d = await waitDialog(app.pid, 15000);
  expect(d.title).toBe('OnlyWorlds');
  expect(typeInDialog(app.pid, 'The Marsh')).toBe(true);
  expect(pressDialog(app.pid, 'OK')).toBe(true);
  expect(await answer).toBe('The Marsh');
  answer = ask(app, `window.prompt('New zone name', 'Old name')`);
  d = await waitDialog(app.pid, 15000);
  expect(d.title).toBe('OnlyWorlds');
  expect(pressDialog(app.pid, 'Cancel')).toBe(true);
  expect(await answer).toBeNull();
});

test('Forget world (settings-world.ts): titled OnlyWorlds; Cancel keeps the world, OK forgets it', async () => {
  const { worldId } = await makeFolderWorld(app.page, 'Asked World');
  const inList = () => app.page.evaluate((id) => (window as any).__atlasTestApi.getState().registry.worlds.some((w: any) => w.id === id), worldId);
  for (const [button, kept] of [['Cancel', true], ['OK', false]] as const) {
    await app.page.evaluate((id) => { location.hash = `#/w/${id}/settings/world`; }, worldId);
    await app.page.locator('[data-action="delete-world"]').click({ noWaitAfter: true, timeout: 20000 }).catch(() => {});
    const d = await waitDialog(app.pid, 15000);
    expect(d.title).toBe('OnlyWorlds');
    expect(pressDialog(app.pid, button)).toBe(true);
    await sleep(1500);
    expect(await inList(), button).toBe(kept);
  }
});
