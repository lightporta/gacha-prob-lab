"""Headless CLI runner for exact summaries and batch CSV/JSON dataset exports."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from backend.config import PRESETS, REBATE_ON, ModelConfig
from backend.exact_solver import exact_bundle, implied_trigger_for_rate
from backend.simulator import convergence_log, simulate_cycles, simulate_patches


def _add_model_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--preset", choices=sorted(PRESETS.keys()), default="f2p")
    parser.add_argument("--primogems", type=float, default=None, help="Override primogems per version")
    parser.add_argument("--mode", choices=["classic_5050", "capturing_radiance"], default="classic_5050")
    parser.add_argument(
        "--cr-variant",
        choices=["counter_decrement", "streak_reset"],
        default="counter_decrement",
        help="Capturing Radiance counter update on a won 50/50",
    )
    parser.add_argument(
        "--official-55",
        action="store_true",
        help="Use the streak-reset model calibrated to the official 55.000%% aggregate",
    )
    parser.add_argument("--T", type=int, default=30, help="Horizon in patches (1..30)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rebate", action="store_true", help="Enable 0.117 starglitter rebate")
    parser.add_argument("--q", type=float, default=1.0, help="Banner desire probability in (0, 1]")
    parser.add_argument("--m", type=int, default=1, help="Target copies (1..7)")


def _build_config(args: argparse.Namespace) -> ModelConfig:
    primogems = float(args.primogems) if args.primogems is not None else float(PRESETS[args.preset])
    rebate = REBATE_ON if args.rebate else 0.0
    mode = args.mode
    variant = args.cr_variant
    triggers = [0.0, 0.0, 0.0, 1.0]
    if args.official_55:
        mode = "capturing_radiance"
        variant = "streak_reset"
        p = implied_trigger_for_rate(0.55, "streak_reset") or 0.0
        triggers = [p, p, p, 1.0]
    return ModelConfig(
        primogems_per_version=primogems,
        starglitter_rebate=rebate,
        banner_desire_prob=args.q,
        mode=mode,
        cr_variant=variant,
        cr_trigger_probs=triggers,
        horizon_T=args.T,
        target_copies=args.m,
    )


def cmd_summary(args: argparse.Namespace) -> None:
    cfg = _build_config(args)
    bundle = exact_bundle(cfg)
    meta = bundle["meta"]
    n_any = bundle["n_any"]
    n1 = bundle["n1"]
    nm_m = bundle["nm"][str(cfg.target_copies)]
    xt_last = bundle["xt"]["patches"][-1]

    print(f"Mode: {cfg.mode} ({cfg.cr_variant}) | Primogems/patch: {cfg.primogems_per_version:.0f} (C={meta['C']:.2f}, C_eff={meta['C_eff']:.2f})")
    print(f"Consolidated 50/50 win rate: {meta['win_rate']:.4f} (official 55.000%)")
    print(f"Stationary r distribution: {[round(x, 6) for x in meta['stationary_r']]}")
    print(f"Featured share among 5-stars: {meta['featured_share']:.4f}")
    print(f"E[N_any] = {n_any['mean']:.4f} (std = {n_any['std']:.4f})")
    print(f"E[N_1] (stationary cycle) = {n1['mean']:.4f} (std = {n1['std']:.4f})")
    print(f"E[N_{cfg.target_copies}] (target m={cfg.target_copies})   = {nm_m['mean']:.4f} (std = {nm_m['std']:.4f})")
    print(f"X(T={cfg.horizon_T}): E[X] = {xt_last['mean']:.4f} (CLT = {xt_last['clt']['mean']:.4f}), rate = {xt_last['rate']:.4f}, asymptote = {bundle['xt']['asymptote']:.4f}")


def cmd_export(args: argparse.Namespace) -> None:
    cfg = _build_config(args)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    bundle = exact_bundle(cfg)
    cycles_df = simulate_cycles(cfg, n=args.cycles, seed=args.seed)
    patches_df = simulate_patches(cfg, n_sims=args.sims, T=cfg.horizon_T, seed=args.seed)
    conv_df = convergence_log(cycles_df, cfg)

    (out_dir / "exact_distributions.json").write_text(json.dumps(bundle, indent=2), encoding="utf-8")
    cycles_df.to_csv(out_dir / "pull_cycles.csv", index=False)
    patches_df.to_csv(out_dir / "patch_trajectories.csv", index=False)
    conv_df.to_csv(out_dir / "convergence_log.csv", index=False)

    last_conv = conv_df.iloc[-1]
    t_last = patches_df[patches_df["patch_t"] == cfg.horizon_T]["cumulative_featured"]
    xt_last = bundle["xt"]["patches"][-1]

    print(f"Exported 4 datasets to {out_dir.resolve()}")
    print(
        f"N_1 Exact Mean: {last_conv['exact_mean']:.4f} | MC Mean ({args.cycles} cycles): {last_conv['emp_mean']:.4f} | KS: {last_conv['ks_statistic']:.6f}"
    )
    print(
        f"X(T={cfg.horizon_T}) Exact Mean: {xt_last['mean']:.4f} | MC Mean ({args.sims} sims): {t_last.mean():.4f}"
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m backend.cli",
        description="Gacha Probability Modeling Engine CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_export = sub.add_parser("export", help="Run exact solver + MC batch and export JSON/CSV datasets")
    _add_model_args(p_export)
    p_export.add_argument("--out", default="./exports", help="Output directory")
    p_export.add_argument("--cycles", type=int, default=100_000, help="Number of featured cycles")
    p_export.add_argument("--sims", type=int, default=10_000, help="Number of patch trajectories")
    p_export.set_defaults(func=cmd_export)

    p_summary = sub.add_parser("summary", help="Print exact analytical summary")
    _add_model_args(p_summary)
    p_summary.set_defaults(func=cmd_summary)

    return parser


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
