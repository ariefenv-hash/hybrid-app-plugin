import { WebPlugin } from '@capacitor/core';
import type { BackPassthroughPlugin } from './definitions.js';
/** 浏览器降级：用 popstate 模拟一次「返回键穿透」，不做原生 finish。 */
export class BackPassthroughWeb extends WebPlugin implements BackPassthroughPlugin {
  async isAvailable() { return { available: false, sdkInt: 0 }; }
  async notifyBack() {
    this.notifyListeners('backPressed', { source: 'web' });
    return { sent: true };
  }
  async consumeBack(o: { consumed: boolean }) { return { consumed: !!o.consumed }; }
}
