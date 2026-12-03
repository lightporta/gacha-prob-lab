"""Mathematical verification, Monte Carlo validation, API, and CLI tests."""

from __future__ import annotations

import json
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.api import app
from backend.cli import main as cli_main
from backend.config import ModelConfig
from backend.exact_solver import (
    build_transition_matrices,
    consolidated_win_rate,
    exact_bundle,
    n1_stationary_pmf,
    n_any_pmf,
    nm_fft_classic,
    nm_sparse_dp,
    stationary_r,
    xt_sparse_dp,
)
from backend.mechanics import hazard
from backend.simulator import convergence_log, simulate_cycles, simulate_patches


def test_n_any_pmf_and_hazard() -> None:
    cfg = ModelConfig()
    assert hazard(90, cfg) == 1.0
    assert abs(hazard(1, cfg) - 0.006) < 1e-15
    assert abs(hazard(74, cfg) - 0.066) < 1e-15

    f = n_any_pmf(cfg)
    assert len(f) == 90
    assert abs(f.sum() - 1.0) < 1e-12

    # Direct product computation
    direct = np.zeros(90, dtype=np.float64)
    surv = 1.0
    for n in range(1, 91):
        hn = hazard(n, cfg)
        direct[n - 1] = hn * surv
        surv *= 1.0 - hn
    assert np.allclose(f, direct, atol=1e-14)

    sup = np.arange(1, 91, dtype=np.float64)
    mean_any = float(np.dot(sup, f))
    assert 62.0 < mean_any < 62.6


def test_classic_n1_mean_and_sum() -> None:
    cfg = ModelConfig(mode="classic_5050")
    f_any = n_any_pmf(cfg)
    mean_any = float(np.dot(np.arange(1, 91), f_any))

    f1 = n1_stationary_pmf(cfg)
    assert len(f1) == 180
    assert abs(f1.sum() - 1.0) < 1e-12

    mean1 = float(np.dot(np.arange(1, 181), f1))
    assert abs(mean1 - 1.5 * mean_any) < 1e-9


def test_classic_nm_fft_matches_sparse_dp() -> None:
    cfg = ModelConfig(mode="classic_5050")
    for m in range(1, 8):
        pmf_fft = nm_fft_classic(cfg, m)
        pmf_dp = nm_sparse_dp(cfg, m, start="config")
        assert len(pmf_fft) == len(pmf_dp) == 180 * m
        assert abs(pmf_fft.sum() - 1.0) < 1e-10
        assert abs(pmf_dp.sum() - 1.0) < 1e-10
        max_diff = float(np.max(np.abs(pmf_fft - pmf_dp)))
        assert max_diff < 1e-10, f"m={m} max diff {max_diff}"


def test_transition_matrices_row_stochastic() -> None:
    for mode in ("classic_5050", "capturing_radiance"):
        cfg = ModelConfig(mode=mode)
        P0, P1 = build_transition_matrices(cfg)
        P = P0 + P1
        row_sums = np.asarray(P.sum(axis=1)).ravel()
        assert np.allclose(row_sums, 1.0, atol=1e-12)
        expected_states = 180 if mode == "classic_5050" else 720
        assert P.shape == (expected_states, expected_states)


def test_capturing_radiance_stationary_and_win_rate() -> None:
    cfg = ModelConfig(mode="capturing_radiance")
    pi = stationary_r(cfg)
    expected_pi = np.array([1.0 / 3.0, 1.0 / 3.0, 2.0 / 9.0, 1.0 / 9.0])
    assert np.allclose(pi, expected_pi, atol=1e-9)

    win_rate = consolidated_win_rate(cfg)
    assert abs(win_rate - 5.0 / 9.0) < 1e-9


def test_capturing_radiance_n1_dp_matches_closed_form() -> None:
    cfg = ModelConfig(mode="capturing_radiance")
    pmf_closed = n1_stationary_pmf(cfg)
    pmf_dp = nm_sparse_dp(cfg, 1, start="stationary")
    max_diff = float(np.max(np.abs(pmf_closed - pmf_dp)))
    assert max_diff < 1e-10


