import {
  computeCdf,
  computeFFeat,
  crTriggerAt,
  effectiveIncome,
  hazardTable,
  ModelConfig,
  mulberry32,
  PathTag,
  pmfMoments,
  PullEvent,
} from './engine';

export interface TickerItem {
  id: number;
  pullIndex: number;
  pityAtEvent: number;
  cyclePulls: number;
  featured: boolean;
  tag: PathTag;
  gAfter: number;
  rAfter: number;
}

export interface ConvergenceRow {
  sample_size_M: number;
  emp_mean: number;
  exact_mean: number;
  emp_std: number;
  exact_std: number;
  ks_statistic: number;
  l1_error: number;
}

export interface PendingDrop {
  bin: number;
  tag: PathTag;
}

export interface CycleRowView {
  cycle_id: number;
  pulls_used: number;
  path_tag: PathTag;
  pity_at_win: number;
  started_with_g: number;
  started_with_r: number;
  cumulative_pulls: number;
}

const MAX_CYCLE_ROWS = 1_000_000;
const TAG_LIST: PathTag[] = ['WON_5050', 'GUARANTEED_AFTER_LOSS', 'CAPTURING_RADIANCE'];

function isCheckpoint(m: number): boolean {
  if (m < 10) return false;
  let base = 10;
  while (base <= m) {
    if (m === base || m === base * 2 || m === base * 5) return true;
    base *= 10;
  }
  return false;
}

export class SimulationSession {
  readonly maxBins: number;
  readonly histWon: Float64Array;
  readonly histGuaranteed: Float64Array;
  readonly histCR: Float64Array;

  readonly exactPmf: Float64Array;
  readonly exactCdf: Float64Array;
  readonly exactMean: number;
  readonly exactStd: number;
  readonly exactP10: number;
  readonly exactP50: number;
  readonly exactP90: number;

  private capacity: number;
  cycleCount = 0;
  sumPulls = 0;
  sumPullsSq = 0;
  cumulativePulls = 0;
  tagCounts: [number, number, number] = [0, 0, 0];

  cycleId: Int32Array;
  pullsUsed: Uint16Array;
  tagCode: Uint8Array;
  pityAtWin: Uint8Array;
  startedG: Uint8Array;
  startedR: Uint8Array;
  cumPullsArr: Float64Array;

  ticker: TickerItem[] = [];
  private tickerCounter = 0;
  convergenceLog: ConvergenceRow[] = [];
  pendingDrops: PendingDrop[] = [];

  constructor(cfg: ModelConfig, initialCapacity = 4096) {
    this.maxBins = 2 * cfg.hard_pity;
    const len = this.maxBins + 1;
    this.histWon = new Float64Array(len);
    this.histGuaranteed = new Float64Array(len);
    this.histCR = new Float64Array(len);

    this.exactPmf = computeFFeat(cfg);
    this.exactCdf = computeCdf(this.exactPmf);
    const moments = pmfMoments(this.exactPmf);
    this.exactMean = moments.mean;
    this.exactStd = moments.std;
    this.exactP10 = moments.P10;
    this.exactP50 = moments.P50;
    this.exactP90 = moments.P90;

    this.capacity = Math.min(initialCapacity, MAX_CYCLE_ROWS);
    this.cycleId = new Int32Array(this.capacity);
    this.pullsUsed = new Uint16Array(this.capacity);
    this.tagCode = new Uint8Array(this.capacity);
    this.pityAtWin = new Uint8Array(this.capacity);
    this.startedG = new Uint8Array(this.capacity);
    this.startedR = new Uint8Array(this.capacity);
    this.cumPullsArr = new Float64Array(this.capacity);
  }

  private ensureCapacity(): void {
    if (this.cycleCount < this.capacity || this.capacity >= MAX_CYCLE_ROWS) return;
    const nextCap = Math.min(this.capacity * 2, MAX_CYCLE_ROWS);
    const growI32 = (old: Int32Array) => {
      const next = new Int32Array(nextCap);
      next.set(old);
      return next;
    };
    const growU16 = (old: Uint16Array) => {
      const next = new Uint16Array(nextCap);
      next.set(old);
      return next;
    };
    const growU8 = (old: Uint8Array) => {
      const next = new Uint8Array(nextCap);
      next.set(old);
      return next;
    };
    const growF64 = (old: Float64Array) => {
      const next = new Float64Array(nextCap);
      next.set(old);
      return next;
    };
    this.cycleId = growI32(this.cycleId);
    this.pullsUsed = growU16(this.pullsUsed);
    this.tagCode = growU8(this.tagCode);
    this.pityAtWin = growU8(this.pityAtWin);
    this.startedG = growU8(this.startedG);
    this.startedR = growU8(this.startedR);
    this.cumPullsArr = growF64(this.cumPullsArr);
    this.capacity = nextCap;
  }

