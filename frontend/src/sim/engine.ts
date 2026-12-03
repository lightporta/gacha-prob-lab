export type PullMode = 'classic_5050' | 'capturing_radiance';

/**
 * How the Capturing Radiance counter is updated when a 50/50 is won.
 *
 * - `counter_decrement`: loss +1, win −1 (clamped at 0). The classic community
 *   counter model; consolidated win rate is 5/9 ≈ 55.56% with p = [0,0,0,1].
 * - `streak_reset`: loss +1, win resets to 0. A constant trigger calibrated to
 *   the officially published 55.000% aggregate.
 */
export type CRVariant = 'counter_decrement' | 'streak_reset';

export type PathTag =
  | 'WON_5050'
  | 'GUARANTEED_AFTER_LOSS'
  | 'CAPTURING_RADIANCE'
  | 'LOST_5050';

export interface ModelConfig {
  primogems_per_version: number;
  starglitter_rebate: number;
  banner_desire_prob: number;
  mode: PullMode;
  cr_variant: CRVariant;
  cr_trigger_probs: [number, number, number, number];
  base_rate: number;
  soft_pity_start: number;
  ramp: number;
  hard_pity: number;
  horizon_T: number;
  target_copies: number;
  initial_k: number;
  initial_g: number;
  initial_r: number;
}

export const PRESETS = {
  f2p: 10400,
  welkin: 14400,
  welkin_bp: 16000,
} as const;

export const REBATE_ON = 0.117;

/** Publicly disclosed Genshin Impact character-event-wish figures. */
export const OFFICIAL = {
  /** Base probability of a 5-star per wish. */
  base5StarRate: 0.006,
  /** Consolidated probability of a 5-star (includes pity). */
  consolidated5StarRate: 0.016,
  /** Base probability of triggering Capturing Radiance (per wish). */
  crBaseTrigger: 0.00018,
  /** Consolidated probability that a 5-star is the promotional character. */
  consolidatedFeaturedRate: 0.55,
  /** Community-observed soft-pity threshold (not published). */
  softPityStart: 73,
  hardPity: 90,
} as const;

export const DEFAULT_CONFIG: ModelConfig = {
  primogems_per_version: 10400,
  starglitter_rebate: 0.0,
  banner_desire_prob: 1.0,
  mode: 'classic_5050',
  cr_variant: 'counter_decrement',
  cr_trigger_probs: [0.0, 0.0, 0.0, 1.0],
  base_rate: 0.006,
  soft_pity_start: 73,
  ramp: 0.06,
  hard_pity: 90,
  horizon_T: 30,
  target_copies: 1,
  initial_k: 0,
  initial_g: 0,
  initial_r: 0,
};

