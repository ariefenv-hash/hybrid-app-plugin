import { registerPlugin } from '@capacitor/core';
import type { SystemInsetsPlugin as Def } from './definitions.js';

export const SystemInsets = registerPlugin<Def>('SystemInsets', {
  web: () => import('./web.js').then((m) => new m.SystemInsetsWeb()),
});

export * from './definitions.js';
