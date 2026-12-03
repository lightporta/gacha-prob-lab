"""Exact analytical solvers via FFT convolution and sparse Markov DP."""

from __future__ import annotations

from functools import lru_cache
import numpy as np
from scipy import sparse
from scipy.signal import fftconvolve
from scipy.stats import norm

from backend.config import ModelConfig
from backend.mechanics import five_star_outcomes, hazard_array


def _moments_from_pmf(support: np.ndarray, pmf: np.ndarray) -> tuple[float, float, float]:
    """Return (mean, variance, std) for a discrete PMF over integer support."""
    mean = float(np.dot(support, pmf))
    ex2 = float(np.dot(support * support, pmf))
    var = max(0.0, ex2 - mean * mean)
    return mean, var, float(np.sqrt(var))


def _discrete_quantiles(support: np.ndarray, cdf: np.ndarray, probs: tuple[float, ...]) -> dict[str, int]:
    """Return smallest support value x where CDF(x) >= p for each probability."""
    out: dict[str, int] = {}
    for p in probs:
        idx = int(np.searchsorted(cdf, p - 1e-15, side="left"))
        idx = min(idx, len(support) - 1)
        label = f"P{int(round(p * 100))}"
        out[label] = int(support[idx])
    return out


def n_any_pmf(cfg: ModelConfig) -> np.ndarray:
    """Exact waiting-time PMF f(n) for any 5-star over n = 1..hard_pity."""
    h = hazard_array(cfg)
    surv = np.ones_like(h)
    if len(h) > 1:
        surv[1:] = np.cumprod(1.0 - h[:-1])
    pmf = h * surv
    return pmf


def stationary_r(cfg: ModelConfig) -> np.ndarray:
    """Stationary distribution pi over consecutive-loss counter r in {0, 1, 2, 3} at cycle start."""
    if cfg.mode == "classic_5050":
        return np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float64)

    T = np.zeros((4, 4), dtype=np.float64)
    for r in range(4):
        p = float(cfg.cr_trigger_probs[r])
        # Direct 50/50 win: r -> max(r - 1, 0)
        T[r, max(r - 1, 0)] += 0.5
        # Capturing Radiance rescue: r -> 1
        T[r, 1] += 0.5 * p
        # Loss -> guaranteed featured -> cycle ends with r -> min(r + 1, 3)
        T[r, min(r + 1, 3)] += 0.5 * (1.0 - p)

    # Solve (T^T - I) pi = 0 with sum(pi) = 1
    A = T.T - np.eye(4, dtype=np.float64)
    A[-1, :] = 1.0
    b = np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)
    try:
        pi = np.linalg.solve(A, b)
        if np.all(pi >= -1e-12) and abs(pi.sum() - 1.0) < 1e-9:
            pi = np.clip(pi, 0.0, None)
            return pi / pi.sum()
    except np.linalg.LinAlgError:
        pass

    # Fallback power iteration from r=0 for reducible edge configurations
    pi = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float64)
    acc = np.zeros(4, dtype=np.float64)
    for step in range(2000):
        pi = pi @ T
        if step >= 500:
            acc += pi
    return acc / acc.sum()


def consolidated_win_rate(cfg: ModelConfig) -> float:
    """Long-run probability that a 50/50 cycle (starting at g=0) yields a featured 5-star without losing."""
    if cfg.mode == "classic_5050":
        return 0.5
    pi = stationary_r(cfg)
    w = np.array([0.5 + 0.5 * float(cfg.cr_trigger_probs[r]) for r in range(4)], dtype=np.float64)
    return float(np.dot(pi, w))


def n1_stationary_pmf(cfg: ModelConfig) -> np.ndarray:
    """Exact stationary-cycle PMF f_feat(n) for N_1 over n = 1..(2 * hard_pity)."""
    K = cfg.hard_pity
    f = n_any_pmf(cfg)
    f_pad = np.zeros(2 * K, dtype=np.float64)
    f_pad[:K] = f

    f2 = np.convolve(f, f)  # length 2*K - 1, corresponding to n = 2..2*K
    f2_pad = np.zeros(2 * K, dtype=np.float64)
    f2_pad[1:] = f2

    w_bar = consolidated_win_rate(cfg)
    return w_bar * f_pad + (1.0 - w_bar) * f2_pad


