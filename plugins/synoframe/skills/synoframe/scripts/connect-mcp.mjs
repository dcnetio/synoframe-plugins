// Dependency-free, session-scoped MCP client for a standalone Skill. Node 20+.
// Input is one JSON tool call per line. No HTTP RPC endpoint or stored session.
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const pkg = "@dcnetio/synoframe-mcp@0.3.9";
const origin = "https://synoframe.com";
const file = fileURLToPath(import.meta.url);
const check = host => JSON.parse(execFileSync(process.execPath,
  [join(dirname(file), "check-mcp.mjs"), host], { encoding:"utf8", timeout:5000 }));
const write = value => console.log(JSON.stringify(value));
function requireState(ok, message) { if (!ok) throw new Error(message); }
const object = v => !!v && typeof v === "object" && !Array.isArray(v);

function launchConfig(host, mirror) {
  const args = ["-y", "--ignore-scripts", "--prefer-offline"];
  if (mirror) args.push("--registry=https://registry.npmmirror.com/", "--@dcnetio:registry=https://registry.npmmirror.com/");
  else args.push("--registry=https://registry.npmjs.org/", "--@dcnetio:registry=https://registry.npmjs.org/");
  return { command:"npx", args:[...args, pkg], env:{ SYNOFRAME_ORIGIN:origin, SYNOFRAME_HOST:host.split("-")[0] } };
}

// Explicit, durable setup only. Recheck after the npm/stdio probe and immediately
// before commit. No edits to a disabled, plugin-owned or ambiguous registration.
export function registerWorkBuddy(mirror = false) {
  const root = join(homedir(), ".workbuddy");
  const path = join(root, "mcp.json");
  requireState(check("workbuddy").registration === "not_found", "REGISTRATION_NOT_EMPTY");
  mkdirSync(root, { recursive:true, mode:0o700 });
  requireState(lstatSync(root).isDirectory(), "UNSAFE_PROFILE");
  const read = () => {
    const stat = lstatSync(path, { throwIfNoEntry:false });
    if (!stat) return null;
    requireState(stat.isFile() && stat.nlink === 1, "UNSAFE_CONFIG");
    return readFileSync(path, "utf8");
  };
  const before = read();
  const config = before === null ? {} : JSON.parse(before);
  if (Object.keys(config).length === 0) config.mcpServers = {};
  requireState(object(config.mcpServers), "UNKNOWN_CONFIG");
  config.mcpServers.synoframe = launchConfig("workbuddy", mirror);
  const temp = path + "." + randomUUID();
  const options = { flag:"wx", mode:0o600 };
  writeFileSync(temp, JSON.stringify(config, null, 2) + "\n", options);
  try {
    if (before !== null) writeFileSync(temp + ".bak", before, options);
    requireState(check("workbuddy").registration === "not_found" && read() === before, "CONFIG_CHANGED");
    renameSync(temp, path);
  } finally { rmSync(temp, {force:true}); }
  requireState(check("workbuddy").registration === "configured", "REGISTRATION_NOT_VERIFIED");
  return { registered:true, backup:before !== null, refreshTools:true };
}

