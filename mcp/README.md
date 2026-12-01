# SEQTRAK MCP

在 Codex 中注册脚本，把示例路径换成仓库在你电脑上的绝对路径。

```text
codex mcp add seqtrak -- node "<仓库绝对路径>/mcp/seqtrak-mcp.js"
```

新开 Codex 会话，打开 [MCP 版 Studio](http://127.0.0.1:8787/studio/)，接 USB 并连接 MIDI，让页面保持打开。把客户端工具列表里的 `get_state` 作为第一次只读检查。如果另设了 `SEQTRAK_PORT`，浏览器使用对应端口。

机身面板和工程操作依赖实际设备连接。自动 USB 音频回录、蓝牙 MIDI 配对和 Wi-Fi 扫描使用 macOS 工具。Windows 先走 USB MIDI。
