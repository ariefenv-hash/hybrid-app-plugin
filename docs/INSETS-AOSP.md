# WindowInsets / SystemBars：A17 官方原文考证

本文件是 `capacitor-system-insets` 的取值依据。所有行号指向 **BFSU `platform/frameworks/base.git @ android-17.0.0_r1`（commit `94b4c163`）** 官方原文；原文副本在 [`docs/sources-aosp17-r1/`](./sources-aosp17-r1/)。

## 1. 为什么 A16 之后必须自己消费 insets

Android 16（API 36）对 **targetSdk ≥ 36** 的应用强制 edge-to-edge，`R.attr#windowOptOutEdgeToEdgeEnforcement` 弃用停用 [citation:65]。Capacitor 官方 `@capacitor/status-bar` 文档据此声明：从 Android 16 起 `overlaysWebView`、`backgroundColor` 不再生效，因为「应用无法选择不采用 edge-to-edge」[citation:53]。

`@capacitor/core` 内置的 **SystemBars** 是面向 edge-to-edge 的现代替代，`insetsHandling` 有 `native` / `css` / `disable` 三档；`css` 档注入 `--safe-area-inset-*` [citation:67]。本仓不重复它，只补逐类型真值。

## 2. `WindowInsets.Type` 位掩码（A17 r1 原文 L1893-1901）

```java
public static final class Type {
    static final int STATUS_BARS = 1 << 0;
    static final int NAVIGATION_BARS = 1 << 1;
    static final int CAPTION_BAR = 1 << 2;
    static final int IME = 1 << 3;
    static final int SYSTEM_GESTURES = 1 << 4;
    static final int MANDATORY_SYSTEM_GESTURES = 1 << 5;
    static final int TAPPABLE_ELEMENT = 1 << 6;
    static final int DISPLAY_CUTOUT = 1 << 7;
    static final int SYSTEM_OVERLAYS = 1 << 8;
```

`TYPES` 数组在 L1909-1921 列出同样 9 类，`ALL` 位掩码在 L1923，`DEFAULT_VISIBLE = ALL & ~IME` 在 L1928。

公开 accessor（同一文件）：

| 方法 | 行号 |
| --- | --- |
| `statusBars()` | L2027 |
| `navigationBars()` | L2035 |
| `captionBar()` | L2043 |
| `ime()` | L2051 |
| `systemGestures()` | L2073 |
| `mandatorySystemGestures()` | L2081 |
| `tappableElement()` | L2089 |
| `displayCutout()` | L2110 |
| `systemOverlays()` | L2127 |
| `systemBars()` | L2136（= statusBars \| navigationBars \| captionBar） |
| `defaultVisible()` / `all()` | L2146 / L2156 |

插件用 `androidx.core.view.WindowInsetsCompat` 的对应 `Type.*()` 取 `Insets{left,top,right,bottom}`，**十组全上报**：9 个原始类型 + 合成的 `systemBars`。同时给 `px` 与 `dp = px / density`（四舍五入），`density` 来自 `DisplayMetrics`。

## 3. 系统栏图标外观位（WindowInsetsController.java）

```java
int APPEARANCE_OPAQUE_STATUS_BARS = 1;                    // L47
int APPEARANCE_OPAQUE_NAVIGATION_BARS = 1 << 1;          // L53
int APPEARANCE_LOW_PROFILE_BARS = 1 << 2;                // L59
int APPEARANCE_LIGHT_STATUS_BARS = 1 << 3;               // L65
int APPEARANCE_LIGHT_NAVIGATION_BARS = 1 << 4;           // L71
```

`setSystemBarsAppearance(int appearance, int mask)` 在 L266；插件只读 `getSystemBarsAppearance()`，把 `1<<3` / `1<<4` 解成 `lightStatusBars` / `lightNavigationBars`，并回报原始 `appearanceBits`。**不写入** —— 写样式是 SystemBars / `@capacitor/status-bar` 的职责。

## 4. 事件与不消费原则

`ViewCompat.setOnApplyWindowInsetsListener` 的回调返回**收到的 insets 本身**（不消费），因此 SystemBars 与 WebView 自己的处理链保持完整；插件只在每次 apply 时 `notifyListeners("insetsChanged", payload)`，走 Capacitor `Plugin.addListener` 的 keepAlive 通道。

`getInsets()` 用 `View.getRootWindowInsets()` + `WindowInsetsCompat.toWindowInsetsCompat(insets, view)` 做一次性读取；取不到时返回全 0 且 `available:false`、`source:'no-root-insets'`，不编造数值。

## 5. `edgeToEdgeEnforced` 的判定

```java
Build.VERSION.SDK_INT >= 36 && activity.getApplicationInfo().targetSdkVersion >= 36
```

A16 行为变更按「目标版本 + 运行版本」双条件：targetSdk 36 在 **Android 15 设备**上仍可用 `windowOptOutEdgeToEdgeEnforcement`；只有 **Android 16+ 设备**上才被停用 [citation:65]。插件按此判定，避免把「targetSdk 高但跑在 A15」误报成强制。

## 6. 与 A17 预测式返回的关系

`WindowOnBackInvokedDispatcher.java` 的 `Checker`（L770 附近）与 `getTopCallback()`（L492）属于同一份 A17 r1 原文；`capacitor-system-insets` 不改任何 back dispatcher，两者可叠加，互不抢占优先级。

## 7. 留口

- 未做真机矩阵验证：刘海（`displayCutout`）、横屏、折叠屏、三键 vs 手势导航下 `navigationBars` / `systemGestures` 的组合差异。结论为源码级判定 + Android 16 行为变更文档。
- `dp` 为 `px/density` 四舍五入，用于 CSS 变量；精确布局请用 `px`。
- `androidx.core:core:1.13.1` 是插件声明的最低版本；宿主若已声明更高版本，Gradle 自动取更高者。
