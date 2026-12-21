// Working out the market's hidden volatility level from price moves alone (a hidden Markov model).
//
// The model: the market sits at one of a few volatility levels. At level i a price move is a
// random number with standard deviation sigmas[i]. Each step the level changes with probability
// switchProb, and then only to a neighbouring level.
//
// The filter keeps one probability per level and updates it after every price move:
//   1. Reweight. Multiply each level's probability by how likely that level makes the move just
//      seen, then rescale so the probabilities sum to 1.
//   2. Allow for a switch. Before the next step, move a little probability between neighbours.

// How likely is a move of this size at a level with this sigma? (The normal bell curve.)
const likelihood = (move, sigma) => Math.exp(-0.5 * (move / sigma) ** 2) / sigma;

// chance[i][j]: the chance of being at level j next step, given level i now.
export function switchChances(levels, switchProb) {
  return Array.from({ length: levels }, (_, i) => Array.from({ length: levels }, (_, j) => {
    if (i === j) return 1 - switchProb;
    if (Math.abs(i - j) !== 1) return 0;
    return i === 0 || i === levels - 1 ? switchProb : switchProb / 2;
  }));
}

export class RegimeFilter {
  constructor({ sigmas, switchProb }) {
    this.sigmas = sigmas;
    this.chance = switchChances(sigmas.length, switchProb);
    this.reset();
  }
  reset() { this.probs = this.sigmas.map(() => 1 / this.sigmas.length); }   // no idea yet: equal odds
  update(move) {
    const weighted = this.probs.map((p, i) => p * likelihood(move, this.sigmas[i]));
    const total = weighted.reduce((a, b) => a + b, 0);
    const now = weighted.map((w) => w / total);
    this.probs = this.sigmas.map((_, j) => now.reduce((sum, p, i) => sum + p * this.chance[i][j], 0));
  }
  // The most likely level, and the probability that the market is in the upper half of the levels.
  get level() { return this.probs.indexOf(Math.max(...this.probs)); }
  get pHigh() { return this.probs.reduce((sum, p, i) => sum + (i >= this.probs.length / 2 ? p : 0), 0); }
}

// Learn the sigmas and the switch probability from price moves, without being told them
// (the Baum-Welch method). `episodes` is a list of episodes, each a list of price moves.
// It repeats two steps:
//   a. With the current numbers, work out for every step the probability of each level, using
//      the moves before it (the filter above) AND the moves after it.
//   b. Re-estimate. Each sigma is the typical move size over the steps given to its level.
//      The switch probability is the share of steps on which the level probably changed.
export function fitRegimes(episodes, levels, { rounds = 60 } = {}) {
  const all = episodes.flat();
  const sd = Math.sqrt(all.reduce((s, m) => s + m * m, 0) / all.length);
  let sigmas = Array.from({ length: levels }, (_, i) => sd * (0.5 + i / (levels - 1)));   // first guess: spread around the average
  let switchProb = 0.1;
  for (let round = 0; round < rounds; round++) {
    const chance = switchChances(levels, switchProb);
    const weight = new Array(levels).fill(0), squares = new Array(levels).fill(0);
    let switches = 0, steps = 0;
    for (const moves of episodes) {
      const T = moves.length;
      const like = moves.map((m) => sigmas.map((s) => likelihood(m, s)));
      // Forward: probability of each level at step t, given the moves up to t.
      const fwd = [], scale = [];
      for (let t = 0; t < T; t++) {
        const prior = t === 0 ? sigmas.map(() => 1 / levels) : sigmas.map((_, j) => fwd[t - 1].reduce((sum, p, i) => sum + p * chance[i][j], 0));
        const w = prior.map((p, i) => p * like[t][i]);
        scale.push(w.reduce((a, b) => a + b, 0));
        fwd.push(w.map((x) => x / scale[t]));
      }
      // Backward: what the later moves say about the level at step t.
      const bwd = new Array(T);
      bwd[T - 1] = sigmas.map(() => 1);
      for (let t = T - 2; t >= 0; t--) bwd[t] = sigmas.map((_, i) => sigmas.reduce((sum, _s, j) => sum + chance[i][j] * like[t + 1][j] * bwd[t + 1][j], 0) / scale[t + 1]);
      for (let t = 0; t < T; t++) {
        for (let i = 0; i < levels; i++) {
          const g = fwd[t][i] * bwd[t][i];                   // probability of level i at step t, given every move
          weight[i] += g;
          squares[i] += g * moves[t] * moves[t];
          if (t < T - 1) for (let j = 0; j < levels; j++) if (i !== j) switches += fwd[t][i] * chance[i][j] * like[t + 1][j] * bwd[t + 1][j] / scale[t + 1];
        }
        if (t < T - 1) steps += 1;
      }
    }
    sigmas = squares.map((s, i) => Math.sqrt(s / weight[i]));
    switchProb = switches / steps;
  }
  return { sigmas, switchProb };
}
