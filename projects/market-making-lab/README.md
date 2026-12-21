# Market-Making Lab

A simulated market in which a trading agent learns how to quote prices.

- **`src/book.js`** A limit order book with price-time priority: resting, crossing, partial fills, immediate-or-cancel and cancel.
- **`src/market.js`** A market built on the book. A hidden true value moves at random, by more in volatile periods than in calm ones. Informed traders trade only when a quote is on the wrong side of the new value. Uninformed traders trade at random and take closer quotes more often. Competing dealers quote 3 ticks wide.
- **`src/agents.js`** Quoting strategies: fixed quotes, two hand-written rules, and tabular Q-learning agents. Also the two signals an agent can work out for itself: realised volatility and toxic fills.
- **`src/regimes.js`** A regime filter (a hidden Markov model): a running probability of each volatility level, worked out from price moves. Also the fit that learns the levels from prices.
- **`app.js`** The page code. The live page is at https://edgarcoates.github.io/projects/market-making-lab.html and runs this same code in the browser.

No dependencies. Needs Node 20 or later.

## Run it

```bash
npm test
```

```bash
npm run experiment
```

`npm test` runs 37 tests of the order book, the market's accounting, the signals, the regime filter and the agents. `npm run experiment` trains the agents, tests every strategy on the same 5,000 episodes, and rewrites `results.json` and `results.js`, which hold every number shown on the page. Runs are seeded, so the output is the same each time.

## Four agents

All four use the same learning method. They differ in what they can see.

| Agent | What it sees |
|---|---|
| Sees inventory only | Its position. |
| Told the market's state | Its position, and whether the market is calm or volatile. It is handed the true answer, which no real trader has. |
| Reads its own signals | Its position, and two things it works out from its own screen: realised volatility and toxic fills. It is told nothing. |
| Reads the regime filter | Its position, and whether a regime filter thinks the market is volatile. It is told nothing. |

**Realised volatility.** The average size of the last 8 moves in the reference price. Above 1.3 ticks counts as high. Checked against the true state, this is right on 80% of steps: it lags every switch between calm and volatile.

**Toxic fills.** A fill is toxic if the next reference price is worse than the fill price: we bought and the price then fell below our bid, or the mirror image. The agent counts its toxic fills over the last 20 steps (none, one, two or more). The signal flags 68% of fills from informed traders and 6% of fills from uninformed ones.

## The regime filter

The 8-move average is a crude guess at the market's state. The standard tool for a market that switches between hidden states is a hidden Markov model. The filter keeps a probability for each volatility level and updates it after every price move, in two steps.

1. **Reweight.** Multiply each level's probability by how likely that level makes the move just seen, then rescale so they sum to 1. A big move raises the probability of volatile; a small one lowers it.
2. **Allow for a switch.** The market may change before the next move, so shift a little probability between neighbouring levels.

One step by hand, with levels of 1.0 and 2.4 ticks and a 4% switch rate. Start at 50% volatile and see a 3-tick move:

- How likely is a 3-tick move? Calm: exp(−3² ÷ 2) = 0.011. Volatile: exp(−(3 ÷ 2.4)² ÷ 2) ÷ 2.4 = 0.191.
- Reweight: 0.5 × 0.191 ÷ (0.5 × 0.191 + 0.5 × 0.011) = 94.5% volatile.
- Allow for a switch: 0.945 × 0.96 + 0.055 × 0.04 = 90.9% volatile.

**The filter is not told the levels or the switch rate.** `fitRegimes` learns them from the price moves of 1,000 training episodes (the Baum-Welch method). It repeats two steps: use the current numbers to work out the probability of each level at every step, then re-estimate the numbers from those probabilities. It found 1.08 and 2.43 ticks and a 3.9% switch rate. The true values are 1.0, 2.4 and 4%. The calm level comes out slightly high because prices are rounded to whole ticks.

**How good is it?** The agent treats the market as volatile when the probability is above 50%. That is right on 83% of steps, against 80% for the 8-move average. The filter uses the market's true structure, so this is close to the best any reading of prices can do here: one price move says little about which state produced it, and the state changes every 25 steps on average.

## Results

Ticks of profit per 200-step episode, 5,000 test episodes, 40% of traders informed.

| Strategy | Mean | Std dev | Mean ÷ sd | 5th percentile | Episodes lost | Avg abs. inventory |
|---|---:|---:|---:|---:|---:|---:|
| Fixed, 1 tick each side | 6.34 | 108.47 | 0.06 | −198.27 | 41.9% | 3.36 |
| Fixed, 2 ticks each side | 15.22 | 89.24 | 0.17 | −142.13 | 36.1% | 2.60 |
| Rule: lean against inventory | 10.09 | 18.74 | 0.54 | −22.00 | 27.7% | 0.43 |
| Rule: lean, and step back when volatile | 13.35 | 10.32 | 1.29 | −2.00 | 7.2% | 0.20 |
| Agent that sees inventory only | 0.00 | 0.04 | 0.01 | 0.00 | 0.0% | 0.00 |
| Agent told whether the market is volatile | 13.35 | 10.32 | 1.29 | −2.00 | 7.2% | 0.20 |
| Agent reading realised volatility only | 0.00 | 0.04 | 0.01 | 0.00 | 0.0% | 0.00 |
| Agent reading toxic fills only | 0.00 | 0.04 | 0.01 | 0.00 | 0.0% | 0.00 |
| Agent reading realised volatility and toxic fills | 8.50 | 11.58 | 0.73 | −11.00 | 21.0% | 0.20 |
| Agent reading the regime filter only | 10.64 | 12.48 | 0.85 | −9.76 | 17.9% | 0.23 |
| Agent reading the regime filter and toxic fills | 8.66 | 11.02 | 0.79 | −9.97 | 19.0% | 0.19 |

