"""Stateful single-step engine and vectorized Monte Carlo simulator."""

from __future__ import annotations

import numpy as np
import pandas as pd

from backend.config import ModelConfig
from backend.exact_solver import n1_stationary_pmf, stationary_r
from backend.mechanics import (
    TAG_CAPTURING_RADIANCE,
    TAG_GUARANTEED,
    TAG_LOST_5050,
    TAG_WON_5050,
    cr_trigger_at,
    execute_pull,
    hazard_array,
)


class StatefulStepper:
    """Single-pull stateful stepper for animated playback and interactive debugging."""

    def __init__(self, cfg: ModelConfig, seed: int = 42) -> None:
        self.cfg = cfg
        self.rng = np.random.default_rng(seed)
        self.k = int(cfg.initial_k)
        self.g = int(cfg.initial_g)
        self.r = int(cfg.initial_r) if cfg.mode == "capturing_radiance" else 0

        self.pull_index = 0
        self.cycle_pulls = 0
        self.cycle_started_g = self.g
        self.cycle_started_r = self.r
        self.completed_cycles: list[dict] = []

    def step(self) -> dict:
        """Advance by a single pull and return event metadata."""
        self.pull_index += 1
        self.cycle_pulls += 1

        res = execute_pull(self.k, self.g, self.r, self.cfg, self.rng)
        self.k = res.k_after
        self.g = res.g_after
        self.r = res.r_after

        event = {
            "pull_index": self.pull_index,
            "k_before": res.k_before,
            "five_star": res.five_star,
            "featured": res.featured,
            "tag": res.tag,
            "g": self.g,
            "r": self.r,
            "cycle_pulls": self.cycle_pulls,
        }

        if res.featured:
            self.completed_cycles.append(
                {
                    "cycle_id": len(self.completed_cycles) + 1,
                    "pulls_used": self.cycle_pulls,
                    "path_tag": res.tag,
                    "pity_at_win": res.k_before + 1,
                    "started_with_g": self.cycle_started_g,
                    "started_with_r": self.cycle_started_r,
                    "cumulative_pulls": self.pull_index,
                }
            )
            self.cycle_pulls = 0
            self.cycle_started_g = self.g
            self.cycle_started_r = self.r

        return event

    def step_until_featured(self) -> list[dict]:
        """Advance pull-by-pull until a featured 5-star is obtained."""
        events: list[dict] = []
        while True:
            ev = self.step()
            events.append(ev)
            if ev["featured"]:
                return events


def simulate_cycles(
    cfg: ModelConfig,
    n: int,
    seed: int = 42,
    stationary_start: bool = True,
) -> pd.DataFrame:
    """Vectorized simulation of n independent featured 5-star cycles from g=0, k=0.

    When stationary_start=True in Capturing Radiance mode, initial r is sampled
    from the exact stationary distribution stationary_r(cfg).
    """
    rng = np.random.default_rng(seed)
    h = hazard_array(cfg)
    K = cfg.hard_pity
    max_pulls = 2 * K

    k = np.zeros(n, dtype=np.int32)
    g = np.zeros(n, dtype=np.int32)
    if cfg.mode == "capturing_radiance":
        if stationary_start:
            pi = stationary_r(cfg)
            started_r = rng.choice(4, size=n, p=pi).astype(np.int32)
        else:
            started_r = np.full(n, cfg.initial_r, dtype=np.int32)
    else:
        started_r = np.zeros(n, dtype=np.int32)
    r = started_r.copy()

    cr_probs = np.array([cr_trigger_at(r, cfg) for r in range(4)], dtype=np.float64)
    pulls_used = np.zeros(n, dtype=np.int32)
    pity_at_win = np.zeros(n, dtype=np.int32)
    tag_code = np.zeros(n, dtype=np.int8)  # 0: WON_5050, 1: GUARANTEED, 2: CAPTURING_RADIANCE

    active_idx = np.arange(n, dtype=np.int64)
    for step_num in range(1, max_pulls + 1):
        if len(active_idx) == 0:
            break

        k_act = k[active_idx]
        u_hit = rng.random(len(active_idx))
        hit_mask = u_hit < h[k_act]

        miss_idx = active_idx[~hit_mask]
        if len(miss_idx) > 0:
            k[miss_idx] += 1

        hit_idx = active_idx[hit_mask]
        if len(hit_idx) == 0:
            continue

        g_hit = g[hit_idx]
        guar_mask = g_hit == 1
        guar_idx = hit_idx[guar_mask]
        fifty_idx = hit_idx[~guar_mask]

        still_active_parts = [miss_idx]

        if len(guar_idx) > 0:
            pulls_used[guar_idx] = step_num
            pity_at_win[guar_idx] = k[guar_idx] + 1
            tag_code[guar_idx] = 1

        if len(fifty_idx) > 0:
            u_out = rng.random(len(fifty_idx))
            win_mask = u_out < 0.5
            win_idx = fifty_idx[win_mask]
            if len(win_idx) > 0:
                pulls_used[win_idx] = step_num
                pity_at_win[win_idx] = k[win_idx] + 1
                tag_code[win_idx] = 0

            rem_idx = fifty_idx[~win_mask]
            if len(rem_idx) > 0:
                if cfg.mode == "capturing_radiance":
                    thresh = 0.5 + 0.5 * cr_probs[r[rem_idx]]
                    cr_mask = u_out[~win_mask] < thresh
                    cr_idx = rem_idx[cr_mask]
                    loss_idx = rem_idx[~cr_mask]
                else:
                    cr_idx = np.empty(0, dtype=np.int64)
                    loss_idx = rem_idx

                if len(cr_idx) > 0:
                    pulls_used[cr_idx] = step_num
                    pity_at_win[cr_idx] = k[cr_idx] + 1
                    tag_code[cr_idx] = 2

                if len(loss_idx) > 0:
                    k[loss_idx] = 0
                    g[loss_idx] = 1
                    if cfg.mode == "capturing_radiance":
                        r[loss_idx] = np.minimum(r[loss_idx] + 1, 3)
                    still_active_parts.append(loss_idx)

        active_idx = np.concatenate(still_active_parts) if len(still_active_parts) > 1 else still_active_parts[0]

    tag_map = np.array([TAG_WON_5050, TAG_GUARANTEED, TAG_CAPTURING_RADIANCE], dtype=object)
    cum_pulls = np.cumsum(pulls_used, dtype=np.int64)

    return pd.DataFrame(
        {
            "cycle_id": np.arange(1, n + 1, dtype=np.int64),
            "pulls_used": pulls_used,
            "path_tag": tag_map[tag_code],
            "pity_at_win": pity_at_win,
            "started_with_g": np.zeros(n, dtype=np.int8),
            "started_with_r": started_r,
            "cumulative_pulls": cum_pulls,
        }
    )


