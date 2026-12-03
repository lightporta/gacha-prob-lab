import React, { useMemo } from 'react';
import { ExternalLink, Sparkles } from 'lucide-react';
import {
  computeFAny,
  computeFFeat,
  computeStateValues,
  consolidatedWinRate,
  effectiveIncome,
  featuredShare,
  ModelConfig,
  OFFICIAL,
  OFFICIAL_STREAK_TRIGGER,
  pmfMoments,
  stationaryR,
} from '../sim/engine';
import { theory } from '../i18n/theory';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/messages';

interface ModelExplainerProps {
  config: ModelConfig;
}

const SOURCE_LINKS: { key: MessageKey; urlEn: string; urlZh: string }[] = [
  {
    key: 'explainer.source.official',
    urlEn: 'https://genshin.hoyoverse.com/en/news/detail/125274',
    urlZh: 'https://genshin.hoyoverse.com/zh-tw/news/detail/125274',
  },
  {
    key: 'explainer.source.officialRates',
    urlEn: 'https://gs.hoyoverse.com/static/hk4e-official-gacha-probability-fe/index.html?lang=en-us',
    urlZh: 'https://gs.hoyoverse.com/static/hk4e-official-gacha-probability-fe/index.html?lang=zh-cn',
  },
  {
    key: 'explainer.source.timesaver',
    urlEn: 'https://timesaver.gg/blog/genshin-pity-system-explained',
    urlZh: 'https://timesaver.gg/blog/genshin-pity-system-explained',
  },
  {
    key: 'explainer.source.resin',
    urlEn: 'https://github.com/Remus3/Resin-Compute',
    urlZh: 'https://github.com/Remus3/Resin-Compute',
  },
  {
    key: 'explainer.source.paper',
    urlEn: 'https://doi.org/10.3390/sym18061051',
    urlZh: 'https://doi.org/10.3390/sym18061051',
  },
  {
    key: 'explainer.source.nga',
    urlEn: 'https://ngabbs.com/read.php?tid=42760190',
    urlZh: 'https://ngabbs.com/read.php?tid=42760190',
  },
  {
    key: 'explainer.source.ngaStreak',
    urlEn: 'https://www.hoyolab.com/article/43323269',
    urlZh: 'https://www.hoyolab.com/article/43323269',
  },
];

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match);
}

