// Reproduces every number on the project page. Run with: npm run experiment
import fs from "node:fs";
import { makeRng } from "../src/rng.js";
import { DEFAULTS, Market, ACTIONS } from "../src/market.js";
import { fixed, skewRule, cautiousRule, QAgent, Signals, train, evaluate } from "../src/agents.js";
import { fitRegimes } from "../src/regimes.js";

const TRAIN_SEED = 1, TEST_SEED = 7, TEST_EPISODES = 5000, TRAIN_EPISODES = 20000;
const round = (x, dp = 2) => +x.toFixed(dp);

function histogram(pnls, lo, hi, bins) {
  const counts = new Array(bins).fill(0);
  for (const x of pnls) counts[Math.max(0, Math.min(bins - 1, Math.floor(((x - lo) / (hi - lo)) * bins)))] += 1;
  return counts;
}

function trainAgent({ seesRegime = true, reads = null, levels = 2, params = {}, informedShares = null, signalSettings = {} } = {}) {
  const agent = new QAgent({ seesRegime, reads, levels });
  const curve = [];
  for (const p of train(agent, makeRng(TRAIN_SEED), { params, informedShares, signalSettings, episodes: TRAIN_EPISODES, report: 1000 })) curve.push({ episode: p.episode, meanPnl: round(p.meanPnl) });
  return { agent, curve };
}

// The regime filter needs the market's volatility levels and its switch probability. It is not told
// them: they are fitted to the price moves of 1,000 training episodes. Quotes do not affect prices,
// so any strategy will do for collecting them.
const FIT_EPISODES = 1000;
function fitFilter(params, levels) {
  const market = new Market(makeRng(TRAIN_SEED), params), episodes = [];
  for (let ep = 0; ep < FIT_EPISODES; ep++) {
    market.reset();
    const moves = [];
    while (!market.done) { const out = market.step(ACTIONS[fixed(2)()]); moves.push(Math.round(out.value) - out.ref); }
    episodes.push(moves);
  }
  return fitRegimes(episodes, levels);
}
const regimes = fitFilter({}, 2);
const FILTER = { regimes };   // signal settings for the agents that read volatility with the filter

const blind = trainAgent({ seesRegime: false });
const full = trainAgent({ seesRegime: true });
// Agents that are told nothing about the market and read their own signals instead.
const BOTH = { vol: true, toxic: true };
const readsVol = trainAgent({ reads: { vol: true } });
const readsToxic = trainAgent({ reads: { toxic: true } });
const reader = trainAgent({ reads: BOTH });
// The same two agents, reading volatility with the regime filter instead of the 8-move average.
const filterVol = trainAgent({ reads: { vol: true }, signalSettings: FILTER });
const filterReader = trainAgent({ reads: BOTH, signalSettings: FILTER });
const strategies = [
  { key: "fixed1", name: "Fixed, 1 tick each side", policy: fixed(1) },
  { key: "fixed2", name: "Fixed, 2 ticks each side", policy: fixed(2) },
  { key: "skew", name: "Rule: lean against inventory", policy: skewRule(1) },
  { key: "cautious", name: "Rule: lean, and step back when volatile", policy: cautiousRule() },
  { key: "blind", name: "Agent that sees inventory only", policy: blind.agent.policy() },
  { key: "learned", name: "Agent told whether the market is volatile", policy: full.agent.policy() },
  { key: "readsVol", name: "Agent reading realised volatility only", policy: readsVol.agent.policy() },
  { key: "readsToxic", name: "Agent reading toxic fills only", policy: readsToxic.agent.policy() },
  { key: "reader", name: "Agent reading realised volatility and toxic fills", policy: reader.agent.policy() },
  { key: "filterVol", name: "Agent reading the regime filter only", policy: filterVol.agent.policy(), signalSettings: FILTER },
  { key: "filterReader", name: "Agent reading the regime filter and toxic fills", policy: filterReader.agent.policy(), signalSettings: FILTER }
];
const HIST = { lo: -200, hi: 200, bins: 40 };
const results = strategies.map((s) => {
  // Every strategy faces the same 5,000 test episodes.
  const r = evaluate(s.policy, makeRng(TEST_SEED), { episodes: TEST_EPISODES, signalSettings: s.signalSettings });
  return {
    key: s.key, name: s.name, mean: round(r.mean), sd: round(r.sd), ratio: round(r.ratio), p5: round(r.p5),
    lossRate: round(r.lossRate, 3), meanAbsInventory: round(r.meanAbsInventory), fillsPerEpisode: round(r.fillsPerEpisode, 1),
    histogram: histogram(r.pnls, HIST.lo, HIST.hi, HIST.bins)
  };
});

