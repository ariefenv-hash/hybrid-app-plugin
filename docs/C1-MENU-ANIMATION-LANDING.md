# C1 · 预测式返回用于其它类型菜单动画的落点确认

> 依据：本轮前置《MD1/MD2 设计、流沙方块、混合插件》调研报告 §6、§8，
> 以及仓内 `docs/PREDICTIVE-BACK-AOSP.md`、`docs/INTEGRATION.md`、`host/predictive-back-bridge.ts`。
> 结论：**可以，而且官方已给四类入口；但必须走「应用自己画动画」分支，且有 4 条硬约束。**

## 一、四类官方入口

| 入口 | 现成动画 | 依赖 |
| --- | --- | --- |
| Bottom sheets | MDC 1.10.0+ 自带预测式返回动画 | `BottomSheetBehavior` 实现 `MaterialBackHandler` |
| Side sheets | 同上 | side sheet 的 `Sheet` 接口实现 `MaterialBackHandler` |
| Search | 同上 | `SearchView` 实现 `MaterialBackHandler` |
| NavigationView（抽屉） | 无现成菜单动画，走自定义层 | `MaterialBackOrchestrator` 在 API 33+ 注册回调，API 34+ 由 `Api34BackCallbackDelegate` 转发完整四方法 |

`MaterialBackOrchestrator` 只负责**回调注册与转发**，不画菜单动画；动画仍由应用侧消费 progress 自绘。

## 二、自定义层（应用自己画动画）

- AndroidX Activity 1.8.0-alpha01+ **Progress API**：
  `handleOnBackStarted` / `handleOnBackProgressed` / `handleOnBackCancelled` 可对任意对象做属性动画；
- Android 14+ 配 AndroidX Transitions 1.5.0-alpha01：
  `TransitionManager.controlDelayedTransition` 播自定义转场；
- 平台侧 `OnBackAnimationCallback`（API 34）：`onBackStarted / Progressed / Cancelled / Invoked`；
- 系统默认另有 back-to-home / cross-activity / cross-task 三类动画。

## 三、4 条硬约束（来自仓内 A17 r1 考证）

1. **系统窗口动画与 JS progress 二选一**：`ShellBackAnimationRegistry` 画在 Surface；
   注册 `OnBackAnimationCallback` 后系统缩放 runner 让位（`PREDICTIVE-BACK-AOSP.md` L36-39
   的「App is handling back animation」分支）。
2. `PRIORITY_SYSTEM_NAVIGATION_OBSERVER` 的**只读观察者没有 `onBackProgressed`**，不能替代；
   `handoffToSystem` 期间 `progressAvailable === false`，网页只能做非阻塞提示，禁止画缩放层。
3. `OnBackAnimationCallback` 与 `OnBackPressedCallback` 争抢同一 dispatcher 的 top callback，
   `capacitor-predictive-back` 与 `capacitor-back-passthrough` 必须一起设计
   （`host/MainActivity.java` 已按 API 34 分层解决）。
4. `progress` 已由系统 `BackProgressAnimator` 弹簧平滑并规范化到 [0,1]（`SCALE_FACTOR=100f`），
   网页侧**不要再做一次缓动**；事件与 TS 事件名必须逐一对齐（`scripts/verify.mjs` 已断言）。

## 四、默认方案落点（本仓既有件）

**落点 = `host/predictive-back-bridge.ts` 的 `window.__HYBRID_BACK__` 多级路由裁决
+ `computePredictiveBackFrame` / `computePredictiveBackPostCommitFrame`。**

| 阶段 | 事件 | 网页动作 |
| --- | --- | --- |
| 起手 | `backStarted` | 冻结当前 pose，记录 `swipeEdge` |
| 拖拽 | `backProgressed` | `computePredictiveBackFrame(progress, edge, width, isDark)` → translate3d + scale + borderRadius + scrimAlpha |
| 松手取消 | `backCancelled` | 弹簧回 0 |
| 松手提交 | `backInvoked` | 多级裁决 + `computePredictiveBackPostCommitFrame` 出场 |

本轮把落点显式化为两个导出（不改现有监听器与插件行为）：

- `MENU_ANIMATION_TARGETS`：四类入口 + 自定义层的登记，`progressOwner: 'mdc' | 'app'`
  标明哪些必须应用自己画动画；
- `decideMenuBack(stack)`：顶层浮层 → 模态 → 路由栈 → 交还原生的裁决函数，
  可直接作为 `installPredictiveBackBridge({ decide })` 的 `opts.decide`。

**多级菜单的叠加方式**：AOSP 只描述一对 Activity；网页要把 progress 映射到自己的菜单栈——
顶层弹层/底页用缩放 + scrim，二级菜单用「关闭页缩放 + 下层页 `enteringTranslateX` 进场」。
这层映射网页侧自己做，插件只负责把系统真值送过来。

## 五、如实留口

- 本轮是**落点确认与显式化**，未新增原生回调、未改事件名、未做真机拖拽实测；
  「每帧 notifyListeners 桥延迟 / WebView 宿主下 BackProgressAnimator 表现」仍按
  `docs/INTEGRATION.md` §七 的留口处理。
- 「菜单动画」指返回手势驱动的属性动画，不是菜单自身打开/关闭的业务动画。
- MDC 1.10.0+ 的现成动画属 Android 组件层；本仓是 Capacitor WebView 壳，
  网页侧菜单一律按自定义层（progress 交给 JS）设计，不与系统窗口动画叠加。
