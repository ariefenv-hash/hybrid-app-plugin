import type { Plugin } from '@capacitor/core';

/** Mirrors AudioManager.AUDIOFOCUS_* one-to-one (AOSP r1 AudioManager.java). */
export type AudioFocusChange =
  | 'gain'
  | 'loss'
  | 'lossTransient'
  | 'lossTransientCanDuck'
  | 'gainTransient'
  | 'gainTransientMayDuck'
  | 'gainTransientExclusive'
  | 'delayedGranted'
  | 'none';

export interface AudioFocusAvailability {
  /** True on a real Android WebView shell; false in a plain browser. */
  available: boolean;
  sdkInt: number;
  /** 'request' on API 26+, 'deprecated' on API 23–25 (requestAudioFocus). */
  requestMethod: 'request' | 'deprecated' | 'none';
  /** MediaSession is API 21+, always true on the platform path. */
  mediaSessionAvailable: boolean;
}

export interface AudioFocusOptions {
  /** AudioAttributes usage; 'media' | 'alarm' | 'game' | 'assistance'. Default 'media'. */
  usage?: 'media' | 'alarm' | 'game' | 'assistance';
  /** 'music' | 'speech' | 'sonification'. Default 'music'. */
  contentType?: 'music' | 'speech' | 'sonification';
  /**
   * AudioFocusRequest.Builder.setWillPauseWhenDucked (API 26+). When true the
   * platform will not emit lossTransientCanDuck; the app pauses instead.
   * GapBell-style continuous noise wants false (it ducks itself).
   */
  willPauseWhenDucked?: boolean;
  /** setAcceptsDelayedFocus (API 26+); delivers 'delayedGranted' later. */
  acceptsDelayedFocus?: boolean;
}

export interface AudioFocusState {
  granted: boolean;
  hasFocus: boolean;
  ducked: boolean;
  requestMethod: 'request' | 'deprecated' | 'none';
  sdkInt: number;
  sessionActive: boolean;
  /** Suggested gain multiplier while ducked; 0.35 matches the Web-side ducking. */
  duckScale: number;
}

export interface AudioFocusChangeEvent {
  change: AudioFocusChange;
  at: number;
  /** 0.35 while ducking, 1 otherwise. Use as a gain target, not a CSS value. */
  duckScale: number;
  /** Raw AudioManager focusChange int, for audit. */
  focusChangeInt: number;
}

export interface MediaSessionMetadata {
  title?: string;
  artist?: string;
  album?: string;
}

export interface MediaPlaybackState {
  playing: boolean;
  positionMs?: number;
}

export interface SimpleResult {
  applied: boolean;
  reason?: string;
}

export interface AudioFocusPlugin extends Plugin {
  /** Capability probe without requesting focus. */
  isAvailable(): Promise<AudioFocusAvailability>;

  /** Request AUDIOFOCUS_GAIN; idempotent, updates the request when called again. */
  request(options?: AudioFocusOptions): Promise<AudioFocusState>;

  /** Abandon focus and deactivate the MediaSession. */
  abandon(): Promise<AudioFocusState>;

  getState(): Promise<AudioFocusState>;

  /** Publish MediaMetadata so lock-screen / wearable controls show something sane. */
  setMediaSessionMetadata(options: MediaSessionMetadata): Promise<SimpleResult>;

  /** Publish PlaybackState (STATE_PLAYING=3 / STATE_PAUSED=2). */
  setPlaybackState(options: MediaPlaybackState): Promise<SimpleResult>;

  addListener(eventName: 'audioFocusChange', listenerFunc: (ev: AudioFocusChangeEvent) => void): any;

  removeAllListeners(): Promise<void>;
}