- The agent that is told the state learned the same quotes as the second hand-written rule, so their results are identical.
- The agent reading its own signals earns about two-thirds as much (8.50 against 13.35), with more risk. It quotes 2 ticks each side only when realised volatility is low and it has had no toxic fill in the last 20 steps. Otherwise it steps back behind the dealers. It still leans against its inventory.
- Neither signal is enough alone. With only one of them the agent cannot tell when quoting is safe and learns not to trade, like the agent that sees inventory only.
- The regime filter helps, but less than I expected. Reading the filter alone earns 10.64, better than 8.50 and still short of 13.35. The gap that remains is missing information, not a poor estimate. Adding toxic fills to the filter made it worse (8.66).

### How much depends on the random start

The table uses one random start for training (seed 1). `node experiments/seed-check.mjs` retrains each reading agent from four starts and scores it on a separate set of episodes (seed 3):

| Agent | Start 1 | Start 2 | Start 3 | Start 4 |
|---|---:|---:|---:|---:|
| 8-move average only | 0.00 | 0.00 | 10.98 | 0.00 |
| 8-move average and toxic fills | 9.02 | 9.02 | 5.79 | 0.00 |
| Regime filter only | 11.17 | 11.17 | 11.17 | 11.17 |
| Regime filter and toxic fills | 5.69 | 9.11 | 10.03 | 10.35 |

The filter-only agent learned the same quotes every time. The others did not, so their figures in the results table depend partly on the random start. With a noisier signal, quoting and not quoting are worth almost the same, and training can settle on either.

### When the market changes

The rule is left as written. New agents are trained for each market.

| Traders informed | Told the state: mean | Mean ÷ sd | Reads its own signals: mean | Mean ÷ sd | Reads the regime filter: mean | Mean ÷ sd | Rule: mean | Mean ÷ sd |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0% | 44.34 | 2.44 | 44.34 | 2.44 | 44.34 | 2.44 | 25.62 | 1.95 |
| 10% | 35.20 | 1.92 | 34.51 | 1.90 | 35.20 | 1.92 | 22.29 | 1.81 |
| 20% | 19.20 | 1.66 | 20.39 | 1.41 | 26.65 | 1.45 | 19.20 | 1.66 |
| 30% | 16.19 | 1.50 | 14.30 | 1.09 | 14.49 | 1.14 | 16.19 | 1.50 |
| 40% | 13.35 | 1.29 | 8.50 | 0.73 | 10.64 | 0.85 | 13.35 | 1.29 |
| 50% | 10.45 | 1.10 | −0.01 | −0.03 | −0.01 | −0.03 | 10.45 | 1.10 |
| 60% | 7.41 | 0.84 | 0.00 | −0.01 | 0.00 | −0.01 | 7.41 | 0.84 |

**The agent that is told the state.** With few informed traders it keeps quoting 2 ticks each side through volatile periods, where the rule steps back, and it beats the rule on both measures. From 20% upwards it arrives at the rule's quotes.

**The agent that reads its own signals.**

- **0% to 10% informed: as good as being told.** Volatility does not matter much when almost nobody is informed, so a late signal costs nothing.
- **20%: slightly more profit, more risk.** 20.39 against 19.20, with a standard deviation of 14.4 against 11.6.
- **30% to 40%: worse.** Its volatility signal is right 80% of the time. The other 20% it is quoting into a volatile market it has not yet noticed, and informed traders pick it off.
- **50% and above: it stops quoting.** The mistakes cost more than the spread earns.

**The agent that reads the regime filter.** It matches the agent that is told at 0% and 10%. At 20% it earns more for more risk (26.65, standard deviation 18.4 against 11.6). At 30% and 40% it is ahead of the second agent and behind the one that is told. At 50% and above it also stops quoting.

The more informed traders there are, the more it matters to know the market's state at once, not a few steps late.

### A market with four volatility levels

Real volatility is not just calm or volatile. `sigmaLevels` gives the market any number of levels, and it then moves one level up or down at a time. This experiment uses 0.6, 1.0, 1.6 and 2.4 ticks, with 40% of traders informed. It is separate from everything above, which uses the two-level market.

