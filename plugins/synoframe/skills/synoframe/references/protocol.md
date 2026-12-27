# SynoFrame local bridge protocol

The local service uses MCP JSON-RPC over stdio with protocol version `2025-06-18`. The page connection uses libp2p WebRTC Direct with protocol `/synoframe/session/1`.

## Tool sequence

```text
synoframe_get_capabilities
synoframe_open_widget
  -> structuredContent = {
       type: "synoframe-local-session",
       sessionId: string,
       token: string,
       webrtcDirect: "/ip4/.../udp/.../webrtc-direct/certhash/...",
       expiresAt: number,
       resourceUri: string,
       agent?: "workbuddy" | "codex" | "dsh"
     }
synoframe_generate(capability, prompt, parameters?)
synoframe_list_apps
synoframe_get_app
synoframe_get_app_spec(appId?)
synoframe_get_dcapi_docs(expectedRevision, document?, query?, offset?)
synoframe_get_prompt_reference(section?, offset?)
synoframe_download_app(appId, directory, source?)
synoframe_create_app(appId, title, summary?)
synoframe_get_sync_status(appId)
synoframe_prepare_app(appId, expectedRevision, directory, bindings?)
synoframe_validate_app(appId, expectedRevision, files | directory + paths)
synoframe_sync_app(appId, expectedRevision, expectedCid, expectedEditingHash, files | directory + paths, reviewedRemoteCid?, initializeThemes?)
synoframe_request_publish(appId, confirmed)
```

All operations after `synoframe_open_widget` may receive `sessionId`. If it is omitted, the service uses the newest live session. A session expires and must be opened again.

Use `sessionId` explicitly. The tools above are alternatives selected by task. A spec manifest is available before app creation. Read SDK pages with the manifest revision. A `SPEC_CHANGED` error requires a fresh manifest. On `WIDGET_OUTDATED` reopen the widget from the latest build. If `deployment` is `unverified` the page could not check the public build marker. Read-only investigation can continue. Creation, sync and publication requests fail with `DEPLOYMENT_UNVERIFIED` until the marker is reachable. On `SDK_REFERENCE_UNAVAILABLE` verify deployment and retry the document query. The page already retries once and only caches verified content. The optional prompt tool has its own version and requires no compatibility revision.

The workspace manages a local blueprint for MCP-created apps. `blueprintStatus` is `pending` on creation and `ready` after validated files are saved and read back successfully. `preserved` leaves a native blueprint intact. If `unavailable` is returned, report the local storage issue and retain the successful creation or sync result. Never repeat a creation to repair metadata. The marker and draft belong to the current browser storage. They do not publish a version or change the remote app status.

Download and prepare write into empty directories and return `paths`. Prepare also returns `topics`, `paymentScenes`, `models` and `thirdParty`. Send the same `directory` and an explicit complete `paths` array for validation and sync, including added files and excluding deliberate deletions. The bridge only reads regular UTF-8 files from a directory exported for that application and session. After expiry, export again into a separate directory and reconcile changes, or supply the complete `files` object directly. Keep the serialized message below 8 MiB. Errors never grant permission to overwrite an existing directory.

Status and download report `remoteRevision` (CID), `remoteHash`, `editingHash`, `baseHash` and `needsMerge`. Default download prefers the editing draft and falls back to the committed source. Check the returned `source`. For `MERGE_REQUIRED` keep the draft, download `source: "remote"` into a different empty directory and merge. Pass `reviewedRemoteCid` only for that reviewed revision. A changed CID or draft requires a new comparison. On `DRAFT_NOT_VERIFIED` or a timeout re-read status and files before retrying. DC theme changes can persist even if saving the draft fails.

`valid` reports static compatibility. Review `warnings` and `pendingBindings` on validation and sync. `draft-synced` records local persistence. Publication requires an open editor with source and `confirmed: true` after user approval. The response `publish-requested` with `published: false` only acknowledges opening the review.

`synoframe_generate` accepts `capability` as `image`, `video`, or `music`, a `prompt`, and optional `parameters` keyed by the selected model template's parameter paths. It displays the selected model interface inline in the SynoFrame workspace and prefills those values. The user submits the request in the SynoFrame page, where the selected model and credit cost are visible. The MCP response confirms only that the page is ready. Generated media remains in SynoFrame and is not returned as tool content.

The page sends a `hello` JSON line after opening the WebRTC stream. The service authenticates both `sessionId` and `token`, then sends a `hello-ack`. The page must wait for that acknowledgement before advertising the bridge as connected. Page requests and responses are JSON lines with `requestId`, `method`, `arguments`, `result`, and `error` fields. A page handler must reply to every request.

The page is the authority for signed-in user state, application permissions, source records, and publish preparation. The local service must not duplicate those rules or accept a host name as an authorization signal.
