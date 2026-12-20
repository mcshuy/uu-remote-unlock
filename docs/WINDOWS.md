# UU Remote Universal Entitlement Hook

在 **主控端**（你正在操作、能看到远控画面的那台电脑）的 `GameViewer.exe` 里，运行时放行视频规格的会员限制：高帧率、高画质、自定义码率及其上限。不需要改安装包、不需要改注册表或账号数据。

与按版本硬编码 RVA 的脚本不同，这个项目 **不保存任何固定函数偏移**。它在已加载的客户端镜像里按日志字符串定位规则函数，因此同一份 agent 同时适配 `4.49.0.6162` 和 `4.48.4.6020`；以后小版本更新通常也不用改代码。

> **个人自用说明**：这是维护者个人使用的非官方实验项目，不是网易官方产品，也没有获得官方认可或支持。仅用于自己的设备、自己的账号和本地兼容性研究；不提供商业服务、兼容性保证或对外技术支持。请勿用于未获授权的设备或账号。完整说明见仓库首页。

## 快速开始

要求：Windows 10/11 x64、Python 3.9+、网易 UU 远程正在运行并已登录主控端。

```powershell
git clone https://github.com/<your-name>/uu-remote-unlock.git
cd uu-remote-unlock
python -m pip install -r requirements.txt
python uu_unlock.py
```

也可以直接双击 `start.bat`。它默认使用 PATH 里的 `python`；也可以用环境变量 `UU_PYTHON` 指定解释器，或把解释器完整路径写入仓库根目录的 `python.local.txt`（该文件已加入 `.gitignore`，只留在本机，不会提交或上传）。

启动后保持该窗口运行，进入远控会话，在画质/显示设置里选择收费档位。日志既打印在窗口里，也追加写入 `logs/uu_unlock.log`。按 `Ctrl+C` 退出并卸载全部 hook，客户端继续正常运行。

```text
[ready] GameViewer.exe pid=<PID> base=<MODULE_BASE> agent=1.0.0
[mode ] anchor+xref+pdata
  frame_rate      RVA=0x110ce90  size=589   <- screen_refresh_rate_entitlement result=\0
  video_quality   RVA=0x110cb90  size=613   <- screen_quality_entitlement result=\0
  custom_bitrate  RVA=0x110c910  size=510   <- screen_custom_bitrate_entitlement result=\0
  bitrate_limit   RVA=0x110c390  size=1104  <- screen_custom_bitrate_limit result=fallback reason=invalid_service_limit
  upsell_guide    RVA=0x110bef0  size=936   <- screen_custom_bitrate_guide result=visible badge=
[hook ] active. Choose the paid frame-rate / quality / custom-bitrate options in a remote session.
[override] {"ev":"unlock","feature":"frame_rate","oldGrant":0,"oldEngaged":1,"oldReason":1,"calls":1,"rva":"0x110ce90"}
```

## 它怎样做到不写死偏移

每次附加时，`agent/uu_unlock.js` 对运行中的模块做一次只读分析，约一两秒完成，全部在内存里：

1. **解析 PE32+ 头部**，取得各节的内存范围、映像大小和异常目录 `.pdata`。
2. **找日志锚点**：在非执行节里搜索稳定的 ASCII 日志前缀，例如 `screen_quality_entitlement result=\0`。结尾带 NUL 的裸 `result=` 只会命中把 16 字节判定复制给调用者的公开包装函数；更具体的 `result=limited...`、`result=visible badge=...` 分别只出现在码率钳制函数和升级提示函数里。
3. **找代码交叉引用**：扫描可执行节的 `REX.W + LEA r64,[RIP+disp32]`，计算每条指令的目标地址，只保留指向锚点字符串的那些引用。
4. **由 `.pdata` 反查所属函数起始 RVA**：`RUNTIME_FUNCTION` 表给出每个函数的 `[BeginAddress, EndAddress)`。同一条字符串也可能被相邻的底层规则函数引用，所以按“所属函数”去重，并要求每个角色唯一命中。
5. **只在这些函数入口挂 Interceptor**：
   - 帧率、画质、自定义码率三个公开包装函数：`onEnter` 保存输出缓冲区 `rcx`，`onLeave` 若最终判定为 blocked（首字节 0）就改写为 `{allowed:1, grant_type:2, engaged:1, reason:0}`。所以无论内层规则和 UI 如何变化，传给上层的最终结果都是放行。
   - 码率上限函数 `screen_custom_bitrate_limit`：`rcx=规则状态, edx=请求 Mbps, r8d=grant_type`。`onEnter` 从 `args[1]` 取请求值，`onLeave` 若真实返回值不同就改成请求值。
   - 码率升级提示函数 `screen_custom_bitrate_guide`：`onLeave` 把非零返回值改为 0，隐藏会员角标。

