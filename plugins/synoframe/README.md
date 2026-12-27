# SynoFrame · 0.3.1

一次安装获得 synoframe Skill 和 MCP 启动配置。直接描述一个无需自建后端的应用，助手就能参考工作台当前的 DCAPI 文档进行开发，校验数据、支付和模型配置，并将草稿送回工作台预览。发布前由你确认。

Install the SynoFrame Skill and its MCP launch configuration together. Describe the app, build it with DCAPI in your coding assistant, then check data, payment and model bindings in the workspace. Review the draft before publishing.

## 安装插件

使用已核验发行版。市场和 npm 入口需在相应版本上线后使用。插件启动需要 Node.js 20+ 和 npx。

**WorkBuddy**　在支持自定义市场的版本中添加市场仓库 `https://github.com/dcnetio/synoframe-plugins.git`，选择 SynoFrame 并安装。

**Codex**　在终端执行以下命令。

```sh
codex plugin marketplace add https://github.com/dcnetio/synoframe-plugins.git
codex plugin add synoframe@synoframe
```

**DSH**　在支持 MCP Apps 的配置中安装组合包。以下命令以 web 配置为例。

```sh
dsh plugin --profile web add @dcnetio/synoframe-dsh@0.3.1
```

## 试用

- 帮我做一个不用服务端就能用的活动报名网站，先列出需要的数据权限。
- 打开 SynoFrame，检查当前草稿的支付和模型配置，先不要改动。
- 把已有的预约应用改成可以快速发布的版本，保留现有数据配置。

## 连接和权限

所有地区统一使用 [SynoFrame 工作台](https://synoframe.com/)。正式发行后，可从 [安装与下载](https://get.baybird.cn/synoframe/) 获取插件和独立包。

安装本平台的 SynoFrame 插件后，检查工具列表中是否有 synoframe_get_capabilities。插件已包含 Skill 和 MCP 配置，避免重复添加。

从 0.3.0 升级时，请先停用旧的 SynoFrame 插件或手动添加的 MCP 服务。更新插件市场后重新安装，手动配置请替换为本版文件。DSH 用户移除旧组合包后刷新索引并安装 @dcnetio/synoframe-dsh@0.3.1。重启宿主，确认只保留一份 synoframe 服务，npm 启动参数使用 @dcnetio/synoframe-mcp@0.3.1。

使用 npm 入口需要 Node.js 20+ 和 npx。启动器会选择系统和芯片对应的程序。确认对应版本已发布后，用以下命令检查本机连接。

    npx -y @dcnetio/synoframe-mcp@0.3.1 --doctor

没有 Node.js 时，解压系统对应的离线包到固定目录。将 synoframe 目录导入技能管理器。
在 MCP 设置添加 stdio 服务 synoframe，命令选择解压后的 synoframe-local-mcp（Windows 带 .exe），参数留空。请勿重复注册。

重新打开宿主，启用技能自动选择后可直接说“做一个不用服务端、可以快速发布的预约网站”。无需输入命令，实际发布仍需确认。

如需手动检查连接，在支持斜杠调用的平台输入 /synoframe，也可在命令后直接写需求。Codex 可从技能菜单选择 SynoFrame，独立安装时可输入 $synoframe。登录后才能操作应用。

需要宿主支持 MCP Apps、WebRTC Direct 和持久化网页存储。仅列出工具无法证明页面已连接。
草稿保存在当前工作台，跨设备前请先在 SynoFrame 中提交版本。发布需在工作台确认。

宿主和工作台会处理所选项目源码、配置及提示词。请排除敏感文件。主题初始化可能创建远端资源并设置访问权限。使用付费模型前请在工作台核对费用。
