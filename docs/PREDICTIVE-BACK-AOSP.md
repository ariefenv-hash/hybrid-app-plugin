# 预测式返回：A17 官方原文考证摘要

完整报告见对话交付的 `混合开发预测式返回_源码考证.md`；本文件是仓库内自包含摘要，所有行号指向 **BFSU `platform/frameworks/base.git @ android-17.0.0_r1`（commit `94b4c163`）** 官方原文。

## 1. 应用进程决定走哪条分支

`WindowOnBackInvokedDispatcher.setTopOnBackInvokedCallback()`：

```java
callbackInfo = new OnBackInvokedCallbackInfo(
        iCallback, priority,
        callback instanceof OnBackAnimationCallback,   // ← L482
        overrideAnimation);
mWindowSession.setOnBackInvokedCallbackInfo(mWindow, callbackInfo);
```

`OnBackInvokedCallbackInfo.isAnimationCallback()` 直接返回该字段。

`BackNavigationController.java L295 / L302`：
```java
infoBuilder.setAnimationCallback(callbackInfo.isAnimationCallback());
infoBuilder.setAppProgressAllowed(canInterruptInView && !transferGestureToEmbedded
        && callbackInfo.isAnimationCallback());
```
非 system callback → `backType = BackNavigationInfo.TYPE_CALLBACK`（=4）。

## 2. Shell：系统动画与应用动画互斥

`BackAnimationController.java L725-732`（"App is handling back animation" 注释在 L730）：
```java
final boolean shouldDispatchToAnimator = shouldDispatchToAnimator();
if (shouldDispatchToAnimator) {
    if (!mShellBackAnimationRegistry.startGesture(backType)) mActiveCallback = null;
    requestTopUi(true, backType); tryPilferPointers();
} else {
    mActiveCallback = mBackNavigationInfo.getOnBackInvokedCallback();
    // App is handling back animation. Cancel system animation latency tracking.
    cancelLatencyTracking();
    tryDispatchOnBackStarted(mActiveCallback, touchTracker.createStartEvent(null));
}
```
`shouldDispatchToAnimator() = mBackNavigationInfo.isPrepareRemoteAnimation()`（L784）。

`ShellBackAnimationRegistry` 里 `TYPE_CROSS_ACTIVITY` 挂 `CrossActivityBackAnimation.kt` 的 runner、`TYPE_RETURN_TO_HOME` 等各挂一套。注册动画 callback 后这套**不启动**：这就是「拿到 progress 的代价是系统动画让位」。

## 3. progress 到应用

`BackAnimationController.onMove()` L760：
```java
final BackMotionEvent backEvent = mCurrentTracker.createProgressEvent();
dispatchOnBackProgressed(mActiveCallback, backEvent);  // → callback.onBackProgressed(backEvent)
```

`WindowOnBackInvokedDispatcher` L613-615：
```java
WindowOnBackInvokedDispatcher.this.onBackStarted(mCallback.get(),
        BackEvent.fromBackMotionEvent(backEvent), /* observerOnly */ false);
if (callback != null) {
    mProgressAnimator.onBackStarted(backEvent, callback::onBackProgressed, callback);
}
```

`BackProgressAnimator.java`：
- 头注释：*drives the predictive back progress with a spring*
- `SCALE_FACTOR = 100f`（L48），输出前除以 100，*apps always receive progress values in [0, 1]*（L46）
- `mGestureSpringForce = STIFFNESS_MEDIUM / DAMPING_RATIO_NO_BOUNCY`
- `BUTTON_SPRING_STIFFNESS = 100` + `mButtonSpringForce`（三键按下）
- L240：`progress / SCALE_FACTOR, mLastBackEvent.getSwipeEdge(), frameTime`

`BackEvent.java`：`EDGE_LEFT=0 / EDGE_RIGHT=1 / EDGE_NONE=2`（L32-40），`getProgress() / getSwipeEdge() / getTouchX() / getTouchY() / getFrameTimeMillis()`（L118/142/149 等）。A16 r3 把后两者标 `@FlaggedApi`，A17 已毕业。

生命周期：`onBackStarted` → `onBackProgressed*` → `onBackCancelled()`（弹簧回 0）或 `onBackInvoked()`（progress animator 跑完才回调，L660）。

