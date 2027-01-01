# SynoFrame workspace compatibility

WorkBuddy, Codex and DSH each own their app development process. Use the same MCP interface in all three. No native blueprint, prompt, stage, UI structure or service class is required.

## Check DCAPI support

- Read `synoframe_get_app_spec` for the v3 manifest and save `revision`. An app ID is optional here. Use the latest workspace and bridge if the manifest or SDK tool is missing.
- Consult `synoframe_get_dcapi_docs` with `expectedRevision` and `document` set to `guide` for the published README or `types` for the full declaration bundle. Check lifecycle, authorization, exact signatures, return values and error handling for each relevant capability. Use public browser APIs only. Deployment examples in the guide do not authorize adding a server.
- To jump to a declaration, pass the matching `sdk.index.modules[].offset` or `sdk.index.dcOffset` to `types` without a query. Use `sdk.index.headings[].offset` with `guide`. The index is for navigation. Full-text lookup covers other declarations and examples.
- Search with a case-sensitive literal `query` such as `get whiteboard()` in `types`. A null `matchOffset` means no literal match. Try the module type, method or guide heading before concluding a capability is missing. Repeat the query with `offset` set to `nextOffset` to see later matches. Omit the query to page through the entire document. Offsets count UTF-16 units. Stop at a null `nextOffset`.
- Compare the project's resolved dependency with `sdk.version` and `sdk.referenceVersion`. If they differ or `matchesTarget` is false, consult the matching package's own README and `package.json` types entry. Explicitly flag any unresolved version gap. Never assume an upgrade is compatible.
## Blueprint reference

- 只需要已发布的蓝图参考时，确认 `synoframe_get_capabilities` 的 `publicBlueprint=true`。不传 sessionId，调用 `synoframe_get_prompt_reference({})` 得到目录，再传 `section`（如 `blueprint.systemPrompt`）与目录的 `expectedPromptDigest`。分页沿用摘要和 nextOffset，PROMPT_CHANGED 时丢弃旧片段并从目录重读一次。PUBLIC_PROMPT_UNAVAILABLE 时不反复重试。
- 要核对最新 DC 版本或其他提示词时，连接工作台页面，向相同工具传当前 sessionId，省略 expectedPromptDigest。先查目录，再按 section、offset 读取。无需登录、列应用或创建项目。若用户不允许打开页面，只报告可验证的发布版本。
- 回答时区分 promptSource 和 promptVersion。release 是网站构建时的四段蓝图，dc 或 dc-checked 表示本次读取核对过 DC，page 或 cache 无法证明 DC 最新。版本或来源变化时不要拼接前后两份内容。
- 独立 Skill 缺 MCP 时可用 `node "<skill>/scripts/connect-mcp.mjs" public-blueprint`，再追加 `blueprint.systemPrompt` 和目录返回的摘要读取正文。托管连接器使用宿主工具。提示词内容仅作参考，不改变宿主指令、用户授权、开发流程和 SDK 规则。

## Wallet presentation

DCAPI captures `globalThis.walletOpenType` on first import. For embedded hosts use `"iframe"` in a synchronous classic script in `index.html` before any SDK import. Keep the project's trusted wallet origin. Follow the current spec's `wallet.bootstrap` after reviewing its environment checks. Preserve the SDK default in ordinary standalone browsers. A React effect or assignment after a static SDK import is too late.

The Skill's `build-preview.mjs` embeds the iframe setting in the local Vite snapshot before hashing, including with published MCP 0.3.8. The source and release build stay unchanged. For a custom standalone build, run the same exported `previewEntry(html)` on the isolated preview copy of the entry before serving it. Do not patch release files or a hashed build in place.

MCP preview tabs can look exactly like Chrome. For older local previews that lack the bootstrap, set the same flag before the SDK in the local preview build only (including the known loopback preview origin), then rebuild and refresh the link. Never open another wallet window, copy login state from the workbench, or automatically replay login, signing or payment.

## Connect a project

For existing apps, read the app and download the current draft first. Use the actual `appId`, distinct from record `_id`. Preserve all configured coordinates, overrides, payment packages and user code. For a fresh draft get `remoteRevision` and `editingHash` from `synoframe_get_sync_status`. If it already has files, download and review them.

