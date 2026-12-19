# 系统通知：为什么补插件不如接官方件

> 适用：Capacitor WebView 壳里的单页网页应用（GapBell 及同类）。
> 结论：**不自研插件**，直接接 `@capacitor/local-notifications`；
> 本仓只写清接入口径与和另外两个新插件的边界。

## 一、为什么 `Notification API` 在 WebView 里不够

网页侧 `new Notification(...)` 由浏览器/系统 WebView 的**网页通知通道**处理：
在 Android WebView 里它不会变成状态栏通知，权限模型也和 App 的
`POST_NOTIFICATIONS` 不是一回事。AOSP `android-17.0.0_r1` 的
`NotificationManagerService` / `NotificationChannel` 是 App 级通道；
想要「锁屏可见、渠道可配、点按回应用」，必须由原生侧发。

`@capacitor/local-notifications` 已经把这层做完（渠道、`PendingIntent`、
精确/非精确调度、`POST_NOTIFICATIONS` 运行时申请），再自研一个
`capacitor-notification` 只会造第二份实现，违反本仓「四个插件各管一层、互不重叠」。

## 二、三步接入

```bash
npm install @capacitor/local-notifications
npx cap sync
```

```ts
import { LocalNotifications } from '@capacitor/local-notifications';

const perm = await LocalNotifications.checkPermissions();
if (perm.display !== 'granted') await LocalNotifications.requestPermissions();

await LocalNotifications.schedule({
  notifications: [{
    id: 9001,
    title: '一轮结束',
    body: '起身走走，喝口水。',
    schedule: { at: new Date(Date.now() + 90 * 60_000) },
    channelId: 'gapbell-session',
    smallIcon: 'ic_stat_gapbell',
  }],
});
```

宿主 manifest 由插件合并进来；Android 13 (API 33)+ 的
`android.permission.POST_NOTIFICATIONS` 是**运行时权限**，要在用户手势里申请，
别在 `load()` 里静默弹。需要精确到秒的触发时，再评估
`SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` 的上架口径——多数计时场景用非精确调度 +
前台服务心跳即可，不必碰精确闹钟。

## 三、与本仓 6 个插件的边界

| 能力 | 归谁 |
| --- | --- |
| 状态栏通知、渠道、定时触发 | `@capacitor/local-notifications`（外部官方件） |
| 前台服务**那一条常驻通知** | `capacitor-foreground-wake` 内部的 `Notification.Builder`，与业务通知不同渠道、不同 id |
| CPU 保活 / 心跳 | `capacitor-foreground-wake` |
| 音频焦点 / MediaSession | `capacitor-audio-focus` |
| 返回键 / 预测式返回动画 | `capacitor-back-passthrough` / `capacitor-predictive-back` |
| 系统色 / 边衬区 | `capacitor-material-you` / `capacitor-system-insets` |

`POST_NOTIFICATIONS` 在两个插件的 manifest 里都会声明，Gradle manifest 合并是**去重**语义，
不冲突；但运行时申请权限的代码应集中在宿主一处，避免两处同时弹。

## 四、降级与留口

- 普通浏览器：用网页 `Notification API` + 权限探测，`LocalNotifications` 在 web 实现里
  会退回网页通知；业务侧用 `isAvailable()` 风格的能力探测，不做平台分支。
- 通知**不负责计时**：`Date.now()` 绝对时间戳仍是网页状态机的唯一真源，
  通知只是到点提醒；后台能否准时由 `capacitor-foreground-wake` 保证。
- 真机项（本仓不含）：渠道可见性、点按回应用的 `PendingIntent`、
  API 33+ 权限弹窗时机，需宿主 App 复核。