export function effectiveIncome(cfg: ModelConfig): { C: number; C_eff: number } {
  const C = cfg.primogems_per_version / 160;
  const C_eff = C / (1 - cfg.starglitter_rebate);
  return { C, C_eff };
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hazard(n: number, cfg: ModelConfig): number {
  if (n >= cfg.hard_pity) return 1.0;
  if (n <= cfg.soft_pity_start) return cfg.base_rate;
  return Math.min(1.0, cfg.base_rate + cfg.ramp * (n - cfg.soft_pity_start));
}

export function hazardTable(cfg: ModelConfig): Float64Array {
  const arr = new Float64Array(cfg.hard_pity);
  for (let n = 1; n <= cfg.hard_pity; n++) {
    arr[n - 1] = hazard(n, cfg);
  }
  return arr;
}

export interface FiveStarOutcome {
  prob: number;
  featured: boolean;
  tag: PathTag;
  newG: number;
  newR: number;
}

export function fiveStarOutcomes(g: number, r: number, cfg: ModelConfig): FiveStarOutcome[] {
  if (g === 1) {
    return [
      {
        prob: 1.0,
        featured: true,
        tag: 'GUARANTEED_AFTER_LOSS',
        newG: 0,
        newR: cfg.mode === 'capturing_radiance' ? r : 0,
      },
    ];
  }
  if (cfg.mode === 'classic_5050') {
    return [
      { prob: 0.5, featured: true, tag: 'WON_5050', newG: 0, newR: 0 },
      { prob: 0.5, featured: false, tag: 'LOST_5050', newG: 1, newR: 0 },
    ];
  }

  // r = 3 is the guaranteed-rescue state in both CR variants, so the
  // fourth trigger probability is fixed at 1 regardless of the stored vector.
  const p = r >= 3 ? 1.0 : (cfg.cr_trigger_probs[r] ?? 0);
  const winR = cfg.cr_variant === 'streak_reset' ? 0 : Math.max(r - 1, 0);
  const crR = cfg.cr_variant === 'streak_reset' ? 0 : 1;
  const out: FiveStarOutcome[] = [
    { prob: 0.5, featured: true, tag: 'WON_5050', newG: 0, newR: winR },
  ];
  if (p > 0) {
    out.push({ prob: 0.5 * p, featured: true, tag: 'CAPTURING_RADIANCE', newG: 0, newR: crR });
  }
  if (p < 1) {
    out.push({
      prob: 0.5 * (1 - p),
      featured: false,
      tag: 'LOST_5050',
      newG: 1,
      newR: Math.min(r + 1, 3),
    });
  }
  return out;
}

export interface StepperState {
  k: number;
  g: number;
  r: number;
  pullIndex: number;
  cyclePulls: number;
  cycleStartedG: number;
  cycleStartedR: number;
  completedCycles: number;
}

export interface PullEvent {
  pullIndex: number;
  kBefore: number;
  gBefore: number;
  rBefore: number;
  fiveStar: boolean;
  featured: boolean;
  tag: PathTag | null;
  kAfter: number;
  gAfter: number;
  rAfter: number;
  cyclePulls: number;
  pityAtEvent: number;
  cycleStartedG: number;
  cycleStartedR: number;
}

export function createStepperState(cfg: ModelConfig): StepperState {
  const r0 = cfg.mode === 'capturing_radiance' ? cfg.initial_r : 0;
  return {
    k: cfg.initial_k,
    g: cfg.initial_g,
    r: r0,
    pullIndex: 0,
    cyclePulls: 0,
    cycleStartedG: cfg.initial_g,
    cycleStartedR: r0,
    completedCycles: 0,
  };
}

export function stepPull(
  state: StepperState,
  cfg: ModelConfig,
  rng: () => number,
  hArr?: Float64Array
): PullEvent {
  const kBefore = state.k;
  const gBefore = state.g;
  const rBefore = state.r;
  const startedG = state.cycleStartedG;
  const startedR = state.cycleStartedR;

  state.pullIndex += 1;
  state.cyclePulls += 1;
  const h = hArr ? hArr[kBefore] : hazard(kBefore + 1, cfg);

  if (rng() >= h) {
    state.k = kBefore + 1;
    return {
      pullIndex: state.pullIndex,
      kBefore,
      gBefore,
      rBefore,
      fiveStar: false,
      featured: false,
      tag: null,
      kAfter: state.k,
      gAfter: state.g,
      rAfter: state.r,
      cyclePulls: state.cyclePulls,
      pityAtEvent: kBefore + 1,
      cycleStartedG: startedG,
      cycleStartedR: startedR,
    };
  }

  const outcomes = fiveStarOutcomes(gBefore, rBefore, cfg);
  let chosen = outcomes[outcomes.length - 1];
  if (outcomes.length === 1) {
    chosen = outcomes[0];
  } else {
    const u = rng();
    let cum = 0;
    for (let i = 0; i < outcomes.length; i++) {
      cum += outcomes[i].prob;
      if (u < cum) {
        chosen = outcomes[i];
        break;
      }
    }
  }

  const cyclePullsDone = state.cyclePulls;
  state.k = 0;
  state.g = chosen.newG;
  state.r = chosen.newR;

  if (chosen.featured) {
    state.completedCycles += 1;
    state.cyclePulls = 0;
    state.cycleStartedG = state.g;
    state.cycleStartedR = state.r;
  }

  return {
    pullIndex: state.pullIndex,
    kBefore,
    gBefore,
    rBefore,
    fiveStar: true,
    featured: chosen.featured,
    tag: chosen.tag,
    kAfter: 0,
    gAfter: state.g,
    rAfter: state.r,
    cyclePulls: cyclePullsDone,
    pityAtEvent: kBefore + 1,
    cycleStartedG: startedG,
    cycleStartedR: startedR,
  };
}

export function runCycle(
  cfg: ModelConfig,
  rng: () => number,
  state?: StepperState,
  hArr?: Float64Array
): PullEvent {
  const st = state ?? createStepperState(cfg);
  while (true) {
    const ev = stepPull(st, cfg, rng, hArr);
    if (ev.featured) return ev;
  }
}

/** Trigger probability at the 50/50 radiance counter r; r = 3 is always forced. */
export function crTriggerAt(r: number, cfg: ModelConfig): number {
  return r >= 3 ? 1.0 : (cfg.cr_trigger_probs[r] ?? 0);
}

export function stationaryR(cfg: ModelConfig): [number, number, number, number] {
  if (cfg.mode === 'classic_5050') return [1, 0, 0, 0];
  const T = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let r = 0; r < 4; r++) {
    const p = crTriggerAt(r, cfg);
    const winTarget = cfg.cr_variant === 'streak_reset' ? 0 : Math.max(r - 1, 0);
    const crTarget = cfg.cr_variant === 'streak_reset' ? 0 : 1;
    T[r][winTarget] += 0.5;
    T[r][crTarget] += 0.5 * p;
    T[r][Math.min(r + 1, 3)] += 0.5 * (1 - p);
  }
  let pi = [1, 0, 0, 0];
  const acc = [0, 0, 0, 0];
  for (let step = 0; step < 1200; step++) {
    const next = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        next[j] += pi[i] * T[i][j];
      }
    }
    pi = next;
    if (step >= 400) {
      for (let j = 0; j < 4; j++) acc[j] += pi[j];
    }
  }
  const s = acc[0] + acc[1] + acc[2] + acc[3];
  return [acc[0] / s, acc[1] / s, acc[2] / s, acc[3] / s];
}

