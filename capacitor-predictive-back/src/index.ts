import { registerPlugin } from '@capacitor/core';
import type { PredictiveBackPlugin as Def } from './definitions.js';

export const PredictiveBack = registerPlugin<Def>('PredictiveBack', {
  web: () => import('./web.js').then((m) => new m.PredictiveBackWeb()),
});

export * from './definitions.js';
