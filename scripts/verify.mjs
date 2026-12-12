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
    methods: ['isAvailable', 'start', 'stop', 'setDecision', 'reportConsumed'],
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
  const expected = ['backStarted', 'backProgressed', 'backCancelled', 'backInvoked'];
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
  for (const k of ['94b4c163', 'L482', 'L730', 'L492', 'L770', 'SCALE_FACTOR', 'ObserverOnBackAnimationCallback']) {
    check(doc.includes(k), `AOSP doc anchor ${k}`);
  }
  const integ = read('docs/INTEGRATION.md');
  for (const k of ['enableOnBackInvokedCallback', 'getTopCallback', '__HYBRID_BACK__', '三键']) {
    check(integ.includes(k), `INTEGRATION anchor ${k}`);
  }
}

// 5. 顶层
for (const f of ['README.md', 'LICENSE', '.gitignore', 'docs/INTEGRATION.md',
                 'docs/PREDICTIVE-BACK-AOSP.md', 'docs/SOURCES.md',
                 'host/MainActivity.java', 'host/predictive-back-bridge.ts',
                 'host/AndroidManifest.snippet.xml']) check(has(f), `root: ${f}`);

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