解析结果会完整写进日志的 `ready` 事件。若某个角色没有唯一命中，它会被列在 `problems` 里并跳过，其余角色继续工作；一个都没命中时 agent 报 `fatal`，不会盲目 hook 任何地址。

## Hook 一览

决定 ABI 为 16 字节：

```c
struct Decision {
    int32_t allowed;       // +0x00  0 = blocked, 1 = allowed
    int32_t grant_type;    // +0x04  2 = granted by entitlement
    int32_t engaged;       // +0x08
    int32_t reason;        // +0x0c
};
```

| 角色 | 定位锚点（日志前缀） | 处理 |
|---|---|---|
| `frame_rate` | `screen_refresh_rate_entitlement result=` + NUL | 外层 `onLeave` 改写 16 字节结果为允许 |
| `video_quality` | `screen_quality_entitlement result=` + NUL | 同上 |
| `custom_bitrate` | `screen_custom_bitrate_entitlement result=` + NUL | 同上 |
| `bitrate_limit` | `screen_custom_bitrate_limit result=limited effective_limit_mbps=` 等三条 | 返回调用者请求的正整数 Mbps，并记录 `oldLimit/newLimit/grantType` |
| `upsell_guide` | `screen_custom_bitrate_guide result=hidden membership_grant=` 等两条 | 返回值强制为 0，隐藏升级提示 |

范围仅限视频规格相关的本地权益判定。多屏、手柄映射等独立模块不在本 agent 内。实际能达到的帧率、清晰度和吞吐还取决于两端的硬件编解码、屏幕与网络。

## 日志事件

| `ev` | 含义 |
|---|---|
| `ready` | 注入成功；包含 agent 版本、模块路径、基址、五个角色解析出的 RVA/size/命中锚点，以及缺失或歧义列表 |
| `unlock` | 真实命中一次拦截。`feature=frame_rate/video_quality/custom_bitrate` 的记录带 `oldGrant/oldEngaged/oldReason`，`bitrate_limit` 带 `oldLimit/newLimit/requested/grantType` |
| `heartbeat` | 每 15 秒一次，`stats` 是各角色 `patched/already_allowed/ok` 等计数，`calls` 是包装函数调用次数 |
| `error` | 单个 hook 回调内部异常（不会让客户端崩溃） |
| `fatal` | 找不到模块、PE 解析失败或全部角色无法定位 |

`already_allowed` 只表示这一次调用原始结果本来就允许；`patched` 才是从拒绝改为放行。若 `stats` 为空，说明重挂后还没打开过视频设置，或者当前打开的设置没有触发这些函数。

## 命令行

```text
python uu_unlock.py [--pid PID] [--log PATH] [--duration SECONDS] [--quiet-heartbeat] [--version]
```

- `--pid`：同一台机器有多个 `GameViewer.exe` 时指定要挂的那个；默认自动选择第一个。
- `--log`：自定义事件日志路径，默认 `logs/uu_unlock.log`。
- `--duration 3600`：一小时后自动卸载；默认 `0` 表示一直运行到 `Ctrl+C`。
- `--quiet-heartbeat`：心跳仍写日志，但不在终端重复打印未变化的统计。

运行前先启动 UU 远程并让主控窗口保持登录；脚本只附加到已运行的进程，不会自行启动未知安装路径的客户端。不要同时运行多份 agent 对同一个 PID 重复挂钩。

## 兼容性验证（仅维护者本机）

| 客户端版本 | 离线解析（同一套锚点算法） | 运行时 |
|---|---|---|
| `4.49.0.6162` | 5/5，RVA 与手工逆向结果完全一致 | 只在维护者本机主控端实挂，`ready` 5/5；合成规则输入的 smoke test 命中 `video_quality`、`custom_bitrate` 的 `patched` 与 `bitrate_limit` 的 `8 → 50`。旧手工版的同类 hook 曾在真实 500 Mbps 会话请求中命中，通用版沿用同一组外层入口与码率上限入口 |
| `4.48.4.6020` | 5/5，自动解析到公开包装与辅助函数 | 仅做离线静态反编译核对，未在本机直接启动该版本做活体会话测试 |

