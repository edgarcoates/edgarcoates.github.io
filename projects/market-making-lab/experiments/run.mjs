// Reproduces every number on the project page. Run with: npm run experiment
import fs from "node:fs";
import { makeRng } from "../src/rng.js";
import { DEFAULTS, Market, ACTIONS } from "../src/market.js";
import { fixed, skewRule, cautiousRule, QAgent, Signals, train, evaluate } from "../src/agents.js";

const TRAIN_SEED = 1, TEST_SEED = 7, TEST_EPISODES = 5000, TRAIN_EPISODES = 20000;
const round = (x, dp = 2) => +x.toFixed(dp);

function histogram(pnls, lo, hi, bins) {
  const counts = new Array(bins).fill(0);
  for (const x of pnls) counts[Math.max(0, Math.min(bins - 1, Math.floor(((x - lo) / (hi - lo)) * bins)))] += 1;
  return counts;
}

function trainAgent({ seesRegime = true, reads = null, params = {} } = {}) {
  const agent = new QAgent({ seesRegime, reads });
  const curve = [];
  for (const p of train(agent, makeRng(TRAIN_SEED), { params, episodes: TRAIN_EPISODES, report: 1000 })) curve.push({ episode: p.episode, meanPnl: round(p.meanPnl) });
  return { agent, curve };
}

const blind = trainAgent({ seesRegime: false });
const full = trainAgent({ seesRegime: true });
// Agents that are told nothing about the market and read their own signals instead.
const BOTH = { vol: true, toxic: true };
const readsVol = trainAgent({ reads: { vol: true } });
const readsToxic = trainAgent({ reads: { toxic: true } });
const reader = trainAgent({ reads: BOTH });
const strategies = [
  { key: "fixed1", name: "Fixed, 1 tick each side", policy: fixed(1) },
  { key: "fixed2", name: "Fixed, 2 ticks each side", policy: fixed(2) },
  { key: "skew", name: "Rule: lean against inventory", policy: skewRule(1) },
  { key: "cautious", name: "Rule: lean, and step back when volatile", policy: cautiousRule() },
  { key: "blind", name: "Agent that sees inventory only", policy: blind.agent.policy() },
  { key: "learned", name: "Agent told whether the market is volatile", policy: full.agent.policy() },
  { key: "readsVol", name: "Agent reading realised volatility only", policy: readsVol.agent.policy() },
  { key: "readsToxic", name: "Agent reading toxic fills only", policy: readsToxic.agent.policy() },
  { key: "reader", name: "Agent reading realised volatility and toxic fills", policy: reader.agent.policy() }
];
const HIST = { lo: -200, hi: 200, bins: 40 };
const results = strategies.map((s) => {
  // Every strategy faces the same 5,000 test episodes.
  const r = evaluate(s.policy, makeRng(TEST_SEED), { episodes: TEST_EPISODES });
  return {
    key: s.key, name: s.name, mean: round(r.mean), sd: round(r.sd), ratio: round(r.ratio), p5: round(r.p5),
    lossRate: round(r.lossRate, 3), meanAbsInventory: round(r.meanAbsInventory), fillsPerEpisode: round(r.fillsPerEpisode, 1),
    histogram: histogram(r.pnls, HIST.lo, HIST.hi, HIST.bins)
  };
});

// The same comparison in markets with more or fewer informed traders. The rule stays as written;
// a new agent is trained for each market.
const sweep = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((informedShare) => {
  const params = { informedShare };
  const t = trainAgent({ params });
  const a = evaluate(t.agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const r = evaluate(cautiousRule(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const rd = evaluate(trainAgent({ reads: BOTH, params }).agent.policy(), makeRng(TEST_SEED), { episodes: TEST_EPISODES, params });
  const flat = (v) => { const d = t.agent.describe(v).find((x) => x.inventory === 0); return { bid: d.bid, ask: d.ask }; };
  return {
    informedShare,
    agent: { mean: round(a.mean), sd: round(a.sd), ratio: round(a.ratio), lossRate: round(a.lossRate, 3) },
    rule: { mean: round(r.mean), sd: round(r.sd), ratio: round(r.ratio), lossRate: round(r.lossRate, 3) },
    reader: { mean: round(rd.mean), sd: round(rd.sd), ratio: round(rd.ratio), lossRate: round(rd.lossRate, 3), fillsPerEpisode: round(rd.fillsPerEpisode, 1) },
    calmFlat: flat(false), volatileFlat: flat(true)
  };
});

// How good are the two signals? Quote 2 ticks each side on the test episodes and compare each signal
// with the truth the agent cannot see: the calm or volatile state, and whether a fill came from an informed trader.
function signalQuality() {
  const market = new Market(makeRng(TEST_SEED)), signals = new Signals();
  let steps = 0, volRight = 0, informedFills = 0, informedToxic = 0, otherFills = 0, otherToxic = 0;
  for (let ep = 0; ep < TEST_EPISODES; ep++) {
    market.reset(); signals.reset();
    while (!market.done) {
      const flag = signals.highVol;
      const out = market.step(ACTIONS[fixed(2)()]);
      steps += 1; if (flag === out.wasVolatile) volRight += 1;
      const next = Math.round(out.value);
      for (const f of out.trades) {
        if (f.maker !== "mm") continue;
        const toxic = (f.takerSide === "sell" ? next - f.price : f.price - next) < 0;
        if (f.informed) { informedFills += 1; if (toxic) informedToxic += 1; } else { otherFills += 1; if (toxic) otherToxic += 1; }
      }
      signals.update(out);
    }
  }
  return { volFlagRight: round(volRight / steps, 3), informedFillsFlaggedToxic: round(informedToxic / informedFills, 3), uninformedFillsFlaggedToxic: round(otherToxic / otherFills, 3) };
}
// The reading agent's quote with no position, for each combination of its two signals.
const readerFlat = [false, true].flatMap((highVol) => [0, 1, 2].map((toxicLevel) => {
  const d = reader.agent.describe(false, { highVol, toxicLevel }).find((x) => x.inventory === 0);
  return { highVol, toxicLevel, bid: d.bid, ask: d.ask };
}));
const settings = new Signals();

const out = {
  signals: { window: settings.window, threshold: settings.threshold, memory: settings.memory, quality: signalQuality() }, readerFlat,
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
for (const s of sweep) console.log(s.informedShare, "told", s.agent.mean, s.agent.sd, s.agent.ratio, "| reader", s.reader.mean, s.reader.sd, s.reader.ratio, "fills", s.reader.fillsPerEpisode, "| rule", s.rule.mean, s.rule.sd, s.rule.ratio, "| flat quotes calm", `${s.calmFlat.bid}/${s.calmFlat.ask}`, "volatile", `${s.volatileFlat.bid}/${s.volatileFlat.ask}`);
