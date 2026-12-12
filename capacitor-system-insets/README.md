# capacitor-system-insets

把 Android 的**真实 WindowInsets 数值**交给 WebView，让网页侧用一份真源写安全区 CSS 变量。

> 考证与行号见 [`docs/INSETS-AOSP.md`](../docs/INSETS-AOSP.md)；与主题色/返回插件的宿主配套见 [`docs/INTEGRATION.md`](../docs/INTEGRATION.md)。

## 为什么需要

Android 16（API 36）对 targetSdk ≥ 36 的应用**强制 edge-to-edge**：`R.attr#windowOptOutEdgeToEdgeEnforcement` 弃用停用，`@capacitor/status-bar` 的 `overlaysWebView` / `backgroundColor` 在 16+ 不再生效 [citation:53][citation:65]。内容必然画到状态栏与手势条底下，网页必须自己消费 insets。

`@capacitor/core` 内置的 **SystemBars** 已经处理 `env(safe-area-inset-*)`（老 WebView <140 有 `insetsHandling` 兼容）[citation:67]；本插件**不重复它**，而是补上它没给的东西：

| | SystemBars（官方） | 本插件 |
| --- | --- | --- |
| 安全区数值 | 经 CSS env 变量 | **10 组 WindowInsets.Type 逐项 px + dp** |
| 分组 | 合并为 inset | `statusBars / navigationBars / captionBar / ime / systemGestures / mandatorySystemGestures / tappableElement / displayCutout / systemOverlays / systemBars` |
| 系统栏图标外观 | `setStyle` 写入 | `getSystemBarsAppearance()` 只读回报 bit |
| 强制状态 | — | `edgeToEdgeEnforced`（sdk≥36 且 targetSdk≥36） |
| 事件 | — | `insetsChanged`（keepAlive 通道） |

这样就可以让 `drop-in` 的 CSS 变量层**只依赖一处真源**，不用猜 `env()` 是哪一类 inset 合成出来的。

## 安装

```bash
npm install <本仓库>/capacitor-system-insets
npx cap sync
```

要求：Capacitor 5+、`androidx.core:core`（Capacitor 6+ 模板自带，Gradle 自动取更高版本）。外观位读取需 API 30+；低版本返回 `available:false`。

## 使用

```ts
import { SystemInsets } from 'capacitor-system-insets';

await SystemInsets.start();                       // 订阅逐次变化
SystemInsets.addListener('insetsChanged', (p) => applyInsets(p));

const p = await SystemInsets.getInsets();
// p.px.statusBars.top = 状态栏高度（px）
// p.dp.navigationBars.bottom = 导航栏高度（dp，四舍五入）
// p.density / p.sdkInt / p.edgeToEdgeEnforced

await SystemInsets.applyCssVariables();          // 可选：注入 --aosp-inset-* 到 <html>
await SystemInsets.getSystemBarsAppearance();     // { lightStatusBars, lightNavigationBars, appearanceBits }
await SystemInsets.getCapabilities();
```

CSS 里直接消费：

```css
:root {
  padding-top: var(--aosp-inset-statusBars-top, 0px);
  padding-bottom: var(--aosp-inset-systemGestures-bottom, 0px);
}
main { min-height: 100dvh; }   /* 不要再用 100vh */
```

`applyCssVariables()` 是**可选便利方法**，只注入整数值，无字符串转义风险；不调用时完全由网页侧自己决定怎么映射。

## API

| 方法 / 事件 | 说明 |
| --- | --- |
| `isAvailable()` | `{available, sdkInt, edgeToEdgeEnforced, listening}` |
| `getInsets()` | 一次性读 10 组，`{source, available, px, dp, density, sdkInt, edgeToEdgeEnforced}` |
| `getCapabilities()` | `{sdkInt, targetSdk, edgeToEdgeEnforced, windowInsetsControllerAvailable, androidxCoreInsetsAvailable}` |
| `getSystemBarsAppearance()` | `appearanceBits` + `lightStatusBars`(1<<3) / `lightNavigationBars`(1<<4) |
| `start()` / `stop()` | 注册 / 注销 `ViewCompat.setOnApplyWindowInsetsListener`；不消费 insets，SystemBars 照常工作 |
| `applyCssVariables()` | 注入 `--aosp-inset-<type>-<side>` 与 `-dp`、`--aosp-inset-density` |
| `insetsChanged` | 每次 apply 推完整 payload |

## 浏览器降级

`SystemInsetsWeb` 用 `env(safe-area-inset-*)` 探针 + `visualViewport.resize` 给出**估计值**，`available:false`、`source:'web'`，绝不冒充平台真值；`resize` 时推 `insetsChanged`。

## 取值真源

AOSP `android-17.0.0_r1`（`94b4c163`）`core/java/android/view/WindowInsets.java`：
- `Type` 位掩码 L1893-1901（10 类）
- `statusBars()` L2027、`navigationBars()` L2035、`ime()` L2051、`systemGestures()` L2073、`mandatorySystemGestures()` L2081、`displayCutout()` L2110、`systemBars()` L2136
- `WindowInsetsController.java` L65 `APPEARANCE_LIGHT_STATUS_BARS = 1 << 3`、L71 `APPEARANCE_LIGHT_NAVIGATION_BARS = 1 << 4`

## 已知限制

- 插件**不设置**系统栏样式，那是 `@capacitor/core` SystemBars / `@capacitor/status-bar` 的职责；本插件只读真值。
- `dp` 是 `px / density` 四舍五入，用于 CSS 变量；精确布局请用 `px`。
- 未做真机逐机型验证（刘海、横屏、折叠屏、三键 vs 手势矩阵的 insets 组合）；结论为 A17 r1 源码级判定 + Android 16 行为变更文档。
