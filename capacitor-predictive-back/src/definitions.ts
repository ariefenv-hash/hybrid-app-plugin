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

  addListener(
    eventName: 'backStarted' | 'backProgressed',
    listenerFunc: (ev: PredictiveBackEvent) => void,
  ): any;
  addListener(
    eventName: 'backCancelled' | 'backInvoked',
    listenerFunc: () => void,
  ): any;
}
