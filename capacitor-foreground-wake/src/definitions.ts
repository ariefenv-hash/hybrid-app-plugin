import type { Plugin } from '@capacitor/core';

/** Where the keep-awake capability actually comes from. */
export type ForegroundWakeSource =
  /** Capacitor WebView shell: PARTIAL_WAKE_LOCK + specialUse foreground service. */
  | 'platform'
  /** Plain browser: the Wake Lock API (screen lock, requires a visible secure context). */
  | 'web-wake-lock'
  /** Nothing usable (locked-down WebView, denied permission, or no API). */
  | 'none';

export interface ForegroundWakeAvailability {
  /** True when a real keep-awake mechanism can be acquired. */
  available: boolean;
  source: ForegroundWakeSource;
  sdkInt: number;
  /** Platform: WAKE_LOCK granted. Browsers: mirrors `available`. */
  wakeLockPermission: boolean;
  /** Platform: FOREGROUND_SERVICE (+ SPECIAL_USE on API 34+) granted. */
  foregroundServicePermission: boolean;
  /** Platform: POST_NOTIFICATIONS granted on API 33+, true below 33. */
  notificationsPermission: boolean;
  /** 'secure-context' / 'no-api' / 'denied' / 'platform' / ''. */
  reason: string;
}

export interface ForegroundWakeOptions {
  /**
   * Native heartbeat interval in ms, default 1000. The service emits a
   * `heartbeat` event at this cadence so the WebView can cross-check its own
   * Date.now() deltas after a background freeze. 0 disables the heartbeat
   * (the wake lock and foreground service still run).
   */
  heartbeatMs?: number;
  /** Foreground notification title, default "专注进行中". */
  title?: string;
  /** Foreground notification text, default "计时保持中 · 点按返回应用". */
  text?: string;
  /**
   * Also hold a screen wake lock (FLAG_KEEP_SCREEN_ON). Default false:
   * a focus timer should keep the CPU alive, not force the display on.
   */
  keepScreenOn?: boolean;
}

export interface ForegroundWakeState {
  running: boolean;
  serviceRunning: boolean;
  /** PARTIAL_WAKE_LOCK held (platform) or screen sentinel held (browser). */
  wakeLockHeld: boolean;
  screenWakeLockHeld: boolean;
  heartbeatMs: number;
  sdkInt: number;
  /** 'specialUse' on API 34+, 'legacy' below, 'web-wake-lock' in browsers. */
  serviceType: string;
  source: ForegroundWakeSource;
}

/** Delivered by the native service (or the browser timer) so callers can audit drift. */
export interface ForegroundWakeHeartbeatEvent {
  /** Date.now()-compatible wall clock millis. */
  at: number;
  /** Platform `SystemClock.uptimeMillis()`; equals `at` in the browser fallback. */
  uptimeMillis: number;
  /** Consecutive heartbeat index since start(). */
  seq: number;
}

/** Fired when the system released the lock (task removed, service destroyed). */
export interface ForegroundWakeReleasedEvent {
  reason: 'taskRemoved' | 'serviceDestroyed' | 'visibilityHidden' | 'apiReleased' | 'stopped';
  at: number;
}

export interface ForegroundWakePlugin extends Plugin {
  /** Capability + permission probe without acquiring anything. */
  isAvailable(): Promise<ForegroundWakeAvailability>;

  /**
   * Acquire the wake lock and start the foreground service. Idempotent:
   * a second call only updates title / text / heartbeatMs / keepScreenOn.
   */
  start(options?: ForegroundWakeOptions): Promise<ForegroundWakeState>;

  /** Release everything; safe to call when already stopped. */
  stop(): Promise<ForegroundWakeState>;

  /** Read current state without side effects. */
  getState(): Promise<ForegroundWakeState>;

  /** Toggle FLAG_KEEP_SCREEN_ON on the host activity (platform only). */
  setKeepScreenOn(options: { enabled: boolean }): Promise<ForegroundWakeState>;

  addListener(eventName: 'heartbeat', listenerFunc: (ev: ForegroundWakeHeartbeatEvent) => void): any;
  addListener(eventName: 'wakeReleased', listenerFunc: (ev: ForegroundWakeReleasedEvent) => void): any;

  removeAllListeners(): Promise<void>;
}
