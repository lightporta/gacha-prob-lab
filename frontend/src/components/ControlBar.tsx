import React from 'react';
import {
  Database,
  Download,
  FastForward,
  Languages,
  Pause,
  Play,
  RotateCcw,
  StepForward,
  Zap,
} from 'lucide-react';
import {
  consolidatedWinRate,
  CRVariant,
  ModelConfig,
  OFFICIAL,
  officialCalibratedConfig,
  PRESETS,
  PullMode,
  REBATE_ON,
} from '../sim/engine';
import { SpeedMultiplier } from '../hooks/useSimulationLoop';
import { useI18n } from '../i18n/I18nProvider';
import type { Lang } from '../i18n/messages';

interface ControlBarProps {
  config: ModelConfig;
  onChangeConfig: (next: ModelConfig) => void;
  playing: boolean;
  speed: SpeedMultiplier;
  onTogglePlay: () => void;
  onSetSpeed: (s: SpeedMultiplier) => void;
  onStepPull: () => void;
  onStepFeatured: () => void;
  onReset: () => void;
  onInstant100k: () => void;
  onExport: (
    name: 'exact_distributions.json' | 'pull_cycles.csv' | 'patch_trajectories.csv' | 'convergence_log.csv'
  ) => void;
  onOpenInspector: () => void;
  onOpenTheory: () => void;
  backendStatus: 'online' | 'offline' | 'loading';
  cycleCount: number;
}

const SPEEDS: SpeedMultiplier[] = [1, 10, 100, 1000];

