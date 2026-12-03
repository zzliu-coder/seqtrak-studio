# SEQTRAK MCP

在 Codex 中注册脚本，把示例路径换成仓库在你电脑上的绝对路径。

```text
codex mcp add seqtrak -- node "<仓库绝对路径>/mcp/seqtrak-mcp.js"
```

新开 Codex 会话，打开 [MCP 版 Studio](http://127.0.0.1:8787/studio/)，接 USB 并连接 MIDI，让页面保持打开。把客户端工具列表里的 `get_state` 作为第一次只读检查。如果另设了 `SEQTRAK_PORT`，浏览器使用对应端口。

机身面板和工程操作依赖实际设备连接。自动 USB 音频回录、蓝牙 MIDI 配对和 Wi-Fi 扫描使用 macOS 工具。Windows 先走 USB MIDI。

## 与 macOS 桌面版共用服务

桌面版默认使用 `18981`。要让 Codex 和桌面版连接同一个服务，注册时指定相同的端口：

```text
codex mcp add seqtrak --env SEQTRAK_PORT=18981 -- node "<仓库绝对路径>/mcp/seqtrak-mcp.js"
```

打开桌面版并连接真机即可。需要网页入口时可打开 [Studio](http://127.0.0.1:18981/studio/)。


## 音序写入

- `set_drum_steps` 默认替换当前长度内的鼓点，保留长度之外的隐藏鼓点。`set_drum_step_detail` 按需读取当前 Pattern，修改后读回鼓格。
- `set_synth_notes` 在停播时支持 8–11 号轨当前 Pattern 的 MIDI 批量写入和替换。改变长度、编辑其他 Pattern 等操作可能需要工程传输。`replace=false` 按音高和精确起始时间合并，保留同格不同微时序的重复音。
