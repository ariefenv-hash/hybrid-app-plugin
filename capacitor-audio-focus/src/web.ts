import { WebPlugin } from '@capacitor/core';

import type {
  AudioFocusAvailability,
  AudioFocusOptions,
  AudioFocusPlugin,
  AudioFocusState,
  MediaPlaybackState,
  MediaSessionMetadata,
  SimpleResult,
} from './definitions.js';

const DUCK_SCALE = 0.35;

/**
 * Browser fallback: there is no AudioManager, so focus is never "granted" and
 * no audioFocusChange events fire. navigator.mediaSession is still wired up
 * where available so media metadata / playback state keep working in the
 * browser's own media UI. Callers use isAvailable() to decide; shapes match.
 */
export class AudioFocusWeb extends WebPlugin implements AudioFocusPlugin {
  private sessionActive = false;

  private get mediaSession(): any {
    return typeof navigator !== 'undefined' ? (navigator as any).mediaSession ?? null : null;
  }

  async isAvailable(): Promise<AudioFocusAvailability> {
    return {
      available: false,
      sdkInt: 0,
      requestMethod: 'none',
      mediaSessionAvailable: !!this.mediaSession,
    };
  }

  async request(_options: AudioFocusOptions = {}): Promise<AudioFocusState> {
    return {
      granted: false,
      hasFocus: false,
      ducked: false,
      requestMethod: 'none',
      sdkInt: 0,
      sessionActive: this.sessionActive,
      duckScale: DUCK_SCALE,
    };
  }

  async abandon(): Promise<AudioFocusState> {
    this.sessionActive = false;
    if (this.mediaSession) {
      try { this.mediaSession.playbackState = 'none'; } catch { /* browser may reject */ }
    }
    return {
      granted: false,
      hasFocus: false,
      ducked: false,
      requestMethod: 'none',
      sdkInt: 0,
      sessionActive: false,
      duckScale: DUCK_SCALE,
    };
  }

  async getState(): Promise<AudioFocusState> {
    return this.request();
  }

  async setMediaSessionMetadata(options: MediaSessionMetadata): Promise<SimpleResult> {
    const ms = this.mediaSession;
    if (!ms || typeof MediaMetadata === 'undefined') {
      return { applied: false, reason: 'no-media-session' };
    }
    try {
      ms.metadata = new MediaMetadata({
        title: options.title ?? '',
        artist: options.artist ?? '',
        album: options.album ?? '',
      });
      this.sessionActive = true;
      return { applied: true };
    } catch (e) {
      return { applied: false, reason: String(e) };
    }
  }

  async setPlaybackState(options: MediaPlaybackState): Promise<SimpleResult> {
    const ms = this.mediaSession;
    if (!ms) return { applied: false, reason: 'no-media-session' };
    try {
      ms.playbackState = options.playing ? 'playing' : 'paused';
      return { applied: true };
    } catch (e) {
      return { applied: false, reason: String(e) };
    }
  }
}
