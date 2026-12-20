// Quoting strategies. A strategy maps what the market maker can see to an action index. It is
// called as policy(inventory, volatile, signals):
//   inventory  its position
//   volatile   the market's true state, calm or volatile. Being told this is a cheat that only the
//              older strategies use.
//   signals    what it has worked out for itself from prices and its own fills (the Signals class)

import { ACTIONS, Market } from "./market.js";

export const indexOf = (bid, ask) => ACTIONS.findIndex((a) => a.bid === bid && a.ask === ask);

// Always quote the same distance on both sides.
export const fixed = (offset) => () => indexOf(offset, offset);

// A hand-written rule: quote `flat` ticks each side with no position. When long by `threshold`
// or more, quote a 1-tick ask and a 3-tick bid to sell down; mirror that when short.
export const skewRule = (threshold = 1, flat = 2) => (inventory) => {
  if (inventory >= threshold) return indexOf(3, 1);
  if (inventory <= -threshold) return indexOf(1, 3);
  return indexOf(flat, flat);
};

// The skew rule, plus: when the market is volatile, stop opening new positions (quote behind the
// dealers) and only quote to close an existing one.
export const cautiousRule = () => (inventory, volatile) => {
  if (!volatile) return skewRule(1, 2)(inventory);
  if (inventory > 0) return indexOf(3, 1);
  if (inventory < 0) return indexOf(1, 3);
  return indexOf(3, 3);
};

// Two things a market maker can work out from its own screen, without being told anything.
//   Realised volatility: the average size of the last `window` moves in the reference price.
//                        It counts as high above `threshold` ticks.
//   Toxic fills:         a fill is toxic if the next reference price is worse than the fill price
//                        (we bought and the price then fell below our bid, or the mirror image).
//                        We count the toxic fills in the last `memory` steps.
// The window, threshold and memory are chosen numbers, not fitted.
export class Signals {
  constructor({ window = 8, threshold = 1.3, memory = 20 } = {}) {
    this.window = window;
    this.threshold = threshold;
    this.memory = memory;
    this.reset();
  }
  reset() {
    this.step = 0;
    this.moves = [];        // absolute moves in the reference price, newest last
    this.toxicSteps = [];   // the step number of each recent toxic fill
  }
  // Call once after every step, with what Market.step returned.
  update(out) {
    this.step += 1;
    const next = Math.round(out.value);   // the reference price everyone will see next step
    this.moves.push(Math.abs(next - out.ref));
    if (this.moves.length > this.window) this.moves.shift();
    for (const f of out.trades) {
      if (f.maker !== "mm") continue;
      // Markout: what the fill is worth at the next reference price. A taker who sold, sold to us.
      const markout = f.takerSide === "sell" ? next - f.price : f.price - next;
      if (markout < 0) this.toxicSteps.push(this.step);
    }
    while (this.toxicSteps.length && this.toxicSteps[0] <= this.step - this.memory) this.toxicSteps.shift();
  }
  get realisedVol() { return this.moves.length ? this.moves.reduce((a, b) => a + b, 0) / this.moves.length : 0; }
  get highVol() { return this.realisedVol > this.threshold; }
  // 0 = no toxic fill in the last `memory` steps, 1 = one, 2 = two or more.
  get toxicLevel() { return Math.min(2, this.toxicSteps.length); }
}

const NO_SIGNALS = { highVol: false, toxicLevel: 0 };