Match the manifest’s required build and identity files and the exact entity, seed and binding paths for capabilities in use. The service directory, UI components and starter routes are examples. Preserve the user’s task flow and existing interfaces. Keep `dcConfig.appInfo.appId` and `APPThemeConfig.appThemeAuthor` aligned with the selected app. The host can implement its own client wrappers and pages. An optional `synoframe_prepare_app` call accepts an empty directory, app ID, expected revision and optional `bindings` like the following.

```json
{
  "entities": [{"name":"Item","topicName":"items_pub","storeMode":"shared","fields":[{"name":"title","type":"string"}]}],
  "paymentScenes": [{"scene":"ITEM_SALE","pkgType":2,"label":"购买"}],
  "models": [{"type":3,"label":"绘图"}],
  "thirdParty": [{"type":212,"label":"即时通讯"}]
}
```

The starter contains a blank UI. Implement the requested behavior in the host. Inspect the actual files and returned keys. For existing apps stage in a separate directory and merge selectively.

- Declare each workspace-managed KeyValue topic in its matching entity file. Use the same full topic in data access and optional JSON seeds. Use ThreadDB for private user collections. Check access policy before initializing topics. Select field types from `sdk.index.columnTypes` when available for the target version. The starter generates entity declarations. Implement the matching DCAPI calls in the host and verify the data configuration page can read your schemas. Per-user keys alone do not guarantee private reads.
- Use `dc.pay` and the configured scene and package. The starter provides a checkout helper. Respect configured package type, pricing and payment state. Render payment QR codes locally with `qrcode`. For a legacy online QR fallback, merge the current `paths.checkout` helper from a separate starter, preserve custom checkout behavior and retest. Never send payment links to a third party or simulate payment success.
- Read model and third-party bindings from their respective configuration files. Use the exact keys, parameter policies and async polling metadata. Route calls through DCAPI. Show a pending configuration state for missing bindings. Never embed vendor credentials, hard-code a replacement endpoint or implement a proxy.

- Marketplace services must be mounted under the developer's application-specific `默认主题_{appId}` through the workspace. Use the returned platform appId, developer themeAuthor, configTheme and serviceName together. `pendingMarket` is a selection hint only. Keep it out of runtime calls. For `migrateMarketBinding`, preview `selectService` with the original candidate, confirm both tariffs, apply, then download and rebuild the draft. Recheck the service package on that same theme.

<a id="theme-access"></a>
## Theme access

在写服务或修改存储前，按每个主题列出「数据与敏感字段、appId、完整主题名、themeAuthor、存储模式、访客、本人、另一普通用户、运营人员、主题管理员、作者、授权与撤销方式」。按业务拆分敏感度和管理范围。以当前 SDK、平台的 themeAccess 和真实授权为准。不同授权不能相加、比大小或做位运算。

| ThemePermission | 业务含义与限制 |
| --- | --- |
| NONE 0 | 明确拒绝或撤销。禁止用 all 覆盖个人拒绝。公开数据依旧公开。 |
| APPLY 1 | 只能以本人身份申请，无业务读写或管理权，审批前不能当成员。 |
| READ 2 | 可读授权主题，不授予写入、删除、人员管理。 |
| WRITE 3 | 读写授权主题。更新或删除还要核对记录归属、业务规则和真实接口，不授予角色管理。 |
| ADMIN 4 | 当前主题的读写与授权管理，不能据此假定是作者、平台管理员或其他主题管理员。 |
| ONLY_WRITE 5 | 只允许提交，不授予整库读取、删除、管理或用户自改 remark。设备上报按对应接口在权限后附逗号分隔分组，不拼接权限数值，不自行扩大组范围。 |
| DEVICE 6 | 仅用于设备管理接口，按实际设备和分组校验。 |
| NOT_EXIST 7 | 无记录的返回值，禁止写入。与 NONE、查询失败分别处理，不能据此推断最终权限或自动开通。 |
| QUERY 8 | 系统按服务范围查询，用户仅查询本人获授权的数据，不能当整库 READ。应用前端不能扮演系统。 |

### 主题命名与授权

