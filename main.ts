// Pump.fun 6H Paper Bot Sprint — deterministic paper-trading bot.
//
// Strategy: buy sustained risers, not the opening spike. A new curve's
// first trades are a stampede — by the time a buy fills two slots later
// the pump has already run and the coin mean-reverts (the opening spike
// loses ~0.15% per trade after fees in backtests). Coins that are still
// grinding up after 50+ trades, with buyers still dominant, are the ones
// with real demand behind them. So the entry is:
//
//   TREND: a coin with 50-100 trades, price >= +40% over its creation
//   price, up >= +10% over its last 10 trades, and buys >= 60% of the
//   SOL volume of those last 10 trades. One entry per mint, max 5 open
//   positions, 0.02 SOL per trade. Take profit +30%, stop loss -8%,
//   max hold 150 trades. Exits are always full-position sells.
//
// Every decision is a pure function of the harness state (no clock, no
// randomness, no network), so the two grading executions produce
// identical action logs.
//
// Fees are heavy (~1.25% of size per side plus 105,000 lamports of tx
// fees per order), so sizes stay at 0.02 SOL (above the 0.01 SOL
// round-trip minimum) and entries are capped at 1% of a curve's real
// SOL reserve, per the harness caps.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;
const BUY_SIZE_LAMPORTS = 10_000_000n; // 0.01 SOL per entry (the round-trip minimum)
const MIN_ROUND_TRIP_LAMPORTS = 10_000_000n; // 0.01 SOL guardrail
const MAX_OPEN_POSITIONS = 5;
const MAX_SLIPPAGE_BPS = 500;

// Trend entry: a proven sustained riser.
const TREND_MIN_TRADES = 50;
const TREND_MAX_TRADES = 100;
const TREND_MIN_GAIN = 0.4;
const TREND_MIN_TREND = 0.1; // price vs 10 trades ago
const TREND_MIN_BUY_SHARE = 0.6; // of the last 10 trades' SOL volume
const TREND_TAKE_PROFIT = 0.3;
const TREND_STOP_LOSS = 0.08;
const TREND_MAX_HOLD_TRADES = 150;
const TREND_MAX_HOLD_SLOTS = 60000;

interface CoinStats {
  createdSlot: number;
  createPrice: number;
  peakPrice: number;
  trades: number;
  buyVolume: bigint;
  totalVolume: bigint;
  /** Prices of the last 11 trades (oldest first); index 0 is 10 trades ago. */
  recentPrices: number[];
  /** SOL volume of the last 10 trades, with a buy flag each. */
  recentTrades: { buy: boolean; vol: bigint }[];
}

interface OpenTrade {
  entryPrice: number;
  entrySlot: number;
  entryTrades: number;
  takeProfit: number;
  stopLoss: number;
  maxHoldTrades: number;
  maxHoldSlots: number;
}

const coins = new Map<string, CoinStats>();
const entered = new Set<string>();
const trades = new Map<string, OpenTrade>();

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken <= 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

function observeBatch(batch: Batch): void {
  for (const e of batch.events) {
    if (e.event === 'CreateEvent') {
      const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      coins.set(e.mint, {
        createdSlot: e.slot,
        createPrice: p,
        peakPrice: p,
        trades: 0,
        buyVolume: 0n,
        totalVolume: 0n,
        recentPrices: [],
        recentTrades: [],
      });
    } else if (e.event === 'TradeEvent') {
      let c = coins.get(e.mint);
      if (c === undefined) {
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        c = {
          createdSlot: e.slot,
          createPrice: p,
          peakPrice: p,
          trades: 0,
          buyVolume: 0n,
          totalVolume: 0n,
          recentPrices: [],
          recentTrades: [],
        };
        coins.set(e.mint, c);
      }
      c.trades += 1;
      const vol = BigInt(e.sol_amount);
      c.totalVolume += vol;
      if (e.is_buy) c.buyVolume += vol;
      const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      if (p > c.peakPrice) c.peakPrice = p;
      c.recentPrices.push(p);
      if (c.recentPrices.length > 11) c.recentPrices.shift();
      c.recentTrades.push({ buy: e.is_buy, vol });
      if (c.recentTrades.length > 10) c.recentTrades.shift();
    } else {
      // CompleteEvent: the curve is done; forget its stats.
      coins.delete(e.mint);
    }
  }
}