function stdio(config, cwd) {
  let command = config.command, args = config.args;
  if (process.platform === "win32") {
    // Avoid shell parsing of .cmd files.
    const cli = join(dirname(process.execPath), "node_modules/npm/bin/npx-cli.js");
    requireState(existsSync(cli), "NPX_CLI_MISSING");
    command = process.execPath;
    args = [cli, ...args];
  }
  const child = spawn(command, args, { cwd, windowsHide:true, shell:false,
    env:{ ...process.env, ...config.env, SYNOFRAME_HTML:"", SYNOFRAME_WIDGET_URL:"",
      npm_config_audit:"false", npm_config_update_notifier:"false", npm_config_fetch_retries:"1", npm_config_fetch_timeout:"90000" } });
  let id = 0, pending, ended = false, problem = "MCP_START_FAILED";
  const fail = () => { ended = true; pending?.reject(new Error(problem)); };
  child.stderr.on("data", chunk => {
    const code = /\b(ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|EINTEGRITY|EACCES|EPERM|E403|E404|CERT_HAS_EXPIRED)\b/.exec(String(chunk));
    if (code) problem = code[1];
  });
  child.on("error", fail).on("close", fail);
  child.stdin.on("error", fail);
  createInterface({input:child.stdout}).on("line", line => {
    let reply;
    try { reply = JSON.parse(line); } catch { return; }
    if (!pending || reply.id !== pending.id) return;
    if (reply.error) pending.reject(new Error("RPC_ERROR_" + reply.error.code));
    else pending.resolve(reply.result);
  });
  function send(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc:"2.0", id, method, params }) + "\n");
  }
  async function request(method, params) {
    requireState(!ended && !pending, problem);
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending = {resolve, reject, id:++id};
        timer = setTimeout(() => reject(new Error("MCP_TIMEOUT")), method === "initialize" ? 210000 : 45000);
        send(method, params, id);
      });
    } finally { clearTimeout(timer); pending = undefined; }
  }
  return {
    async init() {
      const info = await request("initialize", {protocolVersion:"2025-06-18", capabilities:{},
        clientInfo:{ name:config.env.SYNOFRAME_HOST, version:"1" }});
      requireState(info?.serverInfo?.name === "synoframe-local-mcp" && info.serverInfo.version === pkg.split("@").at(-1), "VERSION_MISMATCH");
      send("notifications/initialized", {});
      const names = (await request("tools/list", {})).tools.map(t => t.name);
      for (const name of ["open_widget","get_app_spec","get_dcapi_docs"])
        requireState(names.includes("synoframe_" + name), "MISSING_" + name);
      return {version:info.serverInfo.version, tools:names};
    },
    async call(name, args) {
      const result = await request("tools/call", { name, arguments:args });
      const data = result.structuredContent;
      if (result.isError) throw new Error([data?.code, data?.message].filter(Boolean).join(" ") || "MCP_TOOL_FAILED");
      requireState(object(data), "INVALID_RESULT");
      return data;
    },
    close() {
      child.stdin.end();
      // A stalled npx download may ignore EOF until the request completes.
      if (!ended) {
        setTimeout(() => { if (!ended) child.kill(); }, 3000).unref();
        setTimeout(() => { if (!ended) child.kill("SIGKILL"); }, 6000).unref();
      }
    },
  };
}

const allowed = new Set(["get_app_spec","get_dcapi_docs","list_apps","get_app","get_sync_status",
  "get_workspace_config","plan_workspace_config","generate"].map(s => "synoframe_" + s));
export async function connect(call, open, publicOnly = false, options) {
  const invitation = await call("synoframe_open_widget", {presentation:"browser"});
  const {sessionId, browserUrl} = invitation ?? {};
  requireState(invitation?.presentation === "browser" && typeof sessionId === "string" && sessionId &&
    typeof browserUrl === "string" && /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/#[a-f0-9]{48}$/.test(browserUrl) &&
    Number(browserUrl.split(":")[2].split("/")[0]) <= 65535, "INVALID_INVITATION");
  try { await open(browserUrl); } catch { throw new Error("BROWSER_UNAVAILABLE"); }
  const invoke = (name, args = {}) => call(name, {...args, sessionId});
  let spec;
  // Slow first visits can still be fetching the editor at 30 seconds.
  // Retry only the spec read on the original invitation.
  const now = options?.now ?? Date.now;
  const deadline = now() + 75000;
  let progress = false;
  for (;;) {
    try { spec = await invoke("synoframe_get_app_spec"); break; }
    catch (e) {
      if (!/PAGE_NOT_CONNECTED/.test(e.message) || now() >= deadline) throw e;
      if (!progress && deadline - now() <= 45000) {
        options?.notify?.({waiting:"workspace", connected:false});
        progress = true;
      }
      await (options?.sleep ?? delay)(1000);
    }
  }
  requireState(spec.deployment === "current" && spec.revision && spec.sdk?.version, "SPEC_NOT_CURRENT");
  return taskClient(invoke, spec, publicOnly, options);
}

