// How much do the results depend on the training seed? This trains each reading agent on four
// different seeds and scores it on a separate set of episodes (seed 3), not the test set (seed 7)
// used for the published results. Run with: node experiments/seed-check.mjs
import fs from "node:fs";
import { makeRng } from "../src/rng.js";
import { QAgent, train, evaluate } from "../src/agents.js";

const { regimes } = JSON.parse(fs.readFileSync(new URL("../results.json", import.meta.url)));
const FILTER = { regimes }, VALIDATION_SEED = 3;
const AGENTS = [
  ["8-move average only", { vol: true }, {}],
  ["8-move average and toxic fills", { vol: true, toxic: true }, {}],
  ["regime filter only", { vol: true }, FILTER],
  ["regime filter and toxic fills", { vol: true, toxic: true }, FILTER]
];
for (const [name, reads, signalSettings] of AGENTS) {
  const row = [1, 2, 3, 4].map((seed) => {
    const agent = new QAgent({ reads });
    for (const _ of train(agent, makeRng(seed), { signalSettings })) { /* run to the end */ }
    return evaluate(agent.policy(), makeRng(VALIDATION_SEED), { episodes: 3000, signalSettings }).mean.toFixed(2);
  });
  console.log(name.padEnd(32), "| mean profit by training seed 1 to 4:", row.join("  "));
}
