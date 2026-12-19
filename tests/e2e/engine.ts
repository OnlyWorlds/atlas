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
import { test as base } from '@playwright/test';

export * from '@playwright/test';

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
