/**
 * Stage 8: the two helpers the phone needs for Supabase, tested in Node.
 *   - chunked-store: the sign-in session kept in SecureStore, which allows
 *     about 2 KB per entry and only [A-Za-z0-9._-] in keys;
 *   - base64: file bytes handed to the on-device reader.
 * Run: tsx artifacts/lecova-mobile/test/native-helpers.test.mts
 * (with SUPABASE_URL / SUPABASE_ANON_KEY for the real-session check).
 */
import { randomBytes } from 'node:crypto';
import { chunkedStorage, type SmallStore } from '../lib/chunked-store.ts';
import { bytesToBase64 } from '../lib/base64.ts';

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
};

/** Behaves like SecureStore's limits: refuses big values and bad keys. */
function fakeSecureStore(): SmallStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async getItemAsync(k) {
      if (!/^[\w.-]+$/.test(k)) throw new Error(`bad key ${k}`);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      if (!/^[\w.-]+$/.test(k)) throw new Error(`bad key ${k}`);
      if (Buffer.byteLength(v) > 2048) throw new Error(`value too large for one entry (${Buffer.byteLength(v)} bytes)`);
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
}

// ------------------------------------------------------------ chunked storage
{
  const store = fakeSecureStore();
  const s = chunkedStorage(store);
  check('missing key reads as null', (await s.getItem('lecova.auth')) === null);

  let session = JSON.stringify({ access_token: randomBytes(900).toString('base64url'), refresh_token: 'r', user: { id: 'x', email: 'dummy@lecova.test' } });
  const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
  if (process.env.SUPABASE_ANON_KEY) {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: process.env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice.rider@lecova.test', password: process.env.TEST_PASSWORD ?? 'Dummy-Passw0rd!' }),
    });
    if (res.ok) session = await res.text();
    // Close to SecureStore's ~2 KB entry limit already; hosted sessions carry more account data.
    console.log(`info  a real (dummy) Supabase session from ${url} is ${Buffer.byteLength(session)} bytes`);
  }
  session += ' '.repeat(Math.max(0, 5000 - session.length)); // always larger than one SecureStore entry
  await s.setItem('sb-lecova-auth-token', session);
  check('a large session round-trips exactly', (await s.getItem('sb-lecova-auth-token')) === session);
  check('it is split into several entries', store.map.size > 2, `${store.map.size} entries`);

  await s.setItem('sb-lecova-auth-token', 'short');
  check('a shorter value replaces it', (await s.getItem('sb-lecova-auth-token')) === 'short');
  check('left-over pieces are deleted', store.map.size === 2, `${store.map.size} entries`);

  await s.setItem('key with spaces/and:colons', 'v');
  check('keys with other characters are made safe', (await s.getItem('key with spaces/and:colons')) === 'v');

  await s.removeItem('sb-lecova-auth-token');
  check('sign-out removes every piece', (await s.getItem('sb-lecova-auth-token')) === null && ![...store.map.keys()].some((k) => k.startsWith('sb-lecova')));

  const unicode = 'é£€🙂'.repeat(400);
  const s2 = chunkedStorage(fakeSecureStore(), 500);
  await s2.setItem('u', unicode);
  check('non-ASCII text round-trips', (await s2.getItem('u')) === unicode);
}

// ------------------------------------------------------------ base64
{
  let all = true;
  for (const len of [0, 1, 2, 3, 4, 5, 255, 256, 1000, 65537]) {
    const b = new Uint8Array(randomBytes(len));
    if (bytesToBase64(b) !== Buffer.from(b).toString('base64')) all = false;
  }
  check('base64 matches Node for every length (incl. padding cases)', all);
  const big = new Uint8Array(randomBytes(15 * 1024 * 1024));
  const t = Date.now();
  const out = bytesToBase64(big);
  check('a 15 MB file encodes correctly', out === Buffer.from(big).toString('base64'), `${Date.now() - t} ms in Node`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
