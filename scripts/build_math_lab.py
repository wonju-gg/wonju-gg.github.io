#!/usr/bin/env python3
"""WONJU.GG Mathematical & Comparison Engine Offline Pipeline.

Reads ONLY cleaned JSONs from public/data/ (never touches data/raw/ or scripts/local/).
Outputs compact math artifacts into public/data/math/ and indented copies to data/out/math/.
"""

from __future__ import annotations

import gzip
import json
import math
import os
import tempfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import minimize, minimize_scalar
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import lsqr
from scipy.special import betainc as scipy_betainc
from scipy.special import digamma, gammaln
from scipy.stats import norm
from sklearn.covariance import LedoitWolf
from sklearn.decomposition import PCA
from sklearn.mixture import GaussianMixture
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DATA = ROOT / "public" / "data"
OUT_GAMES = ROOT / "data" / "out" / "games"
OUT_MATH = ROOT / "data" / "out" / "math"
PUB_MATH = PUBLIC_DATA / "math"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
PLAYER_ALIASES: dict[str, str] = (
    json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {})
    if ALIAS_PATH.exists()
    else {}
)


def resolve_player_id(pid: str) -> str:
    return PLAYER_ALIASES.get(pid, pid)


EPS = 1e-12
# 7 타석 결과: [1B, 2B, 3B, HR, BB+HBP, SO, BIP_OUT]
OUTCOME_NAMES = ["1B", "2B", "3B", "HR", "BB_HBP", "SO", "OUT"]

# ── 실측 과분산 계수 (2026-12-29, 2008~2026 · 2010 제외 · pitcher_seasons.json ≥10이닝 N≈1,986) ──
#   · 자책점(ER) 총 분산비(Pearson χ²/df, 리그·시즌 평균 대비): φ≈8.45 (통계 재검증 재현치 8.58, N=1,940)
#     — 선수 간 실제 실력 차이가 섞여 있음.
#   · 같은 투수 시즌 간 잔차 분산비(선수 평균 제거, N=1,767): φ≈3.03 → 순수 '운·경기 변동' 과분산.
#   · WHIP(H+BB/이닝) 잔차 분산비: φ≈2.35.
#   · 이벤트별 잔차 분산비: HR≈0.98 · SO≈1.08(사실상 Poisson) · BB≈1.79.
# 비교 기본값은 선수 간 차이를 이중 계상하지 않도록 잔차 과분산 기준+보수적 감쇠 3.5 (리뷰 권고치와 일치).
PITCHER_ER_OVERDISPERSION_PHI = 3.5
PITCHER_WHIP_OVERDISPERSION_PHI = 2.35
# Huber IRLS 기본값: δ=0.15 이면 관측치 53.0%가 감쇠(이상치가 아니라 정상 기록 다수),
# δ=0.32 이면 18.8%로 완화(실측 2026-12-29, 타자 OPS LMM n=9,654).
HUBER_DELTA_DEFAULT = 0.32


# ----------------------------------------------------------------------------
# 0. Null-safe utilities & schema adapters
# ----------------------------------------------------------------------------
def num_or_none(v: Any) -> float | None:
    if v is None or v == "":
        return None
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def safe_int(v: Any, default: int = 0) -> int:
    n = num_or_none(v)
    return int(round(n)) if n is not None else default


def is_valid_batter_row(r: dict) -> bool:
    return bool(r.get("player_id") and r.get("season") is not None and safe_int(r.get("pa")) > 0)


def is_valid_pitcher_row(r: dict) -> bool:
    return bool(r.get("player_id") and r.get("season") is not None and safe_int(r.get("outs")) > 0)


def stratum_key(r: dict) -> str:
    return f"{r['season']}|{r.get('league_group_code', '0')}"


def batter_outcome_vec(r: dict) -> np.ndarray | None:
    """Returns [1B, 2B, 3B, HR, BB+HBP, SO, BIP_OUT] or None if inconsistent."""
    ab = num_or_none(r.get("ab"))
    h = num_or_none(r.get("h"))
    d2 = num_or_none(r.get("d2"))
    d3 = num_or_none(r.get("d3"))
    hr = num_or_none(r.get("hr"))
    bb = num_or_none(r.get("bb"))
    hbp = num_or_none(r.get("hbp"))
    so = num_or_none(r.get("so"))
    sf = num_or_none(r.get("sf")) or 0.0
    if any(x is None for x in (ab, h, d2, d3, hr, bb, hbp, so)):
        return None
    assert ab is not None and h is not None and d2 is not None and d3 is not None
    assert hr is not None and bb is not None and hbp is not None and so is not None
    s1 = h - d2 - d3 - hr
    bip_out = ab - h - so + sf
    if s1 < 0 or bip_out < 0:
        return None
    vec = np.array([s1, d2, d3, hr, bb + hbp, so, bip_out], dtype=np.float64)
    return vec if vec.sum() > 0 else None


def pitcher_outcome_vec(r: dict) -> np.ndarray | None:
    """Returns [H_est_1B, ..., or collapsed 4-cat: H_nonHR, HR, BB+HBP, SO, OUT_BIP]."""
    ab = num_or_none(r.get("ab"))
    h = num_or_none(r.get("h"))
    hr = num_or_none(r.get("hr"))
    bb = num_or_none(r.get("bb"))
    hbp = num_or_none(r.get("hbp"))
    so = num_or_none(r.get("so"))
    sf = num_or_none(r.get("sf")) or 0.0
    if any(x is None for x in (ab, h, hr, bb, hbp, so)):
        return None
    assert ab is not None and h is not None and hr is not None
    assert bb is not None and hbp is not None and so is not None
    if h < hr:
        return None
    bip_out = ab - h - so + sf
    if bip_out < 0:
        return None
    # Note: HTML pitcher table lacks 2B/3B allowed; HR/non-HR hits kept cleanly separated.
    vec = np.array([h - hr, hr, bb + hbp, so, bip_out], dtype=np.float64)
    return vec if vec.sum() > 0 else None


# ----------------------------------------------------------------------------
# 1. Empirical Bayes: Dirichlet-Multinomial (Minka 2000) + Beta-Binomial (Kleinman 1973)
# ----------------------------------------------------------------------------
def fit_dirichlet_minka(X: np.ndarray, max_iter: int = 200, tol: float = 1e-6) -> np.ndarray:
    """Fits Dirichlet concentration alpha for rows of count matrix X (I x K)."""
    totals = X.sum(axis=1)
    mask = totals > 0
    X = X[mask]
    totals = totals[mask]
    K = X.shape[1]
    if len(X) < 15:
        pi = (X.sum(axis=0) + 1.0) / (totals.sum() + K)
        return np.clip(pi * 40.0, 1e-2, None)

    pi = (X.sum(axis=0) + 0.5) / (totals.sum() + 0.5 * K)
    # Kleinman-style initialization for concentration M
    alpha = np.clip(pi * 60.0, 1e-2, None)

    for _ in range(max_iter):
        s = alpha.sum()
        num = np.sum(digamma(X + alpha) - digamma(alpha), axis=0)
        den = np.sum(digamma(totals + s) - digamma(s))
        if den <= EPS:
            break
        alpha_new = np.clip(alpha * (num / den), 1e-3, 5000.0)
        if np.max(np.abs(alpha_new - alpha)) < tol:
            alpha = alpha_new
            break
        alpha = alpha_new
    return alpha


def fit_beta_binomial_mom(k: np.ndarray, n: np.ndarray, min_m: float = 10.0, max_m: float = 600.0) -> tuple[float, float]:
    """Kleinman (1973) weighted moment estimator for Beta(a0, b0)."""
    mask = n > 0
    k, n = k[mask].astype(float), n[mask].astype(float)
    I = len(n)
    N = n.sum()
    if I < 10 or N <= 0:
        pi = float(np.clip((k.sum() + 1) / (N + 2), 1e-3, 1 - 1e-3))
        return pi * 50.0, (1 - pi) * 50.0
    pi = float(np.clip(k.sum() / N, 1e-4, 1 - 1e-4))
    p_hat = k / n
    S = float(np.sum(n * (p_hat - pi) ** 2))
    W2 = float(np.sum(n ** 2))
    denom = (N - W2 / N) - (I - 1)
    if denom <= EPS:
        M = 50.0
    else:
        rho = (S / (pi * (1 - pi)) - (I - 1)) / denom
        if rho <= 1e-4:
            M = max_m
        elif rho >= 0.99:
            M = min_m
        else:
            M = float(np.clip((1 - rho) / rho, min_m, max_m))
    return pi * M, (1 - pi) * M


def fit_gamma_poisson_mom(y: np.ndarray, exposure: np.ndarray) -> tuple[float, float]:
    """Moment estimator for Gamma(shape=a0, rate=b0) prior of Poisson rate lambda = y / exposure."""
    mask = exposure > 0
    y, E = y[mask].astype(float), exposure[mask].astype(float)
    if len(E) < 10 or E.sum() <= 0:
        lam = max((y.sum() + 1.0) / (E.sum() + 1.0), 1e-3)
        return lam * 15.0, 15.0
    lam = float(np.clip(y.sum() / E.sum(), 1e-4, 100.0))
    # Unbiased-ish variance of rate minus Poisson sampling variance
    rates = y / E
    w = E / E.sum()
    emp_var = float(np.sum(w * (rates - lam) ** 2))
    samp_var = float(np.sum(w * (lam / E)))
    tau2 = max(emp_var - samp_var, (lam * 0.12) ** 2)
    a0 = float(np.clip((lam ** 2) / tau2, 0.5, 200.0))
    b0 = float(a0 / lam)
    return a0, b0


def js_divergence(p: np.ndarray, q: np.ndarray) -> float:
    p = np.clip(p, EPS, 1.0)
    q = np.clip(q, EPS, 1.0)
    p /= p.sum()
    q /= q.sum()
    m = 0.5 * (p + q)
    kl_pm = float(np.sum(p * np.log(p / m)))
    kl_qm = float(np.sum(q * np.log(q / m)))
    return math.sqrt(max(0.0, 0.5 * (kl_pm + kl_qm)))


def log_bayes_factor_bb(xA: float, nA: float, xB: float, nB: float, a0: float, b0: float) -> float:
    def log_beta(a: float, b: float) -> float:
        return float(gammaln(a) + gammaln(b) - gammaln(a + b))
    return (
        log_beta(a0 + xA, b0 + nA - xA)
        + log_beta(a0 + xB, b0 + nB - xB)
        - log_beta(a0, b0)
        - log_beta(a0 + xA + xB, b0 + nA + nB - xA - xB)
    )


def exact_prob_gamma_gt(aA: float, bA: float, aB: float, bB: float, phi: float = 1.0) -> float:
    """Exact P(lambda_A > lambda_B) for Gamma(shape, rate) via regularized incomplete beta.

    Overdispersion (Negative-Binomial / quasi-Poisson: Var = phi * mean) is handled by
    inflating the Gamma posterior variance by phi while keeping its mean:
    Gamma(a, b) -> Gamma(a / phi, b / phi). At phi = 1.0 this is the pure Poisson-Gamma case.
    """
    phi_f = float(phi)
    phi_eff = phi_f if (math.isfinite(phi_f) and phi_f > 0.0) else 1.0
    aA_s, bA_s, aB_s, bB_s = aA / phi_eff, bA / phi_eff, aB / phi_eff, bB / phi_eff
    return float(scipy_betainc(aB_s, aA_s, bB_s / (bA_s + bB_s)))


def compare_pitcher_rate_gt(aA: float, bA: float, aB: float, bB: float, phi: float = PITCHER_ER_OVERDISPERSION_PHI) -> float:
    """P(lambda_A > lambda_B) for pitcher rate posteriors with the measured ER overdispersion φ=3.5."""
    return exact_prob_gamma_gt(aA, bA, aB, bB, phi=phi)


def odds_ratio_matchup(batter_probs: np.ndarray, pitcher_probs: np.ndarray, league_probs: np.ndarray) -> np.ndarray:
    """Tango (2007) multi-outcome odds-ratio matchup — Python reference mirroring
    `oddsRatioMatchup()` in src/features/wonju/math/bayesianCompare.ts."""
    b = np.asarray(batter_probs, dtype=np.float64)
    p = np.asarray(pitcher_probs, dtype=np.float64)
    l = np.asarray(league_probs, dtype=np.float64)

    def odds(x: np.ndarray) -> np.ndarray:
        c = np.clip(x, 1e-6, 1.0 - 1e-6)
        return c / (1.0 - c)

    o = (odds(b) * odds(p)) / odds(l)
    raw = o / (1.0 + o)
    return raw / max(float(raw.sum()), EPS)


