/**
 * Single-page predictive-back bridge: system progress -> sheet/dialog poses.
 *
 * Drop this file into any Capacitor single-page app (no router stack needed).
 * It is self-contained: it does not import the experimental drop-in frame
 * helpers, only the shipped `capacitor-predictive-back` plugin and its types.
 *
 * Frame constants verified against AOSP android-17.0.0_r1
 * CrossActivityBackAnimation.kt L666-671: MAX_SCALE 0.85,
 * INITIAL_ENTERING_SCALE 0.95, MAX_SCRIM_ALPHA_DARK/LIGHT 0.8/0.2,
 * SPRING_SCALE 100f. The platform already spring-smooths progress, so the
 * web side MUST NOT ease it a second time (C1-MENU-ANIMATION-LANDING.md §三).
 */

import { PredictiveBack } from 'capacitor-predictive-back';
import type { PredictiveBackEvent } from 'capacitor-predictive-back';

export type SinglePageBackTargetId =
  | 'immersiveOverlay'
  | 'dialog'
  | 'bottomSheet'
  | 'sideSheet'
  | 'customTransition';

export interface SinglePageBackTarget {
  id: SinglePageBackTargetId;
  /** In a WebView shell all progress is drawn by the app, never by MDC. */
  progressOwner: 'app';
  /** false means back is consumed without closing (10s dark overlay). */
  interruptible: boolean;
}

/** Explicit target registry, mirroring C1's MENU_ANIMATION_TARGETS but sheet-first. */
export const SHEET_BACK_TARGETS: SinglePageBackTarget[] = [
  { id: 'immersiveOverlay', progressOwner: 'app', interruptible: false },
  { id: 'dialog',           progressOwner: 'app', interruptible: true  },
  { id: 'bottomSheet',      progressOwner: 'app', interruptible: true  },
  { id: 'sideSheet',        progressOwner: 'app', interruptible: true  },
  { id: 'customTransition', progressOwner: 'app', interruptible: true  },
];

export interface SinglePageBackStack {
  sheetOpen: boolean;
  dialogOpen: boolean;
  /** 10-second eyes-closed overlay: back must not dismiss it. */
  immersiveOverlay: boolean;
  routerCanGoBack: boolean;
}

export interface SinglePageBackDecision {
  /** The layer that consumed back, or 'native' when nothing did. */
  consumedBy: SinglePageBackTargetId | 'router' | 'native';
  consumed: boolean;
}

const MAX_SCALE = 0.85;
const INITIAL_ENTERING_SCALE = 0.95;
const MAX_SCRIM_DARK = 0.8;
const MAX_SCRIM_LIGHT = 0.2;
const IMMERSIVE_SCRIM_FACTOR = 0.15;

/**
 * Order: immersive overlay -> dialog -> sheet -> router -> native.
 * The immersive overlay returns true (Web consumes) but closes nothing;
 * returning false there would let the system window animation shrink the
 * Activity and interrupt the micro-break.
 */
export function decideSinglePageBack(
  getStack: () => SinglePageBackStack,
  onCommit?: (d: SinglePageBackDecision) => void,
): () => boolean {
  return () => {
    const s = getStack();
    let d: SinglePageBackDecision;
    if (s.immersiveOverlay) {
      d = { consumedBy: 'immersiveOverlay', consumed: true };
    } else if (s.dialogOpen) {
      d = { consumedBy: 'dialog', consumed: true };
    } else if (s.sheetOpen) {
      d = { consumedBy: 'bottomSheet', consumed: true };
    } else if (s.routerCanGoBack) {
      window.history.back();
      d = { consumedBy: 'router', consumed: true };
    } else {
      d = { consumedBy: 'native', consumed: false };
    }
    if (onCommit) onCommit(d);
    return d.consumed;
  };
}

export interface SheetFrame {
  translateX: number;
  translateY: number;
  scale: number;
  scrimAlpha: number;
  cornerRadius: number;
}