以上只代表维护者本机的有限测试，不是在多种 Windows 版本、硬件、显卡、网络或其它账号上的兼容性承诺。通用版没有在每台机器上逐一验证；客户端更新后也可能变化。

`4.49.0.6162` 解析结果：`frame_rate=0x110ce90`、`video_quality=0x110cb90`、`custom_bitrate=0x110c910`、`bitrate_limit=0x110c390`、`upsell_guide=0x110bef0`。

`4.48.4.6020` 解析结果：`frame_rate=0x110b7d0`、`video_quality=0x110b4d0`、`custom_bitrate=0x110b250`、`bitrate_limit=0x110acd0`、`upsell_guide=0x110a830`。其中三个权益包装函数是最外层公开函数，反编译确认它们分别调用内层规则后把 16 字节判定复制到 `param_1`；外层改写同样覆盖内层结果。

仓库不包含网易的客户端二进制、账号信息、机器名或运行日志。

## 客户端更新后怎么检查

先不要注入，用离线镜像解析器检查新文件：

```powershell
python -m pip install -r requirements-dev.txt
python tools\analyze.py "C:\path\to\GameViewer.exe"
```

它输出的 RVA、函数大小和 5 个角色应与在线 agent 的 `ready` 事件一致。退出码 0 表示全部唯一命中。

- **只换了版本、日志格式没变**：直接正常运行，无需修改代码。
- **某个角色变红**：看 `problems` 是 `anchor not found` 还是 `ambiguous`。常见情况是日志文本改名或新增了一条同类日志；在 `agent/uu_unlock.js` 顶部的 `ANCHORS` 里补一条新前缀，同时更新 `tools/analyze.py` 的 `ANCHORS`，用离线工具确认唯一命中后提交 PR。整个过程仍不需要写函数地址。
- **结构大改**：若 `.pdata`、ABI 或调用路径都变了，离线工具会暴露缺失/歧义；以新反编译结果修订语义钩子即可。

### 如何新增一个版本到测试记录

1. 运行 `python tools\analyze.py <binary> --json` 保存输出。
2. 在本机仅用于测试的账号上运行 `python uu_unlock.py --log logs\版本号.log`。
3. 实际切换高帧率、高画质、自定义码率，确认日志中三类权益均出现 `patched`，码率上限出现 `oldLimit<newLimit`。
4. 在 Pull Request 里贴出版本号、解析表与脱敏后的 `unlock` 事件；不要提交客户端文件或完整日志。

## 开发与测试

```powershell
python -m pip install -r requirements-dev.txt
node --check agent\uu_unlock.js
python tools\analyze.py "D:\path\to\GameViewer.exe"
python uu_unlock.py --version
```

项目结构：

```text
agent/uu_unlock.js       运行时解析器 + Frida 钩子（唯一需要注入的脚本）
uu_unlock.py             跨机器 CLI：找进程、附加、打印并记录事件
start.bat                Windows 一键入口，缺依赖时自动安装
tools/analyze.py         离线解析镜像并打印角色→RVA 对照
requirements.txt         运行依赖（仅 frida）
requirements-dev.txt     离线分析额外需要 pefile
```

## 常见问题

**能连上但日志一直 `stats:{}`？** 先确认打开的是高帧率/高画质/自定义码率设置，而不只是聊天或文件传输窗口。切换一次档位再跑 `Get-Content logs\uu_unlock.log -Tail 10`。

**客户端重启后失效？** hook 只在进程内存里。重新运行 `python uu_unlock.py` 或 `start.bat` 即可，无需重新下载或改偏移。

**主控端和被控端都需要装吗？** 不需要。权益判定发生在显示远控画面、选择画质的那一端，即主控端。

**为什么码率拉到 500 反而卡？** 请求值已放行，但真实链路带宽或解码器可能吃不下。把自定义码率降到 50～150 Mbps 通常是更稳的折中；帧率/画质放行逻辑保持不变。

## License

MIT
