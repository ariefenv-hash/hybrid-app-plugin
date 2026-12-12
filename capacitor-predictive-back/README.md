# capacitor-predictive-back

把 Android 预测式返回（Predictive Back）的**逐帧进度**传进 Capacitor WebView，让网页应用自己绘制返回动画。

> 配套仓库：`capacitor-material-you`（主题色）、`capacitor-back-passthrough`（返回键布尔穿透）。
> 源码考证与 A17 r1 原文见 [`docs/PREDICTIVE-BACK-AOSP.md`](../docs/PREDICTIVE-BACK-AOSP.md)。

## 为什么需要它

Android 的预测式返回有两层，混淆这两层是混合开发里最常见的误判：

| 层 | 谁画 | 网页能否参与 |
| --- | --- | --- |
| 系统窗口动画（leash 缩放/位移/scrim） | `ShellBackAnimationRegistry` + `CrossActivityBackAnimation.kt`，画在 Surface 上 | ❌ 不能「既让系统画、又把 progress 给 JS」 |
| progress / swipeEdge / 提交判定 | 应用进程 `OnBackAnimationCallback` → `BackEvent` | ✅ 本插件把它逐帧推给 JS |

注册 `OnBackAnimationCallback` 会让框架走 `BackAnimationController` 的 **"App is handling back animation"** 分支，系统缩放 runner **让位**；同一个注册动作也把 `BackProgressAnimator` 弹簧平滑后的 `progress`（恒 [0,1]）交给应用。**所以是「接管」，不是「穿透系统动画」——值能过桥，动画层必须唯一。**

只读观察者 `PRIORITY_SYSTEM_NAVIGATION_OBSERVER` 不能替代：A17 r1 的 `ObserverOnBackAnimationCallback` 能收 `onBackStarted / onBackInvoked / onBackCancelled`，但**唯独没有 `onBackProgressed`**，且 `@hide` 仅系统组件可用。

## 安装

```bash
npm install <本仓库>/capacitor-predictive-back
npx cap sync
```

宿主 `AndroidManifest.xml` 的 `<application>` 必须加：

```xml
android:enableOnBackInvokedCallback="true"
```

否则 `WindowOnBackInvokedDispatcher.Checker` 拒绝注册（A17 r1 L770 明确提示该属性），平台回落一次性 `KEYCODE_BACK`，**完全没有 progress**。`ALWAYS_ENFORCE_PREDICTIVE_BACK` 是调试用系统属性，默认 0，不能指望。

要求：compileSdk 34+、API 34+（Android 14 / U）才有 `OnBackAnimationCallback`；低版本插件自动静默，`capacitor-back-passthrough` 接管布尔返回键。

## 关键互斥（最容易踩的坑）

`WindowOnBackInvokedDispatcher.getTopCallback()`（A17 r1 L492）在同优先级只保留**最后注册的一个**回调。因此启用本插件时，宿主 `MainActivity` **不能再注册** `androidx.activity.OnBackPressedCallback`（它在 API 33+ 会经由 `OnBackInvokedDefaultInput` 落进同一 dispatcher）。

推荐分工，见 [`host/MainActivity.java`](../host/MainActivity.java)：

- API ≥ 34：插件 `start()` 注册动画回调；`onBackInvoked()` 里用 `window.__HYBRID_BACK__()` 裁决 → `WebView.goBack()` / `finish()`。
- API < 34：MainActivity 注册原布尔穿透回调（走 `__STX_BACK__`）。

两层不冲突：布尔回答「回不回」，progress 回答「回的样子」。

## 使用

```ts
import { PredictiveBack } from 'capacitor-predictive-back';

// 1. Web 层先装裁决函数（返回 true = 已消费，原生不动）
(window as any).__HYBRID_BACK__ = () => {
  if (closeTopSheet()) return true;
  if (closeDialog()) return true;
  if (router.canGoBack()) { router.back(); return true; }
  return false; // 交给原生 goBack / finish
};

// 2. 注册
const cap = await PredictiveBack.isAvailable();
if (cap.available) await PredictiveBack.start();

// 3. 逐帧姿态（keepAlive 通道，一次订阅即可）
await PredictiveBack.addListener('backProgressed', (ev) => {
  // ev.progress 是系统弹簧规范化值；ev.swipeEdge: 'left' | 'right' | 'none'
  const frame = computePredictiveBackFrame(ev.progress, ev.swipeEdge, width, isDark);
  applyFrame(frame); // translate3d + scale + borderRadius + scrimAlpha
});

PredictiveBack.addListener('backCancelled', () => animateCancelToZero());
PredictiveBack.addListener('backInvoked', () => runPostCommitExit());
```

[`host/predictive-back-bridge.ts`](../host/predictive-back-bridge.ts) 给了一个可直接用的 Web 侧桥，把事件喂进 `md3e-try/drop-in/aosp/romSystemModules.ts` 的 `computePredictiveBackFrame` / `computePredictiveBackPostCommitFrame`（A17 r1 `CrossActivityBackAnimation.kt` 常量逐值一致）。

### 多级路由