@pytest.mark.parametrize("mode", ["classic_5050", "capturing_radiance"])
def test_mc_cycles_vs_exact(mode: str) -> None:
    cfg = ModelConfig(mode=mode)
    df = simulate_cycles(cfg, n=200_000, seed=123, stationary_start=True)
    conv = convergence_log(df, cfg)
    last = conv.iloc[-1]
    assert last["ks_statistic"] < 0.01
    assert abs(last["emp_mean"] - last["exact_mean"]) < 0.5


def test_xt_pmf_mc_and_clt() -> None:
    cfg = ModelConfig(mode="capturing_radiance", primogems_per_version=10400, horizon_T=30)
    xt = xt_sparse_dp(cfg)
    patches = xt["patches"]
    assert len(patches) == 30
    for p in patches:
        assert abs(sum(p["pmf"]) - 1.0) < 1e-10

    df = simulate_patches(cfg, n_sims=20_000, T=30, seed=99)
    for t in (1, 5, 30):
        vals = df[df["patch_t"] == t]["cumulative_featured"].to_numpy(dtype=np.float64)
        mc_mean = float(np.mean(vals))
        mc_se = float(np.std(vals, ddof=1) / np.sqrt(len(vals)))
        exact_mean = patches[t - 1]["mean"]
        assert abs(mc_mean - exact_mean) <= 4.0 * max(mc_se, 1e-9)

    p30 = patches[29]
    rel_clt_err = abs(p30["clt"]["mean"] - p30["mean"]) / p30["mean"]
    assert rel_clt_err < 0.03


def test_saving_mode_invariants() -> None:
    cfg = ModelConfig(
        mode="capturing_radiance",
        primogems_per_version=10400,
        banner_desire_prob=0.5,
        target_copies=2,
        horizon_T=12,
    )
    df = simulate_patches(cfg, n_sims=500, T=12, seed=7)
    assert (df["wallet_end"] >= 0.0).all()

    missed = df[df["banner_missed"]]
    assert len(missed) > 0
    # On any missed desired banner, the player must have spent all whole Fates
    # and still obtained fewer than target_copies.
    assert (missed["featured_obtained_this_patch"] < cfg.target_copies).all()
    assert (missed["wallet_end"] < 1.0).all()

    # Non-desired patches have fates_spent == 0 and featured_obtained_this_patch == 0
    # and cannot be marked banner_missed.
    no_spend = df[df["fates_spent"] == 0]
    assert (no_spend["featured_obtained_this_patch"] == 0).all()


def test_api_exact_smoke() -> None:
    client = TestClient(app)
    resp = client.post("/api/exact", json=ModelConfig().model_dump())
    assert resp.status_code == 200
    data = resp.json()
    for key in ("n1", "nm", "xt", "meta"):
        assert key in data


def test_cli_export_creates_all_files(tmp_path) -> None:
    out_dir = tmp_path / "exports"
    cli_main(
        [
            "export",
            "--out",
            str(out_dir),
            "--cycles",
            "2000",
            "--sims",
            "200",
            "--T",
            "5",
        ]
    )

    exact_path = out_dir / "exact_distributions.json"
    cycles_path = out_dir / "pull_cycles.csv"
    patches_path = out_dir / "patch_trajectories.csv"
    conv_path = out_dir / "convergence_log.csv"

    for p in (exact_path, cycles_path, patches_path, conv_path):
        assert p.exists()

    exact_data = json.loads(exact_path.read_text(encoding="utf-8"))
    assert "n_any" in exact_data and "n1" in exact_data

    cycles_df = pd.read_csv(cycles_path)
    assert list(cycles_df.columns) == [
        "cycle_id",
        "pulls_used",
        "path_tag",
        "pity_at_win",
        "started_with_g",
        "started_with_r",
        "cumulative_pulls",
    ]
    assert len(cycles_df) == 2000

    patches_df = pd.read_csv(patches_path)
    assert list(patches_df.columns) == [
        "sim_id",
        "patch_t",
        "fates_earned",
        "fates_spent",
        "wallet_end",
        "featured_obtained_this_patch",
        "cumulative_featured",
        "end_k",
        "end_g",
        "end_r",
        "banner_missed",
    ]
    assert len(patches_df) == 200 * 5

    conv_df = pd.read_csv(conv_path)
    assert list(conv_df.columns) == [
        "sample_size_M",
        "emp_mean",
        "exact_mean",
        "emp_std",
        "exact_std",
        "ks_statistic",
        "l1_error",
    ]
