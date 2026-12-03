// The live "OnlyWorlds app" tokens on the owner's lab account on keel's test site, by id: how
// SHOULD-5 is read (what a keel run leaves behind). The login and password are read from the env
// file into this process only, never printed or written; only ids, names and last-used times print.
// The lister signs in with a token named "keel check lister" and revokes it, by its id, in a
// `finally`, whatever throws (gate 3's NOTE-X).
//   node desktop/scripts/keel-tokens.mjs <staging.env> snapshot <file>   the live ids, written to <file>
//   node desktop/scripts/keel-tokens.mjs <staging.env> left <file>       the live ones not in <file>
//   node desktop/scripts/keel-tokens.mjs <staging.env> left <file> --revoke <id> [<id> ...]
//     ...and revoke the ids named here, and only those, after a person has read the list: never
//     by name or time, since the test account is shared with other people's checks (gate 3's NOTE-X)
import { readFileSync, writeFileSync } from 'node:fs';

const KEEL = 'https://keel-staging.onrender.com';
const [envFile, mode, file, flag, ...named] = process.argv.slice(2);
const usage = 'usage: keel-tokens.mjs <staging.env> snapshot|left <file> [--revoke <id> ...]';
if (!envFile || !['snapshot', 'left'].includes(mode) || !file) throw new Error(usage);
if (flag !== undefined && (flag !== '--revoke' || mode !== 'left' || named.length === 0 || named.some(id => !/^[A-Za-z0-9-]+$/.test(id)))) throw new Error(usage);
const vars = {};
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (m) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
const LOGIN = vars.OW_STAGING_USER, PASSWORD = vars.OW_STAGING_PASSWORD;
if (!LOGIN || !PASSWORD) throw new Error('the env file holds no OW_STAGING_USER and OW_STAGING_PASSWORD');
const { OwV2Client } = await import('@onlyworlds/sdk');
const who = LOGIN.includes('@') ? { email: LOGIN } : { username: LOGIN };
let minted;
try {
  minted = await new OwV2Client({ baseUrl: `${KEEL}/api/v2`, client: 'atlas' }).signInWithPassword({ ...who, password: PASSWORD, tokenName: 'keel check lister' });
} catch (e) { throw new Error(`the lister's sign-in failed: ${e?.status ?? e?.name ?? 'error'}`); }
const c = new OwV2Client({ apiKey: minted.token, baseUrl: `${KEEL}/api/v2`, client: 'atlas' });
const failed = [];
let mineId = minted.tokenId ?? null;
try {
  const rows = await c.listAccountTokens();
  if (!mineId) {
    // no tokenId: the lister's own row by its last four, only where exactly one live lister row has them
    const mine = rows.filter(r => !r.revoked && r.name === 'keel check lister' && r.last4 === minted.token.slice(-4));
    if (mine.length === 1) mineId = mine[0].id;
  }
  const live = rows.filter(r => !r.revoked && r.name === 'OnlyWorlds app');
  if (mode === 'snapshot') {
    writeFileSync(file, JSON.stringify(live.map(r => r.id)));
    console.log(`live "OnlyWorlds app" tokens: ${live.length}`);
  } else {
    const before = new Set(JSON.parse(readFileSync(file, 'utf8')));
    const left = live.filter(r => !before.has(r.id));
    console.log(`live "OnlyWorlds app" tokens the run left: ${left.length}`);
    for (const r of left) console.log(`  ${r.id} (last used ${r.last_used_at ?? 'never'})`);
    for (const id of named) await c.revokeAccountToken(id).then(() => console.log(`  revoked ${id}`), e => failed.push(`${id}: ${e?.status ?? e}`));
  }
} finally {
  if (mineId) await c.revokeAccountToken(mineId).catch(e => failed.push(`the lister ${mineId}: ${e?.status ?? e}`));
  else failed.push("the lister's own token: no single id found");
  if (failed.length) { console.log(`revoke failed: ${failed.join('; ')}`); process.exitCode = 1; }
}
