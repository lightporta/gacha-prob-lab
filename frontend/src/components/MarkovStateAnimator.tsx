import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeStateValues,
  hazard,
  ModelConfig,
  PathTag,
  PullEvent,
  StepperState,
} from '../sim/engine';
import { SimulationSession, TickerItem } from '../sim/session';
import { useI18n } from '../i18n/I18nProvider';

interface MarkovStateAnimatorProps {
  config: ModelConfig;
  stepperRef: React.MutableRefObject<StepperState>;
  sessionRef: React.MutableRefObject<SimulationSession>;
  lastEventRef: React.MutableRefObject<PullEvent | null>;
  tick: number;
}

const SANS = 'Inter, "PingFang SC", "Microsoft YaHei", ui-sans-serif, sans-serif';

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

export const MarkovStateAnimator: React.FC<MarkovStateAnimatorProps> = ({
  config,
  stepperRef,
  sessionRef,
  lastEventRef,
  tick,
}) => {
  const { t, formatNumber } = useI18n();
  void tick;
  const [logScale, setLogScale] = useState(false);
  const hazardCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const logScaleRef = useRef(logScale);
  logScaleRef.current = logScale;
  const cfgRef = useRef(config);
  cfgRef.current = config;
  const tRef = useRef(t);
  tRef.current = t;

  // Animation state kept outside React
  const animRef = useRef({
    displayN: 1,
    lastSeenPull: -1,
    flashKind: 'none' as 'none' | 'pull' | 'won' | 'lost' | 'guar' | 'cr',
    flashAlpha: 0,
    coinAngle: 0,
  });

  useEffect(() => {
    let rafId = 0;

    const drawHazard = (canvas: HTMLCanvasElement, cfg: ModelConfig, displayN: number, curK: number, flashAlpha: number, flashKind: string) => {
      const info = setupCanvas(canvas);
      if (!info) return;
      const { ctx, w, h } = info;
      const tr = tRef.current;
      ctx.clearRect(0, 0, w, h);

      const padL = 40;
      const padR = 14;
      const padT = 18;
      const padB = 24;
      const plotW = Math.max(10, w - padL - padR);
      const plotH = Math.max(10, h - padT - padB);

      const xOf = (n: number) => padL + ((n - 1) / (cfg.hard_pity - 1)) * plotW;
      const yOf = (rate: number) => {
        if (!logScaleRef.current) {
          return padT + plotH * (1 - rate);
        }
        const minLog = Math.log10(0.004);
        const maxLog = 0; // log10(1)
        const v = Math.log10(Math.max(0.004, rate));
        const frac = (v - minLog) / (maxLog - minLog);
        return padT + plotH * (1 - frac);
      };

      // Zones
      const xSoft = xOf(cfg.soft_pity_start);
      const xHard = xOf(cfg.hard_pity);

      ctx.fillStyle = 'rgba(34, 211, 238, 0.05)';
      ctx.fillRect(padL, padT, xSoft - padL, plotH);

      ctx.fillStyle = 'rgba(245, 158, 11, 0.09)';
      ctx.fillRect(xSoft, padT, xHard - xSoft, plotH);

      // 100% wall
      ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
      ctx.fillRect(xHard - 2, padT, 4, plotH);

      // Grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      const yTicks = logScaleRef.current ? [0.006, 0.05, 0.25, 1.0] : [0, 0.25, 0.5, 0.75, 1.0];
      for (const yt of yTicks) {
        const yy = yOf(yt);
        ctx.beginPath();
        ctx.moveTo(padL, yy);
        ctx.lineTo(padL + plotW, yy);
        ctx.stroke();
        const label = yt < 0.01 ? `${(yt * 100).toFixed(1)}%` : `${Math.round(yt * 100)}%`;
        ctx.fillText(label, padL - 5, yy);
      }

      // X axis labels
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const xt of [1, 25, 50, cfg.soft_pity_start, cfg.hard_pity]) {
        const xx = xOf(xt);
        ctx.fillText(String(xt), xx, padT + plotH + 6);
      }

      // Zone labels
      ctx.font = `10px ${SANS}`;
      ctx.fillStyle = 'rgba(103, 232, 249, 0.75)';
      ctx.textAlign = 'left';
      ctx.fillText(tr('markov.canvas.baseZone'), padL + 6, padT + 6);

      ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.textAlign = 'right';
      ctx.fillText(tr('markov.canvas.softRamp'), xHard - 8, padT + 6);

      // Hazard curve
      ctx.beginPath();
      for (let n = 1; n <= cfg.hard_pity; n++) {
        const xx = xOf(n);
        const yy = yOf(hazard(n, cfg));
        if (n === 1) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Glowing tracking cursor
      const clampedN = Math.max(1, Math.min(cfg.hard_pity, displayN));
      const cx = xOf(clampedN);
      const rateAtCur = hazard(Math.min(cfg.hard_pity, curK + 1), cfg);
      const cy = yOf(rateAtCur);

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const glowColor =
        flashKind === 'cr' && flashAlpha > 0.1
          ? `rgba(217, 70, 239, ${0.4 + 0.5 * flashAlpha})`
          : flashKind === 'lost' && flashAlpha > 0.1
          ? `rgba(245, 158, 11, ${0.4 + 0.5 * flashAlpha})`
          : 'rgba(34, 211, 238, 0.45)';

      ctx.beginPath();
      ctx.arc(cx, cy, 9 + flashAlpha * 6, 0, Math.PI * 2);
      ctx.fillStyle = glowColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };

    const drawStateDiagram = (
      canvas: HTMLCanvasElement,
      cfg: ModelConfig,
      st: StepperState,
      anim: typeof animRef.current
    ) => {
      const info = setupCanvas(canvas);
      if (!info) return;
      const { ctx, w, h } = info;
      const tr = tRef.current;
      ctx.clearRect(0, 0, w, h);

      const cy = h * 0.52;
      const xK = w * 0.18;
      const xG = w * 0.52;
      const xR = w * 0.83;

      // Connector edges
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
      ctx.beginPath();
      ctx.moveTo(xK + 36, cy);
      ctx.lineTo(xG - 48, cy);
      ctx.moveTo(xG + 48, cy);
      ctx.lineTo(xR - 46, cy);
      ctx.stroke();

      // Flash pulse on edges
      if (anim.flashAlpha > 0.02) {
        const col =
          anim.flashKind === 'cr'
            ? `rgba(217, 70, 239, ${anim.flashAlpha})`
            : anim.flashKind === 'lost' || anim.flashKind === 'guar'
            ? `rgba(245, 158, 11, ${anim.flashAlpha})`
            : anim.flashKind === 'won'
            ? `rgba(34, 211, 238, ${anim.flashAlpha})`
            : `rgba(56, 189, 248, ${anim.flashAlpha * 0.5})`;

        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        if (anim.flashKind === 'pull') {
          ctx.arc(xK, cy - 34, 14, Math.PI * 0.15, Math.PI * 0.85, true);
        } else {
          ctx.moveTo(xK + 36, cy);
          ctx.lineTo(xG - 48, cy);
        }
        ctx.stroke();
      }

      // Node K (Pity Counter)
      const kColor = st.k >= cfg.soft_pity_start ? '#f59e0b' : '#22d3ee';
      ctx.beginPath();
      ctx.roundRect(xK - 36, cy - 28, 72, 56, 10);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = anim.flashAlpha > 0.15 && anim.flashKind === 'pull' ? '#38bdf8' : kColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = `10px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(tr('markov.canvas.pity'), xK, cy - 12);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 18px ui-monospace, monospace';
      ctx.fillText(`${st.k}/${cfg.hard_pity}`, xK, cy + 12);

      // Node G (50/50 or Guarantee + coin flip ring)
      const gBorder = st.g === 1 ? '#f59e0b' : '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(xG - 48, cy - 28, 96, 56, 10);
      ctx.fillStyle = st.g === 1 ? 'rgba(245, 158, 11, 0.12)' : '#0f172a';
      ctx.fill();
      ctx.strokeStyle =
        anim.flashAlpha > 0.15 && (anim.flashKind === 'won' || anim.flashKind === 'lost' || anim.flashKind === 'guar')
          ? '#fde047'
          : gBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = `10px ${SANS}`;
      ctx.fillText(tr('markov.canvas.state'), xG, cy - 12);
      ctx.fillStyle = st.g === 1 ? '#fbbf24' : '#67e8f9';
      ctx.font = `bold 12px ${SANS}`;
      ctx.fillText(st.g === 1 ? tr('markov.canvas.guaranteed') : tr('markov.canvas.fifty'), xG, cy + 10);

      // Animated coin flip indicator on 50/50 events
      if (anim.flashAlpha > 0.05 && (anim.flashKind === 'won' || anim.flashKind === 'lost' || anim.flashKind === 'cr')) {
        const scaleX = Math.cos(anim.coinAngle);
        ctx.save();
        ctx.translate(xG, cy - 38);
        ctx.scale(Math.max(0.15, Math.abs(scaleX)), 1);
        ctx.beginPath();
        ctx.arc(0, 0, 8, 0, Math.PI * 2);
        ctx.fillStyle =
          anim.flashKind === 'cr' ? '#d946ef' : anim.flashKind === 'won' ? '#22d3ee' : '#f59e0b';
        ctx.fill();
        ctx.restore();
      }

      // Node R (Capturing Radiance Pips 0..3)
      const isCR = cfg.mode === 'capturing_radiance';
      ctx.beginPath();
      ctx.roundRect(xR - 46, cy - 28, 92, 56, 10);
      ctx.fillStyle = isCR ? '#0f172a' : 'rgba(15, 23, 42, 0.45)';
      ctx.fill();
      ctx.strokeStyle =
        isCR && anim.flashAlpha > 0.15 && anim.flashKind === 'cr'
          ? '#e879f9'
          : isCR
          ? '#a855f7'
          : '#334155';
      ctx.lineWidth = isCR ? 2 : 1;
      ctx.stroke();

      ctx.fillStyle = isCR ? '#c084fc' : '#64748b';
      ctx.font = `10px ${SANS}`;
      ctx.fillText(
        isCR ? tr('markov.canvas.radiance', { r: st.r }) : tr('markov.canvas.crOff'),
        xR,
        cy - 12
      );

      // 4 Pips for r = 0..3
      for (let i = 0; i < 4; i++) {
        const px = xR - 27 + i * 18;
        const py = cy + 10;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        const active = isCR && i <= st.r;
        ctx.fillStyle = active ? (st.r === 3 ? '#e879f9' : '#a855f7') : '#1e293b';
        ctx.fill();
        ctx.strokeStyle = isCR ? '#7e22ce' : '#334155';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Rescue flash label
      if (anim.flashAlpha > 0.1 && anim.flashKind === 'cr') {
        ctx.fillStyle = `rgba(232, 121, 249, ${anim.flashAlpha})`;
        ctx.font = `bold 11px ${SANS}`;
        ctx.fillText(tr('markov.canvas.crRescue'), xR, cy - 36);
      }
    };

    const frame = () => {
      const st = stepperRef.current;
      const cfg = cfgRef.current;
      const anim = animRef.current;
      const ev = lastEventRef.current;

      if (ev && ev.pullIndex !== anim.lastSeenPull) {
        anim.lastSeenPull = ev.pullIndex;
        if (!ev.fiveStar) {
          anim.flashKind = 'pull';
          anim.flashAlpha = 0.65;
        } else if (ev.tag === 'CAPTURING_RADIANCE') {
          anim.flashKind = 'cr';
          anim.flashAlpha = 1.0;
          anim.coinAngle = 0;
        } else if (ev.tag === 'WON_5050') {
          anim.flashKind = 'won';
          anim.flashAlpha = 1.0;
          anim.coinAngle = 0;
        } else if (ev.tag === 'LOST_5050') {
          anim.flashKind = 'lost';
          anim.flashAlpha = 1.0;
          anim.coinAngle = 0;
        } else if (ev.tag === 'GUARANTEED_AFTER_LOSS') {
          anim.flashKind = 'guar';
          anim.flashAlpha = 1.0;
        }
      }

      const targetN = st.k + 1;
      anim.displayN += (targetN - anim.displayN) * 0.35;
      anim.flashAlpha *= 0.88;
      anim.coinAngle += 0.45;

      if (hazardCanvasRef.current) {
        drawHazard(hazardCanvasRef.current, cfg, anim.displayN, st.k, anim.flashAlpha, anim.flashKind);
      }
      if (stateCanvasRef.current) {
        drawStateDiagram(stateCanvasRef.current, cfg, st, anim);
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [stepperRef, lastEventRef, t]);

  const st = stepperRef.current;
  const ticker: TickerItem[] = sessionRef.current.ticker;
  const curRate = (hazard(Math.min(config.hard_pity, st.k + 1), config) * 100).toFixed(2);

  const stateValues = useMemo(() => computeStateValues(config), [config]);
  const currentValueEntry = stateValues.by_g_r.find(
    (entry) => entry.g === st.g && entry.r === (config.mode === 'capturing_radiance' ? st.r : 0)
  );
  const currentValue = currentValueEntry?.values[Math.min(st.k, currentValueEntry.values.length - 1)];

  const tagLabel = (tag: PathTag): string => {
    if (tag === 'WON_5050') return t('markov.tag.won');
    if (tag === 'GUARANTEED_AFTER_LOSS') return t('markov.tag.guaranteed');
    if (tag === 'CAPTURING_RADIANCE') return t('markov.tag.cr');
    return t('markov.tag.lost');
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{t('markov.title')}</h2>
          <p className="text-[11px] text-slate-400">
            {t('markov.headline', {
              pulls: formatNumber(st.pullIndex),
              k: st.k + 1,
              rate: curRate,
            })}
          </p>
          <p
            className="text-[11px] text-slate-500"
            title={t('markov.stateValueTooltip')}
          >
            {t('markov.stateValue', {
              value: currentValue !== undefined ? currentValue.toFixed(2) : '—',
            })}
          </p>
        </div>
        <button
          onClick={() => setLogScale((v) => !v)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-[11px] font-mono text-slate-300 hover:bg-slate-800 cursor-pointer"
        >
          {logScale ? t('markov.scaleLog') : t('markov.scaleLinear')}
        </button>
      </div>

      {/* Hazard Curve Canvas */}
      <div className="relative h-44 w-full rounded-lg border border-slate-800/80 bg-slate-950/70 overflow-hidden">
        <canvas ref={hazardCanvasRef} className="w-full h-full block" />
      </div>

      {/* State Diagram Canvas */}
      <div className="relative h-28 w-full rounded-lg border border-slate-800/80 bg-slate-950/70 overflow-hidden">
        <canvas ref={stateCanvasRef} className="w-full h-full block" />
      </div>

      {/* Live 5-Star Event Ticker */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span className="font-medium">{t('markov.ticker')}</span>
          <span className="font-mono">{t('markov.cyclePulls', { n: st.cyclePulls })}</span>
        </div>
        <div className="h-32 overflow-y-auto rounded-lg border border-slate-800/80 bg-slate-950/80 divide-y divide-slate-800/60 text-[11px]">
          {ticker.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500 text-center px-3">
              {t('markov.empty')}
            </div>
          ) : (
            ticker.map((item) => (
              <div key={item.id} className="flex items-center justify-between px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-500">#{item.pullIndex}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-medium text-[10px] ${
                      item.tag === 'WON_5050'
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : item.tag === 'GUARANTEED_AFTER_LOSS'
                        ? 'bg-amber-500/20 text-amber-300'
                        : item.tag === 'CAPTURING_RADIANCE'
                        ? 'bg-fuchsia-500/20 text-fuchsia-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {tagLabel(item.tag)}
                  </span>
                </div>
                <span className="font-mono text-slate-300">
                  {t('markov.pity', { pity: item.pityAtEvent })}
                  {item.featured ? ` • ${t('markov.cycle', { cycle: item.cyclePulls })}` : ''}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
};