def nm_fft_classic(cfg: ModelConfig, m: int) -> np.ndarray:
    """Exact m-fold FFT convolution PMF for classic_5050 mode over n = 1..(2 * hard_pity * m)."""
    if cfg.mode != "classic_5050":
        raise ValueError("nm_fft_classic is only exact for classic_5050 (i.i.d. cycles)")
    K = cfg.hard_pity
    f1 = n1_stationary_pmf(cfg)
    # Represent on 0..2*K so index n corresponds to pull count n
    base = np.zeros(2 * K + 1, dtype=np.float64)
    base[1:] = f1

    cur = base.copy()
    for _ in range(m - 1):
        cur = fftconvolve(cur, base)
        cur = np.clip(cur, 0.0, None)

    total_len = 2 * K * m
    pmf = cur[1 : total_len + 1].copy()
    return pmf


def _r_size(cfg: ModelConfig) -> int:
    return 1 if cfg.mode == "classic_5050" else 4


def state_index(k: int, g: int, r: int, cfg: ModelConfig) -> int:
    """Flatten (k, g, r) into [0, S)."""
    K = cfg.hard_pity
    return k + K * (g + 2 * r)


def build_transition_matrices(cfg: ModelConfig) -> tuple[sparse.csr_matrix, sparse.csr_matrix]:
    """Build sparse (P0, P1) transition matrices over (k, g, r).

    P0 contains transitions that do NOT produce a featured 5-star;
    P1 contains transitions that DO produce a featured 5-star.
    P = P0 + P1 is row-stochastic.
    """
    K = cfg.hard_pity
    R = _r_size(cfg)
    S = K * 2 * R
    h = hazard_array(cfg)

    rows0, cols0, data0 = [], [], []
    rows1, cols1, data1 = [], [], []

    for r in range(R):
        for g in range(2):
            for k in range(K):
                src = k + K * (g + 2 * r)
                hk = float(h[k])
                if hk < 1.0 and k + 1 < K:
                    dst = (k + 1) + K * (g + 2 * r)
                    rows0.append(src)
                    cols0.append(dst)
                    data0.append(1.0 - hk)

                if hk > 0.0:
                    for prob, featured, _, new_g, new_r in five_star_outcomes(g, r, cfg):
                        dst = 0 + K * (new_g + 2 * new_r)
                        w = hk * prob
                        if featured:
                            rows1.append(src)
                            cols1.append(dst)
                            data1.append(w)
                        else:
                            rows0.append(src)
                            cols0.append(dst)
                            data0.append(w)

    P0 = sparse.csr_matrix((data0, (rows0, cols0)), shape=(S, S), dtype=np.float64)
    P1 = sparse.csr_matrix((data1, (rows1, cols1)), shape=(S, S), dtype=np.float64)

    row_sums = np.asarray((P0 + P1).sum(axis=1)).ravel()
    assert np.allclose(row_sums, 1.0, atol=1e-12), "Transition matrix P0 + P1 is not row-stochastic"
    return P0, P1


def _initial_distribution(cfg: ModelConfig, start: str = "config") -> np.ndarray:
    K = cfg.hard_pity
    R = _r_size(cfg)
    S = K * 2 * R
    v0 = np.zeros(S, dtype=np.float64)
    if start == "stationary":
        pi = stationary_r(cfg)
        for r in range(R):
            v0[state_index(0, 0, r, cfg)] = pi[r]
    elif start == "config":
        r0 = cfg.initial_r if cfg.mode == "capturing_radiance" else 0
        v0[state_index(cfg.initial_k, cfg.initial_g, r0, cfg)] = 1.0
    else:
        raise ValueError(f"Unknown start mode: {start}")
    return v0


def nm_sparse_dp(cfg: ModelConfig, m: int, start: str = "config") -> np.ndarray:
    """Exact waiting-time PMF for N_m via sparse Markov counting DP over n = 1..(2 * hard_pity * m)."""
    K = cfg.hard_pity
    max_n = 2 * K * m
    P0, P1 = build_transition_matrices(cfg)
    P0_T = P0.T.tocsr()
    P1_T = P1.T.tocsr()

    S = P0.shape[0]
    V_T = np.zeros((S, m + 1), dtype=np.float64)
    V_T[:, 0] = _initial_distribution(cfg, start=start)

    pmf = np.zeros(max_n, dtype=np.float64)
    prev_cdf = 0.0
    for n in range(max_n):
        A_T = P0_T @ V_T
        B_T = P1_T @ V_T
        V_new = A_T
        V_new[:, 1:] += B_T[:, :-1]
        V_new[:, -1] += B_T[:, -1]  # bin m absorbs X_n >= m
        V_T = V_new

        cdf_n = float(V_T[:, m].sum())
        pmf[n] = max(0.0, cdf_n - prev_cdf)
        prev_cdf = cdf_n

    return pmf


