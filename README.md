# 更好的开机日志

> 一个 KernelSU 模块：把「这次开机到底花了多久、卡在哪一步、什么时候解锁的」变成一眼能看懂的看板。

支持 Android 13 – 17（API 33 – 37）。

<p>
  <a href="../../releases"><img alt="release" src="https://img.shields.io/github/v/release/beihai000503/better-bootlog?label=release&color=d1242f"></a>
  <img alt="Android" src="https://img.shields.io/badge/Android-13%20%E2%80%93%2017-3ddc84?logo=android&logoColor=white">
  <img alt="KernelSU" src="https://img.shields.io/badge/KernelSU-module-6b9e3f">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/beihai000503/better-bootlog?color=d1242f"></a>
  <img alt="last commit" src="https://img.shields.io/github/last-commit/beihai000503/better-bootlog?color=8b949e">
</p>

---

<details open>
<summary>目录</summary>

- [想法与目的](#想法与目的)
- [功能](#功能)
- [环境要求](#环境要求)
- [安装](#安装)
- [数据从哪来](#数据从哪来)
- [目录结构](#目录结构)
- [配置项](#配置项)
- [异常检测](#异常检测)
- [关于开机通知](#关于开机通知105-起)
- [容错设计](#容错设计)
- [不做什么](#不做什么)
- [排障](#排障)
- [版本历史](#版本历史)
- [更新检查](#更新检查)
- [关于 KernelSU Modules 收录](#关于-kernelsu-modules-收录)
- [技术规范](#技术规范)
- [开发](#开发)
- [卸载](#卸载)
- [许可证](#许可证)

</details>

---

## 想法与目的

Android 自带的「开机时间」只有一个笼统的数字，出了问题也无从下手：是内核慢？SystemServer 慢？还是应用扫描卡住了？解锁又花了多久？这些信息其实散落在 `logcat`、`/proc/uptime` 和系统属性里，但没人帮你整理。

这个模块想做的就一件事：**每次开机自动留档，把过程拆开给你看。**

- 不常驻、不后台耗电，采集完就退出；
- 不改系统分区，不依赖 metamodule；
- 数据全部留在本地 `/data/adb/better_bootlog`，可随时导出、清空；
- 同时提供一个与系统风格一致的 WebUI 看板（MIUI X / HyperOS 默认，可切 Material 3）。

## 功能

- **运行时长实时走秒**：开机时刻、首次解锁时刻、解锁耗时一目了然
- **启动阶段时间轴**：内核启动 → 预加载 → SystemServer → 包管理扫描 → AMS 就绪 → 点亮屏幕
- **关键服务状态**：ServiceManager / Zygote / SurfaceFlinger / Netd 等运行状态
- **启动项（模块）列表**：已安装模块、版本与启用状态
- **历史开机记录**：延迟柱状图、正常/异常筛选、点开看单次会话详情
- **异常启动标记**：上次开机没走完流程时自动标红
- **开机完成通知**：解锁进入桌面后发一条可手动清除的通知（1.0.5 起）
- **导出**：CSV / JSON 到 `/sdcard/Download/`
- **界面风格**：小米 MIUI X（默认）/ Material Design 3；外观跟随系统 / 浅色 / 深色

<p align="center">
  <picture>
    <source media="(min-width: 760px)" srcset="docs/webui-wide.png">
    <img src="docs/webui-narrow.png" alt="WebUI：看板与设置页">
  </picture>
  <br>
  <sub>WebUI 看板与设置 · 演示模式截图，数据为示例</sub>
</p>

## 环境要求

动手之前，先确认这几样：

- **设备已 root，且 root 方案是 [KernelSU](https://kernelsu.org/)**。Magisk 下大多数功能可用，但开机完成通知不会触发（见下）。
- **系统为 Android 13 – 17（API 33 – 37）**。低于 13 或高于 17 未经验证，安装时会给出警告。
- **从 KernelSU 管理器中安装**。KernelSU 模块不支持在 Recovery 里刷入，也不要试图用 Magisk 的安装器。

## 安装

1. 从 [Releases](../../releases) 或 [`releases/`](releases/) 目录下载最新 zip；
2. KernelSU 管理器 → 模块 → 从本地安装 → 选择 zip；
3. 安装时会打印设备 / 系统 / 内核 / 架构 / Root 环境等检测信息；
4. 重启设备，之后在模块页点击 **WebUI** 查看看板。

> KernelSU 模块只能在管理器中安装，不支持在 Recovery 里刷入。
> 压缩包内模块文件需位于根目录，不能多套一层文件夹。

### 自行打包

```bash
cd better-bootlog
zip -r ../better_bootlog.zip . -x 'releases/*' -x '.*'
```

Windows 下可用任意 zip 工具，注意脚本保持 **LF** 换行。

## 数据从哪来

| 数据 | 来源 | 精度 |
|---|---|---|
| 开机时刻 | `date +%s` 与 `/proc/uptime` 反推 | 秒级 |
| 系统运行时长 | `/proc/uptime`（含休眠，不受校时影响） | 秒级 |
| 首次解锁耗时 | `sys.user.0.ce_available` + 早期快照 | 秒级 |
| 启动阶段 | `logcat -b events` 中的 `boot_progress_*` | 毫秒级 |
| 关键服务 | `init.svc.*` 属性 | 读取瞬间 |

**关于「解锁时间」**：Android 不暴露「几点开始输入密码」，能拿到的是**首次解锁完成**的时刻。FBE 加密设备上 `/data/adb` 要等解锁后才可访问，所以模块脚本第一次运行时基本就是解锁完成的时刻，用它做估算（看板标注为「早期快照」）。无加密或 Direct Boot 设备会启动监听脚本实时等待（标注为「实时监听」）。

## 目录结构

```
better-bootlog/
├── module.prop            模块标识（id / 版本 / 作者）
├── customize.sh           安装检测 + 权限设置
├── post-fs-data.sh        早期快照（记录解锁时刻）+ 异常启动标记
├── service.sh             开机采集入口（转发到 bin/collect.sh）
├── boot-completed.sh      开机完成通知（系统启动完成、解锁后发送）
├── uninstall.sh           卸载清理
├── bin/
│   ├── lib.sh             公共函数（日志、配置、属性读取）
│   ├── collect.sh         采集主逻辑
│   ├── keyguard_watch.sh  首次解锁监听
│   └── query.sh           WebUI 数据接口
├── webroot/               WebUI 看板
│   ├── index.html
│   ├── app.css
│   └── app.js
└── releases/              历史版本 zip 备份
```

运行时数据目录：

```
/data/adb/better_bootlog/
├── history/<会话ID>/      每次开机的 meta / stages / services / modules / unlock
├── current -> history/…   指向本次会话
├── config.conf            skin / appearance / keep
├── run.log                运行日志（超过 256KB 自动轮转）
└── boot_pending           启动完成标记，用于检测异常启动
```

## 配置项

| 键 | 默认 | 说明 |
|---|---|---|
| `skin` | `miuix` | 界面风格：`miuix` / `md3` |
| `appearance` | `auto` | 外观：`auto` / `light` / `dark` |
| `keep` | `60` | 历史保留条数（5–500） |
| `notify` | `on` | 开机完成通知：`on` / `off` |

可在看板「设置」中修改，也可直接编辑 `/data/adb/better_bootlog/config.conf`。

## 异常检测

`post-fs-data.sh` 每次开机写入 `boot_pending`，采集完成后删除。若下次开机时该文件仍然存在，说明上次启动流程没有走完，本次记录会被标记为「上次启动异常」，并在历史列表中用红色标出。

## 关于开机通知（1.0.5 起）

解锁进入桌面后，模块会往通知栏发一条可手动清除的通知，内容为「开机完成 · 解锁耗时 N 秒」。

实现上踩过一个坑，记录在这里：

- KernelSU 以 **root**（`u:r:ksu:s0`）执行 `cmd notification post`，命令返回 0，但通知会被系统**静默丢弃**——`NotificationManagerService.fixNotification` 会把 callingPackage 解析成不存在的包 `root`，抛 `NameNotFoundException`。
- 解决办法是**降权到 shell（uid 2000 / `com.android.shell`）** 发送，通知才能真正进通知栏且可被用户删除。
- 受限于 `cmd notification` 的能力，shell 身份无法为通知附加 `PendingIntent`，因此点击通知暂不能直接跳转 WebUI。

1.0.6 起，发送逻辑改为「多种方式依次尝试 + `dumpsys notification` 校验」，并在设置中提供开关与测试按钮：

- 优先尝试 `root + -p com.android.shell + -c 点击意图`（可能同时满足可见与可点击）；
- 失败则依次回退到 shell 包名、uid 2000、root 直发；
- 每次发送后校验通知是否真的进入通知栏，结果写入 `run.log`；
- 设置里的「发送测试通知」可随时验证当前设备上的通知渠道是否正常。

> **平台限制**：整条通知链路挂在 `boot-completed.sh` 上，而这个脚本是 **KernelSU 专有的钩子**，Magisk 的模块只有 `post-fs-data.sh` / `service.sh` / `uninstall.sh` / `action.sh` 四种。所以在 Magisk 下，采集与看板照常工作，**唯独这条通知不会发**，`run.log` 里也不会有记录。
>
> 若要在 Magisk 上补回这一条，官方给的做法是在 `service.sh` 里 `resetprop -w sys.boot_completed 0` 等待开机完成，再接发送逻辑。目前尚未实现。

## 容错设计

- `service.sh` 只做转发，采集脚本内部每一步独立容错，失败只写日志
- 日志文件自动轮转，避免长期占用空间
- 解锁监听最长运行 60 分钟，2 秒轮询一次属性（开销极低），超时自动退出
- 历史记录按配置条数自动清理
- 脚本在 `$0` 不含路径时会回退到 `/data/adb/modules/better_bootlog`，避免因调用方式不同而找不到文件

## 不做什么

边界写清楚，比功能列表更有用：

- **不防 bootloop**。它记录开机，不负责救砖。真起不来，还是得靠 KernelSU 的安全模式或 fastboot。
- **不记录应用启动**。只统计系统启动阶段，不追踪你开了哪些 App。
- **不联网、不上传**。整个模块没有一处网络请求，数据只写在本机 `/data/adb/better_bootlog`。
- **不常驻**。采集完进程就退，不挂后台服务，不占用唤醒锁。
- **不改系统分区**。不注入 `/system`，不依赖 metamodule。

## 排障

WebUI 读不到数据时，页面顶部会出现红色 **读取失败** 卡片，点「运行诊断」会依次输出运行身份、模块目录权限、数据目录、`run.log` 末尾、`query.sh` 直接执行结果。

常见原因：

| 现象 | 原因 | 处理 |
|---|---|---|
| `query.sh: Permission denied` | `bin/*.sh` 没有执行权限 | 重装模块，让 `customize.sh` 重新 `set_perm` |
| `No such file or directory` | 模块目录不存在或 ID 被改 | 确认 `/data/adb/modules/better_bootlog` 存在 |
| 诊断能跑通但看板空 | 采集脚本还没执行过 | 重启一次设备 |
| `run.log` 不存在 | `service.sh` 未执行 | 检查模块是否已启用、是否真正重启过 |

也可以在终端直接验证：

```bash
su -c 'sh /data/adb/modules/better_bootlog/bin/query.sh | head -20'
```

## 版本历史

> 完整的更新说明见 [`CHANGELOG.md`](CHANGELOG.md)。

| 版本 | 版本号 | 变更 |
|---|---|---|
| 1.0.2 | 2 | 首个可用版本：采集、解锁监听、WebUI 看板、导出 |
| 1.0.4 | 4 | 新增 `boot-completed.sh` 开机完成通知；采集逻辑与看板细节优化 |
| 1.0.5 | 6 | 修复 root 发通知被系统丢弃：改为降权 shell(uid 2000) 发送 |
| 1.0.6 | 7 | 通知发送改为多方式重试 + 结果校验；设置中新增「开机通知开关」与「发送测试通知」 |

历史版本安装包见 [`releases/`](releases/)：

- `better_bootlog-1.0.2.zip`
- `better_bootlog-1.0.4.zip`
- `better_bootlog-1.0.5.zip`
- `better_bootlog-1.0.6.zip`（最新）

## 更新检查

`module.prop` 里声明了 `updateJson`：

```
updateJson=https://raw.githubusercontent.com/beihai000503/better-bootlog/main/update.json
```

管理器会读它来判断有没有新版本，仓库根目录的 [`update.json`](update.json) 是这份清单，发版时同步改 `version`、`versionCode` 和 `zipUrl` 三处即可。

> 这条自 1.0.7 起生效。1.0.6 及更早的安装包里没有 `updateJson` 这一行，所以那些版本不会提示更新，需要手动换一次。

## 关于 KernelSU Modules 收录

提交到 [KernelSU Modules](https://modules.kernelsu.org/) 之前，有几条硬性要求（[官方说明](https://developers.kernelsu.org/docs/zh-CN/releasing)）：

- **release 必须是 immutable 的**。需要在 Settings → General → Releases 打开 release immutability；该设置不追溯，打开之前发的 release 会被忽略。
- **资源要在 draft 阶段上传**：先建 draft → 上传 ZIP → 再发布。先发布再补附件不行，那样 release 不满足条件。
- **`versionCode` 只能升**。一旦某个版本被收录过，删了 release 也不会把那个号还给你。
- release notes 就是更新日志，上限 64 KiB。

上架之后，`updateJson` 可以直接换成官方托管的地址，不必自己维护文件：

```
updateJson=https://modules.kernelsu.org/api/v1/modules/better_bootlog/update.json
```

## 开发

- 纯 Shell + 原生 JS，无构建步骤，改完直接重打 zip
- 脚本按 busybox ash 语法编写，避免 bash 专有语法
- 新增一类采集数据：`bin/collect.sh` 写入 `$sdir/<新文件>` → `bin/query.sh` 的 `emit_session` 输出 `##<新节名>` → `webroot/app.js` 的 `applySections` 中解析并渲染
- 新增配置项：在 `bin/query.sh` 的 `setconfig` 白名单中加入键名，并在 `lib.sh` 的 `cfg_get` 默认值中体现

## 卸载

在管理器中卸载即可，历史数据默认保留。需要彻底清除：

```bash
rm -rf /data/adb/better_bootlog
```

## 技术规范

本模块的官方技术规范详见：

[钟软设发〔115〕3号 · 关于印发《更好的开机日志》模块技术规范的通知（PDF）](docs/钟软设发〔115〕3号-关于印发更好的开机日志模块技术规范的通知.pdf)

## 许可证

[MIT](LICENSE) © 钟灵软件设计局

## 致谢与版权

钟灵软件设计局 · 民国115年 · 李頲（[@beihai000503](https://github.com/beihai000503)）
