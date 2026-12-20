# capacitor-foreground-wake

把「WebView 后台不被冻」这件事交给系统，网页层继续用自己的 `Date.now()` 调度器。

## 解决什么

Web Worker 跑在 WebView 宿主进程里；Activity 进后台后，系统照样能冻结整个进程，
Worker 的 200ms 心跳一起停。所以「起一个 Worker 就不会被降频」只在桌面浏览器成立。

平台侧的解法是两件一起做（AOSP `android-17.0.0_r1`）：

- `PowerManager.PARTIAL_WAKE_LOCK` —— CPU 保持运行、屏幕可熄灭（`PowerManager.java`）；
- `startForeground()` + `specialUse` 前台服务 —— 进程升到前台优先级（`Service.java`、
  `ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE`，API 34+ 必须显式声明 type）。

Android 14 起还要求 manifest 同时声明
`android:foregroundServiceType="specialUse"`、`FOREGROUND_SERVICE_SPECIAL_USE` 权限与
`android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE` property；Android 13 起前台通知要
`POST_NOTIFICATIONS` 才可见。本插件的 library manifest 已全部声明，`cap sync` 合并进宿主。

## 接口

```ts
import { ForegroundWake } from 'capacitor-foreground-wake';

const cap = await ForegroundWake.isAvailable();
if (cap.available) {
  await ForegroundWake.start({
    heartbeatMs: 1000,          // 0 关闭心跳，锁与服务仍在
    title: '专注进行中',
    text: '计时保持中 · 点按返回应用',
    keepScreenOn: false,        // 默认只要 CPU，不强制亮屏
  });
}

ForegroundWake.addListener('heartbeat', ({ at, uptimeMillis, seq }) => {
  // 仅用于审计后台冻结造成的时间漂移，绝不用来推进状态机
});
ForegroundWake.addListener('wakeReleased', ({ reason }) => { /* taskRemoved 等 */ });

await ForegroundWake.setKeepScreenOn({ enabled: true });  // FLAG_KEEP_SCREEN_ON
await ForegroundWake.stop();
```

`start()` 幂等：重复调用只更新标题/文案/心跳间隔/亮屏标志，不会叠加锁。
`setKeepScreenOn()` 在 Activity 的 UI 线程上增删 `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON`。

## 浏览器降级

`src/web.ts` 用真正的 **Wake Lock API**（`navigator.wakeLock.request('screen')`）做降级，
并在 `visibilitychange` 回前台时重新申请；`isAvailable()` 需要安全上下文。
浏览器没有 CPU wake lock，所以 `serviceRunning` 恒为 `false`、状态形状与平台一致，
业务代码只需看 `available`，无需平台分支。心跳在浏览器侧由 `setInterval` 发出，
`uptimeMillis` 等于 `at`。

## 设计边界

- **单一真源仍是网页层**：本插件不计时、不推进状态，只保证 WebView 有 CPU 时间。
- 心跳是**旁证**不是时钟；`uptimeMillis` 供对照，不许用来算剩余时间。
- 仅一项编译依赖 `androidx.appcompat`（`Plugin.getActivity()` 返回 AppCompatActivity，Capacitor 未传递），前台通知用平台 `Notification.Builder`，不引 material / Kotlin。
- 全 Java，无 Kotlin；不改宿主主题、不注册返回回调。
- `PARTIAL_WAKE_LOCK` 无超时，必须与 `stop()` 成对；插件在 `handleOnDestroy` 兜底清理。

## 验证

```bash
npm install && npm run verify       # tsc --noEmit
```
真机项（本仓不含）：后台 10 分钟后回前台的 `heartbeat.seq` 连续性、
通知渠道可见性、API 34+ `specialUse` 合并结果，需 `adb` 与宿主 App 复核。