// Tabular Q-learning. The state always includes inventory (clipped to [-clip, clip]). On top of that:
//   seesRegime  the agent is told whether the market is calm or volatile (the original agent)
//   reads       the agent is told nothing and uses its own signals instead. reads.vol adds
//               high or low realised volatility (2 levels); reads.toxic adds the toxic-fill level (3).
export class QAgent {
  constructor({ clip = 6, seesRegime = true, reads = null, table = null } = {}) {
    this.clip = clip;
    this.reads = reads;
    this.seesRegime = seesRegime && !reads;
    this.perRegime = 2 * clip + 1;
    this.volLevels = reads?.vol ? 2 : 1;
    this.toxicLevels = reads?.toxic ? 3 : 1;
    this.states = this.perRegime * (reads ? this.volLevels * this.toxicLevels : this.seesRegime ? 2 : 1);
    this.q = table ? table.map((row) => row.slice()) : Array.from({ length: this.states }, () => new Array(ACTIONS.length).fill(0));
  }
  state(inventory, volatile, signals = NO_SIGNALS) {
    const i = Math.max(-this.clip, Math.min(this.clip, inventory)) + this.clip;
    if (this.reads) {
      const vol = this.reads.vol && signals.highVol ? 1 : 0;
      const toxic = this.reads.toxic ? signals.toxicLevel : 0;
      return i + this.perRegime * (vol * this.toxicLevels + toxic);
    }
    return this.seesRegime && volatile ? i + this.perRegime : i;
  }
  greedy(inventory, volatile, signals) {
    const row = this.q[this.state(inventory, volatile, signals)];
    let best = 0;
    for (let a = 1; a < row.length; a++) if (row[a] > row[best]) best = a;
    return best;
  }
  policy() { return (inventory, volatile, signals) => this.greedy(inventory, volatile, signals); }
  // The learned quote for every inventory level, most short first.
  describe(volatile = false, signals = NO_SIGNALS) {
    const rows = [];
    for (let inv = -this.clip; inv <= this.clip; inv++) rows.push({ inventory: inv, ...ACTIONS[this.greedy(inv, volatile, signals)] });
    return rows;
  }
}

// Train for `episodes` episodes. Returns a generator so a page can draw progress as it goes.
// If `informedShares` is given, the episodes take those markets in turn, so one agent has to cope
// with all of them without being told which one it is in.
export function* train(agent, rng, { episodes = 20000, params = {}, informedShares = null, signalSettings = {}, alpha = 0.02, gamma = 0.98, epsStart = 1, epsEnd = 0.02, report = 500 } = {}) {
  const market = new Market(rng, params);
  const signals = new Signals(signalSettings);
  let window = 0;
  for (let ep = 0; ep < episodes; ep++) {
    const eps = Math.max(epsEnd, epsStart - (epsStart - epsEnd) * (ep / (episodes * 0.7)));
    const lr = alpha * (1 - 0.9 * ep / episodes);
    if (informedShares) market.p.informedShare = informedShares[ep % informedShares.length];
    market.reset();
    signals.reset();
    let s = agent.state(0, market.volatile, signals);
    while (!market.done) {
      const a = rng.uniform() < eps ? rng.int(ACTIONS.length) : agent.greedy(market.inventory, market.volatile, signals);
      const out = market.step(ACTIONS[a]);
      signals.update(out);
      const s2 = agent.state(out.inventory, out.volatile, signals);
      const future = out.done ? 0 : Math.max(...agent.q[s2]);
      agent.q[s][a] += lr * (out.reward + gamma * future - agent.q[s][a]);
      s = s2;
    }
    window += market.pnl;
    if ((ep + 1) % report === 0) {
      yield { episode: ep + 1, episodes, meanPnl: window / report, epsilon: eps, informedShare: market.p.informedShare };
      window = 0;
    }
  }
}

// Run a strategy over many episodes and summarise the profit at the end of each.
export function evaluate(policy, rng, { episodes = 2000, params = {}, signalSettings = {} } = {}) {
  const market = new Market(rng, params);
  const signals = new Signals(signalSettings);
  const pnls = [];
  let absInventory = 0, steps = 0, fills = 0;
  for (let ep = 0; ep < episodes; ep++) {
    market.reset();
    signals.reset();
    while (!market.done) {
      const out = market.step(ACTIONS[policy(market.inventory, market.volatile, signals)]);
      signals.update(out);
      absInventory += Math.abs(out.inventory);
      steps += 1;
      for (const t of out.trades) if (t.maker === "mm") fills += 1;
    }
    pnls.push(market.pnl);
  }
  const mean = pnls.reduce((x, y) => x + y, 0) / pnls.length;
  const sd = Math.sqrt(pnls.reduce((x, y) => x + (y - mean) ** 2, 0) / (pnls.length - 1));
  const sorted = pnls.slice().sort((x, y) => x - y);
  return {
    episodes, mean, sd, ratio: mean / sd,
    p5: sorted[Math.floor(0.05 * sorted.length)],
    lossRate: pnls.filter((x) => x < 0).length / pnls.length,
    meanAbsInventory: absInventory / steps,
    fillsPerEpisode: fills / episodes,
    pnls
  };
}