def xt_sparse_dp(cfg: ModelConfig) -> dict:
    """Compute exact X(t) distributions for t = 1..horizon_T and Renewal CLT comparison.

    Note: In Capturing Radiance mode, consecutive featured cycles form a Markov
    renewal process rather than an i.i.d. renewal process, so the Renewal CLT
    using stationary N_1 moments (mu, sigma^2) is an asymptotic approximation.
    """
    T = cfg.horizon_T
    B_list = [cfg.pulls_by_patch(t) for t in range(1, T + 1)]
    B_max = B_list[-1]

    # Stationary N_1 moments for Renewal CLT
    n1_stat = n1_stationary_pmf(cfg)
    n1_sup = np.arange(1, len(n1_stat) + 1, dtype=np.float64)
    mu, sigma2, _ = _moments_from_pmf(n1_sup, n1_stat)
    asymptote = cfg.C_eff / mu

    P0, P1 = build_transition_matrices(cfg)
    P0_T = P0.T.tocsr()
    P1_T = P1.T.tocsr()
    S = P0.shape[0]

    # Tight safe upper bound for number of featured 5-stars in B_max pulls
    x_max = min(max(B_max, 1), int(B_max / 40) + 40)
    V_T = np.zeros((S, x_max + 1), dtype=np.float64)
    V_T[:, 0] = _initial_distribution(cfg, start="config")

    checkpoints: dict[int, list[int]] = {}
    for t_idx, bt in enumerate(B_list, start=1):
        checkpoints.setdefault(bt, []).append(t_idx)

    snapshots: dict[int, np.ndarray] = {}
    if 0 in checkpoints:
        dist0 = V_T.sum(axis=0)
        for t_idx in checkpoints[0]:
            snapshots[t_idx] = dist0.copy()

    for step in range(1, B_max + 1):
        A_T = P0_T @ V_T
        B_T = P1_T @ V_T
        V_new = A_T
        V_new[:, 1:] += B_T[:, :-1]
        V_new[:, -1] += B_T[:, -1]
        V_T = V_new

        if step in checkpoints:
            assert float(V_T[:, -1].sum()) < 1e-9, (
                f"X(t) DP overflow mass {float(V_T[:, -1].sum())} >= 1e-9 at pull {step}"
            )
            dist = V_T.sum(axis=0)
            for t_idx in checkpoints[step]:
                snapshots[t_idx] = dist.copy()

    patches = []
    for t in range(1, T + 1):
        raw_pmf = snapshots[t]
        # Trim trailing zero mass to keep JSON compact
        nz = np.where(raw_pmf > 1e-15)[0]
        max_k = int(nz[-1]) if len(nz) > 0 else 0
        pmf = raw_pmf[: max_k + 1]
        pmf = pmf / pmf.sum()
        cdf = np.cumsum(pmf)
        cdf[-1] = 1.0
        sup = np.arange(0, max_k + 1, dtype=np.float64)

        mean_x, var_x, std_x = _moments_from_pmf(sup, pmf)
        q_exact = _discrete_quantiles(sup, cdf, (0.10, 0.50, 0.90))

        # Renewal CLT Approximation
        clt_mean = (cfg.C_eff * t) / mu
        clt_var = (cfg.C_eff * t * sigma2) / (mu ** 3)
        clt_std = float(np.sqrt(max(0.0, clt_var)))
        clt_p10 = float(norm.ppf(0.10, loc=clt_mean, scale=clt_std)) if clt_std > 0 else clt_mean
        clt_p50 = float(clt_mean)
        clt_p90 = float(norm.ppf(0.90, loc=clt_mean, scale=clt_std)) if clt_std > 0 else clt_mean

        patches.append(
            {
                "t": int(t),
                "pulls": int(B_list[t - 1]),
                "support": [int(x) for x in sup],
                "pmf": [float(x) for x in pmf],
                "cdf": [float(x) for x in cdf],
                "mean": mean_x,
                "var": var_x,
                "std": std_x,
                "quantiles": q_exact,
                "rate": mean_x / float(t),
                "clt": {
                    "mean": float(clt_mean),
                    "var": float(clt_var),
                    "std": clt_std,
                    "P10": clt_p10,
                    "P50": clt_p50,
                    "P90": clt_p90,
                },
            }
        )

    return {
        "asymptote": float(asymptote),
        "patches": patches,
    }


