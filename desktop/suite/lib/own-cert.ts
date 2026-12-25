/**
 * A key and a certificate of the test's own, made for one run and kept nowhere: an https address on this
 * computer for a page to ask. Nobody vouches for it, so the page's browser is told to take it (over the
 * debugging port), or it hears nothing.
 */
import { generateKeyPairSync, sign } from 'node:crypto';

const der = (tag: number, ...of: Buffer[]): Buffer => {
  const body = Buffer.concat(of);
  const n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const seq = (...of: Buffer[]) => der(0x30, ...of);
const day = (at: number) => der(0x17, Buffer.from(new Date(at).toISOString().replace(/^\d\d|[-:T]|\.\d+/g, '')));

export function ownCertificate(): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  // ecdsa-with-SHA256
  const how = seq(der(0x06, Buffer.from('2a8648ce3d040302', 'hex')));
  const name = seq(der(0x31, seq(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('a test of this computer')))));
  const now = Date.now();
  const body = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), how, name, seq(day(now - 86_400_000), day(now + 86_400_000)), name, publicKey.export({ type: 'spki', format: 'der' }));
  const whole = seq(body, how, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`,
  };
}
