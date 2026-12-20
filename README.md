# UU远程本地权益适配（Windows / Android）

维护者个人自用的非官方实验项目：在**自己使用的主控端**释放 UU远程部分会员画质、帧率、码率等本地限制，并记录有限的自测结果。项目与网易及其关联公司无关，不是官方版本，也没有获得官方认可、授权或技术支持。

> **个人自用说明**
>
> - 本项目仅供维护者个人学习、逆向研究和自己设备上的兼容性测试，不用于销售、代练、商业代挂或对外提供服务。
> - 只在维护者自己的设备与账号上做过有限测试，不承诺适用于你的设备、系统版本或客户端版本，也不保证长期可用。
> - 请勿用于未获授权的设备、账号或服务。使用前请自行确认所在地法律、软件许可与服务条款；因使用或分发产生的风险由使用者自行承担。
> - 这是本地实验性适配，不是官方会员、充值、账号共享或商业授权。客户端更新后类名、字段、函数与限制策略都可能改变。

## 两个平台目前做到哪一步

| 平台 | 适配对象 | 实际测试范围 | 详细说明 |
|---|---|---|---|
| Windows 主控端 | `GameViewer.exe` 的视频权益包装函数；运行时按日志锚点和 `.pdata` 定位，不保存固定 RVA | **只在维护者本机** `4.49.0.6162` 实挂并做有限验证；`4.48.4.6020` 只做了离线静态解析和 ABI 核对，没有在该版本做真实付费档位会话测试 | [Windows 技术说明](docs/WINDOWS.md) |
| Android 主控端 | 官方 `com.netease.uuremote` `4.52.0`（versionCode `452000`）的 Java 权益记录；运行时通过 Frida Gadget 改写进程内的授权记录与免费额度 | **只在维护者自己的一台小米平板**（Android 13、ARM64、未 root）上实测：登录后维护者确认付费画质/相关功能可用，探针确实观察到 UI 读取被改写的画质、帧率、自定义码率权益。没有在第二台手机/平板、其它 Android 版本、模拟器或云手机上完成同样验证 | [Android 使用与原理](android/README.md) |

**没有做的测试**：没有跨品牌、跨系统版本、跨客户端版本的矩阵测试；没有长时间稳定性或压力测试；没有逐项验证 Android 的全部 15 类权益，也没有证明所有高帧率、高码率最终都能在实际链路中达到，因为还要受屏幕、编解码器、网络和被控端能力限制。Windows 的实际外网会话也只在维护者当年的环境里测试过，不能把表中的“离线 5/5”当成真实场景全部通过。

## 快速入口

### Windows

要求 Windows 10/11 x64、Python 3.9+、已登录的主控端 `GameViewer.exe`。仓库根目录的 [start.bat](start.bat) 可安装依赖并启动；也可以命令行运行：

```powershell
python -m pip install -r requirements.txt
python uu_unlock.py
```

只对视频规格相关的五个角色生效。若日志 `stats` 长期为空，先确认打开的是高帧率/高画质/自定义码率设置并实际切换档位。详见 [Windows 技术说明](docs/WINDOWS.md)，其中包括锚点算法、ABI、版本解析结果、离线检查工具和故障排查。

### Android

仓库的 [android](android) 目录提供已验证的 `1.3.1` 运行时脚本、可读源码、Python 命令行与通用 Windows 启动器。**它需要一台已安装本地自建 Gadget 实验包的已登录平板**：本仓库不包含、也不分发修改过的网易 APK、官方 APK、账号信息或真机日志，因为其中包含第三方客户端二进制或私人数据。

先在本地准备并安装与 `4.52.0` 匹配的 Gadget 包，让 App 启动并正常登录；USB 调试授权后，在 `android` 目录运行：

```bat
start_tablet.bat 你的设备序列号
```

脚本会调用 `adb forward tcp:27043 tcp:27042`，找到 App 主进程并把成品 `uu_unlock.js` 挂进去。也可用 `ANDROID_SERIAL` 环境变量指定设备，避免在命令里写序列号。普通启动器默认使用 PATH 中的 `python`，可用环境变量 `UU_PYTHON` 指定带 `frida` 的解释器。看到 `snapshot_normalized records=15` 与 `ready ... agent=1.3.1` 后，在平板上打开远控的画质/显示设置。

> 该目录的脚本不能单独对官方未修改 APK 生效；也不走 HTTP API 或账号云端。只改当前 App 进程内存，重启 App 后失效，需要重新附加。实验包的安装、签名与重新构建不属于公开仓库的成品分发；请仅在自己可控的设备上使用本地副本。

Android 的实测记录摘要：在唯一那台实体平板上，正常登录后探针记录到权益管理器查询被真实 UI 调用，用户确认功能可用。开发过程中更早的诊断脚本曾因重复创建 Java 反射对象导致两次 JNI 全局引用表溢出；正式 `1.3.1` 缓存了反射对象并按快照身份去重，之后热替换重新规范了 15 条记录且 App 进程保持存活。详细经过、限制和重新挂载方法见 [android/README.md](android/README.md)。

## 仓库内容

```text
README.md                    项目总览、个人自用声明、测试范围
docs/WINDOWS.md              Windows 版本的原理、ABI、日志、兼容性与排错
android/README.md            Android 版本的实测范围、操作步骤、原理与限制
android/uu_unlock.js         已打包的 Android 运行时脚本（含 Java bridge）
android/src/uu_unlock.js     同一份功能的可读源码，供审阅和重建
android/uu_unlock_android.py Python 附加器
android/start_tablet.bat     实体平板 + Gadget 的通用启动入口
android/start_android.bat    已 root 模拟器 + frida-server 的备用入口
android/package.json         重建 Android 脚本的开发依赖
android/requirements.txt     运行依赖
agent/uu_unlock.js           Windows 运行时解析与挂钩脚本
uu_unlock.py                 Windows 查找进程、附加、记录日志
start.bat                    Windows 快捷入口
tools/analyze.py             Windows 客户端离线锚点检查
```

## 数据与第三方

- 仓库只包含源码、脚本与说明，不包含网易的客户端程序、安装包、受保护资源、账号凭据、机器名或抓取的真实流量。Android 打包脚本内嵌 `frida-java-bridge` 的运行时部分，第三方组件说明见 [android/THIRD_PARTY_NOTICES.md](android/THIRD_PARTY_NOTICES.md)。
- Frida 是独立依赖，需自行安装；修改版实验 APK 只保存在维护者本机，不随仓库发布。官方 APK 与客户端二进制归各自权利人所有。
- 本项目采用 [MIT License](LICENSE)。这是代码许可，不表示获得网易客户端的再分发授权，也不构成对任何第三方服务的授权。
