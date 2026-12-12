import type { Plugin } from '@capacitor/core';

/** The ten WindowInsets.Type groups exposed by A17 r1 WindowInsets.java L1893-1901. */
export type InsetsType =
  | 'statusBars'
  | 'navigationBars'
  | 'captionBar'
  | 'ime'
  | 'systemGestures'
  | 'mandatorySystemGestures'
  | 'tappableElement'
  | 'displayCutout'
  | 'systemOverlays'
  | 'systemBars';

export interface InsetsRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** px = raw platform value; dp = px / density, rounded. */
export interface SystemInsetsPayload {
  /** 'platform' on device; 'web' or a reason string on fallback. */
  source: string;
  available: boolean;
  px: Record<InsetsType, InsetsRect>;
  dp: Record<InsetsType, InsetsRect>;
  density: number;
  sdkInt: number;
  /** targetSdk >= 36 running on API >= 36: edge-to-edge is enforced. */
  edgeToEdgeEnforced: boolean;
}

export interface SystemInsetsAvailability {
  available: boolean;
  sdkInt: number;
  edgeToEdgeEnforced: boolean;
  listening: boolean;
}

export interface SystemInsetsCapabilities {
  sdkInt: number;
  targetSdk: number;
  edgeToEdgeEnforced: boolean;
  windowInsetsControllerAvailable: boolean;
  androidxCoreInsetsAvailable: boolean;
}

export interface SystemBarsAppearance {
  available: boolean;
  appearanceBits?: number;
  /** APPEARANCE_LIGHT_STATUS_BARS (1<<3) */
  lightStatusBars?: boolean;
  /** APPEARANCE_LIGHT_NAVIGATION_BARS (1<<4) */
  lightNavigationBars?: boolean;
  reason?: string;
}

export interface SystemInsetsPlugin extends Plugin {
  isAvailable(): Promise<SystemInsetsAvailability>;
  /** One-shot read of all ten inset groups. */
  getInsets(): Promise<SystemInsetsPayload>;
  /** Environment / capability probe. */
  getCapabilities(): Promise<SystemInsetsCapabilities>;
  /** System-bar icon appearance bits (API 30+). */
  getSystemBarsAppearance(): Promise<SystemBarsAppearance>;
  /** Subscribe to insetsChanged; idempotent. */
  start(): Promise<{ started: boolean; alreadyStarted?: boolean }>;
  stop(): Promise<{ stopped: boolean }>;
  /** Inject --aosp-inset-<type>-<side>[-dp] CSS vars on <html>. Optional. */
  applyCssVariables(): Promise<{ applied: boolean; source: string }>;
  addListener(
    eventName: 'insetsChanged',
    listenerFunc: (ev: SystemInsetsPayload) => void,
  ): any;
}