export function consolidatedWinRate(cfg: ModelConfig): number {
  if (cfg.mode === 'classic_5050') return 0.5;
  const pi = stationaryR(cfg);
  let wr = 0;
  for (let r = 0; r < 4; r++) {
    wr += pi[r] * (0.5 + 0.5 * crTriggerAt(r, cfg));
  }
  return wr;
}

function winRateWithTrigger(p: number, variant: CRVariant): number {
  return consolidatedWinRate({
    ...DEFAULT_CONFIG,
    mode: 'capturing_radiance',
    cr_variant: variant,
    cr_trigger_probs: [p, p, p, 1],
  });
}

/**
 * Solve for the constant 50/50 trigger probability that makes the consolidated
 * win rate equal `target`. Returns null when the target is unreachable for the
 * chosen variant — notably the counter-decrement variant already starts at
 * 5/9 ≈ 55.56% with zero triggers, so it cannot reach 55.000%.
 */
export function calibrateTriggerProbs(
  variant: CRVariant,
  target: number = OFFICIAL.consolidatedFeaturedRate
): number | null {
  const lo = winRateWithTrigger(0, variant);
  const hi = winRateWithTrigger(1, variant);
  if (target < lo - 1e-12 || target > hi + 1e-12) return null;
  let a = 0;
  let b = 1;
  for (let i = 0; i < 64; i++) {
    const mid = (a + b) / 2;
    if (winRateWithTrigger(mid, variant) < target) a = mid;
    else b = mid;
  }
  return (a + b) / 2;
}

/** p that yields exactly 55.000% under the streak-reset model (≈ 4.2122%). */
export const OFFICIAL_STREAK_TRIGGER = calibrateTriggerProbs('streak_reset') ?? 0;

export function officialCalibratedConfig(cfg: ModelConfig): ModelConfig {
  return {
    ...cfg,
    mode: 'capturing_radiance',
    cr_variant: 'streak_reset',
    cr_trigger_probs: [OFFICIAL_STREAK_TRIGGER, OFFICIAL_STREAK_TRIGGER, OFFICIAL_STREAK_TRIGGER, 1.0],
  };
}

export function computeFAny(cfg: ModelConfig): Float64Array {
  const K = cfg.hard_pity;
  const h = hazardTable(cfg);
  const f = new Float64Array(K);
  let surv = 1.0;
  for (let i = 0; i < K; i++) {
    f[i] = h[i] * surv;
    surv *= 1.0 - h[i];
  }
  return f;
}

export function computeFFeat(cfg: ModelConfig): Float64Array {
  const K = cfg.hard_pity;
  const f = computeFAny(cfg);
  const out = new Float64Array(2 * K);
  const wBar = consolidatedWinRate(cfg);

  for (let i = 0; i < K; i++) {
    out[i] += wBar * f[i];
  }
  // Self-convolution f * f (shifted so index n-1 corresponds to pull n)
  for (let i = 0; i < K; i++) {
    const fi = f[i];
    if (fi === 0) continue;
    for (let j = 0; j < K; j++) {
      // pull (i+1) + (j+1) = i+j+2 -> index i+j+1
      out[i + j + 1] += (1 - wBar) * fi * f[j];
    }
  }
  return out;
}