// The same comparison in markets with more or fewer informed traders. The rule stays as written;
// a new agent is trained for each market.
// One agent for all seven markets. It is trained on them in turn, with the same 20,000 episodes in
// total, and is never told which market it is in. The second one reads volatility only, to show
// what the toxic-fill signal adds.
const SHARES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
const one = trainAgent({ reads: BOTH, informedShares: SHARES });
const oneVolOnly = trainAgent({ reads: { vol: true }, informedShares: SHARES });
const sweep = SHARES.map((informedShare) => {
  const params = { informedShare };
  const t = trainAgent({ params });
  const a = evaluate(t.agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const r = evaluate(cautiousRule(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const rd = evaluate(trainAgent({ reads: BOTH, params }).agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const fr = evaluate(trainAgent({ reads: BOTH, params, signalSettings: FILTER }).agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params, signalSettings: FILTER });
  const fv = evaluate(trainAgent({ reads: { vol: true }, params, signalSettings: FILTER }).agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params, signalSettings: FILTER });
  const o = evaluate(one.agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const ov = evaluate(oneVolOnly.agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const flat = (v) => { const d = t.agent.describe(v).find((x) => x.inventory === 0); return { bid: d.bid, ask: d.ask }; };
  return {
    informedShare,
    agent: { mean: round(a.mean), sd: round(a.sd), ratio: round(a.ratio), lossRate: round(a.lossRate, 3) },
    rule: { mean: round(r.mean), sd: round(r.sd), ratio: round(r.ratio), lossRate: round(r.lossRate, 3) },
    reader: { mean: round(rd.mean), sd: round(rd.sd), ratio: round(rd.ratio), lossRate: round(rd.lossRate, 3), fillsPerEpisode: round(rd.fillsPerEpisode, 1) },
    filterVol: { mean: round(fv.mean), sd: round(fv.sd), ratio: round(fv.ratio), lossRate: round(fv.lossRate, 3), fillsPerEpisode: round(fv.fillsPerEpisode, 1) },
    filterReader: { mean: round(fr.mean), sd: round(fr.sd), ratio: round(fr.ratio), lossRate: round(fr.lossRate, 3), fillsPerEpisode: round(fr.fillsPerEpisode, 1) },
    one: { mean: round(o.mean), sd: round(o.sd), ratio: round(o.ratio), lossRate: round(o.lossRate, 3), fillsPerEpisode: round(o.fillsPerEpisode, 1) },
    oneVolOnly: { mean: round(ov.mean), sd: round(ov.sd), ratio: round(ov.ratio), lossRate: round(ov.lossRate, 3) },
    calmFlat: flat(false), volatileFlat: flat(true)
  };
});

// How good are the two signals? Quote 2 ticks each side on the test episodes and compare each signal
// with the truth the agent cannot see: the calm or volatile state, and whether a fill came from an informed trader.
function signalQuality() {
  const market = new Market(makeRng(TEST_SEED)), signals = new Signals(), filtered = new Signals(FILTER);
  let steps = 0, volRight = 0, filterRight = 0, informedFills = 0, informedToxic = 0, otherFills = 0, otherToxic = 0;
  for (let ep = 0; ep < TEST_EPISODES; ep++) {
    market.reset(); signals.reset(); filtered.reset();
    while (!market.done) {
      const flag = signals.highVol, filterFlag = filtered.highVol;
      const out = market.step(ACTIONS[fixed(2)()]);
      steps += 1; if (flag === out.wasVolatile) volRight += 1; if (filterFlag === out.wasVolatile) filterRight += 1;
      const next = Math.round(out.value);
      for (const f of out.trades) {
        if (f.maker !== "mm") continue;
        const toxic = (f.takerSide === "sell" ? next - f.price : f.price - next) < 0;
        if (f.informed) { informedFills += 1; if (toxic) informedToxic += 1; } else { otherFills += 1; if (toxic) otherToxic += 1; }
      }
      signals.update(out); filtered.update(out);
    }
  }
  return { volFlagRight: round(volRight / steps, 3), filterFlagRight: round(filterRight / steps, 3), informedFillsFlaggedToxic: round(informedToxic / informedFills, 3), uninformedFillsFlaggedToxic: round(otherToxic / otherFills, 3) };
}
// Could an agent tell which market it is in from its fills? For each market, run the lean rule (which
// always quotes) and record the share of its fills in an episode that were toxic. If the ranges for
// two markets overlap, one episode is not enough to tell them apart.
function toxicShareByMarket() {
  return SHARES.map((informedShare) => {
    const market = new Market(makeRng(TEST_SEED), { informedShare }), rule = skewRule(1);
    const shares = [];
    let fills = 0;
    for (let ep = 0; ep < 1000; ep++) {
      market.reset();
      let n = 0, toxic = 0;
      while (!market.done) {
        const out = market.step(ACTIONS[rule(market.inventory)]);
        const next = Math.round(out.value);
        for (const f of out.trades) {
          if (f.maker !== "mm") continue;
          n += 1;
          if ((f.takerSide === "sell" ? next - f.price : f.price - next) < 0) toxic += 1;
        }
      }
      fills += n;
      if (n > 0) shares.push(toxic / n);
    }
    shares.sort((a, b) => a - b);
    const at = (q) => round(shares[Math.floor(q * shares.length)]);
    return { informedShare, fillsPerEpisode: round(fills / 1000, 1), low: at(0.1), median: at(0.5), high: at(0.9) };
  });
}
// A reading agent's quote with no position, for each combination of its two signals.
const flatQuotes = (agent) => [false, true].flatMap((highVol) => [0, 1, 2].map((toxicLevel) => {
  const d = agent.describe(false, { highVol, toxicLevel }).find((x) => x.inventory === 0);
  return { highVol, toxicLevel, bid: d.bid, ask: d.ask };
}));
const readerFlat = flatQuotes(reader.agent), oneFlat = flatQuotes(one.agent);

// A market with four volatility levels instead of two, at 40% informed flow. The told agent is told
// the level. The first reading agent still uses the 8-move average (high or low). The second uses a
// four-level regime filter, fitted to this market's price moves, and acts on its most likely level.
const LEVELS = [0.6, 1.0, 1.6, 2.4];
function fourLevelMarket() {
  const params = { sigmaLevels: LEVELS };
  const fitted = fitFilter(params, LEVELS.length), settings = { regimes: fitted };
  const score = (policy, signalSettings) => {
    const r = evaluate(policy, makeRng(TEST_SEED), { episodes: TEST_EPISODES, params, signalSettings });
    return { mean: round(r.mean), sd: round(r.sd), ratio: round(r.ratio), lossRate: round(r.lossRate, 3), fillsPerEpisode: round(r.fillsPerEpisode, 1) };
  };
  const rows = [
    { key: "cautious", name: "Rule: lean, and step back in the two higher levels", ...score(cautiousRule()) },
    { key: "learned", name: "Agent told the volatility level", ...score(trainAgent({ levels: LEVELS.length, params }).agent.policy()) },
    { key: "reader", name: "Agent reading realised volatility and toxic fills", ...score(trainAgent({ reads: BOTH, params }).agent.policy()) },
    { key: "filterVol", name: "Agent reading the regime filter only", ...score(trainAgent({ reads: { vol: true, volLevels: LEVELS.length }, params, signalSettings: settings }).agent.policy(), settings) },
    { key: "filterReader", name: "Agent reading the regime filter and toxic fills", ...score(trainAgent({ reads: { ...BOTH, volLevels: LEVELS.length }, params, signalSettings: settings }).agent.policy(), settings) }
  ];
  // How well does each reading match the level the agent cannot see?
  const market = new Market(makeRng(TEST_SEED), params), signals = new Signals(), filtered = new Signals(settings);
  let steps = 0, exact = 0, near = 0, half = 0, averageHalf = 0;
  for (let ep = 0; ep < TEST_EPISODES; ep++) {
    market.reset(); signals.reset(); filtered.reset();
    while (!market.done) {
      const guess = filtered.volLevel, high = filtered.highVol, averageHigh = signals.highVol;
      const out = market.step(ACTIONS[fixed(2)()]);
      steps += 1;
      if (guess === out.wasLevel) exact += 1;
      if (Math.abs(guess - out.wasLevel) <= 1) near += 1;
      if (high === out.wasVolatile) half += 1;
      if (averageHigh === out.wasVolatile) averageHalf += 1;
      signals.update(out); filtered.update(out);
    }
  }
  return {
    levels: LEVELS, fitted: { sigmas: fitted.sigmas.map((s) => round(s)), switchProb: round(fitted.switchProb, 3) }, rows,
    quality: { levelRight: round(exact / steps, 3), withinOneLevel: round(near / steps, 3), halfRight: round(half / steps, 3), averageHalfRight: round(averageHalf / steps, 3) }
  };
}
const fourLevels = fourLevelMarket();
const settings = new Signals();

const out = {
  regimes: { sigmas: regimes.sigmas.map((s) => round(s)), switchProb: round(regimes.switchProb, 3), fittedOnEpisodes: FIT_EPISODES },
  filterTable: filterVol.agent.q.map((row) => row.map((x) => round(x, 4))), fourLevels,
  signals: { window: settings.window, threshold: settings.threshold, memory: settings.memory, quality: signalQuality() }, readerFlat, oneFlat, toxicShareByMarket: toxicShareByMarket(),
  readerTable: reader.agent.q.map((row) => row.map((x) => round(x, 4))),
  params: DEFAULTS, trainSeed: TRAIN_SEED, testSeed: TEST_SEED, testEpisodes: TEST_EPISODES, trainEpisodes: TRAIN_EPISODES,
  histogramRange: HIST, results, curve: full.curve,
  policy: { calm: full.agent.describe(false), volatile: full.agent.describe(true) },
  qtable: full.agent.q.map((row) => row.map((x) => round(x, 4))), sweep
};
fs.writeFileSync(new URL("../results.json", import.meta.url), JSON.stringify(out, null, 1));
// The same data as a module, so the page can import it without a network request.
fs.writeFileSync(new URL("../results.js", import.meta.url), "// Generated by experiments/run.mjs. Do not edit by hand.\nexport default " + JSON.stringify(out) + ";\n");
for (const r of results) console.log(r.name.padEnd(40), "mean", r.mean, "sd", r.sd, "ratio", r.ratio, "p5", r.p5, "loss", r.lossRate, "|inv|", r.meanAbsInventory, "fills", r.fillsPerEpisode);
const q = (rows) => rows.filter((d) => Math.abs(d.inventory) <= 4).map((d) => `${d.inventory}:${d.bid}/${d.ask}`).join(" ");
console.log("calm    ", q(out.policy.calm));
console.log("volatile", q(out.policy.volatile));
console.log("signal quality", JSON.stringify(out.signals.quality));
for (const x of readerFlat) console.log("reader, no position, high vol", x.highVol, "toxic level", x.toxicLevel, "->", `${x.bid}/${x.ask}`);
for (const x of out.toxicShareByMarket) console.log("toxic share of fills,", x.informedShare, "informed: 10th pct", x.low, "median", x.median, "90th pct", x.high, "fills per episode", x.fillsPerEpisode);
for (const x of oneFlat) console.log("one agent, no position, high vol", x.highVol, "toxic level", x.toxicLevel, "->", `${x.bid}/${x.ask}`);
for (const s of sweep) console.log(s.informedShare, "ONE", s.one.mean, s.one.sd, s.one.ratio, "fills", s.one.fillsPerEpisode, "| one, vol only", s.oneVolOnly.mean, s.oneVolOnly.sd, s.oneVolOnly.ratio);
for (const s of sweep) console.log(s.informedShare, "told", s.agent.mean, s.agent.sd, s.agent.ratio, "| reader", s.reader.mean, s.reader.sd, s.reader.ratio, "fills", s.reader.fillsPerEpisode, "| rule", s.rule.mean, s.rule.sd, s.rule.ratio, "| flat quotes calm", `${s.calmFlat.bid}/${s.calmFlat.ask}`, "volatile", `${s.volatileFlat.bid}/${s.volatileFlat.ask}`);
console.log("regime filter, fitted from prices:", JSON.stringify(out.regimes), "| true:", DEFAULTS.sigma, DEFAULTS.sigmaVolatile, DEFAULTS.switchProb);
for (const s of sweep) console.log(s.informedShare, "told", s.agent.mean, "| reader", s.reader.mean, s.reader.ratio, "| filter only", s.filterVol.mean, s.filterVol.sd, s.filterVol.ratio, "| filter and toxic", s.filterReader.mean, s.filterReader.sd, s.filterReader.ratio, "| rule", s.rule.mean);
console.log("four levels", JSON.stringify(fourLevels.levels), "fitted", JSON.stringify(fourLevels.fitted), "quality", JSON.stringify(fourLevels.quality));
for (const r of fourLevels.rows) console.log("  ", r.name.padEnd(52), "mean", r.mean, "sd", r.sd, "ratio", r.ratio, "loss", r.lossRate, "fills", r.fillsPerEpisode);
