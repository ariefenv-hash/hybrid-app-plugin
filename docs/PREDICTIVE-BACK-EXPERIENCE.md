# 预测式返回：单页 + 弹层/抽屉的体验增强落点

> 用户 2026-12-20 指令：「还是给预测式返回加上，毕竟这个可以进行一定程度上的体验增强」。
> 结论：**能加，而且不必有多级路由栈**。`capacitor-predictive-back` 提供的是系统
> progress 真值，把它映射到「顶层浮层」就是一层完整的体验增强；
> 落点是 `host/single-page-back-bridge.ts`（可直接复制到任何单页应用）。

## 一、和 C1 文档的关系

`docs/C1-MENU-ANIMATION-LANDING.md` 确认了四类官方入口与 4 条硬约束，
落点写的是「多级路由裁决 + computePredictiveBackFrame」。本文件补的是
**没有路由栈**的那一半：`decideMenuBack` 的栈里只有弹层/抽屉/沉浸式覆盖层时，
同一套 progress 该怎么用、哪些层不能被打断。

四条硬约束原样继承，不新增原生回调、不改事件名：

1. 系统窗口动画与 JS progress 二选一（注册 `OnBackAnimationCallback` 后系统让位）；
2. `handoffToSystem` 期间 `progressAvailable === false`，禁止画缩放层；
3. `capacitor-predictive-back` 与 `capacitor-back-passthrough` 必须一起设计（API 34 分层）；
4. progress 已由 `BackProgressAnimator` 弹簧平滑（`SCALE_FACTOR=100f`），**网页侧不再缓动**。

## 二、裁决表（单页应用的栈）

| 优先 | 层 | progress 用途 | 提交时 |
| --- | --- | --- | --- |
| 1 | `immersiveOverlay`（暗场微休息） | 只用极弱 scrim 提示，不缩放、不位移 | **Web 消费但不关闭**（返回键不该打断 10 秒闭眼） |
| 2 | `dialog`（统计 / 设置） | scale 0.85 上限 + scrim | 关弹窗 |
| 3 | `bottomSheet`（白噪音混音抽屉） | translateY + scrim | 收起抽屉 |
| 4 | `sideSheet` | translateX（按 `swipeEdge` 定方向） + scrim | 收起侧页 |
| 5 | 路由栈（若有） | 交给 `computePredictiveBackFrame` | `history.back()` |
| 6 | 无处可退 | 不画缩放 | `decide()` 返回 false，交还原生 |

`decideSinglePageBack(stack)` 直接产出可挂到 `window.__HYBRID_BACK__` 的裁决函数；
`installSinglePageBackBridge()` 把它与四个事件接好，返回 disposer。

关键点：**第 1 层不能返回 false**。一旦交还原生，系统窗口动画会把 Activity 缩掉或
`finish()`，微休息直接被打断；Web 消费掉手势、只给一层极弱 scrim 反馈，
是 C1 第 1 条约束下唯一不破坏沉浸感的做法。

## 三、progress 映射（不做二次缓动）

`applySheetProgress(progress, swipeEdge, width, target, isDark)` 返回
`translateX / scale / scrimAlpha / cornerRadius` 五个值，直接写进 `style`：

- `MAX_SCALE 0.85`、`INITIAL_ENTERING_SCALE 0.95`、
  `MAX_SCRIM_ALPHA_DARK 0.8 / LIGHT 0.2`、`SPRING_SCALE 100f`
  与 A17 r1 `CrossActivityBackAnimation.kt L666-671` 同源；
- `progress` 原样使用，乘系数、不套 easing、不跑 rAF 队列之外的补间；
- `swipeEdge` 只决定侧页方向，不改变数值；
- `immersiveOverlay` 的 scrim 系数压到 0.15 倍，避免暗场上再叠一层黑。

## 四、接入三步

```ts
import { installSinglePageBackBridge, decideSinglePageBack } from './single-page-back-bridge';

const disposer = await installSinglePageBackBridge({
  closing: sheetEl,
  scrim: scrimEl,
  isDark: () => true,
  target: () => currentSheetKind(),
  stack: () => ({ sheetOpen, dialogOpen, immersiveOverlay, routerCanGoBack: false }),
});
// 卸载时 await disposer();
```

1. 宿主 manifest 开 `android:enableOnBackInvokedCallback="true"`（`host/AndroidManifest.snippet.xml`）；
2. 用 `host/MainActivity.java` 的 API 34 分层，别两边都注册回调；
3. 网页层只装这一个桥，别再自己 `addEventListener('popstate')` 画返回动画。

浏览器里 `PredictiveBack.isAvailable()` 返回 `available:false`，桥直接跳过注册，
`__HYBRID_BACK__` 也不会污染普通网页。

## 五、如实留口

- 本轮是**落点与可复用桥**，未新增原生回调、未改插件事件名、未做真机拖拽实测；
  「每帧 notifyListeners 桥延迟 / WebView 宿主下 BackProgressAnimator 表现」仍按
  `docs/INTEGRATION.md` §七 的留口处理。
- 「体验增强」指手势驱动的属性动画，不是弹层自身的开合业务动画；
  两者不要叠在同一元素上。
- 沉浸式覆盖层「消费但不关闭」是产品裁决，不是 AOSP 规定；其它应用可改成
  「消费并提前结束」，但别改成返回 false。
