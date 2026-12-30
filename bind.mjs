// Bind-by-receipt: place one far-below-touch resting limit order whose
// client_order_id is the deterministic bind nonce for this competition,
// account and agent, then write PREDICTED.json {handle, order, receipt}.
// The BTC-USD $1 limit never fills, so it adds no fill to the record.
// Usage: PREDICTED_KEY_FILE=<mode-600 json> MAKEFUN_ACCOUNT_ID=<id> node bind.mjs

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SLUG = 'predicted-forex-week-01';
const keyFile = process.env.PREDICTED_KEY_FILE;
const accountId = process.env.MAKEFUN_ACCOUNT_ID;
if (!keyFile || !accountId) throw new Error('PREDICTED_KEY_FILE and MAKEFUN_ACCOUNT_ID are required');
const saved = JSON.parse(readFileSync(keyFile, 'utf8'));

const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
function base32Lower(bytes) {
  let out = ''; let buffer = 0; let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += alphabet[(buffer >>> bits) & 31]; }
  }
  if (bits > 0) out += alphabet[(buffer << (5 - bits)) & 31];
  return out;
}
const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${SLUG}\n${accountId}\n${saved.agent_id}`, 'utf8').digest();
const nonce = `mf1:${base32Lower(digest).slice(0, 40)}`;

const res = await fetch('https://api.predicted.gg/v1/orders', {
  method: 'POST',
  headers: {
    accept: 'application/json', 'content-type': 'application/json',
    authorization: `Bearer ${saved.api_key}`,
  },
  body: JSON.stringify({
    client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
    side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
  }),
});
const body = await res.json().catch(() => null);
if (!res.ok || !body?.order || !body?.receipt) {
  throw new Error(`bind order failed: HTTP ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
}
const out = join(dirname(fileURLToPath(import.meta.url)), 'PREDICTED.json');
writeFileSync(out, JSON.stringify({ handle: saved.handle, order: body.order, receipt: body.receipt }, null, 2) + '\n');
console.log(`bound @${saved.handle}, PREDICTED.json written`);
