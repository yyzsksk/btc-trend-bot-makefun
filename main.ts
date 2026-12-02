// BTC 24h race bot: regime-gated EMA trend follower for cbBTC/USDC 1-minute bars.
//
// Design (validated on the published dev window plus synthetic stress days built from its
// returns: block-bootstrapped chop, drift-removed flat days, +/-5% drift days, time-reversed day):
//   - Trade only a confirmed uptrend: EMA(45) above EMA(240) by a band, sustained for 12 bars,
//     and only when the market is actually trending: Kaufman efficiency ratio over 240 bars
//     (net move / path length) at least 0.19. In chop the bot sits in cash, which is where
//     most bots bleed away their stack in fees and whipsaws.
//   - Pyramid: enter with 60% of cash; add the rest once price is +0.5% above the entry,
//     so a false start costs a little over half as much as a full-size one.
//   - Exits: EMA cross back down, a 2% trailing stop from the peak close, a 3% hard stop
//     from entry, or a daily loss-budget stop. After a losing exit, re-entry needs a fresh
//     240-bar high, so a chopping market cannot machine-gun the account.
//   - A daily loss budget (-2.5% of the $1,000 start) ends new entries for the day.
//   - Insurance trade: the race bar needs at least one filled trade; if none has filled by
//     scored bar 1200, buy $60 and sell it 5 bars later (cost is a few cents).
//   - Deterministic: state comes only from the bars; no clock, no randomness, no I/O.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const FAST = 45;
const SLOW = 240;
const BAND_IN = 0.0015;
const BAND_OUT = 0.0005;
const CONFIRM = 12;
const ER_N = 240;
const ER_MIN = 0.19;
const FIRST_FRAC_NUM = 60n; // 60% of cash on the first tranche
const ADD_AT = 0.005;
const TRAIL = 0.02;
const HARD_STOP = 0.03;
const COOLDOWN = 45;
const MIN_HOLD = 10;
const LAST_ENTRY = 1380;
const LOSS_BUDGET = 0.025;
const BUDGET_STOP = 0.04;
const INSURANCE_BAR = 1200;
const INSURANCE_USD = 60_000_000n; // $60 in quote units (6 decimals)
const MAX_SLIPPAGE_BPS = 10_000;

const closes: number[] = [];
let emaFast: number | null = null;
let emaSlow: number | null = null;
let confirm = 0;
let cooldown = 0;
let losses = 0;
let done = false;
let traded = false; // any filled order seen
let holding = false;
let insuring = false;
let added = false;
let holdBars = 0;
let entryPrice = 0;
let peakPrice = 0;
let startEquity = 0n;

function efficiencyRatio(): number {
  if (closes.length <= ER_N) return 0;
  const seg = closes.slice(closes.length - ER_N - 1);
  const net = Math.abs(seg[seg.length - 1]! - seg[0]!);
  let path = 0;
  for (let i = 1; i < seg.length; i++) path += Math.abs(seg[i]! - seg[i - 1]!);
  return path > 0 ? net / path : 0;
}

await runBars({
  onHello(state: BarsState) {
    startEquity = BigInt(state.hello.capital.quote_units);
  },
  onBatch(state: BarsState, batch) {
    const symbol = state.hello.symbols[0]!.symbol;
    for (const f of batch.fills) if (f.status === 'filled') traded = true;
    const closeRaw = state.close(symbol);
    if (closeRaw === null) return [];
    const price = Number(closeRaw) / 10 ** state.hello.symbols[0]!.price_scale;
    closes.push(price);
    const aF = 2 / (FAST + 1);
    const aS = 2 / (SLOW + 1);
    emaFast = emaFast === null ? price : aF * price + (1 - aF) * emaFast;
    emaSlow = emaSlow === null ? price : aS * price + (1 - aS) * emaSlow;

    const pos = state.positions.get(symbol);
    const qty = pos?.qty ?? 0n;
    holding = qty > 0n;
    const scoredSeq = state.seq - state.warmupBars;
    const equity = state.equity;
    const dayRet = startEquity > 0n ? Number(equity - startEquity) / Number(startEquity) : 0;
    const orders: OrderInput[] = [];

    if (state.warmingUp) return [];

    if (holding) {
      holdBars++;
      if (price > peakPrice) peakPrice = price;
      if (insuring) {
        if (holdBars >= 5) {
          insuring = false;
          orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        return orders;
      }
      // Add the second tranche only while the trend is still intact: pyramiding into a
      // trend that has already rolled over (fast EMA back under the slow one) pays the
      // round-trip costs on the full size for a position the exit is about to close.
      if (!added && price >= entryPrice * (1 + ADD_AT) && emaFast > emaSlow! && state.cash >= 1_000_000n) {
        added = true;
        orders.push({ side: 'buy', symbol, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
      const stop =
        price < entryPrice * (1 - HARD_STOP) ||
        price < peakPrice * (1 - TRAIL) ||
        emaFast < emaSlow! * (1 - BAND_OUT);
      const budgetStop = dayRet < -BUDGET_STOP;
      if (holdBars >= MIN_HOLD && (stop || budgetStop)) {
        if (price < entryPrice) losses++;
        cooldown = COOLDOWN;
        holdBars = 0;
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    // Flat.
    if (dayRet < -LOSS_BUDGET) done = true;
    if (done) return [];
    if (cooldown > 0) {
      cooldown--;
      return [];
    }
    if (!traded && !insuring && scoredSeq >= INSURANCE_BAR) {
      insuring = true;
      entryPrice = price;
      peakPrice = price;
      holdBars = 0;
      const spend = state.cash < INSURANCE_USD ? state.cash : INSURANCE_USD;
      if (spend >= 1_000_000n) orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      return orders;
    }
    let strong =
      scoredSeq >= SLOW &&
      emaFast > emaSlow! * (1 + BAND_IN) &&
      efficiencyRatio() >= ER_MIN;
    if (strong && losses >= 1) {
      const hi = Math.max(...closes.slice(-240));
      strong = price >= hi;
    }
    if (strong && scoredSeq <= LAST_ENTRY) {
      confirm++;
      if (confirm >= CONFIRM) {
        confirm = 0;
        entryPrice = price;
        peakPrice = price;
        holdBars = 0;
        added = false;
        const spend = (state.cash * FIRST_FRAC_NUM) / 100n;
        if (spend >= 1_000_000n) orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    } else {
      confirm = 0;
    }
    return orders;
  },
});
