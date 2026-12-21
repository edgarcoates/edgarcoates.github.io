// A simulated market for one instrument, built on the order book.
//
// Each step:
//   1. Everyone sees the reference price P: the true value V from the previous step, rounded to a tick.
//   2. Competing dealers quote P - dealerOffset and P + dealerOffset. The market maker then posts
//      one bid and one ask of size 1 at the offsets it chooses (so it queues behind dealers on a tie).
//   3. The true value moves: V += sigma * N(0, 1). The market is either calm or volatile, and
//      sigma is larger when it is volatile. The state persists and switches at random.
//      Optionally the market has more than two volatility levels (sigmaLevels). It then moves
//      one level up or down at a time.
//   4. Takers arrive (Poisson). An informed taker knows the new V and trades only when a quote is
//      mispriced against it. An uninformed taker picks a side at random and pays up to a random
//      distance from P, so tighter quotes are hit more often.
//   5. The market maker's position is marked at the new V.

import { OrderBook } from "./book.js";

export const DEFAULTS = {
  steps: 200,          // steps per episode
  sigma: 1.0,          // standard deviation of the value change per step when calm, in ticks
  sigmaVolatile: 2.4,  // the same when volatile
  switchProb: 0.04,    // chance per step that the market switches between calm and volatile
  sigmaLevels: null,   // optional: a list of volatility levels, lowest first, used instead of sigma and sigmaVolatile
  arrivals: 1.0,       // average takers per step
  informedShare: 0.4,  // fraction of takers who know the new value
  reach: 1.0,          // average distance (ticks) an uninformed taker will pay away from P
  dealerOffset: 3,     // competing dealers quote this far from P
  dealerSize: 5,
  maxInventory: 8,     // the market maker stops quoting the side that would breach this
  inventoryPenalty: 0.2  // reward penalty per unit of inventory squared, per step
};

export const OFFSETS = [1, 2, 3];
// An action is a pair (bid offset, ask offset). There are 9.
export const ACTIONS = OFFSETS.flatMap((b) => OFFSETS.map((a) => ({ bid: b, ask: a })));

export class Market {
  constructor(rng, params = {}) {
    this.rng = rng;
    this.p = { ...DEFAULTS, ...params };
    this.book = new OrderBook();
    this.reset();
  }

  reset() {
    this.t = 0;
    this.value = 100;
    this.inventory = 0;
    this.cash = 0;
    this.pnl = 0;
    // The volatility level: 0 is the calmest. The two-level market starts calm; with more levels it starts at a random one.
    this.level = this.sigmas.length > 2 ? this.rng.int(this.sigmas.length) : 0;
    this.book.clear();
    return this.inventory;
  }

  get done() { return this.t >= this.p.steps; }
  get sigmas() { return this.p.sigmaLevels ?? [this.p.sigma, this.p.sigmaVolatile]; }
  // "Volatile" means the upper half of the levels. With two levels that is simply the higher one.
  get volatile() { return this.level >= this.sigmas.length / 2; }

  // Pass record = true to also get a snapshot of the book before takers arrive (used by the page).
  step(action, record = false) {
    const { rng, p, book } = this;
    const ref = Math.round(this.value);

    book.clear();
    book.limit({ owner: "dealers", side: "buy", price: ref - p.dealerOffset, qty: p.dealerSize });
    book.limit({ owner: "dealers", side: "sell", price: ref + p.dealerOffset, qty: p.dealerSize });
    book.limit({ owner: "dealers", side: "buy", price: ref - p.dealerOffset - 1, qty: p.dealerSize * 2 });
    book.limit({ owner: "dealers", side: "sell", price: ref + p.dealerOffset + 1, qty: p.dealerSize * 2 });
    const quotes = { bid: null, ask: null };
    if (this.inventory < p.maxInventory) {
      quotes.bid = ref - action.bid;
      book.limit({ owner: "mm", side: "buy", price: quotes.bid, qty: 1 });
    }
    if (this.inventory > -p.maxInventory) {
      quotes.ask = ref + action.ask;
      book.limit({ owner: "mm", side: "sell", price: quotes.ask, qty: 1 });
    }
    const depth = record ? { bids: book.depth("buy", "mm"), asks: book.depth("sell", "mm") } : null;

    const wasVolatile = this.volatile, wasLevel = this.level;
    const newValue = this.value + this.sigmas[this.level] * rng.normal();

    const trades = [];
    let edge = 0;
    const takers = rng.poisson(p.arrivals);
    for (let i = 0; i < takers; i++) {
      let result = null, informed = false;
      if (rng.uniform() < p.informedShare) {
        informed = true;
        const ask = book.bestAsk(), bid = book.bestBid();
        if (ask !== null && newValue > ask) result = book.limit({ owner: "informed", side: "buy", price: ask, qty: 1, ioc: true });
        else if (bid !== null && newValue < bid) result = book.limit({ owner: "informed", side: "sell", price: bid, qty: 1, ioc: true });
      } else {
        const side = rng.uniform() < 0.5 ? "buy" : "sell";
        const reach = Math.floor(rng.exponential(p.reach));
        const price = side === "buy" ? ref + reach : ref - reach;
        result = book.limit({ owner: "uninformed", side, price, qty: 1, ioc: true });
      }
      if (!result) continue;
      for (const f of result.fills) {
        trades.push({ ...f, informed });
        if (f.maker !== "mm") continue;
        if (f.takerSide === "buy") { this.inventory -= f.qty; this.cash += f.price * f.qty; edge += (f.price - newValue) * f.qty; }
        else { this.inventory += f.qty; this.cash -= f.price * f.qty; edge += (newValue - f.price) * f.qty; }
      }
    }

    this.value = newValue;
    this.t += 1;
    if (rng.uniform() < p.switchProb) {
      // Move to a neighbouring level. The lowest and highest levels have only one neighbour.
      const top = this.sigmas.length - 1;
      if (this.level === 0) this.level = 1;
      else if (this.level === top) this.level = top - 1;
      else this.level += rng.uniform() < 0.5 ? 1 : -1;
    }
    const pnl = this.cash + this.inventory * this.value;
    // Learning signal: the edge on each fill against the new value, minus an inventory penalty.
    // It leaves out the revaluation of inventory already held, which averages zero whatever the
    // agent does and only adds noise. Results are always measured on full profit and loss.
    const reward = edge - p.inventoryPenalty * this.inventory * this.inventory;
    this.pnl = pnl;
    return { reward, inventory: this.inventory, volatile: this.volatile, wasVolatile, level: this.level, wasLevel, pnl, done: this.done, ref, quotes, depth, trades, value: newValue };
  }
}
