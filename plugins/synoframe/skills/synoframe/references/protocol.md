# SynoFrame local bridge protocol

The local service uses MCP JSON-RPC over stdio with protocol version `2025-06-18`. The page connection uses libp2p WebRTC Direct with protocol `/synoframe/session/1`.

## Tool sequence

```text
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
synoframe_get_app_spec(sessionId, appId?)
synoframe_get_capabilities (optional diagnostics)
synoframe_generate(sessionId, capability, prompt, parameters?)
synoframe_list_apps
synoframe_get_app
synoframe_get_dcapi_docs(sessionId, expectedRevision, document?, query?, offset?)
synoframe_get_prompt_reference(section?, offset?)
synoframe_download_app(appId, directory, source?)
synoframe_create_app(sessionId, appId, title, summary?)
synoframe_get_sync_status(appId)
synoframe_get_workspace_config(sessionId, appId, expectedRecordId, expectedRevision, section?)
synoframe_plan_workspace_config(sessionId, appId, expectedRecordId, expectedRevision, expectedCid, expectedEditingHash, action, ...fields)
synoframe_apply_workspace_config(sessionId, appId, expectedRecordId, expectedRevision, planId, confirmed)
synoframe_list_versions(sessionId, appId, expectedRecordId, offset?, limit?)
synoframe_get_version(sessionId, appId, expectedRecordId, version, path?, offset?, limit?)
synoframe_diff_versions(sessionId, appId, expectedRecordId, from, to, expectedEditingHash?, path?, offset?, limit?)
synoframe_prepare_app(appId, expectedRevision, directory, bindings?)
synoframe_validate_app(appId, expectedRevision, files | directory + paths)
synoframe_preview_app(sessionId, appId, directory, paths, buildId?)
synoframe_sync_app(appId, expectedRevision, expectedCid, expectedEditingHash, files | directory + paths, reviewedRemoteCid?, initializeThemes?, previewMode?)
synoframe_submit_version(sessionId, appId, expectedRecordId, expectedRevision, expectedCid, expectedEditingHash, confirmed, description?)
synoframe_request_publish(appId, confirmed)
```

With 0.3.5, the initial 15-minute connection window becomes a two-hour renewable lease after the page negotiates an in-memory instance. A one-minute ping checks the authenticated stream. The absolute limit is 24 hours from creation. Only an explicit spec read waits for reconnection. The bridge rechecks a previously verified spec on reconnect. Read app and draft state separately. Never replay writes.

In WorkBuddy use only the browser panel. Other hosts can also use the native result above. For a browser panel, `synoframe_open_widget({"presentation":"browser"})` returns `browserUrl`, `sessionId`, `expiresAt` and `presentation`. The loopback panel consumes a single-use invitation from the URL fragment within 3 minutes. It relays the handshake to the configured workspace iframe. Application calls still use WebRTC. Only use the launch URL in the current host browser. A new launch needs a fresh invitation after expiry or reload.

The optional `workspace` object in `synoframe_get_capabilities` identifies the widget resource, preferred panel and preview URL. These are presentation hints. The host controls placement. The preview URL carries no session and cannot attach a page to MCP.

Pass the sessionId from this conversation on every page operation. Starting with 0.3.2, create, sync, version submission, publication review and media preparation require it. Legacy reads without an ID can resolve only one unexpired session, counting waiting panels. SESSION_REQUIRED indicates a missing or invalid selection. Older servers may silently choose another panel. Never rely on this fallback.

For existing apps, read `synoframe_list_apps` in the selected session. A current spec confirms connectivity only. loginState can be restoring, signed_in, signed_out or unavailable. appListState can be loading, ready, incomplete or unavailable. The 0.3.6 page can answer spec and DCAPI queries before the editor finishes loading. During startup a list may return workspaceLoading=true, loginState=restoring, appListState=loading and an empty placeholder. Retry that read later. Only ready with hasMore=false describes a complete list. currentAppId is an optional editor hint checked against the route and account list. A null or missing value gives no selection. Do not infer an account or active app from old responses without these fields. Verify a known target by appId, then compare its record ID and sync status with this conversation before editing.

