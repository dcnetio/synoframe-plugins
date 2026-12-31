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

Use the manifest's build entry, identity files, `paths` and `bindings` exactly, including case. Keep `dcConfig.appInfo.appId` and `APPThemeConfig.appThemeAuthor` aligned with the selected app. The host can implement its own client wrappers and pages. An optional `synoframe_prepare_app` call accepts an empty directory, app ID, expected revision and optional `bindings` like the following.

```json
{
  "entities": [{"name":"Item","topicName":"items","storeMode":"shared","fields":[{"name":"title","type":"string"}]}],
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

## Validate and save

Use local checks appropriate to the host. Verify the app actually uses its bindings and all intended features are reachable. Static validation cannot prove runtime behavior. Send the complete relative POSIX text map as `files` or the exported `directory` with an explicit complete `paths` array to `synoframe_validate_app` and `synoframe_sync_app`. Exclude hidden files, credentials, installed dependencies and builds. Address issues and review warnings. Both tools list unresolved payment and service keys in `pendingBindings`. Each item identifies a file and key separated by `#`. Inspect and configure these for the user in conversation after the required preview and approval. Download the updated draft again before the next edit, including the latest policy helpers. Test payment status, model polling and data permissions for the chosen services.

After user authorization, pass the same `expectedRevision`, original `remoteRevision` as `expectedCid` and original `editingHash` as `expectedEditingHash`, including empty strings. When `draftBehind` is true the default export returns remote source. If `needsMerge` is true, obtain both `source: "draft"` and `source: "remote"` in separate directories. Compare the draft, the remote snapshot and host edits. If the remote CID or draft hash advanced again, refresh both snapshots. Validate the merged files and set `reviewedRemoteCid` to the CID actually reviewed. Never copy a newer hash into a stale request to bypass a conflict. Report outstanding binding, theme initialization, preview and publication steps separately.

## Account panel

凡支持用户登录的应用，登录及恢复会话后，桌面和移动端的头像、用户名都要能点击进入个人中心，提供可见的「我的」入口。不要在用户名旁放快捷退出，不能把退出绑定到头像、用户名或其父容器。仅在个人中心单独提供「退出登录」，确认后才调用 logout，取消时保留登录态。在个人中心提供可见的「账户信息」入口。正式 starter 已包含 src/components/DCAccountPanel.tsx 和 #/dc-account 兜底入口。在 DCProvider 内使用该组件或由个人中心链接到账户页。保留 App.tsx 之外的入口与用户已有定制。旧应用可按现有架构在登录后显示 dcStatus.publicKey（即 dc.publicKey.string()）并提供复制全文按钮，标注「DC地址（我的公钥）」。显示当前应用 ID。主账号 parentAccount 不能代替当前应用地址。登录恢复、切换账号、退出时核对地址变化。不要在前端硬编码管理员、用本地标记代替 DC 权限或自动发送地址。后台管理界面应根据相应 DC 授权开放。留言与客服管理还要检查互动管理入口，interactionPanel=false 时检查实际实现。

## Local draft

适用于新应用。WorkBuddy 即使仅本机或跳过登录也先展开右栏工作台，其他宿主按主流程处理。MCP 配对及开发规范读取均无需登录，应在开发启动时执行。前端先在本机运行，开发完成就核对登录并接续工作台同步。页面受阻时通过匿名工具或 development-context 查询相同发行版的规范和 DCAPI，再实现可独立开发的部分。不得使用缓存或猜测的账号、配置、服务和 API 结果。

