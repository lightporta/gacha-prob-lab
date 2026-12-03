# Gacha Probability Modeling Engine & Animated Distribution Explorer

[![CI](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-blue)
![React 19 + TypeScript + Canvas](https://img.shields.io/badge/frontend-React%2019%20%2B%20TypeScript%20%2B%20Canvas-06b6d4)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A mathematically verified Discrete-Time Markov Chain (DTMC) and Renewal Process modeling toolkit paired with a 60fps HTML5 Canvas interactive dashboard for *Genshin Impact* character pulling under constant Primogem income per version.

**New in 1.1:** a full bilingual **ZH/EN** interface (including canvas labels and the theory panel), an in-app *Model & Theory* explainer with live exact quantities and citations, two explicitly labeled Capturing Radiance state models with one-click calibration to HoYoverse's published 55.000% aggregate, exact per-state cost-to-go values, and several state-space/performance optimizations.

中文说明见 [README.zh-CN.md](README.zh-CN.md).

## Project Structure

```text
gacha-prob-lab/
├── .github/workflows/ci.yml   # GitHub Actions CI (pytest + Vite build)
├── backend/
│   ├── config.py              # Presets, hazard parameters, CR variants, official rates
│   ├── mechanics.py           # Hazard h(n), transition kernel, single-step engine
│   ├── exact_solver.py        # Exact PMF/CDF via FFT convolution & sparse Markov DP
│   ├── simulator.py           # Stateful stepper & vectorized Monte Carlo engine
│   ├── api.py                 # FastAPI server serving exact data, sim batches, exports
│   ├── cli.py                 # Headless batch simulation & CSV/JSON export CLI
│   └── tests/
│       └── test_verification.py
├── frontend/                  # React + Vite + TypeScript + Tailwind CSS + Canvas
│   └── src/
│       ├── i18n/              # Typed ZH/EN dictionary, provider, theory copy
│       ├── components/        # ControlBar, animators, explainer, inspector
│       ├── sim/               # Client-side exact/fallback engine and session state
│       └── hooks/             # Simulation loop
├── LICENSE
├── Makefile
├── pyproject.toml
└── README.md
```

## Setup & Running

### Quick Start (`Makefile`)
```bash
make install       # Create .venv, install Python & npm dependencies
make test          # Run backend verification suite (pytest)
make dev-backend   # Start FastAPI server on http://127.0.0.1:8000
make dev-frontend  # Start Vite dev server on http://localhost:5173
make build         # Type-check and build frontend bundle
make export        # Export JSON/CSV datasets to ./exports
```

### 1. Backend (Python 3.11+)
```bash
python3.11 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
.venv/bin/python -m pytest backend/tests -q
```

Start the FastAPI server:
```bash
.venv/bin/uvicorn backend.api:app --reload --port 8000
```

### 2. Frontend (React + Vite + Canvas)
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`. Views 1 and 2 also include a client-side fallback engine so live pull animations and `N_1` exact curves work even if the backend is offline.

## Bilingual interface (ZH / EN)

The **ZH | EN** switch in the top bar changes the entire lab live:

- all controls, headings, legends, ticker labels and the inspector;
- every text label drawn inside the HTML5 canvases;
- the *Model & Theory* explainer;
- `document.documentElement.lang` and the document title.

The choice is stored in `localStorage` (`gacha-prob-lab.lang`). On first visit the browser language is used (any `zh-*` tag selects Chinese, otherwise English). The dictionary is a single typed table in [`frontend/src/i18n/messages.ts`](frontend/src/i18n/messages.ts); a missing Chinese key is a TypeScript error rather than a raw key in the UI.

## Mathematical Model Summary

### Hazard Function `h(n)`
For pull `n = k + 1` (`1 <= n <= 90`):
- `h(n) = 0.006` for `1 <= n <= 73`
- `h(n) = min(1.0, 0.006 + 0.06 * (n - 73))` for `74 <= n <= 89`
- `h(90) = 1.0`

The exact waiting-time PMF for any 5-star is `f(n) = h(n) * prod_{i=1}^{n-1} (1 - h(i))` with `E[N_any] ≈ 62.30`. The soft-pity ramp itself is a community estimate: HoYoverse publishes the 0.600% base rate, the 90-wish guarantee and the 1.600% consolidated 5-star rate, but never the per-wish curve. The consolidated 1.600% is mathematically impossible under a flat 0.600% rate, so *some* ramp is official even though its exact shape is not.

### State Space
The transient state is `(k, g, r)`:
- `k ∈ {0..89}` — pulls since the last 5-star;
- `g ∈ {0,1}` — 50/50 flag (`1` = next featured 5-star guaranteed);
- `r ∈ {0..3}` — Capturing Radiance counter (CR mode only).

Classic mode therefore has 180 states and CR mode 720. Two sparse matrices `P0` (no featured 5-star) and `P1` (featured 5-star) propagate the exact distribution.

### Capturing Radiance: two explicit models
HoYoverse's Q&A (updated 10 February 2025) discloses:

- the base Capturing Radiance trigger probability is **0.018% per wish**;
- including CR, a 5-star from a character event wish is the promotional character with consolidated probability **55.000%**;
- if the promotional character was the second 5-star on **three consecutive occasions**, CR is guaranteed the next time a 5-star is obtained;
- CR applies only to Character Event Wishes and only when a 50/50 is in effect (never on a guarantee).

The published documents do not specify how a won 50/50 updates the counter, so the lab exposes both community reconstructions instead of silently choosing one:

| `cr_variant` | Win update | Default trigger vector | Consolidated win rate | Stationary `π` |
|---|---|---|---|---|
| `counter_decrement` | `r → max(r − 1, 0)` | `[0, 0, 0, 1]` | `5/9 ≈ 55.56%` | `(1/3, 1/3, 2/9, 1/9)` |
| `streak_reset` | `r → 0` | `[p, p, p, 1]`, `p = 4.2122%` | `55.000%` | `(0.5500, 0.2634, 0.1262, 0.0604)` |

With `r = 3` the rescue is forced in both variants. The **Match official 55.000%** button switches to `streak_reset` and uses the calibrated `p = 0.042122…`. Note that the counter-decrement variant cannot reach 55.000% with non-negative triggers: its zero-trigger floor is already `5/9 ≈ 55.56%`. That difference is a feature of the lab, not a hidden approximation.

Why `p = 4.2122%`? In the streak-reset chain, a zero trigger gives the win rate `8/15 ≈ 53.33%`. Solving the 4-state stationary distribution for the constant trigger that yields exactly `0.55000` gives `p = 0.042122003…` (equivalently, a per-50/50 featured probability of `0.521061…`). This matches independent community calibration of the official aggregate. It is not the same quantity as the 0.018% per-wish base trigger: pity raises the long-run 5-star rate to 1.600%, so the two disclosures map to different conditional rates.

### Featured Cycles `N_1`, `N_m` and `X(t)`
- **`N_1`:** a cycle starts at `g = 0`. With consolidated win probability `w̄`, it is one 5-star waiting time with probability `w̄`, otherwise two: `f_N1 = w̄ f + (1 − w̄)(f * f)`.
- **`N_m`:** the m-fold sum of cycle lengths. Classic mode uses exact FFT convolution (verified against the sparse DP to `< 1e-10`); CR mode uses the sparse counting DP over `(k, g, r)` because consecutive cycles are a Markov renewal process.
- **`X(t)`:** featured 5-stars within `B(t) = floor(C_eff * t + 1e-9)` pulls, computed exactly by the same counting DP.
- **Renewal CLT:** `E[X(t)] ≈ C_eff t / μ` and `Var[X(t)] ≈ C_eff t σ² / μ³`, where `μ = E[N_1]` and `σ² = Var(N_1)` from the stationary cycle distribution. It is an asymptotic approximation and is weakest for small `t`.
- **Starglitter rebate:** when enabled (`c = 0.117`), the return is modeled as deterministic extra pull income `C_eff = C / (1 - c)` per version.

### Exact state value `V(k, g, r)`
The lab also solves the exact cost-to-go — the expected number of pulls until the next featured 5-star from every transient state. First-step analysis gives

```text
V(s) = 1 + Σ_{s' non-featured} P(s, s') V(s')
```

Because a 50/50 loss moves to `g = 1`, whose next 5-star is guaranteed featured, the system closes in one backward pass (equivalently `V = (I − Q)⁻¹ 1`). `V(0, 0, r)` reproduces the expected cycle length from radiance counter `r`, and the curve over `k` shows how much pity progress is worth in remaining pulls. The same values are available in the *Data Inspector → State Value Table*.

## Optimization & performance notes

- The `(P0, P1)` transition kernel is cached by its transition-relevant fields only (`mode`, `cr_variant`, trigger vector, pity parameters). Previously it was rebuilt eight times per exact bundle (once per `N_m`, plus `X(t)`); now all eight reuse one construction.
- The exact bundle itself is LRU-cached by the full model configuration.
- The frontend defers the 1,500-path Monte Carlo batch (`useDeferredValue`) so income/horizon slider drags stay responsive.
- The live simulation session is reset **only** when the pull chain changes (`mode`, `cr_variant`, triggers, pity parameters, initial state). Changing income, horizon, target copies or desire probability no longer wipes the accumulated histogram.
- Canvas text is redrawn on language change without re-running the simulation.

## Model & Theory panel

The dashboard ends with a bilingual *Model & Theory* section containing:

- official disclosures and live exact quantities (`E[N_any]`, `E[N_1]`, consolidated win rate, featured share, long-run rate, Δ vs 55.000%);
- the stationary radiance distribution and the calibrated trigger probability;
- the exact `V(k, g, r)` curve for every radiance counter;
- five theory cards (hazard/pity, DTMC, renewal/CLT, Capturing Radiance variants, state-space optimization) with rendered equations;
- a linked source list and disclaimer.

## CLI Usage

Export all four reproducible datasets (`exact_distributions.json`, `pull_cycles.csv`, `patch_trajectories.csv`, `convergence_log.csv`):
```bash
.venv/bin/python -m backend.cli export --out ./exports --preset f2p --mode classic_5050 --cycles 100000 --sims 10000 --T 30 --seed 42
```

Print an exact analytical summary:
```bash
.venv/bin/python -m backend.cli summary --mode capturing_radiance --cr-variant streak_reset --preset welkin --rebate
```

Options:
- `--preset`: `f2p` (10,400), `welkin` (14,400), `welkin_bp` (16,000)
- `--primogems`: Custom Primogems per patch override
- `--mode`: `classic_5050` or `capturing_radiance`
- `--cr-variant`: `counter_decrement` (default) or `streak_reset`
- `--official-55`: force the streak-reset model calibrated to the official 55.000% aggregate
- `--rebate`: Enable `0.117` geometric starglitter rebate (`C_eff = C / (1 - c)`)
- `--q`: Banner desire probability in `(0, 1]` (`< 1.0` activates saving/inventory mode)
- `--m`: Target copies (`1..7`, i.e. `C0..C6`)
- `--T`: Horizon in patches (`1..30`)

## API additions

- `GET /api/model` — official rates, supported CR variants, the calibrated streak trigger, and whether the counter variant can reach 55.000%.
- `POST /api/exact` now also returns `meta.featured_share`, `meta.official` and `meta.state_value`.

## Export Schemas

1. `exact_distributions.json`: Exact PMFs, CDFs, moments, and quantiles for `n_any`, `n1`, `nm` (`1..7`), and `xt` (`t = 1..T`) with Renewal CLT comparison and `meta` (including `state_value`).
2. `pull_cycles.csv`: `cycle_id, pulls_used, path_tag, pity_at_win, started_with_g, started_with_r, cumulative_pulls`.
3. `patch_trajectories.csv`: `sim_id, patch_t, fates_earned, fates_spent, wallet_end, featured_obtained_this_patch, cumulative_featured, end_k, end_g, end_r, banner_missed`.
4. `convergence_log.csv`: `sample_size_M, emp_mean, exact_mean, emp_std, exact_std, ks_statistic, l1_error`.

## Sources

Official disclosures and the community/academic work used to justify the model choices:

- [HoYoverse — “Capturing Radiance” Mechanic: You Ask, I Answer!](https://genshin.hoyoverse.com/en/news/detail/125274) (Chinese: [zh-tw](https://genshin.hoyoverse.com/zh-tw/news/detail/125274))
- [HoYoverse — official wish drop-rate disclosure](https://gs.hoyoverse.com/static/hk4e-official-gacha-probability-fe/index.html?lang=en-us)
- [Timesaver — Genshin Pity System Explained (secondary summary)](https://timesaver.gg/blog/genshin-pity-system-explained)
- [Resin-Compute — community calibration of the 55.000% aggregate](https://github.com/Remus3/Resin-Compute)
- [Hou, Zhu & Zhang (2026), *State-Dependent Asymmetry in Soft-Pity Gacha Waiting-Time Models: Exact Recurrences, Tail Risk, and Featured-Target Extensions*, Symmetry 18(6), 1051](https://doi.org/10.3390/sym18061051)
- [NGA community experiments — counter +1 on loss, −1 on win (Chinese)](https://ngabbs.com/read.php?tid=42760190)
- [HoYoLAB discussion — three consecutive losses and the 55% aggregate](https://www.hoyolab.com/article/43323269)

The counter mechanics are community reconstructions, not official pseudocode. The lab exposes the assumption so its numerical consequences can be compared rather than hidden. This is an unofficial fan project; Genshin Impact is a trademark of HoYoverse.

## License

Released under the [MIT License](LICENSE).