Use `sessionId` explicitly. The tools above are alternatives selected by task. A spec manifest is available before app creation. Read SDK pages with the manifest revision. A `SPEC_CHANGED` error requires a fresh manifest. On `WIDGET_OUTDATED` reopen the widget from the latest build. If `deployment` is `unverified` the page could not check the public build marker. Read-only investigation can continue. Creation, sync, version submission and publication requests fail with `DEPLOYMENT_UNVERIFIED` until the marker is reachable. On `SDK_REFERENCE_UNAVAILABLE` verify deployment and retry the document query. The page already retries once and only caches verified content. The optional prompt tool has its own version and requires no compatibility revision.

The workspace manages a local blueprint for MCP-created apps. `blueprintStatus` is `pending` on creation and `ready` after validated files are saved and read back successfully. `preserved` leaves a native blueprint intact. If `unavailable` is returned, report the local storage issue and retain the successful creation or sync result. Never repeat a creation to repair metadata. The marker and draft belong to the current browser storage. A verified source submission can carry a minimal app ID and title alongside the source map so another workspace can restore the local marker on first open. Reading version history never creates that marker.

Download and prepare write into empty directories and return `paths`. Prepare also returns `topics`, `paymentScenes`, `models` and `thirdParty`. Send the same `directory` and an explicit complete `paths` array for validation and sync, including added files and excluding deliberate deletions. The bridge only reads regular UTF-8 files from a directory exported for that application and session. After expiry, export again into a separate directory and reconcile changes, or supply the complete `files` object directly. Keep the serialized message below 8 MiB. Errors never grant permission to overwrite an existing directory.

From 0.3.7, prefer the bundled build-preview.mjs on trusted Vite projects with installed dependencies. Pass the generated buildId and explicit public paths relative to `.synoframe-preview/<buildId>/`. MCP checks the manifest, serves only the listed assets and adds the selector to the in-memory HTML. After separately authorized sync with the same export and exact source paths, previewMode=local requires matching source bytes, live listener and loopback-v1 workspace. Auto (default) chooses this path if available and rejects changed inputs. From 0.3.8 an existing local draft keeps its mode even after restarting. When its snapshot is missing, rebuild before syncing or ask permission to explicitly select cloud. Other drafts without a local snapshot use the original DC flow. Cloud explicitly selects the original DC path. The caller cannot supply a URL. A local draft sync still sends source to the browser editor. Visual edits change its draft, so fetch and reconcile before the next local build.

With 0.3.8, check for a matching local environment using `node scripts/build-preview.mjs --check -- EXPORT`. Supply `--deps-from PREVIOUS_EXPORT` before `--` for both the check and build only after verifying that both exports belong to the same trusted application. The helper compares the package manifest byte for byte and checks each lockfile present in the new export. A successful check is a prerequisite check only. Never assume a new export has its own node_modules.

Without buildId, `synoframe_preview_app` takes the original exported project directory and an explicit list of public build files relative to its `dist/` subdirectory, for example `["index.html", "assets/app.js", "assets/app.css"]`. Include runtime assets only. This list is separate from validation and sync paths. Up to 2,048 files and 64 MiB per preview, four concurrent previews per process. The host builds the project. The tool serves a snapshot on an isolated loopback port without executing project scripts, syncing or publishing. A fresh call for the same session, app and export replaces the snapshot and renews its one-hour lifetime. Existing links stop at expiry or process exit. New tool calls require a live session.

The result contains `appId`, `status: "serving"`, `previewUrl`, `chatLink`, `localOnly: true` and `expiresAt` in Unix milliseconds. The host verifies the URL and includes the clickable link in the conversation, including when the workspace iframe rendered. The workspace handshake link is private and unrelated.

