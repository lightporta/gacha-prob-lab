import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createStepperState,
  hazardTable,
  ModelConfig,
  mulberry32,
  PullEvent,
  runCycle,
  stepPull,
  StepperState,
} from '../sim/engine';
import { SimulationSession } from '../sim/session';

export type SpeedMultiplier = 1 | 10 | 100 | 1000;

export interface SimulationControls {
  playing: boolean;
  speed: SpeedMultiplier;
  tick: number;
  stepperRef: React.MutableRefObject<StepperState>;
  sessionRef: React.MutableRefObject<SimulationSession>;
  lastEventRef: React.MutableRefObject<PullEvent | null>;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (s: SpeedMultiplier) => void;
  stepOnePull: () => void;
  stepOneFeatured: () => void;
  reset: () => void;
  instant100k: () => void;
}

export function useSimulationLoop(cfg: ModelConfig, seed = 42): SimulationControls {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeedState] = useState<SpeedMultiplier>(10);
  const [tick, setTick] = useState(0);

  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const playingRef = useRef(playing);
  playingRef.current = playing;

  const speedRef = useRef<SpeedMultiplier>(speed);
  speedRef.current = speed;

  const rngRef = useRef<() => number>(mulberry32(seed));
  const hazardRef = useRef<Float64Array>(hazardTable(cfg));
  const stepperRef = useRef<StepperState>(createStepperState(cfg));
  const sessionRef = useRef<SimulationSession>(new SimulationSession(cfg));
  const lastEventRef = useRef<PullEvent | null>(null);

  const reset = useCallback(() => {
    const curCfg = cfgRef.current;
    rngRef.current = mulberry32(seed);
    hazardRef.current = hazardTable(curCfg);
    stepperRef.current = createStepperState(curCfg);
    sessionRef.current = new SimulationSession(curCfg);
    lastEventRef.current = null;
    setPlaying(false);
    setTick((t) => t + 1);
  }, [seed]);

  // Only the pull chain (hazard + CR kernel + initial state) invalidates the
  // live session. Income, horizon, target copies and desire probability are
  // downstream planning knobs, so dragging those sliders must not wipe the
  // accumulated histogram.
  const pullCfgKey = JSON.stringify({
    mode: cfg.mode,
    cr_variant: cfg.cr_variant,
    cr_trigger_probs: cfg.cr_trigger_probs,
    base_rate: cfg.base_rate,
    soft_pity_start: cfg.soft_pity_start,
    ramp: cfg.ramp,
    hard_pity: cfg.hard_pity,
    initial_k: cfg.initial_k,
    initial_g: cfg.initial_g,
    initial_r: cfg.initial_r,
  });
  useEffect(() => {
    rngRef.current = mulberry32(seed);
    hazardRef.current = hazardTable(cfgRef.current);
    stepperRef.current = createStepperState(cfgRef.current);
    sessionRef.current = new SimulationSession(cfgRef.current);
    lastEventRef.current = null;
    setTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pullCfgKey, seed]);

  const stepOnePull = useCallback(() => {
    const ev = stepPull(stepperRef.current, cfgRef.current, rngRef.current, hazardRef.current);
    lastEventRef.current = ev;
    sessionRef.current.recordPullEvent(ev, true);
    setTick((t) => t + 1);
  }, []);

  const stepOneFeatured = useCallback(() => {
    const st = stepperRef.current;
    const sess = sessionRef.current;
    const hArr = hazardRef.current;
    const curCfg = cfgRef.current;
    const rng = rngRef.current;
    for (let guard = 0; guard < 2 * curCfg.hard_pity + 5; guard++) {
      const ev = stepPull(st, curCfg, rng, hArr);
      lastEventRef.current = ev;
      sess.recordPullEvent(ev, true);
      if (ev.featured) break;
    }
    setTick((t) => t + 1);
  }, []);

  const instant100k = useCallback(() => {
    const curCfg = cfgRef.current;
    const rng = rngRef.current;
    const hArr = hazardRef.current;
    const sess = sessionRef.current;
    // Run 100,000 independent featured cycles from stationary start for fast convergence
    const cycleState = createStepperState(curCfg);
    for (let i = 0; i < 100_000; i++) {
      // Sample stationary r start in CR mode, or chain consecutively
      const ev = runCycle(curCfg, rng, cycleState, hArr);
      sess.recordFeaturedCycle(
        ev.cyclePulls,
        ev.tag!,
        ev.pityAtEvent,
        ev.cycleStartedG,
        ev.cycleStartedR,
        false
      );
      lastEventRef.current = ev;
    }
    setTick((t) => t + 1);
  }, []);

  const play = useCallback(() => setPlaying(true), []);
  const pause = useCallback(() => setPlaying(false), []);
  const togglePlay = useCallback(() => setPlaying((p) => !p), []);
  const setSpeed = useCallback((s: SpeedMultiplier) => {
    speedRef.current = s;
    setSpeedState(s);
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastHudBump = lastTime;
    let accumulator = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (playingRef.current) {
        const pullsPerSec = speedRef.current * 10;
        accumulator += dt * pullsPerSec;
        const stepsToRun = Math.min(Math.floor(accumulator), 500);
        if (stepsToRun > 0) {
          accumulator -= stepsToRun;
          const emitParticle = speedRef.current <= 10;
          const st = stepperRef.current;
          const sess = sessionRef.current;
          const curCfg = cfgRef.current;
          const rng = rngRef.current;
          const hArr = hazardRef.current;
          const frameStart = performance.now();

          for (let i = 0; i < stepsToRun; i++) {
            const ev = stepPull(st, curCfg, rng, hArr);
            lastEventRef.current = ev;
            sess.recordPullEvent(ev, emitParticle);
            if ((i & 31) === 31 && performance.now() - frameStart > 10) {
              break;
            }
          }
        }
        if (now - lastHudBump >= 100) {
          lastHudBump = now;
          setTick((t) => t + 1);
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return {
    playing,
    speed,
    tick,
    stepperRef,
    sessionRef,
    lastEventRef,
    play,
    pause,
    togglePlay,
    setSpeed,
    stepOnePull,
    stepOneFeatured,
    reset,
    instant100k,
  };
}