网页维护自己的路由栈，把 `progress` 映射到「当前页的预返回姿态」：顶层弹层/底页 → 缩放+scrim；二级路由 → 关闭页缩放、下层页 `enteringTranslateX` 进场；`backInvoked` 才真正 pop。AOSP 不关心 Web 路由，这层映射必须网页侧自己叠。

## API

| 方法 / 事件 | 说明 |
| --- | --- |
| `isAvailable()` | `{available, platformSupported, dispatcherPresent, registered, sdkInt}` |
| `start()` | 注册 `OnBackAnimationCallback`（幂等）；API<34 或 dispatcher 缺失时 reject 并给出可操作原因 |
| `stop()` | 注销，系统动画分支重新可用 |
| `setDecision({enabled})` | 关掉原生 goBack/finish 回退，让 Web 全权处理（默认 true） |
| `reportConsumed({consumed})` | Web 回报消费结果（备用通道） |
| `getSystemCallbackCapabilities()` | 探测 A16 `SystemOnBackInvokedCallbacks` 两个 override 回调是否可用（反射，不硬编 API） |
| `startSystemNavigationObserver()` / `stop...()` | 在 `PRIORITY_SYSTEM_NAVIGATION_OBSERVER = -2` 注册/注销只读观察者 |
| `handoffToSystem({behavior})` | 让出 `PRIORITY_DEFAULT` 槽位，交还系统播放提前动画；`behavior`: `moveTaskToBack` / `finishAndRemoveTask` |
| `resume()` | 撤销 handoff，重新注册网页独占的动画回调 |
| `backStarted` | `{progress, swipeEdge, edgeCode, touchX, touchY, frameTimeMillis}` |
| `backProgressed` | 同上，约 60fps；插件侧按 8ms / Δ0.005 节流 |
| `backCancelled` | 手势取消，弹簧回 0 |
| `backInvoked` | 提交点；随即做 `__HYBRID_BACK__` 裁决 |
| `systemNavigationObserved` | 系统处理返回导航时收到（只读观察者，**无 progress**） |
| `systemBackHandoff` | `{behavior, progressAvailable:false}`，网页只能做非阻塞提示 |

## A16 三条系统回调：把返回交还系统

A16 新增 `PRIORITY_SYSTEM_NAVIGATION_OBSERVER`，以及 `SystemOnBackInvokedCallbacks.moveTaskToBackCallback(activity)` / `finishAndRemoveTaskCallback(activity)` 两个系统 override 回调；注册后系统播放相应的「返回主屏 / 跨任务」提前动画 [citation:56]。

因为 `getTopCallback()` 只保留 `PRIORITY_DEFAULT` 最后注册的一个，`handoffToSystem()` 会**先注销**本插件的 `OnBackAnimationCallback`，再注册系统 override；`resume()` 反向恢复。失败时自动重新注册动画回调，不会把返回键锁死。考证全文见 [`docs/PREDICTIVE-BACK-AOSP.md` §10](../docs/PREDICTIVE-BACK-AOSP.md)。

```ts
const cap = await PredictiveBack.getSystemCallbackCapabilities();
if (cap.available) await PredictiveBack.startSystemNavigationObserver();
await PredictiveBack.handoffToSystem({ behavior: 'moveTaskToBack' });
```

**handoff 期间没有 progress**：A17 r1 的 observer 接口有 `onBackStarted / onBackInvoked / onBackCancelled`，唯独没有 `onBackProgressed`，且系统窗口动画此时是唯一一层。网页侧收到 `systemBackHandoff` 只能做非阻塞提示，禁止画缩放动画——这正是「系统动画让位 ↔ 应用动画接管」的另一面。

## 三键导航

`OnBackAnimationCallback` 的 KDoc 写明「or back button has been pressed down」，`BackProgressAnimator` 有 `BUTTON_SPRING_STIFFNESS=100`，`BackEvent.EDGE_NONE=2`。三键下不产生边缘手势，因此**纯网页模拟**路线用三键可以避开系统缩放与网页动画叠加；**走本插件桥时不需要切三键**，因为系统缩放已让位，网页层是唯一一层（三键下反而只有一段短促按钮弹簧，看不到拖拽质感）。

## 浏览器降级

`PredictiveBackWeb` 用水平 pointer 拖拽模拟一次手势，方便在桌面浏览器调试同一套渲染代码；`isAvailable()` 恒 `available:false`，且不会自己调 `history.back()`。

## 已知限制

- 每帧 `notifyListeners` 的桥延迟、WebView 宿主上 `BackProgressAnimator` 的实际表现未做真机实测（结论为 A17 r1 源码级判定）。
- `getFrameTimeMillis()` 在 A16 SDK 属 flagged API，插件用反射读取，失败回退 `SystemClock.uptimeMillis()`；对 rAF 插值足够，但不是 Choreographer 精确帧时间。
- 插件不提供 post-commit fling 的速度值；网页侧可沿用 `computePredictiveBackPostCommitFrame` 的 `releaseVelocity` 默认参数。
- `SystemOnBackInvokedCallbacks` 为 A16+ platform 类、`SystemOverrideOnBackInvokedCallback` 为 `@hide`，插件统一反射调用；低版本 `getSystemCallbackCapabilities().available:false` 并带 `reason`，不假装支持。
