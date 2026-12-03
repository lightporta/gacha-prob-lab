import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ExactBundle } from '../api';
import { consolidatedWinRate, ModelConfig } from '../sim/engine';
import { SimulationSession } from '../sim/session';

interface DataInspectorModalProps {
  open: boolean;
  onClose: () => void;
  config: ModelConfig;
  exactBundle: ExactBundle | null;
  session: SimulationSession;
  tick: number;
}

export const DataInspectorModal: React.FC<DataInspectorModalProps> = ({
  open,
  onClose,
  config,
  exactBundle,
  session,
  tick,
}) => {
  const [tab, setTab] = useState<'cycles' | 'comparison'>('cycles');
  if (!open) return null;

  void tick;
  const rows = session.latestCycleRows(50);
  const metrics = session.computeCurrentMetrics();
  const empQ = session.empiricalQuantiles();
  const m = session.cycleCount;

  const exactWinRate = exactBundle?.meta?.win_rate ?? consolidatedWinRate(config);
  const wonShare = m > 0 ? session.tagCounts[0] / m : 0;
  const guarShare = m > 0 ? session.tagCounts[1] / m : 0;
  const crShare = m > 0 ? session.tagCounts[2] / m : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[85vh] rounded-xl border border-slate-700 bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-100">Live Data Inspector</h3>
            <div className="inline-flex rounded-md bg-slate-950 p-0.5 border border-slate-800 text-xs">
              <button
                onClick={() => setTab('cycles')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  tab === 'cycles' ? 'bg-slate-800 text-cyan-300 font-medium' : 'text-slate-400'
                }`}
              >
                Latest 50 Pull Cycles
              </button>
              <button
                onClick={() => setTab('comparison')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  tab === 'comparison' ? 'bg-slate-800 text-cyan-300 font-medium' : 'text-slate-400'
                }`}
              >
                Exact vs. Empirical Comparison
              </button>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {tab === 'cycles' ? (
            rows.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                No completed featured 5-star cycles yet. Run the simulation or click Instant 100k.
              </div>
            ) : (
              <table className="w-full text-left text-xs font-mono border-collapse">
                <thead className="sticky top-0 bg-slate-900 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-2">cycle_id</th>
                    <th className="py-2 px-2">pulls_used</th>
                    <th className="py-2 px-2">path_tag</th>
                    <th className="py-2 px-2">pity_at_win</th>
                    <th className="py-2 px-2">started_g</th>
                    <th className="py-2 px-2">started_r</th>
                    <th className="py-2 px-2">cumulative_pulls</th>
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
          ) : (
            <div className="flex flex-col gap-4">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Metric (N₁ Featured Cycle)</th>
                    <th className="py-2 px-3 text-right">Exact Analytical</th>
                    <th className="py-2 px-3 text-right">Empirical (M = {m.toLocaleString()})</th>
                    <th className="py-2 px-3 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-slate-200">
                  <tr>
                    <td className="py-2 px-3 font-sans">Mean Pulls E[N₁]</td>
                    <td className="py-2 px-3 text-right">{session.exactMean.toFixed(4)}</td>
                    <td className="py-2 px-3 text-right">{m > 0 ? metrics.emp_mean.toFixed(4) : '—'}</td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 0 ? (metrics.emp_mean - session.exactMean).toFixed(4) : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">Std Dev σ(N₁)</td>
                    <td className="py-2 px-3 text-right">{session.exactStd.toFixed(4)}</td>
                    <td className="py-2 px-3 text-right">{m > 1 ? metrics.emp_std.toFixed(4) : '—'}</td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 1 ? (metrics.emp_std - session.exactStd).toFixed(4) : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">Quantiles (P10 / P50 / P90)</td>
                    <td className="py-2 px-3 text-right">
                      {session.exactP10} / {session.exactP50} / {session.exactP90}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {m > 0 ? `${empQ.P10} / ${empQ.P50} / ${empQ.P90}` : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">50/50 Direct + CR Share</td>
                    <td className="py-2 px-3 text-right">{(exactWinRate * 100).toFixed(2)}%</td>
                    <td className="py-2 px-3 text-right">
                      {m > 0 ? `${((wonShare + crShare) * 100).toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">
                      {m > 0 ? `${(((wonShare + crShare) - exactWinRate) * 100).toFixed(2)}%` : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">Tag Breakdown (WON / GUAR / CR)</td>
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
                    <td className="py-2 px-3 font-sans">Kolmogorov–Smirnov Distance</td>
                    <td className="py-2 px-3 text-right">0.0000</td>
                    <td className="py-2 px-3 text-right text-emerald-400">
                      {m > 0 ? metrics.ks_statistic.toFixed(5) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans">L₁ Distribution Error</td>
                    <td className="py-2 px-3 text-right">0.0000</td>
                    <td className="py-2 px-3 text-right text-emerald-400">
                      {m > 0 ? metrics.l1_error.toFixed(5) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
