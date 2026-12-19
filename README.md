# Hybrid app plugin

一组**通用混合开发（Capacitor / WebView 壳）插件**，把 Android 系统能力交给网页层，同时保持宿主零侵入、能力可降级。

六个插件各管一层，互不重叠：

| 插件 | 交给网页的东西 | 原生依赖 |
| --- | --- | --- |
| [`capacitor-material-you`](./capacitor-material-you/) | Android 12+ Monet 31 个 MD3 色彩角色（浅/深两套）、壁纸种子色、系统深浅色 | `com.google.android.material:material:1.12.0` |
| [`capacitor-back-passthrough`](./capacitor-back-passthrough/) | 返回键**布尔消费权**：Web 层先关弹层/底页/`history.back`，原生才 `goBack()`/`finish()` | 仅 `capacitor-android` |
| [`capacitor-predictive-back`](./capacitor-predictive-back/) | 预测式返回的**逐帧进度**：`progress / swipeEdge / touchX,Y / frameTime` + 提交/取消事件；A16 系统回调让位 | 仅 `capacitor-android`，平台 API 34+ |
| [`capacitor-system-insets`](./capacitor-system-insets/) | **10 组 WindowInsets.Type 真值**（px + dp）、系统栏外观位、edge-to-edge 强制状态、`insetsChanged` | `androidx.core:core:1.13.1` |
| [`capacitor-foreground-wake`](./capacitor-foreground-wake/) | **PARTIAL_WAKE_LOCK + specialUse 前台服务 + 心跳**，让 WebView 的 `Date.now()` 调度器在后台真的跑；浏览器侧用 Wake Lock API 降级 | 仅 `capacitor-android` |
| [`capacitor-audio-focus`](./capacitor-audio-focus/) | **音频焦点 / MediaSession**：request / abandon、`lossTransientCanDuck` 等事件、媒体元数据与播放态；浏览器侧降级到 `navigator.mediaSession` | 仅 `capacitor-android` |

另有 [`host/`](./host/) 配套件：宿主 `MainActivity`、manifest 片段、Web 侧桥（含
[`single-page-back-bridge.ts`](./host/single-page-back-bridge.ts) 的**单页 + 弹层/抽屉**
预测式返回体验增强）；[`docs/`](./docs/) 是接入手册、通知口径与 AOSP 源码考证。

## 为什么放一起

前四个覆盖「壳里的网页应用」最常缺的系统能力：**取色、返回、返回动画、系统栏边衬区**；
后两个补的是**长时运行**类应用缺的：**CPU 保活、音频焦点**。返回两个必须一起设计——
`OnBackAnimationCallback` 与 `OnBackPressedCallback` 会争抢同一个 dispatcher 的 top callback，
分开做必然双触发或丢事件；[`host/MainActivity.java`](./host/MainActivity.java) 按 API 34 分层解决互斥。

**通知不自研**：状态栏通知、渠道与定时触发统一接
[`@capacitor/local-notifications`](./docs/NOTIFICATIONS.md)，避免第二份实现；
`capacitor-foreground-wake` 内部那条常驻前台通知与它不同渠道、不同 id，不冲突。

## 快速接入

```bash
# 每个插件独立安装（或 file: 引用本仓库对应目录）
npm install ./capacitor-material-you ./capacitor-back-passthrough \
            ./capacitor-predictive-back ./capacitor-system-insets \
            ./capacitor-foreground-wake ./capacitor-audio-focus \
            @capacitor/local-notifications
npx cap sync
```

1. 宿主 `AndroidManifest.xml` 加 `android:enableOnBackInvokedCallback="true"`（[片段](./host/AndroidManifest.snippet.xml)）
2. 用 [`host/MainActivity.java`](./host/MainActivity.java) 替换模板 Activity（或照它的分层注释改）
3. Web 层装 `window.__HYBRID_BACK__`（多级路由裁决，单页应用可用
   [`installSinglePageBackBridge`](./host/single-page-back-bridge.ts)）并调 `PredictiveBack.start()`
4. A16+ 调 `SystemInsets.start()` 消费边衬区真值；需要系统色时 `MaterialYou.getSystemColors()`，回前台重新调用即可跟随壁纸变化
5. 长时计时应先 `ForegroundWake.start()` 再起自己的 `Date.now()` 调度器；
   连续音频再 `AudioFocus.request()`，并按 `duckScale` 做自己的音量渐变

完整步骤、互斥坑、多级路由映射见 [**docs/INTEGRATION.md**](./docs/INTEGRATION.md)；
通知口径见 [**docs/NOTIFICATIONS.md**](./docs/NOTIFICATIONS.md)。
预测式返回用于其它类型菜单动画的落点与 4 条硬约束见
[**docs/C1-MENU-ANIMATION-LANDING.md**](./docs/C1-MENU-ANIMATION-LANDING.md)；
无路由栈的单页应用怎么用逐帧 progress 做体验增强见
[**docs/PREDICTIVE-BACK-EXPERIENCE.md**](./docs/PREDICTIVE-BACK-EXPERIENCE.md)。

## 设计原则

- **单一真源**：数值与行为回源到 AOSP `android-17.0.0_r1`，官方 Web 版只作旁证；近似不伪装成精确。
- **不改宿主主题**：Material You 插件内部 `ContextThemeWrapper` 自解析，对 Capacitor 壳零侵入。
- **浏览器安全降级**：六个插件都有 `WebPlugin` 实现；普通浏览器里要么 `available:false`，
  要么走 Wake Lock API / `navigator.mediaSession` 的真实降级，业务代码无需平台分支。
- **零 Kotlin**：原生侧全 Java，`npx cap sync` 即装即用。
- **网页层仍是状态机真源**：`capacitor-foreground-wake` 只保证 CPU 时间，心跳不推进状态；
  `capacitor-audio-focus` 只报告焦点意图，音量渐变仍由 Web Audio 自己做。

## 验证

```bash
node scripts/verify.mjs        # 仓库结构 / 声明一致性 / 关键源码锚点 / 文档引用
# 各插件目录内
npm install && npm run verify  # tsc --noEmit
```

## License

MIT（[`capacitor-material-you/LICENSE`](./capacitor-material-you/LICENSE) 保留上游 Graphite Workshop 署名）
