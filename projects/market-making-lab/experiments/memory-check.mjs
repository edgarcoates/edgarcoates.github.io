// How long should the agent remember a toxic fill? This trains the reading agent with four memory
// lengths and scores each on a separate set of episodes (seed 3), not the test set (seed 7) used
// for the published results. Run with: node experiments/memory-check.mjs
import { makeRng } from "../src/rng.js";
import { QAgent, train, evaluate } from "../src/agents.js";

const VALIDATION_SEED = 3, SHARES = [0.2, 0.3, 0.4, 0.5];
for (const memory of [6, 12, 20, 40]) {
  const signalSettings = { memory };
  const row = SHARES.map((informedShare) => {
    const params = { informedShare };
    const agent = new QAgent({ reads: { vol: true, toxic: true } });
    for (const _ of train(agent, makeRng(1), { params, signalSettings })) { /* run to the end */ }
    const r = evaluate(agent.policy(), makeRng(VALIDATION_SEED), { episodes: 3000, params, signalSettings });
    return `${Math.round(informedShare * 100)}% informed: ${r.mean.toFixed(1)}`;
  });
  console.log(`memory ${String(memory).padStart(2)} steps |`, row.join(" | "));
}
