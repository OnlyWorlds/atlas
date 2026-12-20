/**
 * The `test` the specs a browser without the folder picker runs (`@firefox`, `@private`) import,
 * so the same specs run in WebKit, the engine of Safari.
 *
 * Playwright's WebKit holds the origin private file system (where Atlas keeps a browser world)
 * on macOS only, and only in a persistent profile: an ephemeral context is a private window,
 * whose `getDirectory()` answers UnknownError (measured; Windows and Linux builds have no
 * `navigator.storage` at all). So the `webkit` project gives each test a fresh profile of its
 * own; `webkit-private` keeps the ephemeral context on purpose. Chromium and Firefox are
 * untouched: they get Playwright's own context.
 *
 * macOS WebKit's Tab skips buttons and links unless the person turned on keyboard navigation;
 * Option+Tab is the key that reaches each item there, so a spec's Tab is pressed as Option+Tab.
 */
import { test as base, type BrowserContext } from '@playwright/test';

export * from '@playwright/test';

/**
 * The page's lines about the list of worlds (the registry's copy, the boot's reconciliation)
 * printed into the run's output, under the test's title. In macOS WebKit a seeded world has
 * come back under a new registry id about once in four lane runs, and its retry passes: these
 * lines are what the failed try leaves to read it by. Each argument is printed as JSON: WebKit's
 * console text gives an array inside an object as `undefined`, which hid what a pass adopted.
 */
export function logListLines(ctx: BrowserContext, title: string): void {
  ctx.on('console', async m => {
    if (!/\[(registry-copy|browser-home)\]/.test(m.text())) return;
    const parts = await Promise.all(m.args().map(a => a.jsonValue().then(
      v => (typeof v === 'string' ? v : JSON.stringify(v)),
      () => '(unreadable)',
    )));
    console.log(`[list lines] ${title}: ${parts.length ? parts.join(' ') : m.text()}`);
  });
}

export const test = base.extend({
  context: async (
    { context, playwright, browserName, baseURL, viewport, hasTouch, isMobile, locale, colorScheme, deviceScaleFactor, permissions, contextOptions },
    use,
    testInfo,
  ) => {
    if (browserName !== 'webkit' || testInfo.project.name === 'webkit-private') {
      await use(context);
      return;
    }
    const own = await playwright.webkit.launchPersistentContext(testInfo.outputPath('profile'), {
      ...contextOptions,
      baseURL,
      viewport,
      hasTouch,
      isMobile,
      locale,
      colorScheme,
      deviceScaleFactor,
      permissions,
    });
    logListLines(own, testInfo.title);
    // On macOS the profiles share the origin's storage whatever their folder (a world an earlier
    // spec made was listed in a fresh one), so each test starts by emptying it: files, databases,
    // local storage. On a static page of the origin, so Atlas itself does not boot for it.
    const wipe = own.pages()[0] ?? (await own.newPage());
    await wipe.goto(new URL('/robots.txt', baseURL).href);
    await wipe.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      // @ts-expect-error keys() is the File System Access API, not in lib.dom yet
      for await (const name of root.keys()) await root.removeEntry(name, { recursive: true }).catch(() => {});
      for (const db of await indexedDB.databases()) {
        if (!db.name) continue;
        await new Promise<void>(done => {
          const req = indexedDB.deleteDatabase(db.name!);
          req.onsuccess = req.onerror = req.onblocked = () => done();
        });
      }
      localStorage.clear();
      sessionStorage.clear();
    });
    await wipe.goto('about:blank');
    await use(own);
    await own.close();
  },
  page: async ({ page, browserName }, use) => {
    if (browserName === 'webkit') {
      const press = page.keyboard.press.bind(page.keyboard);
      page.keyboard.press = (key, options) =>
        press(key === 'Tab' ? 'Alt+Tab' : key === 'Shift+Tab' ? 'Alt+Shift+Tab' : key, options);
    }
    await use(page);
  },
});