export function computeCdf(pmf: ArrayLike<number>): Float64Array {
  const cdf = new Float64Array(pmf.length);
  let s = 0;
  for (let i = 0; i < pmf.length; i++) {
    s += pmf[i];
    cdf[i] = s;
  }
  if (cdf.length > 0) cdf[cdf.length - 1] = 1.0;
  return cdf;
}

export function pmfMoments(pmf: ArrayLike<number>): {
  mean: number;
  variance: number;
  std: number;
  P10: number;
  P50: number;
  P90: number;
} {
  let mean = 0;
  let ex2 = 0;
  for (let i = 0; i < pmf.length; i++) {
    const n = i + 1;
    const p = pmf[i];
    mean += n * p;
    ex2 += n * n * p;
  }
  const variance = Math.max(0, ex2 - mean * mean);
  const cdf = computeCdf(pmf);
  const q = (target: number): number => {
    for (let i = 0; i < cdf.length; i++) {
      if (cdf[i] >= target - 1e-12) return i + 1;
    }
    return pmf.length;
  };
  return {
    mean,
    variance,
    std: Math.sqrt(variance),
    P10: q(0.1),
    P50: q(0.5),
    P90: q(0.9),
  };
}

export interface StateValueData {
  support_k: number[];
  by_g_r: { g: number; r: number; values: number[] }[];
  cycle_start: number[];
}

/**
 * Exact cost-to-go V(k,g,r): expected pulls until the next featured 5-star.
 *
 * From g = 1 the next 5-star is guaranteed featured, so V is a pure
 * waiting-time tail. From g = 0 a loss lands in (0,1,r+1), whose value is
 * already known, so the backward recursion is closed-form — no linear solve.
 */
export function computeStateValues(cfg: ModelConfig): StateValueData {
  const K = cfg.hard_pity;
  const R = cfg.mode === 'capturing_radiance' ? 4 : 1;
  const h = hazardTable(cfg);

  const guarantee: number[][] = [];
  for (let r = 0; r < R; r++) {
    const v = new Array<number>(K);
    v[K - 1] = 1;
    for (let k = K - 2; k >= 0; k--) {
      v[k] = 1 + (1 - h[k]) * v[k + 1];
    }
    guarantee.push(v);
  }

  const fifty: number[][] = [];
  for (let r = 0; r < R; r++) {
    const p = crTriggerAt(r, cfg);
    const lossProb = 0.5 * (1 - p);
    const nextGuaranteed =
      guarantee[cfg.mode === 'capturing_radiance' ? Math.min(r + 1, 3) : 0][0];
    const a = new Array<number>(K);
    const b = new Array<number>(K);
    a[K - 1] = 1;
    // At k = K - 1 the next pull is hard pity (h = 1); a 50/50 loss still
    // adds a guaranteed 5-star, so the loss term survives.
    b[K - 1] = lossProb;
    for (let k = K - 2; k >= 0; k--) {
      const hk = h[k];
      a[k] = 1 + (1 - hk) * a[k + 1];
      b[k] = (1 - hk) * b[k + 1] + hk * lossProb;
    }
    const v = new Array<number>(K);
    for (let k = 0; k < K; k++) v[k] = a[k] + b[k] * nextGuaranteed;
    fifty.push(v);
  }

  const byGR: { g: number; r: number; values: number[] }[] = [];
  for (let g = 0; g < 2; g++) {
    for (let r = 0; r < R; r++) {
      byGR.push({ g, r, values: g === 0 ? fifty[r].slice() : guarantee[r].slice() });
    }
  }

  return {
    support_k: Array.from({ length: K }, (_, i) => i),
    by_g_r: byGR,
    cycle_start: fifty.map((v) => v[0]),
  };
}

/** Steady-state fraction of 5-stars that are the featured character. */
export function featuredShare(cfg: ModelConfig): number {
  return 1 / (2 - consolidatedWinRate(cfg));
}

export interface PatchSummaryRow {
  t: number;
  mean: number;
  std: number;
  P10: number;
  P50: number;
  P90: number;
  missProb: number;
  avgWallet: number;
}

