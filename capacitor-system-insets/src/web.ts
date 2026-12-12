import { WebPlugin } from '@capacitor/core';
import type {
  InsetsRect,
  InsetsType,
  SystemBarsAppearance,
  SystemInsetsAvailability,
  SystemInsetsCapabilities,
  SystemInsetsPayload,
  SystemInsetsPlugin,
} from './definitions.js';

const TYPES: InsetsType[] = [
  'statusBars', 'navigationBars', 'captionBar', 'ime', 'systemGestures',
  'mandatorySystemGestures', 'tappableElement', 'displayCutout',
  'systemOverlays', 'systemBars',
];

/**
 * Browser fallback: reads CSS env(safe-area-inset-*) via a probe element and
 * mirrors the values into statusBars / systemBars / systemGestures. These are
 * estimates, never claimed as platform truth (available:false, source:'web').
 */
export class SystemInsetsWeb extends WebPlugin implements SystemInsetsPlugin {
  private listening = false;
  private onResize = (): void => { void this.emit(); };

  private rect(): Record<InsetsType, InsetsRect> {
    const zero = (): InsetsRect => ({ left: 0, top: 0, right: 0, bottom: 0 });
    const out = {} as Record<InsetsType, InsetsRect>;
    for (const t of TYPES) out[t] = zero();
    if (typeof document === 'undefined') return out;

    const probe = document.createElement('div');
    probe.style.cssText =
      'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;' +
      'padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);' +
      'padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left);';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const n = (v: string): number => Math.round(parseFloat(v || '0') || 0);
    const r: InsetsRect = {
      top: n(cs.paddingTop),
      right: n(cs.paddingRight),
      bottom: n(cs.paddingBottom),
      left: n(cs.paddingLeft),
    };
    probe.remove();
    for (const t of ['statusBars', 'systemBars', 'mandatorySystemGestures'] as InsetsType[]) {
      out[t] = { ...r };
    }
    return out;
  }

  private payload(): SystemInsetsPayload {
    const px = this.rect();
    const dp = {} as Record<InsetsType, InsetsRect>;
    for (const t of TYPES) {
      dp[t] = {
        left: Math.round(px[t].left / (window.devicePixelRatio || 1)),
        top: Math.round(px[t].top / (window.devicePixelRatio || 1)),
        right: Math.round(px[t].right / (window.devicePixelRatio || 1)),
        bottom: Math.round(px[t].bottom / (window.devicePixelRatio || 1)),
      };
    }
    return {
      source: 'web',
      available: false,
      px,
      dp,
      density: window.devicePixelRatio || 1,
      sdkInt: 0,
      edgeToEdgeEnforced: false,
    };
  }

  private async emit(): Promise<void> {
    this.notifyListeners('insetsChanged', this.payload());
  }

  async isAvailable(): Promise<SystemInsetsAvailability> {
    return { available: false, sdkInt: 0, edgeToEdgeEnforced: false, listening: this.listening };
  }

  async getInsets(): Promise<SystemInsetsPayload> { return this.payload(); }

  async getCapabilities(): Promise<SystemInsetsCapabilities> {
    return {
      sdkInt: 0,
      targetSdk: 0,
      edgeToEdgeEnforced: false,
      windowInsetsControllerAvailable: false,
      androidxCoreInsetsAvailable: false,
    };
  }

  async getSystemBarsAppearance(): Promise<SystemBarsAppearance> {
    return { available: false };
  }

  async start(): Promise<{ started: boolean; alreadyStarted?: boolean }> {
    if (!this.listening && typeof window !== 'undefined') {
      window.addEventListener('resize', this.onResize);
      window.visualViewport?.addEventListener('resize', this.onResize);
      this.listening = true;
      await this.emit();
    }
    return { started: true, alreadyStarted: !this.listening };
  }

  async stop(): Promise<{ stopped: boolean }> {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onResize);
      window.visualViewport?.removeEventListener('resize', this.onResize);
    }
    this.listening = false;
    return { stopped: true };
  }

  async applyCssVariables(): Promise<{ applied: boolean; source: string }> {
    if (typeof document === 'undefined') return { applied: false, source: 'web' };
    const p = this.payload();
    const s = document.documentElement.style;
    for (const t of TYPES) {
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        s.setProperty(`--aosp-inset-${t}-${side}`, `${p.px[t][side]}px`);
        s.setProperty(`--aosp-inset-${t}-${side}-dp`, `${p.dp[t][side]}`);
      }
    }
    s.setProperty('--aosp-inset-density', String(p.density));
    return { applied: true, source: 'web' };
  }
}