export const ControlBar: React.FC<ControlBarProps> = ({
  config,
  onChangeConfig,
  playing,
  speed,
  onTogglePlay,
  onSetSpeed,
  onStepPull,
  onStepFeatured,
  onReset,
  onInstant100k,
  onExport,
  onOpenInspector,
  onOpenTheory,
  backendStatus,
  cycleCount,
}) => {
  const { t, lang, setLang, formatNumber } = useI18n();

  const update = (patch: Partial<ModelConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const rebateOn = config.starglitter_rebate > 0;
  const fates = (config.primogems_per_version / 160).toFixed(1).replace(/\.0$/, '');
  const fatesEff = (config.primogems_per_version / 160 / (1 - config.starglitter_rebate)).toFixed(1);
  const winRate = consolidatedWinRate(config);
  const officialGap = Math.abs(winRate - OFFICIAL.consolidatedFeaturedRate);
  const nearOfficial = officialGap < 5e-4;

  const modeOptions: { id: PullMode; label: string }[] = [
    { id: 'classic_5050', label: t('control.modeClassic') },
    { id: 'capturing_radiance', label: t('control.modeCR') },
  ];

  const variantOptions: { id: CRVariant; label: string; title: string }[] = [
    {
      id: 'counter_decrement',
      label: t('control.crVariantDecrement'),
      title: t('control.crVariantDecrementTitle'),
    },
    {
      id: 'streak_reset',
      label: t('control.crVariantStreak'),
      title: t('control.crVariantStreakTitle'),
    },
  ];

  const langOptions: { id: Lang; label: string; full: string }[] = [
    { id: 'zh', label: t('app.languageZhShort'), full: t('app.languageZh') },
    { id: 'en', label: t('app.languageEnShort'), full: t('app.languageEn') },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/95 backdrop-blur px-4 py-3 shadow-lg">
      <div className="mx-auto max-w-[1600px] flex flex-col gap-3">
        {/* Top Row: Title, Playback, Speed, Backend Status, Inspector & Exports */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-cyan-500 to-violet-500 flex items-center justify-center text-slate-950 font-bold text-sm shadow">
              GP
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-slate-100">
                {t('app.title')}
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>{t('app.subtitle')}</span>
                <span className="text-slate-600">•</span>
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    backendStatus === 'online'
                      ? 'text-emerald-400'
                      : backendStatus === 'loading'
                      ? 'text-amber-400'
                      : 'text-rose-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      backendStatus === 'online'
                        ? 'bg-emerald-400'
                        : backendStatus === 'loading'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-rose-400'
                    }`}
                  />
                  {backendStatus === 'online'
                    ? t('app.backend.online')
                    : backendStatus === 'loading'
                    ? t('app.backend.loading')
                    : t('app.backend.offline')}
                </span>
              </div>
            </div>
          </div>

          {/* Playback Controls */}
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-900/90 border border-slate-800 rounded-lg p-1">
            <button
              onClick={onTogglePlay}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                playing
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {playing ? t('control.pause') : t('control.play')}
            </button>

            <button
              onClick={onStepPull}
              title={t('control.stepPullTitle')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-200 hover:bg-slate-800 transition cursor-pointer"
            >
              <StepForward className="w-3.5 h-3.5 text-cyan-400" />
              {t('control.stepPull')}
            </button>

            <button
              onClick={onStepFeatured}
              title={t('control.stepFeaturedTitle')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-200 hover:bg-slate-800 transition cursor-pointer"
            >
              <FastForward className="w-3.5 h-3.5 text-amber-400" />
              {t('control.stepFeatured')}
            </button>

            <button
              onClick={onReset}
              title={t('control.resetTitle')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:bg-slate-800 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('control.reset')}
            </button>

            <div className="h-4 w-px bg-slate-800 mx-0.5" />

            <div className="flex items-center gap-0.5">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  onClick={() => onSetSpeed(s)}
                  className={`px-2 py-1 rounded text-[11px] font-mono transition cursor-pointer ${
                    speed === s
                      ? 'bg-slate-700 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  {formatNumber(s)}x
                </button>
              ))}
            </div>

            <button
              onClick={onInstant100k}
              title={t('control.instant100kTitle')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-violet-500/20 text-violet-300 border border-violet-500/40 hover:bg-violet-500/30 transition cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              {t('control.instant100k')}
            </button>
          </div>

          {/* Language, Theory, Inspector & Exports */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label={t('app.language')}
              className="inline-flex items-center gap-0.5 rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]"
            >
              <Languages className="w-3.5 h-3.5 text-slate-500 mx-1" />
              {langOptions.map((option) => (
                <button
                  key={option.id}
                  onClick={() => setLang(option.id)}
                  aria-pressed={lang === option.id}
                  title={option.full}
                  className={`px-2 py-0.5 rounded font-medium transition cursor-pointer ${
                    lang === option.id
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <button
              onClick={onOpenTheory}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700 transition cursor-pointer"
            >
              <span aria-hidden="true">∑</span>
              {t('app.theory')}
            </button>

            <button
              onClick={onOpenInspector}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700 transition cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-cyan-400" />
              {t('control.inspector', { count: formatNumber(cycleCount) })}
            </button>

            <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-md px-1.5 py-1 text-[11px]">
              <Download className="w-3 h-3 text-slate-400 mr-0.5" />
              <button
                onClick={() => onExport('exact_distributions.json')}
                className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title={t('control.exportExactTitle')}
              >
                {t('control.exportExact')}
              </button>
              <button
                onClick={() => onExport('pull_cycles.csv')}
                className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title={t('control.exportCyclesTitle')}
              >
                {t('control.exportCycles')}
              </button>
              <button
                onClick={() => onExport('patch_trajectories.csv')}
                className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title={t('control.exportPatchesTitle')}
              >
                {t('control.exportPatches')}
              </button>
              <button
                onClick={() => onExport('convergence_log.csv')}
                className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                title={t('control.exportConvergenceTitle')}
              >
                {t('control.exportConvergence')}
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Row: Model Parameters */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs bg-slate-900/60 border border-slate-800/80 rounded-lg px-3 py-2">
          {/* Mode Toggle */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">{t('control.mode')}:</span>
            <div className="inline-flex rounded-md bg-slate-950 p-0.5 border border-slate-800">
              {modeOptions.map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => update({ mode: opt.id })}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                    config.mode === opt.id
                      ? opt.id === 'capturing_radiance'
                        ? 'bg-violet-500/25 text-violet-200 border border-violet-500/40'
                        : 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {config.mode === 'capturing_radiance' && (
              <span
                title={t('control.winRateTitle')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                  nearOfficial
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                }`}
              >
                {t('control.winRate', { rate: `${(winRate * 100).toFixed(2)}%` })}
              </span>
            )}
          </div>

          {/* Capturing Radiance variant + official calibration */}
          {config.mode === 'capturing_radiance' && (
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">{t('control.crVariant')}:</span>
              <div className="inline-flex rounded-md bg-slate-950 p-0.5 border border-slate-800">
                {variantOptions.map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => update({ cr_variant: opt.id })}
                    title={opt.title}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                      config.cr_variant === opt.id
                        ? 'bg-violet-500/25 text-violet-200 border border-violet-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => onChangeConfig(officialCalibratedConfig(config))}
                title={t('control.calibrateTitle')}
                className="px-2 py-1 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 transition cursor-pointer"
              >
                {t('control.calibrate')}
              </button>
            </div>
          )}

          {/* Primogems / Patch + Presets */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              {t('control.primogems')}:{' '}
              <span className="font-mono text-slate-100 font-semibold">
                {formatNumber(config.primogems_per_version)}
              </span>{' '}
              <span className="text-slate-500">
                (
                {rebateOn
                  ? t('control.fatesAfterRebate', { base: fates, eff: fatesEff })
                  : `${fates} ${t('control.fates')}`}
                )
              </span>
            </span>
            <input
              type="range"
              min={1600}
              max={32000}
              step={160}
              value={config.primogems_per_version}
              onChange={(e) => update({ primogems_per_version: Number(e.target.value) })}
              className="w-28 accent-cyan-400 cursor-pointer"
            />
            <div className="flex items-center gap-1">
              {(
                [
                  { key: 'f2p', label: t('control.presetF2p'), val: PRESETS.f2p },
                  { key: 'welkin', label: t('control.presetWelkin'), val: PRESETS.welkin },
                  { key: 'welkin_bp', label: t('control.presetWelkinBp'), val: PRESETS.welkin_bp },
                ] as const
              ).map((p) => (
                <button
                  key={p.key}
                  onClick={() => update({ primogems_per_version: p.val })}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium border cursor-pointer ${
                    config.primogems_per_version === p.val
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Horizon T */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              {t('control.horizon')}: <span className="font-mono text-slate-100">{config.horizon_T}</span>
            </span>
            <input
              type="range"
              min={1}
              max={30}
              step={1}
              value={config.horizon_T}
              onChange={(e) => update({ horizon_T: Number(e.target.value) })}
              className="w-20 accent-cyan-400 cursor-pointer"
            />
          </div>

          {/* Target Copies m */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">{t('control.copies')}:</span>
            <select
              value={config.target_copies}
              onChange={(e) => update({ target_copies: Number(e.target.value) })}
              className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-slate-100 cursor-pointer"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((m) => (
                <option key={m} value={m}>
                  {m} (C{m - 1})
                </option>
              ))}
            </select>
          </div>

          {/* Starglitter Rebate */}
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rebateOn}
              onChange={(e) => update({ starglitter_rebate: e.target.checked ? REBATE_ON : 0.0 })}
              className="accent-cyan-400 rounded cursor-pointer"
            />
            <span className="text-slate-300">{t('control.rebate')}</span>
          </label>

          {/* Banner Desire Probability q */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              {t('control.desire')}:{' '}
              <span className="font-mono text-slate-100">
                {config.banner_desire_prob.toFixed(2)}
              </span>
            </span>
            <input
              type="range"
              min={0.05}
              max={1.0}
              step={0.05}
              value={config.banner_desire_prob}
              onChange={(e) => update({ banner_desire_prob: Number(e.target.value) })}
              className="w-20 accent-amber-400 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </header>
  );
};
