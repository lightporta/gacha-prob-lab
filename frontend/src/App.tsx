import React, { useCallback, useEffect, useState } from 'react';
import { ExactBundle, fetchBackendExport, fetchExactBundle } from './api';
import { ControlBar } from './components/ControlBar';
import { DataInspectorModal } from './components/DataInspectorModal';
import { DistributionBuilderCanvas } from './components/DistributionBuilderCanvas';
import { MarkovStateAnimator } from './components/MarkovStateAnimator';
import { ModelExplainer } from './components/ModelExplainer';
import { PatchHorizonAnimator } from './components/PatchHorizonAnimator';
import { useSimulationLoop } from './hooks/useSimulationLoop';
import {
  computeCdf,
  computeFAny,
  computeFFeat,
  consolidatedWinRate,
  DEFAULT_CONFIG,
  effectiveIncome,
  ModelConfig,
  pmfMoments,
  stationaryR,
} from './sim/engine';
import {
  buildConvergenceCsv,
  buildPatchTrajectoriesCsv,
  buildPullCyclesCsv,
  downloadBlob,
} from './sim/session';

export function App(): React.ReactElement {
  const [config, setConfig] = useState<ModelConfig>(DEFAULT_CONFIG);
  const [exactBundle, setExactBundle] = useState<ExactBundle | null>(null);
  const [backendStatus, setBackendStatus] = useState<'online' | 'offline' | 'loading'>('loading');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  const sim = useSimulationLoop(config, 42);

  useEffect(() => {
    const controller = new AbortController();
    setBackendStatus('loading');

    const timer = window.setTimeout(async () => {
      try {
        const data = await fetchExactBundle(config, controller.signal);
        setExactBundle(data);
        setBackendStatus('online');
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setBackendStatus('offline');
      }
    }, 100);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [config]);

  const handleReset = useCallback(() => {
    sim.reset();
    setResetSignal((s) => s + 1);
  }, [sim]);

  const handleOpenTheory = useCallback(() => {
    document.getElementById('model-theory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleExport = useCallback(
    async (
      name:
        | 'exact_distributions.json'
        | 'pull_cycles.csv'
        | 'patch_trajectories.csv'
        | 'convergence_log.csv'
    ) => {
      const sess = sim.sessionRef.current;

      if (name === 'pull_cycles.csv') {
        if (sess.cycleCount > 0) {
          downloadBlob(buildPullCyclesCsv(sess), name, 'text/csv;charset=utf-8');
          return;
        }
        try {
          const blob = await fetchBackendExport(name, config);
          downloadBlob(blob, name, 'text/csv;charset=utf-8');
          return;
        } catch {
          downloadBlob(buildPullCyclesCsv(sess), name, 'text/csv;charset=utf-8');
          return;
        }
      }

      if (name === 'convergence_log.csv') {
        if (sess.cycleCount > 0) {
          downloadBlob(buildConvergenceCsv(sess), name, 'text/csv;charset=utf-8');
          return;
        }
        try {
          const blob = await fetchBackendExport(name, config);
          downloadBlob(blob, name, 'text/csv;charset=utf-8');
          return;
        } catch {
          downloadBlob(buildConvergenceCsv(sess), name, 'text/csv;charset=utf-8');
          return;
        }
      }

      if (name === 'patch_trajectories.csv') {
        try {
          const blob = await fetchBackendExport(name, config);
          downloadBlob(blob, name, 'text/csv;charset=utf-8');
        } catch {
          downloadBlob(buildPatchTrajectoriesCsv(config, 500, 42), name, 'text/csv;charset=utf-8');
        }
        return;
      }

      // exact_distributions.json
      if (exactBundle) {
        downloadBlob(JSON.stringify(exactBundle, null, 2), name, 'application/json');
        return;
      }
      try {
        const blob = await fetchBackendExport(name, config);
        downloadBlob(blob, name, 'application/json');
      } catch {
        const fAny = computeFAny(config);
        const f1 = computeFFeat(config);
        const mAny = pmfMoments(fAny);
        const m1 = pmfMoments(f1);
        const { C, C_eff } = effectiveIncome(config);
        const fallback = {
          n_any: {
            support: Array.from({ length: fAny.length }, (_, i) => i + 1),
            pmf: Array.from(fAny),
            cdf: Array.from(computeCdf(fAny)),
            mean: mAny.mean,
            var: mAny.variance,
            std: mAny.std,
          },
          n1: {
            support: Array.from({ length: f1.length }, (_, i) => i + 1),
            pmf: Array.from(f1),
            cdf: Array.from(computeCdf(f1)),
            mean: m1.mean,
            var: m1.variance,
            std: m1.std,
          },
          meta: {
            C,
            C_eff,
            win_rate: consolidatedWinRate(config),
            mu: m1.mean,
            sigma2: m1.variance,
            stationary_r: stationaryR(config),
            config,
            note: 'Client fallback export (backend offline)',
          },
        };
        downloadBlob(JSON.stringify(fallback, null, 2), name, 'application/json');
      }
    },
    [config, exactBundle, sim.sessionRef]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <ControlBar
        config={config}
        onChangeConfig={setConfig}
        playing={sim.playing}
        speed={sim.speed}
        onTogglePlay={sim.togglePlay}
        onSetSpeed={sim.setSpeed}
        onStepPull={sim.stepOnePull}
        onStepFeatured={sim.stepOneFeatured}
        onReset={handleReset}
        onInstant100k={sim.instant100k}
        onExport={handleExport}
        onOpenInspector={() => setInspectorOpen(true)}
        onOpenTheory={handleOpenTheory}
        backendStatus={backendStatus}
        cycleCount={sim.sessionRef.current.cycleCount}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 flex flex-col gap-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5">
            <MarkovStateAnimator
              config={config}
              stepperRef={sim.stepperRef}
              sessionRef={sim.sessionRef}
              lastEventRef={sim.lastEventRef}
              tick={sim.tick}
            />
          </div>
          <div className="lg:col-span-7">
            <DistributionBuilderCanvas
              config={config}
              exactBundle={exactBundle}
              sessionRef={sim.sessionRef}
              tick={sim.tick}
            />
          </div>
        </div>

        <PatchHorizonAnimator
          config={config}
          exactBundle={exactBundle}
          playing={sim.playing}
          speed={sim.speed}
          resetSignal={resetSignal}
        />

        <ModelExplainer config={config} />
      </main>

      <DataInspectorModal
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        config={config}
        session={sim.sessionRef.current}
        tick={sim.tick}
      />
    </div>
  );
}

export default App;
