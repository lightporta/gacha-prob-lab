import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  computeStateValues,
  consolidatedWinRate,
  ModelConfig,
} from '../sim/engine';
import { SimulationSession } from '../sim/session';
import { useI18n } from '../i18n/I18nProvider';

interface DataInspectorModalProps {
  open: boolean;
  onClose: () => void;
  config: ModelConfig;
  session: SimulationSession;
  tick: number;
}

export const DataInspectorModal: React.FC<DataInspectorModalProps> = ({
  open,
  onClose,
  config,
  session,
  tick,
}) => {
  const { t, formatNumber } = useI18n();
  const [tab, setTab] = useState<'cycles' | 'comparison' | 'state'>('cycles');
  if (!open) return null;

  void tick;
  const rows = session.latestCycleRows(50);
  const metrics = session.computeCurrentMetrics();
  const empQ = session.empiricalQuantiles();
  const m = session.cycleCount;

  const exactWinRate = consolidatedWinRate(config);
  const wonShare = m > 0 ? session.tagCounts[0] / m : 0;
  const guarShare = m > 0 ? session.tagCounts[1] / m : 0;
  const crShare = m > 0 ? session.tagCounts[2] / m : 0;

  const stateData = computeStateValues(config);
  const radianceStates = config.mode === 'capturing_radiance' ? 4 : 1;
  const findValues = (g: number, r: number): number[] =>
    stateData.by_g_r.find((entry) => entry.g === g && entry.r === r)?.values ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[85vh] rounded-xl border border-slate-700 bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-100">{t('inspector.title')}</h3>
            <div className="inline-flex rounded-md bg-slate-950 p-0.5 border border-slate-800 text-xs">
              <button
                onClick={() => setTab('cycles')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  tab === 'cycles' ? 'bg-slate-800 text-cyan-300 font-medium' : 'text-slate-400'
                }`}
              >
                {t('inspector.tabCycles')}
              </button>
              <button
                onClick={() => setTab('comparison')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  tab === 'comparison' ? 'bg-slate-800 text-cyan-300 font-medium' : 'text-slate-400'
                }`}
              >
                {t('inspector.tabComparison')}
              </button>
              <button
                onClick={() => setTab('state')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  tab === 'state' ? 'bg-slate-800 text-cyan-300 font-medium' : 'text-slate-400'
                }`}
              >
                {t('inspector.tabState')}
              </button>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label={t('inspector.close')}
            className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {tab === 'cycles' ? (
            rows.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                {t('inspector.empty')}
              </div>
            ) : (
              <table className="w-full text-left text-xs font-mono border-collapse">
                <thead className="sticky top-0 bg-slate-900 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-2">{t('inspector.cycleId')}</th>
                    <th className="py-2 px-2">{t('inspector.pullsUsed')}</th>
                    <th className="py-2 px-2">{t('inspector.pathTag')}</th>
                    <th className="py-2 px-2">{t('inspector.pityAtWin')}</th>
                    <th className="py-2 px-2">{t('inspector.startedG')}</th>
                    <th className="py-2 px-2">{t('inspector.startedR')}</th>
                    <th className="py-2 px-2">{t('inspector.cumulativePulls')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {rows.map((r) => (
                    <tr key={r.cycle_id} className="hover:bg-slate-800/40">
                      <td className="py-1.5 px-2 text-slate-400">{r.cycle_id}</td>
                      <td className="py-1.5 px-2 font-semibold">{r.pulls_used}</td>
                      <td className="py-1.5 px-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            r.path_tag === 'WON_5050'
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : r.path_tag === 'GUARANTEED_AFTER_LOSS'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-fuchsia-500/20 text-fuchsia-300'
                          }`}
                        >
                          {r.path_tag}
                        </span>
                      </td>
                      <td className="py-1.5 px-2">{r.pity_at_win}</td>
                      <td className="py-1.5 px-2">{r.started_with_g}</td>
                      <td className="py-1.5 px-2">{r.started_with_r}</td>
                      <td className="py-1.5 px-2 text-slate-400">{r.cumulative_pulls}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : tab === 'comparison' ? (
            <div className="flex flex-col gap-4">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3">{t('inspector.metric')}</th>
                    <th className="py-2 px-3 text-right">{t('inspector.exact')}</th>
                    <th className="py-2 px-3 text-right">
                      {t('inspector.empirical', { m: formatNumber(m) })}
                    </th>
                    <th className="py-2 px-3 text-right">{t('inspector.delta')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-slate-200">
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.meanPulls')}</td>
                    <td className="py-2 px-3 text-right">{session.exactMean.toFixed(4)}</td>
                    <td className="py-2 px-3 text-right">{m > 0 ? metrics.emp_mean.toFixed(4) : '—'}</td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 0 ? (metrics.emp_mean - session.exactMean).toFixed(4) : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.stdPulls')}</td>
                    <td className="py-2 px-3 text-right">{session.exactStd.toFixed(4)}</td>
                    <td className="py-2 px-3 text-right">{m > 1 ? metrics.emp_std.toFixed(4) : '—'}</td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 1 ? (metrics.emp_std - session.exactStd).toFixed(4) : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.quantiles')}</td>
                    <td className="py-2 px-3 text-right">
                      {session.exactP10} / {session.exactP50} / {session.exactP90}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {m > 0 ? `${empQ.P10} / ${empQ.P50} / ${empQ.P90}` : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.share')}</td>
                    <td className="py-2 px-3 text-right">{(exactWinRate * 100).toFixed(2)}%</td>
                    <td className="py-2 px-3 text-right">
                      {m > 0 ? `${((wonShare + crShare) * 100).toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 0 ? `${(((wonShare + crShare) - exactWinRate) * 100).toFixed(2)}%` : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.tagBreakdown')}</td>
                    <td className="py-2 px-3 text-right">
                      50.0% / {((1 - exactWinRate) * 100).toFixed(2)}% / {((exactWinRate - 0.5) * 100).toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right">
                      {m > 0
                        ? `${(wonShare * 100).toFixed(2)}% / ${(guarShare * 100).toFixed(2)}% / ${(crShare * 100).toFixed(2)}%`
                        : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.ks')}</td>
                    <td className="py-2 px-3 text-right">0.0000</td>
                    <td className="py-2 px-3 text-right text-emerald-400">
                      {m > 0 ? metrics.ks_statistic.toFixed(5) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">{t('inspector.l1')}</td>
                    <td className="py-2 px-3 text-right">0.0000</td>
                    <td className="py-2 px-3 text-right text-emerald-400">
                      {m > 0 ? metrics.l1_error.toFixed(5) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-xs leading-relaxed text-slate-400">{t('inspector.stateHint')}</p>
              <table className="w-full text-left text-xs border-collapse">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3">{t('inspector.stateR')}</th>
                    <th className="py-2 px-3 text-right">{t('inspector.stateG0')}</th>
                    <th className="py-2 px-3 text-right">{t('inspector.stateG1')}</th>
                    <th className="py-2 px-3 text-right">{t('inspector.stateMax')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-slate-200">
                  {Array.from({ length: radianceStates }, (_, r) => {
                    const fifty = findValues(0, r);
                    const guaranteed = findValues(1, r);
                    const all = [...fifty, ...guaranteed];
                    const max = all.length > 0 ? Math.max(...all) : 0;
                    return (
                      <tr key={r}>
                        <td className="py-2 px-3">{r}</td>
                        <td className="py-2 px-3 text-right">
                          {fifty.length > 0 ? fifty[0].toFixed(3) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {guaranteed.length > 0 ? guaranteed[0].toFixed(3) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-400">{max.toFixed(3)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-[11px] text-slate-500">
                {t('inspector.stateMean')}:{' '}
                <span className="font-mono text-cyan-300">
                  {stateData.cycle_start
                    .map((value, r) => `r=${r}: ${value.toFixed(3)}`)
                    .join('  ·  ')}
                </span>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
