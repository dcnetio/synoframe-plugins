// Dependency-free, session-scoped MCP client for a standalone Skill. Node 20+.
// Input is one JSON tool call per line. No HTTP RPC endpoint or stored session.
import { compare, stable, getUpdates, resolvePolicy } from "./update-policy.mjs";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createPipe, createConnection as connectPipe } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

export const skillVersion = "0.3.20";
export const minimumMcpVersion = "0.3.20";
export const maximumMcpVersionExclusive = "0.4.0";
// Pin only the MCP that this helper installs. Existing providers use the range.
const pkg = "@dcnetio/synoframe-mcp@0.3.20";
export const expectedVersion = pkg.split("@").at(-1);
const origin = "https://synoframe.com";
const file = fileURLToPath(import.meta.url);
const check = (host, ...args) => JSON.parse(execFileSync(process.execPath,
  [join(dirname(file), "check-mcp.mjs"), host, ...args], { encoding:"utf8", timeout:5000 }));
const write = value => console.log(JSON.stringify(value));
function requireState(ok, message) { if (!ok) throw new Error(message); }
const object = v => !!v && typeof v === "object" && !Array.isArray(v);

function launchConfig(host, mirror, target = expectedVersion) {
  const args = ["-y", "--ignore-scripts", "--prefer-offline"];
  if (mirror) args.push("--registry=https://registry.npmmirror.com/", "--@dcnetio:registry=https://registry.npmmirror.com/");
  else args.push("--registry=https://registry.npmjs.org/", "--@dcnetio:registry=https://registry.npmjs.org/");
  return { command:"npx", args:[...args, "@dcnetio/synoframe-mcp@" + target], env:{ SYNOFRAME_ORIGIN:origin, SYNOFRAME_HOST:host.split("-")[0] } };
}

// Only accept the published manual command and the helper's own two launch
// formats. Never execute a command, registry or environment from a profile.
export function workBuddyPin(item) {
  if (item?.command !== "npx" || !Array.isArray(item.args) || !item.args.every(v => typeof v === "string") ||
      !Object.keys(item).every(k => ["command","args","env","enabled","disabled"].includes(k)) ||
      (item.enabled !== undefined && item.enabled !== true) ||
      (item.disabled !== undefined && item.disabled !== false)) return;
  if (item.env !== undefined && (!object(item.env) ||
      !Object.entries(item.env).every(([k,v]) => (k === "SYNOFRAME_HOST" && v === "workbuddy") ||
        (k === "SYNOFRAME_ORIGIN" && v === origin)))) return;
  const pin = /^@dcnetio\/synoframe-mcp@(\d+\.\d+\.\d+)$/.exec(item.args.at(-1))?.[1];
  if (!pin || !stable.test(pin)) return;
  const prefix = JSON.stringify(item.args.slice(0,-1));
  for (const mirror of [false,true]) {
    if (prefix === '["-y"]' || prefix === JSON.stringify(launchConfig("workbuddy",mirror).args.slice(0,-1)))
      return {pin, mirror};
  }
}

// A standalone client cannot reload the host or verify its active transport.
// Return the continuation for the agent even if the pin was already repaired.
function resumeWorkBuddy(configuredVersion) {
  return {configuredVersion, refreshTools:true, runtimeVerified:false, action:"reload_and_recheck",
    nextStep:"由助手查找并执行宿主提供的 SynoFrame 单项重连一次，刷新工具，调用 synoframe_get_capabilities 复核实际版本和浏览器模式。兼容后继续原任务。不要重复安装或退出宿主。",
    fallback:{when:"独立 Skill 重连不可用或复查仍不兼容，获准临时运行、无可复用面板或临时连接且有可控内置右栏时",
      args:["run","workbuddy","--online","--fixed-tools","--task-input"],
      nextStep:"按 Task input 导航并核验 connected=true。临时连接不代表宿主升级成功。"}};
}

// Keep the pre-probe snapshot. A concurrent settings change cancels the write.
function prepareWorkBuddy(mirror, previousPin, target = expectedVersion) {
  const upgrading = previousPin !== undefined;
  const root = join(homedir(), ".workbuddy");
  const path = join(root, "mcp.json");
  const eligible = () => {
    const result = check("workbuddy");
    if (!upgrading) return result.registration === "not_found";
    return result.registration === "configured" && result.entries[0]?.configuredVersion === previousPin &&
      stable.test(previousPin) && compare(previousPin,target)<0;
  };
  requireState(eligible(), upgrading ? "UPGRADE_NOT_APPLICABLE" : "REGISTRATION_NOT_EMPTY");
  if (!upgrading) mkdirSync(root, { recursive:true, mode:0o700 });
  requireState(lstatSync(root).isDirectory(), "UNSAFE_PROFILE");
  const read = () => {
    const stat = lstatSync(path, { throwIfNoEntry:false });
    if (!stat) return null;
    requireState(stat.isFile() && stat.nlink === 1, "UNSAFE_CONFIG");
    return readFileSync(path, "utf8");
  };
  const before = read();
  const config = before === null ? {} : JSON.parse(before.replace(/^\uFEFF/, ""));
  if (Object.keys(config).length === 0) config.mcpServers = {};
  requireState(object(config.mcpServers), "UNKNOWN_CONFIG");
  if (upgrading) {
    const item = config.mcpServers.synoframe;
    const previous = workBuddyPin(item);
    requireState(previous?.pin === previousPin, "CONFIG_CHANGED");
    mirror = previous.mirror;
    item.args[item.args.length-1] = "@dcnetio/synoframe-mcp@" + target;
    item.env = {...item.env, SYNOFRAME_HOST:"workbuddy"};
  } else config.mcpServers.synoframe = launchConfig("workbuddy", mirror, target);
  return { mirror, commit() {
    requireState(eligible() && read() === before, "CONFIG_CHANGED");
    const temp = path + "." + randomUUID();
    const options = { flag:"wx", mode:0o600 };
    const after = JSON.stringify(config, null, 2) + "\n";
    writeFileSync(temp, after, options);
    try {
      if (before !== null) writeFileSync(temp + ".bak", before, options);
      requireState(read() === before, "CONFIG_CHANGED");
      renameSync(temp, path);
    } finally { rmSync(temp, {force:true}); }
    requireState(read() === after && check("workbuddy").registration === "configured", "REGISTRATION_NOT_VERIFIED");
    if (upgrading) return { previousVersion:previousPin, backup:true, configChanged:true,
      ...resumeWorkBuddy(target) };
    return { registered:true, backup:before !== null, refreshTools:true };
  }};
}

