import test from "node:test";
import assert from "node:assert/strict";
import { makeRng } from "../src/rng.js";
import { Market, ACTIONS } from "../src/market.js";
import { QAgent, Signals } from "../src/agents.js";
import { RegimeFilter, switchChances, fitRegimes } from "../src/regimes.js";

const TWO = { sigmas: [1.0, 2.4], switchProb: 0.04 };

// The price moves of some episodes, as the market maker sees them (in whole ticks).
function priceMoves(params, episodes, seed = 5) {
  const m = new Market(makeRng(seed), params), all = [];
  for (let ep = 0; ep < episodes; ep++) {
    m.reset();
    const moves = [];
    while (!m.done) { const out = m.step(ACTIONS[4]); moves.push(Math.round(out.value) - out.ref); }
    all.push(moves);
  }
  return all;
}

test("the filter's probabilities always sum to 1, and it starts with equal odds", () => {
  const f = new RegimeFilter(TWO);
  assert.deepEqual(f.probs, [0.5, 0.5]);
  for (const move of [0, 3, -5, 1, 0, 0, 8]) {
    f.update(move);
    assert.ok(Math.abs(f.probs[0] + f.probs[1] - 1) < 1e-12);
  }
});

test("big moves push the filter towards volatile, and a run of small moves brings it back", () => {
  const f = new RegimeFilter(TWO);
  for (const move of [4, -5, 3]) f.update(move);
  assert.ok(f.pHigh > 0.9);
  for (let i = 0; i < 15; i++) f.update(i % 2);
  assert.ok(f.pHigh < 0.1);
});

test("one worked step of the filter matches the arithmetic done by hand", () => {
  // Equal odds, then a move of 3 ticks. Calm makes that move exp(-4.5)/1 likely, volatile exp(-0.78125)/2.4.
  const calm = 0.5 * Math.exp(-4.5), volatile = 0.5 * Math.exp(-0.5 * (3 / 2.4) ** 2) / 2.4;
  const pVolatile = volatile / (calm + volatile);                      // about 0.945 after reweighting
  const afterSwitch = pVolatile * 0.96 + (1 - pVolatile) * 0.04;       // then allow a 4% chance of a switch
  const f = new RegimeFilter(TWO);
  f.update(3);
  assert.ok(Math.abs(f.pHigh - afterSwitch) < 1e-12);
});

test("levels only switch to their neighbours, and every row of chances sums to 1", () => {
  const chance = switchChances(4, 0.04);
  assert.deepEqual(chance[0], [0.96, 0.04, 0, 0]);
  assert.deepEqual(chance[1], [0.02, 0.96, 0.02, 0]);
  for (const row of chance) assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-12);
});

test("the filter is right more often than the 8-move average, without being told the state", () => {
  const m = new Market(makeRng(13)), average = new Signals(), filtered = new Signals({ regimes: TWO });
  let averageRight = 0, filterRight = 0, steps = 0;
  for (let ep = 0; ep < 200; ep++) {
    m.reset(); average.reset(); filtered.reset();
    while (!m.done) {
      const a = average.highVol, f = filtered.highVol;
      const out = m.step(ACTIONS[8]);
      if (a === out.wasVolatile) averageRight += 1;
      if (f === out.wasVolatile) filterRight += 1;
      steps += 1;
      average.update(out); filtered.update(out);
    }
  }
  assert.ok(filterRight > averageRight);
  assert.ok(filterRight / steps > 0.8);
});

test("the volatility levels and switch rate can be learned from price moves alone", () => {
  const fit = fitRegimes(priceMoves({}, 150), 2);
  assert.ok(Math.abs(fit.sigmas[0] - 1.0) < 0.2 && Math.abs(fit.sigmas[1] - 2.4) < 0.2, JSON.stringify(fit));
  assert.ok(Math.abs(fit.switchProb - 0.04) < 0.01);
});

test("a market with four levels visits all of them and moves one level at a time", () => {
  const m = new Market(makeRng(9), { sigmaLevels: [0.6, 1.0, 1.6, 2.4] });
  const seen = new Set();
  for (let ep = 0; ep < 30; ep++) {
    m.reset();
    while (!m.done) {
      const out = m.step(ACTIONS[4]);
      seen.add(out.wasLevel);
      assert.ok(Math.abs(out.level - out.wasLevel) <= 1);
      assert.equal(out.volatile, out.level >= 2, "volatile means the upper two levels");
    }
  }
  assert.equal(seen.size, 4);
});

test("the default market is unchanged: two levels, starting calm", () => {
  const m = new Market(makeRng(42));
  assert.deepEqual(m.sigmas, [1.0, 2.4]);
  assert.equal(m.level, 0);
  assert.equal(m.volatile, false);
});

test("agents get one set of states per volatility level", () => {
  assert.equal(new QAgent({ levels: 4 }).states, 13 * 4);                                         // told the level
  assert.equal(new QAgent({ reads: { vol: true, toxic: true, volLevels: 4 } }).states, 13 * 4 * 3); // reads a four-level filter
  const told = new QAgent({ levels: 4 });
  assert.notEqual(told.state(0, true, undefined, 2), told.state(0, true, undefined, 3));
});