## 4. 只读观察者拿不到进度

`OnBackInvokedDispatcher.PRIORITY_SYSTEM_NAVIGATION_OBSERVER = -2`（L91）。

A17 新增 `@hide` 的 `ObserverOnBackAnimationCallback.java`：*「Privileged marker interface … only available to system components」*，通过 `forEachObserverCallback` 收到 `onBackStarted / onBackInvoked / onBackCancelled`（`WindowOnBackInvokedDispatcher` L390-445），且允许注册多个（A16 只许一个）。

**但接口里没有 `onBackProgressed`**。全文 `onBackProgressed` 出现处（L145/615/627/632）从不调用 `forEachObserverCallback`。加上 `@hide` + 仅系统组件，普通 APK 用不了。

→ 「不接管、不影响系统动画、还能白嫖进度」在 A17 官方 r1 不存在。

## 5. 启用开关

`WindowOnBackInvokedDispatcher.java`：
- `ENABLE_PREDICTIVE_BACK = persist.wm.debug.predictive_back != 0`（默认 1，L88）
- `ALWAYS_ENFORCE_PREDICTIVE_BACK = persist.wm.debug.predictive_back_always_enforce != 0`（默认 0，L90）
- `Checker` L770：*Set 'android:enableOnBackInvokedCallback="true"' in the application manifest*
- `isOnBackInvokedCallbackEnabled(activityInfo, applicationInfo, ...)` L791 起

不开 manifest → `Checker` 拒绝注册 → 回落 `KEYCODE_BACK`（一次性、无 progress）。

## 6. top callback 唯一

`getTopCallback()` L492-504：按优先级降序，同优先级取 `callbacks.get(callbacks.size()-1)`，只有一个被上报 WM。

→ 插件注册 `OnBackAnimationCallback` 会盖掉 MainActivity 的 `OnBackPressedCallback`，这就是 [`host/MainActivity.java`](../host/MainActivity.java) 按 API 34 分层的原因。

## 7. 常量（实验田已逐值对齐）

`CrossActivityBackAnimation.kt L666-671`：
```
MAX_SCALE = 0.85f
INITIAL_ENTERING_SCALE = 0.95f
MAX_SCRIM_ALPHA_DARK = 0.8f
MAX_SCRIM_ALPHA_LIGHT = 0.2f
SPRING_SCALE = 100f
postCommitFlingScale: STIFFNESS_LOW / DAMPING_RATIO_LOW_BOUNCY (L130-131)
```

`romSystemModules.ts` 的 `PREDICTIVE_BACK_AOSP17` 与之逐值一致；`computePredictiveBackFrame` / `computePredictiveBackPostCommitFrame` 即 `DefaultCrossActivityBackAnimation.kt` 的帧语义。

## 8. Capacitor 通道

`ionic-team/capacitor @ main`：
- `Plugin.java L591-595` `addListener` → `call.setKeepAlive(true)`，所以 `notifyListeners` 可每帧 `call.resolve(data)` 复用（L520-552）
- `Bridge.java L849` `eval()` = `mainHandler.post(() -> webView.evaluateJavascript(js, cb))`；`triggerWindowJSEvent` 为备通道（字符串拼接需转义，`notifyListeners` 更稳）
- `BridgeActivity.java` 全文没有 back 处理，不会与插件争

## 9. 证据分层

| 组 | 来源 | 份数 |
| --- | --- | --- |
| **A17 官方 r1** | BFSU `platform/frameworks/base.git @ android-17.0.0_r1` | 19 |
| A16 r3 | `aosp-mirror/platform_frameworks_base @ android-16.0.0_r3` | 19 |
| A17 系旁证 | `GrapheneOS/platform_frameworks_base @ 17` | 10 |
| AndroidX | `androidx/androidx @ androidx-main` | 3 |
| Capacitor | `ionic-team/capacitor @ main` | 4 |

官方 r1 与 `GrapheneOS @ 17` 的 10 份重叠文件**逐位完全相同**（含 `BackEvent.java 3f2c6efe`）；AndroidX `androidx-main` 已迁 `androidx.navigationevent`，**没有** `OnBackAnimationCallback`，故插件直接用 framework API，不依赖 androidx 版本。

取源通道与限流处理见 [`SOURCES.md`](./SOURCES.md)。
