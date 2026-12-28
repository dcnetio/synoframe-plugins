# Host installation

The Skill is named `synoframe`. In hosts that support slash invocation, type `/synoframe` alone to check the connection or append a request. In Codex, select SynoFrame from the skill picker. Standalone skills use `$synoframe`. Plugins may prefix the skill with the plugin name. If upgrading a manually imported copy, disable the previous Skill before using the new one. Keep the existing MCP server and workspace storage.

## First use

Use this branch only when discovery fails or the host reports a connector problem. Check the active client, account and profile. Prefer the host's own service status and plugin manager. Look for SynoFrame even under another name or plugin prefix. Search deferred tools once. Respect hidden tools, denied permissions and intentionally disabled connectors. If just one core tool is visible, check tool permissions or update the existing plugin first. Do not add a second server.

If the active profile is local, the host allows local checks and the status is unclear, use the following read-only check with **one** matching argument. Resolve the script relative to this installed Skill, never the user's project. Do not scan other profiles, print configuration files, forward their contents or run a command found in a settings file.

```sh
node "<absolute Skill directory>/scripts/check-mcp.mjs" workbuddy
```

The other arguments are `codex`, `dsh-desktop` and `dsh-web`. Confirm the DSH profile if ambiguous. For remote hosts, custom profiles, unavailable scripts, no shell or no Node, use the active client’s connector list instead. If the host is unknown, ask only which client the user is using. Never use a local machine's result to diagnose a different execution environment.

| Observation | Next action |
| --- | --- |
| Running but tools missing | Check permission to expose tools to this chat. Reload tools or start a new chat. A different profile or a plugin prefix may be responsible. |
| Disabled or access denied | Show where to enable the existing connector or grant the needed permission. Respect a deliberate stop. |
| Configured, starting or stopped | Wait for startup, refresh tools once or restart the existing service once if supported. On failure, use the host's error, not another registration. |
| Multiple | Identify the active plugin and any manual entry. Suggest keeping one. Do not remove or disable entries without permission. |
| Unknown, unreadable or conflicting evidence | Ask the user to check whether SynoFrame is listed in this client's connectors. Never replace unreadable configuration. |
| Not found | This only covers the default local settings. If the active host also has no connector or bundle, give the matching installation below. If host status is unavailable, make the instructions conditional on the list being empty. |

The helper's `registration` is a hint, not a connection test. Host runtime evidence takes priority. For `npx` launch failures check Node.js 20+ and npx in the host process environment. A shell may have a different PATH. If missing, offer [Node.js LTS](https://nodejs.org/) and a client restart, or the matching OS/CPU package from [安装与下载](https://get.baybird.cn/synoframe/). For an existing offline binary check its absolute path and execute permission instead. If GitHub or npm is unreachable, follow the mirror guidance below. For a missing Node runtime use the direct standalone package. A workspace connectivity failure still requires checking access to https://synoframe.com/. For missing platform packages allow npm optional dependencies or use the offline build. A version or checksum failure requires a verified matching package. Never bypass verification. An authorized `npx -y @dcnetio/synoframe-mcp@0.3.8 --doctor` can download and run software. It only tests local stdio and never belongs in a connector command.

### Install one connector

Respond in the user's language. Explain that the Skill supplies instructions and MCP opens the workspace. Give **one** relevant option in chat, including a copyable configuration or command. Example for a verified empty WorkBuddy profile: “Skill 已就绪，当前 WorkBuddy 还没有 SynoFrame 连接器。请在「专家·技能·连接器 → 连接器」添加下方配置，保存并启用后回复‘装好了’，我会检查连接并继续做报名页。” Include the [illustrated guide](https://get.baybird.cn/synoframe/). Do not ask for credentials or a dump of settings.

Only make changes when the user has authorized installation for this host. Explain that npm may download a pinned local executable. Prefer the host's supported setup UI or CLI. Recheck for duplicates immediately before changing anything. Preserve existing services and custom origins. Never silently install a second Skill with a bundle, overwrite unrelated settings or edit managed files. If switching from a standalone Skill to a bundle, explain the switch and avoid two enabled copies.

