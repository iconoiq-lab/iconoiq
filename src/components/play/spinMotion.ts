/**
 * The motion both Play & Win games share: spin up to a steady speed while the
 * server draws, then brake smoothly so the wheel (degrees) or reel (symbols)
 * stops exactly on the answer. Plain requestAnimationFrame, no library.
 *
 * Braking keeps the speed it had: pos(t) = p0 + d·(1 − (1 − t/T)²) with
 * T = 2d / v starts at speed v and ends at 0 after distance d.
 */
export interface Spin {
  /** Start spinning; `speed` is units per second. */
  start(speed: number): void;
  /**
   * Stop on a target. `pick(pos, speed)` returns where to stop: at least about
   * a second of travel ahead of `pos`, so the brake looks natural.
   */
  stopAt(pick: (pos: number, speed: number) => number, onDone: () => void): void;
  /** Jump straight to a position (reduced motion, or a result shown again). */
  jump(pos: number): void;
  cancel(): void;
}

export function createSpin(onFrame: (pos: number) => void, initial = 0): Spin {
  let pos = initial;
  let speed = 0;
  let target = 0;
  let raf = 0;
  let phase: 'idle' | 'run' | 'brake' = 'idle';
  let last = 0;
  let brake = { p0: 0, d: 0, T: 0, t0: 0 };
  let done: (() => void) | null = null;

  const frame = (now: number) => {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    if (phase === 'run') {
      // Ease up to full speed over about 0.4 s.
      speed = Math.min(target, speed + (target / 0.4) * dt);
      pos += speed * dt;
    } else if (phase === 'brake') {
      const t = Math.min(1, (now - brake.t0) / (brake.T * 1000));
      pos = brake.p0 + brake.d * (1 - (1 - t) * (1 - t));
      if (t >= 1) {
        phase = 'idle';
        raf = 0;
        onFrame(pos);
        const cb = done;
        done = null;
        cb?.();
        return;
      }
    }
    onFrame(pos);
    raf = requestAnimationFrame(frame);
  };

  return {
    start(s) {
      cancelAnimationFrame(raf);
      target = s;
      speed = 0;
      last = 0;
      phase = 'run';
      raf = requestAnimationFrame(frame);
    },
    stopAt(pick, onDone) {
      const v = Math.max(speed, target * 0.5, 1e-3);
      const stop = pick(pos, v);
      const d = Math.max(0, stop - pos);
      brake = { p0: pos, d, T: Math.max(0.6, (2 * d) / v), t0: performance.now() };
      done = onDone;
      phase = 'brake';
      if (!raf) raf = requestAnimationFrame(frame);
    },
    jump(p) {
      cancelAnimationFrame(raf);
      raf = 0;
      phase = 'idle';
      pos = p;
      onFrame(pos);
    },
    cancel() {
      cancelAnimationFrame(raf);
      raf = 0;
      phase = 'idle';
      done = null;
    },
  };
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
