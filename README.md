# Gacha Probability Modeling Engine & Animated Distribution Explorer

[![CI](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-blue)
![React 19 + TypeScript + Canvas](https://img.shields.io/badge/frontend-React%2019%20%2B%20TypeScript%20%2B%20Canvas-06b6d4)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A mathematically verified Discrete-Time Markov Chain (DTMC) and Renewal Process modeling toolkit paired with a 60fps HTML5 Canvas interactive dashboard for *Genshin Impact* character pulling under constant Primogem income per version.

## Project Structure

```text
gacha-prob-lab/
├── .github/workflows/ci.yml # GitHub Actions CI (pytest + Vite build)
├── backend/
│   ├── config.py          # Presets, hazard parameters, Capturing Radiance rules
│   ├── mechanics.py       # Hazard h(n), transition kernel, single-step engine
│   ├── exact_solver.py    # Exact PMF/CDF via FFT convolution & sparse Markov DP
│   ├── simulator.py       # Stateful stepper & vectorized Monte Carlo engine
│   ├── api.py             # FastAPI server serving exact data, sim batches, exports
│   ├── cli.py             # Headless batch simulation & CSV/JSON export CLI
│   └── tests/
│       └── test_verification.py
├── frontend/              # React + Vite + TypeScript + Tailwind CSS + Canvas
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

## CLI Usage

Export all four reproducible datasets (`exact_distributions.json`, `pull_cycles.csv`, `patch_trajectories.csv`, `convergence_log.csv`):
```bash
.venv/bin/python -m backend.cli export --out ./exports --preset f2p --mode classic_5050 --cycles 100000 --sims 10000 --T 30 --seed 42
```

Print an exact analytical summary:
```bash
.venv/bin/python -m backend.cli summary --mode capturing_radiance --preset welkin --rebate
```

Options:
- `--preset`: `f2p` (10,400), `welkin` (14,400), `welkin_bp` (16,000)
- `--primogems`: Custom Primogems per patch override
- `--mode`: `classic_5050` or `capturing_radiance`
- `--rebate`: Enable `0.117` geometric starglitter rebate (`C_eff = C / (1 - c)`)
- `--q`: Banner desire probability in `(0, 1]` (`< 1.0` activates saving/inventory mode)
- `--m`: Target copies (`1..7`, i.e., `C0..C6`)
- `--T`: Horizon in patches (`1..30`)

## Mathematical Model Summary

### Hazard Function `h(n)`
For pull `n = k + 1` (`1 <= n <= 90`):
- `h(n) = 0.006` for `1 <= n <= 73`
- `h(n) = min(1.0, 0.006 + 0.06 * (n - 73))` for `74 <= n <= 89`
- `h(90) = 1.0`

The exact waiting-time PMF for any 5-star is `f(n) = h(n) * prod_{i=1}^{n-1} (1 - h(i))` with `E[N_any] ≈ 62.30`.

### Capturing Radiance (`mode = "capturing_radiance"`)
State is `(k, g, r)` with `r in {0, 1, 2, 3}` tracking consecutive 50/50 losses. When `g = 0` and a 5-star occurs, with configurable `cr_trigger_probs = [p_0, p_1, p_2, p_3]` (default `[0.0, 0.0, 0.0, 1.0]`):
- With probability `0.5`: direct featured win (`WON_5050`), `r -> max(r - 1, 0)`, `g -> 0`.
- With probability `0.5 * p_r`: Capturing Radiance rescue (`CAPTURING_RADIANCE`), `r -> 1`, `g -> 0`.
- With probability `0.5 * (1 - p_r)`: 50/50 loss (`LOST_5050`), `r -> min(r + 1, 3)`, `g -> 1`.

With default `[0.0, 0.0, 0.0, 1.0]`, reaching `r = 3` forces a Capturing Radiance rescue (`p_3 = 1.0`), yielding the stationary cycle-start distribution `pi = (1/3, 1/3, 2/9, 1/9)` and consolidated 50/50 win rate `0.5 + 0.5 * (1/9) = 5/9 ≈ 0.5556`.

### Sparse Counting DP & Renewal CLT
- **Sparse `P0, P1` DP:** Transition matrices `P0` (no featured 5-star) and `P1` (featured 5-star) over `(k, g, r)` (`180` states in Classic, `720` in Capturing Radiance) propagate the joint distribution `V_n(x, s)` to compute exact `N_m` and `X(t)` at `B(t) = floor(C_eff * t + 1e-9)` pulls.
- **Classic `N_m` FFT Convolution:** Verified to match the sparse DP to `< 1e-10`.
- **Renewal CLT Approximation:** Mean `(C_eff * t) / mu` and variance `(C_eff * t * sigma^2) / mu^3`, where `mu = E[N_1]` and `sigma^2 = Var(N_1)` from the stationary `N_1` cycle distribution. (In Capturing Radiance mode, consecutive cycles form a Markov renewal process, so the i.i.d. CLT is an asymptotic approximation.)
- **Starglitter Rebate Assumption:** When enabled (`c = 0.117`), starglitter return is modeled as deterministic extra pull income `C_eff = C / (1 - c)` per version.

## Export Schemas

1. `exact_distributions.json`: Exact PMFs, CDFs, moments, and quantiles for `n_any`, `n1`, `nm` (`1..7`), and `xt` (`t = 1..T`) with Renewal CLT comparison and `meta`.
2. `pull_cycles.csv`: `cycle_id, pulls_used, path_tag, pity_at_win, started_with_g, started_with_r, cumulative_pulls`.
3. `patch_trajectories.csv`: `sim_id, patch_t, fates_earned, fates_spent, wallet_end, featured_obtained_this_patch, cumulative_featured, end_k, end_g, end_r, banner_missed`.
4. `convergence_log.csv`: `sample_size_M, emp_mean, exact_mean, emp_std, exact_std, ks_statistic, l1_error`.

## License

Released under the [MIT License](LICENSE).
