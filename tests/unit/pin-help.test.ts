/** Whoever never chose an account PIN, or has forgotten it, finds the way to one under every field that asks for it. */
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PinPromptModal } from '../../src/ui/pin-prompt-modal';
import { OW_PIN_URL, pinHelpHtml } from '../../src/core/ow-site';
import { renderAccountTab } from '../../src/middle/settings-account';
import { defaultRegistry } from '../../src/core/types';

const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });

describe('the way to an account PIN', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('stands in every file that draws a field for it', () => {
    const asks = walk(join(process.cwd(), 'src')).filter(p => /<span>Account PIN(?:, or a seat secret)?<\/span>/.test(readFileSync(p, 'utf8')));
    expect(asks.length).toBeGreaterThanOrEqual(6);
    for (const p of asks) expect([p, /pinHelpHtml\(|data-link="set-pin"/.test(readFileSync(p, 'utf8'))]).toEqual([p, true]);
  });

  it('is a link beside the field, outside its label, so a press on it does not go into the field', () => {
    void new PinPromptModal().prompt('Opening "Saltmouth"');
    const link = document.querySelector<HTMLAnchorElement>('[data-modal="pin-prompt"] a[data-link="set-pin"]')!;
    expect([link.href, link.target, link.closest('label')]).toEqual([OW_PIN_URL, '_blank', null]);
  });

  it('where a world is made online, says that an account without one takes the digits typed there', () => {
    expect(pinHelpHtml({ makes: true })).toContain('No account PIN yet? The four digits you type here become it');
    for (const f of ['make-online-modal', 'new-api-world-modal']) expect(readFileSync(join(process.cwd(), `src/ui/${f}.ts`), 'utf8')).toContain('pinHelpHtml({ makes: true })');
  });

  it('stands in Settings, signed in or not', () => {
    for (const account_token of [undefined, 'ow_a_x']) {
      document.body.innerHTML = renderAccountTab({ ...defaultRegistry(), account_token } as never);
      expect(document.querySelector<HTMLAnchorElement>('[data-role="pin-hint"] a[data-link="set-pin"]')!.href).toBe(OW_PIN_URL);
    }
  });
});
