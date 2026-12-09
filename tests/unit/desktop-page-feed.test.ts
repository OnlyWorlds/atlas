import { describe, it, expect } from 'vitest';
import { readFeed, readSum, RELEASE_HOST } from '../../public/desktop/feed.js';

const url = `${RELEASE_HOST}1.125.69/OnlyWorlds_1.125.69_x64-setup.exe`;
const feed = (over: Record<string, unknown> = {}, platform: Record<string, unknown> = {}) => ({
  version: '1.125.69',
  notes: '',
  pub_date: '2026-12-09T22:00:00Z',
  platforms: { 'windows-x86_64': { signature: 'x', url, ...platform } },
  ...over,
});

describe('the desktop page reads the release feed', () => {
  it('takes the Windows build: its version, link, file and checksum file', () => {
    expect(readFeed(feed())).toEqual({
      version: '1.125.69',
      url,
      file: 'OnlyWorlds_1.125.69_x64-setup.exe',
      sumsUrl: `${RELEASE_HOST}1.125.69/SHA256SUMS.txt`,
    });
  });

  it('takes the nsis platform key when it is the one written', () => {
    const f = { version: '1.125.69', platforms: { 'windows-x86_64-nsis': { url } } };
    expect(readFeed(f)?.url).toBe(url);
  });

  it('links nothing a changed feed could point elsewhere', () => {
    for (const bad of [
      'https://evil.example/OnlyWorlds_1.125.69_x64-setup.exe',
      'http://static.onlyworlds.com/desktop/1.125.69/OnlyWorlds_1.125.69_x64-setup.exe',
      'https://static.onlyworlds.com/desktop-test/1.125.69/OnlyWorlds_1.125.69_x64-setup.exe',
      `${RELEASE_HOST}1.125.69/OnlyWorlds_1.125.69_x64-setup.exe?x=1`,
      `${RELEASE_HOST}1.125.69/../x/OnlyWorlds-setup.exe`,
      `${RELEASE_HOST}1.125.68/OnlyWorlds_1.125.68_x64-setup.exe`, // another version's folder
      `${RELEASE_HOST}1.125.69/OnlyWorlds.zip`,
      'javascript:alert(1)',
    ]) {
      expect(readFeed(feed({}, { url: bad })), bad).toBeNull();
    }
  });

  it('reads nothing from a feed that is not one', () => {
    for (const f of [null, 'x', 7, {}, { version: '1.125.69' }, feed({ version: '<b>1</b>' }), feed({ version: 1 })]) {
      expect(readFeed(f)).toBeNull();
    }
  });
});

describe('the desktop page reads the checksum file', () => {
  const sha = '88806eed14e87622d4d337aa71805062396306222eee3b0ead7956596b253ae2';
  it('finds the file by its name, in either form sha256sum writes', () => {
    expect(readSum(`${sha} *OnlyWorlds_1.125.69_x64-setup.exe\n`, 'OnlyWorlds_1.125.69_x64-setup.exe')).toBe(sha);
    expect(readSum(`${sha.toUpperCase()}  OnlyWorlds_1.125.69_x64-setup.exe\r\n`, 'OnlyWorlds_1.125.69_x64-setup.exe')).toBe(sha);
  });
  it('gives nothing for another file or a short hash', () => {
    expect(readSum(`${sha} *other.exe`, 'OnlyWorlds_1.125.69_x64-setup.exe')).toBeNull();
    expect(readSum(`${sha.slice(1)} *OnlyWorlds_1.125.69_x64-setup.exe`, 'OnlyWorlds_1.125.69_x64-setup.exe')).toBeNull();
  });
});
