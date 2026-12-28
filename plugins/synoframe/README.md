# SynoFrame · 0.3.6

一次安装获得 synoframe Skill 和 MCP 启动配置。直接描述一个无需自建后端、分享链接就能用的应用，后续可以接着说“给首页加搜索”。助手就能参考工作台当前的 DCAPI 文档进行开发，在对话中配置主题、支付和模型，查看审核状态和调用费率，并将草稿送回工作台预览。发布前由你确认。

Install the SynoFrame Skill and its MCP launch configuration together. Describe the app, build it with DCAPI in your coding assistant, then confirm data, payment and model settings in chat. Review the draft before publishing.

## 安装插件

使用已核验发行版。市场和 npm 入口需在相应版本上线后使用。插件启动需要 Node.js 20+ 和 npx。

**WorkBuddy**　在支持自定义市场的版本中添加市场仓库 `https://github.com/dcnetio/synoframe-plugins.git`，选择 SynoFrame 并安装。

**Codex**　在终端执行以下命令。

```sh
codex plugin marketplace add https://github.com/dcnetio/synoframe-plugins.git
codex plugin add synoframe@synoframe
```

**DSH**　桌面版在 Plugins → Add plugin 中选择官方 npm 源，输入 `@dcnetio/synoframe-dsh@0.3.6`，安装后确认开关开启。Web 版使用独立配置，以下命令仅适用于 Web。

```sh
dsh plugin --profile web add @dcnetio/synoframe-dsh@0.3.6
```

## 试用

- 做个群里发链接就能用的报名页，不用服务器，先检查数据权限。
- 打开 SynoFrame，查看支付审核进度和模型调用价格，先不要改动。
- 把已有的预约应用改成可以快速发布的版本，保留现有数据配置。

## 连接和权限

所有地区统一使用 [SynoFrame 工作台](https://synoframe.com/)。正式发行后，可从 [安装与下载](https://get.baybird.cn/synoframe/) 获取插件和独立包。

安装本平台的 SynoFrame 插件后，检查工具列表中是否有 synoframe_get_capabilities。插件已包含 Skill 和 MCP 配置，避免重复添加。

从 0.3.0 升级时，请先停用旧的 SynoFrame 插件或手动添加的 MCP 服务。更新插件市场后重新安装，手动配置请替换为本版文件。DSH 用户移除旧组合包后刷新索引并安装 @dcnetio/synoframe-dsh@0.3.6。重启宿主，确认只保留一份 synoframe 服务，npm 启动参数使用 @dcnetio/synoframe-mcp@0.3.6。

使用 npm 入口需要 Node.js 20+ 和 npx。启动器会选择系统和芯片对应的程序。确认对应版本已发布后，用以下命令检查本机连接。

    npx -y @dcnetio/synoframe-mcp@0.3.6 --doctor

没有 Node.js 时，解压系统对应的离线包到固定目录。将 synoframe 目录导入技能管理器。
在 MCP 设置添加 stdio 服务 synoframe，命令选择解压后的 synoframe-local-mcp（Windows 带 .exe），参数留空。请勿重复注册。

重新打开宿主，启用技能自动选择后可直接说“做一个不用服务端、可以快速发布的预约网站”。确定应用后接着说“加个预约人数限制”即可。自动选择由宿主决定，实际发布仍需确认。

如需手动检查连接，在支持斜杠调用的平台输入 /synoframe，也可在命令后直接写需求。Codex 可从技能菜单选择 SynoFrame，独立安装时可输入 $synoframe。登录后才能操作应用。

新任务先在对话右侧打开工作台，后续复用连接。加载个人应用期间已可查看公开规范和 DCAPI 资料。短暂断线会自动重连。面板意外关闭后，在原对话说“继续使用 SynoFrame”即可请求重新打开。WorkBuddy 可选 Open right panel → Open browser，DSH 可选 Open right sidebar → Browser，Codex 可使用客户端提供的内置浏览器。普通浏览器由助手调用 synoframe_open_widget 并设置 presentation=browser，直接打开一次性本机入口，不要分享连接地址。

连接工具需要原生 MCP Apps 或本机浏览器连接页、WebRTC Direct 和持久化网页存储。直接打开官网只能确认页面可见，读取到当前应用规范和 SDK 版本后才能确认桥接成功。
草稿保存在当前工作台，跨设备前请先在 SynoFrame 中提交版本。发布需在工作台确认。

宿主和工作台会处理所选项目源码、配置及提示词。请排除敏感文件。主题初始化可能创建远端资源并设置访问权限。使用付费模型前请在工作台核对费用。
