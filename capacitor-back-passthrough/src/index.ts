import { registerPlugin } from '@capacitor/core';
import type { BackPassthroughPlugin as Def } from './definitions.js';
export const BackPassthrough = registerPlugin<Def>('BackPassthrough', {
  web: () => import('./web.js').then(m => new m.BackPassthroughWeb()),
});
export * from './definitions.js';
