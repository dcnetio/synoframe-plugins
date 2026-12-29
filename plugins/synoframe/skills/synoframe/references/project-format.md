# SynoFrame workspace compatibility

WorkBuddy, Codex and DSH each own their app development process. Use the same MCP interface in all three. No native blueprint, prompt, stage, UI structure or service class is required.

## Check DCAPI support

- Read `synoframe_get_app_spec` for the v3 manifest and save `revision`. An app ID is optional here. Use the latest workspace and bridge if the manifest or SDK tool is missing.
- Consult `synoframe_get_dcapi_docs` with `expectedRevision` and `document` set to `guide` for the published README or `types` for the full declaration bundle. Check lifecycle, authorization, exact signatures, return values and error handling for each relevant capability. Use public browser APIs only. Deployment examples in the guide do not authorize adding a server.
- To jump to a declaration, pass the matching `sdk.index.modules[].offset` or `sdk.index.dcOffset` to `types` without a query. Use `sdk.index.headings[].offset` with `guide`. The index is for navigation. Full-text lookup covers other declarations and examples.
- Search with a case-sensitive literal `query` such as `get whiteboard()` in `types`. A null `matchOffset` means no literal match. Try the module type, method or guide heading before concluding a capability is missing. Repeat the query with `offset` set to `nextOffset` to see later matches. Omit the query to page through the entire document. Offsets count UTF-16 units. Stop at a null `nextOffset`.
- Compare the project's resolved dependency with `sdk.version` and `sdk.referenceVersion`. If they differ or `matchesTarget` is false, consult the matching package's own README and `package.json` types entry. Explicitly flag any unresolved version gap. Never assume an upgrade is compatible.
- Only when an example of SynoFrame's internal generation would help, call `synoframe_get_prompt_reference` without a section for the index, then with a section and optional offset. Check `promptSource` and `promptVersion` for freshness. Ignore the native generation instructions. SDK documentation and declarations take precedence for interface details.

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

## Validate and save

Use local checks appropriate to the host. Verify the app actually uses its bindings and all intended features are reachable. Static validation cannot prove runtime behavior. Send the complete relative POSIX text map as `files` or the exported `directory` with an explicit complete `paths` array to `synoframe_validate_app` and `synoframe_sync_app`. Exclude hidden files, credentials, installed dependencies and builds. Address issues and review warnings. Both tools list unresolved payment and service keys in `pendingBindings`. Each item identifies a file and key separated by `#`. Users configure these in the application detail page. Download the updated draft again before the next edit, including the latest policy helpers. Test payment status, model polling and data permissions for the chosen services.

After user authorization, pass the same `expectedRevision`, original `remoteRevision` as `expectedCid` and original `editingHash` as `expectedEditingHash`, including empty strings. When `draftBehind` is true the default export returns remote source. If `needsMerge` is true, obtain both `source: "draft"` and `source: "remote"` in separate directories. Compare the draft, the remote snapshot and host edits. If the remote CID or draft hash advanced again, refresh both snapshots. Validate the merged files and set `reviewedRemoteCid` to the CID actually reviewed. Never copy a newer hash into a stale request to bypass a conflict. Report outstanding binding, theme initialization, preview and publication steps separately.