1. 在用户工作区选一个新的空目录。用已安装技能中的 `node "<skill>/scripts/local-draft.mjs" init "<本机目录>"` 生成 React + Vite 入口。已有本机项目直接复用，勿重复初始化。脚本只写本机文件。宿主无法执行脚本时，按相同约定创建等效的本机前端，交接时核对合并。
2. 先开始编写页面，依赖清单确定后按[项目依赖安装](host-install.md#project-dependencies)在开发过程中用 start 后台安装缺失依赖。拿到任务编号即继续编写代码，不等待下载。在 `src/App.tsx` 实现默认导出的 App，组件、页面、样式及可移植文本资源可放在 `src/app/`，外层已有 HashRouter。按当前 spec.paths 生成实体、服务及初始化文件，通常为 `src/entities/{PascalCase}.entity.ts`、`src/services/{PascalCase}.ts` 和 `src/scripts/init_{fullTopicName}.json`。不要为使用迁移工具把实体移入界面目录。读公开规范和实际使用的 guide/types，将存储、支付、模型等需求对应到真实 DCAPI 方法与配置文件。开发时就完成这些调用及异常处理，通过参数注入 DC 实例和配置，未知身份显示明确的待配置状态，正式导出后接入真实上下文。将 SDK 与新增依赖对齐已核验版本，交接时一并合并依赖。无需固定额外架构，不等登录后才实现服务，不模拟保存、支付或模型调用成功，不搭后端、不用本地存储代替云服务。纯静态页面无需添加额外业务服务。
3. 首次构建前复核右栏与安装结果。有后台任务时用 status 核对，尚在安装不要重复启动。宿主不允许后台时到这一步才安装缺失依赖。就绪后需要检查中间版本时优先用主流程的 `build-preview.mjs --test-only`，避免修改已有链接指向的 dist。普通 `npm run build` 仅用于准备本机交付或明确要求的构建。宿主可能检测开发端口并自行打开页面，只有交付本机预览、用户主动要求或测试必须用本机端口时才运行 `npm run preview`，仅监听 127.0.0.1 并核验端口。若测试可能弹出页面，启动前先在聊天中说明开发尚未完成和具体检查项。保留原工作台。交付或用户主动要求时才提供已验证的链接并保持对应进程，标明本机范围和未验证事项。不要将本机草稿目录传给要求已导出项目的 MCP 工具。只迁移核对过的源码，继续下一步。
4. 开发完成立即确认原目录和最新修改，按主流程「开发完成必须同步并核实预览」切回已连接工作台，核实规范，使用 list_apps 的 handoff 参数先 prompt 再 wait。即使初次跳过，未登录时也必须在聊天提示现在登录并等候，不能只交付本机链接。明确仅本机或取消时保留原件。登录不授权注册、覆盖或发布。
5. 登录后核对账号、完整清单、用户确认的名称和 ID，避免撞名或重复创建。先回读 `synoframe_list_apps.registration`。已安排登录后注册时等待并核对结果，复用 created 记录。结果不明或中断时不重发。只有尚未创建或安排注册时才用 `synoframe_check_app_id` 核对用户确认的短 ID，结果为 available 且获准后用 `synoframe_create_app` 建立一次正式记录，保存返回的 appId、_id 和目录到本次对话上下文。中断后先核对原记录。用 `synoframe_get_sync_status` 检查草稿和远端版本。已有内容时先下载并人工核对差异，禁止直接覆盖。新空项目用 `synoframe_prepare_app` 带真实应用 ID、当前 revision、bindings 和另一个空目录生成正式工程。
6. 审查要迁移的源码清单和敏感信息，用参数数组执行 `node "<skill>/scripts/local-draft.mjs" transfer "<本机目录>" "<全新导出目录>" src/App.tsx`，后接逐个核对的实际文件路径。工具支持 `src/app/`、`src/services/` 的文本源码，以及上述实体和初始化文件，不能传字面的省略号或通配符。目标 App 必须仍为空白起始入口。复制中断后先核对原目标和已复制文件，再以同一清单接续，同内容文件可复用。目标入口已修改或所选文件有差异时会在写入前拒绝，保留两个目录并审查合并，勿删除或覆盖。其他宿主自选源码路径可按相同原则手工合并，无需改变架构。成功只表示已在本机复制。将返回路径和 prepare_app 的 paths 去重合并，保留正式身份、入口、SDK、支付和模型配置。不要带入 .synoframe-local.json、访客 package.json、构建产物、凭据和测试数据。
7. 将匿名阶段已经实现的 DCAPI 服务逐项接入正式 DCContext 和真实配置，补齐依赖，重建并检查显示与功能，核对新增文件。逐项检查界面事件是否调用正式 getDC、服务和配置，配置已就绪时清除调用处固定传 null 等开发占位，保留必要的缺配置及权限错误状态。验证工具返回 valid 只表示源码兼容，runtimeChecked=false 不证明云端功能可用。在授权范围内测试必要的只读调用，计费、业务写入及其他受限操作仍需相应授权，未实测的项目明确标注。保留匿名阶段定义的支付场景、模型槽位、主题及参数策略，使用 prepare_app 的 bindings 重建对应声明或审查合并到正式配置，不能因迁移工具不复制配置就把它们丢掉。后续使用正式导出目录。按主流程 validate、经授权 sync、核对草稿与待配置项。用 get_workspace_config 读取 all，主动预演主题初始化、支付送审和服务选型，逐项在聊天确认后代办并回读。未解决必需绑定时暂停发布。需保存源码版本时单独授权。发布前确认目标和最新预览，再请求发布，最终由用户在工作台确认。不得把预览、复制、同步或打开发布审核说成已经上线。