export interface SamplePatchPath {
  simId: number;
  cumulativeFeatured: number[];
  walletEnd: number[];
  bannerMissed: boolean[];
  fatesSpent: number[];
  featuredThisPatch: number[];
}

export interface ClientPatchBatchResult {
  nSims: number;
  T: number;
  perT: PatchSummaryRow[];
  samplePaths: SamplePatchPath[];
}

export function simulatePatchBatchClient(
  cfg: ModelConfig,
  nSims = 1500,
  seed = 1337
): ClientPatchBatchResult {
  const T = cfg.horizon_T;
  const rng = mulberry32(seed);
  const h = hazardTable(cfg);
  const { C_eff } = effectiveIncome(cfg);
  const q = cfg.banner_desire_prob;
  const savingMode = q < 1.0;
  const target = cfg.target_copies;

  const wallet = new Float64Array(nSims);
  const kArr = new Int32Array(nSims).fill(cfg.initial_k);
  const gArr = new Int32Array(nSims).fill(cfg.initial_g);
  const rArr = new Int32Array(nSims).fill(cfg.mode === 'capturing_radiance' ? cfg.initial_r : 0);
  const cumFeat = new Int32Array(nSims);

  const sampleCount = Math.min(20, nSims);
  const samplePaths: SamplePatchPath[] = Array.from({ length: sampleCount }, (_, simId) => ({
    simId,
    cumulativeFeatured: [],
    walletEnd: [],
    bannerMissed: [],
    fatesSpent: [],
    featuredThisPatch: [],
  }));

  const perT: PatchSummaryRow[] = [];
  const tempVals = new Float64Array(nSims);

  for (let patchT = 1; patchT <= T; patchT++) {
    let missCount = 0;
    let walletSum = 0;
    let sumX = 0;
    let sumX2 = 0;

    for (let s = 0; s < nSims; s++) {
      wallet[s] += C_eff;
      const desired = !savingMode || rng() < q;
      let rem = desired ? Math.floor(wallet[s] + 1e-9) : 0;
      let spent = 0;
      let featPatch = 0;

      while (rem > 0 && (!savingMode || featPatch < target)) {
        rem -= 1;
        spent += 1;
        const ks = kArr[s];
        if (rng() >= h[ks]) {
          kArr[s] = ks + 1;
        } else {
          kArr[s] = 0;
          if (gArr[s] === 1) {
            gArr[s] = 0;
            featPatch += 1;
          } else {
            const u = rng();
            const p = crTriggerAt(rArr[s], cfg);
            if (u < 0.5) {
              gArr[s] = 0;
              if (cfg.mode === 'capturing_radiance') {
                rArr[s] = cfg.cr_variant === 'streak_reset' ? 0 : Math.max(rArr[s] - 1, 0);
              }
              featPatch += 1;
            } else if (cfg.mode === 'capturing_radiance' && u < 0.5 + 0.5 * p) {
              gArr[s] = 0;
              rArr[s] = cfg.cr_variant === 'streak_reset' ? 0 : 1;
              featPatch += 1;
            } else {
              gArr[s] = 1;
              if (cfg.mode === 'capturing_radiance') {
                rArr[s] = Math.min(rArr[s] + 1, 3);
              }
            }
          }
        }
      }

      wallet[s] = Math.max(0, wallet[s] - spent);
      cumFeat[s] += featPatch;
      const missed = desired && featPatch < target;
      if (missed) missCount += 1;

      const cf = cumFeat[s];
      tempVals[s] = cf;
      sumX += cf;
      sumX2 += cf * cf;
      walletSum += wallet[s];

      if (s < sampleCount) {
        samplePaths[s].cumulativeFeatured.push(cf);
        samplePaths[s].walletEnd.push(wallet[s]);
        samplePaths[s].bannerMissed.push(missed);
        samplePaths[s].fatesSpent.push(spent);
        samplePaths[s].featuredThisPatch.push(featPatch);
      }
    }

    tempVals.sort();
    const mean = sumX / nSims;
    const varX = Math.max(0, sumX2 / nSims - mean * mean);
    perT.push({
      t: patchT,
      mean,
      std: Math.sqrt(varX),
      P10: tempVals[Math.floor(0.1 * (nSims - 1))],
      P50: tempVals[Math.floor(0.5 * (nSims - 1))],
      P90: tempVals[Math.floor(0.9 * (nSims - 1))],
      missProb: missCount / nSims,
      avgWallet: walletSum / nSims,
    });
  }

  return { nSims, T, perT, samplePaths };
}
