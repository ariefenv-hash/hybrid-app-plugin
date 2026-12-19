# Hybrid app plugin

一组**通用混合开发（Capacitor / WebView 壳）插件**，把 Android 系统能力交给网页层，同时保持宿主零侵入、能力可降级。

四个插件各管一层，互不重叠：

| 插件 | 交给网页的东西 | 原生依赖 |
| --- | --- | --- |
| [`capacitor-material-you`](./capacitor-material-you/) | Android 12+ Monet 31 个 MD3 色彩角色（浅/深两套）、壁纸种子色、系统深浅色 | `com.google.android.material:material:1.12.0` |
| [`capacitor-back-passthrough`](./capacitor-back-passthrough/) | 返回键**布尔消费权**：Web 层先关弹层/底页/`history.back`，原生才 `goBack()`/`finish()` | 仅 `capacitor-android` |
| [`capacitor-predictive-back`](./capacitor-predictive-back/) | 预测式返回的**逐帧进度**：`progress / swipeEdge / touchX,Y / frameTime` + 提交/取消事件；A16 系统回调让位 | 仅 `capacitor-android`，平台 API 34+ |
| [`capacitor-system-insets`](./capacitor-system-insets/) | **10 组 WindowInsets.Type 真值**（px + dp）、系统栏外观位、edge-to-edge 强制状态、`insetsChanged` | `androidx.core:core:1.13.1` |

另有 [`host/`](./host/) 配套件：宿主 `MainActivity`、manifest 片段、Web 侧桥；[`docs/`](./docs/) 是接入手册与 AOSP 源码考证。

## 为什么放一起

四者正好覆盖「壳里的网页应用」最常缺的四块系统能力：**取色、返回、返回动画、系统栏边衬区**。而且返回两个必须一起设计——`OnBackAnimationCallback` 与 `OnBackPressedCallback` 会争抢同一个 dispatcher 的 top callback，分开做必然双触发或丢事件。[`host/MainActivity.java`](./host/MainActivity.java) 按 API 34 分层解决了这个互斥。

## 快速接入

```bash
# 每个插件独立安装（或 file: 引用本仓库对应目录）
npm install ./capacitor-material-you ./capacitor-back-passthrough \
            ./capacitor-predictive-back ./capacitor-system-insets
npx cap sync
```

1. 宿主 `AndroidManifest.xml` 加 `android:enableOnBackInvokedCallback="true"`（[片段](./host/AndroidManifest.snippet.xml)）
2. 用 [`host/MainActivity.java`](./host/MainActivity.java) 替换模板 Activity（或照它的分层注释改）
3. Web 层装 `window.__HYBRID_BACK__`（多级路由裁决）并调 `PredictiveBack.start()`
4. A16+ 调 `SystemInsets.start()` 消费边衬区真值；需要系统色时 `MaterialYou.getSystemColors()`，回前台重新调用即可跟随壁纸变化

完整步骤、互斥坑、多级路由映射见 [**docs/INTEGRATION.md**](./docs/INTEGRATION.md)。
预测式返回用于其它类型菜单动画的落点与 4 条硬约束见
[**docs/C1-MENU-ANIMATION-LANDING.md**](./docs/C1-MENU-ANIMATION-LANDING.md)。

## 设计原则

- **单一真源**：数值与行为回源到 AOSP `android-17.0.0_r1`，官方 Web 版只作旁证；近似不伪装成精确。
- **不改宿主主题**：Material You 插件内部 `ContextThemeWrapper` 自解析，对 Capacitor 壳零侵入。
- **浏览器安全降级**：四个插件都有 `WebPlugin` 实现，普通浏览器里 `available:false`，业务代码无需分支。
- **零 Kotlin**：原生侧全 Java，`npx cap sync` 即装即用。

## 验证

```bash
node scripts/verify.mjs        # 仓库结构 / 声明一致性 / 关键源码锚点
# 各插件目录内
npm install && npm run verify  # tsc --noEmit
```

## License

MIT（[`capacitor-material-you/LICENSE`](./capacitor-material-you/LICENSE) 保留上游 Graphite Workshop 署名）
