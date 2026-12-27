# SynoFrame Skill

用自然语言描述一个应用，让 WorkBuddy、Codex 或 DSH 编写前端，用 DCAPI 接入数据、支付和模型，再回到 [SynoFrame 工作台](https://synoframe.com/) 配置和预览。无需自己部署业务后端。

Build and edit apps with your coding assistant. SynoFrame connects the frontend to DCAPI and lets you review the draft before publishing.

## 先试一句

> 做一个不用服务端就能用的活动报名网站，有名额限制和报名名单。先告诉我需要配置哪些数据权限。

也可以接着说“把刚才的网站改成可以快速发布的版本，保留已有数据配置”。启用自动选择后，宿主会结合上下文匹配去中心化、免自建后端、快速发布等需求。匹配由宿主决定。

| 使用场景 | 可以这样说 |
| --- | --- |
| 检查连接 | 打开 SynoFrame，告诉我当前 DCAPI 版本，先不要创建应用。 |
| 修改已有应用 | 给我的预约应用增加付费场次，沿用已有配置，先列出改动。 |
| 发布前检查 | 检查当前草稿还有哪些模型或支付配置没填，先不要发布。 |

## 安装与调用

正式发行后，可从 [SynoFrame 安装与下载](https://get.baybird.cn/synoframe/) 获取插件、独立 Skill 和各系统的 MCP 安装包。

推荐安装同时包含 Skill 和 MCP 配置的 SynoFrame 插件。只下载了 Skill 时，导入含 [SKILL.md](SKILL.md) 的 `synoframe` 目录，另行注册同一发行版的 **SynoFrame MCP**。已有服务时保留一份即可。详见[连接指南](references/host-install.md)。

| 平台 | 手动调用 |
| --- | --- |
| WorkBuddy | 在技能菜单选择 SynoFrame。支持斜杠命令时输入 `/synoframe` |
| Codex | 在技能菜单选择 SynoFrame。独立安装可用 `$synoframe`，插件可能显示为 `synoframe:synoframe` |
| DSH | 在启用 MCP Apps Host 的配置中输入 `/synoframe` |

单独调用会检查连接。看到工作台并成功读取应用规范后，就能开始开发。若只看到工具列表，请确认宿主支持 MCP Apps、WebRTC Direct 和持久化网页存储。使用工作台需要联网，操作应用时在工作台登录。

## 从需求到发布

1. **确认应用**。新建时确认名称、简介和应用 ID，工作台自动建立最小蓝图。修改已有应用时先读取草稿，保留现有配置。
2. **编写和检查**。宿主自行规划界面、代码和测试。Skill 通过 MCP 获取当前工作台的文件命名规则、DCAPI 指南和类型声明。服务能力通过 DCAPI 接入，缺少的能力会明确提示。
3. **配置和预览**。在应用详情页检查数据权限、支付套餐和模型绑定。静态检查通过后仍需预览并测试实际业务。
4. **确认发布**。同步保存到当前工作台的浏览器草稿。切换设备前先提交版本。申请发布会打开审核页面，最后由你确认上线。

## 数据、权限与费用

- 处理应用时，宿主和工作台可能接收项目源码、配置和提示词。请排除密钥、个人敏感信息、依赖目录和构建产物。
- 覆盖既有草稿、初始化数据主题和请求发布需分别确认。主题初始化可能创建资源、设置访问权限及导入初始数据。
- 用 SynoFrame 生成图片、视频或音乐时，助手可预填参数。请在工作台查看所选服务和积分消耗后提交。生成结果在工作台查看。

进一步了解[项目配置约定](references/project-format.md)和 [MCP 工具协议](references/protocol.md)。