export function registerWorkBuddy(mirror = false) {
  return prepareWorkBuddy(mirror).commit();
}

// A Windows shell may find npx.cmd even when this Node runtime lacks npm,
// or may omit PATH entries while still bundling the directly runnable CLI.
export function bundledNpxCli() {
  const cli = join(dirname(process.execPath), "node_modules/npm/bin/npx-cli.js");
  return existsSync(cli) ? cli : null;
}

function stdio(config, cwd, target) {
  let command = config.command, args = config.args;
  if (process.platform === "win32") {
    // Avoid shell parsing of .cmd files.
    const cli = bundledNpxCli();
    requireState(cli, "NPX_CLI_MISSING");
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
    get stopped() { return ended; },
    async init() {
      const info = await request("initialize", {protocolVersion:"2025-06-18", capabilities:{},
        clientInfo:{ name:config.env.SYNOFRAME_HOST, version:"1" }});
      requireState(info?.serverInfo?.name === "synoframe-local-mcp" && info.serverInfo.version === target, "VERSION_MISMATCH");
      send("notifications/initialized", {});
      const {tools} = await request("tools/list", {});
      const names = tools.map(t => t.name);
      for (const name of ["get_capabilities","open_widget","get_app_spec","get_dcapi_docs"])
        requireState(names.includes("synoframe_" + name), "MISSING_" + name);
      const caps = await this.call("synoframe_get_capabilities", {});
      requireState(caps.serverVersion === target, "VERSION_MISMATCH");
      if (config.env.SYNOFRAME_HOST === "workbuddy") {
        const open = tools.find(t => t.name === "synoframe_open_widget");
        requireState(caps.workspace?.presentation === "browser" && !caps.workspace.resourceUri &&
          !open._meta?.ui?.resourceUri && !open._meta?.["ui/resourceUri"] &&
          !open.inputSchema?.properties?.presentation?.enum?.includes("widget"), "INLINE_WORKSPACE");
      }
      return {version:info.serverInfo.version, tools:names, publicReference:caps.publicReference === true, publicBlueprint:caps.publicBlueprint === true, connectionRecovery:caps.connectionRecovery === true};
    },
    async call(name, args) {
      const result = await request("tools/call", { name, arguments:args });
      const data = result.structuredContent;
      if (result.isError) throw connectionError(data);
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

const allowed = new Set(["get_app_spec","get_dcapi_docs","get_prompt_reference","check_app_id","list_apps","get_app","get_sync_status",
  "get_workspace_config","plan_workspace_config","apply_workspace_config","generate"].map(s => "synoframe_" + s));
// Background shell tasks may expose TaskOutput but have no writable stdin.
// This one-way, task-scoped OS pipe accepts one line only while the helper is
// waiting for it. No TCP port, tool results, credentials or task files on disk.
const inputLimit = 128 * 1024;
function inputPath(key) {
  requireState(typeof key==="string" && /^[a-f0-9]{32}$/.test(key),"INVALID_TASK_INPUT");
  // Names of Windows pipes can be enumerated. Keep the input key out of the name.
  const id = createHash("sha256").update(key).digest("hex").slice(0,32);
  return process.platform==="win32" ? "\\\\.\\pipe\\synoframe-"+id : "/tmp/synoframe-"+id+".sock";
}

function inputLine(request) {
  if (request==="exit") return request;
  requireState(object(request) && (typeof request.panelCode==="string" ?
    Object.keys(request).length===1 && /^[0-9a-f]{8}$/.test(request.panelCode) :
    allowed.has(request.name) && Object.keys(request).every(k=>["name","arguments"].includes(k)) &&
    (request.arguments===undefined || (object(request.arguments) && !("sessionId" in request.arguments)))),
    "INVALID_TASK_INPUT");
  return JSON.stringify(request);
}

// Windows named pipes do not support a portable half-close. Frame each
// message explicitly and verify the worker before forwarding any user input.
function pipeLines(socket, onLine) {
  let body="";
  socket.setEncoding("utf8").on("data",chunk=>{
    body+=chunk;
    if (body.length>inputLimit+128) return socket.destroy();
    const end=body.indexOf("\n");
    if(end<0) return;
    if(end!==body.length-1) return socket.destroy();
    const line=body.slice(0,end);
    body="";
    onLine(line);
  });
}
const workerProof = (key,challenge)=>createHmac("sha256",key).update(challenge).digest("hex");

async function taskInput(idleMs=15*60*1000) {
  const key = randomUUID().replaceAll("-","");
  let waiting, timer, closed=false, pairing=true;
  const sockets=new Set();
  const server=createPipe(socket=>{
    sockets.add(socket);
    socket.on("close",()=>sockets.delete(socket));
    socket.on("error",()=>socket.destroy());
    socket.setTimeout(3000,()=>socket.destroy());
    let greeted=false;
    pipeLines(socket,line=>{
      if(socket.destroyed || socket.writableEnded) return;
      if(!greeted) {
        if(!/^[a-f0-9-]{36}$/.test(line)) return socket.destroy();
        greeted=true;
        return socket.write(workerProof(key,line)+"\n");
      }
      try {
        const {taskInput,request}=JSON.parse(line);
        requireState(taskInput===key && waiting && !closed,"NOT_READY");
        const value=inputLine(request);
        requireState(value==="exit" || pairing===(request.panelCode!==undefined),"WRONG_PHASE");
        const accept=waiting;
        waiting=undefined;
        clearTimeout(timer);
        socket.end("accepted\n");
        accept({value,done:false});
      } catch { socket.end("rejected\n"); }
    });
  });
  server.maxConnections=4;
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(inputPath(key),resolve);
  });
  return {
    key,
    connected() { pairing=false; },
    [Symbol.asyncIterator]() { return this; },
    next() {
      requireState(!waiting && !closed,"INPUT_CLOSED");
      return new Promise((resolve,reject)=>{
        waiting=resolve;
        timer=setTimeout(()=>{waiting=undefined;reject(Error("TASK_INPUT_EXPIRED"));},idleMs);
      });
    },
    close() {
      closed=true;
      clearTimeout(timer);
      waiting?.({done:true});
      server.close();
      for (const socket of sockets) socket.destroySoon();
    }
  };
}

async function sendTaskInput() {
  let data="";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data+=chunk;
    requireState(data.length<=inputLimit,"INVALID_TASK_INPUT");
  }
  const {taskInput,request}=JSON.parse(data.replace(/^\uFEFF/,""));
  inputLine(request);
  const path=inputPath(taskInput);
  const reply=await new Promise((resolve,reject)=>{
    const socket=connectPipe(path);
    const fail=()=>{socket.destroy();reject(Error("TASK_INPUT_UNAVAILABLE"));};
    const challenge=randomUUID();
    let sent=false;
    socket.on("error",fail).setTimeout(3000,fail);
    socket.on("close",()=>reject(Error("TASK_INPUT_UNAVAILABLE")));
    socket.on("connect",()=>socket.write(challenge+"\n"));
    pipeLines(socket,line=>{
      if(!sent){
        if(line!==workerProof(taskInput,challenge)) return fail();
        sent=true;
        return socket.write(JSON.stringify({taskInput,request})+"\n");
      }
      resolve(line);
      socket.end();
    });
  });
  requireState(reply==="accepted","TASK_INPUT_NOT_ACCEPTED");
  write({accepted:true});
}

