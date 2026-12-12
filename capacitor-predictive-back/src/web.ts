import { WebPlugin } from '@capacitor/core';
import type {
  PredictiveBackAvailability,
  PredictiveBackPlugin,
  PredictiveBackStartResult,
  SystemBackBehavior,
  SystemCallbackCapabilities,
} from './definitions.js';

/**
 * Browser fallback: no Android back dispatcher exists. Simulates one gesture
 * from a horizontal pointer drag so the same Web rendering code can be previewed
 * in a desktop browser. Never calls history.back() itself.
 */
export class PredictiveBackWeb extends WebPlugin implements PredictiveBackPlugin {
  private dragging = false;
  private startX = 0;

  async isAvailable(): Promise<PredictiveBackAvailability> {
    return {
      available: false,
      platformSupported: false,
      dispatcherPresent: false,
      registered: false,
      sdkInt: 0,
    };
  }

  async start(): Promise<PredictiveBackStartResult> {
    if (typeof window === 'undefined') return { registered: false };
    window.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    return { registered: true };
  }

  async stop(): Promise<{ unregistered: boolean }> {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onDown);
      window.removeEventListener('pointermove', this.onMove);
      window.removeEventListener('pointerup', this.onUp);
    }
    return { unregistered: true };
  }

  async setDecision(o: { enabled: boolean }): Promise<{ enabled: boolean }> {
    return { enabled: !!o.enabled };
  }

  async reportConsumed(o: { consumed: boolean }): Promise<{ consumed: boolean }> {
    return { consumed: !!o.consumed };
  }

  async getSystemCallbackCapabilities(): Promise<SystemCallbackCapabilities> {
    return {
      sdkInt: 0,
      observerPriority: -2,
      observerRegistered: false,
      handoffActive: null,
      systemCallbacksClass: false,
      moveTaskToBack: false,
      finishAndRemoveTask: false,
      available: false,
    };
  }

  async startSystemNavigationObserver(): Promise<{ registered: boolean; alreadyRegistered: boolean }> {
    return { registered: false, alreadyRegistered: false };
  }

  async stopSystemNavigationObserver(): Promise<{ unregistered: boolean }> {
    return { unregistered: false };
  }

  async handoffToSystem(o: { behavior: SystemBackBehavior }): Promise<{ handedOff: boolean; behavior: string }> {
    return { handedOff: false, behavior: o.behavior };
  }

  async resume(): Promise<{ overrideRemoved: boolean; registered: boolean }> {
    return { overrideRemoved: false, registered: false };
  }

  private onDown = (e: PointerEvent): void => {
    const fromEdge = e.clientX < 24 || e.clientX > window.innerWidth - 24;
    if (!fromEdge) return;
    this.dragging = true;
    this.startX = e.clientX;
    this.notifyListeners('backStarted', {
      progress: 0,
      swipeEdge: e.clientX < 24 ? 'left' : 'right',
      edgeCode: e.clientX < 24 ? 0 : 1,
      touchX: e.clientX,
      touchY: e.clientY,
      frameTimeMillis: performance.now(),
    });
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const width = window.innerWidth || 1;
    const progress = Math.max(0, Math.min(1, Math.abs(e.clientX - this.startX) / width));
    this.notifyListeners('backProgressed', {
      progress,
      swipeEdge: this.startX < 24 ? 'left' : 'right',
      edgeCode: this.startX < 24 ? 0 : 1,
      touchX: e.clientX,
      touchY: e.clientY,
      frameTimeMillis: performance.now(),
    });
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    const reached = Math.abs(e.clientX - this.startX) / (window.innerWidth || 1) > 0.42;
    this.notifyListeners(reached ? 'backInvoked' : 'backCancelled', reached ? {} : {});
  };
}