| Strategy | Mean | Std dev | Mean ÷ sd | Episodes lost |
|---|---:|---:|---:|---:|
| Rule: lean, and step back in the two higher levels | 13.22 | 10.62 | 1.24 | 4.1% |
| Agent told the volatility level | 13.22 | 10.62 | 1.24 | 4.1% |
| Agent reading realised volatility and toxic fills | 12.50 | 11.61 | 1.08 | 12.6% |
| Agent reading the regime filter only | 12.58 | 11.36 | 1.11 | 10.2% |
| Agent reading the regime filter and toxic fills | 12.57 | 11.33 | 1.11 | 10.1% |

- The four-level filter, fitted to this market's prices, found 0.73, 1.08, 1.64 and 2.42 ticks and a 3.9% switch rate. It picks the exact level on 65% of steps and is within one level on 98%.
- It puts the market in the right half (lower two or upper two levels) on 87% of steps, against 77% for the 8-move average. That is worth little in profit: 12.58 against 12.50, with fewer losing episodes.
- The reading agents nearly catch the agent that is told. The market changes one level at a time, so a reading that is one level out is usually still on the right side of the line that matters.

### One agent for all seven markets

The agents above are retrained for each market, so each one knows its market from training. A harder test: train one reading agent on all seven markets in turn, with the same 20,000 episodes in total, and never tell it which market it is in.

| Traders informed | One agent: mean | Mean ÷ sd | One agent, volatility only: mean | Mean ÷ sd | Rule: mean | Mean ÷ sd |
|---:|---:|---:|---:|---:|---:|---:|
| 0% | 25.12 | 1.85 | 27.73 | 1.93 | 25.62 | 1.95 |
| 10% | 20.03 | 1.56 | 23.03 | 1.65 | 22.29 | 1.81 |
| 20% | 15.92 | 1.32 | 19.05 | 1.43 | 19.20 | 1.66 |
| 30% | 12.02 | 1.02 | 14.72 | 1.10 | 16.19 | 1.50 |
| 40% | 8.50 | 0.73 | 10.58 | 0.80 | 13.35 | 1.29 |
| 50% | 5.34 | 0.49 | 6.42 | 0.51 | 10.45 | 1.10 |
| 60% | 1.96 | 0.19 | 2.00 | 0.16 | 7.41 | 0.84 |

**It did not work.** The one agent earns less than the hand-written rule in all seven markets. It settled on a single cautious way of quoting (with no position, the same quotes as the agent trained for the 40% market) and used it everywhere. Adding the toxic-fill signal made it slightly worse than reading volatility alone.

**Why.** To quote well in every market it would have to work out which market it is in, and its fills do not tell it in time. The share of a market maker's fills that are toxic, over one 200-step episode with about 30 fills:

| Traders informed | 10th percentile | Median | 90th percentile |
|---:|---:|---:|---:|
| 0% | 0.04 | 0.11 | 0.20 |
| 10% | 0.09 | 0.19 | 0.31 |
| 20% | 0.13 | 0.25 | 0.38 |
| 30% | 0.18 | 0.31 | 0.44 |
| 40% | 0.22 | 0.35 | 0.49 |
| 50% | 0.27 | 0.41 | 0.54 |
| 60% | 0.31 | 0.46 | 0.59 |

Neighbouring markets overlap almost completely. An episode that shows 25% toxic fills could come from any market between 10% and 40% informed. Thirty fills are too few to tell how informed the flow is, and my toxic-fill signal only looks back 20 steps, so it cannot build up that evidence anyway.

## How the agents learn

- **What they choose:** a bid distance and an ask distance, each 1, 2 or 3 ticks from the reference price (9 quotes).
- **Situations:** inventory, clipped to −6…+6, gives 13. Being told the state doubles that to 26. Reading the two signals gives 13 × 2 × 3 = 78. In the four-level market, the filter and toxic fills give 13 × 4 × 3 = 156.
- **Score:** the profit on each fill against the new true value, minus 0.2 × inventory². The change in value of inventory already held is left out of the score: it averages zero whatever the agent does and only adds noise. Results are always measured on full profit and loss.
- **Training:** 20,000 episodes of 200 steps. Random quoting falls from 100% to 2% of steps. The learning rate falls from 0.02.

## Limits

This is a simulation. It uses no market data and the results are in ticks, not money. There is one instrument, one-lot orders, and dealers that never change their quotes. Quotes are replaced every step, so a place in the queue does not carry over.

The signal settings (8 moves, 1.3 ticks, 20 steps) are chosen numbers. I set the 1.3-tick threshold knowing how far the value moves in calm and volatile periods; a real trader would not know that. I tried toxic-fill memories of 6, 12, 20 and 40 steps on a separate set of episodes: 6 was worse and the rest were similar. The share of informed traders is fixed within each market, so toxic fills mostly help the agent spot volatile periods sooner. They do not tell it that the mix of traders has changed.

The regime filter learns the volatility levels and the switch rate from prices, but it is given the shape of the market: how many levels there are, and that the market moves one level at a time. A real market has no fixed number of levels. The four levels in the last experiment are chosen numbers.

The inventory penalty is a chosen number. A smaller penalty gives agents that earn more and take more risk than the rule.

## Not built

A slower signal (the share of toxic fills over hundreds of fills) and episodes long enough for it to settle, so that one agent could learn which market it is in.
