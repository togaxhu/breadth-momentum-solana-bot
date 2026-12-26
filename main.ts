// Breadth-scaled momentum rotation for the agent-fun/bars-replay/v1 hourly
// Solana replay. The hello message names the universe and caps; each batch
// carries one hourly bar per symbol, and the orders decided on a batch fill
// at the next bar's open.
//
// Strategy (long only, deterministic, no clock/randomness):
//   - Every 12 bars, score each symbol by 12-bar momentum divided by its
//     trailing 24-bar hourly volatility (risk-adjusted momentum).
//   - A symbol is eligible only in an uptrend (EMA6 above EMA18, close above
//     EMA18) and not overextended (close at most 3% above EMA18), which
//     avoids chasing a bar that has already run.
//   - Hold the top 4 eligible symbols at equal weight. Total exposure equals
//     market breadth (eligible symbols / universe), so a broad uptrend is
//     fully invested while a narrow or falling market mostly sits in cash.
//   - With nothing eligible, hold a 2% probe alternating between the two
//     least-bad symbols each rebalance, keeping the bot active at tiny size.
//   - Hourly risk exit: sell a position whose close falls 6% below its
//     highest close since entry (trailing stop), whatever the schedule says.
//   - Rebalance trades only fire past a 1.5% of equity band, so fees and
//     slippage are not paid for noise; late in a quiet run the band tightens
//     so the minimum-activity guardrail is still met by real rebalancing.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 12; // momentum window, bars
const VOL_WINDOW = 24; // volatility window, bars
const EMA_FAST = 6;
const EMA_SLOW = 18;
const TOP_N = 4;
const REBALANCE_EVERY = 12; // bars
const OVEREXTENDED = 0.03; // max close above EMA18 to still buy
const PROBE_WEIGHT = 0.02;
const TRAIL_STOP = 0.06;
const BAND = 0.015; // min weight change worth trading, fraction of equity
const TIGHT_BAND = 0.002;
const MAX_SLIPPAGE_BPS = 2500;

const closes = new Map<string, (number | null)[]>();
const emaFast = new Map<string, number>();
const emaSlow = new Map<string, number>();
const peakClose = new Map<string, number>();
let nextRebalance = LOOKBACK;
let rebalanceCount = 0;
let filledTrades = 0;

function priceOf(state: BarsState, symbol: string): number | null {
  const meta = state.symbols.get(symbol);
  const close = state.close(symbol);
  if (!meta || close === null) return null;
  return Number(close) / 10 ** meta.price_scale;
}

function volatility(symbol: string): number {
  const series = (closes.get(symbol) ?? []).filter((c): c is number => c !== null);
  const tail = series.slice(-(VOL_WINDOW + 1));
  if (tail.length < 4) return 0.01;
  const rets: number[] = [];
  for (let i = 1; i < tail.length; i++) rets.push(Math.log(tail[i] / tail[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length;
  return Math.max(Math.sqrt(variance), 0.0005);
}

interface Scored {
  symbol: string;
  score: number;
  eligible: boolean;
}

function scoreUniverse(state: BarsState): Scored[] {
  const out: Scored[] = [];
  for (const { symbol } of state.hello.symbols) {
    const series = closes.get(symbol) ?? [];
    const now = series[series.length - 1];
    const then = series[series.length - 1 - LOOKBACK];
    const fast = emaFast.get(symbol);
    const slow = emaSlow.get(symbol);
    if (now == null || then == null || fast === undefined || slow === undefined) continue;
    const momentum = now / then - 1;
    const score = momentum / (volatility(symbol) * Math.sqrt(LOOKBACK));
    const eligible =
      score > 0 && fast > slow && now > slow && now / slow - 1 <= OVEREXTENDED;
    out.push({ symbol, score, eligible });
  }
  return out;
}

function targetWeights(state: BarsState): Map<string, number> {
  const scored = scoreUniverse(state);
  const eligible = scored.filter((s) => s.eligible).sort((a, b) => b.score - a.score);
  const targets = new Map<string, number>();
  if (eligible.length === 0) {
    if (scored.length > 0) {
      const ranked = [...scored].sort((a, b) => b.score - a.score);
      const probe = ranked[rebalanceCount % Math.min(2, ranked.length)];
      targets.set(probe.symbol, PROBE_WEIGHT);
    }
    return targets;
  }
  const picks = eligible.slice(0, TOP_N);
  const breadth = eligible.length / state.hello.symbols.length;
  const cap = state.hello.caps.max_weight_bps / 10_000;
  const each = Math.min(cap, breadth / picks.length);
  for (const pick of picks) targets.set(pick.symbol, each);
  return targets;
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(LOOKBACK, state.warmupBars);
    for (const { symbol } of state.hello.symbols) closes.set(symbol, []);
  },
  onBatch(state, batch) {
    filledTrades += batch.fills.filter((f) => f.status === 'filled').length;
    for (const { symbol } of state.hello.symbols) {
      const price = priceOf(state, symbol);
      closes.get(symbol)!.push(price);
      if (price !== null && batch.bars.some((b) => b.symbol === symbol)) {
        const aF = 2 / (EMA_FAST + 1);
        const aS = 2 / (EMA_SLOW + 1);
        emaFast.set(symbol, emaFast.has(symbol) ? aF * price + (1 - aF) * emaFast.get(symbol)! : price);
        emaSlow.set(symbol, emaSlow.has(symbol) ? aS * price + (1 - aS) * emaSlow.get(symbol)! : price);
      }
    }
    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    const stopped = new Set<string>();
    for (const [symbol, position] of state.positions) {
      const price = priceOf(state, symbol);
      if (price === null) continue;
      const peak = Math.max(peakClose.get(symbol) ?? price, price);
      peakClose.set(symbol, peak);
      if (price < peak * (1 - TRAIL_STOP)) {
        orders.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        stopped.add(symbol);
        peakClose.delete(symbol);
      }
    }

    if (batch.seq >= nextRebalance) {
      nextRebalance = batch.seq + REBALANCE_EVERY;
      rebalanceCount += 1;
      const targets = targetWeights(state);
      const equity = Number(state.equity);
      const band = filledTrades < 8 && batch.seq >= 42 ? TIGHT_BAND : BAND;
      const minNotional = Number(state.hello.fees.min_notional_quote_units);
      let cashLeft = state.cash;

      for (const [symbol, position] of state.positions) {
        if (stopped.has(symbol)) continue;
        const value = Number(state.value(symbol, position.qty));
        const current = equity > 0 ? value / equity : 0;
        const target = targets.get(symbol) ?? 0;
        if (target <= 0) {
          orders.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          peakClose.delete(symbol);
        } else if (current - target > band && (current - target) * equity >= 2 * minNotional) {
          // Skip trims too small to clear the harness minimum notional.
          const fractionBps = BigInt(Math.floor(((current - target) / current) * 10_000));
          const qty = (position.qty * fractionBps) / 10_000n;
          if (qty > 0n) orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }

      for (const [symbol, target] of targets) {
        if (stopped.has(symbol)) continue;
        const held = state.positions.get(symbol);
        const value = held ? Number(state.value(symbol, held.qty)) : 0;
        const current = equity > 0 ? value / equity : 0;
        if (target - current <= band) continue;
        let notional = BigInt(Math.floor((target - current) * equity));
        const room = state.weightRoom(symbol);
        if (notional > room) notional = room;
        if (notional > cashLeft) notional = cashLeft;
        if (notional < BigInt(minNotional)) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
        cashLeft -= notional;
      }
    }

    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