  recordPullEvent(ev: PullEvent, emitParticle = false): void {
    if (!ev.fiveStar || ev.tag === null) return;

    this.tickerCounter += 1;
    this.ticker.unshift({
      id: this.tickerCounter,
      pullIndex: ev.pullIndex,
      pityAtEvent: ev.pityAtEvent,
      cyclePulls: ev.cyclePulls,
      featured: ev.featured,
      tag: ev.tag,
      gAfter: ev.gAfter,
      rAfter: ev.rAfter,
    });
    if (this.ticker.length > 30) {
      this.ticker.length = 30;
    }

    if (!ev.featured) return;
    this.recordFeaturedCycle(
      ev.cyclePulls,
      ev.tag,
      ev.pityAtEvent,
      ev.cycleStartedG,
      ev.cycleStartedR,
      emitParticle
    );
  }

  recordFeaturedCycle(
    pullsUsed: number,
    tag: PathTag,
    pityAtWin: number,
    startedG: number,
    startedR: number,
    emitParticle = false
  ): void {
    const idx = this.cycleCount;
    this.cycleCount += 1;
    this.sumPulls += pullsUsed;
    this.sumPullsSq += pullsUsed * pullsUsed;
    this.cumulativePulls += pullsUsed;

    const bin = Math.min(Math.max(1, pullsUsed), this.maxBins);
    let code = 0;
    if (tag === 'WON_5050') {
      code = 0;
      this.histWon[bin] += 1;
    } else if (tag === 'GUARANTEED_AFTER_LOSS') {
      code = 1;
      this.histGuaranteed[bin] += 1;
    } else {
      code = 2;
      this.histCR[bin] += 1;
    }
    this.tagCounts[code] += 1;

    if (idx < MAX_CYCLE_ROWS) {
      this.ensureCapacity();
      this.cycleId[idx] = this.cycleCount;
      this.pullsUsed[idx] = bin;
      this.tagCode[idx] = code;
      this.pityAtWin[idx] = pityAtWin;
      this.startedG[idx] = startedG;
      this.startedR[idx] = startedR;
      this.cumPullsArr[idx] = this.cumulativePulls;
    }

    if (emitParticle && this.pendingDrops.length < 300) {
      this.pendingDrops.push({ bin, tag });
    }

    if (isCheckpoint(this.cycleCount)) {
      this.convergenceLog.push(this.computeCurrentMetrics());
    }
  }

  computeCurrentMetrics(): ConvergenceRow {
    const m = this.cycleCount;
    if (m === 0) {
      return {
        sample_size_M: 0,
        emp_mean: 0,
        exact_mean: this.exactMean,
        emp_std: 0,
        exact_std: this.exactStd,
        ks_statistic: 1,
        l1_error: 2,
      };
    }

    const empMean = this.sumPulls / m;
    const empVar = m > 1 ? Math.max(0, (this.sumPullsSq - (this.sumPulls * this.sumPulls) / m) / (m - 1)) : 0;
    const empStd = Math.sqrt(empVar);

    let empCdf = 0;
    let ks = 0;
    let l1 = 0;
    for (let b = 1; b <= this.maxBins; b++) {
      const count = this.histWon[b] + this.histGuaranteed[b] + this.histCR[b];
      const pEmp = count / m;
      empCdf += pEmp;
      const pExact = this.exactPmf[b - 1];
      const cExact = this.exactCdf[b - 1];
      const diffCdf = Math.abs(empCdf - cExact);
      if (diffCdf > ks) ks = diffCdf;
      l1 += Math.abs(pEmp - pExact);
    }

    return {
      sample_size_M: m,
      emp_mean: empMean,
      exact_mean: this.exactMean,
      emp_std: empStd,
      exact_std: this.exactStd,
      ks_statistic: ks,
      l1_error: l1,
    };
  }

  empiricalQuantiles(): { P10: number; P50: number; P90: number } {
    const m = this.cycleCount;
    if (m === 0) return { P10: 0, P50: 0, P90: 0 };
    let cum = 0;
    let p10 = 0;
    let p50 = 0;
    let p90 = 0;
    for (let b = 1; b <= this.maxBins; b++) {
      cum += (this.histWon[b] + this.histGuaranteed[b] + this.histCR[b]) / m;
      if (p10 === 0 && cum >= 0.1) p10 = b;
      if (p50 === 0 && cum >= 0.5) p50 = b;
      if (p90 === 0 && cum >= 0.9) p90 = b;
    }
    return { P10: p10, P50: p50, P90: p90 };
  }