def simulate_patches(
    cfg: ModelConfig,
    n_sims: int,
    T: int | None = None,
    seed: int = 42,
) -> pd.DataFrame:
    """Vectorized patch-level simulation across n_sims trajectories for T versions."""
    horizon = T if T is not None else cfg.horizon_T
    rng = np.random.default_rng(seed)
    h = hazard_array(cfg)
    cr_probs = np.array([cr_trigger_at(r, cfg) for r in range(4)], dtype=np.float64)

    wallet = np.zeros(n_sims, dtype=np.float64)
    k = np.full(n_sims, cfg.initial_k, dtype=np.int32)
    g = np.full(n_sims, cfg.initial_g, dtype=np.int32)
    r = np.full(
        n_sims,
        cfg.initial_r if cfg.mode == "capturing_radiance" else 0,
        dtype=np.int32,
    )
    cum_featured = np.zeros(n_sims, dtype=np.int32)

    q = float(cfg.banner_desire_prob)
    saving_mode = q < 1.0
    target = int(cfg.target_copies)
    c_eff = float(cfg.C_eff)

    total_rows = n_sims * horizon
    out_sim_id = np.empty(total_rows, dtype=np.int32)
    out_patch_t = np.empty(total_rows, dtype=np.int32)
    out_earned = np.full(total_rows, c_eff, dtype=np.float64)
    out_spent = np.empty(total_rows, dtype=np.int32)
    out_wallet = np.empty(total_rows, dtype=np.float64)
    out_feat_patch = np.empty(total_rows, dtype=np.int32)
    out_cum_feat = np.empty(total_rows, dtype=np.int32)
    out_k = np.empty(total_rows, dtype=np.int32)
    out_g = np.empty(total_rows, dtype=np.int32)
    out_r = np.empty(total_rows, dtype=np.int32)
    out_missed = np.empty(total_rows, dtype=bool)

    sim_ids = np.arange(n_sims, dtype=np.int32)

    for patch_t in range(1, horizon + 1):
        wallet += c_eff
        if saving_mode:
            desired = rng.random(n_sims) < q
        else:
            desired = np.ones(n_sims, dtype=bool)

        rem = np.where(desired, np.floor(wallet + 1e-9).astype(np.int32), 0)
        spent = np.zeros(n_sims, dtype=np.int32)
        feat_patch = np.zeros(n_sims, dtype=np.int32)

        if saving_mode:
            active_idx = np.flatnonzero(desired & (rem > 0) & (feat_patch < target))
        else:
            active_idx = np.flatnonzero(rem > 0)

        while len(active_idx) > 0:
            rem[active_idx] -= 1
            spent[active_idx] += 1

            k_act = k[active_idx]
            hit_mask = rng.random(len(active_idx)) < h[k_act]

            miss_idx = active_idx[~hit_mask]
            if len(miss_idx) > 0:
                k[miss_idx] += 1

            hit_idx = active_idx[hit_mask]
            if len(hit_idx) > 0:
                k[hit_idx] = 0
                guar_mask = g[hit_idx] == 1
                guar_idx = hit_idx[guar_mask]
                fifty_idx = hit_idx[~guar_mask]

                if len(guar_idx) > 0:
                    g[guar_idx] = 0
                    feat_patch[guar_idx] += 1

                if len(fifty_idx) > 0:
                    u_out = rng.random(len(fifty_idx))
                    win_mask = u_out < 0.5
                    win_idx = fifty_idx[win_mask]
                    if len(win_idx) > 0:
                        g[win_idx] = 0
                        if cfg.mode == "capturing_radiance":
                            if cfg.cr_variant == "streak_reset":
                                r[win_idx] = 0
                            else:
                                r[win_idx] = np.maximum(r[win_idx] - 1, 0)
                        feat_patch[win_idx] += 1

                    rem_idx = fifty_idx[~win_mask]
                    if len(rem_idx) > 0:
                        if cfg.mode == "capturing_radiance":
                            thresh = 0.5 + 0.5 * cr_probs[r[rem_idx]]
                            cr_mask = u_out[~win_mask] < thresh
                            cr_idx = rem_idx[cr_mask]
                            loss_idx = rem_idx[~cr_mask]
                        else:
                            cr_idx = np.empty(0, dtype=np.int64)
                            loss_idx = rem_idx

                        if len(cr_idx) > 0:
                            g[cr_idx] = 0
                            if cfg.cr_variant == "streak_reset":
                                r[cr_idx] = 0
                            else:
                                r[cr_idx] = 1
                            feat_patch[cr_idx] += 1

                        if len(loss_idx) > 0:
                            g[loss_idx] = 1
                            if cfg.mode == "capturing_radiance":
                                r[loss_idx] = np.minimum(r[loss_idx] + 1, 3)

            if saving_mode:
                active_idx = active_idx[(rem[active_idx] > 0) & (feat_patch[active_idx] < target)]
            else:
                active_idx = active_idx[rem[active_idx] > 0]

        wallet = np.maximum(0.0, wallet - spent)
        cum_featured += feat_patch
        banner_missed = desired & (feat_patch < target)

        start = (patch_t - 1) * n_sims
        end = patch_t * n_sims
        out_sim_id[start:end] = sim_ids
        out_patch_t[start:end] = patch_t
        out_spent[start:end] = spent
        out_wallet[start:end] = wallet
        out_feat_patch[start:end] = feat_patch
        out_cum_feat[start:end] = cum_featured
        out_k[start:end] = k
        out_g[start:end] = g
        out_r[start:end] = r
        out_missed[start:end] = banner_missed

    df = pd.DataFrame(
        {
            "sim_id": out_sim_id,
            "patch_t": out_patch_t,
            "fates_earned": out_earned,
            "fates_spent": out_spent,
            "wallet_end": out_wallet,
            "featured_obtained_this_patch": out_feat_patch,
            "cumulative_featured": out_cum_feat,
            "end_k": out_k,
            "end_g": out_g,
            "end_r": out_r,
            "banner_missed": out_missed,
        }
    )
    df = df.sort_values(["sim_id", "patch_t"], kind="mergesort").reset_index(drop=True)
    return df