/** Pure math: no easing, no rAF, no platform smoothing duplicated. */
export function applySheetProgress(
  progress: number,
  swipeEdge: 'left' | 'right' | 'none',
  width: number,
  target: SinglePageBackTargetId,
  isDark: boolean,
): SheetFrame {
  const p = Math.min(1, Math.max(0, progress));
  const maxScrim = isDark ? MAX_SCRIM_DARK : MAX_SCRIM_LIGHT;
  const f: SheetFrame = {
    translateX: 0,
    translateY: 0,
    scale: 1 - (1 - MAX_SCALE) * p,
    scrimAlpha: maxScrim * p,
    cornerRadius: 28 * p,
  };
  switch (target) {
    case 'immersiveOverlay':
      f.scrimAlpha = maxScrim * IMMERSIVE_SCRIM_FACTOR * p;
      f.scale = 1;
      f.cornerRadius = 0;
      break;
    case 'bottomSheet':
      f.translateY = width * 0.35 * p;
      f.scale = 1;
      break;
    case 'sideSheet':
      f.translateX = (swipeEdge === 'right' ? -1 : 1) * width * 0.4 * p;
      f.scale = 1;
      break;
    case 'dialog':
      break;
    case 'customTransition':
      f.translateX = width * 0.25 * p;
      break;
  }
  return f;
}

export interface SinglePageBridgeOptions {
  /** Element representing the closing top layer (sheet / dialog / overlay). */
  closing: HTMLElement;
  /** Scrim layer; backgroundColor set to black once by the caller. */
  scrim: HTMLElement;
  isDark: () => boolean;
  /** Current visible top layer. Defaults to 'bottomSheet'. */
  target?: () => SinglePageBackTargetId;
  /** Live stack snapshot for the decision function. */
  stack: () => SinglePageBackStack;
  /** Called on backInvoked with the decision, so the app can close the layer. */
  onCommit?: (d: SinglePageBackDecision) => void;
  /** Optional custom pose application. */
  applyFrame?: (frame: SheetFrame) => void;
  /** progressAvailable is always false during a system handoff: do not draw. */
  onSystemHandoff?: (behavior: string) => void;
}

function resetStyles(opts: SinglePageBridgeOptions): void {
  opts.closing.style.transform = '';
  opts.closing.style.opacity = '';
  opts.closing.style.borderRadius = '';
  opts.scrim.style.opacity = '';
}

/** Install the decision handler + four event listeners; returns a disposer. */
export async function installSinglePageBackBridge(
  opts: SinglePageBridgeOptions,
): Promise<() => Promise<void>> {
  const decide = decideSinglePageBack(opts.stack, opts.onCommit);
  (window as any).__HYBRID_BACK__ = decide;

  const cap = await PredictiveBack.isAvailable();
  if (!cap.available) {
    return async () => {
      delete (window as any).__HYBRID_BACK__;
      resetStyles(opts);
    };
  }
  await PredictiveBack.start();

  let pose: SheetFrame | null = null;
  const targetOf = (): SinglePageBackTargetId => opts.target ? opts.target() : 'bottomSheet';
  const apply = (frame: SheetFrame): void => {
    pose = frame;
    if (opts.applyFrame) { opts.applyFrame(frame); return; }
    opts.closing.style.transform =
      `translate3d(${frame.translateX.toFixed(2)}px, ${frame.translateY.toFixed(2)}px, 0) scale(${frame.scale.toFixed(4)})`;
    opts.closing.style.borderRadius = `${frame.cornerRadius.toFixed(1)}px`;
    opts.scrim.style.opacity = String(frame.scrimAlpha);
  };

  const started = await PredictiveBack.addListener('backStarted', () => {
    apply(applySheetProgress(0, 'none', opts.closing.clientWidth || window.innerWidth,
      targetOf(), opts.isDark()));
  });
  const progressed = await PredictiveBack.addListener('backProgressed', (ev: PredictiveBackEvent) => {
    apply(applySheetProgress(ev.progress, ev.swipeEdge,
      opts.closing.clientWidth || window.innerWidth, targetOf(), opts.isDark()));
  });
  const cancelled = await PredictiveBack.addListener('backCancelled', () => {
    // Spring-back to zero is handled by the system cancelling the gesture;
    // the web layer only clears its pose, never runs a second tween.
    resetStyles(opts);
    pose = null;
  });
  const invoked = await PredictiveBack.addListener('backInvoked', () => {
    decide();
    resetStyles(opts);
    pose = null;
  });
  const handoff = await PredictiveBack.addListener('systemBackHandoff', (ev: any) => {
    resetStyles(opts);
    pose = null;
    if (opts.onSystemHandoff) opts.onSystemHandoff(String(ev?.behavior ?? ''));
  });

  return async () => {
    for (const h of [started, progressed, cancelled, invoked, handoff]) {
      if (h && typeof h.remove === 'function') await h.remove();
    }
    await PredictiveBack.stop();
    delete (window as any).__HYBRID_BACK__;
    resetStyles(opts);
  };
}

/** The entering scale behind a closing layer; A17 initial entering scale. */
export const ENTERING_SCALE = INITIAL_ENTERING_SCALE;