// The standalone client has no host browser API. Show a harmless loopback URL,
// then send the invitation only to the exact tab identified over stdin. A GET,
// a link scanner, or another tab cannot consume the invitation.
const panelPage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SynoFrame · 连接工作台</title>
<style>body{margin:12vh 8%;font:16px/1.65 system-ui;color:#193245;background:#f6fafc}
strong{color:#017768}output{display:block;font:600 30px monospace;letter-spacing:.12em}
p{max-width:32em}h1{font-size:22px}</style>
<strong>SynoFrame</strong><h1>正在连接右侧工作台</h1>
<output id="code"></output><p id="message">请保持此页打开。助手正在核对本页编号，无需手动输入或转发。</p>
<script>
const tab = crypto.randomUUID().replaceAll("-","");
async function check() {
  const response = await fetch("/panel",{method:"POST",headers:{"X-Panel-Tab":tab},credentials:"omit",redirect:"error"});
  if (response.status===202) {
    document.querySelector("#code").textContent = tab.slice(0,8);
    // Let host browser tools finish waiting for network idle before reading.
    setTimeout(()=>check().catch(failed),1300);
    return;
  }
  if (response.status!==200) throw Error();
  location.replace(await response.text());
}
function failed() {
  document.querySelector("#code").textContent = "";
  document.querySelector("#message").textContent="连接已结束。请回到原任务检查内置浏览器和连接器。";
}
check().catch(failed);
</script></html>`;

const panelScriptHash = createHash("sha256").update(panelPage.split("<script>")[1].split("</script>")[0]).digest("base64");

export function browserMode(host, options) {
  const external = options.includes("--system-browser");
  const headless = options.includes("--public-only");
  requireState(!(external && headless), "INVALID_MODE");
  if (options.includes("--host-panel")) {
    requireState(!external && !headless,"INVALID_MODE");
    return host==="workbuddy" ? "workbuddy-panel" : "host-panel";
  }
  if (headless) return "headless";
  return host === "workbuddy" && !external ? "workbuddy-panel" : "system-browser";
}

export async function openWorkBuddyPanel(url, lines, notify=write, timeout=120000, waiting="workbuddy-panel") {
  const pending = new Map();
  let address, timer, selected, finish;
  const delivered=new Promise(resolve=>{finish=resolve;});
  const server = createServer((req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Frame-Options","DENY");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy",`default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; script-src 'sha256-${panelScriptHash}'`);
    const reject = () => res.writeHead(403).end();
    if (req.headers.host!==address) return reject();
    if (req.method==="GET" && req.url==="/")
      return res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(panelPage);
    const tab=req.headers["x-panel-tab"];
    if (req.method!=="POST" || req.url!=="/panel" || req.headers.origin!=="http://"+address ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"]!=="same-origin") ||
        typeof tab!=="string" || !/^[a-f0-9]{32}$/.test(tab)) return reject();
    if(selected) {
      if(tab!==selected) return reject();
      selected="consumed";
      return res.writeHead(200,{"Content-Type":"text/plain; charset=utf-8","Connection":"close"}).end(url,finish);
    }
    const now=Date.now();
    for(const [code,entry] of pending) if(now-entry.last>10000) pending.delete(code);
    const code=tab.slice(0,8);
    const previous=pending.get(code);
    if(previous ? previous.tab!==tab : pending.size>=8) return reject();
    pending.set(code,{tab,last:now});
    res.writeHead(202).end();
  });
  try {
    await new Promise((resolve,reject)=>{
      server.once("error",reject);
      server.listen(0,"127.0.0.1",resolve);
    });
    address="127.0.0.1:"+server.address().port;
    notify({waiting,panelUrl:"http://"+address+"/",connected:false,
      instruction:"在当前任务原 SynoFrame 右栏标签打开一次。钱包验证中先等完成，再导航配对，不要一直停留在公开登录页。读取该页八位编号并通过本进程标准输入发送 JSON 字段 panelCode。"});
    const deadline = new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("PANEL_TIMEOUT")),timeout);});
    for (;;) {
      const line = await Promise.race([lines.next(),deadline]);
      requireState(!line.done && line.value!=="exit","PANEL_INPUT_REQUIRED");
      let code;
      try { code=JSON.parse(line.value.trim())?.panelCode; } catch {}
      requireState(typeof code==="string" && /^[a-f0-9]{8}$/.test(code),"PANEL_INPUT_REQUIRED");
      const entry = pending.get(code);
      if (!entry || Date.now()-entry.last>10000) {
        notify({waiting,error:"PANEL_CODE_NOT_FOUND",connected:false});
        continue;
      }
      selected=entry.tab;
      await Promise.race([delivered,deadline]);
      return;
    }
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

export function connectionError(data) {
  const error = new Error([data?.code, data?.message].filter(Boolean).join(" ") || "MCP_TOOL_FAILED");
  // Keep machine-readable progress without copying invitation credentials into
  // errors, logs or task notifications.
  if (["invitation_unclaimed","invitation_expired","handshake_pending","waiting_for_renderer","expired"].includes(data?.connectionState))
    error.connectionState = data.connectionState;
  return error;
}

export async function connect(call, open, publicOnly = false, options) {
  if (publicOnly && options?.publicReference) {
    const spec = await call("synoframe_get_app_spec", {});
    requireState(spec?.publicOnly === true && spec.connected === false && spec.revision && spec.sdk?.version &&
      ["current","reference-only"].includes(spec.deployment), "PUBLIC_SPEC_UNAVAILABLE");
    return taskClient(call, spec, true, options);
  }
  const invitation = await call("synoframe_open_widget", {presentation:"browser"});
  const {sessionId, browserUrl} = invitation ?? {};
  requireState(invitation?.presentation === "browser" && typeof sessionId === "string" && sessionId &&
    typeof browserUrl === "string" && /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/#[a-f0-9]{48}$/.test(browserUrl) &&
    Number(browserUrl.split(":")[2].split("/")[0]) <= 65535, "INVALID_INVITATION");
  const openInvitation = async () => {
    try { await open(browserUrl); } catch (error) {
      if (["PANEL_TIMEOUT","PANEL_INPUT_REQUIRED"].includes(error.message)) throw error;
      throw new Error("BROWSER_UNAVAILABLE");
    }
  };
  await openInvitation();
  const invoke = async (name, args = {}) => {
    const read = async () => {
      const data = await call(name, {...args, sessionId,
        ...(name==="synoframe_get_app_spec" && options?.connectionRecovery ? {requirePage:true} : {})});
      if (data?.publicOnly || data?.connected===false)
        throw connectionError({...data,code:"PAGE_NOT_CONNECTED",message:"仅获取公开资料，请检查原工作台是否已在内置右栏打开。"});
      return data;
    };
    let result = await read();
    // The page checks generation-revision.json with a short timeout. A
    // transient miss is distinct from an actual revision mismatch.
    if (name==="synoframe_get_app_spec" || name==="synoframe_get_dcapi_docs") {
      for (const ms of [500,1500]) {
        if (result?.deployment!=="unverified" || (spec && result.revision!==spec.revision)) break;
        await (options?.sleep ?? delay)(ms);
        result=await read();
      }
    }
    return result;
  };
  let spec;
  // Slow first visits can still be fetching the editor at 30 seconds.
  // Retry only the spec read on the original invitation.
  const now = options?.now ?? Date.now;
  const deadline = now() + 75000;
  let progress = false, reopened = false;
  for (;;) {
    try { spec = await invoke("synoframe_get_app_spec"); break; }
    catch (e) {
      if (["invitation_expired","expired"].includes(e.connectionState))
        throw Error("INVITATION_EXPIRED: 邀请已过期。保留原草稿，重新连接一次并核对账号，不要重放写操作。");
      if (!/PAGE_NOT_CONNECTED/.test(e.message) || now() >= deadline) throw e;
      if (e.connectionState === "invitation_unclaimed") {
        if (reopened) throw Error("INVITATION_NOT_OPENED: 内置右栏仍未领取邀请。请检查当前任务的浏览器导航和配对步骤，账号无需重新登录。保留原草稿，不要继续轮询或重复创建会话。");
        reopened = true;
        options?.notify?.({waiting:"invitation_open_required",connected:false,
          nextStep:"在同一右栏标签完成本次配对。钱包验证中先等其完成，再打开配对页，不要停在公开登录页。"});
        await openInvitation();
        continue;
      }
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

// Older workspaces may only provide loginState. Keep the same guidance
// available to the host without trusting arbitrary remote strings as commands.
const loginHint = {
  loginRequired:true,
  loginMessage:"请先在 SynoFrame 工作台登录。没有账号请先注册，可选择微信或手机号。登录后助手会继续核对当前任务。",
};
const localOption = {
  loginScope:"workspace",
  localDraftOption:{reply:"跳过登录，先生成",scope:"host-local",requiresLoginToPublish:true},
  loginMessage:"在工作台点「立即登录」注册或登录，方便后续快速发布。点「暂时跳过」或回复「跳过登录，先生成」可继续本机开发。应用生成后请先登录同步草稿并预览，没有账号请先注册。登录后继续处理。要正式使用应用的全部功能，必须登录 SynoFrame 并完成环境配置。否则，数据保存、支付或 AI 模型调用等功能可能无法正常使用。",
};
export function taskClient(invoke, spec, publicOnly = false, {publicBlueprint = false, waitLogin = false, allowApply = false, notify = write, sleep = delay} = {}) {
  let firstAccountRead = true, lastEpoch, recheckAccount = false, retriedDC = false;
  const configs = new Map();
  // Interactive conversations may apply only the last preview in this process.
  // Consume it before I/O, including on connection failure or an account change.
  let pending;
  async function run({name, arguments:args = {}}) {
    requireState(allowed.has(name) && object(args) && !("sessionId" in args), "INVALID_OR_UNSUPPORTED_CALL");
    const applying = name === "synoframe_apply_workspace_config";
    requireState(!applying || allowApply, "INVALID_OR_UNSUPPORTED_CALL: interactive session required");
    const prior = pending;
    pending = undefined;
    if (applying) {
      configs.clear();
      requireState(args.confirmed === true && typeof args.planId === "string" &&
        Object.keys(args).every(k => ["appId","confirmed","planId"].includes(k)), "CONFIRMATION_REQUIRED");
      requireState(prior && prior.appId === args.appId && prior.planId === args.planId &&
        prior.expiresAt > Date.now(), "FRESH_PREVIEW_REQUIRED");
    }
    if (name === "synoframe_get_app_spec") {
      const current = await invoke(name, {});
      requireState(current.deployment === spec.deployment && current.revision === spec.revision, "SPEC_CHANGED");
      return current;
    }
    if (name === "synoframe_get_dcapi_docs") {
      const docs = await invoke(name, {...args,expectedRevision:spec.revision});
      requireState(docs.revision === spec.revision && docs.deployment === spec.deployment, "SPEC_CHANGED");
      return docs;
    }
    if (name === "synoframe_get_prompt_reference") {
      const snapshot = spec.publicOnly === true;
      requireState(!snapshot || publicBlueprint, "PUBLIC_PROMPT_UNAVAILABLE");
      requireState(snapshot || !("expectedPromptDigest" in args), "DIGEST_FOR_PUBLIC_ONLY");
      const data = await invoke(name,args);
      requireState(data?.referenceOnly === true && data.promptSource && data.promptVersion,"INVALID_PROMPT_REFERENCE");
      if (snapshot) requireState(data.publicOnly === true && data.connected === false &&
        data.promptSource === "release" && data.promptDigest &&
        (!args.expectedPromptDigest || args.expectedPromptDigest === data.promptDigest), "PROMPT_CHANGED");
      return data;
    }
    requireState(!publicOnly, "PUBLIC_ONLY");
    const {appId} = args;
    if (name === "synoframe_check_app_id") {
      requireState(typeof appId === "string" && /^[a-z0-9]{1,30}$/.test(appId), "INVALID_APP_ID");
      requireState(spec.createApp?.checkAppId === name, "UPDATE_WORKSPACE_FOR_APP_ID_LOOKUP");
      const result = await invoke(name,{appId});
      requireState(result?.appId === appId && ["available","taken","unknown"].includes(result.status) &&
        result.reserved === false, "APP_LOOKUP_FAILED");
      return result;
    }
    // A piped batch has no next terminal turn. Wait only for the initial
    // sign-in. A later logout must never resume a plan under another account.
    const handoff = name === "synoframe_list_apps" ? args.handoff : undefined;
    requireState(handoff === undefined || handoff === "prompt" || handoff === "wait", "INVALID_HANDOFF");
    const canWait = !handoff && firstAccountRead && waitLogin;
    firstAccountRead = false;
    let until = Date.now() + 30000;
    let state, prompted = false, interactive = false;
    do {
      state = await invoke("synoframe_list_apps", handoff ? {handoff} : {});
      if (state.loginState !== "signed_in" || state.workspaceLoading || state.appListState !== "ready") {
        configs.clear();
        if (applying) throw Error("ACCOUNT_NOT_READY: 重新核对登录状态、应用和配置后再预演。");
      }
      if (state.loginState==="unavailable" && state.loginIssue==="dc_init_failed" && !retriedDC) {
        retriedDC = true;
        state = await invoke("synoframe_list_apps",{retryConnection:true});
      }
      if (state.loginState === "signed_in" && !state.workspaceLoading) {
        const epoch = state.accountEpoch;
        if (lastEpoch !== undefined && lastEpoch !== epoch) {
          configs.clear();
          recheckAccount = true;
        }
        lastEpoch = epoch;
      }
      if (handoff || (!state.workspaceLoading && state.loginState==="signed_out" && (state.loginCancelled || state.loginSkipped))) break;
      if (state.loginInProgress && state.loginState==="restoring") {
        if (canWait && !interactive && !prompted) until = Date.now() + 120000;
        interactive = true;
      } else if (canWait && state.loginState === "signed_out" && !state.workspaceLoading) {
        if (!prompted) {
          notify({waiting:"sign_in_in_workspace", timeoutSeconds:120, ...loginHint});
          prompted = true;
          until = Date.now() + 120000;
        }
      } else if (!state.workspaceLoading && state.loginState !== "restoring" &&
          (name === "synoframe_generate" || state.appListState !== "loading")) break;
      await sleep(prompted || interactive ? 2000 : 1000);
    } while (Date.now() < until);
    if (!state.workspaceLoading && state.loginState==="signed_out") {
      if (state.loginCancelled) {
        if (name==="synoframe_list_apps") {
          const {loginMessage, ...paused} = state;
          return paused;
        }
        throw new Error("LOGIN_CANCELLED signed_out: 已取消登录，任务已暂停。");
      }
      if (name==="synoframe_list_apps") {
        if (state.handoffDeferred || state.handoffState === "paused" || (state.loginSkipped && !state.handoffState)) {
          const {loginMessage, ...skipped} = state;
          return skipped;
        }
        return {...loginHint,...localOption,...state};
      }
      throw new Error("LOGIN_REQUIRED signed_out: "+loginHint.loginMessage);
    }
    if (recheckAccount && !state.workspaceLoading && state.loginState==="signed_in") {
      requireState(name==="synoframe_list_apps", "ACCOUNT_CHANGED: 请重新读取应用列表并核对目标。");
      recheckAccount=false;
      return {...state,accountChanged:true};
    }
    if (name === "synoframe_list_apps") return state;
    requireState(!state.workspaceLoading, "WORKSPACE_LOADING");
    requireState(state.loginState === "signed_in", [state.loginIssue || state.loginState || "LOGIN_UNKNOWN",
      state.nextStep || "请在原工作台检查数据服务与钱包连接，稍后重读登录状态。"].join(" "));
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
    requireState(state.appListState === "ready" && matches?.length === 1 && matches[0]._id, state.loginIssue ? [state.loginIssue,state.nextStep].join(" ") : "APP_NOT_VERIFIED");
    const expectedRecordId = matches[0]._id;
    if (name === "synoframe_get_app" || name === "synoframe_get_sync_status") return invoke(name, {appId});
    const identity = {appId, expectedRecordId, expectedRevision:spec.revision};
    if (applying) {
      requireState(prior.recordId === expectedRecordId && prior.epoch === state.accountEpoch &&
        prior.expiresAt > Date.now(), "FRESH_PREVIEW_REQUIRED");
      const result = await invoke(name, {...identity,planId:prior.planId,confirmed:true});
      requireState(result?.appId === appId && result.recordId === expectedRecordId &&
        result.revision === spec.revision && result.action === prior.action && result.published === false &&
        result.feedback?.state, "CONFIG_NOT_VERIFIED");
      return result;
    }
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
      args.action === "initializeThemes" ? "themes" : args.action === "grantManager" ? "managers" : "payments";
    requireState(before[section] && !before[section].unavailable, "READ_RELEVANT_SECTION_FIRST");
    requireState(name === "synoframe_plan_workspace_config", "INVALID_OR_UNSUPPORTED_CALL");
    const result = await invoke(name, {...args,...identity, expectedEditingHash:before.editingHash, expectedCid:before.remoteRevision});
    if (allowApply && Number.isSafeInteger(state.accountEpoch) && result?.requiresConfirmation === true &&
        result.appId === appId && result.recordId === expectedRecordId && result.revision === spec.revision &&
        result.editingHash === before.editingHash && result.remoteRevision === before.remoteRevision &&
        result.action === args.action && result.preview?.scope && typeof result.planId === "string" && result.planId &&
        Number.isSafeInteger(result.expiresAt) && result.expiresAt > Date.now()) {
      pending = {appId, recordId:expectedRecordId, epoch:state.accountEpoch, action:args.action,
        planId:result.planId, expiresAt:result.expiresAt};
    }
    return result;
  }
  return { spec, run };
}

// Fixed public release paths only. No host discovery, npx, credentials or project data.
async function releaseAsset(kind, fetcher, pinnedMarker) {
  const signal = AbortSignal.timeout(kind === "spec" ? 5000 : 15000);
  async function read(path,limit) {
    const response = await fetcher(origin + "/" + path, {redirect:"error", cache:"no-store", credentials:"omit", signal});
    requireState(response.ok && response.body, "PUBLIC_HTTP_" + response.status);
    const chunks=[];
    let total=0;
    for await (const chunk of response.body) {
      total+=chunk.length;
      requireState(total<=limit, "INVALID_PUBLIC_SIZE");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  const marker = pinnedMarker ?? JSON.parse((await read("generation-revision.json",65536)).toString("utf8"));
  requireState(marker?.sdk && marker.sdk === marker.targetVersion && marker.revision, "INVALID_MARKER");
  const asset = marker[kind];
  if (kind === "spec" && asset === undefined) return {marker};
  if (kind === "prompt" && asset === undefined) throw Error("PUBLIC_PROMPT_UNAVAILABLE");
  const prefix = {guide:"dcapi-guide",types:"dcapi-types",spec:"workspace-spec",prompt:"blueprint"}[kind];
  const ext = ["spec","prompt"].includes(kind) ? ".json" : ".txt";
  requireState(typeof asset?.digest === "string" && /^[a-f0-9]{64}$/.test(asset.digest) &&
    asset.fileName === "assets/" + prefix + "-" + asset.digest.slice(0,16) + ext, "INVALID_MARKER");
  const bytes = await read(asset.fileName, 8<<20);
  const text = bytes.toString("utf8");
  requireState(text.length === asset.length && createHash("sha256").update(bytes).digest("hex") === asset.digest, "DOCUMENT_MISMATCH");
  return {marker,asset,text};
}

function parsePublicSpec({marker,asset,text}) {
  const header = {publicOnly:true,connected:false,source:"public-release",codeRevision:marker.revision};
  if (!asset) return {...header,deployment:"reference-only",sdk:{version:marker.sdk}};
  const spec=JSON.parse(text);
  requireState(spec?.codeRevision === marker.revision && spec.sdk?.version === marker.sdk &&
    spec.sdk.referenceVersion === marker.sdk && spec.sdk.matchesTarget === true &&
    object(spec.paths) && object(spec.bindings) &&
    typeof spec.servicePolicy === "string" && spec.servicePolicy.trim(), "SPEC_MISMATCH");
  return {...spec,...header,revision:asset.digest,deployment:"current"};
}

export async function publicSpec(fetcher = fetch) {
  return parsePublicSpec(await releaseAsset("spec",fetcher));
}

// Anonymous development uses one immutable release snapshot even while the
// public marker is being upgraded. Browser pairing and account access are
// separate, and neither is asserted by this result.
export async function developmentContext(queries = [], fetcher = fetch) {
  requireState(Array.isArray(queries) && queries.length <= 16 &&
    queries.every(query => typeof query === "string" && query.trim() && query.length <= 256), "INVALID_DEVELOPMENT_QUERIES");
  const snapshot = await releaseAsset("spec",fetcher);
  const spec = parsePublicSpec(snapshot);
  requireState(spec.deployment === "current", "PUBLIC_SPEC_INCOMPLETE");
  const documents = await Promise.all(["guide","types"].map(async kind => {
    const {asset,text} = await releaseAsset(kind,fetcher,snapshot.marker);
    const excerpts = (queries.length ? queries : [""]).map(query => {
      const at = text.indexOf(query);
      const offset = at < 0 ? null : Math.max(0,at - 160);
      let end = offset === null ? null : Math.min(text.length,offset + 2000);
      if(end !== null && /[\uDC00-\uDFFF]/.test(text[end] || "")) end--;
      const start=offset !== null && /[\uDC00-\uDFFF]/.test(text[offset] || "") ? offset-1 : offset;
      return {query,matchOffset:at < 0 ? null : at,offset:start,
        nextOffset:end !== null && end < text.length ? end : null,
        text:start === null ? "" : text.slice(start,end)};
    });
    return [kind,{digest:asset.digest,length:asset.length,url:origin + "/" + asset.fileName,excerpts}];
  }));
  return {source:"public-release",publicOnly:true,connected:false,loginRequired:false,
    rulesAvailable:true,revision:spec.revision,codeRevision:spec.codeRevision,sdkVersion:spec.sdk.version,
    spec,documents:Object.fromEntries(documents),
    nextStep:"按已核验的规范和 guide/types 实现实际 DCAPI 调用。需要完整声明时用 development-page DOCUMENT OFFSET REVISION，沿用本结果的 revision 和索引或 nextOffset。页面配对无需登录，仍需单独恢复并核实。账号及配置未知时显示待配置状态，不能用本地模拟替代云端能力或报告已实测。蓝图仅作参考。"};
}

// Read a complete document in bounded pages when the host has no MCP tools.
// Each read rechecks the published revision so a deployment cannot mix rules.
export async function developmentPage(document,offset,expectedRevision,fetcher=fetch) {
  requireState(["guide","types"].includes(document) && Number.isSafeInteger(offset) && offset>=0 &&
    typeof expectedRevision==="string" && /^[a-f0-9]{64}$/.test(expectedRevision),"INVALID_DEVELOPMENT_PAGE");
  const snapshot=await releaseAsset("spec",fetcher);
  const spec=parsePublicSpec(snapshot);
  requireState(spec.deployment==="current","PUBLIC_SPEC_INCOMPLETE");
  requireState(spec.revision===expectedRevision,"SPEC_CHANGED");
  const {asset,text}=await releaseAsset(document,fetcher,snapshot.marker);
  requireState(offset<=text.length && !/[\uDC00-\uDFFF]/.test(text[offset] || ""),"INVALID_DEVELOPMENT_PAGE");
  let end=Math.min(text.length,offset+8000);
  if(/[\uDC00-\uDFFF]/.test(text[end] || "")) end--;
  return {source:"public-release",publicOnly:true,connected:false,loginRequired:false,rulesAvailable:true,
    revision:spec.revision,codeRevision:spec.codeRevision,sdkVersion:spec.sdk.version,
    document,digest:asset.digest,length:asset.length,offset,nextOffset:end<text.length?end:null,text:text.slice(offset,end)};
}

export async function publicBlueprint(section, expectedPromptDigest, fetcher = fetch) {
  const {marker,asset,text} = await releaseAsset("prompt",fetcher);
  requireState(!expectedPromptDigest || expectedPromptDigest === asset.digest, "PROMPT_CHANGED");
  const {promptVersion, sections} = JSON.parse(text);
  const names = ["systemPrompt","userPrompt","cachePrompt","continuationPrompt"].map(key=>"blueprint."+key);
  requireState(typeof promptVersion === "string" && promptVersion.trim() && object(sections) &&
    Object.keys(sections).length === names.length && names.every(key=>typeof sections[key] === "string" && sections[key].trim()),
    "INVALID_BLUEPRINT_REFERENCE");
  const header={source:"public-release",publicOnly:true,connected:false,referenceOnly:true,codeRevision:marker.revision,
    promptSource:"release",promptVersion,promptDigest:asset.digest};
  if (!section) return {...header,sections:Object.fromEntries(names.map(key=>[key,sections[key].length]))};
  requireState(names.includes(section),"UNKNOWN_BLUEPRINT_SECTION");
  return {...header,section,text:sections[section]};
}

export async function reference(query, document = "guide", fetcher = fetch) {
  requireState(["guide","types"].includes(document) && query?.length > 0 && query.length <= 256, "QUERY_REQUIRED");
  const {marker,asset,text}=await releaseAsset(document,fetcher);
  const at = text.indexOf(query);
  return {source:"public-release", connected:false, sdk:marker.sdk, codeRevision:marker.revision,
    url:origin + "/" + asset.fileName, matchOffset:at < 0 ? null : at, text:at < 0 ? "" : text.slice(Math.max(0,at-160), at+1600)};
}

async function main([mode, host, ...options]) {
  if (mode === "development-page") {
    requireState(options.length===2,"INVALID_DEVELOPMENT_PAGE");
    return write(await developmentPage(host,Number(options[0]),options[1]));
  }
  if (mode === "development-context") return write(await developmentContext([host,...options].filter(value=>value !== undefined)));
  if (mode === "public-spec") return write(await publicSpec());
  if (mode === "public-blueprint") return write(await publicBlueprint(host,options[0]));
  if (mode === "reference") return write(await reference(host, options[0]));
  requireState(Number(process.versions.node.split(".")[0]) >= 20, "NODE_20_REQUIRED");
  const supportedHost=["workbuddy","codex","dsh-desktop","dsh-web"].includes(host);
  if(mode==="input") {
    requireState(supportedHost && !options.length,"INVALID_MODE");
    return sendTaskInput();
  }
  const repair = mode === "repair";
  const ensure = mode === "ensure";
  // The bundled connector has its own managed service. Its profile need
  // not appear in the user's standalone mcp.json.
  const bundleRoot = join(dirname(file),"../../..");
  if (existsSync(join(bundleRoot,"connector-meta.json")) && existsSync(join(bundleRoot,"mcp.json")))
    return write({action:"host_recovery",runtimeVerified:false,
      nextStep:"使用 WorkBuddy 托管的 SynoFrame 连接器，启动或更新后刷新并核实能力。不要另启临时服务。"});
  const persist = options.includes("--persist");
  const session = mode === "run" || (ensure && !persist);
  const fixedTools = options.includes("--fixed-tools");
  requireState(!persist || (ensure && host==="workbuddy"),"INVALID_MODE");
  const upgrade = mode === "upgrade" || repair;
  const running = upgrade ? options.shift() : undefined;
  const online = options.includes("--online");
  const requested = options.find(v=>v.startsWith("--target="))?.slice(9);
  if (upgrade) requireState(host === "workbuddy" && stable.test(running) &&
    (options.length === 0 || (online && options.length === 2 && stable.test(requested)) ||
      (repair && online && options.length === 1)), "INVALID_UPGRADE");
  requireState(supportedHost && ["run","register","probe","upgrade","repair","ensure"].includes(mode) &&
    options.every(s => (upgrade && s==="--target="+requested) ||
      ["--online","--mirror","--public-only","--fixed-tools","--wait-login","--system-browser","--task-input","--persist","--host-panel"].includes(s)), "INVALID_ARGUMENTS");
  const waitLogin = options.includes("--wait-login");
  requireState(mode==="run" || !options.includes("--system-browser"),"INVALID_MODE");
  const presentation = browserMode(host,options);
  const background = options.includes("--task-input");
  const hostPanel = ["workbuddy-panel","host-panel"].includes(presentation);
  requireState(!options.includes("--host-panel") || session,"INVALID_MODE");
  requireState(!background || (session && hostPanel),"INVALID_MODE");
  requireState((session || (!waitLogin && !options.includes("--public-only"))) &&
    !(waitLogin && options.includes("--public-only")), "INVALID_MODE");
  const status = check(host);
  const pin = status.registration === "configured" && status.entries[0]?.configuredVersion;
  const registering = mode === "register";
  requireState(!registering || host === "workbuddy", "WORKBUDDY_ONLY");
  if (!upgrade && status.registration !== "not_found" &&
      (registering || !fixedTools || !status.sessionEligible)) {
    const nextStep = {
      configured:"已配置 SynoFrame，无需重复注册。在当前任务连接或重连已有服务，刷新工具并调用 synoframe_get_capabilities。仅独立 Skill 在工具列表固定且无法刷新时可用 run "+host+" --fixed-tools。",
      disabled:"SynoFrame 已禁用。请用户确认是否启用已有服务，启用后刷新当前任务的工具列表。",
      multiple:"存在多个 SynoFrame 来源。请在宿主中确认要用的提供方，仅连接该项并刷新工具列表。",
      unknown:"无法确认宿主配置。检查宿主 MCP 配置文件的读取权限及格式，或在连接器列表核对现有服务。"
    }[status.registration];
    const protectedProvider = status.registration==="configured" && !status.sessionEligible;
    write({error:protectedProvider?"CHECK_EXISTING_PROVIDER":"CHECK_HOST_"+status.registration,registration:status.registration,
      nextStep:protectedProvider?"已有插件、组合包、自定义服务或超出兼容上限的配置。通过宿主原渠道启动或更新并复核能力，不另启副本。":nextStep});
    process.exitCode=1;
    return;
  }
  const local = {skillVersion,minimumMcpVersion,maximumMcpVersionExclusive,expectedVersion};
  const feed = online ? await getUpdates() : {source:"local",data:null};
  const policy = resolvePolicy(local,feed,running);
  const target = policy.targetVersion;
  requireState(target, "UPDATE_SKILL_REQUIRED");
  // The agent confirms failure through host discovery. A missing serverVersion
  // alone is never proof of an outage. A stale observation cannot install a new
  // entry after an existing provider was removed.
  if (ensure && fixedTools && !pin) throw Error("CONFIG_CHANGED");
  if (persist && pin && compare(pin,policy.minimum)>=0)
    return write({...resumeWorkBuddy(pin),configChanged:false});
  let previous = running;
  if (repair) {
    requireState(pin && compare(pin,maximumMcpVersionExclusive)<0, "CHECK_EXISTING_PROVIDER");
    requireState(policy.status!=="update_skill","UPDATE_SKILL_REQUIRED");
    // Never reload a healthy process into an older saved configuration.
    if (policy.status!=="required") return write({action:"continue",runningVersion:running,
      configChanged:false,configurationMismatch:pin!==running});
    if (compare(pin,policy.minimum)>=0)
      return write({...resumeWorkBuddy(pin),runningVersion:running,configChanged:false});
    requireState(!requested || requested===target, "UPDATE_TARGET_CHANGED");
    // Both versions are below the effective minimum. Upgrade the saved pin,
    // which may differ from the version reported by a long-lived task.
    previous = pin;
  } else if (upgrade) {
    requireState(!online || requested===target, "UPDATE_TARGET_CHANGED");
    requireState(policy.status==="required" || (online && ["normal","important"].includes(policy.status)), "UPGRADE_NOT_APPLICABLE");
  }
  const plan = upgrade ? prepareWorkBuddy(false, previous, target) :
    (registering || persist) ? prepareWorkBuddy(options.includes("--mirror"),pin || undefined,target) : null;
  if (plan) requireState(status.npx, "NPX_REQUIRED");
  requireState(status.sessionNpx, process.platform==="win32" ? "NPX_CLI_MISSING" : "NPX_REQUIRED");
  const cwd = mkdtempSync(join(tmpdir(),"synoframe-session-"));
  const mirror = plan?.mirror ?? options.includes("--mirror");
  const publicOnly = options.includes("--public-only");
  const recheckProvider = () => {
    const latest=check(host);
    requireState(latest.sessionEligible && latest.registration===status.registration &&
      latest.entries[0]?.configuredVersion===status.entries[0]?.configuredVersion,"CONFIG_CHANGED");
  };
  let client, chrome, input;
  try {
    client = stdio(launchConfig(host, mirror, target), cwd, target);
    let info;
    try { info = await client.init(); }
    catch (err) {
      // Retry a terminated helper once during read-only startup, never a
      // request on an established session or a verification failure.
      if (!ensure || err.message!=="MCP_START_FAILED" || !client.stopped) throw err;
      client.close();
      recheckProvider();
      client = stdio(launchConfig(host, mirror, target), cwd, target);
      info = await client.init();
    }
    if (plan) {
      const saved=plan.commit();
      if (saved.registered) return write({...info,connected:false,...saved,configChanged:true,...resumeWorkBuddy(target)});
      return write({...saved,runningVersion:running ?? null});
    }
    if (!session) return write({...info,connected:false});
    if (ensure) recheckProvider();
    input = background ? await taskInput() : createInterface({input:process.stdin,terminal:false});
    const lines = input[Symbol.asyncIterator]();
    const open = async url => {
      if (hostPanel) return openWorkBuddyPanel(url,lines, state=>{
        if (background && state.panelUrl) write({...state, taskInput:input.key,
          instruction:"在当前任务原 SynoFrame 右栏标签打开一次 panelUrl。钱包验证中先等完成，再导航配对。读取八位编号后用 input "+host+" 发送 panelCode，继续查看本任务输出。"});
        else write(state);
      },120000,presentation);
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
    const allowApply = !publicOnly && (background || process.stdin.isTTY === true) &&
      info.tools.includes("synoframe_apply_workspace_config");
    const {spec, run} = await connect(client.call, open, publicOnly, {...info,waitLogin,allowApply, notify:write});
    if (background) input.connected();
    write({connected:!spec.publicOnly, ...(ensure ? {temporary:true,configChanged:false,hostRuntimeVerified:false} : {}),
      ...(spec.publicOnly ? {publicOnly:true,source:spec.source} : {presentation}), serverVersion:info.version, sdk:spec.sdk.version, referenceVersion:spec.sdk.referenceVersion, deployment:spec.deployment,
      revision:spec.revision, codeRevision:spec.codeRevision, tools:info.tools.filter(n => allowed.has(n) &&
        (allowApply || n !== "synoframe_apply_workspace_config") && (!publicOnly ||
        ["synoframe_get_app_spec","synoframe_get_dcapi_docs"].includes(n) ||
        (n==="synoframe_get_prompt_reference" && (!spec.publicOnly || info.publicBlueprint))))});
    for await (const line of lines) {
      if (line.trim() === "exit") break;
      if (!line.trim()) continue;
      try {
        const request = JSON.parse(line.trim());
        const result = await run(request);
        write({name:request.name,result});
      } catch (error) {
        if (!background && !process.stdin.isTTY) throw error;
        write({error:safe(error)});
      }
    }
  } finally {
    input?.close();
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
// Node 20 lacks import.meta.main. macOS may resolve /var to /private/var.
function reportFailure(e) {
  const error=safe(e);
  let nextStep;
  if (["MCP_START_FAILED","MCP_TIMEOUT"].includes(error))
    nextStep="检查宿主运行时和启动日志，核实当前服务是否已经退出。仅对已停止的服务尝试宿主单项重连并复核，勿重复业务请求。";
  if (["ENOTFOUND","EAI_AGAIN","ECONNRESET","ETIMEDOUT"].includes(error))
    nextStep="核实是 npm 下载网络故障且允许使用镜像时，由助手用同一固定版本追加 --mirror 重试一次。";
  if (["NODE_20_REQUIRED","NPX_REQUIRED","NPX_CLI_MISSING"].includes(error))
    nextStep="优先查找宿主提供的 Node.js 20+ 与 npm，或通过原渠道启用兼容的托管连接器。";
  if (["CONFIG_CHANGED","UPDATE_TARGET_CHANGED"].includes(error))
    nextStep="重新发现服务并检查版本和来源，保留最新配置，不重复注册或覆盖。";
  if (["VERSION_MISMATCH","INLINE_WORKSPACE","UPDATE_SKILL_REQUIRED"].includes(error))
    nextStep="按原渠道核实并更新兼容的 Skill 或连接器，复查能力后再开工作台，不降级或打开聊天卡片。";
  write({error,nextStep});
  process.exitCode=1;
}
if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === file))
  main(process.argv.slice(2)).catch(reportFailure);
