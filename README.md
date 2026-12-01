# SEQTRAK Studio

用浏览器连接 Yamaha SEQTRAK，查看机身状态、编辑 Pattern、编排 Song 和备份工程。仓库也包含与 Studio 配套的 SEQTRAK Skill 和 MCP 服务。

## 启动 Studio

1. 下载或克隆本仓库，安装 Node.js 22 或更新版本。
2. 在仓库根目录运行 `node tools/studio-wifi.cjs`。
3. 用 Chrome 打开 [Studio](http://127.0.0.1:8769/)。用 USB 数据线接机器，在 Studio 顶栏连接 MIDI，允许浏览器访问设备。
4. Windows 的真机连接先用 USB。按 [Yamaha 连接指南](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_015.html) 安装 Yamaha Steinberg USB Driver。Windows 真机流程需在目标电脑实测。

这是源码快照。出厂音色名称和分类随源码提供。完整的离线试听片段需要在本机另外准备，仓库里的生成脚本目前适配 macOS 的 Yamaha App。

## 使用 SEQTRAK Skill

从这个仓库目录打开 Codex，调用 [seqtrak Skill](.agents/skills/seqtrak/SKILL.md)。它的音色查询脚本和 Studio 共用仓库里的出厂目录，请保留仓库内的目录结构。

需要让 Skill 读写真机时，按 [MCP 安装说明](mcp/README.md) 注册服务，并打开 MCP 启动的 Studio 页面。
