/** 混合开发返回键穿透插件：把原生 back 事件交给 Web 层先消费。 */
export interface BackPassthroughPlugin {
  /** 原生是否接管了返回键（Capacitor WebView 壳内为 true）。 */
  isAvailable(): Promise<{ available: boolean; sdkInt: number }>;
  /** 手动广播一次 backPressed 事件（调试 / 其它混合页面使用）。 */
  notifyBack(): Promise<{ sent: boolean }>;
  /** Web 层回报是否已消费；主路径由 MainActivity 的 __STX_BACK__ 判定，此方法是备用通道。 */
  consumeBack(options: { consumed: boolean }): Promise<{ consumed: boolean }>;
  addListener(eventName: 'backPressed', listenerFunc: (ev: { source: string }) => void): any;
}
