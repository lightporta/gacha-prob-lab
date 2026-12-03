"""Centralized model configuration, presets, and Capturing Radiance rules."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field, field_validator


PRESETS: dict[str, int] = {
    "f2p": 10400,        # 65 Intertwined Fates / version
    "welkin": 14400,     # 90 Intertwined Fates / version
    "welkin_bp": 16000,  # 100 Intertwined Fates / version
}

REBATE_ON: float = 0.117

# Officially disclosed character-event-wish figures (HoYoverse).
OFFICIAL_WISH_RATES: dict[str, float | int] = {
    "base_5star_rate": 0.006,
    "consolidated_5star_rate": 0.016,
    "cr_base_trigger_per_wish": 0.00018,
    "consolidated_featured_rate": 0.55,
    "soft_pity_start_community": 73,
    "hard_pity": 90,
}


class ModelConfig(BaseModel):
    """Configuration for Genshin Impact character banner probability modeling.

    Capturing Radiance (`mode="capturing_radiance"`):
        State tracks `(k, g, r)` where `r in {0, 1, 2, 3}` is the consecutive
        50/50 loss counter. When `g == 0` and a 5-star occurs, with trigger
        probability `p = cr_trigger_probs[r]` (`p_3` is always forced to 1):
          - `0.5` -> featured (`WON_5050`), `g -> 0`
          - `0.5 * p` -> featured (`CAPTURING_RADIANCE`), `g -> 0`
          - `0.5 * (1 - p)` -> non-featured (`LOST_5050`), `g -> 1`

        `cr_variant` decides how a won 50/50 updates the counter:
          - `counter_decrement`: win -> `max(r - 1, 0)` (classic community
            counter model). With `[0, 0, 0, 1]` the stationary cycle-start
            distribution is `pi = (1/3, 1/3, 2/9, 1/9)` and the consolidated
            50/50 win rate is `0.5 + 0.5 * (1/9) = 5/9 ~ 0.5556`.
          - `streak_reset`: win -> 0, a forced rescue after three consecutive
            losses. Zero triggers give `8/15 ~ 0.5333`; a constant trigger of
            about `0.042122` on every 50/50 reproduces the officially published
            consolidated 55.000% exactly.
    """

    primogems_per_version: float = Field(default=10400.0, ge=0.0)
    starglitter_rebate: float = Field(default=0.0, ge=0.0, lt=1.0)
    banner_desire_prob: float = Field(default=1.0, gt=0.0, le=1.0)

    mode: Literal["classic_5050", "capturing_radiance"] = "classic_5050"
    cr_variant: Literal["counter_decrement", "streak_reset"] = "counter_decrement"
    cr_trigger_probs: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0, 1.0])

    base_rate: float = Field(default=0.006, gt=0.0, le=1.0)
    soft_pity_start: int = Field(default=73, ge=1, le=89)
    ramp: float = Field(default=0.06, ge=0.0, le=1.0)
    hard_pity: int = Field(default=90, ge=1, le=90)

    horizon_T: int = Field(default=30, ge=1, le=30)
    target_copies: int = Field(default=1, ge=1, le=7)

    initial_k: int = Field(default=0, ge=0, le=89)
    initial_g: int = Field(default=0, ge=0, le=1)
    initial_r: int = Field(default=0, ge=0, le=3)

    @field_validator("cr_trigger_probs")
    @classmethod
    def _validate_cr_probs(cls, v: list[float]) -> list[float]:
        if len(v) != 4:
            raise ValueError("cr_trigger_probs must have exactly 4 entries for r=0..3")
        for p in v:
            if not (0.0 <= p <= 1.0):
                raise ValueError("Each cr_trigger_probs entry must be in [0, 1]")
        return [float(x) for x in v]

    @field_validator("initial_k")
    @classmethod
    def _validate_initial_k(cls, v: int, info) -> int:
        hard = info.data.get("hard_pity", 90)
        if v >= hard:
            raise ValueError(f"initial_k ({v}) must be < hard_pity ({hard})")
        return v

    @property
    def C(self) -> float:
        """Base Intertwined Fates earned per version."""
        return float(self.primogems_per_version) / 160.0

    @property
    def C_eff(self) -> float:
        """Effective Intertwined Fates per version after starglitter rebate."""
        return self.C / (1.0 - float(self.starglitter_rebate))

    def pulls_by_patch(self, t: int) -> int:
        """Total pulls B(t) = floor(C_eff * t + 1e-9) available after t patches."""
        return int(self.C_eff * t + 1e-9)

    def cache_key(self) -> tuple:
        """Return a hashable tuple uniquely identifying the model configuration."""
        return (
            float(self.primogems_per_version),
            float(self.starglitter_rebate),
            float(self.banner_desire_prob),
            self.mode,
            self.cr_variant,
            tuple(float(x) for x in self.cr_trigger_probs),
            float(self.base_rate),
            int(self.soft_pity_start),
            float(self.ramp),
            int(self.hard_pity),
            int(self.horizon_T),
            int(self.target_copies),
            int(self.initial_k),
            int(self.initial_g),
            int(self.initial_r),
        )
