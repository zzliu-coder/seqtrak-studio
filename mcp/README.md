# SEQTRAK MCP

在 Codex 中注册脚本，把示例路径换成仓库在你电脑上的绝对路径。

```text
codex mcp add seqtrak -- node "<仓库绝对路径>/mcp/seqtrak-mcp.js"
```

新开 Codex 会话，使用已连接的桌面 App，或打开 [Studio 网页](http://127.0.0.1:18981/studio/) 并连接 MIDI。保持一个窗口打开即可。把客户端工具列表里的 `get_state` 作为第一次只读检查。如果另设了 `SEQTRAK_PORT`，浏览器使用对应端口。

机身面板和工程操作依赖实际设备连接。自动 USB 音频回录、蓝牙 MIDI 配对和 Wi-Fi 扫描使用 macOS 工具。Windows 先走 USB MIDI。

桌面、浏览器和 Codex 默认共享端口 `18981` 和同一份操作记录。单独开网页时可用 `node mcp/seqtrak-mcp.js --bridge-only`。已有兼容服务会直接复用。更换端口应给所有入口设置同一个 `SEQTRAK_PORT`。

## 版本与连接

1.1.1 使用第 3 版桥接协议，支持按功能划分的资源路径。升级时先退出旧 App，重启正在托管旧服务的终端或 MCP 客户端，再打开新版。桌面窗口的 `18982` 只转发请求，所有指令由同一服务处理。

从默认地址的 [服务状态](http://127.0.0.1:18981/status) 可查看版本和已连接页面。页面的 `ready` 为真表示 MIDI 双向可用，且已收到本次连接的工程号。仅有窗口在线或上一次缓存的工程号时，仍应等设备确认。

服务入口在 [seqtrak-mcp.js](seqtrak-mcp.js)，[桥接](bridge/) 管理页面与队列，[工具](tools/) 负责参数和调用。参见[架构地图](../docs/架构地图.md)。

## 音序写入

- `set_drum_steps` 默认替换当前长度内的鼓点，保留长度之外的隐藏鼓点。`set_drum_step_detail` 按需读取当前 Pattern，修改后读回鼓格。
- `set_synth_notes` 在停播时支持 8–11 号轨当前 Pattern 的 MIDI 批量写入和替换。改变长度、编辑其他 Pattern 等操作可能需要工程传输。`replace=false` 按音高和精确起始时间合并，保留同格不同微时序的重复音。
