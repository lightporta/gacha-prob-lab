import React, { useEffect, useRef, useState } from 'react';
import { ExactBundle } from '../api';
import { ModelConfig, PathTag } from '../sim/engine';
import { SimulationSession } from '../sim/session';
import { useI18n } from '../i18n/I18nProvider';

interface DistributionBuilderCanvasProps {
  config: ModelConfig;
  exactBundle: ExactBundle | null;
  sessionRef: React.MutableRefObject<SimulationSession>;
  tick: number;
}

interface FallingParticle {
  bin: number;
  yFrac: number;
  vy: number;
  color: string;
}

function tagColor(tag: PathTag): string {
  if (tag === 'WON_5050') return '#22d3ee';
  if (tag === 'GUARANTEED_AFTER_LOSS') return '#f59e0b';
  return '#e879f9';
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

export const DistributionBuilderCanvas: React.FC<DistributionBuilderCanvasProps> = ({
  config,
  exactBundle,
  sessionRef,
  tick,
}) => {
  const { t, formatNumber } = useI18n();
  const [viewKind, setViewKind] = useState<'pmf' | 'cdf'>('pmf');
  const [overlayMode, setOverlayMode] = useState<'n1' | 'nm'>('n1');
  const tRef = useRef(t);
  tRef.current = t;

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<FallingParticle[]>([]);

  const viewKindRef = useRef(viewKind);
  viewKindRef.current = viewKind;
  const overlayModeRef = useRef(overlayMode);
  overlayModeRef.current = overlayMode;
  const exactRef = useRef(exactBundle);
  exactRef.current = exactBundle;
  const cfgRef = useRef(config);
  cfgRef.current = config;

  useEffect(() => {
    let rafId = 0;

    const drawMain = (canvas: HTMLCanvasElement, sess: SimulationSession) => {
      const info = setupCanvas(canvas);
      if (!info) return;
      const { ctx, w, h } = info;
      ctx.clearRect(0, 0, w, h);

      const padL = 44;
      const padR = 16;
      const padT = 18;
      const padB = 28;
      const plotW = Math.max(10, w - padL - padR);
      const plotH = Math.max(10, h - padT - padB);

      const showNm =
        overlayModeRef.current === 'nm' &&
        cfgRef.current.target_copies > 1 &&
        exactRef.current?.nm[String(cfgRef.current.target_copies)];

      const nmData = showNm ? exactRef.current!.nm[String(cfgRef.current.target_copies)] : null;
      const maxBins = nmData ? nmData.pmf.length : sess.maxBins;
      const binW = plotW / maxBins;
      const isCdf = viewKindRef.current === 'cdf';

      // Determine Y scale
      let maxY = isCdf ? 1.0 : 0.04;
      if (!isCdf) {
        const refPmf = nmData ? nmData.pmf : sess.exactPmf;
        for (let i = 0; i < refPmf.length; i++) {
          if (refPmf[i] > maxY) maxY = refPmf[i];
        }
        if (!nmData && sess.cycleCount > 0) {
          const invM = 1 / sess.cycleCount;
          for (let b = 1; b <= sess.maxBins; b++) {
            const dens = (sess.histWon[b] + sess.histGuaranteed[b] + sess.histCR[b]) * invM;
            if (dens > maxY) maxY = dens;
          }
        }
        maxY *= 1.15;
      }

      const xOfBin = (b: number) => padL + ((b - 1) / maxBins) * plotW;
      const yOfVal = (v: number) => padT + plotH * (1 - Math.min(1.0, v / maxY));

      // Grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let step = 0; step <= 4; step++) {
        const val = (maxY * step) / 4;
        const yy = yOfVal(val);
        ctx.beginPath();
        ctx.moveTo(padL, yy);
        ctx.lineTo(padL + plotW, yy);
        ctx.stroke();
        ctx.fillText(isCdf ? `${(val * 100).toFixed(0)}%` : `${(val * 100).toFixed(1)}%`, padL - 6, yy);
      }

      // X ticks
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const xStep = maxBins <= 180 ? 30 : Math.ceil(maxBins / 6 / 30) * 30;
      for (let b = 0; b <= maxBins; b += xStep) {
        const label = b === 0 ? 1 : b;
        const xx = padL + ((label - 0.5) / maxBins) * plotW;
        ctx.fillText(String(label), xx, padT + plotH + 6);
      }

      // Empirical Histogram (shown when viewing N_1)
      if (!nmData && sess.cycleCount > 0) {
        const invM = 1 / sess.cycleCount;
        if (!isCdf) {
          for (let b = 1; b <= sess.maxBins; b++) {
            const cWon = sess.histWon[b] * invM;
            const cGuar = sess.histGuaranteed[b] * invM;
            const cCr = sess.histCR[b] * invM;
            const total = cWon + cGuar + cCr;
            if (total <= 0) continue;

            const xx = xOfBin(b);
            const bw = Math.max(1.2, binW - 0.3);

            let curBaseY = padT + plotH;
            if (cWon > 0) {
              const hWon = (cWon / maxY) * plotH;
              ctx.fillStyle = 'rgba(34, 211, 238, 0.82)';
              ctx.fillRect(xx, curBaseY - hWon, bw, hWon);
              curBaseY -= hWon;
            }
            if (cGuar > 0) {
              const hGuar = (cGuar / maxY) * plotH;
              ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
              ctx.fillRect(xx, curBaseY - hGuar, bw, hGuar);
              curBaseY -= hGuar;
            }
            if (cCr > 0) {
              const hCr = (cCr / maxY) * plotH;
              ctx.fillStyle = 'rgba(232, 121, 249, 0.9)';
              ctx.fillRect(xx, curBaseY - hCr, bw, hCr);
            }
          }
        } else {
          // Empirical CDF step line
          ctx.beginPath();
          let cum = 0;
          for (let b = 1; b <= sess.maxBins; b++) {
            cum += (sess.histWon[b] + sess.histGuaranteed[b] + sess.histCR[b]) * invM;
            const xx = xOfBin(b) + binW * 0.5;
            const yy = yOfVal(cum);
            if (b === 1) ctx.moveTo(xx, yy);
            else ctx.lineTo(xx, yy);
          }
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }

      // Drain pending drops into animated falling particles (PMF + N_1 only)
      if (!nmData && !isCdf) {
        while (sess.pendingDrops.length > 0) {
          const drop = sess.pendingDrops.shift()!;
          if (particlesRef.current.length < 300) {
            particlesRef.current.push({
              bin: drop.bin,
              yFrac: 0.0,
              vy: 0.055 + Math.random() * 0.03,
              color: tagColor(drop.tag),
            });
          }
        }
        const alive: FallingParticle[] = [];
        for (const p of particlesRef.current) {
          p.yFrac += p.vy;
          p.vy += 0.008;
          const totalDens =
            sess.cycleCount > 0
              ? (sess.histWon[p.bin] + sess.histGuaranteed[p.bin] + sess.histCR[p.bin]) / sess.cycleCount
              : 0;
          const targetY = yOfVal(totalDens);
          const curY = padT + p.yFrac * (targetY - padT);
          if (p.yFrac < 1.0) {
            const px = xOfBin(p.bin) + binW * 0.5;
            ctx.beginPath();
            ctx.arc(px, curY, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.fill();
            alive.push(p);
          }
        }
        particlesRef.current = alive;
      } else {
        sess.pendingDrops.length = 0;
        particlesRef.current.length = 0;
      }

      // Exact Analytical Curve Overlay (crisp dashed line)
      const curveArr = nmData
        ? isCdf
          ? nmData.cdf
          : nmData.pmf
        : isCdf
        ? sess.exactCdf
        : sess.exactPmf;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < curveArr.length; i++) {
        const xx = xOfBin(i + 1) + binW * 0.5;
        const yy = yOfVal(curveArr[i]);
        if (i === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    };

    const drawSparkline = (canvas: HTMLCanvasElement, sess: SimulationSession) => {
      const info = setupCanvas(canvas);
      if (!info) return;
      const { ctx, w, h } = info;
      ctx.clearRect(0, 0, w, h);

      const log = sess.convergenceLog;
      if (log.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '10px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tRef.current('dist.sparkEmpty'), w / 2, h / 2);
        return;
      }

      const pad = 8;
      const pw = w - pad * 2;
      const ph = h - pad * 2;
      const minLogM = Math.log10(log[0].sample_size_M);
      const maxLogM = Math.max(minLogM + 0.5, Math.log10(log[log.length - 1].sample_size_M));
      let maxKs = 0.05;
      for (const r of log) {
        if (r.ks_statistic > maxKs) maxKs = r.ks_statistic;
      }

      ctx.beginPath();
      for (let i = 0; i < log.length; i++) {
        const r = log[i];
        const x = pad + ((Math.log10(r.sample_size_M) - minLogM) / (maxLogM - minLogM)) * pw;
        const y = pad + ph * (1 - r.ks_statistic / maxKs);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.75;
      ctx.stroke();
    };

    const frame = () => {
      const sess = sessionRef.current;
      if (mainCanvasRef.current) drawMain(mainCanvasRef.current, sess);
      if (sparkCanvasRef.current) drawSparkline(sparkCanvasRef.current, sess);
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [sessionRef, t]);

  const sess = sessionRef.current;
  const metrics = sess.computeCurrentMetrics();
  const hasNm = Boolean(config.target_copies > 1 && exactBundle?.nm[String(config.target_copies)]);
  const activeNm = hasNm && overlayMode === 'nm' ? exactBundle!.nm[String(config.target_copies)] : null;
  void tick;

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            {t('dist.title', {
              target: activeNm
                ? t('dist.targetNm', { m: config.target_copies })
                : t('dist.targetN1'),
            })}
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 mt-0.5">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-cyan-400" /> {t('dist.legend.won')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-amber-400" /> {t('dist.legend.guaranteed')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-fuchsia-400" /> {t('dist.legend.cr')}
            </span>
            <span className="inline-flex items-center gap-1 text-slate-200">
              <span className="w-3 border-t-2 border-dashed border-slate-100" /> {t('dist.legend.exact')}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {config.target_copies > 1 && (
            <div className="inline-flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                onClick={() => setOverlayMode('n1')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  overlayMode === 'n1' ? 'bg-slate-700 text-slate-100' : 'text-slate-400'
                }`}
              >
                {t('dist.overlayN1')}
              </button>
              <button
                onClick={() => setOverlayMode('nm')}
                disabled={!hasNm}
                className={`px-2 py-0.5 rounded cursor-pointer disabled:opacity-40 ${
                  overlayMode === 'nm' ? 'bg-slate-700 text-slate-100' : 'text-slate-400'
                }`}
              >
                {t('dist.overlayNm', { m: config.target_copies })}
              </button>
            </div>
          )}

          <div className="inline-flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            <button
              onClick={() => setViewKind('pmf')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                viewKind === 'pmf' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'
              }`}
            >
              {t('dist.pmf')}
            </button>
            <button
              onClick={() => setViewKind('cdf')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                viewKind === 'cdf' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'
              }`}
            >
              {t('dist.cdf')}
            </button>
          </div>
        </div>
      </div>

      {/* Main Histogram Canvas */}
      <div className="relative h-64 w-full rounded-lg border border-slate-800/80 bg-slate-950/70 overflow-hidden">
        <canvas ref={mainCanvasRef} className="w-full h-full block" />
      </div>

      {/* Live Convergence HUD */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{t('dist.samples')}</div>
          <div className="text-base font-mono font-semibold text-slate-100">
            {formatNumber(metrics.sample_size_M)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{t('dist.mean')}</div>
          <div className="text-sm font-mono font-semibold text-cyan-300">
            {metrics.sample_size_M > 0 ? metrics.emp_mean.toFixed(2) : '—'}{' '}
            <span className="text-slate-500">/</span>{' '}
            <span className="text-slate-200">
              {(activeNm ? activeNm.mean : metrics.exact_mean).toFixed(2)}
            </span>
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{t('dist.std')}</div>
          <div className="text-sm font-mono font-semibold text-amber-300">
            {metrics.sample_size_M > 1 ? metrics.emp_std.toFixed(2) : '—'}{' '}
            <span className="text-slate-500">/</span>{' '}
            <span className="text-slate-200">
              {(activeNm ? activeNm.std : metrics.exact_std).toFixed(2)}
            </span>
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{t('dist.ks')}</div>
          <div className="text-base font-mono font-semibold text-emerald-400">
            {metrics.sample_size_M > 0 ? metrics.ks_statistic.toFixed(4) : '—'}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1 flex flex-col">
          <div className="text-[9px] uppercase tracking-wider text-slate-500 px-1.5">
            {t('dist.ksSpark')}
          </div>
          <div className="flex-1 min-h-[34px]">
            <canvas ref={sparkCanvasRef} className="w-full h-full block" />
          </div>
        </div>
      </div>
    </section>
  );
};