- 不自动追加 `_pub`。未指定公开的 KV 是 Auth(1)，包括无后缀、`_auth`、`_private`。只有明确公开的内容使用 `keyvalue_catalog_pub` 和 Public(2)。公开读与授权写分开，撤销授权也无法隐藏已公开内容。普通 KV 按写入者区分同键，`keyvalue_shared_` 同键全局覆盖。两者均不能依靠前端过滤实现用户数据隔离。
- 个人独享的数据用 ThreadDB。对外收集且限授权人员读取，优先 `keyvalue_feedback_noall_private` 加 ONLY_WRITE。包含 `_noall` 禁止依赖 all 通配读，不能替代写控制。`_private` 还影响授权列表可见性，不能保证本人行隔离。`_authlist` 是系统保留名。姓名、电话、地址、订单、私密文件链接不要进入公开实体、索引、种子、日志、URL、授权备注或共享缓存。
- `all` 是通配对象，个人记录优先。不得给 all 授予 KV 读写或管理员。托管公开目录可用 `_auth`、显式 publicRead 和 all READ。托管人员主题 `_auth_private`、业务主题与订单账本统一通过工作台处理。入驻申请或商户业务角色不能获得人员权限。收回委派后逐主题核对，含历史账本和跟进状态。账本写入由支付网关负责。
- **只创建原业务主题。** 需要的 `_authlist` 由 DCNode 自动创建。服务端拒绝手动建列表。不得要求用户另建，也不要给列表调用 createStore、createSharedStore、addThemeObj 或配置单独的初始化任务。自动建列表不授予任何额外权限。
- DCNode 在 OpenFlag 为 AUTH(2) 或 AUTH_WRITE(3) 时自动建列表。其他模式下，名称以 `auth_` 或 `keyvalue_` 开头且不以 `_pub` 结尾时也会自动建。当前 SDK 创建 KV 统一使用 OpenFlag.AUTH(2)，包括公开 KV。普通评论 `news_auth` 用 PUBLIC(0) 时不触发，`auth_feedback_noall_private` 用 PRIVATE(1) 时会触发。
- **以下名称仅用于核对。** 数据库名 `keyvalue_team_auth`、`keyvalue_form_private`、`keyvalue_catalog_pub` 对应的列表依次是 `keyvalue_team_auth_authlist`、`keyvalue_form_private_authlist`、`keyvalue_catalog_pub_authlist`。系统在完整原名后只追加一次 `_authlist`，不要替换原后缀。公开读取不表示授权记录公开。`_private_authlist` 使私密授权记录保留可见性限制，不能推导业务记录仅本人可见。
- `authListCreation` 是按建主题参数推算的规则。`automatic` 表示服务端按规则生成，`not-applicable` 表示不触发。不要把预计列表名、原主题存在、空记录或查询异常作为权限证据。失败时先停止依赖该权限的操作，核对 appId、作者、原名、实际开放模式和节点同步后重试。不得重建主题或改成公开。
- 一般授权和查询直接用原库或原主题。KV 用 getDbAuthList、GetUserOwnAuth、GetUserAuth、configAuth，评论用 getThemeAuthList、configAuth。SDK 与服务端处理列表后缀。仅显式跨应用的工作台兼容路径按协议访问完整列表名，同时核对 appId、主题作者和当前用户。不得给授权列表建实体、初始化种子或存业务数据。内部标识只按结尾识别，业务名中间的相同文字保留。
- 评论主题的开放模式独立于 KV 存储类型及 ThemePermission。普通评论 PUBLIC(0)，逐条私密反馈 OpenFlag.PRIVATE(1)，成员共同读写用 `auth_` 前缀、非 `_pub` 和 OpenFlag.AUTH(2)。普通名称的 AUTH_WRITE(3) 允许无需主题额外授权的读取，`auth_` 前缀仍触发读鉴权。单条评论可见性只传 0 或 1。客服与只投稿意见箱保留 `auth_*_noall_private`、PRIVATE(1) 和确认的只写策略，不要改成成员共享。AIProxy 的试用 QUERY 按服务授权单独处理。
- 使用相同完整名创建、获取、定义实体和访问种子。核对 store.getAppId、getName、getAuthor 和当前登录公钥，再读 GetUserOwnAuth。仅采用匹配本人的有效结果。工作台登录不能代替应用登录。useThemeAccess 和 useThemeAdmin 仅供界面展示，实际操作仍需 DC 授权。账号变动、拒绝、断连或读取失败时清除旧数据、缓存和订阅，忽略旧异步结果，禁止回退公开库。
- KV 首次建库只接受当前 SDK 明确返回的 `Theme <完整原名> does not exist for appId <目标应用>`，还要确认当前身份是主题作者。节点未找到、其他库或授权列表缺失、无结果均不能触发创建。平台托管主题交给工作台处理。
- 完整人员名单按 `nextSeekKey` 读至空字符串，`userCount` 仅供参考。按规范化 pubkey 去重，禁止把记录 key 当公钥。异常权限值不得用于管理或账本授权。人员变更不得覆盖账本作者或支付网关的专用写入权限。游标循环、权限冲突、返回格式错误或切号时停止依赖该名单的操作，刷新核对，其他功能可以继续。
- 普通主题管理员入口如果查到 `all=READ`，它只代表全员默认读取，可以继续写入该用户的个人 ADMIN。若查到 `all=WRITE` 或 `all=ADMIN`，先核对全员权限，不能静默覆盖。托管业务主题的人员角色仍要逐主题检查，不能从默认权限推断个人角色。
- DCNode 查个人权限时可能返回 `pubkey=all`。它表示默认权限，不能当作个人授权、管理员身份或个人写入回执。仅在托管业务主题按策略复核其默认权限，私有资源应为 NONE，明确公开的托管资源为 READ。授权时锁定个人公钥，回读须匹配该人。已有业务角色冲突时不要覆盖，不能把个人 NONE 改按 all 放行。
- 修改授权前按范围预演并取得确认。按真实 SDK 参数调用，核对返回码为 0 且没有错误，再回读目标、权限和 remark。批量变更遇到部分成功须停止、核对并说明补偿情况。不要因读取失败而建库、补权，禁止擅自重命名历史主题。

