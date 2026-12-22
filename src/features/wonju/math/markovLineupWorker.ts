// Web Worker: Exact 7-inning cyclic absorbing Markov chain + Multi-start 2-opt ML Lineup Optimizer

interface LineupReq {
  requestId?: number;
  probs: number[][]; // K batters x [1B, 2B, 3B, HR, BB_HBP, SO, OUT]
  adv: number;
  pRoe: number;
  sbWp?: number;
  sbRates?: number[]; // player-specific EB shrunk SB advancement prob per on-base PA
  csRates?: number[]; // player-specific EB shrunk CS out prob per on-base PA
  obps?: number[];
  opss?: number[];
}

// Reusable typed-array workspace to avoid thousands of per-step Float64Array(24) allocations
let bufK = 0;
let muBuf = new Float64Array(0);
let tBuf = new Float64Array(0);
let curBuf = new Float64Array(0);
let nxtBuf = new Float64Array(0);
let uBuf = new Float64Array(0);
let nuBuf = new Float64Array(0);

function ensureBuffers(K: number) {
  if (K <= bufK) return;
  bufK = K;
  muBuf = new Float64Array(K);
  tBuf = new Float64Array(K * K);
  curBuf = new Float64Array(K * 24);
  nxtBuf = new Float64Array(K * 24);
  uBuf = new Float64Array(K);
  nuBuf = new Float64Array(K);
}

function advanceFreeBase(bases: number): { nb: number; runs: number } {
  const b1 = bases & 1;
  const b2 = (bases >> 1) & 1;
  const b3 = (bases >> 2) & 1;
  const runs = b3;
  const nb = (b1 << 1) | (b2 << 2);
  return { nb, runs };
}

