import type { Plugin } from '@capacitor/core';

/** Which edge the gesture started from. `none` = 3-button / button press. */
export type PredictiveBackSwipeEdge = 'left' | 'right' | 'none';

/**
 * System spring-smoothed back progress (BackProgressAnimator, always [0, 1]).
 * `frameTimeMillis` is a reflective read of BackEvent.getFrameTimeMillis()
 * (flagged on A16 SDKs, stable on A17) and falls back to uptimeMillis.
 */
export interface PredictiveBackEvent {
  progress: number;
  swipeEdge: PredictiveBackSwipeEdge;
  edgeCode: 0 | 1 | 2;
  touchX: number;
  touchY: number;
  frameTimeMillis: number;
}

export interface PredictiveBackAvailability {
  available: boolean;
  platformSupported: boolean;
  dispatcherPresent: boolean;
  registered: boolean;
  sdkInt: number;
}

export interface PredictiveBackStartResult {
  registered: boolean;
  alreadyRegistered?: boolean;
  sdkInt?: number;
}

/** A16 system-callback capabilities (reflective probe, never claimed when absent). */
export interface SystemCallbackCapabilities {
  sdkInt: number;
  observerPriority: -2;
  observerRegistered: boolean;
  handoffActive: string | null;
  systemCallbacksClass: boolean;
  moveTaskToBack: boolean;
  finishAndRemoveTask: boolean;
  available: boolean;
  reason?: string;
}

export type SystemBackBehavior = 'moveTaskToBack' | 'finishAndRemoveTask';

export interface PredictiveBackPlugin extends Plugin {
  /** Capability probe without registering anything. */
  isAvailable(): Promise<PredictiveBackAvailability>;

  /**
   * Register the OnBackAnimationCallback. Must be called after the Web layer
   * has installed window.__HYBRID_BACK__. On API < 34 this rejects.
   */
  start(): Promise<PredictiveBackStartResult>;

  /** Unregister; the system window animation becomes eligible again. */
  stop(): Promise<{ unregistered: boolean }>;

  /** Toggle the native goBack/finish fallback (default true). */
  setDecision(options: { enabled: boolean }): Promise<{ enabled: boolean }>;

  /** Secondary channel for the Web layer's decision result. */
  reportConsumed(options: { consumed: boolean }): Promise<{ consumed: boolean }>;

  /** Probe A16 system-callback APIs (SystemOnBackInvokedCallbacks, observer priority). */
  getSystemCallbackCapabilities(): Promise<SystemCallbackCapabilities>;

  /** Read-only observer at PRIORITY_SYSTEM_NAVIGATION_OBSERVER. No progress delivered. */
  startSystemNavigationObserver(): Promise<{ registered: boolean; alreadyRegistered: boolean }>;
  stopSystemNavigationObserver(): Promise<{ unregistered: boolean }>;

  /**
   * Yield the PRIORITY_DEFAULT slot and let the system play its ahead-of-time
   * return-home / cross-task animation. The Web layer must NOT draw a scale
   * animation during the handoff (no progress is delivered).
   */
  handoffToSystem(options: { behavior: SystemBackBehavior }): Promise<{ handedOff: boolean; behavior: string }>;

  /** Undo a handoff and re-arm the Web-owned animation callback. */
  resume(): Promise<{ overrideRemoved: boolean; registered: boolean }>;

  addListener(
    eventName: 'backStarted' | 'backProgressed',
    listenerFunc: (ev: PredictiveBackEvent) => void,
  ): any;
  addListener(
    eventName: 'backCancelled' | 'backInvoked' | 'systemNavigationObserved',
    listenerFunc: (ev?: { reason?: string }) => void,
  ): any;
  addListener(
    eventName: 'systemBackHandoff',
    listenerFunc: (ev: { behavior: string; progressAvailable: boolean }) => void,
  ): any;
}
