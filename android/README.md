# Android 主控端适配 1.3.2

适用于官方 `com.netease.uuremote` **4.52.0**（versionCode `452000`）的本地 Java 权益层实验脚本。目标是在自己的 Android 主控设备上，让已经安装的客户端进程把免费/受限权益记录视为有效的 `MEMBERSHIP` 授权，并去掉随记录附带的默认限额。

这是**个人自用、非官方、未获官方认可**的研究项目，只应在自己的设备和账号上测试。它不修改账号云数据、不伪造登录令牌或扣费，也不是官方会员服务。Android 的类名和混淆名称随版本变化，下面的逻辑只对 4.52.0 做过适配。

## 实际测试情况

最终 `1.3.1` 的实测只覆盖维护者本人的一台实体平板：

| 项目 | 情况 |
|---|---|
| 设备 | 一台小米平板 `M2105K81AC`（代号 `elish`） |
| 系统与 ABI | Android 13，ARM64，零售 `user` 构建，未 root |
| 注入方式 | 本地自建的实验性 Gadget APK，随 App 进程加载最终 `uu_unlock.js` |
| 目标版本 | 官方 4.52.0；JADX 类名与运行时字段以该版本为准 |
| 交互结果 | 正常登录后，维护者实际试用并确认付费画质/相关功能可用 |
| 动态证据 | 登录后的 UI 真实调用到了 `f`、`j`、`o`、`k` 四条权益查询路径；记录了 `screen_quality`、`screen_refresh_rate`、`screen_custom_bitrate` 等原生读取。启动时 `snapshot_normalized` 处理 15 条权益，`ready` 版本为 `1.3.1` |
| 稳定性范围 | 旧诊断版本的闪退已修复并做了热替换复查；没有做数小时压力测试，不能保证所有设备都不出现 OOM、JNI 或兼容性问题 |

**仅此一台设备、这一种系统、这一种注入方式。** 没有在第二台手机或平板、其它 Android 版本、其它厂商 ROM、云手机或未修改的官方 APK 上完成登录实测。

**功能覆盖的限度：** 脚本把 15 类权益记录都指向同一套规范化逻辑，但没有逐项证明每一个付费按钮、服务端校验、native 编码器或链路带宽都能拿到最高档位。`fps=144` 还受屏幕刷新率限制，高码率/高画质还受编解码能力、被控端和网络限制。这里确认的是本机这套配置下客户端本地权益层实际可用，不是全平台全功能的保证。

### 开发中两次闪退的说明

更早的开发诊断版曾在约一小时内出现两次闪退；logcat 显示 `JNI ERROR (app bug): global reference table overflow (max=51200)`，溢出对象是重复创建的 `java.lang.reflect.Method`，栈在 Frida Gadget 的 Java 反射桥。原因是旧诊断代码每轮遍历都重新查询类方法，Frida 在 ART 中保留了过多全局 JNI 引用。它只终止了 App 进程，不是账号问题。

正式 `1.3.1` 的修复：

- `Method` 包装按「运行时类名 + 方法名 + 参数个数」缓存，只在首次枚举；循环里不再调用 `getClass().getMethods()`。
- 字段包装按「运行时类名 + 字段名」缓存。
- 快照按 `identityHashCode` 去重，同一份快照只扫描一次。
- 修复后清空 logcat 重新附加，成功输出 `snapshot_normalized records=15` 与 `ready 1.3.1`；客户端随后出现 `detached reason=connection-terminated crash=None` 是 adb 连接分离，App 进程号仍在、没有再次出现 JNI 溢出或致命异常标记。

如果再次遇到问题，先停止脚本，收集 `adb -s <你的序列号> logcat -d > crash.log` 并检查是否进入你自己的 App 进程问题。不要提交包含序列号、账号、网络地址或私人画面日志到公开仓库。

## 推荐：离线内嵌 standalone（1.3.2）

旧路线把 Gadget 配成 `listen`，脚本由电脑通过 Frida 注入。拔掉 USB 后 `adb forward` 消失，主机日志出现 `detached reason=connection-terminated`；下一次登录时官方自检重新生效，重打包 App 会弹出“当前客户端非官方版本”并回到登录页。这是注入会话丢失，不是账号状态变化。

