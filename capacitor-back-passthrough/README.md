# capacitor-back-passthrough

混合开发（Capacitor / WebView 壳）的**返回键穿透**插件。

## 行为

```
系统返回键
   ↓  MainActivity.onBackPressed / OnBackPressedDispatcher
evaluateJavascript("window.__STX_BACK__()")
   ↓ true  → Web 层已消费（关闭 bottom sheet / 弹窗 / history.back），原生不动
   ↓ false → WebView.canGoBack() ? goBack() : finish()
```

Web 侧由 `src/theme/backPassthrough.ts` 安装 `window.__STX_BACK__`，
返回 true 表示消费；普通浏览器降级为 popstate（不会自激调用 history.back）。

## 插件 API

| 方法 | 说明 |
| --- | --- |
| `isAvailable()` | 原生壳是否接管返回键 |
| `notifyBack()` | 广播 `backPressed` 事件（调试 / 其它混合页） |
| `consumeBack({consumed})` | Web 层回报消费结果（备用通道） |
| `addListener('backPressed', fn)` | 订阅事件 |

主路径不需要插件调用：`MainActivity` 直接问 Web 层，避免异步 listener 竞态。
插件提供事件通道，便于混合应用里其它页面统一处理返回键。

配套：`Mobile` 工程 `MainActivity.java` 与 `mobile/patches/`。
