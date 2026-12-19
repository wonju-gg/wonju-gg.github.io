// Web Worker: Exact 7-inning cyclic absorbing Markov chain + Simulated Annealing optimizer

interface LineupReq {
  probs: number[][]; // K batters x [1B, 2B, 3B, HR, BB_HBP, SO, OUT]
  adv: number;
  pRoe: number;
  iterations?: number;
}

function evaluateLineup7(order: number[], probs: number[][], adv: number, pRoe: number): number {
  const K = order.length;
  // Build sparse 1-inning transitions T[startSlot][endSlot] and mu[startSlot]
  const mu = new Float64Array(K);
  const T = Array.from({ length: K }, () => new Float64Array(K));

  // Precompute per-slot state transitions (24 states)
  const slotQ: { s: number; runs: number; p: number }[][][] = order.map((idx) => {
    const [p1b, p2b, p3b, phr, pbb, pso, pout] = probs[idx];
    const pTrueOut = pout * (1 - pRoe);
    const pErr = pout * pRoe;
    const states: { s: number; runs: number; p: number }[][] = Array.from({ length: 24 }, () => []);
    for (let outs = 0; outs < 3; outs++) {
      for (let bases = 0; bases < 8; bases++) {
        const s = outs * 8 + bases;
        const b1 = bases & 1, b2 = (bases >> 1) & 1, b3 = (bases >> 2) & 1;
        const push = (no: number, nb: number, r: number, p: number) => {
          if (p > 0) states[s].push({ s: no >= 3 ? 24 : no * 8 + nb, runs: r, p });
        };
        push(outs, 1 | (b1 << 1) | (b2 << 2), b3, p1b * (1 - adv));
        push(outs, 1 | (b1 << 2), b2 + b3, p1b * adv);
        push(outs, 2 | (b1 << 2), b2 + b3, p2b * (1 - adv));
        push(outs, 2, b1 + b2 + b3, p2b * adv);
        push(outs, 4, b1 + b2 + b3, p3b);
        push(outs, 0, b1 + b2 + b3 + 1, phr);
        // Forced walk
        let nbW = bases | 1, rw = 0;
        if (b1) {
          let nb2 = b2, nb3 = b3;
          if (b2) { if (b3) rw = 1; nb3 = 1; }
          nb2 = 1;
          nbW = 1 | (nb2 << 1) | (nb3 << 2);
        }
        push(outs, nbW, rw, pbb);
        push(outs, ((bases << 1) | 1) & 7, b3, pErr);
        push(outs + 1, bases, 0, pso);
        if (outs < 2 && b3) {
          const sf = 0.25 * adv;
          push(outs + 1, bases & 3, 1, pTrueOut * sf);
          push(outs + 1, bases, 0, pTrueOut * (1 - sf));
        } else {
          push(outs + 1, bases, 0, pTrueOut);
        }
      }
    }
    return states;
  });

  // Forward probability propagation for each starting batter slot
  for (let start = 0; start < K; start++) {
    let cur = Array.from({ length: K }, () => new Float64Array(24));
    cur[start][0] = 1;
    let expR = 0;
    for (let step = 0; step < 48; step++) {
      const nxt = Array.from({ length: K }, () => new Float64Array(24));
      let mass = 0;
      for (let slot = 0; slot < K; slot++) {
        const vec = cur[slot];
        const trans = slotQ[slot];
        const nextSlot = (slot + 1) % K;
        for (let s = 0; s < 24; s++) {
          const w = vec[s];
          if (w < 1e-9) continue;
          const edges = trans[s];
          for (let e = 0; e < edges.length; e++) {
            const { s: ns, runs, p } = edges[e];
            const wp = w * p;
            expR += wp * runs;
            if (ns === 24) {
              T[start][nextSlot] += wp;
            } else {
              nxt[nextSlot][ns] += wp;
              mass += wp;
            }
          }
        }
      }
      cur = nxt;
      if (mass < 1e-6) break;
    }
    mu[start] = expR;
  }

  // Exact 7-inning expected runs via u_{t+1} = T^T u_t
  let u = new Float64Array(K);
  u[0] = 1;
  let totalRuns = 0;
  for (let inn = 0; inn < 7; inn++) {
    const nu = new Float64Array(K);
    for (let j = 0; j < K; j++) {
      totalRuns += u[j] * mu[j];
      for (let k = 0; k < K; k++) nu[k] += u[j] * T[j][k];
    }
    u = nu;
  }
  return totalRuns;
}

self.onmessage = (ev: MessageEvent<LineupReq>) => {
  const { probs, adv, pRoe, iterations = 350 } = ev.data;
  const K = probs.length;
  let order = Array.from({ length: K }, (_, i) => i);
  const startRuns = evaluateLineup7(order, probs, adv, pRoe);

  let curOrder = [...order];
  let curVal = startRuns;
  let bestOrder = [...order];
  let bestVal = startRuns;
  const history: number[] = [startRuns];

  for (let it = 0; it < iterations; it++) {
    const temp = 0.08 * Math.pow(0.01, it / iterations);
    const cand = [...curOrder];
    const i = Math.floor(Math.random() * K);
    const j = Math.floor(Math.random() * K);
    if (i === j) continue;
    [cand[i], cand[j]] = [cand[j], cand[i]];
    const val = evaluateLineup7(cand, probs, adv, pRoe);
    const delta = val - curVal;
    if (delta > 0 || Math.random() < Math.exp(delta / Math.max(temp, 1e-6))) {
      curOrder = cand;
      curVal = val;
      if (val > bestVal) {
        bestVal = val;
        bestOrder = [...cand];
      }
    }
    if (it % 25 === 0) history.push(Number(bestVal.toFixed(4)));
  }

  self.postMessage({
    baselineRuns: Number(startRuns.toFixed(3)),
    bestRuns: Number(bestVal.toFixed(3)),
    gainRuns: Number((bestVal - startRuns).toFixed(3)),
    bestOrder,
    history,
  });
};