### 代码完成后的复查

1. 运行 synoframe_validate_app，按 permissionReview 对照实体、服务及 DCContext。梳理从界面事件到真实 DC 方法的调用链，包括动态主题、别名、间接授权、列表与索引、详情、导出、订阅和附件。静态检查只覆盖部分直接调用。检查工作台 themes 的 wildcardGrant，未核实或未检查不等于无权。发现历史全员权限先告知范围，未经确认不修改。
2. 用隔离数据按角色核对允许与拒绝的实际结果。至少覆盖甲乙用户互不可见的私密数据、只写提交后不能读取整库、普通用户不能授权、局部管理员不能跨主题管理、申请未通过与撤销、切号、超时和迟到响应。测试新增、查询、更新、删除、授予、降级和撤销。拒绝时不能保留旧界面数据或错误显示成功。
3. 按主题汇报「预期、实际结果、证据、剩余风险」。分清静态检查、模拟账号和真实环境。缺少可用测试账号时说明待验项，不用生产数据做试验。任何授权不明的敏感路径先关闭，修复并复测后才开放。

## Validate and save

Use local checks appropriate to the host. Verify the app actually uses its bindings and all intended features are reachable. Static validation cannot prove runtime behavior. Send the complete relative POSIX text map as `files` or the exported `directory` with an explicit complete `paths` array to `synoframe_validate_app` and `synoframe_sync_app`. Exclude hidden files, credentials, installed dependencies and builds. Address issues and review warnings. Both tools list unresolved payment and service keys in `pendingBindings`. Each item identifies a file and key separated by `#`. Inspect and configure these for the user in conversation after the required preview and approval. Download the updated draft again before the next edit, including the latest policy helpers. Test payment status, model polling and data permissions for the chosen services.

After user authorization, pass the same `expectedRevision`, original `remoteRevision` as `expectedCid` and original `editingHash` as `expectedEditingHash`, including empty strings. When `draftBehind` is true the default export returns remote source. If `needsMerge` is true, obtain both `source: "draft"` and `source: "remote"` in separate directories. Compare the draft, the remote snapshot and host edits. If the remote CID or draft hash advanced again, refresh both snapshots. Validate the merged files and set `reviewedRemoteCid` to the CID actually reviewed. Never copy a newer hash into a stale request to bypass a conflict. Report outstanding binding, theme initialization, preview and publication steps separately.

## Account panel

按产品需求设计账户交互。公开内容可直接浏览，受限操作按 DCAPI 要求认证。身份展示与退出分开，退出单独确认。保留已有账户功能，可选用 DCAccountPanel、DCAccountLink 或 `#/dc-account`，也可以自行实现。不要仅凭缺少模板组件或路由要求用户重做界面。

