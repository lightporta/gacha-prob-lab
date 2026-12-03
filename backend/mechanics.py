"""Hazard function h(n), 5-star outcome transition kernel, and single-pull mechanics."""

from __future__ import annotations

from dataclasses import dataclass
import numpy as np

from backend.config import ModelConfig

TAG_WON_5050 = "WON_5050"
TAG_GUARANTEED = "GUARANTEED_AFTER_LOSS"
TAG_CAPTURING_RADIANCE = "CAPTURING_RADIANCE"
TAG_LOST_5050 = "LOST_5050"


def cr_trigger_at(r: int, cfg: ModelConfig) -> float:
    """Capturing Radiance trigger probability at radiance counter r.

    ``r == 3`` is the guaranteed-rescue state in both variants, so the stored
    fourth entry is ignored and treated as 1.0.
    """
    return 1.0 if r >= 3 else float(cfg.cr_trigger_probs[r])


def hazard(n: int, cfg: ModelConfig | None = None) -> float:
    """Single-pull 5-star hazard rate h(n) for pull n = k + 1 (1 <= n <= hard_pity)."""
    if cfg is None:
        cfg = ModelConfig()
    if n < 1 or n > cfg.hard_pity:
        raise ValueError(f"Pull index n={n} out of range [1, {cfg.hard_pity}]")
    if n == cfg.hard_pity:
        return 1.0
    if n <= cfg.soft_pity_start:
        return float(cfg.base_rate)
    return float(min(1.0, cfg.base_rate + cfg.ramp * (n - cfg.soft_pity_start)))


def hazard_array(cfg: ModelConfig | None = None) -> np.ndarray:
    """Return length-hard_pity array of h(n) for n = 1, ..., hard_pity."""
    if cfg is None:
        cfg = ModelConfig()
    return np.array([hazard(n, cfg) for n in range(1, cfg.hard_pity + 1)], dtype=np.float64)


def five_star_outcomes(
    g: int, r: int, cfg: ModelConfig
) -> list[tuple[float, bool, str, int, int]]:
    """Return positive-probability transitions upon pulling a 5-star from (g, r).

    Each tuple is (prob, featured, tag, new_g, new_r). Pity always resets to k = 0.
    """
    if g == 1:
        kept_r = r if cfg.mode == "capturing_radiance" else 0
        return [(1.0, True, TAG_GUARANTEED, 0, kept_r)]

    if cfg.mode == "classic_5050":
        return [
            (0.5, True, TAG_WON_5050, 0, 0),
            (0.5, False, TAG_LOST_5050, 1, 0),
        ]

    # Capturing Radiance mode (g == 0)
    p = cr_trigger_at(r, cfg)
    win_r = 0 if cfg.cr_variant == "streak_reset" else max(r - 1, 0)
    cr_r = 0 if cfg.cr_variant == "streak_reset" else 1
    outcomes: list[tuple[float, bool, str, int, int]] = [
        (0.5, True, TAG_WON_5050, 0, win_r),
    ]
    if p > 0.0:
        outcomes.append((0.5 * p, True, TAG_CAPTURING_RADIANCE, 0, cr_r))
    if p < 1.0:
        outcomes.append((0.5 * (1.0 - p), False, TAG_LOST_5050, 1, min(r + 1, 3)))
    return outcomes


@dataclass
class PullOutcome:
    """Result of executing one pull from state (k, g, r)."""

    k_before: int
    g_before: int
    r_before: int
    five_star: bool
    featured: bool
    tag: str | None
    k_after: int
    g_after: int
    r_after: int


def execute_pull(
    k: int,
    g: int,
    r: int,
    cfg: ModelConfig,
    rng: np.random.Generator,
) -> PullOutcome:
    """Sample a single pull transition from (k, g, r) using rng."""
    n = k + 1
    h = hazard(n, cfg)
    if rng.random() >= h:
        return PullOutcome(
            k_before=k,
            g_before=g,
            r_before=r,
            five_star=False,
            featured=False,
            tag=None,
            k_after=k + 1,
            g_after=g,
            r_after=r,
        )

    outcomes = five_star_outcomes(g, r, cfg)
    if len(outcomes) == 1:
        _, featured, tag, new_g, new_r = outcomes[0]
    else:
        u = rng.random()
        cum = 0.0
        chosen = outcomes[-1]
        for item in outcomes:
            cum += item[0]
            if u < cum:
                chosen = item
                break
        _, featured, tag, new_g, new_r = chosen

    return PullOutcome(
        k_before=k,
        g_before=g,
        r_before=r,
        five_star=True,
        featured=featured,
        tag=tag,
        k_after=0,
        g_after=new_g,
        r_after=new_r,
    )
