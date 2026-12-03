# SEQTRAK Studio 的 macOS 桌面版

[架构地图](../../../docs/架构地图.md) · [版本记录](../../../docs/开发进度.md)

从 1.1.0 或更早版本升级需要重装启动器。退出 App 并重启旧 MCP 服务后，在仓库根目录运行 `zsh platform/desktop/macos/install.zsh "$PWD"`。安装脚本读取仓库的 VERSION。

安装位置为 `~/Applications/SEQTRAK Studio.app`。打开 App、接上 SEQTRAK 后，Codex 可通过原来的 `seqtrak` MCP 读取真机。从 Dock 退出 App 时，只关闭 App 自己启动的服务。

Dock 版保留本地窗口的 `18982` 地址，草稿、恢复副本和设置仍由 App 原来的资料目录保存。界面和设备操作都转给 Codex 使用的本机 MCP 服务，默认端口是 `18981`。如果服务已经运行，App 会直接复用，未运行时则自行启动。首次验收可在 Codex 调用 `get_state`，核对已连接的设备和工程号。

需要重建时，先退出 App，再在此目录运行 `zsh install.zsh /path/to/seqtrak`。升级会复用已安装的 Electron，并保留上一版 App。全新安装会从 Electron 的官方发布页下载运行时并校验 SHA-256。应用需要 Studio 源码目录留在指定的位置。使用非默认 MCP 端口时，安装命令前设置一致的 `SEQTRAK_PORT`。

当前图标直接使用用户指定的 PNG。设计是左灰右橙的圆角方形，左侧有带刻度的双旋钮和两排独立浅灰方键。`Studio.png` 保留原图，`Studio.icns` 提供 macOS 所需的各尺寸图标。`render-icon.swift` 是上一版图标的绘制源文件。
