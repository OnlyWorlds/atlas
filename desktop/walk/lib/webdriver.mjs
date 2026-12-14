// A small W3C WebDriver client over fetch, for tauri-driver (which hands each session to
// WebKitWebDriver on Linux). No dependency: the walk drives a handful of commands.
import { writeFileSync } from 'node:fs';

export const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

export class WebDriverError extends Error {
  constructor(method, path, value, status) {
    super(`${method} ${path}: ${status} ${value?.error ?? ''} ${value?.message ?? JSON.stringify(value)}`);
    this.value = value;
    this.status = status;
  }
}

export class Session {
  constructor(base, id, capabilities) {
    this.base = base;
    this.id = id;
    this.capabilities = capabilities;
  }

  static async start(base, capabilities, timeoutMs = 120000) {
    const value = await call(base, 'POST', '/session', { capabilities }, timeoutMs);
    return new Session(base, value.sessionId, value.capabilities);
  }

  cmd(method, path, body, timeoutMs) {
    return call(this.base, method, `/session/${this.id}${path}`, body, timeoutMs);
  }

  handle() { return this.cmd('GET', '/window'); }
  handles() { return this.cmd('GET', '/window/handles'); }
  switchTo(handle) { return this.cmd('POST', '/window', { handle }); }
  url() { return this.cmd('GET', '/url'); }
  title() { return this.cmd('GET', '/title'); }
  rect() { return this.cmd('GET', '/window/rect'); }
  /** Runs `script` (a function body) in the current browsing context; its return comes back. */
  exec(script, args = []) { return this.cmd('POST', '/execute/sync', { script, args }); }
  /** The same, its last argument a callback the body calls with its answer. */
  execAsync(script, args = [], timeoutMs) { return this.cmd('POST', '/execute/async', { script, args }, timeoutMs); }
  async find(using, value) { return (await this.cmd('POST', '/element', { using, value }))[ELEMENT]; }
  async findAll(using, value) { return (await this.cmd('POST', '/elements', { using, value })).map(e => e[ELEMENT]); }
  click(el) { return this.cmd('POST', `/element/${el}/click`, {}); }
  text(el) { return this.cmd('GET', `/element/${el}/text`); }
  sendKeys(el, text) { return this.cmd('POST', `/element/${el}/value`, { text }); }
  setTimeouts(t) { return this.cmd('POST', '/timeouts', t); }
  async screenshot(file) {
    const b64 = await this.cmd('GET', '/screenshot');
    writeFileSync(file, Buffer.from(b64, 'base64'));
    return file;
  }
  end() { return this.cmd('DELETE', '', undefined, 30000).catch(() => {}); }
}

export async function call(base, method, path, body, timeoutMs = 60000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { value: { error: 'not json', message: text.slice(0, 500) } }; }
    if (!r.ok || (json.value && json.value.error)) throw new WebDriverError(method, path, json.value, r.status);
    return json.value;
  } finally {
    clearTimeout(t);
  }
}

/** Waits until the driver answers its status (tauri-driver starts WebKitWebDriver behind it). */
export async function waitReady(base, ms = 30000) {
  const until = Date.now() + ms;
  let last;
  while (Date.now() < until) {
    try {
      const r = await fetch(base + '/status');
      if (r.ok) return await r.json();
      last = r.status;
    } catch (e) { last = e.message; }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`the driver at ${base} did not answer within ${ms} ms (${last})`);
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