# ----------------------------------------------------------------------------
# 2. Cross-Era & Cross-Division Linear Mixed-Effects (Huber IRLS + Ridge LSQR)
# ----------------------------------------------------------------------------
def fit_era_division_lmm(
    player_ids: list[str],
    strata: list[str],
    tenures: np.ndarray,
    y: np.ndarray,
    exposures: np.ndarray,
    kappa: float = 35.0,
    lam_player: float = 2.5,
    lam_stratum: float = 0.5,
    huber_delta: float = HUBER_DELTA_DEFAULT,
    n_irls: int = 8,
    ref_stratum: str | None = None,
) -> dict[str, Any]:
    """Solves y_is = mu + theta_i + gamma_s + b1*tau + b2*tau^2 via sparse Huber-Ridge LSQR.

    huber_delta 기본 0.32: 실측 δ=0.15에서 53.0%가 감쇠되던 것을 18.8%로 완화.
    (연차·연도·선수 효과는 구조적으로 겹쳐 해가 유일하지 않음 — Ridge 고정 + 한계 명시.)
    """
    uniq_p = sorted(set(player_ids))
    uniq_s = sorted(set(strata))
    if ref_stratum not in uniq_s:
        ref_stratum = uniq_s[-1]
    free_s = [s for s in uniq_s if s != ref_stratum]

    p_idx = {p: i for i, p in enumerate(uniq_p)}
    s_idx = {s: i for i, s in enumerate(free_s)}
    n_obs = len(y)
    n_p = len(uniq_p)
    n_s = len(free_s)
    # Columns: [mu(1), tau(1), tau^2(1), theta(n_p), gamma(n_s)]
    n_cols = 3 + n_p + n_s
    mu0 = float(np.average(y, weights=exposures))
    tau_c = tenures - np.mean(tenures)
    tau2_c = (tau_c ** 2) - np.mean(tau_c ** 2)

    base_w = exposures / (exposures + kappa)
    irls_w = np.ones(n_obs, dtype=np.float64)

    A = lil_matrix((n_obs + n_p + n_s, n_cols), dtype=np.float64)
    for i in range(n_obs):
        A[i, 0] = 1.0
        A[i, 1] = tau_c[i]
        A[i, 2] = tau2_c[i]
        A[i, 3 + p_idx[player_ids[i]]] = 1.0
        if strata[i] in s_idx:
            A[i, 3 + n_p + s_idx[strata[i]]] = 1.0
    for j in range(n_p):
        A[n_obs + j, 3 + j] = math.sqrt(lam_player)
    for j in range(n_s):
        A[n_obs + n_p + j, 3 + n_p + j] = math.sqrt(lam_stratum)
    A_csr = A.tocsr()

    sol = np.zeros(n_cols, dtype=np.float64)
    for _ in range(n_irls):
        rw = np.sqrt(np.concatenate([base_w * irls_w, np.ones(n_p + n_s)]))
        Aw = A_csr.multiply(rw[:, None])
        bw = np.concatenate([y - mu0, np.zeros(n_p + n_s)]) * rw
        sol = lsqr(Aw, bw, atol=1e-8, btol=1e-8)[0]
        resid = (y - mu0) - A_csr[:n_obs] @ sol
        abs_r = np.abs(resid)
        irls_w = np.where(abs_r <= huber_delta, 1.0, huber_delta / np.maximum(abs_r, EPS))

    strata_effects = {ref_stratum: 0.0}
    for s, j in s_idx.items():
        strata_effects[s] = round(float(sol[3 + n_p + j]), 4)

    # Count dual-stratum bridge players for identifiability transparency
    player_strata = defaultdict(set)
    for p, s in zip(player_ids, strata):
        player_strata[p].add(s)
    bridge_players = sum(1 for ss in player_strata.values() if len(ss) >= 2)

    return {
        "refStratum": ref_stratum,
        "intercept": round(float(mu0 + sol[0]), 4),
        "tenureSlope": round(float(sol[1]), 5),
        "tenureQuad": round(float(sol[2]), 6),
        "strataEffects": strata_effects,
        "bridgePlayerCount": bridge_players,
        "obsCount": n_obs,
        "huberDelta": float(huber_delta),
        "huberDownweightedFrac": round(float(np.mean(abs_r > huber_delta)), 4),
    }


def quantile_map_table(vals: np.ndarray, grid_q: np.ndarray) -> list[float]:
    return [round(float(x), 4) for x in np.quantile(vals, grid_q)]


