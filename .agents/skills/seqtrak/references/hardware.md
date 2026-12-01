# 面板与连接

## 恢复 Studio 桥接

一条可用的链路要经过 Codex → 本机 MCP 服务 → Studio App 窗口或浏览器页面 → 双向 MIDI → SEQTRAK。Wi-Fi 文件传输和 USB 音频回录另行确认。

1. **查当前入口和状态。** 从当前客户端配置、App 安装说明或启动日志找实际服务地址。先用注册的 `get_state`。用配置地址的 `GET /status` 确认响应来自 `seqtrak-mcp`，看 `pageConnected`、主页面的 `ready`，以及是否有 `busy` 或排队操作。主页面 `ready` 表示 MIDI 双向已接通并读到了工程号。若已有操作在运行，先查原操作状态并等它完成，再切换连接。写入前确认当前工程的最新状态和操作范围。
2. **优先恢复支持 MCP 的 App。** 如果该包提供内置桥接，先打开已有 App 并使用它提供的服务地址。若当前 App 只有 Studio 界面或连接的是另一套服务，打开已配置 MCP 端口的 `/studio/`，优先用已有 Chrome 标签页。使用同一地址的正确入口，浏览器才会接入对应的桥接。在 Mac 上可以用 `open -a 'Google Chrome' '<已配置的 Studio URL>'`，Windows 可以从已安装的 Chrome 或 Edge 打开同一个本机 URL。初次连接若浏览器请求 MIDI（含 SysEx）权限，完成正常授权。
3. **分辨 MCP 工具缺失和页面缺失。** 如果客户端没加载 MCP 工具，但本机服务在运行，可以通过同一地址的 `POST /tool` 调用只读工具，JSON 为 `{"name":"get_state","arguments":{}}`，请求头为 `Content-Type: application/json`。若监听端口确实没有服务，用安装包提供的启动方式或运行已配置的 `seqtrak-mcp.js --bridge-only`，并保留原配置的 `SEQTRAK_PORT`，再打开它的 `/studio/`。端口已被占用时先核对服务身份。
4. **页面已连接但设备未就绪时，恢复 MIDI。** 在 Studio 的连接里选同一台 SEQTRAK 的输入、输出。实时控制可用 USB 或已配对的蓝牙 MIDI。工程归档、批量读写和素材传输走 USB，或走蓝牙 MIDI 唤起 Wi-Fi；以实际操作读回为准。等待页面就绪，再取当前工程、播放和录音状态。只有系统尚未看见设备或权限必须由用户操作时，才集中说明所需接线、配对或授权。
5. **需要绕过前端故障时，优先保留同一套 Studio 操作。** 浏览器自动化可用于重新打开可桥接的页面、连接 MIDI，或复用 Studio `window.ST` 的现有只读接口。只有已知的设备命令才能走直接 MIDI 只读诊断。若写入已有操作号、正在运行或结果不明，保留原操作，先查 `get_operation_status` 并读回目标，再决定剩余动作。任何路径都沿用本次已授权工程和操作范围。

本机的 Mac **SEQTRAK Studio.app 自 1.0.5 起**沿用 18982 的窗口地址，把 Studio 请求转给 Codex 使用的 18981 MCP。启动 App 后用 `get_state` 确认设备和工程号。仍在用 1.0.4 时，可用 [MCP 自带的 Studio 页面](http://127.0.0.1:18981/studio/)。Windows 打包按实际安装包和 MCP 配置验收。先做到「启动 App → 查到桥接页面就绪 → 只读返回正确设备和工程号」。

## 先确认连接

- **USB**。用可传数据的 USB-C 线连 Mac。Studio 的输入和输出都选 SEQTRAK USB。真机身份与工程号读回后可以走 MIDI 操作。若要回录声音，Mac 录音输入另外选 SEQTRAK USB 音频。换线前先结束读写，拔下后至少等 6 秒再插。
- **蓝牙 MIDI**。已有设备端口时先让 Studio 使用已连接的端口。要进入配对，用户按住机身左上 `ALL`，短按 `SWING` 后松开。电平灯白色亮约 2 秒，接下来有 30 秒可在 Mac 的蓝牙 MIDI 选择器连接 `SEQTRAK_…`。青蓝亮约 2 秒表示蓝牙已经连接。以 Studio 实际读到设备与工程为准。
- **Wi-Fi 文件传输**。先连蓝牙 MIDI，通过 Studio 设备连接里的 Wi-Fi 设置让真机加入 2.4 GHz 网络。传文件时用两端的 SEQTRAK 蓝牙 MIDI 端口唤起 Wi-Fi，最终以 Wi-Fi 读到设备数据为准。蓝牙 MIDI 在线只证明 MIDI 路径可用。

[Yamaha 面板说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_002.html) · [Yamaha 连接说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_015.html)

## 什么时候需要用户按键

- **能从 Studio 或 MCP 做的动作**，例如切工程、停播、写 Pattern、换音色、导入已有 WAV，直接走现成工具。连接正确时，用户通常可以全程不用按键。
- **第一次蓝牙配对、设备断电或 USB 未连接**，先用当前系统设备状态定位缺的那一步，再请用户开机、接线或按配对组合键。内容管理模式断线时，Yamaha 手册说明可以按 `ALL` 退出。先确认传输已停且确实卡在该模式。
- **要录一段新的声音**，电脑先读工程、采样源和目标键位，可用 MCP 设置采样源、预备拍和自动标准化。用户按 `SAMPLER` 轨旋钮，再按要录到的合成器琴键 1–7，目标键会红闪。短按机身上沿 `KEY` 旁的 `REC SAMPLE` 开始，再短按一次结束，采样最长 16 秒。按指定琴键试听，或由电脑触发并回录。按键前说明它会把声音分配给当前工程的指定键位。
- **要从面板切工程**，停播后让用户按住右侧 `PROJECT↑`，短按工程对应的鼓键 1–8 后松开。需要删除整个槽时，Yamaha 的组合键是同时按住 `PROJECT↑` 和 `DELETE` 再按对应鼓键，动作会删除该槽内容并留下默认的一颗 KICK。只在用户指定要删除整个工程后提出此操作。

向用户一次给齐准备条件、具体键位、短按或长按、灯或屏幕的成功提示、做完后该停在哪里。涉及录音如果要等电脑送声，先准备好监听再请用户按。用户说按得不准时，先读回观察到的变化，再确定是否真的需要重做。

[Yamaha 采样说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_008.html) · [Yamaha 工程操作](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_004.html) · [Yamaha 内容管理模式](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_014.html)
