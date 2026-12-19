import { registerPlugin } from '@capacitor/core';

import type { ForegroundWakePlugin } from './definitions.js';

export const ForegroundWake = registerPlugin<ForegroundWakePlugin>('ForegroundWake', {
  web: () => import('./web.js').then((m) => new m.ForegroundWakeWeb()),
});

export * from './definitions.js';