Status and download report `remoteRevision` (CID), `remoteHash`, `editingHash`, `baseHash` and `needsMerge`. Default download returns the draft unless it is absent or `draftBehind` is true (a clean older copy). In those cases it uses the current remote source. Check `source` and retain the original local `editingHash`. For `MERGE_REQUIRED`, compare `source: "draft"` and `source: "remote"` in separate directories and merge. Pass `reviewedRemoteCid` only for that reviewed revision. A changed CID or draft requires a new comparison. On `DRAFT_NOT_VERIFIED` or a timeout re-read status and files before retrying. DC theme changes can persist even if saving the draft fails.

`valid` reports static compatibility. Review `warnings` and `pendingBindings` on validation and sync. `draft-synced` records local persistence. A verified sync can request an in-place preview. `previewState` is optional on older workspaces. On the same page, `synoframe_get_sync_status` reports it for the matching draft hash. `requested` waits for the editor, `building` includes fetching the artifact, and `rendered` means the preview iframe detected visible content. `unconfirmed`, `skipped` and `failed` do not undo the saved draft. A render does not verify business functionality or host panel placement. Cloud mode uses the existing DC build service on a cache miss. For preview without sending source to the workspace, omit sync.

History reads require the verified application record _id as expectedRecordId. The live spec advertises versionHistory. List returns items newest first, with versionId, cid (source), hash, kind (history or backup), description and updatedAt. Identify versions by exact versionId or cid. Repeated source CIDs can correspond to multiple records, so use versionId for attribution. Only registered app source CIDs are eligible. Missing legacy hashes are reported as hashChecked=false on source reads. Hash mismatches abort.

Get without path lists relative paths. With path it returns text and one-based startLine. Diff without path returns counts and items with path, change, firstChangedLine and beforeLength/afterLength. With path it returns a unified diff from the first version to the second. For to="draft" pass the checked expectedEditingHash. On DRAFT_CHANGED read status again. For diff-too-large inspect each side separately. An empty patch on a new or deleted empty file is still a change. Lists accept limit 1–50 (default 20) and offset. Text and patches use UTF-16 offsets in pages of up to 8000 code units. Pass the returned nextOffset until null. Never concatenate pages from different snapshots.

To submit source, verify `sourceVersion.tool` in the live spec. Use its revision for expectedRevision. Map recordId, remoteRevision and editingHash from the checked sync status to expectedRecordId, expectedCid and expectedEditingHash. An empty CID means no prior version. Require a nonempty draft hash and confirmed=true with user authorization. The optional description accepts up to 100 characters. The tool saves the workspace draft to DC without accepting files, compiling, initializing themes or publishing. A verified new record returns `version-submitted`, versionId, remoteRevision, remoteHash, baseUpdated and published=false. Matching source returns `version-unchanged`. If baseUpdated is false, reconcile local changes. For VERSION_NOT_VERIFIED, VERSION_IN_PROGRESS or timeout, read sync status and compare versionId, remoteHash and remoteRevision. Do not repeat the write automatically.

Publication requires an open editor with source and `confirmed: true` after user approval. The response `publish-requested` with `published: false` only acknowledges opening the review.

`synoframe_generate` accepts `capability` as `image`, `video`, or `music`, a `prompt`, and optional `parameters` keyed by the selected model template's parameter paths. It displays the selected model interface inline in the SynoFrame workspace and prefills those values. The user submits the request in the SynoFrame page, where the selected model and credit cost are visible. The MCP response confirms only that the page is ready. Generated media remains in SynoFrame and is not returned as tool content.

The page sends a `hello` JSON line after opening the WebRTC stream. The service authenticates both `sessionId` and `token`, then sends a `hello-ack`. The page must wait for that acknowledgement before advertising the bridge as connected. Page requests and responses are JSON lines with `requestId`, `method`, `arguments`, `result`, and `error` fields. A page handler must reply to every request.

The page is the authority for signed-in user state, application permissions, source records, and publish preparation. The local service must not duplicate those rules or accept a host name as an authorization signal.

## Workspace configuration from 0.3.3

