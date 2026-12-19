import { registerPlugin } from '@capacitor/core';

import type { AudioFocusPlugin } from './definitions.js';

export const AudioFocus = registerPlugin<AudioFocusPlugin>('AudioFocus', {
  web: () => import('./web.js').then((m) => new m.AudioFocusWeb()),
});

export * from './definitions.js';