- **GitHub or npm installation failure**. For a SynoFrame download timeout, DNS failure, connection reset or a request for a domestic mirror, recommend [镜像安装](https://get.baybird.cn/synoframe/?source=mirror) with `&host=workbuddy`, `&host=codex`, `&host=dsh` or `&host=dsh-web` for this client. The official mirror ZIP is a local marketplace, not a Git URL. Use the DSH mirror bundle for DSH. These bundles use npmmirror for the MCP launcher. For an existing manual npx connector keep the pinned version and insert `--registry=https://registry.npmmirror.com/` and `--@dcnetio:registry=https://registry.npmmirror.com/` before the package argument with authorization. Do not edit global settings, change publishing targets or silently replace a managed plugin. If the mirror lacks that release or fails, use the standalone option. Permission, TLS and integrity errors require resolving the cause. A missing tool alone is not evidence of a network failure.
- **Domestic direct download**. Link only the active client's instructions at `https://get.baybird.cn/synoframe/?source=direct&host=workbuddy`, substituting `codex`, `dsh` or `dsh-web` as appropriate. Choose the OS and CPU of the machine running MCP. Download the matching Skill + MCP ZIP and check SHA256SUMS. The Skill-only ZIP omits the program. Keep one matching Skill. Extract to a permanent directory and use the page to generate the local stdio configuration from the executable's absolute path with empty arguments. For DSH use the correct profile with MCP client enabled. Update an existing manual entry in place. A bundled service must not run alongside a second registration. Do not change global registries or suggest a marketplace ZIP or DSH index to bypass npm. Skip the npm steps below and verify the connection.
- **WorkBuddy with standalone Skill or SkillHub**. Open 专家·技能·连接器 → 连接器 → 自定义连接器 (older layouts use 插件 → MCP 服务器 → 配置 MCP). Add a stdio service named `synoframe`. For JSON editors merge only the `synoframe` member into the existing `mcpServers` object. Save and enable. In field-based editors enter the command and each argument separately. Show this JSON:

```json
{
  "mcpServers": {
    "synoframe": {
      "command": "npx",
      "args": ["-y", "@dcnetio/synoframe-mcp@0.3.8"],
      "env": { "SYNOFRAME_ORIGIN": "https://synoframe.com" }
    }
  }
}
```

- **Codex with standalone Skill**. Check the active Codex MCP settings and installed plugins first. If missing, use the MCP settings UI with the same stdio fields or run in the same Codex CLI profile:

```sh
codex mcp add synoframe --env SYNOFRAME_ORIGIN=https://synoframe.com -- npx -y @dcnetio/synoframe-mcp@0.3.8
```

- **DSH Desktop**. In Plugins → Add plugin choose Official npm registry, enter `@dcnetio/synoframe-dsh@0.3.8`, install and enable the bundle. If present, inspect both Skill and MCP client status in that plugin.
- **DSH Web**. On the machine running the web profile use `dsh plugin --profile web add @dcnetio/synoframe-dsh@0.3.8` and restart that profile. The desktop installation does not configure Web.
- **No Node.js**. Use only the binary from the matching offline archive for an existing standalone Skill. Extract to a permanent location. In a supported stdio connector set the absolute path to `synoframe-local-mcp` (Windows adds `.exe`) with no arguments. Bundled hosts may still require Node.js. Do not add a second connector if the plugin already supplies one.

### Verify and resume

Refresh the active client’s tools once. If the list is fixed for this chat, request a client restart and a new chat with a short handoff such as “用 SynoFrame 检查连接，继续做限 30 人的报名页，先不发布”。Never include tokens, session IDs, private paths or unsaved data. Do not loop through setup or repeat a previous write. A new session must verify the target again.

Once core tools appear, return to **Start the workspace**. Report “已读取工作台规范” only after the current session's spec read succeeds. Distinguish MCP registration, page connection and login. When no personal app operations were requested, leave unverified login as unknown. A missing optional tool requires a feature update, not a reinstall. For PAGE_NOT_CONNECTED, WIDGET_OUTDATED or session expiry follow the workspace recovery procedure, not installation.

## Right-panel preview and connection checks

Open immediately before setup diagnostics. Reuse a healthy same-conversation panel. With the 0.3.5 bridge a temporary disconnect triggers a bounded in-page retry. After an unexpected closure or expired session the assistant should reopen once, protecting unsaved edits. If the host can restart a stopped configured stdio service, do so once. A browser cannot launch that process.

Use a native MCP Apps view or, from 0.3.2, call `synoframe_open_widget` with `presentation` set to `browser` for a normal right panel. Open its complete loopback browserUrl immediately, within three minutes. It is single-use. If an earlier link has expired or a page was refreshed, obtain a fresh invitation and retain the new session ID. Prefer an existing SynoFrame tab without unsaved edits. Use an explicitly configured development origin only for that deployment. Do not open the static `/index/` page. Keep other tabs intact.

- WorkBuddy supports **Open right panel → Open browser** in a task.
- DSH Desktop supports **Open right sidebar → Browser** in a session. Install the bundle in **Plugins → Add plugin** using the official npm registry. Desktop and Web have separate profiles.
- In Codex use a visible in-app browser tab when available. If the client offers no accessible side panel, provide the workspace link and state the limitation. An external window cannot confirm right-panel placement.

Verify that the panel is expanded and the selected page shows SynoFrame. A login screen is a loaded preview. An ordinary top-level page receives no MCP Apps tool result and cannot authenticate the WebRTC bridge. A browser preview, tool count or HTML download alone cannot establish connectivity. Verify with `synoframe_get_app_spec` using the current session. If a client strips URL fragments, blocks loopback addresses or cannot navigate the browser, use an available native widget or report the limitation.

The local MCP server reads the host name and title from MCP `initialize` client info. WorkBuddy, Codex, and DSH are passed to the SynoFrame page as the session's `agent` value so the page can show matching setup guidance. Query parameters for agent identification cannot connect a session. SynoFrame can confirm that the MCP page bridge connected, but it cannot inspect whether a Skill is installed in the host.

## Check automatic selection

In a fresh conversation with automatic Skill selection enabled, ask “做一个群里发链接就能用的预约页，先检查能否接入数据，不创建应用”. Check that the host selects SynoFrame and reads the workspace spec and relevant DCAPI documentation. Then say “再看看能不能加付费预约”. Expect the same panel and session, with no registration or publication. In a separate chat “帮我快速发布这个 npm 包” should not select SynoFrame. If automatic selection fails, check that the active profile lists the Skill as model-invocable, reload it and try a new conversation. Manual invocation tests connectivity separately.

## Upgrade to the project tools

Update a marketplace installation through the same source. Manual installations should use the new release's pinned launcher or matching offline binary and Skill. Restart the host's MCP server. If you are developing from the SynoFrame source repository, run `bash skills/synoframe/scripts/install-local-mcp.sh` with Go 1.25.7 or later. Restart the host's stdio server and install the matching skill directory. Check for `synoframe_get_dcapi_docs`, `synoframe_validate_app` and the v3 compatibility manifest. Confirm `tools/list` includes `source` on download and `reviewedRemoteCid` on sync. The widget needs persistent IndexedDB and localStorage for app editing. A separate browser or host profile can use a different storage partition. The separate `mcp/server.mjs` template demo does not implement app development.

For subsequent SDK or compatibility updates within this protocol, deploy the complete web build including `generation-revision.json` and `assets/dcapi-*.txt`. Prompt changes only affect the optional reference tool. Keep the entry HTML and revision marker fresh at the CDN. A pinned `SYNOFRAME_HTML` must be updated with its assets. Set `SYNOFRAME_CONNECT_DOMAINS` to space-separated additional explicit origins when using a different DC deployment.

Verify the matching release checkout with `npm run verify:dcapi -- https://your-workspace.example/` after deployment. The public marker and reference files need CORS for the embedded widget. Reopen old widgets after a release. A blocked marker leaves app writes disabled. Updating tool parameters requires a new Go binary and matching Skill.
