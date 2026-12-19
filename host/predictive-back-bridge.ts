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


/* ============================================================
 * C1 · 预测式返回用于「其它类型菜单动画」的落点（调研报告 §6 / §8）
 * 官方四类入口里，只有 bottom/side sheets、Search 在 MDC 1.10.0+ 有现成动画；
 * 其余菜单必须走「应用自己画动画」分支：用 Progress API 的 progress 自己驱动属性动画。
 * 本文件只登记落点与裁决顺序，不新增监听器、不改变插件行为。
 * ============================================================ */

/** 四类官方入口 + 自定义层；progressOwner=app 表示必须应用自己画动画。 */
export const MENU_ANIMATION_TARGETS = [
  { id: 'bottomSheet',    entry: 'MDC 1.10.0+ Bottom sheet / MaterialBackHandler', progressOwner: 'mdc' },
  { id: 'sideSheet',      entry: 'MDC 1.10.0+ Side sheet (Sheet 接口)',            progressOwner: 'mdc' },
  { id: 'searchView',     entry: 'MDC 1.10.0+ SearchView / MaterialBackHandler',   progressOwner: 'mdc' },
  { id: 'navigationView', entry: 'NavigationView + MaterialBackOrchestrator',      progressOwner: 'app' },
  { id: 'customTransition', entry: 'AndroidX Activity Progress API / OnBackAnimationCallback',
    progressOwner: 'app' },
] as const;

export type MenuAnimationTargetId = typeof MENU_ANIMATION_TARGETS[number]['id'];

/**
 * 多级菜单返回裁决：顶层浮层 → 模态 → 路由栈 → 交还原生。
 * 直接作为 installPredictiveBackBridge 的 opts.decide / window.__HYBRID_BACK__。
 * 硬约束：
 *  ① 系统窗口动画（ShellBackAnimationRegistry）与「progress 交给 JS」二选一；
 *  ② PRIORITY_SYSTEM_NAVIGATION_OBSERVER 只读观察者没有 onBackProgressed；
 *  ③ OnBackAnimationCallback 与 OnBackPressedCallback 争抢同一 dispatcher 的 top callback；
 *  ④ handoffToSystem 期间 progressAvailable=false，禁止网页画缩放层。
 */
export interface MenuBackStack {
  topMenuOpen?: () => boolean;
  closeTopMenu?: () => void;
  dialogOpen?: () => boolean;
  closeDialog?: () => void;
  canGoBack?: () => boolean;
  goBack?: () => void;
}

export function decideMenuBack(stack: MenuBackStack): () => boolean {
  return () => {
    if (stack.topMenuOpen?.()) { stack.closeTopMenu?.(); return true; }
    if (stack.dialogOpen?.())  { stack.closeDialog?.();  return true; }
    if (stack.canGoBack?.())   { stack.goBack?.();       return true; }
    return false;   // 网页栈已空：交给原生 / 系统动画层
  };
}
