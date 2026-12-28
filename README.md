# SynoFrame

**从一句话到一个能收款的应用。** 在 WorkBuddy、Codex 或 DSH 里描述需求，边聊边改，预览满意后在工作台一键发布。

- **免购服务器、域名和 SSL 证书**　使用去中心化云托管，发布后直接分享平台链接。
- **直接接入支付**　在对话里设置报名费或服务套餐，跟踪审核进度，审核通过后确认绑定并发布。
- **自动配置 AI 模型**　比较不同模型的调用价格，选定并确认后，助手自动接入。

使用默认链接，无需为平台域名单独办理 ICP 备案。自有域名备案、ICP 许可证及其他商用资质要求取决于实际业务和适用法规。

**[安装 SynoFrame](https://get.baybird.cn/synoframe/)**　·　[打开工作台](https://synoframe.com/)

## 1. 选一个工具安装

已安装？直接看第 2 步。以下安装方式需要 Node.js 20+ 和 npx。没有 Node.js 时，可在[下载页](https://get.baybird.cn/synoframe/)选择独立包。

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
@dcnetio/synoframe-dsh@0.3.6
```

![DSH 安装示意图，步骤见上方](./plugins/synoframe/assets/install-dsh.svg)

仅使用网页版？跳过桌面版步骤，在运行 DSH 的电脑上执行以下命令，再重启 DSH Web。两个版本分别安装。

```sh
dsh plugin --profile web add @dcnetio/synoframe-dsh@0.3.6
```

</details>

## 2. 新建对话，试着做个报名页

重开你使用的工具，把这句话发给助手。

```text
用 SynoFrame 做一个周末活动报名页，填写昵称就能报名，限 30 人。做好后给我预览链接。
```

工作台打开后，按提示登录并确认应用名称。没看到工作台？从技能菜单选择 **SynoFrame**，再发送需求。

## 3. 预览、修改、分享

1. 点开聊天里的预览链接，看看效果。
2. 在原对话里接着说「把人数上限改成 50 人，报满后显示名额已满」。
3. 满意后说「帮我准备发布」，到工作台确认上线。分享**发布后的正式链接**，预览链接仅限本机使用。