def convergence_log(cycles_df: pd.DataFrame, cfg: ModelConfig) -> pd.DataFrame:
    """Compute empirical convergence diagnostics against exact stationary N_1."""
    exact_pmf = n1_stationary_pmf(cfg)
    max_len = len(exact_pmf)
    sup = np.arange(1, max_len + 1, dtype=np.float64)
    exact_cdf = np.cumsum(exact_pmf)
    exact_mean = float(np.dot(sup, exact_pmf))
    exact_var = float(np.dot(sup * sup, exact_pmf) - exact_mean * exact_mean)
    exact_std = float(np.sqrt(max(0.0, exact_var)))

    pulls = cycles_df["pulls_used"].to_numpy(dtype=np.int32)
    n = len(pulls)
    if n == 0:
        return pd.DataFrame(
            columns=[
                "sample_size_M",
                "emp_mean",
                "exact_mean",
                "emp_std",
                "exact_std",
                "ks_statistic",
                "l1_error",
            ]
        )

    checkpoints: list[int] = []
    base = 10
    while base <= n:
        for mult in (1, 2, 5):
            m_val = base * mult
            if m_val <= n:
                checkpoints.append(m_val)
        base *= 10
    if not checkpoints or checkpoints[-1] != n:
        checkpoints.append(n)

    rows = []
    for m_val in checkpoints:
        sub = pulls[:m_val]
        emp_mean = float(np.mean(sub))
        emp_std = float(np.std(sub, ddof=1)) if m_val > 1 else 0.0

        counts = np.bincount(sub, minlength=max_len + 1)[1 : max_len + 1]
        emp_pmf = counts / float(m_val)
        emp_cdf = np.cumsum(emp_pmf)

        ks_stat = float(np.max(np.abs(emp_cdf - exact_cdf)))
        l1_err = float(np.sum(np.abs(emp_pmf - exact_pmf)))
        rows.append(
            {
                "sample_size_M": int(m_val),
                "emp_mean": emp_mean,
                "exact_mean": exact_mean,
                "emp_std": emp_std,
                "exact_std": exact_std,
                "ks_statistic": ks_stat,
                "l1_error": l1_err,
            }
        )

    return pd.DataFrame(rows)