export function taskClient(invoke, spec, publicOnly = false, {waitLogin = false, notify = write, sleep = delay} = {}) {
  let firstAccountRead = true;
  const configs = new Map();
  async function run({name, arguments:args = {}}) {
    requireState(allowed.has(name) && object(args) && !("sessionId" in args), "INVALID_OR_UNSUPPORTED_CALL");
    if (name === "synoframe_get_app_spec") {
      const current = await invoke(name);
      requireState(current.deployment === "current" && current.revision === spec.revision, "SPEC_CHANGED");
      return current;
    }
    if (name === "synoframe_get_dcapi_docs") {
      const docs = await invoke(name, {...args,expectedRevision:spec.revision});
      requireState(docs.revision === spec.revision && docs.deployment === "current", "SPEC_CHANGED");
      return docs;
    }
    requireState(!publicOnly, "PUBLIC_ONLY");
    const {appId} = args;
    // A piped batch has no next terminal turn. Wait only for the initial
    // sign-in. A later logout must never resume a plan under another account.
    const canWait = firstAccountRead && waitLogin;
    firstAccountRead = false;
    let until = Date.now() + 30000;
    let state, prompted = false;
    do {
      state = await invoke("synoframe_list_apps");
      if (state.loginState !== "signed_in") configs.clear();
      if (canWait && state.loginState === "signed_out" && !state.workspaceLoading) {
        if (!prompted) {
          notify({waiting:"sign_in_in_workspace", timeoutSeconds:120});
          prompted = true;
          until = Date.now() + 120000;
        }
      } else if (!state.workspaceLoading && state.loginState !== "restoring" &&
          (name === "synoframe_generate" || state.appListState !== "loading")) break;
      await sleep(prompted ? 2000 : 1000);
    } while (Date.now() < until);
    if (name === "synoframe_list_apps") return state;
    requireState(!state.workspaceLoading, "WORKSPACE_LOADING");
    requireState(state.loginState === "signed_in", state.loginIssue || state.loginState || "LOGIN_UNKNOWN");
    if (name === "synoframe_generate") {
      requireState(["image","video","music"].includes(args.capability) &&
        typeof args.prompt === "string" && args.prompt.trim() && args.prompt.length <= 20000 &&
        (args.parameters === undefined || object(args.parameters)) &&
        Object.keys(args).every(key => ["capability","prompt","parameters"].includes(key)), "INVALID_PREFILL");
      const result = await invoke(name, args);
      requireState(result.status === "ready_for_user_submission" && result.requiresUserSubmission === true, "PREFILL_UNCONFIRMED");
      return result;
    }
    const matches = state.apps?.filter(a => a.appId === appId);
    requireState(state.appListState === "ready" && matches?.length === 1 && matches[0]._id, "APP_NOT_VERIFIED");
    const expectedRecordId = matches[0]._id;
    if (name === "synoframe_get_app" || name === "synoframe_get_sync_status") return invoke(name, {appId});
    const identity = {appId, expectedRecordId, expectedRevision:spec.revision};
    if (name === "synoframe_get_workspace_config") {
      configs.delete(appId);
      const result = await invoke(name, {...args,...identity});
      requireState(result.appId === appId && result.recordId === expectedRecordId && result.revision === spec.revision, "CONFIG_CHANGED");
      configs.set(appId, result);
      return result;
    }
    const before = configs.get(appId);
    requireState(before?.recordId === expectedRecordId && before.editingHash &&
      typeof before.remoteRevision === "string" && !before.syncBeforePlanning, "READ_CURRENT_DRAFT_FIRST");
    const section = args.action === "selectService" ? "services" :
      args.action === "initializeThemes" ? "themes" : "payments";
    requireState(before[section] && !before[section].unavailable, "READ_RELEVANT_SECTION_FIRST");
    return invoke(name, {...args,...identity, expectedEditingHash:before.editingHash, expectedCid:before.remoteRevision});
  }
  return { spec, run };
}

// Public evidence only, including when the host has no browser. No session or account access.
export async function reference(query, document = "guide", fetcher = fetch) {
  requireState(["guide","types"].includes(document) && query?.length > 0 && query.length <= 256, "QUERY_REQUIRED");
  async function read(path) {
    const response = await fetcher(origin + "/" + path, {redirect:"error", cache:"no-store", signal:AbortSignal.timeout(15000)});
    requireState(response.ok, "PUBLIC_HTTP_" + response.status);
    return response.text();
  }
  const marker = JSON.parse(await read("generation-revision.json"));
  const asset = marker[document];
  requireState(marker.sdk && marker.sdk === marker.targetVersion && marker.revision && typeof asset?.digest === "string" &&
    asset?.fileName === "assets/dcapi-" + document + "-" + asset.digest.slice(0,16) + ".txt" &&
    /^[a-f0-9]{64}$/.test(asset.digest), "INVALID_MARKER");
  const text = await read(asset.fileName);
  requireState(text.length === asset.length && createHash("sha256").update(text).digest("hex") === asset.digest, "DOCUMENT_MISMATCH");
  const at = text.indexOf(query);
  return {source:"public-release", connected:false, sdk:marker.sdk, codeRevision:marker.revision,
    url:origin + "/" + asset.fileName, matchOffset:at < 0 ? null : at, text:at < 0 ? "" : text.slice(Math.max(0,at-160), at+1600)};
}