`1.3.2` 将同一权益逻辑编成 `uu_agent_standalone.js`，并用它生成自己的原生库条目 `lib/arm64-v8a/libuuagent.so`。配置改为：

```json
{"interaction":{"type":"script","path":"libuuagent.so"}}
```

`path` 相对 Gadget 原生库所在目录解析。维护者本机实测时，该 bundle 与原 `src/uu_unlock.js` 一起由 `npm run build` 生成；standalone 源码的 `emit()` 不再调用只能在主机会话里工作的 `send()`，而是用 `android.util.Log.i("UUAGENT", ...)` 写设备日志。安装自建的 standalone APK 后正常点开 App，无需运行 Python/Frida 主机工具，设备日志应出现 `login_guard_installed`、15 项 `inventory`、`snapshot_normalized records=15`、`ready version=1.3.2-standalone`。维护者本机已在无主机 helper 时看到内嵌构建报告 ready；该次构建版本标记为 1.3.1，最终公开源码只将标记改为 1.3.2-standalone。拔线后的完整扫码登录仍待实体设备确认。公开仓库只提供源码和 bundle，不包含 APK、原生 Gadget 文件或签名材料。

本仓库重建的 `uu_agent_standalone.js` SHA-256 为 `2E546560A76830B0FB3C692E5426E8D6F8A2B56980C261691F9FB191E2403BD4`；仅打包器末尾的源码路径注释与本地交付包内的 `uu_agent_standalone.js` 不同，执行逻辑一致。`uu_unlock.js` 实时监听插入的调试路线保留在下文。

## 旧调试路线先决条件：Gadget 监听包不随仓库分发

`agent/uu_unlock_android.py` 只会附加一个**已经在运行的**目标进程。旧路线要从官方 4.52.0 安装包出发，在启动 Activity 中加载 ARM64 Frida Gadget，并用 `listen` 模式开机监听 `127.0.0.1:27042`；standalone 路线用上面的 `script` 配置代替监听。修改再签名会改变安装包证书；从官方版切换通常要先卸载旧版，数据会被清除，然后正常登录自己的账号。

免 root 的 Gadget 需要独立配置文件，文件名必须匹配实际库名：库打包为 `lib/arm64-v8a/libfrida-gadget.so` 时，配置必须命名为 `lib/arm64-v8a/libfrida-gadget.config.so`。内容可为 `{"interaction":{"type":"listen","address":"127.0.0.1","port":27042,"on_load":"resume"}}`。如果误写成 `libgadget.config.so`，Gadget 会忽略配置并退回默认的阻塞等待，表现就是 App 冷启动停在启动页，电脑端附加后才继续。

**公开仓库只包含运行时源码/打包脚本和附加器，不包含以下任何东西**：网易官方或修改后的 APK、客户端二进制、本地自建签名、维护者的设备序列号、账号、私人日志或真实流量。重新构建和分发修改后的客户端涉及第三方软件授权，请仅在自己可控的本地副本上使用，并自行判断是否合规。

Gadget 已随 App 启动并监听时，实体设备上的端口只在设备本机；用 USB 调试和 adb 把它映射到电脑：

```powershell
adb devices
adb -s <你的序列号> forward tcp:27043 tcp:27042
adb -s <你的序列号> shell pidof com.netease.uuremote
```

`pidof` 应返回主进程的一个数字 PID。若 App 未运行或尚未登录，先打开并正常完成登录。脚本可以在登录页提前挂上，它的登录自检修正没有要求必须已经登录；但只有进程内存在服务器返回的权益记录时才可能改写到有效内容。刚清后台或重启后，请等 App 初始化完成再附加。

## 运行

Windows 上要求 Python 3.10+ 和 USB adb。首次运行会自动尝试安装 `frida`；也可以手动安装：

```powershell
Set-Location android
python -m pip install -r requirements.txt
```

### 快捷方式

```bat
start_tablet.bat 你的设备序列号
```

或者先设置 `ANDROID_SERIAL` 环境变量后只运行 `start_tablet.bat`。脚本使用 PATH 里的 `python`；需要指定其它 Python 时设置 `UU_PYTHON` 为解释器路径。它会检查是不是只有一个默认设备、查找 `com.netease.uuremote` 主进程、执行 `adb forward tcp:27043 tcp:27042`，然后调用附加器。