  latestCycleRows(limit = 50): CycleRowView[] {
    const stored = Math.min(this.cycleCount, MAX_CYCLE_ROWS);
    const start = Math.max(0, stored - limit);
    const rows: CycleRowView[] = [];
    for (let i = stored - 1; i >= start; i--) {
      rows.push({
        cycle_id: this.cycleId[i],
        pulls_used: this.pullsUsed[i],
        path_tag: TAG_LIST[this.tagCode[i]],
        pity_at_win: this.pityAtWin[i],
        started_with_g: this.startedG[i],
        started_with_r: this.startedR[i],
        cumulative_pulls: this.cumPullsArr[i],
      });
    }
    return rows;
  }
}

export function buildPullCyclesCsv(session: SimulationSession): string {
  const header = 'cycle_id,pulls_used,path_tag,pity_at_win,started_with_g,started_with_r,cumulative_pulls';
  const count = Math.min(session.cycleCount, MAX_CYCLE_ROWS);
  const lines = new Array<string>(count + 1);
  lines[0] = header;
  for (let i = 0; i < count; i++) {
    lines[i + 1] =
      `${session.cycleId[i]},${session.pullsUsed[i]},${TAG_LIST[session.tagCode[i]]},` +
      `${session.pityAtWin[i]},${session.startedG[i]},${session.startedR[i]},${session.cumPullsArr[i]}`;
  }
  return lines.join('\n');
}

export function buildConvergenceCsv(session: SimulationSession): string {
  const header = 'sample_size_M,emp_mean,exact_mean,emp_std,exact_std,ks_statistic,l1_error';
  const rows = [...session.convergenceLog];
  const latest = session.computeCurrentMetrics();
  if (session.cycleCount > 0 && (rows.length === 0 || rows[rows.length - 1].sample_size_M !== latest.sample_size_M)) {
    rows.push(latest);
  }
  const lines = [header];
  for (const r of rows) {
    lines.push(
      `${r.sample_size_M},${r.emp_mean.toFixed(6)},${r.exact_mean.toFixed(6)},` +
        `${r.emp_std.toFixed(6)},${r.exact_std.toFixed(6)},${r.ks_statistic.toFixed(6)},${r.l1_error.toFixed(6)}`
    );
  }
  return lines.join('\n');
}

export function buildPatchTrajectoriesCsv(cfg: ModelConfig, nSims = 500, seed = 42): string {
  const T = cfg.horizon_T;
  const rng = mulberry32(seed);
  const h = hazardTable(cfg);
  const { C_eff } = effectiveIncome(cfg);
  const q = cfg.banner_desire_prob;
  const savingMode = q < 1.0;
  const target = cfg.target_copies;

  const lines = [
    'sim_id,patch_t,fates_earned,fates_spent,wallet_end,featured_obtained_this_patch,cumulative_featured,end_k,end_g,end_r,banner_missed',
  ];

  for (let s = 0; s < nSims; s++) {
    let wallet = 0;
    let k = cfg.initial_k;
    let g = cfg.initial_g;
    let r = cfg.mode === 'capturing_radiance' ? cfg.initial_r : 0;
    let cumFeat = 0;

    for (let patchT = 1; patchT <= T; patchT++) {
      wallet += C_eff;
      const desired = !savingMode || rng() < q;
      let rem = desired ? Math.floor(wallet + 1e-9) : 0;
      let spent = 0;
      let featPatch = 0;

      while (rem > 0 && (!savingMode || featPatch < target)) {
        rem -= 1;
        spent += 1;
        if (rng() >= h[k]) {
          k += 1;
        } else {
          k = 0;
          if (g === 1) {
            g = 0;
            featPatch += 1;
          } else {
            const u = rng();
            const p = crTriggerAt(r, cfg);
            if (u < 0.5) {
              g = 0;
              if (cfg.mode === 'capturing_radiance') {
                r = cfg.cr_variant === 'streak_reset' ? 0 : Math.max(r - 1, 0);
              }
              featPatch += 1;
            } else if (cfg.mode === 'capturing_radiance' && u < 0.5 + 0.5 * p) {
              g = 0;
              r = cfg.cr_variant === 'streak_reset' ? 0 : 1;
              featPatch += 1;
            } else {
              g = 1;
              if (cfg.mode === 'capturing_radiance') {
                r = Math.min(r + 1, 3);
              }
            }
          }
        }
      }

      wallet = Math.max(0, wallet - spent);
      cumFeat += featPatch;
      const missed = desired && featPatch < target;
      lines.push(
        `${s},${patchT},${C_eff.toFixed(6)},${spent},${wallet.toFixed(6)},${featPatch},${cumFeat},${k},${g},${r},${missed ? 'True' : 'False'}`
      );
    }
  }
  return lines.join('\n');
}

export function downloadBlob(content: string | Blob, filename: string, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
