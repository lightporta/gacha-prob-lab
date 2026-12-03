"""FastAPI server exposing exact Markov/FFT solutions, Monte Carlo batches, and exports."""

from __future__ import annotations

import json
from typing import Literal
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
import numpy as np
from pydantic import BaseModel, Field

from backend.config import OFFICIAL_WISH_RATES, PRESETS, REBATE_ON, ModelConfig
from backend.exact_solver import exact_bundle, implied_trigger_for_rate
from backend.mechanics import TAG_CAPTURING_RADIANCE, TAG_GUARANTEED, TAG_WON_5050
from backend.simulator import convergence_log, simulate_cycles, simulate_patches

app = FastAPI(title="Gacha Probability Modeling Engine", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CyclesSimRequest(BaseModel):
    config: ModelConfig = Field(default_factory=ModelConfig)
    n: int = Field(default=100_000, ge=1, le=1_000_000)
    seed: int = 42
    stationary_start: bool = True


class PatchesSimRequest(BaseModel):
    config: ModelConfig = Field(default_factory=ModelConfig)
    n_sims: int = Field(default=10_000, ge=1, le=100_000)
    T: int | None = Field(default=None, ge=1, le=30)
    seed: int = 42


class ExportRequest(BaseModel):
    config: ModelConfig = Field(default_factory=ModelConfig)
    n: int = Field(default=100_000, ge=1, le=1_000_000)
    n_sims: int = Field(default=10_000, ge=1, le=100_000)
    T: int | None = Field(default=None, ge=1, le=30)
    seed: int = 42


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/presets")
def presets() -> dict:
    return {"presets": PRESETS, "rebate_on": REBATE_ON}


@app.get("/api/model")
def model_info() -> dict:
    """Official disclosures, CR variants, and the calibrated 55.000% trigger."""
    return {
        "official": OFFICIAL_WISH_RATES,
        "cr_variants": ["counter_decrement", "streak_reset"],
        "implied_streak_trigger": implied_trigger_for_rate(0.55, "streak_reset"),
        "counter_can_reach_official": implied_trigger_for_rate(0.55, "counter_decrement") is not None,
    }


@app.post("/api/exact")
def post_exact(cfg: ModelConfig) -> dict:
    return exact_bundle(cfg)


@app.post("/api/simulate/cycles")
def post_simulate_cycles(req: CyclesSimRequest) -> dict:
    df = simulate_cycles(req.config, n=req.n, seed=req.seed, stationary_start=req.stationary_start)
    conv = convergence_log(df, req.config)

    max_len = 2 * req.config.hard_pity
    histograms: dict[str, list[int]] = {}
    tag_counts: dict[str, int] = {}
    pulls = df["pulls_used"].to_numpy(dtype=np.int32)
    tags = df["path_tag"].to_numpy()

    for tag in (TAG_WON_5050, TAG_GUARANTEED, TAG_CAPTURING_RADIANCE):
        mask = tags == tag
        tag_counts[tag] = int(np.sum(mask))
        counts = np.bincount(pulls[mask], minlength=max_len + 1)[1 : max_len + 1]
        histograms[tag] = [int(x) for x in counts]

    last_row = conv.iloc[-1].to_dict() if len(conv) > 0 else {}
    return {
        "n": int(req.n),
        "summary": {
            "emp_mean": float(last_row.get("emp_mean", 0.0)),
            "exact_mean": float(last_row.get("exact_mean", 0.0)),
            "emp_std": float(last_row.get("emp_std", 0.0)),
            "exact_std": float(last_row.get("exact_std", 0.0)),
            "ks_statistic": float(last_row.get("ks_statistic", 0.0)),
            "l1_error": float(last_row.get("l1_error", 0.0)),
            "tag_counts": tag_counts,
        },
        "histograms": histograms,
        "convergence_log": conv.to_dict(orient="records"),
    }


@app.post("/api/simulate/patches")
def post_simulate_patches(req: PatchesSimRequest) -> dict:
    horizon = req.T if req.T is not None else req.config.horizon_T
    df = simulate_patches(req.config, n_sims=req.n_sims, T=horizon, seed=req.seed)

    per_t = []
    for t_val, grp in df.groupby("patch_t", sort=True):
        vals = grp["cumulative_featured"].to_numpy(dtype=np.float64)
        q10, q50, q90 = np.quantile(vals, [0.10, 0.50, 0.90])
        per_t.append(
            {
                "t": int(t_val),
                "mean": float(np.mean(vals)),
                "std": float(np.std(vals, ddof=1)) if len(vals) > 1 else 0.0,
                "P10": float(q10),
                "P50": float(q50),
                "P90": float(q90),
                "miss_prob": float(np.mean(grp["banner_missed"].to_numpy(dtype=np.float64))),
                "avg_wallet": float(np.mean(grp["wallet_end"].to_numpy(dtype=np.float64))),
            }
        )

    sample_count = min(20, req.n_sims)
    sample_df = df[df["sim_id"] < sample_count]
    paths = []
    for sim_id, grp in sample_df.groupby("sim_id", sort=True):
        paths.append(
            {
                "sim_id": int(sim_id),
                "cumulative_featured": [int(x) for x in grp["cumulative_featured"].tolist()],
                "wallet_end": [float(x) for x in grp["wallet_end"].tolist()],
                "banner_missed": [bool(x) for x in grp["banner_missed"].tolist()],
            }
        )

    return {
        "n_sims": int(req.n_sims),
        "T": int(horizon),
        "per_t": per_t,
        "sample_paths": paths,
    }


@app.post("/api/export/{name}")
def post_export(
    name: Literal[
        "exact_distributions.json",
        "pull_cycles.csv",
        "patch_trajectories.csv",
        "convergence_log.csv",
    ],
    req: ExportRequest | None = None,
) -> Response:
    if req is None:
        req = ExportRequest()

    if name == "exact_distributions.json":
        payload = json.dumps(exact_bundle(req.config), indent=2)
        return Response(
            content=payload,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    if name == "pull_cycles.csv":
        df = simulate_cycles(req.config, n=req.n, seed=req.seed)
        return Response(
            content=df.to_csv(index=False),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    if name == "convergence_log.csv":
        df = simulate_cycles(req.config, n=req.n, seed=req.seed)
        conv = convergence_log(df, req.config)
        return Response(
            content=conv.to_csv(index=False),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    if name == "patch_trajectories.csv":
        horizon = req.T if req.T is not None else req.config.horizon_T
        df = simulate_patches(req.config, n_sims=req.n_sims, T=horizon, seed=req.seed)
        return Response(
            content=df.to_csv(index=False),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    raise HTTPException(status_code=404, detail=f"Unknown export asset: {name}")
