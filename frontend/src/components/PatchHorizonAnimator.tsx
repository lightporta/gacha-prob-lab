import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ExactBundle } from '../api';
import {
  ClientPatchBatchResult,
  computeFFeat,
  effectiveIncome,
  ModelConfig,
  pmfMoments,
  simulatePatchBatchClient,
} from '../sim/engine';
import { SpeedMultiplier } from '../hooks/useSimulationLoop';
import { useI18n } from '../i18n/I18nProvider';

interface PatchHorizonAnimatorProps {
  config: ModelConfig;
  exactBundle: ExactBundle | null;
  playing: boolean;
  speed: SpeedMultiplier;
  resetSignal: number;
}

function setupCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: rect.width, h: rect.height };
}

export const PatchHorizonAnimator: React.FC<PatchHorizonAnimatorProps> = ({
  config,
  exactBundle,
  playing,
  speed,
  resetSignal,
}) => {
  const { t, formatNumber } = useI18n();
  const [animT, setAnimT] = useState<number>(config.horizon_T);
  const fanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sawtoothCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  // The 1,500-path Monte Carlo batch is the most expensive client computation.
  // Deferring it to a low-priority render keeps slider drags responsive.
  const deferredConfig = useDeferredValue(config);
  const clientBatch: ClientPatchBatchResult = useMemo(
    () => simulatePatchBatchClient(deferredConfig, 1500, 1337),
    [deferredConfig]
  );

  // Fallback CLT & asymptote when backend exactBundle is unavailable
  const fallbackMetrics = useMemo(() => {
    const f1 = computeFFeat(deferredConfig);
    const moments = pmfMoments(f1);
    const { C_eff } = effectiveIncome(deferredConfig);
    return {
      mu: moments.mean,
      sigma2: moments.variance,
      asymptote: C_eff / moments.mean,
      C_eff,
    };
  }, [deferredConfig]);

  useEffect(() => {
    setAnimT(config.horizon_T);
  }, [config.horizon_T, resetSignal]);

  // Advance animT periodically while playing
  useEffect(() => {
    if (!playing) return;
    const intervalMs = Math.max(30, Math.round(600 / speed));
    let holdTicks = 0;
    const id = window.setInterval(() => {
      setAnimT((prev) => {
        if (prev >= config.horizon_T) {
          holdTicks += 1;
          if (holdTicks >= 4) {
            holdTicks = 0;
            return 1;
          }
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, speed, config.horizon_T]);

  // Draw Fan Chart & Sample Paths
  useEffect(() => {
    const canvas = fanCanvasRef.current;
    if (!canvas) return;
    const info = setupCanvas(canvas);
    if (!info) return;
    const { ctx, w, h } = info;
    ctx.clearRect(0, 0, w, h);

    // While the deferred Monte Carlo batch catches up, never index past its
    // arrays: the chart briefly shows the available prefix instead of crashing.
    const T = Math.min(config.horizon_T, clientBatch.T);
    const padL = 44;
    const padR = 16;
    const padT = 18;
    const padB = 26;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const exactPatches = exactBundle?.xt?.patches;
    const { C_eff, mu, sigma2 } = fallbackMetrics;

    let maxY = 4;
    for (let t = 1; t <= T; t++) {
      const ep = exactPatches?.[t - 1];
      const cp = clientBatch.perT[t - 1];
      const clt90 = ep
        ? ep.clt.P90
        : (C_eff * t) / mu + 1.28155 * Math.sqrt((C_eff * t * sigma2) / (mu ** 3));
      const top = Math.max(ep ? ep.quantiles.P90 : 0, cp ? cp.P90 : 0, clt90);
      if (top > maxY) maxY = top;
    }
    for (const p of clientBatch.samplePaths) {
      const last = p.cumulativeFeatured[T - 1] ?? 0;
      if (last > maxY) maxY = last;
    }
    maxY = Math.ceil(maxY * 1.1);

    const xOfT = (t: number) => (T === 1 ? padL + plotW * 0.5 : padL + ((t - 1) / (T - 1)) * plotW);
    const yOfV = (v: number) => padT + plotH * (1 - Math.min(1, Math.max(0, v / maxY)));

    // Grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const ySteps = 4;
    for (let i = 0; i <= ySteps; i++) {
      const val = (maxY * i) / ySteps;
      const yy = yOfV(val);
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      ctx.fillText(val.toFixed(0), padL - 6, yy);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const tStep = T <= 10 ? 1 : T <= 20 ? 2 : 5;
    for (let t = 1; t <= T; t += tStep) {
      ctx.fillText(`t=${t}`, xOfT(t), padT + plotH + 6);
    }
    if (T > 1 && (T - 1) % tStep !== 0) {
      ctx.fillText(`t=${T}`, xOfT(T), padT + plotH + 6);
    }

    // Exact (or empirical fallback) P10..P90 Shaded Fan
    const p10Series: number[] = [];
    const p50Series: number[] = [];
    const p90Series: number[] = [];
    const cltP10: number[] = [];
    const cltP50: number[] = [];
    const cltP90: number[] = [];

    for (let t = 1; t <= T; t++) {
      const ep = exactPatches?.[t - 1];
      const cp = clientBatch.perT[t - 1];
      p10Series.push(ep ? ep.quantiles.P10 : cp.P10);
      p50Series.push(ep ? ep.quantiles.P50 : cp.P50);
      p90Series.push(ep ? ep.quantiles.P90 : cp.P90);

      if (ep) {
        cltP10.push(ep.clt.P10);
        cltP50.push(ep.clt.P50);
        cltP90.push(ep.clt.P90);
      } else {
        const mClt = (C_eff * t) / mu;
        const sClt = Math.sqrt((C_eff * t * sigma2) / (mu ** 3));
        cltP10.push(mClt - 1.28155 * sClt);
        cltP50.push(mClt);
        cltP90.push(mClt + 1.28155 * sClt);
      }
    }

    ctx.beginPath();
    for (let i = 0; i < T; i++) {
      const xx = xOfT(i + 1);
      const yy = yOfV(p90Series[i]);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    for (let i = T - 1; i >= 0; i--) {
      ctx.lineTo(xOfT(i + 1), yOfV(p10Series[i]));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fill();

    // Exact P50 Median line
    ctx.beginPath();
    for (let i = 0; i < T; i++) {
      const xx = xOfT(i + 1);
      const yy = yOfV(p50Series[i]);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();

    // CLT Dashed Overlay (P10, P50, P90)
    ctx.save();
    ctx.setLineDash([4, 4]);
    for (const [series, alpha] of [
      [cltP10, 0.65],
      [cltP50, 0.9],
      [cltP90, 0.65],
    ] as [number[], number][]) {
      ctx.beginPath();
      for (let i = 0; i < T; i++) {
        const xx = xOfT(i + 1);
        const yy = yOfV(series[i]);
        if (i === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = `rgba(251, 191, 36, ${alpha})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();

    // Simulated Sample Paths up to animT
    const limitT = Math.min(T, Math.max(1, animT));
    for (let s = 1; s < clientBatch.samplePaths.length; s++) {
      const path = clientBatch.samplePaths[s];
      ctx.beginPath();
      for (let i = 0; i < limitT; i++) {
        const xx = xOfT(i + 1);
        const yy = yOfV(path.cumulativeFeatured[i]);
        if (i === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Highlighted Active Player (sim 0)
    const activePath = clientBatch.samplePaths[0];
    if (activePath) {
      ctx.beginPath();
      for (let i = 0; i < limitT; i++) {
        const xx = xOfT(i + 1);
        const yy = yOfV(activePath.cumulativeFeatured[i]);
        if (i === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      const lastX = xOfT(limitT);
      const lastY = yOfV(activePath.cumulativeFeatured[limitT - 1]);
      ctx.beginPath();
      ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#f0abfc';
      ctx.fill();
    }

    // Vertical cursor at animT
    ctx.strokeStyle = 'rgba(232, 121, 249, 0.35)';
    ctx.beginPath();
    ctx.moveTo(xOfT(limitT), padT);
    ctx.lineTo(xOfT(limitT), padT + plotH);
    ctx.stroke();
  }, [config, exactBundle, clientBatch, animT, fallbackMetrics]);

  // Draw Pity Sawtooth Inset: E[X(t)] / t vs Asymptote C_eff / mu
  useEffect(() => {
    const canvas = sawtoothCanvasRef.current;
    if (!canvas) return;
    const info = setupCanvas(canvas);
    if (!info) return;
    const { ctx, w, h } = info;
    ctx.clearRect(0, 0, w, h);

    const T = Math.min(config.horizon_T, Math.max(1, clientBatch.T));
    const exactPatches = exactBundle?.xt?.patches;
    const asymptote = exactBundle?.xt?.asymptote ?? fallbackMetrics.asymptote;

    const rates: number[] = [];
    for (let t = 1; t <= T; t++) {
      const r = exactPatches?.[t - 1]
        ? exactPatches[t - 1].rate
        : clientBatch.perT[t - 1].mean / t;
      rates.push(r);
    }

    let minR = asymptote * 0.7;
    let maxR = asymptote * 1.15;
    for (const r of rates) {
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
    const span = Math.max(0.05, maxR - minR);
    minR -= span * 0.1;
    maxR += span * 0.1;

    const padL = 36;
    const padR = 10;
    const padT = 14;
    const padB = 20;
    const pw = Math.max(10, w - padL - padR);
    const ph = Math.max(10, h - padT - padB);

    const xOfT = (t: number) => (T === 1 ? padL + pw * 0.5 : padL + ((t - 1) / (T - 1)) * pw);
    const yOfR = (r: number) => padT + ph * (1 - (r - minR) / (maxR - minR));

    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(maxR.toFixed(2), padL - 4, padT + 4);
    ctx.fillText(asymptote.toFixed(2), padL - 4, yOfR(asymptote));
    ctx.fillText(minR.toFixed(2), padL - 4, padT + ph - 2);

    // Asymptote horizontal dashed line
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(padL, yOfR(asymptote));
    ctx.lineTo(padL + pw, yOfR(asymptote));
    ctx.stroke();
    ctx.restore();

    // Rate curve E[X(t)] / t
    ctx.beginPath();
    for (let i = 0; i < T; i++) {
      const xx = xOfT(i + 1);
      const yy = yOfR(rates[i]);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(tRef.current('patch.canvasAxis', { T }), padL + pw / 2, padT + ph + 4);
  }, [config, exactBundle, clientBatch, fallbackMetrics, t]);

  const curIdx =
    Math.max(0, Math.min(config.horizon_T, Math.max(1, animT), clientBatch.T) - 1);
  const curExact = exactBundle?.xt?.patches?.[curIdx];
  const curEmp = clientBatch.perT[curIdx];
  const activePlayer = clientBatch.samplePaths[0];
  const curWallet = activePlayer?.walletEnd[curIdx] ?? 0;
  const { C_eff } = effectiveIncome(config);
  const walletMax = Math.max(90, C_eff * 3);
  const savingMode = config.banner_desire_prob < 1.0;

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{t('patch.title')}</h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 mt-0.5">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-3 rounded-sm bg-sky-400/30 border border-sky-400" /> {t('patch.legend.fan')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 border-t-2 border-dashed border-amber-400" /> {t('patch.legend.clt')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 border-t-2 border-fuchsia-400" /> {t('patch.legend.player')}
            </span>
            {savingMode && (
              <span className="text-amber-300/90 font-medium">{t('patch.legend.assumption')}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-400">
            {t('patch.patch', { t: animT, T: config.horizon_T })}
          </span>
          <input
            type="range"
            min={1}
            max={config.horizon_T}
            value={animT}
            onChange={(e) => setAnimT(Number(e.target.value))}
            className="w-28 accent-fuchsia-400 cursor-pointer"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Fan Chart */}
        <div className="lg:col-span-8 relative h-64 rounded-lg border border-slate-800/80 bg-slate-950/70 overflow-hidden">
          <canvas ref={fanCanvasRef} className="w-full h-full block" />
        </div>

        {/* Right Side: Sawtooth Inset + Saving Reserve / Summary */}
        <div className="lg:col-span-4 flex flex-col gap-3">
          <div className="flex-1 rounded-lg border border-slate-800/80 bg-slate-950/70 p-2.5 flex flex-col">
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="font-medium text-slate-200">{t('patch.sawtooth')}</span>
              <span className="font-mono text-amber-300">
                {t('patch.asymptote', {
                  value: (exactBundle?.xt?.asymptote ?? fallbackMetrics.asymptote).toFixed(3),
                })}
              </span>
            </div>
            <div className="flex-1 min-h-[115px]">
              <canvas ref={sawtoothCanvasRef} className="w-full h-full block" />
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3 flex flex-col gap-2 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[10px] uppercase text-slate-400">
                  {t('patch.exactVsClt', { t: animT })}
                </div>
                <div className="font-mono font-semibold text-sky-300">
                  {curExact ? curExact.mean.toFixed(2) : curEmp.mean.toFixed(2)}{' '}
                  <span className="text-slate-500">/</span>{' '}
                  <span className="text-amber-300">
                    {curExact
                      ? curExact.clt.mean.toFixed(2)
                      : ((C_eff * animT) / fallbackMetrics.mu).toFixed(2)}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-400">
                  {t('patch.mcMean', { n: formatNumber(clientBatch.nSims) })}
                </div>
                <div className="font-mono font-semibold text-slate-100">
                  {curEmp.mean.toFixed(2)}{' '}
                  <span className="text-slate-500 text-[11px]">
                    {t('patch.quantileRange', { p10: curEmp.P10, p90: curEmp.P90 })}
                  </span>
                </div>
              </div>
            </div>

            {savingMode && (
              <div className="pt-1.5 border-t border-slate-800/80 flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">
                    {t('patch.reserve', { t: animT, value: curWallet.toFixed(1) })}
                  </span>
                  <span className="text-rose-300 font-mono">
                    {t('patch.missProb', { value: (curEmp.missProb * 100).toFixed(1) })}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-400 transition-all duration-150"
                    style={{ width: `${Math.min(100, (curWallet / walletMax) * 100)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
