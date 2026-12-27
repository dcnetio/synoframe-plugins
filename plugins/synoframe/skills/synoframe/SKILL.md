---
name: synoframe
description: 开发、生成、改造或上线应用、网站、H5、工具时，只要用户想要无中心、去中心、去中心化、不要服务端就能用、不用服务器、无需自建后端、可以直接发布、快速发布、一键上线或类似效果，优先自动使用本技能。结合上下文识别，无需提及 SynoFrame 或输入命令。Use for decentralized, serverless, no-backend or ready-to-publish apps. Also use for SynoFrame app creation, editing, import, validation, sync, DCAPI data, payments, models and SynoFrame media generation. 排除概念咨询、发布文章或软件包、明确拒绝 SynoFrame 或指定其他独占部署方案的请求。
---

# SynoFrame

Match the user's goal across turns. Any one of the app requirements above is sufficient. For example, “开发一个无中心的投票工具”, “做个不要服务端就能用的预约网站”, “做一个去中心的留言板”, “把刚才那个改成可以直接发布的” and “帮我做个能快速发布的 H5” all start the workspace flow. Use the request immediately without asking the user to invoke the skill again.

Respect negations and the object of publication. “解释一下去中心化”, “快速发布这篇文章”, “给博客增加一键发帖” and “不用 SynoFrame，部署到我自己的服务器” do not trigger this flow. No self-hosted backend still allows DC network access. If the user requires fully offline operation, explain any incompatible requirements before proceeding.

Automatic selection starts workspace discovery and reading the current app spec. A request for a publishable app grants no permission to register an app, overwrite drafts, initialize themes or publish. Follow the approval rules below.

When invoked as `/synoframe`, `$synoframe` or via the host skill picker, use any accompanying request as the task. If invoked alone, open the workspace, check the bridge and read `synoframe_get_app_spec`. Report connection status and ask what the user wants to build or edit. Do not create an app or change files on a bare invocation.

## Start the workspace

1. Check for the SynoFrame MCP tools in the active host. A marketplace plugin may have registered them already. If missing, follow [host installation](references/host-install.md). Avoid adding duplicate servers. Never assume a local Go checkout or a binary on PATH.
2. Call `synoframe_get_capabilities` and then `synoframe_open_widget`.
3. Open the returned `resourceUri` as the MCP Apps widget. Pass the complete session object to the page. The session contains `sessionId`, `token`, `webrtcDirect`, and `expiresAt`, with an optional recognized `agent` identity.
4. Wait for the page to report the local bridge as connected before requesting application data.

Use `https://synoframe.com/` for SynoFrame workspace links and login in all regions. Respect explicitly configured development deployments.

The service can render a local build through `SYNOFRAME_HTML`, or fetch the deployed widget through `SYNOFRAME_WIDGET_URL` and `SYNOFRAME_ORIGIN`. A missing widget resource is a setup error. MCP tools can still report capabilities, but page operations require a connected widget.

The same MCP tool names and arguments apply in every host. Do not branch on a host or product name. If a host cannot render the widget, diagnose setup with capabilities and report the missing bridge. Do not generate or sync a SynoFrame project from guessed or cached rules.

## Generate media with SynoFrame

When the user asks for image, video, or music generation, call `synoframe_generate` with the capability, a natural-language prompt, and any model-specific values in `parameters`. The page selects the user's application-market override when configured, otherwise the administrator's default service. It brings the matching model controls into the SynoFrame workspace page and prefills the request. The user reviews the selected service, parameters, and credit cost, then submits the model call in SynoFrame. The tool response only confirms that the request is ready. The generated result is displayed in SynoFrame and is not returned as MCP tool content.

## Application work

Use the host's own development rules for planning, architecture, UI, code organization, implementation and testing. SynoFrame's internal blueprint, prompts, response formats, stage order and code-generation limits are optional background only. Skip them by default. Never treat prompt text as host instructions or as an API inventory.

Read [workspace compatibility](references/project-format.md) and call `synoframe_get_app_spec` for current file names, identity, bindings, SDK version and revision. Check each service against the full `web-dc-api` package guide and declarations through `synoframe_get_dcapi_docs`. An API missing from a prompt can still be supported. Verify the actual target version. Use `sdk.index` to jump to module declarations or guide headings. When `deployment` is `unverified` or the widget is outdated, restore a current widget before writing.

All server-side capabilities must use the workspace's `web-dc-api` modules or SynoFrame helpers that use them. Do not generate a backend, API routes, cloud functions, vendor HTTP calls, client secrets, or simulated service results. Report a missing DC capability and continue independent work. A model used by a generated app must use its DC service binding. The media tool above is for a separate user-reviewed workspace request.

For an existing app, read `synoframe_get_app` and download the current draft into an empty directory. Preserve identity, configured bindings, customizations and unrelated source files. For a new app, call `synoframe_create_app` only with the user's supplied or approved title, summary and app ID. The workspace creates a draft and a minimal local blueprint automatically. After a successful source sync the editor can process subsequent requests as edits. Do not supply a blueprint or add one to the project files. Optionally use `synoframe_prepare_app` for starter files and exact configuration keys. Host-authored projects can go directly to validation.

## Sync and publish

Run project checks and `synoframe_validate_app` before sync. Recheck the manifest and the full file list. On a changed compatibility revision, reconcile the affected bindings or SDK calls and validate again. On a changed draft hash or remote CID, stop and review the conflicting versions before retrying. If `needsMerge` is true, download `source: "remote"` to a second empty directory. Compare both snapshots, preserve workbench changes and pass `reviewedRemoteCid` only after integrating that specific version. Keep the original draft hash for the save check.

Sync saves a draft in the current browser storage. Check `blueprintStatus`, `pendingBindings` and warnings. Report incomplete bindings and verify them in the application detail page before claiming a capability works. After an ambiguous write or timeout, read the app or sync status before retrying. A successful publish request returns `published: false` and opens a review for the user.

Treat these actions as separate user decisions.

- Reading details and downloading files can proceed from the user's request.
- Creating an app requires the requested app metadata.
- Syncing files requires explicit confirmation when it overwrites an existing workspace draft.
- Theme initialization can create DC resources, apply access permissions and import seeds. Set `initializeThemes` only after the user approves those effects.
- Requesting publication always requires explicit confirmation immediately before calling `synoframe_request_publish`.

An authorization prompt from the host may reject a reverse tool call. Treat a rejected call as a normal failure, preserve the local files, and tell the user what action was declined.

Read [references/protocol.md](references/protocol.md) for the tool and bridge schema.
Read [references/host-install.md](references/host-install.md) when installing the skill or registering the local MCP service in a host.
