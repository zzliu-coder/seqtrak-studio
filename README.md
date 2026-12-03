# SEQTRAK Studio

用浏览器连接 Yamaha SEQTRAK，查看机身状态、编辑 Pattern、编排 Song 和备份工程。仓库也包含与 Studio 配套的 SEQTRAK Skill 和 MCP 服务。

## 启动 Studio

1. 下载或克隆本仓库，安装 Node.js 22 或更新版本。
2. 在仓库根目录运行 `node mcp/seqtrak-mcp.js --bridge-only`。
3. 用 Chrome 打开 [Studio](http://127.0.0.1:18981/studio/)。用 USB 数据线接机器，在 Studio 顶栏连接 MIDI，允许浏览器访问设备。
4. Windows 的真机连接先用 USB。按 [Yamaha 连接指南](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_015.html) 安装 Yamaha Steinberg USB Driver。Windows 真机流程需在目标电脑实测。

桌面版、网页和 MCP 共用此仓库的源码。更新后重启 Studio 即可载入新版本。出厂音色名称和分类随源码提供。完整的离线试听片段需要在本机另外准备，仓库里的生成脚本目前适配 macOS 的 Yamaha App。

网页、桌面和 Codex 共用一个 MCP 服务。需要指定真机 IPv4 地址时，启动服务前设置 `SEQTRAK_WIFI_HOST`。

## 安装 macOS 桌面版

需要 Node.js 和 Python 3。在仓库根目录运行：

```sh
zsh desktop/macos/install.zsh "$PWD"
```

应用安装到 `~/Applications/SEQTRAK Studio.app`。安装后保留仓库目录。桌面版复用或启动本机 MCP 服务，默认端口为 `18981`。详见 [macOS 桌面版说明](desktop/macos/README.md)。

## 使用 SEQTRAK Skill

从这个仓库目录打开 Codex，调用 [seqtrak Skill](.agents/skills/seqtrak/SKILL.md)。它的音色查询脚本和 Studio 共用仓库里的出厂目录，请保留仓库内的目录结构。

需要让 Skill 读写真机时，按 [MCP 安装说明](mcp/README.md) 注册服务，并打开 MCP 启动的 Studio 页面。

## 开发与验证

日常修改和发布都在安装时指定的仓库完成。安装 Playwright 和 Chrome 后，可用 `node --test tools/test-*.cjs` 运行离线测试。测试使用模拟端口，不向乐器写入数据。

## 与 Yamaha SEQTRAK 的关系

SEQTRAK Studio 是为 Yamaha SEQTRAK 编写的独立工具。Yamaha 和 SEQTRAK 名称用于说明兼容设备。出厂音色的名称、分类和 MIDI 编号参考 [Yamaha SEQTRAK Data List](https://data.yamaha.com/files/download/other_assets/5/2226075/SEQTRAK_data_list_En_D0.pdf)。

## 使用许可

项目自己的代码和文档采用 [SEQTRAK Studio 非商业使用许可](LICENSE)。非商用可使用、修改和再分发。分发时请保留原版权声明和完整许可文本。商用须先取得权利人的书面同意，可联系 [仓库维护者](https://github.com/zzliu-coder) 申请。

Yamaha 的商标、出厂数据、音频素材和其他第三方内容依各自条款处理。
