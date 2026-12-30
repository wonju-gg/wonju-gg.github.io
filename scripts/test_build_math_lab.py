#!/usr/bin/env python3
"""3단계 수학 정확도 패치 단위 테스트 (2026-12-29).

대상: build_math_lab — 과분산 φ Gamma-Poisson 비교 · Huber δ · 마르코프 게이트 ·
oddsRatioMatchup 불변식 · wFIP7 참고 문맥(그라운드 홈런 한계).
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

try:
    import numpy as np  # type: ignore

    HAS_NUMPY = True
except ModuleNotFoundError:  # CI Unit tests 단계는 numpy 미설치 — 아래 테스트는 skip
    np = None  # type: ignore
    HAS_NUMPY = False


def _has_math_deps() -> bool:
    if not HAS_NUMPY:
        return False
    try:
        import scipy  # noqa: F401
        import sklearn  # noqa: F401
        return True
    except ModuleNotFoundError:
        return False


HAS_MATH_DEPS = _has_math_deps()
SKIP_REASON = "numpy/scipy/scikit-learn 미설치 환경(CI)에서는 건너뜀 — 로컬 수학 엔진 환경에서 수행"

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))


@unittest.skipUnless(HAS_MATH_DEPS, SKIP_REASON)
class OverdispersionGammaTest(unittest.TestCase):
    # 2026-12-29 통계 재검증 예시: 40이닝 자책 35점 vs 55점 (2026|37 사전 er7Gamma [3.938, 0.464])
    A0, B0 = 3.938, 0.464
    E = 40.0 * 3.0 / 21.0  # 7이닝 노출 단위

    def test_poisson_phi1_matches_legacy_closed_form(self):
        aA, bA = self.A0 + 35.0, self.B0 + self.E
        aB, bB = self.A0 + 55.0, self.B0 + self.E
        import build_math_lab as m

        p = m.exact_prob_gamma_gt(aB, bB, aA, bA, phi=1.0)
        self.assertAlmostEqual(p, 0.9792, places=4)

    def test_phi35_reduces_confidence_to_about_86pct(self):
        import build_math_lab as m

        aA, bA = self.A0 + 35.0, self.B0 + self.E
        aB, bB = self.A0 + 55.0, self.B0 + self.E
        p1 = m.exact_prob_gamma_gt(aB, bB, aA, bA, phi=1.0)
        p35 = m.exact_prob_gamma_gt(aB, bB, aA, bA, phi=m.PITCHER_ER_OVERDISPERSION_PHI)
        self.assertAlmostEqual(m.PITCHER_ER_OVERDISPERSION_PHI, 3.5)
        self.assertAlmostEqual(p35, 0.8646, delta=0.005)
        self.assertLess(p35, p1)
        self.assertGreater(p35, 0.5)
        # 기본 래퍼는 실측 φ=3.5 를 적용해야 한다
        self.assertAlmostEqual(m.compare_pitcher_rate_gt(aB, bB, aA, bA), p35, places=12)

    def test_phi_preserves_mean_and_inflates_variance(self):
        a, b = 12.0, 3.0
        mean = a / b
        var = a / (b ** 2)
        for phi in (1.0, 2.35, 3.5, 8.58):
            self.assertAlmostEqual((a / phi) / (b / phi), mean, places=12)
            self.assertAlmostEqual((a / phi) / ((b / phi) ** 2), var * phi, places=10)

    def test_gamma_poisson_mc_gate_with_phi(self):
        import build_math_lab as m

        rng = np.random.default_rng(20261219)
        gaA, gbA, gaB, gbB = 30.0, 5.5, 22.0, 4.8
        phi = m.PITCHER_ER_OVERDISPERSION_PHI
        p = m.exact_prob_gamma_gt(gaA, gbA, gaB, gbB, phi=phi)
        mc = float(np.mean(rng.gamma(gaA / phi, phi / gbA, 200_000) > rng.gamma(gaB / phi, phi / gbB, 200_000)))
        self.assertLess(abs(p - mc), 0.005)


@unittest.skipUnless(HAS_MATH_DEPS, SKIP_REASON)
class MarkovGateTest(unittest.TestCase):
    # 클래스 정의 시점에는 numpy 가 없을 수 있으므로(CI) 순수 리스트로 둔다
    PROBS = [0.22, 0.05, 0.02, 0.01, 0.15, 0.15, 0.40]

    def test_transition_rows_are_probabilities(self):
        import build_math_lab as m

        Q, r_abs, e = m.build_transitions(self.PROBS, 0.5, 0.1, 0.1)
        self.assertEqual(Q.shape, (24, 24))
        self.assertTrue(np.all(Q >= -1e-12))
        self.assertTrue(np.all(r_abs >= -1e-12))
        self.assertTrue(np.allclose(Q.sum(axis=1) + r_abs, 1.0, atol=1e-12))
        re = np.linalg.solve(np.eye(24) - Q, e)
        self.assertTrue(np.allclose((np.eye(24) - Q) @ re, e, atol=1e-10))

    def test_monte_carlo_matches_analytic_re(self):
        import build_math_lab as m

        exact_half = m.expected_runs_7_homogeneous(self.PROBS, 0.5, 0.1, 0.1)[0] / 7.0
        mc = m.simulate_half_inning_runs(self.PROBS, 0.5, 0.1, 0.1, n_sims=60_000)
        self.assertLess(abs(mc - exact_half), 0.05)

    def test_event_run_value_ordering(self):
        import build_math_lab as m

        v = m.markov_event_run_values(self.PROBS, 0.5, 0.1, 0.1)
        self.assertGreater(v["HR"], v["3B"])
        self.assertGreater(v["3B"], v["2B"])
        self.assertGreater(v["2B"], v["1B"])
        self.assertGreater(v["1B"], v["BB_HBP"])
        self.assertGreater(v["BB_HBP"], v["SO"])


@unittest.skipUnless(HAS_MATH_DEPS, SKIP_REASON)
class OddsRatioAndFipContextTest(unittest.TestCase):
    def test_odds_ratio_matchup_invariants(self):
        import build_math_lab as m

        lg = np.array([0.22, 0.06, 0.01, 0.03, 0.14, 0.17, 0.37])
        bat = np.array([0.26, 0.08, 0.02, 0.05, 0.16, 0.12, 0.31])
        pit = np.array([0.19, 0.05, 0.015, 0.04, 0.16, 0.24, 0.305])
        self.assertTrue(np.allclose(m.odds_ratio_matchup(bat, lg, lg), bat, atol=1e-9))
        self.assertTrue(np.allclose(m.odds_ratio_matchup(lg, lg, lg), lg, atol=1e-9))
        mix = m.odds_ratio_matchup(bat, pit, lg)
        self.assertAlmostEqual(float(mix.sum()), 1.0, places=10)
        self.assertTrue(np.all(mix > 0) and np.all(mix < 1))
        self.assertGreater(float(np.max(np.abs(mix - bat))), 0.01)
        # 단조성: 타자 홈런 확률을 올리면 맞대결 홈런 확률도 오른다
        bat_hr = bat.copy()
        bat_hr[3] += 0.05
        bat_hr = bat_hr / bat_hr.sum()
        self.assertGreater(m.odds_ratio_matchup(bat_hr, pit, lg)[3], mix[3])

    def test_fip_context_marks_ground_hr_and_reference_wfip7(self):
        import json
        import build_math_lab as m

        ctx = m.compute_fip_context(
            {"2026|37": {"pi": [0.22, 0.05, 0.02, 0.01, 0.15, 0.15, 0.40]}},
            {"2026|37": {"adv": 0.5, "pRoe": 0.1, "sbWp": 0.1}},
        )
        hb = ctx["hrBreakdown"]
        self.assertIsNotNone(hb)
        # 2008~2026 19시즌 전부 포함(2010 북원리그 포함) — 고정 하드코딩 대신 원본 JSON과 일치 검증
        raw_hb = json.loads((m.OUT_GAMES / "hr_breakdown.json").read_text(encoding="utf-8"))
        exp_otf = sum(int(v.get("otf", 0)) for k, v in raw_hb.items())
        exp_g = sum(int(v.get("g", 0)) for k, v in raw_hb.items())
        self.assertTrue(any(k.split("|")[1] == "2010" for k in raw_hb))
        self.assertEqual(hb["overTheFence"], exp_otf)
        self.assertEqual(hb["ground"], exp_g)
        self.assertEqual(hb["total"], exp_otf + exp_g)
        self.assertAlmostEqual(hb["groundShare"], round(exp_g / (exp_otf + exp_g), 4), places=4)
        self.assertIn(f"{hb['groundShare'] * 100:.1f}%", ctx["notes"]["homeRunSplit"])
        self.assertIn("그라운드", ctx["notes"]["homeRunSplit"])

        # 평균 타석 기준(zero-mean RE24) wFIP7: MLB(BB 2.333, SO -1.556) 대비 볼넷·삼진 모두 억제 가치가 더 큼
        ref = ctx["wonjuWfip7HrMatched"]["2026|37"]
        self.assertAlmostEqual(ref["HR"], 10.111, places=3)
        self.assertGreater(ref["BB_HBP"], 2.333 * 1.5)
        self.assertLess(ref["SO"], -1.556 * 2.0)

        # 평균 타석 기준 RE24 델타의 기댓값은 0(항등식)이어야 하며, p_roe 반영으로 SO < OUT_BIP(0) 이다
        v_out = ctx["wonjuMarkovRunValueVsOut"]["2026|37"]
        self.assertLess(v_out["SO"], -0.05)

    def test_invalid_phi_falls_back_to_poisson(self):
        import build_math_lab as m

        p1 = m.exact_prob_gamma_gt(30.0, 5.5, 22.0, 4.8, phi=1.0)
        for bad in (0.0, -2.5, float("nan"), float("inf")):
            self.assertAlmostEqual(m.exact_prob_gamma_gt(30.0, 5.5, 22.0, 4.8, phi=bad), p1, places=12)

    def test_veteran_conditional_survival_applies_symmetric_tail_decay(self):
        import build_math_lab as m

        km = {t: max(14.3, 100.0 - 5.5 * (t - 1)) for t in range(1, 17)}
        # t_cur=19 (2008년 데뷔 현역)의 1년 생존율은 0.88**4(~0.60)가 아니라 정확히 0.88 이어야 한다
        self.assertAlmostEqual(m.conditional_survival_prob(km, 19, 1), 0.88, places=6)
        self.assertAlmostEqual(m.conditional_survival_prob(km, 19, 2), 0.88 ** 2, places=6)
        self.assertAlmostEqual(m.conditional_survival_prob(km, 16, 1), 0.88, places=6)


@unittest.skipUnless(HAS_MATH_DEPS, SKIP_REASON)
class HuberDeltaTest(unittest.TestCase):
    def test_default_delta_is_032_and_relaxes_downweighting(self):
        import build_math_lab as m

        self.assertAlmostEqual(m.HUBER_DELTA_DEFAULT, 0.32)
        rng = np.random.default_rng(7)
        n = 160
        pids = [f"P{i}" for i in range(n)]
        strata = ["2020|37" if i % 2 == 0 else "2021|37" for i in range(n)]
        tenures = np.array([i % 5 for i in range(n)], dtype=float)
        y = 0.85 + 0.02 * tenures + rng.normal(0, 0.12, n)
        y[:8] += 1.0  # 이상치
        exposures = np.full(n, 60.0)
        r15 = m.fit_era_division_lmm(pids, strata, tenures, y, exposures, huber_delta=0.15)
        r_def = m.fit_era_division_lmm(pids, strata, tenures, y, exposures)
        self.assertAlmostEqual(r_def["huberDelta"], 0.32)
        self.assertGreater(r15["huberDownweightedFrac"], r_def["huberDownweightedFrac"])
        self.assertGreater(r_def["huberDownweightedFrac"], 0.0)
        self.assertLessEqual(r_def["huberDownweightedFrac"], 1.0)


if __name__ == "__main__":
    unittest.main()
