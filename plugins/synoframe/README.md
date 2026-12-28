# SynoFrame

在 WorkBuddy、Codex 或 DSH 里说出你的需求，做一个能分享的报名页、预约网站或小工具，无需自建服务器。

**[安装 SynoFrame](https://get.baybird.cn/synoframe/)**　·　[打开工作台](https://synoframe.com/)

## 1. 选一个工具安装

已安装？直接看第 2 步。以下安装方式需要 Node.js 20+ 和 npx。没有 Node.js 时，可在[下载页](https://get.baybird.cn/synoframe/)选择独立包。

### WorkBuddy

在插件市场添加下方自定义市场地址，找到 **SynoFrame**，点击「安装」并启用。

```text
https://github.com/dcnetio/synoframe-plugins.git
```

### Codex

打开终端，依次运行这两行命令。

```sh
codex plugin marketplace add https://github.com/dcnetio/synoframe-plugins.git
codex plugin add synoframe@synoframe
```

### DSH

桌面版打开 **Plugins → Add plugin**，选择官方 npm 源，粘贴下方包名，安装并启用。

```text
@dcnetio/synoframe-dsh@0.3.6
```

<details>
<summary>使用 DSH 网页版？</summary>

在运行 DSH 的电脑上打开终端，执行以下命令。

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