### 手工命令

```powershell
python -X utf8 .\uu_unlock_android.py --host 127.0.0.1:27043 --pid 12345 --log .\uu_unlock_run.jsonl
```

把 `12345` 换成实际的 `pidof` 输出。看到下列事件即加载成功：

```text
[inventory] 15 feature records; first=ScreenQualityPrivilege(... grant=MEMBERSHIP ...)
[snapshot_normalized] {"records": 15, ...}
[ready] pid=12345; agent=1.3.1; features=15
```

保持该终端运行，再回平板打开远控并在显示设置中切换画质、帧率、自定义码率。每 15 秒会打印心跳，真实查询时 `calls` 中的计数会增长。`Ctrl+C` 退出、卸载脚本并保留 App。修改只存在进程内存里，App 重启后失效，重新执行启动器即可。

如果之前会话异常断开，重新运行时出现 `TransportError: connection closed`，通常不是启动器的端口参数问题：adb 映射和设备上的监听端口还在，但该 Gadget 注入实例已不再接受新的 Frida 会话。此时先完全关闭并重新打开 Gadget 版 App（必要时重新登录），确认 `pidof` 返回新的 PID 后再运行 `start_tablet.bat`；不要同时保留多个附加器连接同一个进程。

`--spawn` 会先启动应用、等约 2.5 秒再附加；Gadget 已随应用启动，一般不需要它，部分机器上也未必能在冷启动窗口正确附加。

## 1.3.1 的原理

JADX 名称可能与其它版本不同；本项目按运行时类名使用 `Java.use` 和 Java 反射。主要对象：运行时 `zb.h` 是权限管理器，`ub.F` 是功能枚举，`ub.s` 是授权类型枚举，`ub.v` 是记录基类，`ub.K` 是快照类。

| 位置 | 处理 |
|---|---|
| `zb.h.f(F,boolean)` | 返回某功能的记录 `ArrayList`。对已识别的 15 个功能返回规范化后的同类记录列表 |
| `zb.h.j(F,s,boolean)` | 按请求授权桶返回单条记录。调用真实实现保留具体子类，再把返回对象原地规范化 |
| `zb.h.o(F,boolean)` | 旧版单条查询入口；同样调用真实实现后原地规范化 |
| `zb.h.k(F,boolean)` | UI 使用的响应式 Flow 缓存。先取管理器状态里的当前 `PrivilegeSnapshot`，把其记录映射中已有的对象原地规范化，再返回原 Flow；不改缓存类型 |
| `Aa.t.invokeSuspend` 且状态值为 `6` | 修改版 APK 的签名/完整性自检分支。只在原结果为 `Boolean(false)` 时改成 `Boolean(true)`，避开非官方重打包提示；其它协程状态原样透传 |

只改 grant 不够的原因：免费记录还带有自己的额度（画质列表、帧率列表、最大码率、开关等），而 `k()` 返回的 UI 缓存也可能是之前构造的旧对象。因此启动时对每个功能枚举三种授权桶，取 App 自己创建的对应子类实例作为模板，把模板 grant 改为公开枚举 `ub.s.MEMBERSHIP`。挂钩时：

1. `f` 返回同类型规范化模板列表；
2. `j/o` 保留真实返回对象，仅写运行时实例字段 **`c`（grant）、`d`、`e`（子类自己的额度或开关）**；
3. `k` 对 `LinkedHashMap` 中已有列表逐个原地规范化，返回原始响应式对象；
4. 每条记录 **`a/b` 的原始有效期不写**，避免破坏本来有效的时间范围。

15 个功能及其规范化效果：

