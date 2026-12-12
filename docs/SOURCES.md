# 真源与通道口径

## 基准

**AOSP `android-17.0.0_r1` 是唯一真值基准**；官方 Web 版（`@material/web`、官网曲线表）只作旁证；类原生 ROM 只作同源交叉验证。冲突时按源码落地并标注差异。

## 本仓库用到的源码

| 组 | 来源 | 用途 |
| --- | --- | --- |
| AOSP A17 r1 | BFSU `platform/frameworks/base.git @ android-17.0.0_r1`（`94b4c163`） | 预测式返回全部链路与常量 |
| AOSP A16 r3 | `aosp-mirror/platform_frameworks_base @ android-16.0.0_r3` | 差分对照（`@FlaggedApi` 毕业、observer 文档改写） |
| A17 系旁证 | `GrapheneOS/platform_frameworks_base @ 17` | 官方原文取不到时的替代（后证实与官方逐位相同） |
| AndroidX | `androidx/androidx @ androidx-main` | 确认 `OnBackPressedDispatcher` 已迁 `androidx.navigationevent`，无 `OnBackAnimationCallback` |
| Capacitor | `ionic-team/capacitor @ main` | `Plugin.notifyListeners` / `Bridge.eval` / `BridgeActivity` 能力核验 |
| Material Components | `com.google.android.material:material:1.12.0` | `DynamicColors.wrapContextIfAvailable` 与 31 个 `R.attr` |
| **A17 r1 Insets / 系统回调** | 同 BFSU 仓（`94b4c163`） | `core/java/android/view/WindowInsets.java`、`WindowInsetsController.java`、`core/java/android/window/SystemOnBackInvokedCallbacks.java`、`OnBackInvokedDispatcher.java` |

## 镜像通道（实测口径，可直接复用）

```
# AOSP / A17 真源主通道，info/refs 200，支持 --filter=blob:none partial clone
https://mirrors.bfsu.edu.cn/git/AOSP/<project>.git
https://mirrors.bfsu.edu.cn/git/AOSP/platform/manifest.git
https://mirrors.bfsu.edu.cn/git/AOSP/platform/frameworks/base.git

# 备选（同样实测 200）
https://mirrors.tuna.tsinghua.edu.cn/git/AOSP/<project>.git
https://mirrors.ustc.edu.cn/aosp/<project>.git

# npm
https://mirrors.cloud.tencent.com/npm/      # 作 registry 用；根路径 404 正常
```

按需取 blob 的有效姿势（本会话实测成功）：

```bash
git -c protocol.version=2 clone --filter=blob:none --depth=1 --no-checkout \
    --branch android-17.0.0_r1 \
    https://mirrors.bfsu.edu.cn/git/AOSP/platform/frameworks/base.git /tmp/a17base
git -C /tmp/a17base ls-tree -r --name-only HEAD       # 64869 条路径
git -C /tmp/a17base show HEAD:core/java/android/window/BackEvent.java  # lazy fetch 单文件
```

**三个坑（已定位，不是源端未同步）**：

1. **网段限流时间窗**：403 正文多语言写「您所在的网段近期向本站发送过异常请求，例如大量连续的请求，或者反复请求大文件」，约 2 分钟自行恢复。多实例并发拉大文件容易触发。
2. **virtiofs 上 git 写 pack 报 `cannot pread pack file: I/O error`**：`/data/workspace` 与 `/data/user_persistent_data` 是同一块 `virtio_rw` 挂载；换到 `/tmp`（overlay2）后一次通过。
3. **lazy fetch 首轮全 FAIL**：限流未退 + 请求过密；改「每文件 3 次重试 + 1.2s 间隔」后 16/16 全 OK。

被挡的：`android.googlesource.com` 全路径 403（`policy_default_denied`）、`cs.android.com` / `dl.google.com` / `maven.google.com` 同；GitHub `aosp-mirror` 停更在 2025-11-12、无 17 tag；`git://` 9418 假通。按既有口径，这类 403/404 属出口/解析服务拦截，**不用来判断站点状态**。

## 对象别混用

- `94b4c163…` = `platform/frameworks/base` 的 A17 r1 commit（官方原文）
- `23149ba144e…` = 同仓 `refs/tags/android-17.0.0_r1` 的 tag 对象
- `7a9e46ba… / 5bc9a7ce…` = **`platform/manifest` 仓**的 tag / peeled
- `3f2c6efe…` = A17 r1 `BackEvent.java` 的 git blob sha

## 本仓内原文字段

`docs/sources-aosp17-r1/` 放了本轮新增的 4 份官方原文（共 ~119 KB）：

```
core/java/android/view/WindowInsets.java            (89,159 B, Type 位掩码/accessor 行号)
core/java/android/view/WindowInsetsController.java  (15,574 B, APPEARANCE_* 行号)
core/java/android/window/OnBackInvokedDispatcher.java (5,147 B, PRIORITY_* 行号)
core/java/android/window/SystemOnBackInvokedCallbacks.java (6,782 B, 两个 override 回调签名)
```

另有 `md3e-aosp-sources/aosp17-back/aosp17-official/`（持久盘）里的 19 份预测式返回原文，含 `BackNavigationController.java` / `WindowOnBackInvokedDispatcher.java` / `CrossActivityBackAnimation.kt`，两者属同一 `94b4c163` 树。

## 未覆盖

- 真机实测：每帧 `notifyListeners` 桥延迟、`BackProgressAnimator` 在 WebView 宿主上的表现。
- `ShellBackAnimationRegistry` 各 runner 的逐帧参数（只核了分支选择与 `CrossActivityBackAnimation.kt` 常量）。
- insets 的机型矩阵：刘海 `displayCutout`、横屏、折叠屏、三键 vs 手势下 `navigationBars` / `systemGestures` 的组合差异。
