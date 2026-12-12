# 接入手册（通用二级 / 多级网页应用的混合 APK）

适用：任何 Vite/React/Vue/纯 JS 网页应用，经 Capacitor 打成 APK；有二级路由、弹层、底页等多级返回栈。

## 一、三步清单

### 1. 依赖与同步

```bash
npm install ./capacitor-material-you \
            ./capacitor-back-passthrough \
            ./capacitor-predictive-back
npx cap sync
```

三个插件都只依赖 `capacitor-android`；`capacitor-material-you` 额外拉 `com.google.android.material:material:1.12.0`（`surfaceContainer*` 角色需要 ≥1.8，Capacitor 6+ 模板默认已满足，Gradle 自动取更高版本）。

### 2. 宿主 manifest

`android/app/src/main/AndroidManifest.xml` 的 `<application>`：

```xml
android:enableOnBackInvokedCallback="true"
```

**这是预测式返回能不能用的硬开关。** A17 r1 `WindowOnBackInvokedDispatcher.java L770` 在 `Checker` 里明确提示该属性；`ALWAYS_ENFORCE_PREDICTIVE_BACK` 是 `persist.wm.debug.predictive_back_always_enforce` 系统属性，默认 0，不能指望。

不开的后果：`OnBackAnimationCallback` 注册被拒，平台回落一次性 `KEYCODE_BACK`——只有布尔返回，没有逐帧 progress。`capacitor-back-passthrough` 仍能工作。

### 3. Activity 分层

用 [`host/MainActivity.java`](../host/MainActivity.java)，或照下面规则改自己的：

| API | 谁注册回调 | 裁决函数 |
| --- | --- | --- |
| ≥ 34 | **`PredictiveBack.start()`**（插件） | `window.__HYBRID_BACK__()` → `goBack()` / `finish()` |
| < 34 | `MainActivity` 的 `OnBackPressedCallback` | `window.__STX_BACK__()` |

**绝不要两边都注册。** `WindowOnBackInvokedDispatcher.getTopCallback()`（A17 r1 L492）同优先级只保留最后注册的回调；androidx 的 `OnBackPressedDispatcher` 在 API 33+ 会经 `OnBackInvokedDefaultInput` 落进同一个 dispatcher，把插件回调盖掉，结果就是「有布尔、没进度」。

> Capacitor 版本自适应：若 `BridgeActivity` 不再继承 `AppCompatActivity`，去掉 `OnBackPressedCallback` 分支与 androidx import；若 `getBridge()` 不公开，改用 protected `bridge` 字段（见 `mobile/scripts/setup-android.mjs` 的同款探测）。

## 二、Web 层：多级路由映射

```ts
(window as any).__HYBRID_BACK__ = () => {
  if (sheetOpen())   { closeSheet();   return true; }  // 顶层浮层
  if (dialogOpen())  { closeDialog();  return true; }  // 模态
  if (router.canGoBack()) { router.back(); return true; } // 二级/多级路由
  return false;                                       // 交给原生
};

const cap = await PredictiveBack.isAvailable();
if (cap.available) await PredictiveBack.start();
```

姿态渲染（[`host/predictive-back-bridge.ts`](../host/predictive-back-bridge.ts) 已封装）：

| 阶段 | 事件 | 网页动作 |
| --- | --- | --- |
| 起手 | `backStarted` | 冻结当前 pose，记录 `swipeEdge` |
| 拖拽 | `backProgressed` | `computePredictiveBackFrame(progress, edge, width, isDark)` → `translate3d + scale + borderRadius + scrimAlpha` |
| 松手取消 | `backCancelled` | 弹簧回 0（实验田 `animateCancelToZero`，参数 `stiffness=1500, damping=1.0`） |
| 松手提交 | `backInvoked` | `__HYBRID_BACK__` 裁决 + `computePredictiveBackPostCommitFrame` 出场 |

**多级路由的叠加方式**：AOSP 只描述「一对 Activity」，网页要把 `progress` 映射到自己的路由栈——顶层弹层/底页用缩放+scrim；二级路由用「关闭页缩放 + 下层页 `enteringTranslateX` 进场」。这层映射必须网页侧自己做，插件只负责把系统真值送过来。

`progress` 已由系统 `BackProgressAnimator` 弹簧平滑并规范化到 [0,1]（`SCALE_FACTOR=100f`，输出前除以 100），不要再做一次缓动。

## 三、主题色（可选）

```ts
import { MaterialYou } from 'capacitor-material-you';

const apply = async () => {
  const r = await MaterialYou.getSystemColors();
  if (r.source === 'monet') setTokens(r.isDark ? r.dark! : r.light!);
  else if (r.seedHex) setTokens(generateFromSeed(r.seedHex));
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) apply(); });
```

系统色只在用户改壁纸后变，且应用必然先退到后台，所以回前台重取即可。浏览器/旧设备自动返回 `source:'none'` 或壁纸种子，业务无需分支。

## 四、导航模式对照

| | 手势导航 | 三键导航 |
| --- | --- | --- |
| **走插件桥** | 系统缩放让位，网页层是唯一一层 ✅ | 有 `EDGE_NONE` + `BUTTON_SPRING_STIFFNESS=100` 的短促按钮弹簧，看不到拖拽质感 |
| **纯网页模拟（不装插件）** | 系统 cross-activity 缩放与网页动画叠加 ❌ | 不产生边缘手势，可安全体验 ✅ |

即：**装了插件就不需要切三键**；只有坚持零原生改动、把动画纯做进网页里时，三键才是避开冲突的办法。

## 五、自检

```bash
node scripts/verify.mjs
```

覆盖：三插件目录完整性、package.json 字段、Java 注解与 `@PluginMethod` 列表、TS 事件名一致性、manifest 片段、文档交叉引用。

真机侧建议额外确认：
- `PredictiveBack.isAvailable()` 返回 `platformSupported / dispatcherPresent / registered` 全 true
- 拖拽时 `backProgressed` 事件持续到达、`progress` 单调且落在 [0,1]
- 取消时收到 `backCancelled`，提交时只收到一次 `backInvoked` 且无重复 `goBack()`

## 六、诚实留口

- 每帧 `notifyListeners` 的桥延迟、`BackProgressAnimator` 在 WebView 宿主上的表现**未做真机实测**，本手册是 A17 r1 源码级判定。
- `getFrameTimeMillis()` 在 A16 SDK 属 flagged API，插件反射读取，失败回退 `SystemClock.uptimeMillis()`（对 rAF 插值够用，非 Choreographer 精确帧时间）。
- 插件不提供 post-commit fling 速度值，网页侧沿用 `computePredictiveBackPostCommitFrame` 的默认参数。
- `capacitor-material-you` 的 31 角色里 `inverseSurface / inverseOnSurface / inversePrimary` 因 Material Components 1.12.0 未暴露对应 `R.attr`，由 Web 侧调色板生成补位。