@lru_cache(maxsize=64)
def _cached_exact_bundle(cache_key: tuple) -> dict:
    (
        primogems_per_version,
        starglitter_rebate,
        banner_desire_prob,
        mode,
        cr_trigger_probs,
        base_rate,
        soft_pity_start,
        ramp,
        hard_pity,
        horizon_T,
        target_copies,
        initial_k,
        initial_g,
        initial_r,
    ) = cache_key

    cfg = ModelConfig(
        primogems_per_version=primogems_per_version,
        starglitter_rebate=starglitter_rebate,
        banner_desire_prob=banner_desire_prob,
        mode=mode,
        cr_trigger_probs=list(cr_trigger_probs),
        base_rate=base_rate,
        soft_pity_start=soft_pity_start,
        ramp=ramp,
        hard_pity=hard_pity,
        horizon_T=horizon_T,
        target_copies=target_copies,
        initial_k=initial_k,
        initial_g=initial_g,
        initial_r=initial_r,
    )

    # 1. N_any
    f_any = n_any_pmf(cfg)
    sup_any = np.arange(1, len(f_any) + 1, dtype=np.float64)
    cdf_any = np.cumsum(f_any)
    mean_any, var_any, std_any = _moments_from_pmf(sup_any, f_any)

    # 2. N_1 (stationary cycle distribution)
    f1 = n1_stationary_pmf(cfg)
    sup1 = np.arange(1, len(f1) + 1, dtype=np.float64)
    cdf1 = np.cumsum(f1)
    mean1, var1, std1 = _moments_from_pmf(sup1, f1)

    # 3. N_m for m = 1..7
    nm_dict: dict[str, dict] = {}
    for m in range(1, 8):
        if cfg.mode == "classic_5050" and cfg.initial_k == 0 and cfg.initial_g == 0:
            pmf_m = nm_fft_classic(cfg, m)
        else:
            pmf_m = nm_sparse_dp(cfg, m, start="config")
        sup_m = np.arange(1, len(pmf_m) + 1, dtype=np.float64)
        cdf_m = np.cumsum(pmf_m)
        mean_m, var_m, std_m = _moments_from_pmf(sup_m, pmf_m)
        nm_dict[str(m)] = {
            "support": [int(x) for x in sup_m],
            "pmf": [float(x) for x in pmf_m],
            "cdf": [float(x) for x in cdf_m],
            "mean": mean_m,
            "var": var_m,
            "std": std_m,
            "quantiles": _discrete_quantiles(sup_m, cdf_m, (0.10, 0.50, 0.90)),
        }

    # 4. X(t)
    xt = xt_sparse_dp(cfg)

    pi_r = stationary_r(cfg)
    win_rate = consolidated_win_rate(cfg)

    return {
        "n_any": {
            "support": [int(x) for x in sup_any],
            "pmf": [float(x) for x in f_any],
            "cdf": [float(x) for x in cdf_any],
            "mean": mean_any,
            "var": var_any,
            "std": std_any,
            "quantiles": _discrete_quantiles(sup_any, cdf_any, (0.10, 0.50, 0.90)),
        },
        "n1": {
            "support": [int(x) for x in sup1],
            "pmf": [float(x) for x in f1],
            "cdf": [float(x) for x in cdf1],
            "mean": mean1,
            "var": var1,
            "std": std1,
            "quantiles": _discrete_quantiles(sup1, cdf1, (0.10, 0.50, 0.90)),
        },
        "nm": nm_dict,
        "xt": xt,
        "meta": {
            "C": float(cfg.C),
            "C_eff": float(cfg.C_eff),
            "win_rate": float(win_rate),
            "mu": float(mean1),
            "sigma2": float(var1),
            "stationary_r": [float(x) for x in pi_r],
            "config": cfg.model_dump(),
        },
    }


def exact_bundle(cfg: ModelConfig) -> dict:
    """Compute (and cache) all exact analytical distributions and moments."""
    return _cached_exact_bundle(cfg.cache_key())
