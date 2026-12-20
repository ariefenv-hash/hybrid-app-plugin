#!/usr/bin/env node
/**
 * 仓库自检：零依赖，node scripts/verify.mjs
 * 检查结构、声明一致性、原生/JS 事件名对齐、关键源码锚点与文档引用。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ok = [], bad = [];
const check = (cond, msg) => (cond ? ok : bad).push(msg);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const has = (p) => existsSync(join(ROOT, p));

const PLUGINS = {
  'capacitor-material-you': {
    java: 'android/src/main/java/com/materialyou/capacitor/MaterialYouPlugin.java',
    plugin: 'MaterialYou',
    methods: ['isAvailable', 'getSystemColors'],
  },
  'capacitor-back-passthrough': {
    java: 'android/src/main/java/com/getcapacitor/passthrough/BackPassthroughPlugin.java',
    plugin: 'BackPassthrough',
    methods: ['isAvailable', 'notifyBack', 'consumeBack'],
  },
  'capacitor-predictive-back': {
    java: 'android/src/main/java/com/getcapacitor/predictiveback/PredictiveBackPlugin.java',
    plugin: 'PredictiveBack',
    methods: ['isAvailable', 'start', 'stop', 'setDecision', 'reportConsumed',
              'getSystemCallbackCapabilities', 'startSystemNavigationObserver',
              'stopSystemNavigationObserver', 'handoffToSystem', 'resume'],
  },
  'capacitor-system-insets': {
    java: 'android/src/main/java/com/getcapacitor/insets/SystemInsetsPlugin.java',
    plugin: 'SystemInsets',
    methods: ['isAvailable', 'getInsets', 'getCapabilities', 'getSystemBarsAppearance',
              'start', 'stop', 'applyCssVariables'],
  },
  'capacitor-foreground-wake': {
    java: 'android/src/main/java/com/getcapacitor/foregroundwake/ForegroundWakePlugin.java',
    plugin: 'ForegroundWake',
    methods: ['isAvailable', 'start', 'stop', 'getState', 'setKeepScreenOn'],
  },
  'capacitor-audio-focus': {
    java: 'android/src/main/java/com/getcapacitor/audiofocus/AudioFocusPlugin.java',
    plugin: 'AudioFocus',
    methods: ['isAvailable', 'request', 'abandon', 'getState',
              'setMediaSessionMetadata', 'setPlaybackState'],
  },
};

// 1. 目录与 package.json
for (const [dir, spec] of Object.entries(PLUGINS)) {
  for (const f of ['package.json', 'tsconfig.json', 'README.md', 'src/index.ts',
                   'src/definitions.ts', 'src/web.ts', 'android/build.gradle',
                   'android/src/main/AndroidManifest.xml', spec.java]) {
    check(has(`${dir}/${f}`), `${dir}/${f}`);
  }
  const pkg = JSON.parse(read(`${dir}/package.json`));
  check(pkg.name === dir, `${dir}: package name`);
  check(pkg.capacitor?.android?.src === 'android', `${dir}: capacitor.android.src`);
  check(!!pkg.peerDependencies?.['@capacitor/core'], `${dir}: @capacitor/core peer`);
  check(pkg.type === 'module', `${dir}: ESM`);
  const gradle = read(`${dir}/android/build.gradle`);
  check(gradle.includes("implementation project(':capacitor-android')"), `${dir}: capacitor-android dep`);
  check(gradle.includes('namespace '), `${dir}: gradle namespace`);
  const java = read(`${dir}/${spec.java}`);
  check(java.includes(`@CapacitorPlugin(name = "${spec.plugin}")`), `${dir}: @CapacitorPlugin name`);
  for (const m of spec.methods) {
    check(new RegExp(`@PluginMethod\\s+public void ${m}\\(`).test(java), `${dir}: @PluginMethod ${m}`);
  }
  let depth = 0;
  for (const c of java.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')) {
    if (c === '{') depth++;
    if (c === '}') depth--;
  }
  check(depth === 0, `${dir}: Java brace balance (${depth})`);
  const idx = read(`${dir}/src/index.ts`);
  check(idx.includes(`registerPlugin<`), `${dir}: registerPlugin`);
  check(idx.includes(`'${spec.plugin}'`), `${dir}: plugin id`);
}

// 2. 预测式返回插件：Java 事件 <-> TS addListener 对齐
{
  const java = read('capacitor-predictive-back/' + PLUGINS['capacitor-predictive-back'].java);
  const defs = read('capacitor-predictive-back/src/definitions.ts');
  const events = [...java.matchAll(/notifyListeners\("(\w+)"/g)].map((m) => m[1]);
  const expected = ['backStarted', 'backProgressed', 'backCancelled', 'backInvoked',
                    'systemNavigationObserved', 'systemBackHandoff'];
  for (const e of expected) {
    check(events.includes(e), `Java emits ${e}`);
    check(defs.includes(`'${e}'`), `TS declares ${e}`);
  }
  check(events.length === expected.length, `event count ${events.length}`);
  check(java.includes('OnBackAnimationCallback'), 'uses OnBackAnimationCallback');
  check(java.includes('PRIORITY_DEFAULT'), 'registers at PRIORITY_DEFAULT');
  check(java.includes('Build.VERSION.SDK_INT >= 34'), 'API 34 guard');
  check(java.includes('__HYBRID_BACK__'), 'boolean decision handler');
  check(java.includes('MIN_EMIT_INTERVAL_MS'), 'progress throttle');
  check(!java.includes('EDGE_NONE'), 'numeric edge mapping (no flagged constant)');
  // 第二块：A16 系统回调三条能力
  for (const k of ['SystemOnBackInvokedCallbacks', 'moveTaskToBackCallback',
                   'finishAndRemoveTaskCallback', 'PRIORITY_SYSTEM_NAVIGATION_OBSERVER = -2',
                   'L469-470', 'L433-438', 'L387', 'handoffToSystem', 'resume']) {
    check(java.includes(k), `A16 system-callback anchor ${k}`);
  }
  for (const m of ['getSystemCallbackCapabilities', 'startSystemNavigationObserver',
                   'stopSystemNavigationObserver', 'handoffToSystem', 'resume']) {
    check(defs.includes(`${m}(`), `TS declares ${m}`);
  }
  check(java.includes('registerAnimationCallback'), 'extracted re-arm helper');

  // 第一块：Insets 真源锚点
  {
    const ij = read('capacitor-system-insets/' + PLUGINS['capacitor-system-insets'].java);
    const idefs = read('capacitor-system-insets/src/definitions.ts');
    const iweb = read('capacitor-system-insets/src/web.ts');
    for (const k of ['WindowInsetsCompat', 'Type.statusBars()', 'Type.navigationBars()',
                     'Type.ime()', 'Type.systemGestures()', 'Type.displayCutout()',
                     'Type.systemBars()', 'getRootWindowInsets',
                     'APPEARANCE', 'isEdgeToEdgeEnforced', 'insetsChanged',
                     '--aosp-inset-', 'androidx.core:core']) {
      check(ij.includes(k), `Insets Java anchor ${k}`);
    }
    for (const k of ['statusBars', 'navigationBars', 'mandatorySystemGestures',
                     'displayCutout', 'systemBars', 'edgeToEdgeEnforced', 'insetsChanged']) {
      check(idefs.includes(k), `Insets TS anchor ${k}`);
    }
    check(iweb.includes('env(safe-area-inset-top)'), 'Insets web fallback via CSS env');
    check(!ij.includes('placeholder, never used'), 'no placeholder dead code');
    const idoc = read('docs/INSETS-AOSP.md');
    for (const k of ['L1893', 'L2027', 'L2051', 'L2136', 'L65', 'L71', '94b4c163']) {
      check(idoc.includes(k), `INSETS-AOSP anchor ${k}`);
    }
  }

  // 3. 宿主互斥与 manifest
  const act = read('host/MainActivity.java');
  check(act.includes('Build.VERSION.SDK_INT < 34'), 'host: API split');
  check(act.includes('PredictiveBack.start()'), 'host: defers to plugin on >=34');
  check(act.includes('__STX_BACK__'), 'host: legacy boolean handler');
  const mf = read('host/AndroidManifest.snippet.xml');
  check(mf.includes('android:enableOnBackInvokedCallback="true"'), 'manifest: enableOnBackInvokedCallback');

  // 4. Web 桥与考证文档
  const bridge = read('host/predictive-back-bridge.ts');
  check(bridge.includes('computePredictiveBackFrame'), 'bridge: A17 frame fn');
  check(bridge.includes('computePredictiveBackPostCommitFrame'), 'bridge: post-commit fn');
  check(bridge.includes('__HYBRID_BACK__'), 'bridge: decision handler');
  const doc = read('docs/PREDICTIVE-BACK-AOSP.md');
  for (const k of ['94b4c163', 'L482', 'L730', 'L492', 'L770', 'SCALE_FACTOR',
                   'ObserverOnBackAnimationCallback', 'SystemOnBackInvokedCallbacks',
                   'L63', 'L77', 'L387']) {
    check(doc.includes(k), `AOSP doc anchor ${k}`);
  }
  const integ = read('docs/INTEGRATION.md');
  for (const k of ['enableOnBackInvokedCallback', 'getTopCallback', '__HYBRID_BACK__',
                   '三键', 'handoffToSystem', 'SystemInsets', 'edgeToEdgeEnforced']) {
    check(integ.includes(k), `INTEGRATION anchor ${k}`);
  }
}

// 4b. C1 落点确认：菜单动画目标表 / 多级裁决 / 文档交叉引用
{
  const b = read('host/predictive-back-bridge.ts');
  const c1 = read('docs/C1-MENU-ANIMATION-LANDING.md');
  for (const k of ['MENU_ANIMATION_TARGETS', 'decideMenuBack', 'progressOwner',
                   'MenuBackStack', 'customTransition']) {
    check(b.includes(k), `C1 bridge 缺 ${k}`);
  }
  for (const k of ['MDC 1.10.0+', 'MaterialBackOrchestrator', 'Progress API',
                   'OnBackAnimationCallback', 'progressAvailable', 'computePredictiveBackFrame',
                   '二选一', 'SCALE_FACTOR']) {
    check(c1.includes(k), `C1 文档缺 ${k}`);
  }
  check(read('README.md').includes('C1-MENU-ANIMATION-LANDING.md'), 'C1 README 未交叉引用');
  check(read('docs/INTEGRATION.md').includes('C1-MENU-ANIMATION-LANDING.md'), 'C1 INTEGRATION 未交叉引用');
}

// 4c. 长时运行两插件：平台真源锚点 / manifest / 浏览器降级 / 事件名
{
  const wj = read('capacitor-foreground-wake/' + PLUGINS['capacitor-foreground-wake'].java);
  const ws = read('capacitor-foreground-wake/android/src/main/java/com/getcapacitor/foregroundwake/ForegroundWakeService.java');
  const wm = read('capacitor-foreground-wake/android/src/main/AndroidManifest.xml');
  const wd = read('capacitor-foreground-wake/src/definitions.ts');
  const ww = read('capacitor-foreground-wake/src/web.ts');
  for (const k of ['WAKE_LOCK', 'FOREGROUND_SERVICE_SPECIAL_USE', 'POST_NOTIFICATIONS',
                   'startForegroundService', 'FLAG_KEEP_SCREEN_ON', 'notifyListeners',
                   'heartbeat', 'wakeReleased', 'handleOnDestroy']) {
    check(wj.includes(k), `Wake Java 锚点 ${k}`);
  }
  for (const k of ['PARTIAL_WAKE_LOCK', 'startForeground(', 'FOREGROUND_SERVICE_TYPE_SPECIAL_USE',
                   'NotificationChannel', 'START_STICKY', 'uptimeMillis', 'buildNotification']) {
    check(ws.includes(k), `Wake Service 锚点 ${k}`);
  }
  for (const k of ['android.permission.WAKE_LOCK', 'android.permission.FOREGROUND_SERVICE',
                   'FOREGROUND_SERVICE_SPECIAL_USE', 'POST_NOTIFICATIONS',
                   'foregroundServiceType="specialUse"', 'PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
                   'ForegroundWakeService']) {
    check(wm.includes(k), `Wake manifest 锚点 ${k}`);
  }
  for (const k of ['wakeLock', "request('screen')", 'visibilitychange', 'web-wake-lock',
                   'heartbeat', 'wakeReleased']) {
    check(ww.includes(k), `Wake web 降级锚点 ${k}`);
  }
  for (const k of ['ForegroundWakeHeartbeatEvent', 'ForegroundWakeReleasedEvent',
                   'ForegroundWakeOptions', 'ForegroundWakeState', 'uptimeMillis', 'serviceType']) {
    check(wd.includes(k), `Wake TS 锚点 ${k}`);
  }
  check(!wj.includes('private boolean hasPermission'), 'Wake 不覆写 Plugin.hasPermission 降可见性');
  check(wj.includes('private boolean isPermissionGranted'), 'Wake 用独立权限判定名');
  check(read('capacitor-foreground-wake/android/build.gradle').includes('androidx.appcompat'), 'Wake 声明 appcompat 编译依赖');
  check(read('capacitor-foreground-wake/README.md').includes('PARTIAL_WAKE_LOCK'), 'Wake README 回源');

  const aj = read('capacitor-audio-focus/' + PLUGINS['capacitor-audio-focus'].java);
  const ad = read('capacitor-audio-focus/src/definitions.ts');
  const aw = read('capacitor-audio-focus/src/web.ts');
  for (const k of ['AUDIOFOCUS_GAIN', 'AudioFocusRequest.Builder', 'setWillPauseWhenDucked', 'setAcceptsDelayedFocusGain', 'AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK',
                   'AudioAttributes.USAGE_MEDIA', 'MediaSession', 'PlaybackState',
                   'MediaMetadata', 'abandonAudioFocusRequest', 'audioFocusChange',
                   'DUCK_SCALE = 0.35', 'AUDIOFOCUS_REQUEST_DELAYED', 'handleOnDestroy']) {
    check(aj.includes(k), `AudioFocus Java 锚点 ${k}`);
  }
  for (const k of ['lossTransientCanDuck', 'duckScale', 'MediaSessionMetadata',
                   'MediaPlaybackState', 'requestMethod', 'focusChangeInt']) {
    check(ad.includes(k), `AudioFocus TS 锚点 ${k}`);
  }
  for (const k of ['navigator as any', 'mediaSession', 'MediaMetadata', 'no-media-session']) {
    check(aw.includes(k), `AudioFocus web 降级锚点 ${k}`);
  }
  check(!aj.includes('setAcceptsDelayedFocus('), 'AudioFocus 不使用不存在的 setAcceptsDelayedFocus');
  check(read('capacitor-audio-focus/README.md').includes('AudioFocusRequest.Builder'), 'AudioFocus README 回源');
  check(!read('capacitor-audio-focus/android/src/main/AndroidManifest.xml').includes('uses-permission'),
        'AudioFocus 不申请权限（与 Wake 分工）');
}

// 4d. 单页预测式返回体验增强 + 通知接入口径
{
  const b = read('host/single-page-back-bridge.ts');
  const ex = read('docs/PREDICTIVE-BACK-EXPERIENCE.md');
  const nt = read('docs/NOTIFICATIONS.md');
  for (const k of ['SHEET_BACK_TARGETS', 'decideSinglePageBack', 'installSinglePageBackBridge',
                   'applySheetProgress', 'immersiveOverlay', 'MAX_SCALE = 0.85',
                   'INITIAL_ENTERING_SCALE = 0.95', '__HYBRID_BACK__', 'backStarted',
                   'backProgressed', 'backCancelled', 'backInvoked', 'systemBackHandoff',
                   'PredictiveBack.start', 'PredictiveBack.stop', 'progressAvailable']) {
    check(b.includes(k), `单页桥缺 ${k}`);
  }
  for (const k of ['C1-MENU-ANIMATION-LANDING.md', 'SCALE_FACTOR', 'immersiveOverlay',
                   '不做二次缓动', '交还原生', 'applySheetProgress']) {
    check(ex.includes(k), `体验增强文档缺 ${k}`);
  }
  for (const k of ['@capacitor/local-notifications', 'POST_NOTIFICATIONS', 'Notification API',
                   'capacitor-foreground-wake', 'Date.now()', 'SCHEDULE_EXACT_ALARM']) {
    check(nt.includes(k), `通知文档缺 ${k}`);
  }
  check(read('README.md').includes('PREDICTIVE-BACK-EXPERIENCE.md'), 'README 未引用体验增强文档');
  check(read('README.md').includes('docs/NOTIFICATIONS.md'), 'README 未引用通知文档');
  check(read('docs/INTEGRATION.md').includes('PREDICTIVE-BACK-EXPERIENCE.md'), 'INTEGRATION 未引用体验增强');
  check(read('docs/INTEGRATION.md').includes('NOTIFICATIONS.md'), 'INTEGRATION 未引用通知口径');
}

// 4e. CI：自检与插件类型检查必须自动跑（不改宿主、不产出 APK）
{
  const wf = read('.github/workflows/verify.yml');
  for (const k of ['node scripts/verify.mjs', 'tsc -p', 'setup-node',
                   'actions/checkout', 'capacitor-foreground-wake', 'capacitor-audio-focus']) {
    check(wf.includes(k), `CI 缺 ${k}`);
  }
  // Capacitor 8: Plugin.getActivity() 返回 AppCompatActivity，使用该方法的插件必须显式声明编译依赖
  for (const d of ['capacitor-foreground-wake', 'capacitor-predictive-back', 'capacitor-system-insets']) {
    check(read(`${d}/android/build.gradle`).includes('androidx.appcompat'), `${d}: appcompat 编译依赖`);
  }
  check(read('README.md').includes('scripts/verify.mjs'), 'README 未写自检命令');
}

// 5. 顶层
for (const f of ['README.md', 'LICENSE', '.gitignore', 'docs/INTEGRATION.md',
                 'docs/C1-MENU-ANIMATION-LANDING.md', 'docs/PREDICTIVE-BACK-EXPERIENCE.md',
                 'docs/NOTIFICATIONS.md',
                 'docs/PREDICTIVE-BACK-AOSP.md', 'docs/INSETS-AOSP.md', 'docs/SOURCES.md',
                 'host/MainActivity.java', 'host/predictive-back-bridge.ts',
                 'host/single-page-back-bridge.ts',
                 'host/AndroidManifest.snippet.xml', '.github/workflows/verify.yml']) check(has(f), `root: ${f}`);

// 6. 文件计数
function walk(d) {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(ROOT).filter(
  (p) => !p.includes('/node_modules/') && !p.includes('/dist/') && !p.includes('/.git/'),
);
console.log(`\n  文件 ${files.length} · 通过 ${ok.length} · 失败 ${bad.length}`);
if (bad.length) {
  for (const b of bad) console.log('  FAIL ' + b);
  process.exit(1);
}
console.log('  ✅ 结构 / 声明 / 事件名 / 源码锚点 / 文档引用 全绿');
