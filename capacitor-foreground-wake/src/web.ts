import { WebPlugin } from '@capacitor/core';

import type {
  ForegroundWakeAvailability,
  ForegroundWakeHeartbeatEvent,
  ForegroundWakeOptions,
  ForegroundWakePlugin,
  ForegroundWakeState,
} from './definitions.js';

/** Minimal local shape: the Wake Lock API is not in older lib.dom.d.ts files. */
interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', fn: () => void): void;
}
interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

const DEFAULT_HEARTBEAT_MS = 1000;

/**
 * Browser fallback: uses the real Wake Lock API when present (secure context,
 * visible document, user activation). No service, no CPU wake lock — browsers
 * do not expose one — so callers must still design for possible throttling.
 * Returns `available: false` when the API is missing/denied; the state shape
 * stays identical to the platform one, so business code needs no branch.
 */
export class ForegroundWakeWeb extends WebPlugin implements ForegroundWakePlugin {
  private sentinel: WakeLockSentinelLike | null = null;
  private screenRequested = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private seq = 0;
  private heartbeatMs = DEFAULT_HEARTBEAT_MS;
  private onVisibility = () => {
    if (document.visibilityState === 'visible' && this.screenRequested) {
      void this.acquire();
    }
  };

  private get wakeLock(): WakeLockLike | null {
    return (typeof navigator !== 'undefined' ? (navigator as any).wakeLock : null) ?? null;
  }

  private async acquire(): Promise<boolean> {
    const api = this.wakeLock;
    if (!api || typeof document === 'undefined' || document.visibilityState !== 'visible') return false;
    try {
      this.sentinel = await api.request('screen');
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
        void this.notifyListeners('wakeReleased', { reason: 'apiReleased', at: Date.now() });
      });
      return true;
    } catch {
      this.sentinel = null;
      return false;
    }
  }

  async isAvailable(): Promise<ForegroundWakeAvailability> {
    const secure = typeof window !== 'undefined' && window.isSecureContext === true;
    const api = !!this.wakeLock;
    const available = secure && api;
    return {
      available,
      source: available ? 'web-wake-lock' : 'none',
      sdkInt: 0,
      wakeLockPermission: available,
      foregroundServicePermission: false,
      notificationsPermission: false,
      reason: !secure ? 'secure-context' : api ? '' : 'no-api',
    };
  }

  async start(options: ForegroundWakeOptions = {}): Promise<ForegroundWakeState> {
    const ms = options.heartbeatMs;
    this.heartbeatMs = ms === undefined ? DEFAULT_HEARTBEAT_MS : Math.max(0, Math.floor(ms));
    this.screenRequested = options.keepScreenOn === true;
    const held = this.screenRequested ? await this.acquire() : !!this.wakeLock;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
    this.startHeartbeat();
    return this.snapshot(held);
  }

  private startHeartbeat(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.heartbeatMs <= 0) return;
    this.seq = 0;
    this.timer = setInterval(() => {
      const ev: ForegroundWakeHeartbeatEvent = {
        at: Date.now(),
        uptimeMillis: Date.now(),
        seq: ++this.seq,
      };
      void this.notifyListeners('heartbeat', ev);
    }, this.heartbeatMs);
  }

  private snapshot(held: boolean): ForegroundWakeState {
    const can = !!this.wakeLock;
    return {
      running: true,
      serviceRunning: false,
      wakeLockHeld: can ? held : false,
      screenWakeLockHeld: !!this.sentinel && !this.sentinel.released,
      heartbeatMs: this.heartbeatMs,
      sdkInt: 0,
      serviceType: 'web-wake-lock',
      source: can ? 'web-wake-lock' : 'none',
    };
  }

  async getState(): Promise<ForegroundWakeState> {
    const running = this.timer !== null || this.heartbeatMs === 0;
    return {
      ...this.snapshot(running && !!this.wakeLock),
      running,
    };
  }

  async setKeepScreenOn(options: { enabled: boolean }): Promise<ForegroundWakeState> {
    this.screenRequested = options.enabled;
    if (options.enabled && !this.sentinel) {
      await this.acquire();
    } else if (!options.enabled && this.sentinel) {
      await this.sentinel.release();
      this.sentinel = null;
    }
    return this.snapshot(!!this.wakeLock);
  }

  async stop(): Promise<ForegroundWakeState> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    if (this.sentinel) {
      await this.sentinel.release();
      this.sentinel = null;
    }
    this.screenRequested = false;
    void this.notifyListeners('wakeReleased', { reason: 'stopped', at: Date.now() });
    return {
      running: false,
      serviceRunning: false,
      wakeLockHeld: false,
      screenWakeLockHeld: false,
      heartbeatMs: this.heartbeatMs,
      sdkInt: 0,
      serviceType: 'web-wake-lock',
      source: 'web-wake-lock',
    };
  }
}