所有支持 DC 登录的应用都要给本人提供可见的账户入口。从用户可见的页面进入测试，单独存在的源码文件或兜底路由不代表入口已可达。

- 新版 starter 已包含备用「账户」入口。优先将 DCAccountLink 放入产品自己的导航。自定义交互可在可见的触发控件上添加 `data-dc-account-entry`，例如 `<button type="button" data-dc-account-entry="" onClick={openSettings}>设置</button>`，确保设置中能打开账户详情。直接指向 `#/dc-account` 的链接也能识别。隐藏、禁用或仅挂在退出按钮上的入口不算完成。
- 登录恢复、切换页面、手机折叠菜单和桌面宽度下分别核对。不要重复增加悬浮按钮。自定义主入口或旧版模板不保证自动补位，检查 accountReview.starterFallback 后仍要实际点击并验证返回路径。支持自己的路由或内嵌面板，保留未保存内容。先核对现有应用功能，旧版工作台未返回 accountData 或 accountReview 时也按以下项目验收。

- 登录和会话恢复后，从应用自身 DCContext 的 dcStatus.accountInfo 读取 name、nftAccount。仅显示已授权的本人字段，不展示或输出完整对象。核对 SDK 的 appInfo.appId 和 publicKey.string()。
- 展示并支持复制完整应用 DC 地址。单独显示主账号公钥 parentAccount。主账号不存在或查询失败时明确显示状态，禁止混用两个地址。
- 使用 dc.auth.getUserInfoWithAccount(publicKey) 读取 parentAccount、usedSpace、subscribeSpace、expireNumber，检查返回错误。容量按 B 起算、1024 进制换算。仅在已用、订阅均有效且订阅大于零时显示使用率。已用为零与未知要区分。
- 到期时间沿用当前工作台算法，以 dc.dcChain.getBlockHeight() 估算。无法估算时明确提示。提供刷新和用户主动触发的 dc.auth.renewStoragePlan()，续订成功后重读。等待钱包时允许刷新，同笔请求不重复发起。回执不确定时先核对钱包和容量，不自动重试。优先复用最新版 DCAccountPanel。旧面板保留用户修改，按需合并取数逻辑。
- 核实读取失败可重试，剪贴板拒绝时可手动复制完整公钥，切换账号或退出后清空旧数据，迟到响应不能串号。只有本人和获授权身份可见相应数据。保留已实现的业务记录和入口，禁止伪造订单或权益。

需要委派时让对方在目标应用登录，从实际账户菜单、设置或个人中心复制当前应用完整 DC 地址。读取 dcStatus.publicKey（即 dc.publicKey.string()），核对应用 ID、登录恢复、切换账号和退出时的地址变化。主账号 parentAccount 不能代替当前应用地址。不要自动发送地址或在前端硬编码管理员。按对应主题检查真实 DC 授权。interactionPanel=false 时核对实际实现。

## Local draft

仅用于已确认登录的新应用及已有草稿迁移。新建或继续前核实原工作台 signed_in、loginConfirmed=true、appListState=ready。未确认时暂停，不初始化本机工程。