| 功能键 | 运行时记录类 | 关键字段效果 |
|---|---|---|
| `screen_quality` | `ub.N` | grant=MEMBERSHIP，画质列表 null（不限制） |
| `screen_refresh_rate` | `ub.O` | grant=MEMBERSHIP，fps 列表 null（不限制） |
| `screen_custom_bitrate` | `ub.M` | grant=MEMBERSHIP，最大码率 null |
| `screen_super` | `ub.P` | grant=MEMBERSHIP，启用 |
| `keymapping` | `ub.u` | grant=MEMBERSHIP，启用 |
| `device_gamepad` | `ub.l` | grant=MEMBERSHIP，启用 |
| `device_keyboard` | `ub.m` | grant=MEMBERSHIP，启用 |
| `device_mouse` | `ub.n` | grant=MEMBERSHIP，启用 |
| `multi_channel` | `ub.w` | grant=MEMBERSHIP，启用 |
| `screensaver` | `ub.Q` | grant=MEMBERSHIP，允许自定义，预置列表 null |
| `relay_connection` | `ub.L` | grant=MEMBERSHIP，启用 |
| `file_transport` | `ub.r` | grant=MEMBERSHIP，总速度上限 null |
| `international_connect` | `ub.t` | grant=MEMBERSHIP，启用 |
| `privacy_enhanced` | `ub.A` | grant=MEMBERSHIP，启用 |
| `viewing_mode` | `ub.c0` | grant=MEMBERSHIP，启用 |

具体值来自 App 自己的记录实例，不靠维护者猜测每个子类二进制布局；反射字段名、方法和枚举仍在运行时核对。找不到登录协程/自检方法时脚本报告 `login_guard_unavailable` 并继续，目标版本结构改变时可能部分失效，离线自检不等于实体 UI 已通过。

## 命令行、日志与文件

```text
python uu_unlock_android.py [--host auto|usb|local|HOST:PORT] [--pid PID]
                           [--log FILE] [--duration SECONDS] [--verbose]
                           [--spawn] [--js FILE] [--timeout-ms MS] [--version]
```

- `--host 127.0.0.1:27043`：实体 Gadget 经 adb forward 的入口。
- `--host auto`：先找 USB Frida 设备，再试本机 `127.0.0.1:27042`；实体 Gadget 建议明确写 `27043`。
- `--pid N`：指定 App 主进程；省略时用 Frida 的应用程序列表匹配包名，避免只抓到 `:watchdog` 子进程。
- `--log FILE`：JSONL 原始事件，默认 `uu_unlock_android.jsonl`，追加并立即刷新。
- `--duration N`：N 秒后正常退出；默认 `0` 一直运行到 Ctrl+C 或 App 断开。
- `--verbose`：终端额外打印完整 inventory；日志本身总是保存完整事件。
- `--js FILE`：仅供开发时替换成品脚本，日常用默认的 `uu_unlock.js`。
- `--version`：输出 `1.3.1`。

事件：`inventory`（15 个键、模板/加载状态）、`snapshot_normalized`（遍历快照结果）、`ready`（挂钩与版本）、`heartbeat`（每 15 秒及 calls）、`login_guard`（修改版签名自检修正命中）、`fatal`（脚本无法运行）。退出码 `0` 已加载并收到 ready；`2` 连接、附加或脚本读取异常；`3` agent fatal 或未达到 ready。

最终成品 `uu_unlock.js` 打包了 `frida-java-bridge` 的运行时部分，所以只需 Python 安装 `frida`，不需要在运行机器安装 Node.js。第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。本仓库源码重建后的成品 SHA-256：`EFFC7158674CBA836CB831A961442CB819A2CAF54C2990BDCE5391C8D670BBB2`。它与实体平板测试时加载的成品只有打包器生成的源码路径注释不同，运行代码一致。

## 从源码重建

只修改 `src/uu_unlock.js`；它是可读源码，`uu_unlock.js` 是构建产物。需要 Node.js 与 npm：

```powershell
Set-Location android
npm install
npm run check
npm run build
python -m py_compile .\uu_unlock_android.py
```

`package.json` 固定 `frida-java-bridge 7.1.0`、`esbuild 0.28.2` 及其 `buffer` 打包依赖，`package-lock.json` 锁定解析结果；`npm run build` 用 `--platform=neutral --main-fields=module,main --format=iife --target=es2022` 同时生成 `uu_unlock.js` 和 `uu_agent_standalone.js`。已从公开源码实际重建并核对两者的 SHA-256；若改了源码要重新在设备测试，并更新这里的摘要和版本。

## 个人自用与边界

这是维护者给自己用的本地兼容性实验，只对自己那一台设备自测，不随仓库分发修改后的商业客户端，也不提供账号、会员、代充、云服务。请只在你有权操作的自己的设备与账号上使用，并遵守当地法律和软件条款。脚本可能在客户端更新后失效；没有任何“通用未来版本”或全设备兼容的承诺。