# ----------------------------------------------------------------------------
# 3. Ledoit-Wolf ZCA Similarity + GMM Soft Archetypes + UMAP/PCA + DTW
# ----------------------------------------------------------------------------
def build_manifold_and_similarity(
    ids: list[str],
    features: np.ndarray,
    quality: np.ndarray,
    top_k: int = 5,
    max_gmm_k: int = 6,
) -> dict[str, Any]:
    scaler = StandardScaler()
    Z = scaler.fit_transform(features)
    lw = LedoitWolf().fit(Z)
    cov = lw.covariance_
    eigvals, eigvecs = np.linalg.eigh(cov)
    eigvals = np.maximum(eigvals, 1e-5)
    # ZCA whitening matrix: Sigma^{-1/2}
    inv_sqrt_cov = eigvecs @ np.diag(1.0 / np.sqrt(eigvals)) @ eigvecs.T
    W = Z @ inv_sqrt_cov
    norms = np.maximum(np.linalg.norm(W, axis=1, keepdims=True), EPS)
    Wn = W / norms

    # Cosine similarity on ZCA-whitened space (decorrelated style!)
    sim_mat = Wn @ Wn.T
    np.fill_diagonal(sim_mat, -2.0)

    # GMM soft archetypes selected by BIC
    best_gmm = None
    best_bic = float("inf")
    n_samples = len(ids)
    upper_k = min(max_gmm_k, max(2, n_samples // 60))
    for k in range(2, upper_k + 1):
        gmm = GaussianMixture(n_components=k, covariance_type="full", reg_covar=1e-4, n_init=3, random_state=42)
        gmm.fit(Z)
        bic = gmm.bic(Z)
        if bic < best_bic:
            best_bic = bic
            best_gmm = gmm
    probs = best_gmm.predict_proba(Z) if best_gmm is not None else np.ones((n_samples, 1))

    # 2D projection: try UMAP, fallback to PCA deterministically
    method = "pca"
    try:
        import umap  # type: ignore
        reducer = umap.UMAP(n_neighbors=min(20, max(5, n_samples - 1)), min_dist=0.25, metric="cosine", random_state=42)
        xy = reducer.fit_transform(W)
        method = "umap"
    except Exception:
        xy = PCA(n_components=2, random_state=42).fit_transform(W)

    # Normalize coordinates to [-1, 1] for compact Canvas rendering
    xy_min, xy_max = xy.min(axis=0), xy.max(axis=0)
    span = np.maximum(xy_max - xy_min, EPS)
    xy_norm = 2.0 * (xy - xy_min) / span - 1.0

    # Compact per-player entries: [id, x, y, q, gmmProbs, [[nnId, styleSimInt], ...]]
    q_std = max(float(np.std(quality)), 1e-3)
    entries = []
    for i, pid in enumerate(ids):
        # Retrieve top_k*2 by style, let UI blend with quality delta
        order = np.argpartition(sim_mat[i], -top_k * 2)[-top_k * 2 :]
        order = order[np.argsort(sim_mat[i, order])[::-1]][:top_k]
        nn = [[ids[j], int(round(((sim_mat[i, j] + 1.0) * 0.5) * 100))] for j in order]
        entries.append({
            "id": pid,
            "xy": [round(float(xy_norm[i, 0]), 4), round(float(xy_norm[i, 1]), 4)],
            "q": round(float(quality[i]), 3),
            "g": [round(float(p), 3) for p in probs[i]],
            "nn": nn,
        })

    return {
        "projection": method,
        "lwShrinkage": round(float(lw.shrinkage_), 4),
        "gmmK": int(probs.shape[1]),
        "qualityStd": round(q_std, 4),
        "clusterCentersZ": [[round(float(v), 3) for v in c] for c in (best_gmm.means_ if best_gmm else [])],
        "players": entries,
    }


def dtw_distance(a: np.ndarray, b: np.ndarray, band: int = 2) -> float:
    """Sakoe-Chiba constrained DTW distance normalized by path length."""
    n, m = len(a), len(b)
    w = max(band, abs(n - m))
    dp = np.full((n + 1, m + 1), np.inf, dtype=np.float64)
    dp[0, 0] = 0.0
    for i in range(1, n + 1):
        for j in range(max(1, i - w), min(m, i + w) + 1):
            cost = abs(a[i - 1] - b[j - 1])
            dp[i, j] = cost + min(dp[i - 1, j], dp[i, j - 1], dp[i - 1, j - 1])
    return float(dp[n, m] / (n + m))


# ----------------------------------------------------------------------------
# 4. Absorbing Markov Chain (24 states + absorbing) & Amateur Calibration
# ----------------------------------------------------------------------------
def build_transitions(probs: np.ndarray, adv: float, p_roe: float, sb_wp: float = 0.0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Builds 24x24 Q, 24x1 absorb vector r, and 24-vector expected runs e for one batter.
    probs = [1B, 2B, 3B, HR, BB_HBP, SO, OUT]
    sb_wp = probability that runners on base advance +1 base via SB/WP/PB on a live ball/pitch.
    """
    Q = np.zeros((24, 24), dtype=np.float64)
    r_abs = np.zeros(24, dtype=np.float64)
    exp_runs = np.zeros(24, dtype=np.float64)

    p1b, p2b, p3b, phr, pbb, pso, pout = probs
    p_true_out = pout * (1.0 - p_roe)
    p_err = pout * p_roe

    def add(s: int, outs: int, bases: int, runs: int, prob: float) -> None:
        if prob <= 0:
            return
        if outs >= 3:
            exp_runs[s] += prob * runs
            r_abs[s] += prob
            return
        if sb_wp > 0.0 and bases > 0:
            # No free-base advance
            exp_runs[s] += prob * (1.0 - sb_wp) * runs
            Q[s, outs * 8 + bases] += prob * (1.0 - sb_wp)
            # Free-base advance (+1 base for all runners via SB/WP/PB)
            b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1
            fb_bases = (b1 << 1) | (b2 << 2)
            fb_runs = runs + b3
            exp_runs[s] += prob * sb_wp * fb_runs
            Q[s, outs * 8 + fb_bases] += prob * sb_wp
        else:
            exp_runs[s] += prob * runs
            Q[s, outs * 8 + bases] += prob

    def forced_walk(bases: int) -> tuple[int, int]:
        runs = 0
        b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1
        if b1:
            if b2:
                if b3:
                    runs += 1
                b3 = 1
            b2 = 1
        b1 = 1
        return b1 | (b2 << 1) | (b3 << 2), runs

    for outs in range(3):
        for bases in range(8):
            s = outs * 8 + bases
            b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1

            # 1B: conservative vs aggressive amateur advancement (adv)
            add(s, outs, 1 | (b1 << 1) | (b2 << 2), b3, p1b * (1.0 - adv))
            add(s, outs, 1 | (b1 << 2), b2 + b3, p1b * adv)

            # 2B
            add(s, outs, 2 | (b1 << 2), b2 + b3, p2b * (1.0 - adv))
            add(s, outs, 2, b1 + b2 + b3, p2b * adv)

            # 3B & HR
            add(s, outs, 4, b1 + b2 + b3, p3b)
            add(s, outs, 0, b1 + b2 + b3 + 1, phr)

            # BB/HBP & Reach-on-Error
            nb_w, rw = forced_walk(bases)
            add(s, outs, nb_w, rw, pbb)
            nb_e, re_runs = ((bases << 1) | 1) & 7, (bases >> 2) & 1
            add(s, outs, nb_e, re_runs, p_err)

            # SO
            add(s, outs + 1, bases, 0, pso)

            # BIP OUT (with calibrated sac fly on 3B when outs < 2)
            if outs < 2 and b3:
                sf_p = 0.25 * adv
                add(s, outs + 1, bases & 3, 1, p_true_out * sf_p)
                add(s, outs + 1, bases, 0, p_true_out * (1.0 - sf_p))
            else:
                add(s, outs + 1, bases, 0, p_true_out)

    return Q, r_abs, exp_runs


def expected_runs_7_homogeneous(probs: np.ndarray, adv: float, p_roe: float, sb_wp: float = 0.0) -> tuple[float, np.ndarray]:
    Q, _, e = build_transitions(probs, adv, p_roe, sb_wp)
    re = np.linalg.solve(np.eye(24) - Q, e)
    return float(7.0 * re[0]), re


def wonju_linear_weights(probs: np.ndarray, adv: float, p_roe: float, sb_wp: float = 0.0) -> dict[str, float]:
    """Derives empirical Wonju 7-inning linear weights (relative to OUT) from RE24."""
    _, re = expected_runs_7_homogeneous(probs, adv, p_roe, sb_wp)
    Q, _, _ = build_transitions(probs, adv, p_roe, sb_wp)
    occ = np.linalg.solve(np.eye(24) - Q, np.eye(24))[0]
    occ /= occ.sum()

    def post_re(outs: int, bases: int, runs: int) -> float:
        if outs >= 3:
            return float(runs)
        if sb_wp > 0.0 and bases > 0:
            b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1
            fb_bases = (b1 << 1) | (b2 << 2)
            return (1.0 - sb_wp) * (runs + re[outs * 8 + bases]) + sb_wp * (runs + b3 + re[outs * 8 + fb_bases])
        return float(runs + re[outs * 8 + bases])

    def avg_re_delta(kind: str) -> float:
        total = 0.0
        for s in range(24):
            outs, bases = s // 8, s % 8
            b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1
            if kind == "OUT":
                total += occ[s] * (post_re(outs + 1, bases, 0) - re[s])
            elif kind == "BB_HBP":
                runs, nb1, nb2, nb3 = 0, 1, b2, b3
                if b1:
                    if b2:
                        if b3:
                            runs += 1
                        nb3 = 1
                    nb2 = 1
                total += occ[s] * (post_re(outs, nb1 | (nb2 << 1) | (nb3 << 2), runs) - re[s])
            elif kind == "1B":
                r0 = post_re(outs, 1 | (b1 << 1) | (b2 << 2), b3)
                r1 = post_re(outs, 1 | (b1 << 2), b2 + b3)
                total += occ[s] * ((1.0 - adv) * r0 + adv * r1 - re[s])
            elif kind == "2B":
                r0 = post_re(outs, 2 | (b1 << 2), b2 + b3)
                r1 = post_re(outs, 2, b1 + b2 + b3)
                total += occ[s] * ((1.0 - adv) * r0 + adv * r1 - re[s])
            elif kind == "3B":
                total += occ[s] * (post_re(outs, 4, b1 + b2 + b3) - re[s])
            elif kind == "HR":
                total += occ[s] * (post_re(outs, 0, b1 + b2 + b3 + 1) - re[s])
        return total

    raw = {k: avg_re_delta(k) for k in ["OUT", "BB_HBP", "1B", "2B", "3B", "HR"]}
    shifted = {k: raw[k] - raw["OUT"] for k in ["BB_HBP", "1B", "2B", "3B", "HR"]}
    p_bb, p_1b, p_2b, p_3b, p_hr = probs[4], probs[0], probs[1], probs[2], probs[3]
    lg_obp = p_bb + p_1b + p_2b + p_3b + p_hr
    raw_woba = shifted["BB_HBP"] * p_bb + shifted["1B"] * p_1b + shifted["2B"] * p_2b + shifted["3B"] * p_3b + shifted["HR"] * p_hr
    scale = lg_obp / max(raw_woba, EPS)
    return {
        "scale": round(float(scale), 4),
        **{k: round(float(v * scale), 4) for k, v in shifted.items()},
    }


def _league_family_name(name: str) -> str:
    n = name or ""
    if "북원" in n:
        return "북원"
    if "영서" in n:
        return "영서"
    if "토요" in n:
        return "토요"
    return n or "기타"


def markov_event_run_values(
    probs: np.ndarray,
    adv: float,
    p_roe: float,
    sb_wp: float = 0.0,
    baseline: str = "out",
) -> dict[str, float]:
    """RE24 event run values from the calibrated 7-inning Markov chain.

    Uses the exact transition semantics of build_transitions() — including both the sac-fly
    branch (0.25·adv on 3B with <2 outs) and reach-on-error branch (p_roe) of OUT_BIP.
    - baseline="out": relative to OUT_BIP (wOBA linear-weights convention).
    - baseline="pa": zero-mean RE24 delta relative to an average PA (FIP convention;
      in MLB, 9 * delta ≈ (HR=13, BB=3, SO=-2)).
    """
    Q, _, e = build_transitions(probs, adv, p_roe, sb_wp)
    re = np.linalg.solve(np.eye(24) - Q, e)
    occ = np.linalg.solve(np.eye(24) - Q, np.eye(24))[0]
    occ = occ / occ.sum()

    def post_re(outs: int, bases: int, runs: float = 0.0) -> float:
        if outs >= 3:
            return float(runs)
        if sb_wp > 0.0 and bases > 0:
            b1, b2, b3 = bases & 1, (bases >> 1) & 1, (bases >> 2) & 1
            fb = (b1 << 1) | (b2 << 2)
            return (1.0 - sb_wp) * (runs + re[outs * 8 + bases]) + sb_wp * (runs + b3 + re[outs * 8 + fb])
        return float(runs + re[outs * 8 + bases])

    def delta(kind: str) -> float:
        tot = 0.0
        for s in range(24):
            o, b = s // 8, s % 8
            b1, b2, b3 = b & 1, (b >> 1) & 1, (b >> 2) & 1
            if kind == "OUT_BIP":
                if o < 2 and b3:
                    sf = 0.25 * adv
                    d_true_out = (1.0 - sf) * post_re(o + 1, b) + sf * (1.0 + post_re(o + 1, b & 3)) - re[s]
                else:
                    d_true_out = post_re(o + 1, b) - re[s]
                nb_e, re_runs = ((b << 1) | 1) & 7, (b >> 2) & 1
                d_roe = post_re(o, nb_e, re_runs) - re[s]
                tot += occ[s] * ((1.0 - p_roe) * d_true_out + p_roe * d_roe)
            elif kind == "SO":
                tot += occ[s] * (post_re(o + 1, b) - re[s])
            elif kind == "BB_HBP":
                runs, nb1, nb2, nb3 = 0, 1, b2, b3
                if b1:
                    if b2:
                        if b3:
                            runs += 1
                        nb3 = 1
                    nb2 = 1
                tot += occ[s] * (post_re(o, nb1 | (nb2 << 1) | (nb3 << 2), runs) - re[s])
            elif kind == "HR":
                tot += occ[s] * (post_re(o, 0, b1 + b2 + b3 + 1.0) - re[s])
            elif kind == "1B":
                r0 = post_re(o, 1 | (b1 << 1) | (b2 << 2), b3)
                r1 = post_re(o, 1 | (b1 << 2), b2 + b3)
                tot += occ[s] * ((1.0 - adv) * r0 + adv * r1 - re[s])
            elif kind == "2B":
                r0 = post_re(o, 2 | (b1 << 2), b2 + b3)
                r1 = post_re(o, 2, b1 + b2 + b3)
                tot += occ[s] * ((1.0 - adv) * r0 + adv * r1 - re[s])
            elif kind == "3B":
                tot += occ[s] * (post_re(o, 4, b1 + b2 + b3) - re[s])
        return tot

    ref = delta("OUT_BIP") if baseline == "out" else 0.0
    return {
        k: round(float(delta(k) - ref), 4)
        for k in ("HR", "BB_HBP", "SO", "1B", "2B", "3B")
    }


def compute_fip_context(batter_priors: dict[str, Any], markov_models: dict[str, Any]) -> dict[str, Any]:
    """원주형 FIP7 참고 문맥 — 그라운드 홈런 비중 한계 + 마르코프 기반 wFIP7 계수 비교치."""
    ctx: dict[str, Any] = {
        "hrBreakdown": None,
        "mlbFip9Coeffs": {"HR": 13.0, "BB_HBP": 3.0, "SO": -2.0},
        "mlbFip7Coeffs": {"HR": round(13.0 * 7.0 / 9.0, 3), "BB_HBP": round(3.0 * 7.0 / 9.0, 3), "SO": round(-2.0 * 7.0 / 9.0, 3)},
        "wonjuMarkovRunValueVsOut": {},
        "wonjuWfip7Raw": {},
        "wonjuWfip7HrMatched": {},
        "notes": {
            "homeRunSplit": (
                "박스스코어 홈런 대부분이 그라운드 홈런이라 타구 과정에 수비가 개입한다 — "
                "일반 FIP의 '수비 무관' 가정이 약해지므로 장외 홈런(hr_breakdown.otf)만 분리해 볼 필요가 있다."
            ),
            "wonjuWfip7": (
                "MLB FIP7 계수(HR 10.11·BB 2.33·SO -1.56, 7이닝)를 원주 7이닝 마르코프 평균 타석 기준(zero-mean RE24, "
                "p_roe·BABIP 반영)으로 환산하면 HR 기준을 10.111에 맞출 때 BB는 약 4.3~4.8(MLB의 약 1.9~2.0배), "
                "SO는 약 -5.8~-7.0(높은 인플레이 출루·실책률 탓에 MLB보다 3.7~4.5배 큰 억제 가치)이다. "
                "원본 사이트 FIP7 수치는 훼손하지 않고 참고치로만 기록."
            ),
            "hrBreakdownSource": "data/out/games/hr_breakdown.json (2010 제외 · 공식 기록 기준 일치)",
        },
    }
    hb_path = OUT_GAMES / "hr_breakdown.json"
    if hb_path.exists():
        try:
            hb = json.loads(hb_path.read_text(encoding="utf-8"))
            tot = otf = g = 0
            for k, v in hb.items():
                parts = str(k).split("|")
                if len(parts) >= 2 and parts[1] == "2010":
                    continue
                v_otf = int(v.get("otf", 0))
                v_g = int(v.get("g", 0))
                otf += v_otf
                g += v_g
                tot += v_otf + v_g
            if tot > 0:
                g_share = round(g / tot, 4)
                ctx["hrBreakdown"] = {
                    "total": tot,
                    "overTheFence": otf,
                    "ground": g,
                    "overTheFenceShare": round(otf / tot, 4),
                    "groundShare": g_share,
                }
                ctx["notes"]["homeRunSplit"] = (
                    f"박스스코어 홈런의 {g_share * 100:.1f}%가 그라운드 홈런이라 타구 과정에 수비가 개입한다 — "
                    "일반 FIP의 '수비 무관' 가정이 약해지므로 장외 홈런(hr_breakdown.otf)만 분리해 볼 필요가 있다."
                )
        except (OSError, ValueError):
            pass

    common_strata = [
        sk for sk in batter_priors
        if sk in markov_models and batter_priors[sk].get("pi")
    ]
    if not common_strata:
        return ctx
    latest_year = max(int(sk.split("|")[0]) for sk in common_strata)
    for sk in sorted(s for s in common_strata if s.startswith(f"{latest_year}|")):
        mk = markov_models[sk]
        pi = batter_priors[sk]["pi"]
        probs = np.array(pi, dtype=np.float64)
        probs = probs / max(float(probs.sum()), EPS)
        adv = float(mk["adv"])
        p_roe = float(mk["pRoe"])
        sb_wp = float(mk.get("sbWp", 0.0))
        v_out = markov_event_run_values(probs, adv, p_roe, sb_wp, baseline="out")
        v_pa = markov_event_run_values(probs, adv, p_roe, sb_wp, baseline="pa")
        ctx["wonjuMarkovRunValueVsOut"][sk] = v_out
        ctx["wonjuWfip7Raw"][sk] = {
            "HR": round(float(v_pa["HR"]) * 7.0, 3),
            "BB_HBP": round(float(v_pa["BB_HBP"]) * 7.0, 3),
            "SO": round(float(v_pa["SO"]) * 7.0, 3),
        }
        hr_v = v_pa["HR"] if abs(v_pa["HR"]) > EPS else EPS
        hr7_target = 13.0 * 7.0 / 9.0
        ctx["wonjuWfip7HrMatched"][sk] = {
            "HR": round(hr7_target, 3),
            "BB_HBP": round(float(v_pa["BB_HBP"]) / hr_v * hr7_target, 3),
            "SO": round(float(v_pa["SO"]) / hr_v * hr7_target, 3),
        }
    return ctx


def load_boxscore_stratum_rates(batters: list[dict]) -> tuple[dict[str, dict[str, float]], dict[str, float]]:
    """Loads observed ROE, DP, and SB+WP rates per stratum from cleaned data/out/games/*.json.

    NOTE (2026-12-29 정정): DP(병살)는 24-상태 전이행렬에 없다. dp_obs 는 calibrate_amateur_markov()
    에서 ROE 사전확률을 보수적으로 낮추는(roe_obs - 0.5·dp_obs) 보조 통계로만 쓰인다.
    """
    default_rates = {"roe_obs": 0.135, "dp_obs": 0.025, "sb_wp_obs": 0.25}
    if not OUT_GAMES.is_dir():
        return {}, default_rates

    sk_to_fam: dict[str, tuple[str, str]] = {}
    for r in batters:
        sk = stratum_key(r)
        if sk not in sk_to_fam:
            sk_to_fam[sk] = (str(r["season"]), _league_family_name(str(r.get("league_name") or "")))

    g_meta: dict[int, tuple[str, str]] = {}
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        if fp.stem == "games_2010":
            continue
        for g in json.loads(fp.read_text(encoding="utf-8")):
            if str(g.get("season") or "") == "2010":
                continue
            if g.get("is_forfeit") or g.get("forfeit") or g.get("status") == "forfeit":
                continue
            g_meta[int(g["game_idx"])] = (
                str(g["season"]),
                _league_family_name(str(g.get("league_norm") or g.get("league_label") or "")),
            )

    fam_acc: dict[tuple[str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for fp in sorted(OUT_GAMES.glob("game_bat_*.json")):
        if fp.stem == "game_bat_2010":
            continue
        for r in json.loads(fp.read_text(encoding="utf-8")):
            yf = g_meta.get(int(r["game_idx"]))
            if not yf:
                continue
            d = fam_acc[yf]
            for k in ("pa", "ab", "h", "hr", "bb", "hbp", "so", "sf", "roe", "sb", "dp"):
                d[k] += float(r.get(k) or 0)

    for fp in sorted(OUT_GAMES.glob("game_pit_*.json")):
        if fp.stem == "game_pit_2010":
            continue
        for r in json.loads(fp.read_text(encoding="utf-8")):
            yf = g_meta.get(int(r["game_idx"]))
            if not yf:
                continue
            fam_acc[yf]["pit_wp"] += float(r.get("wp") or 0)

    tot_ab = sum(v["ab"] for v in fam_acc.values())
    tot_h = sum(v["h"] for v in fam_acc.values())
    tot_so = sum(v["so"] for v in fam_acc.values())
    tot_sf = sum(v["sf"] for v in fam_acc.values())
    tot_roe = sum(v["roe"] for v in fam_acc.values())
    tot_dp = sum(v["dp"] for v in fam_acc.values())
    tot_bb = sum(v["bb"] for v in fam_acc.values())
    tot_hbp = sum(v["hbp"] for v in fam_acc.values())
    tot_hr = sum(v["hr"] for v in fam_acc.values())
    tot_sb = sum(v["sb"] for v in fam_acc.values())
    tot_wp = sum(v["pit_wp"] for v in fam_acc.values())

    tot_bip_out = max(1.0, tot_ab - tot_h - tot_so + tot_sf)
    tot_on_base = max(1.0, tot_h + tot_bb + tot_hbp + tot_roe - tot_hr)
    if fam_acc:
        default_rates = {
            "roe_obs": float(tot_roe / tot_bip_out),
            "dp_obs": float(tot_dp / tot_bip_out),
            "sb_wp_obs": float((tot_sb + tot_wp) / tot_on_base),
        }

    by_sk: dict[str, dict[str, float]] = {}
    for sk, yf in sk_to_fam.items():
        d = fam_acc.get(yf)
        if not d or d["pa"] < 100:
            continue
        bip_out = max(1.0, d["ab"] - d["h"] - d["so"] + d["sf"])
        on_base = max(1.0, d["h"] + d["bb"] + d["hbp"] + d["roe"] - d["hr"])
        by_sk[sk] = {
            "roe_obs": float(d["roe"] / bip_out),
            "dp_obs": float(d["dp"] / bip_out),
            "sb_wp_obs": float((d["sb"] + d["pit_wp"]) / on_base),
        }
    return by_sk, default_rates


def calibrate_amateur_markov(
    lg_probs: np.ndarray,
    actual_r7: float,
    unearned_ratio: float,
    box_rates: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Calibrate (adv, p_roe, sb_wp) anchored to empirical boxscore ROE/SB+WP rates.

    한계(2026-12-29 정정): 파라미터 3개(adv·p_roe·sb_wp)로 actualR7 한 숫자를 맞추는 미달결정 문제다.
    DP(병살)는 전이행렬에 모델링되어 있지 않으므로 '병살 보정'이라 표현하지 않는다.
    markovCalibration 게이트는 적합값 재확인(in-sample)일 뿐 외부 예측검증이 아니다.
    """
    if box_rates:
        roe_prior = float(np.clip(box_rates["roe_obs"] - 0.5 * box_rates["dp_obs"], 0.05, 0.19))
        sb_prior = float(np.clip(box_rates["sb_wp_obs"] * 0.28, 0.05, 0.15))
    else:
        roe_prior = float(np.clip(unearned_ratio * 0.42, 0.06, 0.17))
        sb_prior = 0.11
    adv_prior = 0.50

    def obj(x: np.ndarray) -> float:
        adv_t, roe_t, sb_t = float(x[0]), float(x[1]), float(x[2])
        pred, _ = expected_runs_7_homogeneous(lg_probs, adv_t, roe_t, sb_t)
        reg = (
            0.05 * ((adv_t - adv_prior) / 0.10) ** 2
            + 0.08 * ((roe_t - roe_prior) / 0.04) ** 2
            + 0.12 * ((sb_t - sb_prior) / 0.04) ** 2
        )
        return (pred - actual_r7) ** 2 + reg

    res = minimize(
        obj,
        x0=np.array([adv_prior, roe_prior, sb_prior], dtype=np.float64),
        bounds=[(0.38, 0.65), (0.04, 0.22), (0.04, 0.16)],
        method="L-BFGS-B",
    )
    adv_opt, roe_opt, sb_opt = [float(v) for v in res.x]
    pred_r7, _ = expected_runs_7_homogeneous(lg_probs, adv_opt, roe_opt, sb_opt)

    return {
        "adv": round(adv_opt, 4),
        "pRoe": round(roe_opt, 4),
        "sbWp": round(sb_opt, 4),
        "actualR7": round(actual_r7, 2),
        "calibratedR7": round(pred_r7, 2),
        "wobaWeights": wonju_linear_weights(lg_probs, adv_opt, roe_opt, sb_opt),
    }


# ----------------------------------------------------------------------------
# 5. Heteroscedastic 1D Kalman Filter + RTS Smoother (with gap handling)
# ----------------------------------------------------------------------------
def kalman_rts(
    years: np.ndarray,
    y: np.ndarray,
    n: np.ndarray,
    q: float,
    sigma_obs: float,
    m0: float,
    p0: float,
    theta: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, float]:
    T = len(years)
    m_f = np.zeros(T)
    p_f = np.zeros(T)
    m_pred = np.zeros(T)
    p_pred = np.zeros(T)
    phis = np.ones(T)
    ll = 0.0

    for t in range(T):
        if t == 0:
            mp, pp = m0, p0
        else:
            gap = max(1, int(years[t] - years[t - 1]))
            phi = math.exp(-theta * gap) if theta > 0.0 else 1.0
            phis[t] = phi
            mp = phi * m_f[t - 1] + (1.0 - phi) * m0
            proc_var = (q / max(2.0 * theta, 1e-6)) * (1.0 - phi ** 2) if theta > 0.0 else q * gap
            pp = (phi ** 2) * p_f[t - 1] + proc_var
        m_pred[t], p_pred[t] = mp, pp
        r_t = (sigma_obs ** 2) / max(float(n[t]), 1.0)
        s_t = pp + r_t
        v_t = y[t] - mp
        ll += -0.5 * (math.log(2.0 * math.pi * s_t) + (v_t ** 2) / s_t)
        k_t = pp / s_t
        m_f[t] = mp + k_t * v_t
        p_f[t] = (1.0 - k_t) * pp

    m_s = m_f.copy()
    p_s = p_f.copy()
    for t in range(T - 2, -1, -1):
        g = (p_f[t] * phis[t + 1]) / max(p_pred[t + 1], EPS)
        m_s[t] = m_f[t] + g * (m_s[t + 1] - m_pred[t + 1])
        p_s[t] = max(EPS, p_f[t] + (g ** 2) * (p_s[t + 1] - p_pred[t + 1]))
    return m_s, np.sqrt(p_s), ll


def _collapse_ops_series(
    pids: list[str],
    sks: list[str],
    ops_vals: list[float],
    pas: list[int],
    strata_effects: dict[str, float],
    max_yr: int | None = None,
) -> dict[str, list[tuple[int, float, float]]]:
    by_py: dict[str, dict[int, list[tuple[float, float]]]] = defaultdict(lambda: defaultdict(list))
    for pid, sk, ops, pa in zip(pids, sks, ops_vals, pas):
        yr = int(sk.split("|")[0])
        if max_yr is not None and yr > max_yr:
            continue
        ops_adj = ops - strata_effects.get(sk, 0.0)
        by_py[pid][yr].append((ops_adj, float(pa)))
    out: dict[str, list[tuple[int, float, float]]] = {}
    for pid, yr_map in by_py.items():
        out[pid] = [
            (yr, float(np.average([x[0] for x in vs], weights=[x[1] for x in vs])), float(sum(x[1] for x in vs)))
            for yr, vs in sorted(yr_map.items())
        ]
    return out


def fit_and_cv_forecast(
    series_by_player: dict[str, list[tuple[int, float, float]]],
    lg_mean: float,
    target_year: int,
    raw_lmm_inputs: tuple[list[str], list[str], np.ndarray, list[float], list[int]] | None = None,
) -> dict[str, Any]:
    """Compares Raw Last, Marcel(5/4/3 + reg), and OU-Kalman on rolling-origin holdout (zero LMM leakage)."""
    train_max_candidates = sorted({y for seq in series_by_player.values() for y, _, _ in seq})
    eval_years = [y for y in train_max_candidates[-2:]] if len(train_max_candidates) >= 4 else []

    def eval_crps_norm(y_true: float, mu: float, sd: float) -> float:
        sd = max(sd, 1e-4)
        z = (y_true - mu) / sd
        return float(sd * (z * (2 * norm.cdf(z) - 1) + 2 * norm.pdf(z) - 1 / math.sqrt(math.pi)))

    # Tune (q, sigma_obs, theta) strictly on seasons <= cutoff with causal LMM strataEffects
    cutoff = eval_years[0] - 1 if eval_years else 9999
    if raw_lmm_inputs is not None and cutoff < 9999:
        r_pids, r_sks, r_tens, r_ops, r_pas = raw_lmm_inputs
        keep_idx = [i for i, sk in enumerate(r_sks) if int(sk.split("|")[0]) <= cutoff]
        if len(keep_idx) >= 80:
            sub_lmm = fit_era_division_lmm(
                [r_pids[i] for i in keep_idx],
                [r_sks[i] for i in keep_idx],
                r_tens[keep_idx],
                np.array([r_ops[i] for i in keep_idx], dtype=np.float64),
                np.array([r_pas[i] for i in keep_idx], dtype=np.float64),
            )
            tune_series = _collapse_ops_series(
                [r_pids[i] for i in keep_idx],
                [r_sks[i] for i in keep_idx],
                [r_ops[i] for i in keep_idx],
                [r_pas[i] for i in keep_idx],
                sub_lmm["strataEffects"],
            )
            tune_lg_mean = float(np.average([r_ops[i] for i in keep_idx], weights=[r_pas[i] for i in keep_idx]))
        else:
            tune_series = {
                pid: sorted([row for row in seq if row[0] <= cutoff])
                for pid, seq in series_by_player.items()
            }
            tune_lg_mean = lg_mean
    else:
        tune_series = {
            pid: sorted([row for row in seq if row[0] <= cutoff])
            for pid, seq in series_by_player.items()
        }
        tune_lg_mean = lg_mean

    train_seqs = [s for s in tune_series.values() if len(s) >= 2]

    best_params = (0.0025, 0.85, 0.0)
    best_ll = -float("inf")
    if train_seqs:
        for q_try in (0.0008, 0.002, 0.004, 0.008):
            for sig_try in (0.65, 1.0, 1.4, 1.9):
                for th_try in (0.0, 0.04, 0.08, 0.14):
                    ll_sum = 0.0
                    for s in train_seqs[:800]:
                        yrs = np.array([x[0] for x in s])
                        ys = np.array([x[1] for x in s])
                        ns = np.array([x[2] for x in s])
                        _, _, ll = kalman_rts(yrs, ys, ns, q_try, sig_try, tune_lg_mean, 0.025, th_try)
                        ll_sum += ll
                    if ll_sum > best_ll:
                        best_ll = ll_sum
                        best_params = (q_try, sig_try, th_try)

    q_opt, sig_opt, th_opt = best_params
    metrics: dict[str, list[tuple[float, float, float, float]]] = defaultdict(list)

    for ey in eval_years:
        # Causal fold LMM: past features use strataEffects fitted strictly on years < ey
        fold_past_series = series_by_player
        fold_lg_mean = lg_mean
        if raw_lmm_inputs is not None:
            r_pids, r_sks, r_tens, r_ops, r_pas = raw_lmm_inputs
            past_idx = [i for i, sk in enumerate(r_sks) if int(sk.split("|")[0]) < ey]
            if len(past_idx) >= 80:
                fold_lmm = fit_era_division_lmm(
                    [r_pids[i] for i in past_idx],
                    [r_sks[i] for i in past_idx],
                    r_tens[past_idx],
                    np.array([r_ops[i] for i in past_idx], dtype=np.float64),
                    np.array([r_pas[i] for i in past_idx], dtype=np.float64),
                )
                fold_past_series = _collapse_ops_series(
                    [r_pids[i] for i in past_idx],
                    [r_sks[i] for i in past_idx],
                    [r_ops[i] for i in past_idx],
                    [r_pas[i] for i in past_idx],
                    fold_lmm["strataEffects"],
                )
                fold_lg_mean = float(np.average([r_ops[i] for i in past_idx], weights=[r_pas[i] for i in past_idx]))

        for pid, seq in series_by_player.items():
            past = sorted([row for row in fold_past_series.get(pid, []) if row[0] < ey])
            fut = [row for row in seq if row[0] == ey]
            if not past or not fut:
                continue
            y_true, n_true = fut[0][1], fut[0][2]
            if n_true < 20:
                continue
            # 1) Raw last
            metrics["raw"].append((y_true, past[-1][1], n_true, 0.18))
            # 2) Marcel 5/4/3 + 50 PA/units regression to mean
            wt_map = {1: 5.0, 2: 4.0, 3: 3.0}
            num = den = 0.0
            for yr, val, cnt in past:
                age = ey - yr
                if age in wt_map:
                    w = wt_map[age] * cnt
                    num += w * val
                    den += w
            marcel_mu = (num + 150.0 * fold_lg_mean) / (den + 150.0) if den > 0 else fold_lg_mean
            metrics["marcel"].append((y_true, marcel_mu, n_true, 0.15))
            # 3) OU-Kalman predictive distribution
            yrs = np.array([x[0] for x in past])
            ys = np.array([x[1] for x in past])
            ns = np.array([x[2] for x in past])
            m_s, sd_s, _ = kalman_rts(yrs, ys, ns, q_opt, sig_opt, fold_lg_mean, 0.025, th_opt)
            gap = max(1, ey - int(yrs[-1]))
            phi = math.exp(-th_opt * gap) if th_opt > 0.0 else 1.0
            mu_next = phi * float(m_s[-1]) + (1.0 - phi) * fold_lg_mean
            proc_var = (q_opt / max(2.0 * th_opt, 1e-6)) * (1.0 - phi ** 2) if th_opt > 0.0 else q_opt * gap
            pred_sd = math.sqrt((phi ** 2) * (sd_s[-1] ** 2) + proc_var + (sig_opt ** 2) / n_true)
            metrics["kalman"].append((y_true, mu_next, n_true, pred_sd))

    cv_summary = {}
    for name, rows in metrics.items():
        if not rows:
            continue
        yt = np.array([r[0] for r in rows])
        yp = np.array([r[1] for r in rows])
        wt = np.array([r[2] for r in rows])
        sd = np.array([r[3] for r in rows])
        mae = float(np.average(np.abs(yt - yp), weights=wt))
        rmse = float(math.sqrt(np.average((yt - yp) ** 2, weights=wt)))
        crps = float(np.average([eval_crps_norm(a, b, s) for a, b, s in zip(yt, yp, sd)], weights=wt))
        cov90 = float(np.mean(np.abs(yt - yp) <= 1.645 * sd))
        cv_summary[name] = {
            "n": len(rows),
            "wMAE": round(mae, 4),
            "wRMSE": round(rmse, 4),
            "wCRPS": round(crps, 4),
            "cov90": round(cov90, 3),
        }

    use_kalman = True
    if "kalman" in cv_summary and "marcel" in cv_summary:
        use_kalman = (
            cv_summary["kalman"]["wMAE"] <= cv_summary["marcel"]["wMAE"]
            and cv_summary["kalman"]["wCRPS"] <= cv_summary["marcel"]["wCRPS"]
        )
    selected_model = "kalman" if use_kalman else "marcel"

    # Produce forecasts ONLY for players active within last 2 seasons
    forecasts = {}
    for pid, seq in series_by_player.items():
        seq_s = sorted(seq)
        if target_year - seq_s[-1][0] > 2:
            continue
        yrs = np.array([x[0] for x in seq_s])
        ys = np.array([x[1] for x in seq_s])
        ns = np.array([x[2] for x in seq_s])
        m_s, sd_s, _ = kalman_rts(yrs, ys, ns, q_opt, sig_opt, lg_mean, 0.025, th_opt)
        gap = max(1, (target_year + 1) - int(yrs[-1]))
        phi = math.exp(-th_opt * gap) if th_opt > 0.0 else 1.0
        proc_var = (q_opt / max(2.0 * th_opt, 1e-6)) * (1.0 - phi ** 2) if th_opt > 0.0 else q_opt * gap
        latent_sd = math.sqrt((phi ** 2) * (sd_s[-1] ** 2) + proc_var)

        if selected_model == "kalman":
            mu_pred = phi * float(m_s[-1]) + (1.0 - phi) * lg_mean
        else:
            wt_map = {1: 5.0, 2: 4.0, 3: 3.0}
            num = den = 0.0
            for yr, val, cnt in seq_s:
                age = (target_year + 1) - yr
                if age in wt_map:
                    w = wt_map[age] * cnt
                    num += w * val
                    den += w
            mu_pred = (num + 150.0 * lg_mean) / (den + 150.0) if den > 0 else lg_mean

        forecasts[pid] = {
            "mu": round(mu_pred, 3),
            "sd": round(float(latent_sd), 3),
            "trend": [[int(yrs[i]), round(float(m_s[i]), 3), round(float(sd_s[i]), 3), round(float(ys[i]), 3)] for i in range(max(0, len(yrs) - 5), len(yrs))],
        }

    return {
        "selectedModel": selected_model,
        "params": {"q": q_opt, "sigmaObs": sig_opt, "theta": th_opt},
        "cv": cv_summary,
        "forecasts": forecasts,
    }


# ----------------------------------------------------------------------------
# 6. Benjamini-Hochberg (1995) FDR
# ----------------------------------------------------------------------------
def bh_fdr(pvals: dict[str, float]) -> dict[str, float]:
    items = sorted(pvals.items(), key=lambda kv: kv[1])
    m = len(items)
    if m == 0:
        return {}
    q_arr = np.zeros(m)
    running = 1.0
    for i in range(m - 1, -1, -1):
        rank = i + 1
        running = min(running, (m / rank) * items[i][1])
        q_arr[i] = running
    return {items[i][0]: round(float(q_arr[i]), 4) for i in range(m)}


# ----------------------------------------------------------------------------
# 7. Temporal Bipartite Graph: Jaccard Continuity & Transfer Edges
# ----------------------------------------------------------------------------
def build_dynasty_graph(batter_rows: list[dict], pitcher_rows: list[dict]) -> dict[str, Any]:
    rosters: dict[tuple[int, str], set[str]] = defaultdict(set)
    team_names: dict[str, str] = {}
    for r in batter_rows + pitcher_rows:
        cid = str(r.get("club_id") or "")
        pid = str(r.get("player_id") or "")
        yr = r.get("season")
        if not cid or not pid or yr is None:
            continue
        rosters[(int(yr), cid)].add(pid)
        team_names[cid] = str(r.get("team") or cid)

    by_club: dict[str, list[int]] = defaultdict(list)
    for yr, cid in rosters:
        by_club[cid].append(yr)

    continuity = {}
    for cid, yrs in by_club.items():
        yrs = sorted(set(yrs))
        series = []
        for i in range(1, len(yrs)):
            prev_r = rosters[(yrs[i - 1], cid)]
            curr_r = rosters[(yrs[i], cid)]
            inter = len(prev_r & curr_r)
            union = max(1, len(prev_r | curr_r))
            series.append([yrs[i], round(inter / union, 3), len(curr_r)])
        if series:
            continuity[cid] = {"team": team_names[cid], "series": series}

    edges: dict[tuple[str, str], int] = defaultdict(int)
    player_hist: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for (yr, cid), pids in rosters.items():
        for pid in pids:
            player_hist[pid].append((yr, cid))
    for pid, hist in player_hist.items():
        hist_s = sorted(set(hist))
        for i in range(1, len(hist_s)):
            y1, c1 = hist_s[i - 1]
            y2, c2 = hist_s[i]
            if c1 != c2 and (y2 - y1) <= 2:
                edges[(c1, c2)] += 1

    edge_list = [
        {"from": c1, "fromTeam": team_names.get(c1, c1), "to": c2, "toTeam": team_names.get(c2, c2), "count": cnt}
        for (c1, c2), cnt in sorted(edges.items(), key=lambda kv: -kv[1])
        if cnt >= 2
    ][:300]

    one_club = [
        {"id": pid, "seasons": len({y for y, _ in hist}), "club": hist[0][1], "team": team_names.get(hist[0][1], hist[0][1])}
        for pid, hist in player_hist.items()
        if len({c for _, c in hist}) == 1 and len({y for y, _ in hist}) >= 5
    ]
    one_club.sort(key=lambda x: -x["seasons"])

    return {"continuity": continuity, "edges": edge_list, "oneClubTop": one_club[:100]}


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def write_pair(name: str, payload: Any) -> dict[str, Any]:
    pretty = (json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
    compact = (json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    _atomic_write_bytes(OUT_MATH / name, pretty)
    _atomic_write_bytes(PUB_MATH / name, compact)
    gz = gzip.compress(compact, compresslevel=9)
    return {
        "file": f"public/data/math/{name}",
        "rawKB": round(len(compact) / 1024.0, 2),
        "gzipKB": round(len(gz) / 1024.0, 2),
    }


def simulate_half_inning_runs(
    probs: np.ndarray,
    adv: float,
    p_roe: float,
    sb_wp: float = 0.0,
    n_sims: int = 60_000,
    seed: int = 20261229,
) -> float:
    """Gate-only Monte-Carlo of one half-inning using the exact rules of build_transitions()."""
    rng = np.random.default_rng(seed)
    p = np.asarray(probs, dtype=np.float64)
    p = p / max(float(p.sum()), EPS)
    outs = np.zeros(n_sims, dtype=np.int8)
    bases = np.zeros(n_sims, dtype=np.int8)
    runs = np.zeros(n_sims, dtype=np.float64)
    active = np.ones(n_sims, dtype=bool)
    for _ in range(200):
        idx = np.nonzero(active)[0]
        if idx.size == 0:
            break
        # outcomes: 0 1B, 1 2B, 2 3B, 3 HR, 4 BB_HBP, 5 SO, 6 BIP_OUT
        oc = rng.choice(7, size=idx.size, p=p)
        o = outs[idx].astype(np.int32)
        b = bases[idx].astype(np.int32)
        b1, b2, b3 = b & 1, (b >> 1) & 1, (b >> 2) & 1
        new_o = o.copy()
        new_b = b.copy()
        add_r = np.zeros(idx.size, dtype=np.float64)
        adv_draw = rng.random(idx.size) < adv
        m = oc == 0
        add_r = np.where(m, np.where(adv_draw, b2 + b3, b3), add_r)
        new_b = np.where(m, np.where(adv_draw, 1 | (b1 << 2), 1 | (b1 << 1) | (b2 << 2)), new_b)
        m = oc == 1
        add_r = np.where(m, np.where(adv_draw, b1 + b2 + b3, b2 + b3), add_r)
        new_b = np.where(m, np.where(adv_draw, 2, 2 | (b1 << 2)), new_b)
        m = oc == 2
        add_r = np.where(m, b1 + b2 + b3, add_r)
        new_b = np.where(m, 4, new_b)
        m = oc == 3
        add_r = np.where(m, b1 + b2 + b3 + 1, add_r)
        new_b = np.where(m, 0, new_b)
        m = oc == 4
        add_r = np.where(m, np.where((b1 & b2 & b3) == 1, 1, 0), add_r)
        new_b = np.where(m, 1 | ((b1 | b2) << 1) | ((b3 | (b1 & b2)) << 2), new_b)
        m = oc == 5
        new_o = np.where(m, o + 1, new_o)
        m = oc == 6
        sf = (o < 2) & (b3 == 1) & (rng.random(idx.size) < 0.25 * adv)
        new_o = np.where(m, o + 1, new_o)
        add_r = np.where(m & sf, 1, add_r)
        new_b = np.where(m & sf, b & 3, new_b)
        roe = (oc == 6) & (rng.random(idx.size) < p_roe)
        add_r = np.where(roe, b3, add_r)
        new_o = np.where(roe, o, new_o)
        new_b = np.where(roe, ((b << 1) | 1) & 7, new_b)
        # SB/WP/PB free-base advance: only on non-absorbed transitions with new bases > 0 (matches add())
        sb_adv = (new_o < 3) & (new_b > 0) & (rng.random(idx.size) < sb_wp)
        nb1, nb2, nb3 = new_b & 1, (new_b >> 1) & 1, (new_b >> 2) & 1
        add_r = np.where(sb_adv, add_r + nb3, add_r)
        new_b = np.where(sb_adv, (nb1 << 1) | (nb2 << 2), new_b)
        runs[idx] += add_r
        outs[idx] = new_o.astype(np.int8)
        bases[idx] = new_b.astype(np.int8)
        active[idx] = new_o < 3
    return float(runs.mean())


def run_verification_gates(
    markov_models: dict[str, Any],
    batter_priors: dict[str, Any] | None = None,
) -> dict[str, Any]:
    rng = np.random.default_rng(20261219)
    n_mc = 100_000

    # 1A. Beta-Binomial P(A>B) Simpson vs 100,000 MC
    aA, bA, aB, bB = 45.0, 85.0, 34.0, 82.0
    grid = 240
    h = 1.0 / grid
    lbA = float(gammaln(aA) + gammaln(bA) - gammaln(aA + bA))
    p_simp = 0.0
    for i in range(grid + 1):
        x = min(1.0 - 1e-9, max(1e-9, i * h))
        w = 1 if (i == 0 or i == grid) else (4 if i % 2 == 1 else 2)
        pdfA = math.exp((aA - 1.0) * math.log(x) + (bA - 1.0) * math.log(1.0 - x) - lbA)
        p_simp += w * pdfA * float(scipy_betainc(aB, bB, x))
    p_simp = (p_simp * h) / 3.0
    p_mc_bb = float(np.mean(rng.beta(aA, bA, n_mc) > rng.beta(aB, bB, n_mc)))
    err_bb = abs(p_simp - p_mc_bb)

    # 1B. Gamma-Poisson P(A>B) closed-form vs 100,000 MC (pure Poisson, φ=1.0)
    gaA, gbA, gaB, gbB = 30.0, 5.5, 22.0, 4.8
    p_ex_gp = exact_prob_gamma_gt(gaA, gbA, gaB, gbB)
    p_mc_gp = float(np.mean(rng.gamma(gaA, 1.0 / gbA, n_mc) > rng.gamma(gaB, 1.0 / gbB, n_mc)))
    err_gp = abs(p_ex_gp - p_mc_gp)

    # 1C. Overdispersed (quasi-Poisson / Negative-Binomial) φ=3.5 closed-form vs MC
    phi_gate = PITCHER_ER_OVERDISPERSION_PHI
    p_ex_phi = exact_prob_gamma_gt(gaA, gbA, gaB, gbB, phi=phi_gate)
    p_mc_phi = float(
        np.mean(
            rng.gamma(gaA / phi_gate, phi_gate / gbA, n_mc) > rng.gamma(gaB / phi_gate, phi_gate / gbB, n_mc)
        )
    )
    err_phi = abs(p_ex_phi - p_mc_phi)

    # 2. log_bayes_factor_bb(0, 0, 0, 0) == 0.0
    bf0 = log_bayes_factor_bb(0, 0, 0, 0, 15.0, 35.0)

    # 3. Real odds-ratio matchup implementation — non-trivial invariants (replaces the old tautology
    #    `odds(bat) * odds(lg) / odds(lg)`, which cancelled out and always passed).
    lg = np.array([0.22, 0.06, 0.01, 0.03, 0.14, 0.17, 0.37])
    bat = np.array([0.26, 0.08, 0.02, 0.05, 0.16, 0.12, 0.31])
    pit = np.array([0.19, 0.05, 0.015, 0.04, 0.16, 0.24, 0.305])
    out_neutral = odds_ratio_matchup(bat, lg, lg)
    neutral_err = float(np.max(np.abs(out_neutral - bat)))
    out_lg = odds_ratio_matchup(lg, lg, lg)
    lg_err = float(np.max(np.abs(out_lg - lg)))
    out_mix = odds_ratio_matchup(bat, pit, lg)
    mix_sum_err = abs(float(out_mix.sum()) - 1.0)
    mix_delta = float(np.max(np.abs(out_mix - bat)))
    bat_hr = bat.copy()
    bat_hr[3] += 0.05
    bat_hr = bat_hr / bat_hr.sum()
    out_hr = odds_ratio_matchup(bat_hr, pit, lg)
    mono_ok = bool(out_hr[3] > out_mix[3])
    or_pass = (
        neutral_err < 1e-9
        and lg_err < 1e-9
        and mix_sum_err < 1e-9
        and mix_delta > 0.01
        and mono_ok
    )

    # 4. Markov — (a) in-sample calibration fit (honest label), (b) transition matrix invariants,
    #    (c) independent Monte-Carlo vs analytic RE.
    m_errs = [abs(m["calibratedR7"] - m["actualR7"]) for m in markov_models.values()]
    max_m_err = max(m_errs) if m_errs else 0.0
    m_pass_cnt = sum(1 for e in m_errs if e < 0.15)

    trans_total = 0
    trans_ok = 0
    max_row_err = 0.0
    max_solve_err = 0.0
    for sk, mk in markov_models.items():
        pi = (batter_priors or {}).get(sk, {}).get("pi")
        if not pi:
            continue
        probs = np.array(pi, dtype=np.float64)
        probs = probs / max(float(probs.sum()), EPS)
        Q, r_abs, e_vec = build_transitions(probs, float(mk["adv"]), float(mk["pRoe"]), float(mk.get("sbWp", 0.0)))
        trans_total += 1
        row_err = float(np.max(np.abs(Q.sum(axis=1) + r_abs - 1.0)))
        neg = bool((Q < -1e-12).any() or (r_abs < -1e-12).any())
        eye = np.eye(24)
        try:
            re_vec = np.linalg.solve(eye - Q, e_vec)
            res_err = float(np.max(np.abs((eye - Q) @ re_vec - e_vec)))
        except np.linalg.LinAlgError:
            re_vec = np.full(24, np.nan)
            res_err = float("inf")
        max_row_err = max(max_row_err, row_err)
        max_solve_err = max(max_solve_err, res_err)
        if row_err < 1e-9 and not neg and res_err < 1e-8 and np.isfinite(re_vec).all() and re_vec[0] > 0:
            trans_ok += 1
    trans_pass = trans_total > 0 and trans_ok == trans_total

    mc_checks: dict[str, Any] = {}
    common_mc = [
        sk for sk in (batter_priors or {})
        if sk in markov_models and (batter_priors or {})[sk].get("pi")
    ]
    if common_mc:
        latest_year = max(int(sk.split("|")[0]) for sk in common_mc)
        for sk in sorted(s for s in common_mc if s.startswith(f"{latest_year}|")):
            mk = markov_models[sk]
            pi = (batter_priors or {})[sk]["pi"]
            probs = np.array(pi, dtype=np.float64)
            probs = probs / max(float(probs.sum()), EPS)
            exact_half = expected_runs_7_homogeneous(probs, float(mk["adv"]), float(mk["pRoe"]), float(mk.get("sbWp", 0.0)))[0] / 7.0
            mc_mean = simulate_half_inning_runs(probs, float(mk["adv"]), float(mk["pRoe"]), float(mk.get("sbWp", 0.0)))
            err_mc = abs(mc_mean - exact_half)
            mc_checks[sk] = {
                "exact": round(float(exact_half), 4),
                "mc60k": round(float(mc_mean), 4),
                "err": round(float(err_mc), 4),
                "pass": err_mc < 0.05,
            }
    mc_pass = bool(mc_checks) and all(v["pass"] for v in mc_checks.values())

    gates = {
        "betaBinomialMC": {"exact": round(p_simp, 5), "mc100k": round(p_mc_bb, 5), "err": round(err_bb, 5), "pass": err_bb < 0.005},
        "gammaPoissonMC": {"exact": round(p_ex_gp, 5), "mc100k": round(p_mc_gp, 5), "err": round(err_gp, 5), "pass": err_gp < 0.005},
        "gammaPoissonOverdispersionMC": {
            "phi": phi_gate,
            "exact": round(p_ex_phi, 5),
            "mc100k": round(p_mc_phi, 5),
            "err": round(err_phi, 5),
            "pass": err_phi < 0.005,
        },
        "logBayesFactorZero": {"value": bf0, "pass": bf0 == 0.0},
        "oddsRatioMatchup": {
            "neutralPitcherMaxErr": neutral_err,
            "leagueVsLeagueMaxErr": lg_err,
            "nontrivialSumErr": round(mix_sum_err, 12),
            "nontrivialMaxDelta": round(mix_delta, 4),
            "monotoneHr": mono_ok,
            "pass": or_pass,
            "note": "실제 odds_ratio_matchup() 구현을 항등 입력·비자명 입력·단조성으로 검증 (구 oddsRatioIdentity 는 약분 동어반복)",
        },
        "markovTransitionInvariants": {
            "strataChecked": trans_total,
            "passed": trans_ok,
            "maxRowSumErr": round(max_row_err, 12),
            "maxSolveResidual": round(max_solve_err, 12),
            "pass": trans_pass,
            "note": "행합=1·비음수·(I−Q)re=e 잔차 검증. DP(병살) 상태는 전이행렬에 없음",
        },
        "markovMonteCarlo": {
            "strata": mc_checks,
            "pass": mc_pass,
            "note": "직접 시뮬레이션(6만 하프이닝)과 해석해 RE의 독립 수치 대조",
        },
        "markovCalibrationInSample": {
            "passedStrata": m_pass_cnt,
            "totalStrata": len(m_errs),
            "maxErr": round(max_m_err, 4),
            "pass": m_pass_cnt == len(m_errs),
            "note": "3파라미터(adv·pRoe·sbWp)를 actualR7 1개에 맞춘 in-sample 적합도 — 외부 예측검증 아님",
        },
    }
    gates["allPassed"] = all(g["pass"] for g in gates.values())
    return gates


def compute_carleton_stabilization(batters: list[dict], pitchers: list[dict]) -> dict[str, Any]:
    """Carleton (2012/2014) KR-21 empirical stabilization thresholds M (50% true-skill reliability)."""
    def calc_prop(k_list: list[float], n_list: list[float], min_n: float) -> dict[str, float]:
        k_arr = np.array(k_list, dtype=np.float64)
        n_arr = np.array(n_list, dtype=np.float64)
        mask = n_arr >= min_n
        k, n = k_arr[mask], n_arr[mask]
        if len(n) < 20:
            return {"m": 40.0, "mean": 0.25, "trueSd": 0.05}
        p = k / n
        w = n / n.sum()
        mu = float(np.sum(w * p))
        obs_var = float(np.sum(w * (p - mu) ** 2))
        noise_1 = mu * (1.0 - mu)
        true_var = max(1e-6, obs_var - noise_1 * float(np.sum(w * (1.0 / n))))
        m_val = float(np.clip(noise_1 / true_var, 10.0, 400.0))
        return {"m": round(m_val, 1), "mean": round(mu, 3), "trueSd": round(math.sqrt(true_var), 3)}

    b_so, b_bb, b_h, b_hr, b_xbh, b_pa, b_ab = [], [], [], [], [], [], []
    b_obp_k, b_obp_n, b_bab_k, b_bab_n = [], [], [], []
    for r in batters:
        pa = num_or_none(r.get("pa")) or 0.0
        ab = num_or_none(r.get("ab")) or 0.0
        h = num_or_none(r.get("h")) or 0.0
        d2 = num_or_none(r.get("d2")) or 0.0
        d3 = num_or_none(r.get("d3")) or 0.0
        hr = num_or_none(r.get("hr")) or 0.0
        bb = (num_or_none(r.get("bb")) or 0.0) + (num_or_none(r.get("hbp")) or 0.0)
        so = num_or_none(r.get("so")) or 0.0
        sf = num_or_none(r.get("sf")) or 0.0
        if pa > 0:
            b_so.append(so); b_bb.append(bb); b_hr.append(hr); b_pa.append(pa)
        if ab > 0:
            b_h.append(h); b_xbh.append(d2 + d3 + hr); b_ab.append(ab)
        obp_d = ab + bb + sf
        if obp_d > 0:
            b_obp_k.append(h + bb); b_obp_n.append(obp_d)
        bab_d = ab - so - hr + sf
        if bab_d > 0 and h >= hr:
            b_bab_k.append(h - hr); b_bab_n.append(bab_d)

    p_so, p_bb, p_bf = [], [], []
    for r in pitchers:
        bf = num_or_none(r.get("bf")) or 0.0
        so = num_or_none(r.get("so")) or 0.0
        bb = (num_or_none(r.get("bb")) or 0.0) + (num_or_none(r.get("hbp")) or 0.0)
        if bf > 0:
            p_so.append(so); p_bb.append(bb); p_bf.append(bf)

    return {
        "batter": {
            "kPct": calc_prop(b_so, b_pa, 25),
            "bbPct": calc_prop(b_bb, b_pa, 25),
            "avg": calc_prop(b_h, b_ab, 25),
            "obp": calc_prop(b_obp_k, b_obp_n, 25),
            "xbhPct": calc_prop(b_xbh, b_ab, 25),
            "babip": calc_prop(b_bab_k, b_bab_n, 25),
            "hrPct": calc_prop(b_hr, b_pa, 25),
        },
        "pitcher": {
            "kPct": calc_prop(p_so, p_bf, 60),
            "bbPct": calc_prop(p_bb, p_bf, 60),
        },
    }


def conditional_survival_prob(km_survival: dict[int, float], t_cur: int, k_ahead: int, tail_retention: float = 0.88) -> float:
    """Conditional survival P(T >= t_cur + k_ahead | T >= t_cur) from KM curve (1..16yr) + constant tail hazard.

    Applies tail_retention**(max(0, t - 16)) symmetrically to BOTH t_cur and t_cur + k_ahead so veterans
    past tenure 16 (e.g. 2008 debut active in 2026, t_cur=19) get the exact annual retention (0.88)
    rather than being penalized by 0.88**(t_cur + k - 16) in a single year.
    """
    if k_ahead <= 0:
        return 1.0
    max_t = max(km_survival.keys()) if km_survival else 16
    cap_t = min(16, max_t)

    def _surv(t: int) -> float:
        t_clamped = min(cap_t, max(1, t))
        base = float(km_survival.get(t_clamped, km_survival.get(cap_t, 15.0))) / 100.0
        extra = max(0, t - cap_t)
        return max(1e-6, base) * (tail_retention ** extra)

    s_now = _surv(t_cur)
    s_fut = _surv(t_cur + k_ahead)
    return float(min(1.0, max(0.0, s_fut / max(s_now, 1e-9))))


def compute_career_dynamics_and_milestones(
    batters: list[dict],
    pitchers: list[dict],
    strata_effects: dict[str, float],
    latest_year: int,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """19-year Kaplan-Meier retention, Fair longitudinal delta aging, and active milestone arrival probabilities."""
    from scipy.stats import poisson

    by_pid_yr: dict[tuple[str, int], list[float]] = defaultdict(lambda: [0.0, 0.0])
    bat_totals: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    bat_by_yr: dict[str, dict[int, dict[str, float]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))

    for r in batters:
        pa = float(safe_int(r.get("pa")))
        if pa <= 0:
            continue
        pid = str(r["player_id"])
        yr = int(r["season"])
        sk = stratum_key(r)
        eff = float(strata_effects.get(sk, 0.0))
        ops_adj = float(num_or_none(r.get("ops")) or 0.0) - eff
        by_pid_yr[(pid, yr)][0] += pa
        by_pid_yr[(pid, yr)][1] += ops_adj * pa
        for k in ("h", "hr", "rbi", "r", "sb"):
            v = float(safe_int(r.get(k)))
            bat_totals[pid][k] += v
            bat_by_yr[pid][yr][k] += v
        bat_by_yr[pid][yr]["pa"] += pa

    pit_totals: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    pit_by_yr: dict[str, dict[int, dict[str, float]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    for r in pitchers:
        outs = float(safe_int(r.get("outs")))
        if outs <= 0:
            continue
        pid = str(r["player_id"])
        yr = int(r["season"])
        pit_totals[pid]["outs"] += outs
        pit_by_yr[pid][yr]["outs"] += outs
        for k in ("so", "w", "sv"):
            v = float(safe_int(r.get(k)))
            pit_totals[pid][k] += v
            pit_by_yr[pid][yr][k] += v

    player_yrs: dict[str, dict[int, tuple[float, float]]] = defaultdict(dict)
    for (pid, yr), (pa, ops_w) in by_pid_yr.items():
        player_yrs[pid][yr] = (pa, ops_w / pa)

    all_pids = set(player_yrs.keys()) | set(pit_by_yr.keys())
    durations, events = [], []
    tenure_by_pid: dict[str, tuple[int, int]] = {}
    for pid in all_pids:
        yrs = sorted(set(player_yrs.get(pid, {}).keys()) | set(pit_by_yr.get(pid, {}).keys()))
        if not yrs:
            continue
        tot_pa = sum(v[0] for v in player_yrs.get(pid, {}).values())
        tot_outs = sum(v["outs"] for v in pit_by_yr.get(pid, {}).values())
        if tot_pa < 20 and tot_outs < 18:
            continue
        first_y, last_y = yrs[0], yrs[-1]
        tenure_by_pid[pid] = (latest_year - first_y + 1, last_y)
        durations.append(last_y - first_y + 1)
        events.append(0 if last_y >= latest_year - 1 else 1)

    surv = 1.0
    km_survival: dict[int, float] = {}
    for t in range(1, 17):
        at_risk = sum(1 for d in durations if d >= t)
        died = sum(1 for d, e in zip(durations, events) if d == t and e == 1)
        if at_risk > 0:
            surv *= 1.0 - died / at_risk
        km_survival[t] = round(surv * 100.0, 1)

    delta_by_ten: dict[int, list[tuple[float, float]]] = defaultdict(list)
    for pid, ymap in player_yrs.items():
        yrs = sorted(ymap.keys())
        first_y = yrs[0]
        for y in yrs:
            if (y - 1) in ymap and ymap[y][0] >= 25 and ymap[y - 1][0] >= 25:
                ten = min(11, y - first_y + 1)
                d_ops = ymap[y][1] - ymap[y - 1][1]
                w = (ymap[y][0] * ymap[y - 1][0]) / (ymap[y][0] + ymap[y - 1][0])
                delta_by_ten[ten].append((d_ops, w))

    delta_aging = []
    cum_ops = 0.0
    for t in range(2, 12):
        rows = delta_by_ten.get(t, [])
        if not rows:
            continue
        mean_d = float(np.average([x[0] for x in rows], weights=[x[1] for x in rows]))
        cum_ops += mean_d
        delta_aging.append({
            "tenure": t,
            "label": f"{t}년차" if t < 11 else "11년차+",
            "n": len(rows),
            "deltaOps": round(mean_d, 3),
            "cumOps": round(cum_ops, 3),
        })

    rules_path = ROOT / "config" / "milestone-rules.json"
    ms_rules = json.loads(rules_path.read_text(encoding="utf-8")) if rules_path.exists() else {}
    ms_forecasts: dict[str, dict[str, Any]] = {}

    def surv_prob(t_cur: int, k_ahead: int) -> float:
        return conditional_survival_prob(km_survival, t_cur, k_ahead)

    def forecast_for_player(pid: str, cur_totals: dict[str, float], by_yr_map: dict[int, dict[str, float]], defs: list[dict]) -> dict[str, Any] | None:
        ten_info = tenure_by_pid.get(pid)
        if not ten_info or ten_info[1] < latest_year - 1:
            return None
        ten_now = ten_info[0]
        yrs_active = sorted(by_yr_map.keys())
        if not yrs_active:
            return None
        best_item = None
        for d in defs:
            key = d["key"]
            if key == "hrOtf":
                continue
            is_inn = key == "innings"
            cur_val = (cur_totals.get("outs", 0.0) / 3.0) if is_inn else cur_totals.get(key, 0.0)
            targets = d.get("targets") or []
            nxt = next((t for t in targets if cur_val < t), None)
            if nxt is None:
                continue
            rem = nxt - cur_val
            recent_yrs = yrs_active[-3:]
            weights = [1.0, 1.5, 2.2][-len(recent_yrs):]
            vals = [
                (by_yr_map[y].get("outs", 0.0) / 3.0) if is_inn else by_yr_map[y].get(key, 0.0)
                for y in recent_yrs
            ]
            pace = float(sum(v * w for v, w in zip(vals, weights)) / max(1e-6, sum(weights)))
            if pace <= 0.15:
                continue
            est_years = rem / pace
            if est_years > 10.0:
                continue
            s_prev = 1.0
            prob_reach = 0.0
            lam_cum = 0.0
            reach_prev = 0.0
            for k in range(1, 7):
                age_mult = 1.0 if (ten_now + k) <= 8 else max(0.72, 1.0 - 0.025 * ((ten_now + k) - 8))
                lam_cum += pace * age_mult
                s_k = surv_prob(ten_now, k)
                exit_prob_k = max(0.0, s_prev - s_k)
                # 이탈은 k시즌을 뛰지 못하는 경우 → 지금까지(k-1시즌) 누적 페이스로만 달성 가능.
                # (2026-12-29 이전에는 reach_k 를 곱해 이탈한 해의 페이스까지 인정 → 확률 과대)
                prob_reach += exit_prob_k * reach_prev
                reach_prev = float(poisson.sf(max(0, math.ceil(rem) - 1), max(0.05, lam_cum)))
                s_prev = s_k
            prob_reach += s_prev * reach_prev
            prob_pct = int(round(max(1.0, min(99.0, prob_reach * 100.0))))
            if best_item is None or est_years < best_item["estYears"]:
                best_item = {
                    "key": key,
                    "label": d["label"],
                    "target": nxt,
                    "unit": d["unit"],
                    "remaining": round(rem, 1),
                    "pacePerYr": round(pace, 1),
                    "estYears": round(est_years, 1),
                    "probPct": prob_pct,
                }
        return best_item

    bat_defs = (ms_rules.get("batter") or {}).get("milestones") or []
    pit_defs = (ms_rules.get("pitcher") or {}).get("milestones") or []
    for pid, tot in bat_totals.items():
        it = forecast_for_player(pid, tot, bat_by_yr[pid], bat_defs)
        if it:
            ms_forecasts[pid] = it
    for pid, tot in pit_totals.items():
        if pid in ms_forecasts:
            continue
        it = forecast_for_player(pid, tot, pit_by_yr[pid], pit_defs)
        if it:
            ms_forecasts[pid] = it

    career_dynamics = {
        "kmSurvival": km_survival,
        "deltaAging": delta_aging,
        "rulesNote": f"생년 미기재로 데뷔 연차(Tenure) 기준 · 2시즌 이상 미출전 시 종료 간주 ({latest_year - 1}~{latest_year} 현역 우측 중도절단)",
        "attritionNote": (
            "마일스톤 달성 확률은 Kaplan-Meier 생존곡선(연 이탈 약 11~14%) 반영 — k시즌 전 이탈 시 k-1시즌 "
            "누적 페이스로만 인정. estYears 는 이탈 미반영 페이스 기준 소요 시즌."
        ),
    }
    return career_dynamics, ms_forecasts


def main() -> int:
    raw_batters = json.loads((PUBLIC_DATA / "batter_seasons.json").read_text(encoding="utf-8"))
    raw_pitchers = json.loads((PUBLIC_DATA / "pitcher_seasons.json").read_text(encoding="utf-8"))

    batters = []
    for r in raw_batters:
        if not is_valid_batter_row(r):
            continue
        r = dict(r)
        r["player_id"] = resolve_player_id(str(r["player_id"]))
        batters.append(r)

    pitchers = []
    for r in raw_pitchers:
        if not is_valid_pitcher_row(r):
            continue
        r = dict(r)
        r["player_id"] = resolve_player_id(str(r["player_id"]))
        pitchers.append(r)

    latest_year = max(int(r["season"]) for r in batters + pitchers)

    # ---- L1: Stratum priors (Dirichlet-Multinomial + Beta-Binomial + Gamma-Poisson)
    bat_strata_vecs: dict[str, list[np.ndarray]] = defaultdict(list)
    bat_avg_k, bat_avg_n = defaultdict(list), defaultdict(list)
    bat_obp_k, bat_obp_n = defaultdict(list), defaultdict(list)
    pit_strata_vecs: dict[str, list[np.ndarray]] = defaultdict(list)
    pit_er_y, pit_er_e = defaultdict(list), defaultdict(list)

    for r in batters:
        sk = stratum_key(r)
        v = batter_outcome_vec(r)
        if v is not None and safe_int(r.get("pa")) >= 15:
            bat_strata_vecs[sk].append(v)
        ab = num_or_none(r.get("ab"))
        h = num_or_none(r.get("h"))
        bb = num_or_none(r.get("bb"))
        hbp = num_or_none(r.get("hbp"))
        sf = num_or_none(r.get("sf")) or 0.0
        if ab and ab >= 10 and h is not None:
            bat_avg_k[sk].append(h)
            bat_avg_n[sk].append(ab)
        if ab is not None and h is not None and bb is not None and hbp is not None:
            denom = ab + bb + hbp + sf
            if denom >= 15:
                bat_obp_k[sk].append(h + bb + hbp)
                bat_obp_n[sk].append(denom)

    for r in pitchers:
        sk = stratum_key(r)
        v = pitcher_outcome_vec(r)
        if v is not None and safe_int(r.get("outs")) >= 15:
            pit_strata_vecs[sk].append(v)
        outs = safe_int(r.get("outs"))
        er = num_or_none(r.get("er"))
        if outs >= 15 and er is not None:
            pit_er_y[sk].append(er)
            pit_er_e[sk].append(outs / 21.0)  # 7-inning exposure units!

    box_rates_by_sk, default_box_rates = load_boxscore_stratum_rates(batters)
    batter_priors = {}
    markov_models = {}
    for sk, vecs in sorted(bat_strata_vecs.items()):
        mat = np.vstack(vecs)
        alpha = fit_dirichlet_minka(mat)
        pi = alpha / alpha.sum()
        a_avg, b_avg = fit_beta_binomial_mom(np.array(bat_avg_k[sk]), np.array(bat_avg_n[sk]))
        a_obp, b_obp = fit_beta_binomial_mom(np.array(bat_obp_k[sk]), np.array(bat_obp_n[sk]))
        batter_priors[sk] = {
            "dirAlpha": [round(float(x), 3) for x in alpha],
            "pi": [round(float(x), 5) for x in pi],
            "avgBeta": [round(a_avg, 3), round(b_avg, 3)],
            "obpBeta": [round(a_obp, 3), round(b_obp, 3)],
            "nPlayers": int(len(vecs)),
        }
        yr_str, grp = sk.split("|")
        p_rows_sk = [r for r in pitchers if str(r["season"]) == yr_str and str(r.get("league_group_code", "0")) == grp]
        tot_outs = sum(safe_int(r.get("outs")) for r in p_rows_sk)
        tot_r = sum(safe_int(r.get("r")) for r in p_rows_sk if num_or_none(r.get("r")) is not None)
        tot_er = sum(safe_int(r.get("er")) for r in p_rows_sk if num_or_none(r.get("er")) is not None)
        actual_r7 = (tot_r * 21.0 / tot_outs) if tot_outs > 0 else 8.0
        unearned_ratio = ((tot_r - tot_er) / tot_r) if tot_r > 0 and tot_r >= tot_er else 0.25
        markov_models[sk] = calibrate_amateur_markov(
            pi,
            actual_r7,
            unearned_ratio,
            box_rates_by_sk.get(sk, default_box_rates),
        )

    pitcher_priors = {}
    for sk, vecs in sorted(pit_strata_vecs.items()):
        mat = np.vstack(vecs)
        alpha = fit_dirichlet_minka(mat)
        a_er, b_er = fit_gamma_poisson_mom(np.array(pit_er_y[sk]), np.array(pit_er_e[sk]))
        pitcher_priors[sk] = {
            "dirAlpha": [round(float(x), 3) for x in alpha],
            "er7Gamma": [round(a_er, 3), round(b_er, 3)],
            "nPlayers": int(len(vecs)),
        }

    # ---- L4: Cross-Era & Cross-Division LMM (Batter OPS)
    first_yr: dict[str, int] = {}
    for r in batters:
        pid, yr = str(r["player_id"]), int(r["season"])
        first_yr[pid] = min(first_yr.get(pid, yr), yr)

    lmm_pids, lmm_sk, lmm_ten, lmm_ops, lmm_pa = [], [], [], [], []
    by_sk_ops: dict[str, list[float]] = defaultdict(list)
    for r in batters:
        pa = safe_int(r.get("pa"))
        v = batter_outcome_vec(r)
        if pa < 15 or v is None:
            continue
        ab = safe_int(r["ab"])
        if ab <= 0:
            continue
        obp = (safe_int(r["h"]) + safe_int(r["bb"]) + safe_int(r["hbp"])) / (ab + safe_int(r["bb"]) + safe_int(r["hbp"]) + safe_int(r.get("sf")))
        tb = v[0] + 2 * v[1] + 3 * v[2] + 4 * v[3]
        ops = obp + tb / ab
        pid = str(r["player_id"])
        sk = stratum_key(r)
        lmm_pids.append(pid)
        lmm_sk.append(sk)
        lmm_ten.append(int(r["season"]) - first_yr[pid])
        lmm_ops.append(ops)
        lmm_pa.append(pa)
        by_sk_ops[sk].append(ops)

    grid_q = np.linspace(0.05, 0.95, 19)
    bat_lmm = fit_era_division_lmm(lmm_pids, lmm_sk, np.array(lmm_ten), np.array(lmm_ops), np.array(lmm_pa))
    bat_quantiles = {sk: quantile_map_table(np.array(vs), grid_q) for sk, vs in by_sk_ops.items() if len(vs) >= 20}

    # ---- L5: Career EB-shrunk Batter Style Manifold (PA >= 60) + Pitcher Manifold (outs >= 45)
    bat_career_agg: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in batters:
        v = batter_outcome_vec(r)
        if v is None:
            continue
        pid = str(r["player_id"])
        d = bat_career_agg[pid]
        d["g"] += safe_int(r.get("g"))
        d["sb"] += safe_int(r.get("sb"))
        d["pa"] += float(v.sum())
        for i, val in enumerate(v):
            d[f"v{i}"] += float(val)

    all_v = np.array([[d[f"v{i}"] for i in range(7)] for d in bat_career_agg.values() if d["pa"] >= 30])
    career_alpha = fit_dirichlet_minka(all_v) if len(all_v) >= 20 else np.ones(7) * 5.0

    b_ids, b_feats, b_qual = [], [], []
    for pid, d in bat_career_agg.items():
        if d["pa"] < 60:
            continue
        raw = np.array([d[f"v{i}"] for i in range(7)])
        post = (raw + career_alpha) / (raw.sum() + career_alpha.sum())
        p1, p2, p3, phr, pbb, pso, _ = post
        hit_p = p1 + p2 + p3 + phr
        isop = (p2 + 2 * p3 + 3 * phr) / max(1.0 - pbb, EPS)
        sb_g = d["sb"] / max(d["g"], 1.0)
        b_ids.append(pid)
        b_feats.append([hit_p, isop, pbb, pso, sb_g])
        b_qual.append((hit_p + pbb) + (p1 + 2 * p2 + 3 * p3 + 4 * phr) / max(1.0 - pbb, EPS))

    bat_manifold = build_manifold_and_similarity(b_ids, np.array(b_feats), np.array(b_qual), top_k=10) if len(b_ids) >= 30 else {}

    # Pitcher career manifold (outs >= 45)
    pit_career_agg: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in pitchers:
        outs = safe_int(r.get("outs"))
        if outs <= 0:
            continue
        pid = str(r["player_id"])
        d = pit_career_agg[pid]
        d["outs"] += outs
        d["g"] += safe_int(r.get("g"))
        d["er"] += safe_int(r.get("er"))
        d["h"] += safe_int(r.get("h"))
        d["bb"] += safe_int(r.get("bb"))
        d["so"] += safe_int(r.get("so"))
        d["hr"] += safe_int(r.get("hr"))

    p_ids, p_feats, p_qual = [], [], []
    for pid, d in pit_career_agg.items():
        if d["outs"] < 45:
            continue
        ip = d["outs"] / 3.0
        era7 = min(22.0, (d["er"] * 7.0) / ip)
        whip = min(6.0, (d["h"] + d["bb"]) / ip)
        k9 = min(20.0, (d["so"] * 9.0) / ip)
        bb9 = min(18.0, (d["bb"] * 9.0) / ip)
        ip_g = min(7.0, ip / max(d["g"], 1.0))
        p_ids.append(pid)
        p_feats.append([-era7, -whip, k9, -bb9, ip_g])
        p_qual.append(-era7)

    pit_manifold = build_manifold_and_similarity(p_ids, np.array(p_feats), np.array(p_qual), top_k=10) if len(p_ids) >= 30 else {}

    # ---- L7: Rolling-Origin CV Forecast (Kalman vs Marcel) & Exact BH-FDR MIP Detection & DTW Legends
    ops_series: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
    for pid, sk, ops, pa in zip(lmm_pids, lmm_sk, lmm_ops, lmm_pa):
        ops_adj = ops - bat_lmm["strataEffects"].get(sk, 0.0)
        ops_series[pid].append((int(sk.split("|")[0]), ops_adj, float(pa)))
    collapsed_ops: dict[str, list[tuple[int, float, float]]] = {}
    for pid, rows in ops_series.items():
        by_yr: dict[int, list[tuple[float, float]]] = defaultdict(list)
        for yr, val, pa in rows:
            by_yr[yr].append((val, pa))
        collapsed_ops[pid] = [
            (yr, float(np.average([x[0] for x in vs], weights=[x[1] for x in vs])), float(sum(x[1] for x in vs)))
            for yr, vs in sorted(by_yr.items())
        ]
    pa_lg_mean = float(np.average(lmm_ops, weights=lmm_pa)) if lmm_pa else 0.85
    forecast_ops = fit_and_cv_forecast(
        collapsed_ops,
        pa_lg_mean,
        latest_year,
        raw_lmm_inputs=(lmm_pids, lmm_sk, np.array(lmm_ten), lmm_ops, lmm_pa),
    )

    # Exact one-sided BH-FDR MIP z-test across ALL eligible players (including z <= 0 so m is unbiased!)
    mip_sigma_obs = float((forecast_ops.get("params") or {}).get("sigmaObs") or 1.4)
    mip_pvals: dict[str, float] = {}
    mip_raw_info: dict[str, dict[str, Any]] = {}
    for pid, rows in collapsed_ops.items():
        if len(rows) < 2 or rows[-1][0] != latest_year:
            continue
        (y_prev, v_prev, n_prev), (y_curr, v_curr, n_curr) = rows[-2], rows[-1]
        if n_prev < 20 or n_curr < 20 or (y_curr - y_prev) > 2:
            continue
        se = mip_sigma_obs * math.sqrt(1.0 / n_prev + 1.0 / n_curr)
        z = (v_curr - v_prev) / max(se, EPS)
        mip_pvals[pid] = float(1.0 - norm.cdf(z))
        mip_raw_info[pid] = {
            "year": y_curr,
            "prevYear": y_prev,
            "prev": round(v_prev, 3),
            "curr": round(v_curr, 3),
            "delta": round(v_curr - v_prev, 3),
            "z": round(z, 2),
        }
    mip_qvals = bh_fdr(mip_pvals)
    mip_passed = {
        pid: {**mip_raw_info[pid], "q": q}
        for pid, q in mip_qvals.items()
        if q < 0.10 and mip_raw_info[pid]["delta"] > 0
    }

    # DTW Career Trajectory Legend Matches (players with >= 3 seasons vs veterans with >= 5 seasons)
    dtw_curves: dict[str, np.ndarray] = {}
    dtw_spans: dict[str, str] = {}
    for pid, rows in collapsed_ops.items():
        valid = [row for row in rows if row[2] >= 15]
        if len(valid) >= 3:
            seq = np.array([row[1] for row in valid[-6:]], dtype=np.float64)
            dtw_curves[pid] = seq
            dtw_spans[pid] = f"{valid[0][0]}–{valid[-1][0]}"

    legend_ids = [pid for pid, rows in collapsed_ops.items() if pid in dtw_curves and len([r for r in rows if r[2] >= 15]) >= 5]
    legend_ids.sort(key=lambda pid: -len(collapsed_ops[pid]))
    legend_ids = legend_ids[:160]

    dtw_matches: dict[str, list[list[Any]]] = {}
    for pid, seq in dtw_curves.items():
        if pid not in forecast_ops["forecasts"] and len(seq) < 4:
            continue
        dists = []
        for lid in legend_ids:
            if lid == pid:
                continue
            d = dtw_distance(seq, dtw_curves[lid])
            dists.append((d, lid))
        dists.sort(key=lambda x: x[0])
        dtw_matches[pid] = [[lid, round(d, 3), dtw_spans[lid]] for d, lid in dists[:3]]

    # ---- Phase 2: Carleton KR-21 Stabilization & 19-Year Career Dynamics
    stabilization = compute_carleton_stabilization(batters, pitchers)
    career_dynamics, milestone_forecasts = compute_career_dynamics_and_milestones(
        batters, pitchers, bat_lmm["strataEffects"], latest_year
    )

    # ---- L8: Temporal Dynasty Graph
    graph = build_dynasty_graph(batters, pitchers)

    # ---- Phase 1 Verification Gates (Fail-Closed: 게이트 실패 시 산출물 덮어쓰기 금지)
    gates = run_verification_gates(markov_models, batter_priors)
    fip_context = compute_fip_context(batter_priors, markov_models)

    if not gates.get("allPassed"):
        failed = {k: v for k, v in gates.items() if isinstance(v, dict) and not v.get("pass")}
        print(f"ERROR: verification gates failed — aborting without writing outputs: {failed}")
        return 1

    # ---- Save compact artifacts
    sizes = [
        write_pair("math_priors.json", {
            "meta": {
                "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "latestYear": latest_year,
                "outcomes": OUTCOME_NAMES,
                "huberDelta": HUBER_DELTA_DEFAULT,
                "overdispersionPhi": {"er": PITCHER_ER_OVERDISPERSION_PHI, "whip": PITCHER_WHIP_OVERDISPERSION_PHI},
                "modelNotes": {
                    "dpTransition": "DP(병살)는 24상태 전이행렬에 없다 — dp_obs는 ROE 사전확률 보조 조정에만 사용",
                    "markovCalibration": "3파라미터(adv·pRoe·sbWp)를 actualR7 1값에 맞춘 미달결정 in-sample 적합",
                    "lmmIdentifiability": "연차=시즌−데뷔연도로 연차·연도·선수 효과가 겹침 — Ridge 고정(lam_player=2.5·lam_stratum=0.5) + 한계 명시",
                },
            },
            "batterPriors": batter_priors,
            "pitcherPriors": pitcher_priors,
            "markov": markov_models,
            "translation": {"batterOpsLmm": bat_lmm, "quantileGrid": [round(float(x), 2) for x in grid_q], "batterOpsQuantiles": bat_quantiles},
            "stabilization": stabilization,
            "fipContext": fip_context,
            "validation": gates,
        }),
        write_pair("math_forecasts.json", {
            "ops": forecast_ops,
            "mipFdr": mip_qvals,
            "mipPassed": mip_passed,
            "dtwLegends": dtw_matches,
            "careerDynamics": career_dynamics,
            "milestoneForecasts": milestone_forecasts,
        }),
        write_pair("math_graph.json", graph),
    ]

    print(f"Done. Strata(bat={len(batter_priors)}, pit={len(pitcher_priors)}), Bridge={bat_lmm['bridgePlayerCount']}")
    print(f"LMM Huber δ={bat_lmm.get('huberDelta')} · downweighted={bat_lmm.get('huberDownweightedFrac', 0) * 100:.1f}% (obs={bat_lmm.get('obsCount')})")
    print(f"FIP context: hrBreakdown={fip_context.get('hrBreakdown')} · wFip7(Hr-matched)={fip_context.get('wonjuWfip7HrMatched')}")
    print(f"ForecastCV ({forecast_ops['selectedModel']}): {forecast_ops['cv']}")
    print(f"MIP FDR (q<0.10): {len(mip_passed)} / {len(mip_qvals)} tested | DTW matched: {len(dtw_matches)} players | Milestone forecasts: {len(milestone_forecasts)}")
    print(f"Gates allPassed={gates['allPassed']}: { {k: v.get('pass') for k, v in gates.items() if isinstance(v, dict)} }")
    for s in sizes:
        print(f"  {s['file']}: raw={s['rawKB']} KB | gzip={s['gzipKB']} KB")
    return 0 if gates["allPassed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())