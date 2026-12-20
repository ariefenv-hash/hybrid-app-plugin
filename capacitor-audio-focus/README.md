# capacitor-audio-focus

给 Capacitor WebView 补齐「音频焦点 + MediaSession」这一层系统能力。

## 解决什么

WebView 里的 `AudioContext` 能合成声音，但拿不到系统音频焦点：别的 App 开始播放时
系统不会通知你，锁屏/耳机/车机也没有可识别的媒体会话。AOSP `android-17.0.0_r1`
的 `AudioManager.java` 定义了一套完整的焦点协商：`AUDIOFOCUS_GAIN`（1）、
`AUDIOFOCUS_REQUEST_GRANTED`（1）、`AUDIOFOCUS_REQUEST_DELAYED`（2）、
`AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 等。API 26+ 用
`AudioFocusRequest.Builder`（`setAcceptsDelayedFocusGain` 为延迟焦点的平台方法名），以下只能用 `requestAudioFocus(...)` 弃用重载。

两条路径共用**同一个** `OnAudioFocusChangeListener`，WebView 收到的事件名一致。

## 接口

```ts
import { AudioFocus } from 'capacitor-audio-focus';

const cap = await AudioFocus.isAvailable();
if (cap.available) {
  await AudioFocus.request({
    usage: 'media', contentType: 'music',
    willPauseWhenDucked: false,   // 连续白噪音要自己淡出，不交给平台暂停
    acceptsDelayedFocus: true,
  });
  await AudioFocus.setMediaSessionMetadata({ title: '间隔铃 · 深海粉红噪音', artist: 'GapBell' });
  await AudioFocus.setPlaybackState({ playing: true, positionMs: 0 });
}

AudioFocus.addListener('audioFocusChange', ({ change, duckScale, focusChangeInt }) => {
  if (change === 'lossTransientCanDuck') gainTarget(duckScale); // 0.35
  if (change === 'gain') gainTarget(1);
});

await AudioFocus.abandon();
```

`duckScale = 0.35` 是**建议目标增益**，与 Web 侧白噪音闪避的 35% 对齐；
插件不改 `AudioContext`、不做音量渐变，渐变仍由 Web 侧
`linearRampToValueAtTime` / `exponentialRampToValueAtTime` 负责（防咔哒声）。

`PlaybackState` 发布 `STATE_PLAYING=3` / `STATE_PAUSED=2`，`MediaMetadata` 写入
`METADATA_KEY_TITLE/ARTIST/ALBUM`；`ensureSession()` 惰性创建会话，
`handleOnDestroy()` 里 `setActive(false)` + `release()` + `abandonAudioFocusRequest`，
不泄漏焦点。

## 浏览器降级

`src/web.ts` 的 `isAvailable()` 恒为 `false`（浏览器没有 AudioManager），
`request()` 返回同一形状的空状态且不发事件；但 `navigator.mediaSession` 存在时，
仍会把 metadata / playbackState 写进浏览器自己的媒体 UI。
业务代码只看 `available` 即可，无需平台分支。

## 设计边界

- 零额外原生依赖：`AudioManager` / `AudioFocusRequest` / `MediaSession` 全是平台类，不引 androidx。
- 全 Java，无 Kotlin；不改宿主主题、不注册返回回调、不申请运行时权限。
- 焦点事件是**意图通知**，不是强制执行；是否 duck / pause 由 Web 侧决定。
- 取值与事件名回源 AOSP `android-17.0.0_r1`，近似不伪装成精确。

## 验证

```bash
npm install && npm run verify       # tsc --noEmit
```
真机项（本仓不含）：来电/导航播报时的 `lossTransientCanDuck`、锁屏媒体控件、
API 25 弃用重载路径，需宿主 App 复核。