Use section `all`, `themes`, `services` or `payments`. Requires a current workspace and the signed-in application's theme author. If syncBeforePlanning is true the page inspected a verified remote source without saving it. Reconcile and sync the draft before planning. Plan arguments are flat. A plan is private to the session and expires in five minutes. Apply accepts no edits. Re-read on conflict or uncertain outcome. Allow a new confirmation only after checking actual state.

| Action | Additional fields | Impact |
| --- | --- | --- |
| initializeThemes | None | All declared themes, including interactions, managed roles, ledger and access where shown. New or unregistered stores seed missing keys only. Do not promise selected-row import. DC operations can partially succeed. |
| selectService | key, candidateId | Model or third-party slot and one returned candidate. For market choices match capability type. An application service with unverified capability needs user verification. Saves draft protocol and binding, without a model call. |
| createPriceTheme | scene, suffix | For type 5 only. Creates a new shared DC price store with public read and owner administration. No items or prices are set. |
| savePaymentDraft | scene, name, purpose, amountCents, optional draftId for edits | Same-browser unsubmitted package. Use positive integer minor units. 19.90 CNY is 1990. Type 1 also requires a service theme, validDays and total (0 unlimited). Type 2 needs no extras. Type 4 needs validDays and level 1–3. Type 5 needs a price theme and the amount means a ceiling. |
| submitPayment | scene, draftId | Separate review request. Explain ledger permissions, gateway administration for type 1 and public read plus platform administration for type 4. Only simple new drafts. Use the detail page for existing VIP stores, custom rights, screenshots or replacement packages. |
| bindPayment | scene | After approval, save the application ID to the declared payment scene in the source draft. No package ID is pinned. |

Payment checkStatus values are -1 draft, 1 pending, 2 approved, 3 rejected. A bound scene alone does not prove approval. If reviewStatusAvailable is false, reviewUncertain is true, or a receipt is awaiting readback, verify in the payment page before any further submission. Never solicit or send credentials. Do not treat an unavailable service list as proof that no services exist.

## Configuration feedback from 0.3.4

Successful apply results include checkedAt (Unix milliseconds) and feedback with state, title, detail, nextStep and tone. Readable text is also available in structuredContent. A failed or ambiguous operation needs a fresh read. The page displays the most recent receipt for this session. While a payment receipt is visible it attempts read-only checks at 15, 45 and 120 seconds, stops on approval or rejection, and offers manual refresh. These checks do not post messages to the host.

- Payment inspection includes checkedAt, reviewStatusAvailable and per-scene counts. Use reviewState and reviewLabel per package. Never collapse several packages into a single approval. Local placeholders in pendingLocal have checkStatus=0. A readback failure after acceptance preserves payment-review-awaiting-readback. If cacheUpdated is false, warn that the local list needs reconciliation. Never expose review contacts or full gateway responses.
- Candidate, bound slot, preview.after and selection pricing have source (market or application), currency, status (listed, partial or unknown), summary, base and paths. A path tariff overrides the base rate. For a token quote of 2 input and 8 output per 1,000 Tokens, a request with 1,000 input and 500 output Tokens has an estimated 6 points before any other charges. Quotes are snapshots, not a reservation. An intervening change requires a fresh preview. Do not persist quotes in source code.

## Restore preview

A matching local draft can be reopened within the same live session. A new session cannot inherit the old port. The optional localPreviewAvailable flag indicates a matching unexpired handoff, not a visible render. A missing flag on an older page is unknown.

When authorized to reconnect a preview to the workspace and the live spec reports previewRecovery.identicalLocalDraft = attach-without-write, verify a nonempty local draft, previewMode=local, unchanged record, no needsMerge or draftBehind and matching baseHash and remoteHash. Export source=draft to a clean directory, verify all source paths and bytes are unchanged, build there and use preview_app with buildId. Recheck status. With permission for the local draft sync, use sync_app once with this exact exported source list, expectedEditingHash, expectedCid, expectedRevision and previewMode=local. Omit initialization and merge flags. Check previewOnly=true, unchanged editingHash and previewState. No approval for sync, a mismatch or an older page means use only the verified standalone link and explain the remaining workspace step. Never repeat payments, submit a version or publish to restore a preview.
