/**
 * What a move holds in the app (`core/move-hold.ts`): the reload keys caught
 * only while a hold is live, the question a reload asks (Wait keeps the page,
 * Reload anyway reloads), the page's own reload roads asking the same, and
 * the question taken down when the move lets go. The web build holds nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flushed = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/core/leave-flush', () => ({ flushBeforeLeavingWorld: async () => { flushed.n++; } }));

import { holdLeaveWhileMoving, isReloadKey, mayReloadNow, moveHoldsLeave, setAskReloadForTests } from '../../src/core/move-hold';

const press = (init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });
  document.body.dispatchEvent(e);
  return e;
};
/** A question whose answer the test gives; counts how often it was put and taken down. */
function stubQuestion() {
  const asked = { n: 0, dismissed: 0, answer: (_go: boolean) => {} };
  setAskReloadForTests(() => {
    asked.n++;
    let settle!: (go: boolean) => void;
    const answer = new Promise<boolean>(r => { settle = r; });
    asked.answer = settle;
    return { answer, dismiss: () => { asked.dismissed++; settle(false); } };
  });
  return asked;
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('the reload keys', () => {
  it('F5 alone, with Ctrl or with Shift; Ctrl+R and Ctrl+Shift+R (Cmd too); the refresh key; never with Alt or a plain R', () => {
    for (const k of [{ key: 'F5' }, { key: 'F5', ctrlKey: true }, { key: 'F5', shiftKey: true }, { key: 'r', ctrlKey: true }, { key: 'R', ctrlKey: true, shiftKey: true }, { key: 'r', metaKey: true }, { key: 'BrowserRefresh' }, { key: 'к', code: 'KeyR', ctrlKey: true }]) {
      expect(isReloadKey({ code: '', ctrlKey: false, metaKey: false, altKey: false, ...k }), JSON.stringify(k)).toBe(true);
    }
    for (const k of [{ key: 'r' }, { key: 'F5', altKey: true }, { key: 'r', ctrlKey: true, altKey: true }, { key: 'F4' }, { key: 'e', ctrlKey: true }]) {
      expect(isReloadKey({ code: '', ctrlKey: false, metaKey: false, altKey: false, ...k }), JSON.stringify(k)).toBe(false);
    }
  });
});

describe('the app: a reload while a world moves into its folder', () => {
  beforeEach(() => { vi.stubEnv('VITE_ATLAS_SHELL', '1'); flushed.n = 0; });
  afterEach(() => { setAskReloadForTests(null); vi.unstubAllEnvs(); });

  it('caught only while a hold is live: prevented, and the question put once however often the key is pressed', async () => {
    const asked = stubQuestion();
    expect(press({ key: 'F5' }).defaultPrevented).toBe(false);
    const let1 = holdLeaveWhileMoving();
    expect(moveHoldsLeave()).toBe(true);
    const f5 = press({ key: 'F5' });
    expect(f5.defaultPrevented).toBe(true);
    await tick();
    expect(asked.n).toBe(1);
    expect(press({ key: 'r', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: 'R', ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    await tick();
    expect(asked.n).toBe(1);
    // another key passes untouched
    expect(press({ key: 'a' }).defaultPrevented).toBe(false);
    asked.answer(false);
    await tick();
    let1();
    expect(moveHoldsLeave()).toBe(false);
    expect(press({ key: 'F5' }).defaultPrevented).toBe(false);
    await tick();
    expect(asked.n).toBe(1);
  });

  it('the web view\'s own right-click menu stays shut while a hold is live, and opens again after', () => {
    const menu = () => { const e = new MouseEvent('contextmenu', { cancelable: true, bubbles: true }); document.body.dispatchEvent(e); return e; };
    expect(menu().defaultPrevented).toBe(false);
    const letGo = holdLeaveWhileMoving();
    // Atlas's own menu still hears it
    let heard = 0;
    const own = () => { heard++; };
    document.body.addEventListener('contextmenu', own);
    expect(menu().defaultPrevented).toBe(true);
    expect(heard).toBe(1);
    letGo();
    expect(menu().defaultPrevented).toBe(false);
    document.body.removeEventListener('contextmenu', own);
  });

  it('two holds: caught until both are let go', async () => {
    stubQuestion();
    const a = holdLeaveWhileMoving();
    const b = holdLeaveWhileMoving();
    a();
    a();
    expect(press({ key: 'F5' }).defaultPrevented).toBe(true);
    b();
    expect(press({ key: 'F5' }).defaultPrevented).toBe(false);
  });

  it('Wait keeps the page, Reload anyway reloads; with no hold nothing is asked', async () => {
    const asked = stubQuestion();
    await expect(mayReloadNow()).resolves.toBe(true);
    expect(asked.n).toBe(0);
    const letGo = holdLeaveWhileMoving();
    const wait = mayReloadNow();
    await tick();
    asked.answer(false);
    await expect(wait).resolves.toBe(false);
    const anyway = mayReloadNow();
    await tick();
    asked.answer(true);
    await expect(anyway).resolves.toBe(true);
    expect(asked.n).toBe(2);
    letGo();
  });

  it('a second ask while the question is up is the same question', async () => {
    const asked = stubQuestion();
    const letGo = holdLeaveWhileMoving();
    const one = mayReloadNow();
    await tick();
    const two = mayReloadNow();
    asked.answer(true);
    await expect(one).resolves.toBe(true);
    await expect(two).resolves.toBe(true);
    expect(asked.n).toBe(1);
    letGo();
  });

  it('the move lets go while the question is up: it is taken down, and nothing reloads', async () => {
    const asked = stubQuestion();
    const letGo = holdLeaveWhileMoving();
    const q = mayReloadNow();
    await tick();
    letGo();
    await expect(q).resolves.toBe(false);
    expect(asked.dismissed).toBe(1);
  });

  it('the reload banner\'s reload asks first: Wait saves nothing and reloads nothing', async () => {
    const asked = stubQuestion();
    const { reloadAfterFlush } = await import('../../src/core/reload-offer');
    const letGo = holdLeaveWhileMoving();
    const r = reloadAfterFlush(10);
    await tick();
    expect(asked.n).toBe(1);
    asked.answer(false);
    await r;
    expect(flushed.n).toBe(0);
    letGo();
  });
});

describe('the web build', () => {
  it('holds nothing: no key is caught, and a reload never asks', async () => {
    const asked = stubQuestion();
    const letGo = holdLeaveWhileMoving();
    expect(moveHoldsLeave()).toBe(false);
    expect(press({ key: 'F5' }).defaultPrevented).toBe(false);
    const menu = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
    document.body.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    await expect(mayReloadNow()).resolves.toBe(true);
    expect(asked.n).toBe(0);
    letGo();
    setAskReloadForTests(null);
  });
});
