/**
 * Web-side bridge: predictive-back events -> AOSP A17 frame functions.
 *
 * Drop this file into your app next to the copied `drop-in/aosp/romSystemModules.ts`
 * and `interpolators.ts`. It does not depend on React; `applyFrame` is the only
 * DOM touch point and can be swapped for any renderer.
 *
 * Frame math (constants verified against BFSU android-17.0.0_r1
 * CrossActivityBackAnimation.kt L666-671: MAX_SCALE 0.85,
 * INITIAL_ENTERING_SCALE 0.95, MAX_SCRIM_ALPHA_DARK/LIGHT 0.8/0.2,
 * SPRING_SCALE 100f):
 *   computePredictiveBackFrame(rawProgress, swipeEdge, width, isDark)
 *   computePredictiveBackPostCommitFrame(startPose, linear, edge, width)
 */

import { PredictiveBack } from 'capacitor-predictive-back';
import type { PredictiveBackEvent } from 'capacitor-predictive-back';
import {
  computePredictiveBackFrame,
  computePredictiveBackPostCommitFrame,
  type PredictiveBackFrame,
} from './drop-in/aosp/romSystemModules';

export interface BridgeOptions {
  /** Element representing the closing (top) page/activity. */
  closing: HTMLElement;
  /** Element representing the entering (behind) page/activity. */
  entering: HTMLElement;
  /** Scrim layer; set backgroundColor to black once. */
  scrim: HTMLElement;
  isDark: () => boolean;
  /**
   * Decision handler installed as window.__HYBRID_BACK__.
   * Return true when the Web layer consumed back (sheet / dialog / router.pop).
   */
  decide: () => boolean;
  /** Optional: override the default DOM frame application. */
  applyFrame?: (frame: PredictiveBackFrame) => void;
  /**
   * Optional: called when the back gesture is handed back to the system.
   * `progressAvailable` is always false — do NOT draw a scale animation here.
   */
  onSystemHandoff?: (behavior: string) => void;
}

const EDGE_MAP: Record<string, 'left' | 'right'> = { left: 'left', right: 'right' };

/** Install everything and return a disposer. Call once after the UI is mounted. */
export async function installPredictiveBackBridge(opts: BridgeOptions): Promise<() => void> {
  const width = () => opts.closing.clientWidth || window.innerWidth || 380;
  const edgeOf = (ev: PredictiveBackEvent): 'left' | 'right' =>
    EDGE_MAP[ev.swipeEdge] ?? 'left';

  let lastFrame: PredictiveBackFrame | null = null;
  let raf = 0;
  let pending: PredictiveBackEvent | null = null;
  let phase: 'idle' | 'dragging' | 'post_commit' = 'idle';

  const apply = (frame: PredictiveBackFrame): void => {
    if (opts.applyFrame) { opts.applyFrame(frame); return; }
    opts.closing.style.transform =
      `translate3d(${frame.closingTranslateX.toFixed(2)}px, 0, 0) scale(${frame.closingScale.toFixed(4)})`;
    opts.closing.style.opacity = String(frame.closingAlpha);
    opts.closing.style.borderRadius = `${frame.closingCornerRadius}px`;
    opts.entering.style.transform =
      `translate3d(${frame.enteringTranslateX.toFixed(2)}px, 0, 0) scale(${frame.enteringScale.toFixed(4)})`;
    opts.scrim.style.opacity = String(frame.scrimAlpha);
  };

  // rAF coalescing: the native channel is Choreographer-driven (~60fps), so
  // one DOM write per frame is enough even if events arrive faster.
  const pump = (): void => {
    raf = 0;
    if (!pending || phase !== 'dragging') return;
    const ev = pending;
    pending = null;
    lastFrame = computePredictiveBackFrame(
      ev.progress, edgeOf(ev), width(), opts.isDark(),
    );
    apply(lastFrame);
  };

  const schedule = (ev: PredictiveBackEvent): void => {
    pending = ev;
    if (!raf) raf = requestAnimationFrame(pump);
  };

  // Boolean decision: this is what the plugin asks at onBackInvoked.
  (window as unknown as { __HYBRID_BACK__: () => boolean }).__HYBRID_BACK__ = opts.decide;

  const cap = await PredictiveBack.isAvailable();
  if (!cap.available) {
    // Plain browser / API<34: the web fallback of the plugin can still be
    // started for pointer-drag preview; boolean back stays with the host.
    await PredictiveBack.start();
  } else {
    await PredictiveBack.start();
  }

  const hStarted = await PredictiveBack.addListener('backStarted', (ev: PredictiveBackEvent) => {
    phase = 'dragging';
    schedule(ev);
  });
  const hProgress = await PredictiveBack.addListener('backProgressed', (ev: PredictiveBackEvent) => {
    if (phase === 'dragging') schedule(ev);
  });
  const hCancel = await PredictiveBack.addListener('backCancelled', () => {
    phase = 'idle';
    pending = null;
    apply(computePredictiveBackFrame(0, 'left', width(), opts.isDark()));
  });
  const hObserver = await PredictiveBack.addListener('systemNavigationObserved', () => {
    // Read-only: the system is handling back navigation. No progress arrives.
  });
  const hHandoff = await PredictiveBack.addListener('systemBackHandoff', (ev: { behavior: string }) => {
    phase = 'idle';
    opts.onSystemHandoff?.(ev.behavior);
  });
  const hInvoke = await PredictiveBack.addListener('backInvoked', () => {
    phase = 'post_commit';
    const start = lastFrame ?? computePredictiveBackFrame(0.42, 'left', width(), opts.isDark());
    // Linear post-commit sweep; swap in your spring/fling driver if needed.
    const t0 = performance.now();
    const tick = (now: number): void => {
      const linear = Math.min(1, (now - t0) / 300);
      apply(computePredictiveBackPostCommitFrame(start, linear, 'left', width(), 1));
      if (linear < 1) requestAnimationFrame(tick);
      else phase = 'idle';
    };
    requestAnimationFrame(tick);
  });

  return () => {
    if (raf) cancelAnimationFrame(raf);
    hStarted?.remove?.(); hProgress?.remove?.();
    hCancel?.remove?.(); hInvoke?.remove?.();
    hObserver?.remove?.(); hHandoff?.remove?.();
    void PredictiveBack.stop();
  };
}
