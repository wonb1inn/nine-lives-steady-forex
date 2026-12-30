// Nine Lives Steady Forex — live paper-trading bot for predicted.gg (forex only).
//
// Design goal: a small, steady return stream for a gamma=10 MPPM score, which
// punishes variance hard. So this bot keeps gross exposure at or below 90% of
// equity (no effective leverage, even though the venue allows far more),
// follows the hourly trend in three major pairs, scales down when realised
// volatility rises, and brakes on drawdown. Entries are split into tranches
// so a position is built gradually instead of in one jump.
//
// Prices come from Kraken's public API (no key). Orders go to predicted.gg
// with asset_class "fx" only, each tagged mf1.<commit8>.<n>.
// The API key is read from a mode-600 JSON file outside this repository
// (PREDICTED_KEY_FILE); it is never committed and never printed.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.predicted.gg';
const PAIRS = [
  { symbol: 'EUR-USD.KRAKEN', kraken: 'EURUSD', base: 'EUR', quote: 'USD' },
  { symbol: 'GBP-USD.KRAKEN', kraken: 'GBPUSD', base: 'GBP', quote: 'USD' },
  { symbol: 'USD-CAD.KRAKEN', kraken: 'USDCAD', base: 'USD', quote: 'CAD' },
];
const GROSS_CAP = 0.9; // sum of |target| as a fraction of equity
const PAIR_CAP = 0.35; // per-pair |target| cap
const TRANCHE = 0.08; // max equity fraction added per order
const ADD_GAP_MS = 12 * 60 * 1000; // minimum spacing between adds on one pair
const HYSTERESIS = 0.035; // ignore target changes smaller than this
const RACE_END_MS = Date.parse('2027-01-04T22:00:00Z'); // Mon 17:00 New York
const NO_TRADE_AFTER_MS = Date.parse('2027-01-04T21:50:00Z');
const HOLIDAY_CLOSE = [Date.parse('2026-12-31T22:00:00Z'), Date.parse('2027-01-03T22:00:00Z')];

const commit8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');
const keyFile = process.env.PREDICTED_KEY_FILE;
if (!keyFile) throw new Error('PREDICTED_KEY_FILE is required');
const apiKey = JSON.parse(readFileSync(keyFile, 'utf8')).api_key;
if (!apiKey) throw new Error('key file has no api_key');
const stateDir = process.env.STATE_DIR || join(process.cwd(), '.runtime');
mkdirSync(stateDir, { recursive: true });
const pollSec = Math.max(30, Number(process.env.POLL_SEC) || 120);
const dryRun = process.env.DRY_RUN === '1';
const runOnce = process.env.ONCE === '1';

const statePath = join(stateDir, 'state.json');
let state = { seq: Math.floor(Date.now() / 1000), peakEquity: 0, lastAddAt: {}, pausedUntil: 0 };
if (existsSync(statePath)) {
  try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch { /* start fresh */ }
}
function saveState() {
  const tmp = statePath + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, statePath);
}
function heartbeat(info) {
  writeFileSync(join(stateDir, 'heartbeat.json'),
    JSON.stringify({ at: new Date().toISOString(), commit8, ...info }, null, 2) + '\n');
}
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function fetchJson(url, init = {}, timeoutMs = 20000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).host}${new URL(url).pathname}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
const venue = (path, init = {}) => fetchJson(API + path, {
  ...init,
  headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
});