1. 在用户工作区选一个新的空目录。用已安装技能中的 `node "<skill>/scripts/local-draft.mjs" init "<本机目录>"` 生成 React + Vite 入口。已有本机项目直接复用，勿重复初始化。脚本只写本机文件。宿主无法执行脚本时，按相同约定创建等效的本机前端，交接时核对合并。
2. 先开始编写页面，依赖清单确定后按[项目依赖安装](host-install.md#project-dependencies)在开发过程中用 start 后台安装缺失依赖。拿到任务编号即继续编写代码，不等待下载。在 `src/App.tsx` 实现默认导出的 App，组件、页面、样式及可移植文本资源可按项目习惯组织，起始工程外层已有 HashRouter。按需生成实体、服务及初始化文件，实体及初始化文件遵循 spec.paths，通常为 `src/entities/{PascalCase}.entity.ts`、`src/services/{PascalCase}.ts` 和 `src/scripts/init_{fullTopicName}.json`。不要为使用迁移工具把实体移入界面目录。读公开规范和实际使用的 guide/types，将存储、支付、模型等需求对应到真实 DCAPI 方法与配置文件。开发时就完成这些调用及异常处理，通过参数注入 DC 实例和配置，未知身份显示明确的待配置状态，正式导出后接入真实上下文。将 SDK 与新增依赖对齐已核验版本，交接时一并合并依赖。无需固定额外架构，不模拟保存、支付或模型调用成功，不搭后端、不用本地存储代替云服务。纯静态页面无需添加额外业务服务。
3. 首次构建前复核右栏与安装结果。有后台任务时用 status 核对，尚在安装不要重复启动。宿主不允许后台时到这一步才安装缺失依赖。就绪后需要检查中间版本时优先用主流程的 `build-preview.mjs --test-only`，避免修改已有链接指向的 dist。普通 `npm run build` 仅用于准备本机交付或明确要求的构建。宿主可能检测开发端口并自行打开页面，只有交付本机预览、用户主动要求或测试必须用本机端口时才运行 `npm run preview`，仅监听 127.0.0.1 并核验端口。若测试可能弹出页面，启动前先在聊天中说明开发尚未完成和具体检查项。保留原工作台。交付或用户主动要求时才提供已验证的链接并保持对应进程，标明本机范围和未验证事项。不要将本机草稿目录传给要求已导出项目的 MCP 工具。只迁移核对过的源码，继续下一步。
4. 开发完成核对原目录和最新修改，按主流程切回已连接工作台并复核账号。明确仅本机或取消时保留原件。登录不授权注册、覆盖或发布。
5. 登录后核对账号、完整清单、用户确认的名称和 ID，避免撞名或重复创建。旧任务有未完成注册时先核实原记录。结果不明或中断时不重发。只有尚未创建或安排注册时才用 `synoframe_check_app_id` 核对用户确认的短 ID，结果为 available 且获准后用 `synoframe_create_app` 建立一次正式记录，保存返回的 appId、_id 和目录到本次对话上下文。中断后先核对原记录。用 `synoframe_get_sync_status` 检查草稿和远端版本。已有内容时先下载并人工核对差异，禁止直接覆盖。新空项目用 `synoframe_prepare_app` 带真实应用 ID、当前 revision、bindings 和另一个空目录生成正式工程。
6. 审查要迁移的源码清单和敏感信息，用参数数组执行 `node "<skill>/scripts/local-draft.mjs" transfer "<本机目录>" "<全新导出目录>" src/App.tsx`，后接逐个核对的实际文件路径。工具支持 src 下 app、services、components、pages、hooks、styles、layouts、features、routes、views、assets、lib、store、stores、i18n 等目录的 UTF-8 文本源码，以及上述实体和初始化文件，不能传字面的省略号或通配符。目标 App 必须仍为空白起始入口。复制中断后先核对原目标和已复制文件，再以同一清单接续，同内容文件可复用。目标入口已修改或所选文件有差异时会在写入前拒绝，保留两个目录并审查合并，勿删除或覆盖。其他宿主自选源码路径可按相同原则手工合并，无需改变架构。成功只表示已在本机复制。将返回路径和 prepare_app 的 paths 去重合并，保留正式身份、入口、SDK、支付和模型配置。不要带入 .synoframe-local.json、访客 package.json、构建产物、凭据和测试数据。
7. 将本机阶段已经实现的 DCAPI 服务逐项接入正式 DCContext 和真实配置，补齐依赖，重建并检查显示与功能，核对新增文件。逐项检查界面事件是否调用正式 getDC、服务和配置，配置已就绪时清除调用处固定传 null 等开发占位，保留必要的缺配置及权限错误状态。验证工具返回 valid 只表示源码兼容，runtimeChecked=false 不证明云端功能可用。在授权范围内测试必要的只读调用，计费、业务写入及其他受限操作仍需相应授权，未实测的项目明确标注。保留本机阶段定义的支付场景、模型槽位、主题及参数策略，使用 prepare_app 的 bindings 重建对应声明或审查合并到正式配置，不能因迁移工具不复制配置就把它们丢掉。后续使用正式导出目录。按主流程 validate、经授权 sync、核对草稿与待配置项。用 get_workspace_config 读取 all，仅预演业务需要的主题初始化、支付送审和服务选型，逐项在聊天确认后代办并回读。未解决必需绑定时暂停发布。需保存源码版本时单独授权。发布前确认目标和最新预览，再请求发布，最终由用户在工作台确认。不得把预览、复制、同步或打开发布审核说成已经上线。
