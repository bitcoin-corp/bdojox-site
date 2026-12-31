// node --test scripts/nonce.test.mjs   (no network; made-up keys)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { PrivateKey, ProtoWallet } from '@bsv/sdk';
import { LOGIN_PROTOCOL, loginMessage } from '@bwalletx/connect/server';
import { checkSignature, clearTicket, makeChallenge, siteOrigin, ticketCookie, ticketOk } from '../api/_bwx.js';

const KEY = randomBytes(32).toString('hex');
const priv = PrivateKey.fromRandom();
const ME = priv.toPublicKey().toString();
const sign = async (nonce, message) =>
  Array.from((await new ProtoWallet(priv).createSignature({ protocolID: LOGIN_PROTOCOL, keyID: nonce, counterparty: 'anyone', data: [...new TextEncoder().encode(message)] })).signature);
const cookieReq = (set) => new Request(siteOrigin(), { headers: { cookie: set.split(';')[0] } });

test('every nonce holds only what a wallet takes, and signs in once with its ticket', async () => {
  for (let i = 0; i < 200; i++) {
    const c = await makeChallenge(ME, KEY);
    assert.match(c.nonce, /^[A-Za-z0-9_-]{8,64}$/);
    assert.equal(c.keyID, c.nonce);
    if (i > 40) continue;
    assert.equal(await checkSignature({ identityKey: ME, nonce: c.nonce, signature: await sign(c.nonce, c.message) }, KEY), ME, c.nonce);
    assert.equal(await ticketOk(cookieReq(await ticketCookie(c.nonce, KEY)), c.nonce, KEY), true);
    assert.match(clearTicket(c.nonce), /Max-Age=0/);
  }
});

test('a challenge handed out in the old dotted form still works, and a changed one does not', async () => {
  const mac = (text) => {
    // the same derivation as api/_bwx.js mac()
    return createHmac('sha256', 'bdojox nonce v1|' + KEY).update(text).digest('base64url').slice(0, 22);
  };
  const old = (exp) => {
    const rand = randomBytes(12).toString('base64url');
    return [rand, exp.toString(36), mac(`${rand}|${exp}|${ME}|${siteOrigin()}`)];
  };
  const exp = Date.now() + 60_000;
  const p = old(exp), nonce = p.join('.');
  const signature = await sign(nonce, loginMessage(siteOrigin(), nonce, exp));
  const go = (n) => checkSignature({ identityKey: ME, nonce: n, signature }, KEY);
  assert.equal(await go(nonce), ME);
  assert.equal(await ticketOk(cookieReq(await ticketCookie(nonce, KEY)), nonce, KEY), true);
  assert.equal(await go(p.join('-')), null);
  assert.equal(await go(`${p[0]}-${p[1]}.${p[2]}`), null);
  assert.equal(await go(`${nonce}x`), null);
  const late = Date.now() - 1, q = old(late).join('.');
  assert.equal(await checkSignature({ identityKey: ME, nonce: q, signature: await sign(q, loginMessage(siteOrigin(), q, late)) }, KEY), null);
});