export const ModelExplainer: React.FC<ModelExplainerProps> = ({ config }) => {
  const { t, lang } = useI18n();

  const metrics = useMemo(() => {
    const fAny = computeFAny(config);
    const f1 = computeFFeat(config);
    const mAny = pmfMoments(fAny);
    const m1 = pmfMoments(f1);
    const winRate = consolidatedWinRate(config);
    const pi = stationaryR(config);
    const share = featuredShare(config);
    const stateValue = computeStateValues(config);
    const { C_eff } = effectiveIncome(config);
    const asymptote = C_eff / m1.mean;
    const counterWin = consolidatedWinRate({
      ...config,
      mode: 'capturing_radiance',
      cr_variant: 'counter_decrement',
      cr_trigger_probs: [0, 0, 0, 1],
    });
    const streakTrigger = OFFICIAL_STREAK_TRIGGER;
    return {
      meanAny: mAny.mean,
      meanN1: m1.mean,
      winRate,
      pi,
      share,
      stateValue,
      asymptote,
      counterWin,
      streakTrigger: streakTrigger ?? 0,
      delta: winRate - OFFICIAL.consolidatedFeaturedRate,
    };
  }, [config]);

  const radianceStates = config.mode === 'capturing_radiance' ? 4 : 1;
  const chart = useMemo(() => {
    const support = metrics.stateValue.support_k;
    const series: { r: number; points: { k: number; v: number }[] }[] = [];
    for (let r = 0; r < radianceStates; r++) {
      const entry = metrics.stateValue.by_g_r.find((item) => item.g === 0 && item.r === r);
      if (!entry) continue;
      const points = support.map((k, i) => ({ k, v: entry.values[i] }));
      series.push({ r, points });
    }
    let maxV = 1;
    for (const s of series) for (const p of s.points) if (p.v > maxV) maxV = p.v;
    return { series, maxV, support };
  }, [metrics.stateValue, radianceStates]);

  const chartW = 680;
  const chartH = 230;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const xOfK = (k: number) => {
    const maxK = Math.max(1, chart.support.length - 1);
    return padL + (k / maxK) * plotW;
  };
  const yOfV = (v: number) => padT + plotH * (1 - v / Math.max(1, chart.maxV * 1.05));

  const seriesColors = ['#22d3ee', '#a855f7', '#e879f9', '#f59e0b'];
  const vars = {
    meanAny: metrics.meanAny.toFixed(2),
    winRate: `${(metrics.winRate * 100).toFixed(3)}%`,
    calibratedPct: `${(metrics.streakTrigger * 100).toFixed(4)}%`,
  };

  const officialCards = [
    {
      label: t('explainer.officialCRBase'),
      value: `${(OFFICIAL.crBaseTrigger * 100).toFixed(3)}%`,
    },
    {
      label: t('explainer.officialCRRate'),
      value: `${(OFFICIAL.consolidatedFeaturedRate * 100).toFixed(3)}%`,
    },
    {
      label: t('explainer.officialSoftPity'),
      value: `${OFFICIAL.softPityStart} / ${OFFICIAL.hardPity}`,
    },
  ];

  return (
    <section
      id="model-theory"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-4 scroll-mt-32"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-slate-100">{t('explainer.title')}</h2>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400 max-w-4xl">
          {t('explainer.subtitle')}
        </p>
      </div>

      {/* Official disclosures + live metrics */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col gap-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            {t('explainer.official')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {officialCards.map((card) => (
              <div key={card.label} className="rounded-md border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-[10px] text-slate-400 leading-tight">{card.label}</div>
                <div className="text-sm font-mono font-semibold text-emerald-300 mt-1">{card.value}</div>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-slate-500 leading-relaxed">{t('explainer.sourceNotice')}</p>
        </div>

        <div className="xl:col-span-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col gap-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            {t('explainer.live')} · {config.mode === 'capturing_radiance' ? config.cr_variant : 'classic_5050'}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {[
              { label: t('explainer.metric.meanAny'), value: metrics.meanAny.toFixed(3), tone: 'text-cyan-300' },
              { label: t('explainer.metric.meanN1'), value: metrics.meanN1.toFixed(3), tone: 'text-sky-300' },
              {
                label: t('explainer.metric.winRate'),
                value: `${(metrics.winRate * 100).toFixed(3)}%`,
                tone: 'text-emerald-300',
              },
              {
                label: t('explainer.metric.featuredShare'),
                value: `${(metrics.share * 100).toFixed(2)}%`,
                tone: 'text-slate-200',
              },
              {
                label: t('explainer.metric.asymptote'),
                value: metrics.asymptote.toFixed(3),
                tone: 'text-amber-300',
              },
              {
                label: t('explainer.metric.officialDelta'),
                value: `${metrics.delta >= 0 ? '+' : ''}${(metrics.delta * 100).toFixed(3)}%`,
                tone: Math.abs(metrics.delta) < 5e-4 ? 'text-emerald-300' : 'text-amber-300',
              },
            ].map((item) => (
              <div key={item.label} className="rounded-md border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-[10px] text-slate-400 leading-tight">{item.label}</div>
                <div className={`text-sm font-mono font-semibold mt-1 ${item.tone}`}>{item.value}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span>
              {t('explainer.metric.stationary')}:{' '}
              <span className="font-mono text-violet-300">
                {metrics.pi.map((value) => value.toFixed(4)).join(' / ')}
              </span>
            </span>
            <span>
              {t('explainer.metric.calibrated')}:{' '}
              <span className="font-mono text-cyan-300">{vars.calibratedPct}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Calibration comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] leading-relaxed text-slate-300">
          <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
            {t('explainer.calibrationTitle')}
          </div>
          <p className="mb-2">
            {fill(t('explainer.calibrationDecrement'), {
              counterWin: `${(metrics.counterWin * 100).toFixed(3)}%`,
            })}
          </p>
          <p>{fill(t('explainer.calibrationStreak'), { p: vars.calibratedPct })}</p>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] leading-relaxed text-slate-400">
          <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
            {t('explainer.calibrationNote')}
          </div>
          <p>
            {t('explainer.metric.valueStart')}:{' '}
            <span className="font-mono text-cyan-300">
              {metrics.stateValue.cycle_start[0]?.toFixed(3) ?? '—'}
            </span>
          </p>
          <p className="mt-1">
            {t('explainer.metric.officialDelta')}:{' '}
            <span className="font-mono text-slate-200">
              {metrics.delta >= 0 ? '+' : ''}
              {(metrics.delta * 100).toFixed(3)}%
            </span>
          </p>
        </div>
      </div>

      {/* State value chart */}
      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">{t('explainer.stateTitle')}</div>
            <div className="text-[10px] text-slate-500">{t('explainer.stateSubtitle')}</div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
            {chart.series.map((s) => (
              <span key={s.r} className="inline-flex items-center gap-1">
                <span
                  className="h-2 w-3 rounded-sm"
                  style={{ backgroundColor: seriesColors[s.r % seriesColors.length] }}
                />
                {t('explainer.stateLegend', { r: s.r })}
              </span>
            ))}
          </div>
        </div>
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="w-full h-auto"
          role="img"
          aria-label={t('explainer.stateTitle')}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padT + plotH * (1 - frac);
            return (
              <g key={frac}>
                <line
                  x1={padL}
                  x2={padL + plotW}
                  y1={y}
                  y2={y}
                  stroke="rgba(148,163,184,0.14)"
                  strokeWidth={1}
                />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-500" fontSize={9}>
                  {(chart.maxV * 1.05 * frac).toFixed(0)}
                </text>
              </g>
            );
          })}
          {chart.series.map((s) => (
            <polyline
              key={s.r}
              fill="none"
              stroke={seriesColors[s.r % seriesColors.length]}
              strokeWidth={2}
              points={s.points.map((p) => `${xOfK(p.k)},${yOfV(p.v)}`).join(' ')}
            />
          ))}
          <text x={padL + plotW / 2} y={chartH - 6} textAnchor="middle" className="fill-slate-500" fontSize={9}>
            {t('explainer.stateAxisK')}
          </text>
          <text x={padL} y={padT - 4} className="fill-slate-500" fontSize={9}>
            {t('explainer.stateAxisV')}
          </text>
        </svg>
      </div>

      {/* Theory sections */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {theory[lang].map((section) => (
          <article
            key={section.id}
            className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 flex flex-col gap-2"
          >
            <h3 className="text-xs font-semibold text-cyan-300">{t(section.titleKey)}</h3>
            {section.paragraphs.map((paragraph, index) => (
              <p key={index} className="text-[11px] leading-relaxed text-slate-300">
                {fill(paragraph, vars)}
              </p>
            ))}
            {section.formulas && (
              <div className="rounded-md bg-slate-950 border border-slate-800/80 p-2 overflow-x-auto">
                {section.formulas.map((formula, index) => (
                  <div
                    key={index}
                    className="whitespace-pre font-mono text-[10px] leading-5 text-lime-300/90"
                  >
                    {formula}
                  </div>
                ))}
              </div>
            )}
            {section.note && (
              <p className="text-[10px] leading-relaxed text-amber-300/80">{t(section.note)}</p>
            )}
          </article>
        ))}
      </div>

      {/* Sources */}
      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
        <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-2">
          {t('explainer.sources')}
        </div>
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
          {SOURCE_LINKS.map((source) => (
            <li key={source.key} className="flex items-start gap-1.5 text-slate-400">
              <ExternalLink className="w-3 h-3 mt-0.5 shrink-0 text-slate-600" />
              <a
                href={lang === 'zh' ? source.urlZh : source.urlEn}
                target="_blank"
                rel="noreferrer"
                className="hover:text-cyan-300 underline-offset-2 hover:underline"
              >
                {t(source.key)}
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[10px] text-slate-600">{t('explainer.disclaimer')}</p>
      </div>
    </section>
  );
};