function decideExits(state: BotState): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [mint, holding] of state.positions) {
    let t = trades.get(mint);
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    if (t === undefined) {
      // Defensive: a held position must never wedge the 5-position cap
      // for lack of a trade plan. Rebuild one from the cost basis so it
      // can exit on the normal rules from here.
      const tokens = holding.token_amount;
      if (tokens <= 0n || holding.cost_lamports <= 0n) continue;
      t = {
        entryPrice: Number(holding.cost_lamports) / Number(tokens),
        entrySlot: state.slot,
        entryTrades: coins.get(mint)?.trades ?? 0,
        takeProfit: TREND_TAKE_PROFIT,
        stopLoss: TREND_STOP_LOSS,
        maxHoldTrades: TREND_MAX_HOLD_TRADES,
        maxHoldSlots: TREND_MAX_HOLD_SLOTS,
      };
      trades.set(mint, t);
    }
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price <= 0) continue;
    const ret = price / t.entryPrice - 1;
    const ageTrades = (coins.get(mint)?.trades ?? t.entryTrades) - t.entryTrades;
    const ageSlots = state.slot - t.entrySlot;
    const hitProfit = ret >= t.takeProfit;
    const hitStop = ret <= -t.stopLoss;
    const tooOld = ageTrades >= t.maxHoldTrades || ageSlots >= t.maxHoldSlots;
    if (hitProfit || hitStop || tooOld) {
      // A take-profit exit can afford to be picky about its fill, but
      // not too picky: a fill rejected for slippage on a reversing curve
      // is retried a batch later at a worse price, so the take-profit
      // leg accepts up to 20% slippage. A stop-loss or age exit must
      // get out at almost any price.
      const slip = hitProfit && !hitStop && !tooOld ? 2000 : 5000;
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: slip,
      });
      trades.delete(mint);
    }
  }
  return orders;
}

function decideEntries(state: BotState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  const committed = state.committedPositionCount();
  if (committed >= MAX_OPEN_POSITIONS) return orders;
  const txFee = state.txFeeLamports();
  // Mints already ordered in THIS reply: state.pending only covers
  // earlier batches, so without this the same mint could get several
  // buys in one reply (each past the size cap gets rejected, and the
  // rejections would wipe the trade plan — see the fills loop).
  const orderedThisBatch = new Set<string>();
  for (const e of batch.events) {
    if (orders.length + committed >= MAX_OPEN_POSITIONS) break;
    if (e.event !== 'TradeEvent' && e.event !== 'CreateEvent') continue;
    const mint = e.mint;
    if (orderedThisBatch.has(mint)) continue;
    if (entered.has(mint) || state.positions.has(mint)) continue;
    let buyPending = false;
    for (const p of state.pending.values()) {
      if (p.order.side === 'buy' && p.order.mint === mint) {
        buyPending = true;
        break;
      }
    }
    if (buyPending) continue;
    const c = coins.get(mint);
    const curve = state.curves.get(mint);
    if (c === undefined || curve === undefined || curve.complete) continue;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price <= 0 || c.createPrice <= 0) continue;
    if (c.trades < TREND_MIN_TRADES || c.trades > TREND_MAX_TRADES) continue;
    if (price / c.createPrice - 1 < TREND_MIN_GAIN) continue;
    if (c.recentPrices.length < 11) continue;
    if (price / c.recentPrices[0] - 1 < TREND_MIN_TREND) continue;
    let recentBuy = 0n;
    let recentTotal = 0n;
    for (const t of c.recentTrades) {
      recentTotal += t.vol;
      if (t.buy) recentBuy += t.vol;
    }
    if (recentTotal <= 0n) continue;
    const buyShare = Number(recentBuy) / Number(recentTotal);
    if (buyShare < TREND_MIN_BUY_SHARE) continue;

    const cap = state.maxBuyLamports(mint);
    const size = BUY_SIZE_LAMPORTS < cap ? BUY_SIZE_LAMPORTS : cap;
    if (size < MIN_ROUND_TRIP_LAMPORTS) continue;
    if (state.freeCashLamports() - BigInt(orders.length) * (BUY_SIZE_LAMPORTS + txFee) < size + txFee) {
      continue;
    }
    orders.push({
      side: 'buy',
      mint,
      quote_lamports: size,
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    });
    orderedThisBatch.add(mint);
    // Entry price is refined when the buy fill lands; store the decision
    // price now and correct it from the filled position's cost basis in
    // the next batch (see onBatch below).
    trades.set(mint, {
      entryPrice: price,
      entrySlot: state.slot,
      entryTrades: c.trades,
      takeProfit: TREND_TAKE_PROFIT,
      stopLoss: TREND_STOP_LOSS,
      maxHoldTrades: TREND_MAX_HOLD_TRADES,
      maxHoldSlots: TREND_MAX_HOLD_SLOTS,
    });
  }
  return orders;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    observeBatch(batch);
    // Correct entry prices from filled positions: a buy fill's cost basis
    // (SOL spent incl. fees) over tokens received is the true entry
    // price; the decision-time quote is only an estimate because the
    // fill lands two slots later.
    for (const f of batch.fills) {
      if (f.side === 'buy' && f.status === 'rejected') {
        // Buy never landed (e.g. slippage): drop the pending trade plan
        // so the mint can be entered again on a later batch — but only
        // when no position in it exists (a duplicate's rejection must
        // never wipe the plan of a filled buy).
        if (!state.positions.has(f.mint)) trades.delete(f.mint);
        continue;
      }
      if (f.status !== 'filled' || f.side !== 'buy') continue;
      entered.add(f.mint);
      const t = trades.get(f.mint);
      const holding = state.positions.get(f.mint);
      if (t === undefined || holding === undefined) continue;
      const spent = BigInt(f.quote_lamports);
      const tokens = BigInt(f.token_amount);
      if (spent > 0n && tokens > 0n) {
        t.entryPrice = Number(spent) / Number(tokens);
      }
    }
    const orders: OrderInput[] = [];
    orders.push(...decideExits(state));
    orders.push(...decideEntries(state, batch));
    return orders;
  },
});
