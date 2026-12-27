# Host installation

The Skill is named `synoframe`. In hosts that support slash invocation, type `/synoframe` alone to check the connection or append a request. In Codex, select SynoFrame from the skill picker. Standalone skills use `$synoframe`. Plugins may prefix the skill with the plugin name. If upgrading a manually imported copy, disable the previous Skill before using the new one. Keep the existing MCP server and workspace storage.

Prefer the SynoFrame marketplace plugin for the current host. It bundles the Skill and registers one stdio MCP entry. DSH additionally needs a profile that supports rendering MCP Apps. Check the active tool list before adding another entry. A Skill-only ZIP does not install a server.

Use the exact package version in the verified release's `INSTALL.md` and configuration files. The npm launcher uses Node.js 20 or later with npm/npx and selects the matching prebuilt macOS, Linux or Windows package for x64 or ARM64. No Go toolchain or system-wide install is needed. Use `--doctor` only for diagnostics outside the normal server command. This checks the binary and local stdio handshake. Also test the widget and app spec inside the host.

For a manual installation without Node, extract the matching offline ZIP to a stable directory and select its executable as the stdio command with no arguments. On Windows use the .exe. All regions use the [SynoFrame workspace](https://synoframe.com/). The default needs no environment variables. Before switching from an older deployment, commit any drafts you want to keep, remove obsolete `SYNOFRAME_ORIGIN` and `SYNOFRAME_WIDGET_URL` overrides and restart the MCP server.

```json
{
  "mcpServers": {
    "synoframe": {
      "command": "/Users/you/.local/bin/synoframe-local-mcp",
      "env": {
        "SYNOFRAME_ORIGIN": "https://synoframe.com"
      }
    }
  }
}
```

For a checked out SynoFrame build, set `SYNOFRAME_HTML` pointing at the matching `dist/index.html`. The HTML and JavaScript must come from the same build. The host must support MCP Apps resource rendering so the `ui://synoframe/workspace.html` resource is shown in its widget area.

DSH needs its MCP Apps Host plugin enabled in the active profile. A tool list alone is insufficient because the local session is delivered to the iframe through the MCP Apps tool result.

The local MCP server reads the host name and title from MCP `initialize` client info. WorkBuddy, Codex, and DSH are passed to the SynoFrame page as the session's `agent` value so the page can show matching setup guidance. If a host cannot report its identity, open SynoFrame with `?agent=workbuddy`, `?agent=codex`, or `?agent=dsh`. SynoFrame can confirm that the MCP page bridge connected, but it cannot inspect whether a Skill is installed in the host.

## Upgrade to the project tools

Update a marketplace installation through the same source. Manual installations should use the new release's pinned launcher or matching offline binary and Skill. Restart the host's MCP server. If you are developing from the SynoFrame source repository, run `bash skills/synoframe/scripts/install-local-mcp.sh` with Go 1.25.7 or later. Restart the host's stdio server and install the matching skill directory. Check for `synoframe_get_dcapi_docs`, `synoframe_validate_app` and the v3 compatibility manifest. Confirm `tools/list` includes `source` on download and `reviewedRemoteCid` on sync. The widget needs persistent IndexedDB and localStorage for app editing. A separate browser or host profile can use a different storage partition. The separate `mcp/server.mjs` template demo does not implement app development.

For subsequent SDK or compatibility updates within this protocol, deploy the complete web build including `generation-revision.json` and `assets/dcapi-*.txt`. Prompt changes only affect the optional reference tool. Keep the entry HTML and revision marker fresh at the CDN. A pinned `SYNOFRAME_HTML` must be updated with its assets. Set `SYNOFRAME_CONNECT_DOMAINS` to space-separated additional explicit origins when using a different DC deployment.

Verify the matching release checkout with `npm run verify:dcapi -- https://your-workspace.example/` after deployment. The public marker and reference files need CORS for the embedded widget. Reopen old widgets after a release. A blocked marker leaves app writes disabled. Updating tool parameters requires a new Go binary and matching Skill.
