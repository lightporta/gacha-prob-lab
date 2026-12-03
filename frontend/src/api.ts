import { ModelConfig } from './sim/engine';

export interface ExactDistData {
  support: number[];
  pmf: number[];
  cdf: number[];
  mean: number;
  var: number;
  std: number;
  quantiles: { P10: number; P50: number; P90: number };
}

export interface ExactPatchEntry {
  t: number;
  pulls: number;
  support: number[];
  pmf: number[];
  cdf: number[];
  mean: number;
  var: number;
  std: number;
  quantiles: { P10: number; P50: number; P90: number };
  rate: number;
  clt: {
    mean: number;
    var: number;
    std: number;
    P10: number;
    P50: number;
    P90: number;
  };
}

export interface StateValueMeta {
  support_k: number[];
  by_g_r: { g: number; r: number; values: number[] }[];
  cycle_start: number[];
}

export interface OfficialRates {
  base_5star_rate: number;
  consolidated_5star_rate: number;
  cr_base_trigger_per_wish: number;
  consolidated_featured_rate: number;
  soft_pity_start_community: number;
  hard_pity: number;
  implied_streak_trigger: number | null;
  counter_can_reach_official: boolean;
}

export interface ExactBundle {
  n_any: ExactDistData;
  n1: ExactDistData;
  nm: Record<string, ExactDistData>;
  xt: {
    asymptote: number;
    patches: ExactPatchEntry[];
  };
  meta: {
    C: number;
    C_eff: number;
    win_rate: number;
    mu: number;
    sigma2: number;
    stationary_r: number[];
    featured_share?: number;
    official?: OfficialRates;
    state_value?: StateValueMeta;
    config: ModelConfig;
  };
}

export async function fetchExactBundle(cfg: ModelConfig, signal?: AbortSignal): Promise<ExactBundle> {
  const resp = await fetch('/api/exact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
    signal,
  });
  if (!resp.ok) {
    throw new Error(`Exact API error: ${resp.status}`);
  }
  return (await resp.json()) as ExactBundle;
}

export async function fetchBackendExport(
  name: 'exact_distributions.json' | 'pull_cycles.csv' | 'patch_trajectories.csv' | 'convergence_log.csv',
  cfg: ModelConfig
): Promise<Blob> {
  const resp = await fetch(`/api/export/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: cfg, n: 100000, n_sims: 5000, T: cfg.horizon_T, seed: 42 }),
  });
  if (!resp.ok) {
    throw new Error(`Export API error: ${resp.status}`);
  }
  return await resp.blob();
}
