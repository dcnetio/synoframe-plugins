// Dependency-free, session-scoped MCP client for a standalone Skill. Node 20+.
// Input is one JSON tool call per line. No HTTP RPC endpoint or stored session.
import { standaloneServer, compare, stable, getUpdates, resolvePolicy } from "./update-policy.mjs";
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

export const skillVersion = "0.3.23";
export const minimumMcpVersion = "0.3.21";
export const maximumMcpVersionExclusive = "0.4.0";
// Pin only the MCP that this helper installs. Existing providers use the range.
const pkg = "@dcnetio/synoframe-mcp@0.3.23";
export const expectedVersion = pkg.split("@").at(-1);
const origin = "https://synoframe.com";
const file = fileURLToPath(import.meta.url);
export function inWorkBuddyConnector() {
  const root = join(dirname(file),"../../..");
  return existsSync(join(root,"connector-meta.json")) && existsSync(join(root,"mcp.json"));
}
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
function prepareWorkBuddy(mirror, previousPin, target = expectedVersion, server = standaloneServer) {
  const upgrading = previousPin !== undefined;
  const root = join(homedir(), ".workbuddy");
  const path = join(root, "mcp.json");
  const eligible = () => {
    const result = check("workbuddy");
    if (!upgrading) return result.registration === "not_found";
    return result.registration === "configured" && result.preferredSource === "service" &&
      result.preferredServer === server && result.entries[0]?.configuredVersion === previousPin &&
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
    const item = config.mcpServers[server];
    const previous = workBuddyPin(item);
    requireState(previous?.pin === previousPin, "CONFIG_CHANGED");
    mirror = previous.mirror;
    item.args[item.args.length-1] = "@dcnetio/synoframe-mcp@" + target;
    item.env = {...item.env, SYNOFRAME_HOST:"workbuddy"};
  } else config.mcpServers[server] = launchConfig("workbuddy", mirror, target);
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

// Account preflight and the page operation are serialized. Give the MCP
// enough time to return its own result, including slow configuration writes.
export function requestTimeoutMs(method, params) {
  if (method==="initialize") return 210000;
  if (method!=="tools/call") return 45000;
  switch (params?.name) {
    case "synoframe_get_workspace_config": case "synoframe_plan_workspace_config":
    case "synoframe_apply_workspace_config": return 135000; // 30s + 90s + transport
    case "synoframe_list_apps": return params.arguments?.handoff==="wait" ? 80000 : 45000;
    case "synoframe_get_app": case "synoframe_get_sync_status": case "synoframe_generate": return 75000;
    default: return 45000;
  }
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
  let legacyMediaSchema = false, onRecharge;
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
    if (reply?.method === "notifications/message" && reply.params?.logger === "synoframe.workspace" &&
        reply.params.data?.event === "generation_recharge") {
      onRecharge?.(reply.params.data.watchKey);
      return;
    }
    if (!pending || reply?.id !== pending.id) return;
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
        timer = setTimeout(() => reject(new Error("MCP_TIMEOUT")), requestTimeoutMs(method,params));
        send(method, params, id);
      });
    } finally { clearTimeout(timer); pending = undefined; }
  }
  return {
    get stopped() { return ended; },
    setRechargeHandler(handler) { onRecharge = handler; },
    async init() {
      const info = await request("initialize", {protocolVersion:"2025-06-18", capabilities:{},
        clientInfo:{ name:config.env.SYNOFRAME_HOST, version:"1" }});
      requireState(info?.serverInfo?.name === "synoframe-local-mcp" && info.serverInfo.version === target, "VERSION_MISMATCH");
      send("notifications/initialized", {});
      const {tools} = await request("tools/list", {});
      const names = tools.map(t => t.name);
      const mediaProps = tools.find(t => t.name === "synoframe_generate")?.inputSchema?.properties;
      legacyMediaSchema = !!mediaProps && !mediaProps.manualSkill;
      for (const name of ["get_capabilities","open_widget","get_app_spec","get_dcapi_docs"])
        requireState(names.includes("synoframe_" + name), "MISSING_" + name);
      const caps = await this.call("synoframe_get_capabilities", {});
      requireState(caps.serverVersion === target, "VERSION_MISMATCH");
      if (["workbuddy","codex","dsh"].includes(config.env.SYNOFRAME_HOST)) {
        const open = tools.find(t => t.name === "synoframe_open_widget");
        requireState(caps.workspace?.presentation === "browser" && !caps.workspace.resourceUri &&
          !open._meta?.ui?.resourceUri && !open._meta?.["ui/resourceUri"] &&
          !open.inputSchema?.properties?.presentation?.enum?.includes("widget"), "INLINE_WORKSPACE");
      }
      return {version:info.serverInfo.version, tools:names, publicReference:caps.publicReference === true, publicBlueprint:caps.publicBlueprint === true, connectionRecovery:caps.connectionRecovery === true};
    },
    async call(name, args) {
      if (name === "synoframe_generate" && legacyMediaSchema) {
        // The helper already verified the selection. Older schemas reject unknown keys.
        const {manualSkill, ...legacy} = args;
        args = legacy;
      }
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
<strong>SynoFrame</strong><h1>本机 MCP 已启动 · 工作台待连接</h1>
<div id="label">工作台标签<output id="code"></output></div>
<p id="message" role="status">请保留此页。若助手无法读取标签，请在原对话回复「工作台标签」和上方编号。不要发送登录验证码。</p>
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
  document.querySelector("h1").textContent="工作台还没连上原对话";
  document.querySelector("#message").textContent="请回到原对话说「继续连接 SynoFrame」。助手会重新检查连接，无需发送页面编号。";
  document.querySelector("#label").hidden=true;
}
check().catch(failed);
</script></html>`;

const panelScriptHash = createHash("sha256").update(panelPage.split("<script>")[1].split("</script>")[0]).digest("base64");

export function browserMode(host, options) {
  const external = options.includes("--system-browser");
  const headless = options.includes("--public-only");
  requireState([external,headless,options.includes("--host-panel")].filter(Boolean).length <= 1,"INVALID_MODE");
  if (headless) return "headless";
  if (external) return "system-browser";
  return host==="workbuddy" ? "workbuddy-panel" : "host-panel";
}

// Only the live selection page is safe to show. Never strip an invitation.
export function manualPanelGuide(host, panelUrl) {
  const action = host==="workbuddy" ? "在 WorkBuddy 选择「打开右侧面板 → 打开浏览器」" :
    host==="codex" ? "打开 Codex 当前对话的内置浏览器" :
    host==="dsh-desktop" ? "打开 DSH 右侧栏的浏览器" :
    host==="dsh-web" ? "打开 DSH 当前任务可用的浏览器" : "手动打开当前任务的内置浏览器";
  const port = typeof panelUrl==="string" && /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/$/.exec(panelUrl)?.[1];
  if (!port || Number(port)>65535)
    return {key:"panel",message:"当前没有可用的本机工作台地址。我会先检查原任务的 MCP 和连接状态。已有页面请保留，暂时不用登录。"};
  return {key:"panel",message:"本机 MCP 已启动，工作台待连接，账号未核实。请"+action+
    "，在地址栏粘贴本次工作台地址 ["+panelUrl+"]("+panelUrl+")。"+
    (host==="workbuddy" ? "请保留页面，我会先核对工作台标签。" : "若我无法读取页面，请在原对话回复「工作台标签」和页面上的八位编号。")+"不要发送登录验证码。"};
}

export async function openWorkBuddyPanel(url, lines, notify=write, timeout=120000, waiting="workbuddy-panel", host=waiting==="workbuddy-panel" ? "workbuddy" : undefined) {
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
    const panelUrl="http://"+address+"/";
    notify({waiting,panelUrl,connected:false,manualFallback:manualPanelGuide(host,panelUrl),
      chatGuide:{key:"panel_start",message:"本机 MCP 已启动，工作台待连接，账号未核实。正在准备右侧工作台。"},
      ifPanelUnavailable:host==="workbuddy" ? "先恢复本任务内置浏览器工具，仅在用户明确选择手动配对时转述 manualFallback.message，不要重装 MCP。" : "仅当工作台打不开时立即在聊天转述 manualFallback.message，不等配对超时。只允许使用当前页面的工作台标签，不接受登录验证码。",
      instruction:"用当前任务右栏直接打开本机 panelUrl 一次，无需预开官网或先登录。钱包验证中先等完成，再导航配对，不要一直停留在公开登录页。读取该页八位编号并通过本进程标准输入发送 JSON 字段 panelCode。"});
    const deadline = new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("PANEL_TIMEOUT")),timeout);});
    for (;;) {
      const line = await Promise.race([lines.next(),deadline]);
      requireState(!line.done && line.value!=="exit","PANEL_INPUT_REQUIRED");
      let code;
      try { code=JSON.parse(line.value.trim())?.panelCode; } catch {}
      requireState(typeof code==="string" && /^[a-f0-9]{8}$/.test(code),"PANEL_INPUT_REQUIRED");
      const entry = pending.get(code);
      if (!entry || Date.now()-entry.last>10000) {
        notify({waiting,error:"PANEL_CODE_NOT_FOUND",connected:false,
          nextStep:"重新核对本次工作台标签并送回本进程，不要尝试猜测编号。",
          chatGuide:{key:"pairing",message:"工作台还没连上当前对话。请保留原页面，我会重新检查连接，无需发送编号。"}});
        continue;
      }
      selected=entry.tab;
      // A closed tab cannot collect the invitation. Never transfer its
      // selection to another tab or extend the original pairing deadline.
      let staleTimer;
      try {
        await Promise.race([delivered,deadline,new Promise(resolve=>{staleTimer=setTimeout(resolve,10000);})]);
      } finally { clearTimeout(staleTimer); }
      if (selected==="consumed") return;
      selected=undefined;
      pending.delete(code);
      notify({waiting,panelUrl,connected:false,error:"PANEL_TAB_LOST",manualFallback:manualPanelGuide(host,panelUrl),
        chatGuide:{key:"pairing",message:"刚才选择的标签没有响应。请保留当前工作台，我会重新核对右栏标签，无需重新登录。"},
        nextStep:"在本次配对页重新读取工作台标签，明确选择当前标签。请勿复用之前的编号。"});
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
  if (["invitation_unclaimed","invitation_expired","handshake_pending","reconnecting","waiting_for_renderer","expired"].includes(data?.connectionState))
    error.connectionState = data.connectionState;
  if (data?.operationStarted===false) error.operationStarted=false;
  return error;
}

function validInvitationURL(browserUrl) {
  return typeof browserUrl === "string" && /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/#[a-f0-9]{48}$/.test(browserUrl) &&
    Number(browserUrl.split(":")[2].split("/")[0]) <= 65535;
}

// Older managed providers expose only a private invitation. Relay it from
// private stdin to one selected tab. No MCP child, configuration or file.
async function relayInvitation(host) {
  let raw="";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw+=chunk;
    requireState(raw.length<=512,"INVALID_INVITATION");
  }
  const {browserUrl,invitationExpiresAt}=JSON.parse(raw) ?? {};
  requireState(validInvitationURL(browserUrl) && Number.isSafeInteger(invitationExpiresAt),"INVALID_INVITATION");
  const timeout=Math.min(120000,invitationExpiresAt-Date.now());
  requireState(timeout>0,"INVITATION_EXPIRED");
  const input=await taskInput();
  try {
    await openWorkBuddyPanel(browserUrl,input,state=>write({...state,relay:true,taskInput:input.key,
      instruction:"只接续原托管服务的邀请。用 input "+host+" 送回当前工作台标签 panelCode。交付后用原 MCP、原会话和 requirePage=true 复查。"}),
      timeout,host==="workbuddy"?"workbuddy-panel":"host-panel",host);
    write({delivered:true,connected:false,nextStep:"已转交原邀请。请用原 MCP 和原会话核实连接。"});
  } finally { input.close(); }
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
    validInvitationURL(browserUrl), "INVALID_INVITATION");
  const openInvitation = async () => {
    try { await open(browserUrl); } catch (error) {
      if (["PANEL_TIMEOUT","PANEL_INPUT_REQUIRED"].includes(error.message)) throw error;
      if (error.syscall==="listen") throw Error("PANEL_UNAVAILABLE");
      throw new Error("BROWSER_UNAVAILABLE");
    }
  };
  await openInvitation();
  const invoke = async (name, args = {}) => {
    const read = async () => {
      const data = await call(name, {...args, sessionId,
        ...(name==="synoframe_get_app_spec" && options?.connectionRecovery ? {requirePage:true} : {})});
      if (data?.publicOnly || data?.connected===false ||
          (name==="synoframe_get_app_spec" && options?.connectionRecovery && data?.connected!==true))
        throw connectionError({...data,code:"PAGE_NOT_CONNECTED",message:"尚未核实原工作台连接，请保留当前右栏。"});
      return data;
    };
    let result = await read();
    // The page checks generation-revision.json with a short timeout. A
    // transient miss is distinct from an actual revision mismatch.
    if (name==="synoframe_get_app_spec" || name==="synoframe_get_dcapi_docs") {
      const revision = spec?.revision ?? result?.revision;
      for (const ms of [500,1500]) {
        if (result?.deployment!=="unverified" || result.markerRetryExhausted===true ||
            !revision || result.revision!==revision) break;
        await (options?.sleep ?? delay)(ms);
        result=await read();
      }
      if (revision && result?.revision!==revision) throw Error("SPEC_CHANGED");
      if (result?.deployment==="unverified") throw Error("SPEC_NOT_CURRENT");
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
          chatGuide:{key:"pairing",message:"工作台还没和这次对话配对。我会在原面板重新连接一次，无需重复登录。"},
          nextStep:"在同一右栏标签完成本次配对。钱包验证中先等其完成，再打开配对页，不要停在公开登录页。"});
        await openInvitation();
        continue;
      }
      if (!progress && deadline - now() <= 45000) {
        options?.notify?.({waiting:"workspace", connected:false,chatGuide:{key:"connection",message:"工作台连接还在建立，请保留当前页面，暂时不用重新登录。"}});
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
  loginRequired:true, loginScope:"development",
  loginMessage:"工作台已连接，账号尚未登录。请先登录 SynoFrame。在右侧工作台点「登录 / 注册」，没有账号请先注册。登录后核对账号，点「确认登录并继续」，我核实后会继续处理当前任务。",
};
const confirmHint = "工作台已连接，账号已登录，待确认。请在 SynoFrame 工作台核对账号并点击「确认登录并继续」，我核实后会继续处理当前任务。";
// Resolve a single next step before exposing records or using a prior plan.
// Older providers can advertise a ready handoff without workspace confirmation.
function accountProblem(s) {
  if (s.accountChanged) return "ACCOUNT_CHANGED";
  if (s.loginCancelled) return "LOGIN_CANCELLED";
  if (s.loginWatchStopped==="timeout") return "LOGIN_TIMEOUT";
  if (s.loginWatchStopped==="disconnected") return "LOGIN_DISCONNECTED";
  if (s.specState && s.specState!=="current" && s.loginIssue==="workspace_update_required") return "SPEC_NOT_CURRENT";
  if (s.loginIssue) return ["dc_init_failed","wallet_unreachable","database_unavailable","workspace_update_required"].includes(s.loginIssue)
    ? s.loginIssue : "LOGIN_UNKNOWN";
  if (s.appListState==="incomplete") return "LIST_INCOMPLETE";
  if (s.handoffDeferred || s.loginWatchStopped || s.handoffState==="paused") return "LOGIN_PAUSED";
  if (s.specState && s.specState!=="current") return "SPEC_NOT_CURRENT";
  if (s.loginInProgress) return "LOGIN_IN_PROGRESS";
  if (s.workspaceLoading || s.loginState==="restoring") return "WORKSPACE_LOADING";
  if (s.loginState==="signed_out") return "LOGIN_REQUIRED";
  if (s.loginState!=="signed_in") return "LOGIN_UNKNOWN";
  if (s.loginConfirmed===undefined) return "WORKSPACE_UPDATE_REQUIRED";
  if (s.appListState==="loading") return "LIST_LOADING";
  if (s.loginConfirmationRequired || s.appListState==="confirmation_required") return "LOGIN_CONFIRMATION_REQUIRED";
  if (s.handoffState==="blocked" || s.handoffState==="waiting" || s.appListState!=="ready" || s.appsAvailable===false) return "ACCOUNT_NOT_READY";
  return s.loginConfirmed===true ? null : "LOGIN_CONFIRMATION_REQUIRED";
}

function timeoutGuide(state) {
  let action="请保留原工作台，回到原对话说「继续」，我会重新核对当前状态。";
  if (state.loginInProgress) action="请在钱包窗口完成验证，再回到原对话说「继续」。无需重新打开钱包。";
  else if (!state.workspaceLoading && !state.loginIssue && (!state.specState || state.specState==="current")) {
    if (state.loginState==="signed_out")
      action="请在原工作台点「登录 / 注册」。完成登录和账号确认后，回到原对话说「继续」。";
    if (state.loginState==="signed_in") {
      if (state.loginConfirmed===false && (state.appListState==="confirmation_required" || (state.loginConfirmationRequired && (!state.appListState || state.appListState==="ready"))))
        action="你已登录。请在原工作台核对账号，点「确认登录并继续」，再回到原对话说「继续」。";
      else if (state.loginConfirmed===true && state.appListState==="ready" && !state.loginConfirmationRequired)
        action="已收到账号确认。请在原对话说「继续」，我会重新核对工作台和任务状态。";
      else action="你已登录。请保留原工作台，在原对话说「继续」，我会检查账号确认和数据加载状态。";
    }
  }
  return {key:"login_timeout",message:"等待已超时，任务已暂停。"+action};
}

function stoppedAccount(state,code) {
  const {generationId,generationState,localDraftOption,loginSkipped,loginMessage,loginRequired,loginConfirmationRequired,loginConfirmed,loginScope,canStageApp,configurationHint,listHint,chatGuide,nextStep,...rest}=state;
  const guide=code==="LOGIN_TIMEOUT" ? timeoutGuide(state)
    : code==="LOGIN_CANCELLED" && state.loginState==="signed_in"
      ? {key:"cancelled",message:"上次登录等待已取消，当前账号已登录。请在原对话说「继续」，我会先核对账号和任务。"}
      : helperGuide(code);
  const paused=["ACCOUNT_CHANGED","LOGIN_TIMEOUT","LOGIN_CANCELLED","LOGIN_PAUSED","LOGIN_DISCONNECTED"].includes(code);
  const waiting=["LOGIN_REQUIRED","LOGIN_CONFIRMATION_REQUIRED","WORKSPACE_LOADING","LIST_LOADING","LOGIN_IN_PROGRESS"].includes(code);
  return {...rest,apps:[],currentAppId:null,appsAvailable:false,hasMore:false,
    handoffState:paused?"paused":waiting?"waiting":"blocked",
    loginConfirmed:code==="LOGIN_TIMEOUT" && state.loginState==="signed_in" && loginConfirmed===true &&
      state.appListState==="ready" && !loginConfirmationRequired && !state.loginIssue && !state.workspaceLoading &&
      (!state.specState || state.specState==="current"),
    ...(code==="LOGIN_REQUIRED" ? loginHint : {}),
    ...(code==="LOGIN_CONFIRMATION_REQUIRED" ? {loginMessage:confirmHint,loginConfirmationRequired:true} : {}),
    ...(code==="WORKSPACE_UPDATE_REQUIRED" ? {loginIssue:"workspace_update_required"} : {}),
    ...(code==="ACCOUNT_CHANGED" ? {accountChanged:true} : {}),
    chatGuide:guide,nextStep:guide.message};
}

const rechargeGuide = {key:"generation_recharge", message:"当前账号启点余额不足，右侧浏览器已打开「启点订阅」，默认显示「月度版」。也可切换到「年度版」或「购买启点」。到账后请回到原表单核对参数并手动提交。"};

export function taskClient(invoke, spec, publicOnly = false, {publicBlueprint = false, waitLogin = false, background = false, allowApply = false, notify = write, sleep = delay, now = Date.now} = {}) {
  let firstAccountRead = true, lastEpoch, recheckAccount = false, retriedDC = false;
  const configs = new Map();
  // Interactive conversations may apply only the last preview in this process.
  // Consume it before I/O, including on connection failure or an account change.
  let pending;
  async function configuration(name,args) {
    const applying=name==="synoframe_apply_workspace_config";
    const timer=setTimeout(()=>notify({waiting:"workspace_config",chatGuide:{
      key:"config_wait",message:applying ? "正在等待工作台返回配置结果。请保留原页面，不要重复提交。"
        : "工作台还在核对配置，请保留原页面。目前没有提交更改。"}}),30000);
    try {
      return await invoke(name,args);
    } catch(error) {
      if (applying && error.operationStarted!==false &&
          /^(MCP_TIMEOUT|MCP_START_FAILED|PAGE_NOT_CONNECTED|INVALID_RESULT|RPC_ERROR_\S+|ECONNRESET|EPIPE)\b/.test(error.message))
        throw Error("CONFIG_OUTCOME_UNKNOWN");
      throw error;
    } finally { clearTimeout(timer); }
  }
  // The background helper owns a single stdio channel. Only check the active
  // form while idle, and finish any in-flight read before the next command.
  let watch, reading;
  function stopWatching() {
    clearTimeout(watch?.timer);
    watch=undefined;
  }
  function reportSelection(current, state) {
    if (!current.waiting || state.generationState !== "editing") return;
    current.waiting = false;
    notify({generationState:"editing",chatGuide:{key:"generation_ready",message:"右侧已填好本次需求，请调整参数、核对费用后手动发送。"}});
  }
  function observeForm(generationId, epoch, watchKey, until=now()+120000, waiting=false) {
    const current = watch = {generationId, epoch, until, watchKey, check, waiting};
    // Interactive clients check explicitly. Bind those reads to the receipt
    // too, but leave polling and notification handling to background clients.
    if (!background) return;
    function schedule() {
      current.timer=setTimeout(check,3000);
      current.timer.unref?.();
    }
    async function tick() {
      try {
        do {
          current.wake=false;
          const state = await invoke("synoframe_list_apps",{});
          if (watch !== current || accountProblem(state) || !liveForm(current,state)) return;
          if (state.generationState === "recharge") {
            notify({generationState:"recharge",chatGuide:rechargeGuide});
            return;
          }
          if (!["selecting_model","editing"].includes(state.generationState)) return;
          reportSelection(current, state);
          // Coalesce notifications received during the read into one fresh check.
        } while (current.wake);
        schedule();
      } catch { /* Interrupted reads never reopen a session or replay a request. */ }
      finally {
        if (watch === current && !current.timer) stopWatching();
      }
    }
    function check() {
      if (watch !== current) return;
      if (now() >= current.until) return stopWatching();
      if (!current.timer) {
        current.wake=true;
        return;
      }
      clearTimeout(current.timer);
      current.timer=undefined;
      reading=tick();
    }
    schedule();
  }
  // A notification is only a wake-up. Never display its text or trust it as payment state.
  function onRecharge(watchKey) {
    if (background && typeof watchKey === "string" && watchKey && watchKey === watch?.watchKey) watch.check();
  }
  // A status read pauses the single transport. Resume only the same live
  // draft, with the original deadline, after the foreground read completes.
  function sameForm(previous, state) {
    return previous && state.connected === true && previous.generationId === state.generationId &&
      previous.epoch === state.accountEpoch && previous.watchKey === state.watchKey;
  }
  function liveForm(previous, state) {
    return sameForm(previous, state) && now() < previous.until;
  }
  function resumeForm(previous, state) {
    if (liveForm(previous, state) && ["selecting_model","editing"].includes(state.generationState)) {
      reportSelection(previous, state);
      observeForm(previous.generationId, previous.epoch, previous.watchKey, previous.until, previous.waiting);
    }
  }
  // A public reference read temporarily owns stdio. Recheck the receipt
  // immediately afterwards, including any notification missed during the read.
  // Interactive clients defer verification to their next explicit status read.
  function resumeAfterReference(previous) {
    if (!previous || now() >= previous.until) return;
    observeForm(previous.generationId, previous.epoch, previous.watchKey, previous.until, previous.waiting);
    if (background) watch.check();
  }
  async function run(request) {
    const previous = watch;
    stopWatching();
    if (reading) await reading;
    try { return await execute(request,previous); }
    catch (error) {
      pending = undefined;
      configs.clear();
      throw error;
    }
  }
  async function execute({name, arguments:args = {}}, previous) {
    requireState(allowed.has(name) && object(args) && !("sessionId" in args), "INVALID_OR_UNSUPPORTED_CALL");
    // A panel diagnostic must not claim the first development wait. This
    // flag is consumed locally and is never sent to a registered MCP server.
    if ("checkOnly" in args) {
      requireState(name==="synoframe_list_apps" && args.checkOnly===true && Object.keys(args).length===1,"INVALID_HANDOFF");
      requireState(!publicOnly, "PUBLIC_ONLY");
      pending=undefined;
      const state=await invoke(name,{});
      const changed=recheckAccount || (lastEpoch!==undefined && lastEpoch!==state.accountEpoch);
      const problem=accountProblem(state) || (state.connected!==true ? "PAGE_NOT_CONNECTED" : changed ? "ACCOUNT_CHANGED" : null);
      if (problem) configs.clear();
      else if (liveForm(previous, state)) {
        if (state.generationState === "recharge") notify({generationState:"recharge",chatGuide:rechargeGuide});
        else resumeForm(previous, state);
      }
      return {checkOnly:true, connected:state.connected===true,
        loginState:state.loginState, appListState:state.appListState,
        loginConfirmed:state.loginConfirmed===true, ready:!problem,
        ...(problem && {issue:problem})};
    }
    // resumeLogin is local to the background helper. A user-initiated
    // continuation may wait again, never retry the previous business tool.
    const resume = args.resumeLogin === true;
    if ("resumeLogin" in args) {
      requireState(background && name==="synoframe_list_apps" && resume && Object.keys(args).length===1,"INVALID_HANDOFF");
      configs.clear();
    }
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
      // Only this explicit read may wait for the original bridge to reconnect.
      // Never wrap a business call, account handoff or write in this retry.
      const deadline = now() + 30000;
      let waiting = false;
      for (;;) {
        try {
          const current = await invoke(name, {});
          requireState(current.deployment === spec.deployment && current.revision === spec.revision, "SPEC_CHANGED");
          if (waiting) notify({connected:true,chatGuide:{key:"recovered",message:"原工作台已重新连接。我会核对账号、应用和上次操作结果后再继续。"}});
          if (!waiting) resumeAfterReference(previous);
          return current;
        } catch (error) {
          if (publicOnly || error.connectionState!=="reconnecting" || !/^PAGE_NOT_CONNECTED\b/.test(error.message) ||
              now()>=deadline) throw error;
          configs.clear();
          if (!waiting) notify({waiting:"reconnecting",connected:false,chatGuide:helperGuide("PAGE_NOT_CONNECTED")});
          waiting=true;
          await sleep(Math.min(2000,deadline-now()));
          if (now()>=deadline) throw error;
        }
      }
    }
    if (name === "synoframe_get_dcapi_docs") {
      const docs = await invoke(name, {...args,expectedRevision:spec.revision});
      requireState(docs.revision === spec.revision && docs.deployment === spec.deployment, "SPEC_CHANGED");
      resumeAfterReference(previous);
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
      resumeAfterReference(previous);
      return data;
    }
    requireState(!publicOnly, "PUBLIC_ONLY");
    // Reject implicit creation before reading the account or starting a login wait.
    if (name === "synoframe_generate") {
      requireState(args.manualSkill === true, "MANUAL_SKILL_REQUIRED");
      requireState(["image","video","music"].includes(args.capability) &&
        typeof args.prompt === "string" && args.prompt.trim() && args.prompt.length <= 20000 &&
        (args.parameters === undefined || object(args.parameters)) &&
        Object.keys(args).every(key => ["manualSkill","capability","prompt","parameters"].includes(key)), "INVALID_PREFILL");
    }
    const {appId} = args;
    if (name === "synoframe_check_app_id") {
      requireState(typeof appId === "string" && /^[a-z0-9]{1,30}$/.test(appId), "INVALID_APP_ID");
      requireState(spec.createApp?.checkAppId === name, "UPDATE_WORKSPACE_FOR_APP_ID_LOOKUP");
      const result = await invoke(name,{appId});
      requireState(result?.appId === appId && ["available","taken","unknown"].includes(result.status) &&
        result.reserved === false, "APP_LOOKUP_FAILED");
      resumeAfterReference(previous);
      return result;
    }
    // A piped batch has no next terminal turn. Wait only for the initial
    // sign-in. A later logout must never resume a plan under another account.
    const handoff = name === "synoframe_list_apps" ? args.handoff : undefined;
    requireState(handoff === undefined || handoff === "prompt" || handoff === "wait", "INVALID_HANDOFF");
    const canWait = resume || (!handoff && firstAccountRead && (waitLogin || (background && name==="synoframe_list_apps")));
    firstAccountRead = false;
    const started = now(), until = started + (canWait ? 120000 : 30000);
    let lastNotice = started;
    let state, prompted, sawAccount = false, slowNotice = false;
    do {
      state = await invoke("synoframe_list_apps", handoff ? {handoff} : {});
      if (accountProblem(state)) {
        configs.clear();
        if (applying) throw Error("ACCOUNT_NOT_READY: 重新核对登录状态、应用和配置后再预演。");
      }
      if (state.loginState==="unavailable" && state.loginIssue==="dc_init_failed" && !retriedDC && !state.loginCancelled && !state.accountChanged && !state.handoffDeferred) {
        retriedDC = true;
        state = await invoke("synoframe_list_apps",{retryConnection:true});
      }
      if (state.loginState === "signed_in" && !state.workspaceLoading && (!state.specState || state.specState==="current")) {
        const epoch = state.accountEpoch;
        if (lastEpoch !== undefined && lastEpoch !== epoch) {
          configs.clear();
          recheckAccount = true;
        }
        lastEpoch = epoch;
      }
      const problem=accountProblem(state);
      if (handoff || !["LOGIN_REQUIRED","LOGIN_CONFIRMATION_REQUIRED","LOGIN_IN_PROGRESS","LIST_LOADING","WORKSPACE_LOADING",null].includes(problem)) break;
      if (state.accountChanged || (canWait && sawAccount && (state.loginState !== "signed_in" || recheckAccount))) {
        state = {...state,accountChanged:true,handoffState:"paused"};
        break;
      }
      if (state.loginState === "signed_in") sawAccount = true;
      if (canWait && now()>=until) {
        state={...state,handoffState:"paused",loginWatchStopped:"timeout"};
        break;
      }
      if (canWait && (problem==="LOGIN_IN_PROGRESS" || problem==="LIST_LOADING") && prompted !== problem) {
        prompted=problem;
        lastNotice=now();
        notify({waiting:"workspace_account",chatGuide:helperGuide(problem)});
      }
      if (canWait && (problem==="LOGIN_REQUIRED" || problem==="LOGIN_CONFIRMATION_REQUIRED")) {
        if (prompted !== problem) {
          const hint = problem==="LOGIN_CONFIRMATION_REQUIRED" ? {loginMessage:confirmHint} : loginHint;
          notify({waiting:"sign_in_in_workspace", timeoutSeconds:Math.ceil((until-now())/1000), pollIntervalSeconds:2, ...hint,
            chatGuide:helperGuide(problem)});
          prompted = problem;
          lastNotice = now();
        }
      } else if (!["LOGIN_IN_PROGRESS","WORKSPACE_LOADING","LIST_LOADING"].includes(problem)) break;
      if (canWait && !slowNotice && now()-lastNotice >= 30000) {
        slowNotice=true;
        const message=problem==="LOGIN_CONFIRMATION_REQUIRED" ? confirmHint
          : state.loginInProgress ? "钱包验证还在进行，请在钱包窗口完成验证，验证码只填在验证页面。"
          : state.loginState==="signed_out" ? "我还在等待工作台确认。若登录窗口没有出现，可展开「微信、手机号、账号密码等登录方式」选择入口。"
          : "数据加载中，请保留当前页面，不用重复登录。";
        notify({waiting:"workspace_account",chatGuide:{key:"waiting_login",message}});
      }
      await sleep(Math.min(canWait ? 2000 : 1000, Math.max(0,until-now())));
      if (canWait && now() >= until) state = {...state,handoffState:"paused",loginWatchStopped:"timeout"};
    } while (now() < until);
    const code = recheckAccount && state.loginState==="signed_in" ? "ACCOUNT_CHANGED" : accountProblem(state);
    if (code) {
      configs.clear();
      if (name !== "synoframe_list_apps") {
        const label=code==="WORKSPACE_UPDATE_REQUIRED" ? "WORKSPACE_UPDATE_REQUIRED"
          : code==="LOGIN_REQUIRED" ? "LOGIN_REQUIRED signed_out" : code;
        throw Error(label+": "+helperGuide(code).message);
      }
      if (code==="ACCOUNT_CHANGED") recheckAccount=false;
      return stoppedAccount(state,code);
    }
    if (name === "synoframe_list_apps") {
      // A raw MCP list may include a recharge guide on every read. Only this
      // client knows which prefill it confirmed and whether it already notified.
      if (state.chatGuide?.key === "generation_recharge") {
        state = {...state};
        delete state.chatGuide;
      }
      if (!handoff && !resume && liveForm(previous, state)) {
        if (state.generationState === "recharge") return {...state,chatGuide:rechargeGuide};
        resumeForm(previous, state);
      }
      if (canWait && (prompted || slowNotice)) {
        return {...state,chatGuide:{key:"ready",message:"工作台已就绪，账号已确认。现在继续处理刚才的任务。"}};
      }
      return state;
    }
    if (name === "synoframe_generate") {
      // A duplicate command should not end the original watch or extend its deadline.
      if (sameForm(previous, state) && ["selecting_model","editing","recharge"].includes(state.generationState)) {
        resumeForm(previous, state);
        if (now() < previous.until && state.generationState === "recharge") {
          notify({generationState:"recharge",chatGuide:rechargeGuide});
        }
        throw Error("GENERATION_FORM_ACTIVE");
      }
      const result = await invoke(name, args);
      const label={image:"图片",video:"视频",music:"音乐"}[args.capability];
      if (result.status === "waiting_for_model") {
        requireState(result.requiresUserSubmission === true && typeof result.generationId === "string" &&
          result.generationId.trim(), "PREFILL_UNCONFIRMED");
        observeForm(result.generationId,state.accountEpoch,state.watchKey,now()+120000,true);
        return {...result,chatGuide:{key:"model_selection",message:"请在右侧「skill模型配置」选择"+label+"模型。保存后会自动进入生成页并填入本次需求，请核对参数和费用后手动发送。"}};
      }
      requireState(result.status === "ready_for_user_submission" && result.requiresUserSubmission === true &&
        typeof result.model==="string" && result.model.trim(), "PREFILL_UNCONFIRMED");
      if (typeof result.generationId === "string" && result.generationId.trim())
        observeForm(result.generationId,state.accountEpoch,state.watchKey);
      return {...result,chatGuide:{key:"generation_ready",message:"右侧已打开"+label+"生成服务，提示词已填好。请在右侧浏览器调整参数、核对费用后点击发送。"}};
    }
    const matches = Array.isArray(state.apps) ? state.apps.filter(a => a?.appId === appId) : [];
    if (matches.length===0 && state.hasMore===true) throw Error("APP_LIST_PARTIAL");
    requireState(matches.length === 1 && matches[0]._id, "APP_NOT_VERIFIED");
    const expectedRecordId = matches[0]._id;
    if (name === "synoframe_get_app" || name === "synoframe_get_sync_status") return invoke(name, {appId});
    const identity = {appId, expectedRecordId, expectedRevision:spec.revision};
    if (applying) {
      requireState(prior.recordId === expectedRecordId && prior.epoch === state.accountEpoch &&
        prior.expiresAt > Date.now(), "FRESH_PREVIEW_REQUIRED");
      const result = await configuration(name, {...identity,planId:prior.planId,confirmed:true});
      requireState(result?.appId === appId && result.recordId === expectedRecordId &&
        result.revision === spec.revision && result.action === prior.action && result.published === false &&
        result.feedback?.state, "CONFIG_NOT_VERIFIED");
      return result;
    }
    if (name === "synoframe_get_workspace_config") {
      configs.delete(appId);
      const result = await configuration(name, {...args,...identity});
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
    const result = await configuration(name, {...args,...identity, expectedEditingHash:before.editingHash, expectedCid:before.remoteRevision});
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
  return { spec, run, stopWatching, onRecharge };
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

// Public reference lookup uses one immutable release snapshot even while the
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
    nextStep:"仅作公开查询。必须登录并确认后才能开发。按已核验的规范和 guide/types 实现实际 DCAPI 调用。需要完整声明时用 development-page DOCUMENT OFFSET REVISION，沿用本结果的 revision 和索引或 nextOffset。页面配对无需登录，仍需单独恢复并核实。账号及配置未知时显示待配置状态，不能用本地模拟替代云端能力或报告已实测。蓝图仅作参考。"};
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
  if(mode==="relay") {
    requireState(supportedHost && !options.length,"INVALID_MODE");
    return relayInvitation(host);
  }
  if(mode==="input") {
    requireState(supportedHost && !options.length,"INVALID_MODE");
    return sendTaskInput();
  }
  const repair = mode === "repair";
  const ensure = mode === "ensure";
  // The bundled connector has its own managed service. Its profile need
  // not appear in the user's standalone mcp.json.
  if (inWorkBuddyConnector())
    return write({action:"host_recovery",runtimeVerified:false,
      chatGuide:{key:"provider_managed",message:"当前使用 WorkBuddy 托管连接器。我会先检查原连接器是否已启用并核实运行版本，请保留工作台页面。"},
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
    const {chatGuide,preferredServer,preferredSource,panel}=check(host,"--workspace","--unavailable");
    write({error:protectedProvider?"CHECK_EXISTING_PROVIDER":"CHECK_HOST_"+status.registration,registration:status.registration,chatGuide,preferredServer,preferredSource,
      nextStep:preferredSource==="connector" || protectedProvider ? panel.nextStep : nextStep});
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
  const plan = upgrade ? prepareWorkBuddy(false, previous, target, status.preferredServer) :
    (registering || persist) ? prepareWorkBuddy(options.includes("--mirror"),pin || undefined,target,status.preferredServer) : null;
  if (plan) requireState(status.npx, "NPX_REQUIRED");
  requireState(status.sessionNpx, process.platform==="win32" ? "NPX_CLI_MISSING" : "NPX_REQUIRED");
  const cwd = mkdtempSync(join(tmpdir(),"synoframe-session-"));
  const mirror = plan?.mirror ?? options.includes("--mirror");
  const publicOnly = options.includes("--public-only");
  const recheckProvider = () => {
    const latest=check(host);
    requireState(latest.sessionEligible && latest.registration===status.registration &&
      latest.preferredServer===status.preferredServer && latest.entries[0]?.configuredVersion===status.entries[0]?.configuredVersion,"CONFIG_CHANGED");
  };
  let client, chrome, input, stopWatching;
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
        if (background && state.panelUrl) write({...state,serverVersion:info.version, taskInput:input.key,
          instruction:"在当前任务右栏直接打开一次本机 panelUrl，无需预开官网或先登录。钱包验证中先等完成，再导航配对。读取八位编号后用 input "+host+" 发送 panelCode，继续查看本任务输出。"});
        else write({...state,serverVersion:info.version});
      },120000,presentation,host);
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
    const task = await connect(client.call, open, publicOnly, {...info,host,waitLogin,background,allowApply, notify:write});
    const {spec, run} = task;
    stopWatching=task.stopWatching;
    if (background) client.setRechargeHandler(task.onRecharge);
    if (background) input.connected();
    write({connected:!spec.publicOnly, ...(!spec.publicOnly && {checkOnlySupported:true}), ...(background ? {resumeLoginSupported:true} : {}), ...(ensure ? {temporary:true,configChanged:false,hostRuntimeVerified:false} : {}),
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
        write({error:safe(error),chatGuide:helperGuide(safe(error),host)});
      }
    }
  } finally {
    stopWatching?.();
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
// Never interpolate a diagnostic, supplied URL, PIN or path in chat.
export function helperGuide(error,host) {
  // The page sometimes wraps a known precondition as PAGE_REJECTED.
  const [outer,detail]=String(error).split(/[\s:]+/,2);
  const code=outer==="PAGE_REJECTED" && /^(DATABASE_UNAVAILABLE|LIST_LOADING|LIST_INCOMPLETE|LOGIN_CONFIRMATION_REQUIRED|GENERATION_OPENING|GENERATION_FORM_ACTIVE|GENERATION_CLOSED|GENERATION_INTERRUPTED|MODEL_SELECTION_REQUIRED|MODEL_LOAD_TIMEOUT|INITIALIZE_FIRST|ROLE_CONFLICT|ALREADY_MANAGER|MANAGER_SCOPE_UNAVAILABLE|CONFIG_CHANGED|PLAN_EXPIRED|SYNC_REQUIRED|INVALID_DC_ADDRESS|DC_ACCOUNT_NOT_VERIFIED|ACCOUNT_CHANGED|WIDGET_OUTDATED|SPEC_CHANGED|WORKSPACE_NOT_VERIFIED|DEPLOYMENT_UNVERIFIED)$/.test(detail)
    ? detail : outer;
  switch(code) {
    case "GENERATION_OPENING":
      return {key:"generation_opening",message:"正在打开上一次的生成表单。请保留原工作台，若已切换会话，请回到原会话查看，无需重复预填。"};
    case "GENERATION_FORM_ACTIVE":
      return {key:"generation_active",message:"已有未完成的生成表单。请回到原会话的右侧工作台继续编辑。如需换任务，请先保存需要的内容，关闭订阅弹窗（如有），在原表单点「返回」，再告诉我继续。"};
    case "GENERATION_CLOSED":
      return {key:"generation_closed",message:"你已离开生成页面，本次预填已停止，未提交生成请求。"};
    case "GENERATION_INTERRUPTED":
      return {key:"generation_interrupted",message:"工作台连接或页面发生变化，预填已停止。我会先检查原连接，未提交生成请求。"};
    case "PREFILL_UNCONFIRMED":
      return {key:"prefill_unconfirmed",message:"还没确认提示词是否填好。请保留右侧工作台，我会先核对原表单，不重复预填或提交。"};
    case "MODEL_SELECTION_REQUIRED":
      return {key:"model_selection",message:"默认模型尚未设置或暂不可用。请在右侧「skill模型配置」选择可用模型并保存，然后告诉我继续预填。"};
    case "MODEL_LOAD_TIMEOUT":
      return {key:"model_timeout",message:"模型加载超时，请保留右侧工作台。我会先检查连接，生成请求尚未提交。"};
    case "MANUAL_SKILL_REQUIRED":
      return {key:"manual_skill",message:"本次创作沿用你选择的模型，未进入 SynoFrame 生成服务。"};
    case "BROWSER_UNAVAILABLE":
    case "PANEL_INPUT_REQUIRED": case "PANEL_TIMEOUT": case "INVITATION_NOT_OPENED":
      return manualPanelGuide(host);
    case "PANEL_UNAVAILABLE":
      return {key:"connection",message:"本机连接服务启动失败。我会检查连接器，请保留已打开的工作台，无需重新登录。"};
    case "TASK_INPUT_NOT_ACCEPTED": case "TASK_INPUT_UNAVAILABLE": case "TASK_INPUT_EXPIRED":
      return {key:"task_input",message:"当前任务还没收到新的处理结果。我会先查看原任务的进度，确认连接和操作结果，请勿重复提交。"};
    case "PAGE_NOT_CONNECTED": case "INVITATION_EXPIRED":
      return {key:"connection",message:"工作台连接中断。我会先恢复连接并核对原任务，不会自动重发提交请求。"};
    case "NODE_20_REQUIRED": case "NPX_REQUIRED": case "NPX_CLI_MISSING": case "MCP_START_FAILED":
      return {key:"startup",message:"连接器暂时无法启动。我会先检查本机运行环境和已安装的服务，避免重复安装。"};
    case "SPEC_NOT_CURRENT": case "DEPLOYMENT_UNVERIFIED": case "WORKSPACE_NOT_VERIFIED":
      return {key:"version",message:"工作台版本暂未核实，任务已暂停。请保留原页，无需重新登录。网络恢复后，在原对话说「继续连接 SynoFrame」。"};
    case "WIDGET_OUTDATED":
      return {key:"outdated",message:"工作台版本不一致。请先保留未保存的改动，我会重新连接最新工作台并核对账号。"};
    case "SPEC_CHANGED":
      return {key:"spec_changed",message:"工作台规范已变更。我会先重新读取规范并核对差异，保留现有改动。"};
    case "VERSION_MISMATCH": case "UPDATE_SKILL_REQUIRED": case "INLINE_WORKSPACE":
      return {key:"version",message:"工作台和连接器的版本需要核对。我会先检查兼容性，保留已有配置。"};
    case "ENOTFOUND": case "EAI_AGAIN": case "ECONNRESET": case "ETIMEDOUT": case "MCP_TIMEOUT":
      return {key:"network",message:"服务暂时没有响应。我会先检查网络和请求结果，避免重复提交。"};
    case "dc_init_failed": case "DC_INIT_FAILED":
      return {key:"dc_failed",message:"工作台暂时连不上数据服务。请检查网络后，在原工作台点击「重新连接数据服务」。"};
    case "wallet_unreachable": case "WALLET_UNREACHABLE":
      return {key:"wallet_error",message:"工作台暂时无法连接钱包。请在原工作台点击「重新检查登录状态」，不用发送验证码。"};
    case "database_unavailable": case "DATABASE_UNAVAILABLE":
      return {key:"database",message:"已登录，但数据服务暂时不可用。请检查网络后在工作台点击「重新加载数据」。若任务已暂停，加载完成后回到原对话说「继续」。"};
    case "workspace_update_required": case "WORKSPACE_UPDATE_REQUIRED":
      return {key:"workspace_update",message:"当前工作台还不支持登录确认。请先保留未保存的改动，再打开新版工作台，无需反复登录。"};
    case "LOGIN_IN_PROGRESS":
      return {key:"wallet_verifying",message:"请在钱包窗口完成验证，验证码只需填在验证页面。"};
    case "LIST_LOADING":
      return {key:"list_loading",message:"已登录，数据加载中。请保留工作台页面，不用重新登录。"};
    case "WORKSPACE_LOADING":
      return {key:"loading",message:"数据加载中，请保留当前页面，暂时不用重复登录。"};
    case "LIST_INCOMPLETE":
      return {key:"list_incomplete",message:"数据加载未完成。请在工作台点击「重新加载数据」，无需重新登录。若任务已暂停，加载完成后回到原对话说「继续」。"};
    case "APP_LIST_PARTIAL":
      return {key:"list_partial",message:"当前只显示近期应用。我会先在原工作台查看全部应用，再核对原记录，不会重复创建。"};
    case "APP_NOT_VERIFIED":
      return {key:"app_check",message:"当前列表还不能确定目标应用。我会先核对账号和原应用记录，避免重复创建或修改其他应用。"};
    case "LOGIN_PAUSED": case "ACCOUNT_NOT_READY": case "LOGIN_UNKNOWN":
      return {key:"paused",message:"工作台状态还未核实，操作已暂停。我会先检查连接、账号和数据加载状态。"};
    case "INITIALIZE_FIRST":
      return {key:"manager_setup",message:"暂时无法添加管理员。我会先核对数据主题和订单账本，等你确认后再初始化缺少的项目。"};
    case "ROLE_CONFLICT": case "ALREADY_MANAGER": case "MANAGER_SCOPE_UNAVAILABLE":
      return {key:"manager_check",message:"当前授权范围需要核对。我会先检查已有权限，避免重复授权或覆盖其他角色。"};
    case "INVALID_DC_ADDRESS": case "DC_ACCOUNT_NOT_VERIFIED":
      return {key:"manager_address",message:"请让对方登录目标应用，从账户菜单、设置或个人中心复制完整的「DC地址（我的公钥）」，请勿提供私钥。"};
    case "LOGIN_TIMEOUT":
      return timeoutGuide({});
    case "LOGIN_DISCONNECTED":
      return {key:"reconnect_check",message:"原工作台连接曾中断，上次等待已停止。请保留右栏，在原对话说「继续」，我会重新核对账号和任务。"};
    case "LOGIN_CANCELLED":
      return {key:"cancelled",message:"登录已取消，任务已暂停。想接着做时，请先在原工作台点「登录 / 注册」，再回到原对话说「继续」。"};
    case "LOGIN_CONFIRMATION_REQUIRED": return {key:"confirm",message:confirmHint};
    case "LOGIN_REQUIRED": return {key:"login",message:loginHint.loginMessage};
    case "ACCOUNT_CHANGED":
      return {key:"account_changed",message:"账号已变更，我已暂停原操作。请先核对当前账号和任务目标，之前的授权不会沿用。"};
    case "CONFIG_OUTCOME_UNKNOWN":
      return {key:"config_check",message:"暂时无法确认这次配置是否已生效。请不要重复提交。我会在原工作台核对配置、授权或支付审核记录。"};
    case "CONFIG_NOT_VERIFIED": case "PAGE_REJECTED":
      return {key:"check_result",message:"这次操作的结果还没核实。我会先回查实际状态，避免重复操作。"};
    case "CONFIG_CHANGED": case "PLAN_EXPIRED": case "SYNC_REQUIRED": case "FRESH_PREVIEW_REQUIRED": case "READ_CURRENT_DRAFT_FIRST":
      return {key:"plan",message:"原配置方案需要重新核对。我会先读取最新草稿并展示变化，确认前不会应用改动。"};
    default: return {key:"check",message:"这一步暂时没有完成。我会先核对原因，确认可以安全继续后再操作。"};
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
  if (["TASK_INPUT_NOT_ACCEPTED","TASK_INPUT_UNAVAILABLE","TASK_INPUT_EXPIRED"].includes(error))
    nextStep="先读原后台任务的新增输出。等待登录期间不要并发发送。任务确已退出才重连并核实原操作结果，禁止重放提交。";
  const host=process.argv[3];
  write({error,nextStep,chatGuide:helperGuide(error,host)});
  process.exitCode=1;
}
if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === file))
  main(process.argv.slice(2)).catch(reportFailure);