function evaluateLineup7(
  order: number[],
  probs: number[][],
  adv: number,
  pRoe: number,
  sbRates?: number[],
  csRates?: number[],
  defaultSbWp = 0
): number {
  const K = order.length;
  ensureBuffers(K);
  muBuf.fill(0, 0, K);
  tBuf.fill(0, 0, K * K);

  const slotQ: { s: number; runs: number; p: number }[][][] = order.map((idx) => {
    const [p1b, p2b, p3b, phr, pbb, pso, pout] = probs[idx];
    const sbWp = sbRates ? sbRates[idx] : defaultSbWp;
    const pCs = csRates ? csRates[idx] : 0;
    const pTrueOut = pout * (1 - pRoe);
    const pErr = pout * pRoe;
    const states: { s: number; runs: number; p: number }[][] = Array.from({ length: 24 }, () => []);
    for (let outs = 0; outs < 3; outs++) {
      for (let bases = 0; bases < 8; bases++) {
        const s = outs * 8 + bases;
        const push = (no: number, nb: number, r: number, p: number) => {
          if (p <= 0) return;
          if (no >= 3) {
            states[s].push({ s: 24, runs: r, p });
            return;
          }
          if ((sbWp > 0 || pCs > 0) && nb > 0) {
            const fb = advanceFreeBase(nb);
            const stay = Math.max(0, 1 - sbWp - pCs);
            if (stay > 0) states[s].push({ s: no * 8 + nb, runs: r, p: p * stay });
            if (sbWp > 0) states[s].push({ s: no * 8 + fb.nb, runs: r + fb.runs, p: p * sbWp });
            if (pCs > 0) {
              if (no + 1 >= 3) {
                states[s].push({ s: 24, runs: r, p: p * pCs });
              } else {
                const leadMask = nb & 4 ? 4 : nb & 2 ? 2 : 1;
                states[s].push({ s: (no + 1) * 8 + (nb & ~leadMask), runs: r, p: p * pCs });
              }
            }
          } else {
            states[s].push({ s: no * 8 + nb, runs: r, p });
          }
        };
        const b1 = bases & 1, b2 = (bases >> 1) & 1, b3 = (bases >> 2) & 1;
        push(outs, 1 | (b1 << 1) | (b2 << 2), b3, p1b * (1 - adv));
        push(outs, 1 | (b1 << 2), b2 + b3, p1b * adv);
        push(outs, 2 | (b1 << 2), b2 + b3, p2b * (1 - adv));
        push(outs, 2, b1 + b2 + b3, p2b * adv);
        push(outs, 4, b1 + b2 + b3, p3b);
        push(outs, 0, b1 + b2 + b3 + 1, phr);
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

  const activeLen = K * 24;
  for (let start = 0; start < K; start++) {
    let cur = curBuf;
    let nxt = nxtBuf;
    cur.fill(0, 0, activeLen);
    cur[start * 24] = 1;
    let expR = 0;
    const tRowOffset = start * K;
    for (let step = 0; step < 52; step++) {
      nxt.fill(0, 0, activeLen);
      let mass = 0;
      for (let slot = 0; slot < K; slot++) {
        const vecOffset = slot * 24;
        const trans = slotQ[slot];
        const nextSlotOffset = ((slot + 1) % K) * 24;
        const nextSlot = (slot + 1) % K;
        for (let s = 0; s < 24; s++) {
          const w = cur[vecOffset + s];
          if (w < 1e-8) continue;
          const edges = trans[s];
          for (let e = 0; e < edges.length; e++) {
            const { s: ns, runs, p } = edges[e];
            const wp = w * p;
            expR += wp * runs;
            if (ns === 24) {
              tBuf[tRowOffset + nextSlot] += wp;
            } else {
              nxt[nextSlotOffset + ns] += wp;
              mass += wp;
            }
          }
        }
      }
      const tmp = cur;
      cur = nxt;
      nxt = tmp;
      if (mass < 1e-5) break;
    }
    muBuf[start] = expR;
  }

  let u = uBuf;
  let nu = nuBuf;
  u.fill(0, 0, K);
  u[0] = 1;
  let totalRuns = 0;
  for (let inn = 0; inn < 7; inn++) {
    nu.fill(0, 0, K);
    for (let j = 0; j < K; j++) {
      const uj = u[j];
      totalRuns += uj * muBuf[j];
      const rowOffset = j * K;
      for (let k = 0; k < K; k++) nu[k] += uj * tBuf[rowOffset + k];
    }
    const tmp = u;
    u = nu;
    nu = tmp;
  }
  return totalRuns;
}

self.onmessage = (ev: MessageEvent<LineupReq>) => {
  const { requestId, probs, adv, pRoe, sbWp = 0, sbRates, csRates, obps, opss } = ev.data;
  const K = probs.length;
  const baseOrder = Array.from({ length: K }, (_, i) => i);
  const startRuns = evaluateLineup7(baseOrder, probs, adv, pRoe, sbRates, csRates, sbWp);

  const starts: number[][] = [baseOrder];
  if (obps && obps.length === K) {
    starts.push([...baseOrder].sort((a, b) => obps[b] - obps[a]));
  }
  if (opss && opss.length === K) {
    starts.push([...baseOrder].sort((a, b) => opss[b] - opss[a]));
  }

  let bestOrder = [...baseOrder];
  let bestVal = startRuns;
  const history: number[] = [Number(startRuns.toFixed(4))];

  for (const st of starts) {
    let cur = [...st];
    let curVal = evaluateLineup7(cur, probs, adv, pRoe, sbRates, csRates, sbWp);
    if (curVal > bestVal) {
      bestVal = curVal;
      bestOrder = [...cur];
    }
    history.push(Number(bestVal.toFixed(4)));

    let improved = true;
    let passes = 0;
    while (improved && passes < 6) {
      improved = false;
      passes += 1;
      for (let i = 0; i < K; i++) {
        for (let j = i + 1; j < K; j++) {
          const cand = [...cur];
          [cand[i], cand[j]] = [cand[j], cand[i]];
          const val = evaluateLineup7(cand, probs, adv, pRoe, sbRates, csRates, sbWp);
          if (val > curVal + 1e-4) {
            cur = cand;
            curVal = val;
            improved = true;
            if (val > bestVal) {
              bestVal = val;
              bestOrder = [...cand];
            }
            history.push(Number(bestVal.toFixed(4)));
          }
        }
      }
    }
  }

  self.postMessage({
    requestId,
    baselineRuns: Number(startRuns.toFixed(3)),
    bestRuns: Number(bestVal.toFixed(3)),
    gainRuns: Number((bestVal - startRuns).toFixed(3)),
    bestOrder,
    history,
  });
};