// --- market hours (New York) -------------------------------------------------
function nyParts(now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { day: get('weekday'), mins: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}
function marketOpen(now = new Date()) {
  const t = now.getTime();
  if (t >= HOLIDAY_CLOSE[0] && t < HOLIDAY_CLOSE[1]) return false;
  const { day, mins } = nyParts(now);
  if (day === 'Sat') return false;
  if (day === 'Sun') return mins >= 17 * 60;
  if (day === 'Fri' && mins >= 17 * 60) return false;
  if (mins >= 16 * 60 + 55 && mins < 17 * 60 + 15) return false; // daily rollover pause
  return true;
}

// --- signal ------------------------------------------------------------------
function ema(xs, n) {
  const k = 2 / (n + 1);
  let e = xs[0];
  for (const x of xs) e = x * k + e * (1 - k);
  return e;
}
function analyse(closes) {
  const px = closes[closes.length - 1];
  const emaDiffBps = ((ema(closes, 12) - ema(closes, 48)) / px) * 1e4;
  const mom24Bps = Math.log(px / closes[closes.length - 25]) * 1e4;
  const rets = [];
  for (let i = closes.length - 72; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const hourlyVol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  const dailyVolBps = hourlyVol * Math.sqrt(24) * 1e4;
  const scoreBps = 0.65 * emaDiffBps + 0.35 * mom24Bps;
  const z = dailyVolBps > 0 ? scoreBps / dailyVolBps : 0;
  return { px, emaDiffBps, mom24Bps, dailyVolBps, scoreBps, z };
}
function targetFraction(a) {
  const az = Math.abs(a.z);
  if (az < 0.35) return 0;
  const strength = Math.min(1, (az - 0.35) / 0.85);
  let frac = 0.12 + (PAIR_CAP - 0.12) * strength;
  frac *= Math.min(1.15, Math.max(0.55, 30 / Math.max(a.dailyVolBps, 1))); // volatility brake
  return Math.sign(a.z) * Math.min(PAIR_CAP, frac);
}
const unitValueUsd = (pair, price) => (pair.quote === 'USD' ? price : 1); // USD-base pairs: 1 unit = 1 USD

async function krakenData() {
  const tick = await fetchJson(
    `https://api.kraken.com/0/public/Ticker?assetVersion=1&pair=${PAIRS.map((p) => p.kraken).join(',')}`);
  const out = new Map();
  for (const pair of PAIRS) {
    const ohlc = await fetchJson(
      `https://api.kraken.com/0/public/OHLC?assetVersion=1&pair=${pair.kraken}&interval=60`);
    const rows = Object.values(ohlc.result).find(Array.isArray);
    const closes = rows.map((r) => Number(r[4])).filter((x) => x > 0);
    const t = tick.result[`${pair.base}/${pair.quote}`];
    const bid = Number(t?.b?.[0]); const ask = Number(t?.a?.[0]);
    const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : closes[closes.length - 1];
    const spreadBps = bid > 0 && ask > 0 ? ((ask - bid) / mid) * 1e4 : 999;
    out.set(pair.symbol, { closes, mid, spreadBps, lastBarAt: rows[rows.length - 1][0] * 1000 });
  }
  return out;
}

// --- one cycle ----------------------------------------------------------------
async function cycle() {
  const now = Date.now();
  if (now >= RACE_END_MS) { log('race window over, exiting'); process.exit(0); }
  const [account, posList, inst] = await Promise.all([
    venue('/v1/account'), venue('/v1/positions'), venue('/v1/instruments?asset_class=fx'),
  ]);
  const equity = Number(account.equity);
  if (!(equity > 0)) throw new Error('equity unavailable');
  state.peakEquity = Math.max(state.peakEquity || 0, equity);
  const drawdown = 1 - equity / state.peakEquity;
  let ddScale = 1;
  if (drawdown > 0.025) { state.pausedUntil = now + 12 * 3600 * 1000; ddScale = 0; }
  else if (drawdown > 0.015) ddScale = 0.25;
  else if (drawdown > 0.008) ddScale = 0.5;
  const paused = now < (state.pausedUntil || 0);

  const tradable = new Map((inst.items ?? []).map((i) => [i.symbol, i]));
  const positions = new Map((posList.items ?? []).map((p) => [p.symbol, p]));
  const data = await krakenData();
  const open = marketOpen() && now < NO_TRADE_AFTER_MS;

  const plan = PAIRS.map((pair) => {
    const d = data.get(pair.symbol);
    const a = analyse(d.closes);
    let target = paused ? 0 : targetFraction(a) * ddScale;
    if (d.spreadBps > 10 && Math.abs(target) > 0) target = 0; // liquidity brake: no new risk
    const pos = positions.get(pair.symbol);
    const currentUsd = pos ? Number(pos.market_value ?? Number(pos.qty) * unitValueUsd(pair, d.mid)) : 0;
    return { pair, d, a, target, currentFrac: currentUsd / equity, qty: Number(pos?.qty ?? 0) };
  });
  const gross = plan.reduce((s, p) => s + Math.abs(p.target), 0);
  if (gross > GROSS_CAP) for (const p of plan) p.target *= GROSS_CAP / gross;

  log(`equity=${equity.toFixed(2)} dd=${(drawdown * 100).toFixed(3)}% open=${open} paused=${paused} grossTarget=${Math.min(gross, GROSS_CAP).toFixed(3)}`);
  for (const p of plan) {
    log(`${p.pair.symbol} px=${p.d.mid.toFixed(5)} spread=${p.d.spreadBps.toFixed(2)}bps z=${p.a.z.toFixed(2)} ` +
      `dailyVol=${p.a.dailyVolBps.toFixed(1)}bps target=${p.target.toFixed(3)} current=${p.currentFrac.toFixed(3)}`);
  }
  heartbeat({
    equity, drawdown, marketOpen: open, paused,
    plan: plan.map((p) => ({ symbol: p.pair.symbol, target: +p.target.toFixed(4), current: +p.currentFrac.toFixed(4), z: +p.a.z.toFixed(3) })),
  });
  saveState();
  if (!open || dryRun) { if (dryRun) log('dry run: no orders'); return; }

  for (const p of plan) {
    const instRow = tradable.get(p.pair.symbol);
    if (!instRow?.tradable || instRow.asset_class !== 'fx') { log(p.pair.symbol, 'not tradable, skip'); continue; }
    let delta = p.target - p.currentFrac;
    const flipping = p.currentFrac !== 0 && p.target !== 0 && Math.sign(p.target) !== Math.sign(p.currentFrac);
    if (flipping) delta = -p.currentFrac; // close first, reverse on a later cycle
    const exiting = p.target === 0 && Math.abs(p.currentFrac) > 0.01;
    if (!exiting && !flipping && Math.abs(delta) < HYSTERESIS) continue;
    const adding = Math.sign(delta) === Math.sign(p.target) && Math.abs(p.target) > Math.abs(p.currentFrac) && !flipping;
    if (adding) {
      const last = state.lastAddAt[p.pair.symbol] || 0;
      if (now - last < ADD_GAP_MS && Math.abs(p.currentFrac) > 0.01) continue; // space tranches out
      delta = Math.sign(delta) * Math.min(Math.abs(delta), TRANCHE);
    } else {
      delta = Math.sign(delta) * Math.min(Math.abs(delta), 0.25);
    }
    const notionalUsd = Math.abs(delta) * equity;
    if (notionalUsd < 500) continue;
    const qtyRaw = notionalUsd / unitValueUsd(p.pair, p.d.mid);
    const qty = Math.floor(qtyRaw * 100) / 100;
    if (!(qty >= Number(instRow.min_qty))) continue;
    state.seq += 1;
    const clientOrderId = `mf1.${commit8}.${state.seq}`;
    const body = {
      client_order_id: clientOrderId, symbol: p.pair.symbol, asset_class: 'fx',
      side: delta > 0 ? 'buy' : 'sell', type: 'market', qty: qty.toFixed(2), time_in_force: 'gtc',
    };
    saveState();
    try {
      const accepted = await venue('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
      if (adding) state.lastAddAt[p.pair.symbol] = Date.now();
      saveState();
      log(`ORDER ${body.side} ${body.qty} ${p.pair.symbol} (~$${notionalUsd.toFixed(0)}) id=${clientOrderId} ` +
        `status=${accepted.order?.status} filled=${accepted.order?.filled_qty ?? '?'} avg=${accepted.order?.avg_fill_price ?? '?'}`);
    } catch (err) {
      log(`ORDER REFUSED ${p.pair.symbol}: ${err.message}`);
    }
  }
}

log(`starting Nine Lives Steady Forex commit8=${commit8} poll=${pollSec}s dry=${dryRun}`);
while (true) {
  try { await cycle(); } catch (err) { log('cycle error:', err.message); heartbeat({ error: err.message }); }
  if (runOnce) break;
  await new Promise((r) => setTimeout(r, pollSec * 1000));
}