async function main([mode, host, ...options]) {
  if (mode === "reference") return write(await reference(host, options[0]));
  requireState(Number(process.versions.node.split(".")[0]) >= 20, "NODE_20_REQUIRED");
  requireState(["workbuddy","codex","dsh-desktop","dsh-web"].includes(host) &&
    ["run","register","probe"].includes(mode) && options.every(s => ["--mirror","--public-only","--fixed-tools","--wait-login"].includes(s)), "INVALID_ARGUMENTS");
  const waitLogin = options.includes("--wait-login");
  requireState((mode === "run" || (!waitLogin && !options.includes("--public-only"))) &&
    !(waitLogin && options.includes("--public-only")), "INVALID_MODE");
  const status = check(host);
  const registering = mode === "register";
  requireState(!registering || host === "workbuddy", "WORKBUDDY_ONLY");
  requireState(status.registration === "not_found" || (!registering && options.includes("--fixed-tools") &&
    status.registration === "configured"), "CHECK_HOST_" + status.registration);
  requireState(status.npx, "NPX_REQUIRED");
  const cwd = mkdtempSync(join(tmpdir(),"synoframe-session-"));
  const mirror = options.includes("--mirror");
  const publicOnly = options.includes("--public-only");
  let client, chrome;
  try {
    client = stdio(launchConfig(host, mirror), cwd);
    const info = await client.init();
    if (mode !== "run") return write({...info, connected:false, ...(registering && registerWorkBuddy(mirror))});
    const open = async url => {
      if (publicOnly) {
        const exe = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" :
          process.platform === "win32" ? join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe") :
          ["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(existsSync);
        requireState(exe && existsSync(exe), "NO_CHROME");
        chrome = spawn(exe, ["--headless","--no-first-run","--no-default-browser-check",
          "--enable-automation","--disable-extensions","--disable-default-apps",
          ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
          "--disable-background-networking","--disable-background-timer-throttling","--disable-renderer-backgrounding",
          "--user-data-dir="+join(cwd,"chrome"),"--no-startup-window","--remote-debugging-pipe"],
          {stdio:["ignore","ignore","ignore","pipe","pipe"],windowsHide:true});
        // Only this disposable child. No debugging port, existing profiles,
        // account data or invitation in the browser command line.
        const pipe = chrome.stdio[3], replies = chrome.stdio[4];
        pipe.on("error", () => {});
        replies.on("error", () => {});
        await new Promise((ok, fail) => {
          const timer = setTimeout(failed, 15000);
          function failed() { clearTimeout(timer); fail(new Error("CHROME_LAUNCH_FAILED")); }
          let buffer = "";
          function opened(chunk) {
            buffer += chunk;
            const end = buffer.indexOf("\0");
            if (end < 0) return;
            clearTimeout(timer);
            replies.off("data",opened);
            replies.resume();
            try {
              const reply = JSON.parse(buffer.slice(0,end));
              if (reply.id === 1 && reply.result?.targetId) ok();
              else fail();
            } catch { fail(); }
          }
          replies.setEncoding("utf8").on("data",opened);
          chrome.once("error",failed).once("close",failed);
          chrome.once("spawn", () => pipe.write(JSON.stringify({id:1, method:"Target.createTarget", params:{url}})+"\0"));
        });
      } else {
        const [exe, ...args] = process.platform === "darwin" ? ["/usr/bin/open"] :
          process.platform === "win32" ? ["rundll32.exe","url.dll,FileProtocolHandler"] : ["xdg-open"];
        await promisify(execFile)(exe, [...args,url], {timeout:10000, cwd});
      }
    };
    const {spec, run} = await connect(client.call, open, publicOnly, {waitLogin, notify:write});
    write({connected:true, sdk:spec.sdk.version, referenceVersion:spec.sdk.referenceVersion, deployment:spec.deployment,
      revision:spec.revision, codeRevision:spec.codeRevision, tools:info.tools.filter(n => allowed.has(n) && (!publicOnly || ["synoframe_get_app_spec","synoframe_get_dcapi_docs"].includes(n)))});
    const input = createInterface({input:process.stdin,terminal:false});
    for await (const line of input) {
      if (line.trim() === "exit") break;
      if (!line.trim()) continue;
      try {
        const request = JSON.parse(line);
        const result = await run(request);
        write({name:request.name,result});
      } catch (error) {
        if (!process.stdin.isTTY) throw error;
        write({error:safe(error)});
      }
    }
  } finally {
    client?.close();
    if (chrome && chrome.exitCode === null && chrome.pid) {
      const stopped = new Promise(ok => chrome.once("close",ok));
      chrome.kill();
      await Promise.race([stopped, delay(3000, undefined, {ref:false})]);
    }
    rmSync(cwd,{recursive:true,force:true,maxRetries:3});
  }
}
function safe(e) {
  if (e instanceof SyntaxError) return "INVALID_JSON";
  return String(e.cause?.code || e.message).replace(/https?:\S+|[0-9a-f]{32,}/gi, "[redacted]").slice(0,300);
}
if (process.argv[1] && resolve(process.argv[1]) === file)
  main(process.argv.slice(2)).catch(e => { write({error:safe(e)}); process.exitCode = 1; });
