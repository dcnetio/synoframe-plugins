# SynoFrame

**从一句话到一个能收款的应用。** 在 WorkBuddy、Codex 或 DSH 里描述需求，边聊边改，预览满意后在工作台一键发布。

注册后即可免费一键部署应用、接入支付和 AI 模型。收款需通过审核，交易手续费以渠道为准。

- **免购服务器、域名和 SSL 证书**　使用去中心化云托管，发布后直接分享平台链接。
- **直接接入支付**　在对话里设置报名费或服务套餐，跟踪审核进度，审核通过后确认绑定并发布。
- **自动配置 AI 模型**　比较不同模型的调用价格，选定并确认后，助手自动接入。
- **制作海报和短片**　打开工作台顶部的「应用广场」，搜索和收藏服务，比较模型价格，低成本生成图片和视频。聊天中制作图片、视频或音乐需手动调用 SynoFrame 技能，请在工作台核对参数和费用后手动发送。其他创作请求沿用你选择的模型。模型调用另行计费。

使用默认链接，无需为平台域名单独办理 ICP 备案。自有域名备案、ICP 许可证及其他商用资质要求取决于实际业务和适用法规。

**[安装 SynoFrame](https://get.baybird.cn/synoframe/)**　·　[打开工作台](https://synoframe.com/)

## 1. 选一个工具安装

GitHub 或 npm 下载超时？用 **[镜像安装](https://get.baybird.cn/synoframe/?source=mirror)**，从官方站获取市场包并通过 npmmirror 启动 MCP。没有 Node.js 或镜像未同步时，选 **[国内直连](https://get.baybird.cn/synoframe/?source=direct)**，下载「Skill + MCP」，解压后按页面提示导入技能并生成本机配置。

已安装？直接看第 2 步。以下市场安装方式需要 Node.js 20+ 和 npx。

<details>
<summary><strong>WorkBuddy</strong> · 添加自定义市场（展开图文步骤）</summary>

1. 打开插件市场，选择添加自定义市场。
2. 复制 Git 地址，粘贴到市场地址栏，确认添加。
3. 在新市场找到 SynoFrame，点击「安装」并启用。

```text
https://github.com/dcnetio/synoframe-plugins.git
```

![WorkBuddy 安装示意图，步骤见上方](./plugins/synoframe/assets/install-workbuddy.svg)

没有自定义市场入口？可在安装页下载独立包，按说明导入 Skill 并添加 MCP。已装组合插件的用户无需重复添加。

</details>

<details>
<summary><strong>Codex</strong> · 用终端安装（展开图文步骤）</summary>

1. 确认电脑已安装 Codex CLI。Mac 打开「终端」，Windows 打开 PowerShell。命令要在终端运行。
2. 运行第一行添加插件市场。已经添加过这个市场，可以跳过这一行。
3. 第一行成功后运行第二行。重开 Codex，新建对话，从技能菜单选择 SynoFrame。

```sh
codex plugin marketplace add https://github.com/dcnetio/synoframe-plugins.git
codex plugin add synoframe@synoframe
```

![Codex 安装示意图，步骤见上方](./plugins/synoframe/assets/install-codex.svg)

菜单中也可能显示 synoframe:synoframe。若提示找不到 codex，请先安装或更新 Codex CLI，再打开新终端。

</details>

<details>
<summary><strong>DSH</strong> · 桌面版和网页版（展开图文步骤）</summary>

1. 桌面版打开 Plugins，点击 Add plugin。
2. 选择 Official npm registry（官方 npm 源），粘贴完整包名，保留版本号。
3. 安装后启用 SynoFrame，在插件列表确认已启用。

```text
@dcnetio/synoframe-dsh@0.3.22
```

![DSH 安装示意图，步骤见上方](./plugins/synoframe/assets/install-dsh.svg)

仅使用网页版？跳过桌面版步骤，在运行 DSH 的电脑上执行以下命令，再重启 DSH Web。两个版本分别安装。

```sh
dsh plugin --profile web add @dcnetio/synoframe-dsh@0.3.22
```

</details>

## 2. 新建对话，试着做个报名页

启用组合插件后，新建对话，直接描述需求。比如「用架码开发一个预约系统」或「写个小工具，帮我算每月开销」。去中心化云托管支持免部署，正式发布仍需你确认。

```text
帮我做一个 app，用来组织周末活动，填写昵称就能报名，限 30 人。做好后给我预览链接。
```

宿主会根据请求选择技能。如果没有选中，在原对话说「用 SynoFrame 继续刚才的需求」，或从技能列表选择 SynoFrame。只安装 MCP 时还需启用配套 Skill 才能使用技能匹配。

连接工作台无需登录。使用 WorkBuddy、Codex 或 DSH 开发应用或手动调用创作服务前，必须先登录 SynoFrame。请在工作台点击「登录 / 注册」，完成验证后核对账号，点击「确认登录并继续」。助手核实账号后会继续当前任务。注册应用、同步草稿和发布仍需单独授权。可选微信、手机号或账号密码。首次微信授权需绑定手机号，未注册的手机号通过短信验证后自动注册。使用账号密码时可点「立即注册」，密码和助记词由你自己保管。一个账号可登录支持 DC 统一登录的应用，无需重复注册。登录后点「查看存储空间」核对用量。

确认后，助手会继续原任务。若等待超时，回到原对话说「继续」。按提示确认应用名称。没看到工作台？请在原对话说「继续连接 SynoFrame」。WorkBuddy 会先检查右侧内置浏览器。仅当你选择手动配对时，才在「打开右侧面板 → 打开浏览器」中使用助手提供的本次 127.0.0.1 工作台地址。已登录请保留页面，等待助手连接。

## 3. 预览、修改、分享

1. 点开聊天里的预览链接，看看效果。
2. 在原对话里接着说「把人数上限改成 50 人，报满后显示名额已满」。
3. 满意后说「帮我准备发布」，到工作台确认上线。分享**发布后的正式链接**，预览链接仅限本机使用。
