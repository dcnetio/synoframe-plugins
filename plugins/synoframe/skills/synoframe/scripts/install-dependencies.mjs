// Project-local npm installation. Invoke only under the host's project trust rules.
// No global registry changes, SDK stubs, package-version changes or browser launch.
import { execFile, fork, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, writeFileSync, renameSync } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { get } from "node:https";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { checkEnvironment } from "./build-preview.mjs";

export const registries = Object.freeze({
  official: "https://registry.npmjs.org/",
  mirror: "https://registry.npmmirror.com/",
});
const notice = "安装依赖前先用宿主浏览器能力展开当前任务的 SynoFrame 右栏。此脚本不能控制宿主面板，安装也不会自动打开工作台。";

const busy = "INSTALL_ALREADY_RUNNING: 查看原安装任务。若已退出，核对没有 npm 安装进程后再删除本项目的 .synoframe-install.lock。";
const ownInstall = Symbol("post-install");
export async function dependencyPlan(path, phase) {
  const root = resolve(path);
  const stat = await lstat(root);
  if (!stat.isDirectory()) throw Error("PROJECT_DIRECTORY_REQUIRED");
  // npm may have written every direct manifest while still unpacking transitive packages.
  if (phase !== ownInstall && await lstat(join(root, ".synoframe-install.lock")).catch(error => {
    if (error.code !== "ENOENT") throw error;
  })) throw Error(busy);
  for (const name of ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"]) {
    if (await lstat(join(root, name)).catch(error => {
      if (error.code !== "ENOENT") throw error;
    })) throw Error("USE_EXISTING_PACKAGE_MANAGER: " + name);
  }
  const environment = await checkEnvironment(root, root, { allDirect: true });
  if (environment.reason === "missing-package-json") throw Error("PROJECT_PACKAGE_JSON_REQUIRED");
  const { packageManager, dependencies, devDependencies } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (packageManager && !/^npm@/.test(packageManager)) throw Error("USE_EXISTING_PACKAGE_MANAGER: package.json#packageManager");
  if (environment.reason === "invalid-node-modules") throw Error("INVALID_NODE_MODULES: 请先核实项目的依赖目录。");
  const sdk = dependencies?.["web-dc-api"] ?? devDependencies?.["web-dc-api"];
  const sdkVersion = typeof sdk === "string" && /^\d+\.\d+\.\d+$/.test(sdk) ? sdk : undefined;
  return { root, environment, sdkVersion, installRequired: !environment.ready,
    workspace: { verified: false, nextStep: notice },
    nextStep: environment.ready ? "复用当前依赖，继续构建，不重复 npm install。" :
      "先开始写应用。依赖清单确定并获准后用 start 后台安装，拿到任务编号就继续写代码，只在构建或运行前检查结果。" };
}

// Invoke npm's JS entry directly on Windows, avoiding shell interpretation of .cmd.
export async function npmCommand(execPath = process.execPath) {
  for (const path of [join(dirname(execPath), "node_modules/npm/bin/npm-cli.js"),
    join(dirname(execPath), "../lib/node_modules/npm/bin/npm-cli.js")]) {
    const file = await lstat(path).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (file?.isFile()) return { command: execPath, prefix: [path] };
  }
  throw Error("NPM_CLI_MISSING: 请使用包含 npm 的完整 Node.js，或按宿主规则使用已有包管理器，不重装整个环境。");
}

// Query only the pinned public SDK. The index is a hint, never proof of a
// complete install. npm verifies the cached bytes and resolves the project graph.
function sdkCacheIndex(npm, root, version, signal) {
  return new Promise(accept => {
    execFile(npm.command, [...npm.prefix, "cache", "ls", "web-dc-api@" + version, "--offline", "--logs-max=0"],
      { cwd:root, timeout:2500, maxBuffer:65536, windowsHide:true, signal },
      (error, stdout) => accept(error ? "" : stdout));
  });
}

export function chooseRegistry(requested, version, index = "", zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (requested !== "auto") {
    if (!Object.hasOwn(registries, requested)) throw Error("INVALID_REGISTRY");
    return { selected:requested, reason:"explicit" };
  }
  const domestic = ["Asia/Shanghai","Asia/Chongqing","Asia/Urumqi","PRC"].includes(zone);
  const order = domestic ? ["mirror","official"] : ["official","mirror"];
  if (version) {
    const keys = new Set(index.split(/\r?\n/).map(line => line.replace(/^make-fetch-happen:request-cache:/, "")));
    const hit = order.find(name => keys.has(registries[name]+"web-dc-api/-/web-dc-api-"+version+".tgz") ||
      (name === "mirror" && keys.has("https://cdn.npmmirror.com/packages/web-dc-api/"+version+"/web-dc-api-"+version+".tgz")));
    if (hit) return {selected:hit, reason:"sdk-cache-index"};
  }
  return {selected:order[0], reason:domestic ? "local-timezone" : "default"};
}

// Use the same npm installation's HTTP agent, never code from the app.
// Proxy settings stay in this process, never in command arguments or receipts.
async function npmSettings(npm, root, signal) {
  if (signal?.aborted || existsSync(join(root,".npmrc")) || !npm.prefix[0]) return null;
  const settings = await new Promise(accept => {
    execFile(npm.command, [...npm.prefix,"config","get","offline","proxy","https-proxy","noproxy","registry","--logs-max=0","--loglevel=silent"],
      { cwd:root, timeout:1800, maxBuffer:8192, windowsHide:true, signal },
      (error, text) => accept(error ? null : Object.fromEntries(text.trim().split(/\r?\n/).map(line=>{
        const i=line.indexOf("=");
        return [line.slice(0,i),line.slice(i+1)];
      }))));
  });
  if (!settings || settings.offline !== "false" ||
      !Object.values(registries).some(url => settings.registry === url || settings.registry === url.slice(0,-1)) ||
      !settings.proxy || !settings["https-proxy"]) return null;
  return settings;
}

export async function npmSampleTransport(npm, root, signal, settings) {
  if (settings === undefined) settings = await npmSettings(npm,root,signal);
  if (!settings || signal?.aborted) return null;
  const proxy = [settings["https-proxy"],settings.proxy].find(v => v && v !== "null" && v !== "false");
  if (proxy && !/^(?:https?|socks[45]?):\/\//i.test(proxy)) return null;
  let getAgent;
  try {
    const agents = resolve(dirname(npm.prefix[0]),"../node_modules/@npmcli/agent");
    ({getAgent} = createRequire(import.meta.url)(agents));
  } catch { return null; }
  if (typeof getAgent !== "function") return null;
  return (url, {signal,headers}) => new Promise((accept,reject)=>{
    const agent=getAgent(url,{proxy,noProxy:settings.noproxy,timeout:5000});
    get(url,{agent,signal,headers,rejectUnauthorized:true},res=>{
      accept({status:res.statusCode,headers:new Headers(res.headers),body:Readable.toWeb(res)});
    }).once("error",reject);
  });
}

// Keep reading after the initial burst. A fast first chunk can come from
// a proxy buffer even when the rest of the transfer is stalled.
const firstChunk = 128 * 1024;
const sampleBytes = 3 * firstChunk;
async function sampleArchive(name, version, request, signal, onFirstChunk) {
  const path = "web-dc-api/-/web-dc-api-" + version + ".tgz";
  const start = performance.now();
  const options = { redirect:"manual", credentials:"omit", cache:"no-store", signal,
    headers:{Range:"bytes=0-"+(sampleBytes-1), "Accept-Encoding":"identity"} };
  let res, reader;
  const result = {ms:null, firstChunkMs:null};
  const elapsed = () => Math.max(1, Math.round(performance.now()-start));
  const close = () => {
    const stream = reader ?? res?.body;
    stream?.cancel().catch(()=>{});
  };
  signal.addEventListener("abort",close,{once:true});
  try {
    res = await request(registries[name] + path, options);
    if (name === "mirror" && [301,302,303,307,308].includes(res.status)) {
      const target = new URL(res.headers.get("location"), registries.mirror);
      const cdnPath = "/packages/web-dc-api/" + version + "/web-dc-api-" + version + ".tgz";
      if (target.origin !== "https://cdn.npmmirror.com" || target.username || target.password ||
          !["/" + path, cdnPath].includes(target.pathname)) return result;
      close();
      res = await request(target.href, options);
    }
    if (signal.aborted || (res.status !== 200 && res.status !== 206)) return result;
    if (res.status === 206) {
      const range = /^bytes 0-(\d+)\/(\d+)$/.exec(res.headers.get("content-range"));
      if (!range || Number(range[1]) !== sampleBytes-1 || Number(range[2]) < sampleBytes) return result;
    }
    reader = res.body.getReader();
    let bytes = 0;
    const magic = [0x1f,0x8b,0x08];
    while (bytes < sampleBytes) {
      const {done,value} = await reader.read();
      if (done || signal.aborted) return result;
      for (let i=0; i<value.length && bytes+i<magic.length; i++)
        if (value[i] !== magic[bytes+i]) return result;
      bytes += value.length;
      if (bytes >= firstChunk && result.firstChunkMs === null) {
        result.firstChunkMs = elapsed();
        onFirstChunk(result.firstChunkMs);
      }
    }
    result.ms = elapsed();
    return result;
  } catch { return result; }
  finally {
    signal.removeEventListener("abort",close);
    close();
    reader?.releaseLock();
  }
}

// A deadline must finish selection even if a proxy ignores cancellation.
// Keep cancellation of the user's installation distinct from ending a sample.
export async function measureRegistries(version, fallback, {request,signal,timeoutMs=5000}={}) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw Error("INVALID_SDK_VERSION");
  if (typeof request !== "function") throw Error("NPM_TRANSPORT_REQUIRED");
  if (signal?.aborted) throw Error("INSTALL_CANCELLED");
  const controller = new AbortController();
  let grace, finish;
  const stopped = new Promise(resolve => { finish=resolve; });
  const stop = () => { controller.abort(); finish(); };
  signal?.addEventListener("abort",stop,{once:true});
  const timer = setTimeout(stop,timeoutMs);
  try {
    const sampleMs = {official:null,mirror:null};
    const firstChunkMs = {official:null,mirror:null};
    const samples = Object.keys(registries).map(async name=>{
      // Keep the first measurement even if the remaining bytes time out.
      const result = await sampleArchive(name,version,request,controller.signal,ms => { firstChunkMs[name] = ms; });
      if (controller.signal.aborted) return;
      sampleMs[name] = result.ms;
      if (result.ms !== null && !grace) grace = setTimeout(stop,200);
    });
    await Promise.race([Promise.all(samples),stopped]);
    if (signal?.aborted) throw Error("INSTALL_CANCELLED");
    const {official,mirror} = sampleMs;
    if (official === null && mirror === null) return {...fallback,sampleMs,firstChunkMs};
    const close = official !== null && mirror !== null && Math.abs(official-mirror) <= Math.min(200,Math.min(official,mirror)*0.1);
    const fastest = mirror === null || (official !== null && official < mirror) ? "official" : "mirror";
    const selected = close ? fallback.selected : fastest;
    return {selected,reason:close ? "sample-tie" : "sdk-download-sample",sampleMs,firstChunkMs};
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    signal?.removeEventListener("abort",stop);
    stop();
  }
}

export function installArgs(registry, attempt = 0) {
  if (registry !== null && !Object.values(registries).includes(registry)) throw Error("INVALID_REGISTRY");
  const flags = ["install", "--ignore-scripts", "--include=dev", "--include=optional", "--prefer-offline", "--no-audit", "--no-fund",
    "--strict-peer-deps", "--legacy-peer-deps=false", "--force=false",
    // Do not spend two slow request timeouts on the first source.
    "--fetch-retries=" + (attempt === 0 ? 0 : 1), "--fetch-retry-mintimeout=1000", "--fetch-retry-maxtimeout=2000",
    "--fetch-timeout=60000", "--loglevel=http"];
  // A private, offline, custom or unreadable policy must never silently become public.
  if (registry === null) return flags;
  return [...flags, "--replace-registry-host=" + new URL(registry === registries.mirror ? registries.official : registries.mirror).hostname,
    "--registry=" + registry];
}

export function networkFailure(text) {
  // Permission, certificate and integrity errors must be resolved at their source.
  if (/EINTEGRITY|E401|E403|E407|E429|ENOTCACHED|EACCES|EPERM|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|ERESOLVE|EOVERRIDE|E404|ETARGET|ENOSPC|EBADENGINE|ERR_TLS|ERR_SSL/i.test(text)) return false;
  return /^npm (?:error|ERR!) code E(?:502|503|504)$/im.test(text) || /ETIMEDOUT|ECONNECTIONTIMEOUT|EIDLETIMEOUT|ERESPONSETIMEOUT|ETRANSFERTIMEOUT|ESOCKETTIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|FETCH_ERROR|ERR_SOCKET_TIMEOUT/i.test(text);
}

export function runNpm(command, args, root, emit, timeoutMs = 240000, signal) {
  return new Promise((accept, reject) => {
    const start = Date.now();
    const child = spawn(command, args, { cwd: root, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let tail = "", timedOut = false, cancelled = false;
    const activity = { httpEvents: 0, cacheHits: 0, sdkArchiveSeen: false };
    const output = stream => createInterface({ input: stream, crlfDelay: Infinity }).on("line", line => {
      // Avoid flooding host tool output with thousands of registry URLs. Keep npm errors.
      if (/^npm http /i.test(line)) {
        activity.httpEvents++;
        if (/cache hit/i.test(line)) activity.cacheHits++;
        if (/\/web-dc-api\/(?:-|\d+\.\d+\.\d+)\/web-dc-api-[^/ ]+\.tgz/.test(line)) {
          activity.sdkArchiveSeen = true;
          if (/cache hit/i.test(line)) activity.sdkCacheHit = true;
        }
        return;
      }
      tail = (tail + line + "\n").slice(-65536);
      process.stderr.write(line + "\n");
    });
    output(child.stdout);
    output(child.stderr);
    const progress = setInterval(() => emit({ status: "installing", elapsedSeconds: Math.floor((Date.now() - start) / 1000),
      ...activity,
      nextStep: "依赖仍在安装。保留本任务并查看 npm 进度，继续独立代码工作，不要启动第二个安装。" }), 10000);
    const timeout = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutMs);
    const cancel = () => { cancelled = true; child.kill("SIGTERM"); };
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    function clean() {
      clearInterval(progress);
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      process.removeListener("SIGINT", cancel);
      process.removeListener("SIGTERM", cancel);
    }
    child.once("error", error => { clean(); reject(error); });
    child.once("close", code => {
      clean();
      const npmCode = tail.match(/^npm (?:error|ERR!) code ([A-Z0-9_]+)$/m)?.[1];
      const sdkMissing = ["E404","ETARGET"].includes(npmCode) &&
        /^npm (?:error|ERR!) (?:404 .*\/web-dc-api(?:[ /@]|$)|notarget No matching version found for web-dc-api@)/im.test(tail);
      accept({ code, timedOut, cancelled, npmCode, sdkMissing, networkFailure: networkFailure(tail), activity, elapsedMs: Date.now() - start });
    });
  });
}

// npm can report "up to date" for a partially extracted package. Preserve
// that one directory before reification, never clear the entire dependency tree.
async function preserveIncompleteSdk(plan) {
  const modules = join(plan.root,"node_modules");
  const sdk = join(modules,"web-dc-api");
  if (!plan.sdkVersion || !(await lstat(modules)).isDirectory() || !(await lstat(sdk)).isDirectory()) {
    throw Error("SDK_REPAIR_REQUIRES_REVIEW: 只自动修复普通目录中的固定 SDK 版本。");
  }
  const pkg = JSON.parse(await readFile(join(sdk,"package.json"),"utf8"));
  if (pkg.name !== "web-dc-api" || pkg.version !== plan.sdkVersion) throw Error("SDK_REPAIR_REQUIRES_REVIEW");
  const dir = await mkdtemp(join(plan.root,".synoframe-sdk-backup-"));
  const original = join(dir,"web-dc-api");
  await rename(sdk,original);
  return { original, async restore() {
    if (await lstat(sdk).catch(error=>{if(error.code!=="ENOENT")throw error;})) {
      await rename(sdk,join(dir,"interrupted"));
    }
    await rename(original,sdk);
  }};
}

export async function installDependencies(path, { registry = "auto", signal, taskId, emit = value => console.log(JSON.stringify(value)),
  runner = runNpm, command = npmCommand, inspect = dependencyPlan, lookup = sdkCacheIndex, settingsFor = npmSettings, transport = npmSampleTransport, measure = measureRegistries } = {}) {
  if (registry !== "auto" && !Object.hasOwn(registries, registry)) throw Error("INVALID_REGISTRY");
  const plan = await inspect(path);
  emit({ ...plan, status: plan.installRequired ? "preparing" : "reused" });
  if (!plan.installRequired) return { status: "reused", environment: plan.environment };
  const lock = join(plan.root, ".synoframe-install.lock");
  const owner = await open(lock, "wx", 0o600).catch(error => {
    if (error.code === "EEXIST") throw Error(busy);
    throw error;
  });
  let repair, verified = false;
  try {
    await owner.writeFile(JSON.stringify({ pid: process.pid, taskId, startedAt: new Date().toISOString() }));
    const npm = await command();
    const deadline = Date.now() + 240000;
    emit({status:"checking-cache", sdkVersion:plan.sdkVersion});
    const settings = await settingsFor(npm,plan.root,signal);
    const autoSdk = settings && registry === "auto" && plan.sdkVersion;
    const index = autoSdk ? await lookup(npm, plan.root, plan.sdkVersion, signal) : "";
    let choice = settings ? chooseRegistry(registry, plan.sdkVersion, index) :
      {selected:null,reason:"npm-config"};
    if (autoSdk && choice.reason !== "sdk-cache-index") {
      const request = await transport(npm,plan.root,signal,settings);
      if (request) {
        emit({status:"comparing-registries"});
        choice = await measure(plan.sdkVersion,choice,{signal,request});
      }
    }
    let selected = choice.selected, fallbackCause;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw Error("INSTALL_CANCELLED");
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw Error("INSTALL_TIMEOUT: 安装达到 4 分钟上限，不再重试。");
      if (attempt === 0 && plan.environment.reason === "incomplete-sdk") {
        repair = await preserveIncompleteSdk(plan);
        emit({status:"repairing-sdk", sdkBackup:repair.original});
      }
      const source = selected === null ? null : registries[selected];
      const args = [...npm.prefix, ...installArgs(source, attempt)];
      emit({ status: "starting", sampleMs:choice.sampleMs, firstChunkMs:choice.firstChunkMs, registry:source, fallbackCause, registryReason: attempt ? "fallback" : choice.reason, attempt: attempt + 1,
        lifecycleScripts: false, timeoutSeconds: Math.ceil(remaining / 1000) });
      const result = await runner(npm.command, args, plan.root, emit, remaining, signal);
      // The background worker forwards only structured status, never raw npm stderr.
      const conflict = result.npmCode === "ERESOLVE" || result.npmCode === "EOVERRIDE";
      const nextStep = "请核对 package.json 的直接依赖、peerDependencies 和 overrides。旧骨架可从当前工作台重新导出并合并依赖。";
      emit({ status: "npm-exited", attempt: attempt + 1, code: result.code, npmCode: result.npmCode, elapsedMs: result.elapsedMs, ...result.activity,
        ...(conflict ? { nextStep } : {}) });
      if (result.cancelled || signal?.aborted) throw Error("INSTALL_CANCELLED: 已停止当前安装，保留源码，不自动重试。");
      if (result.timedOut) throw Error("INSTALL_TIMEOUT: 本次安装超过 4 分钟，已停止。保留源码和缓存，请查看 npm 输出定位下载或解压卡点，不自动重试。");
      if (result.code === 0) {
        const after = await inspect(plan.root, ownInstall);
        if (after.installRequired) throw Error("INSTALL_INCOMPLETE: " + JSON.stringify(after.environment));
        verified = true;
        const receipt = { status: "installed", sdkBackup:repair?.original, sampleMs:choice.sampleMs, firstChunkMs:choice.firstChunkMs, registry:source, fallbackCause, registryReason:attempt ? "fallback" : choice.reason,
          sdkCacheHit:result.activity?.sdkCacheHit === true, environment: after.environment,
          runtimeChecked: false, lifecycleScripts: false,
          nextStep: "继续构建并检查工作台。若依赖确实需要安装脚本，按宿主信任规则审查后单独执行，不把依赖安装成功当成功能已验证。" };
        emit(receipt);
        return receipt;
      }
      if (conflict) throw Error("INSTALL_FAILED: " + result.npmCode + "，" + nextStep);
      const missingOnMirror = selected === "mirror" && result.sdkMissing;
      if (selected === null || (!result.networkFailure && !missingOnMirror) || attempt === 1) throw Error("INSTALL_FAILED: 请检查 npm 输出中的具体错误。保留锁文件和版本，不循环安装。");
      fallbackCause = missingOnMirror ? "mirror-sdk-missing" : result.npmCode ?? "network";
      selected = selected === "official" ? "mirror" : "official";
      emit({ status: missingOnMirror ? "mirror-sdk-missing" : "network-fallback", registry: registries[selected],
        nextStep: "前一个 npm 已退出，网络错误或镜像缺少 SDK，换源一次。只改变本命令参数，不修改全局配置或删除项目锁文件。锁文件中的固定下载地址可能仍沿用原站点。" });
    }
  } finally {
    try {
      if (repair && !verified) await repair.restore();
    } finally {
      await owner.close();
      await rm(lock, { force: true });
    }
  }
}

// An ordinary host terminal waits on inherited output handles. Hand off only
// after taking the project lock, with no inherited terminal or shell.
const projectKey = path => createHash("sha256").update(resolve(path)).digest("hex");
function jobDir(taskId) {
  if (!/^[a-f0-9]{32}$/.test(taskId)) throw Error("INVALID_INSTALL_TASK");
  return join(tmpdir(), "synoframe-npm-" + taskId);
}

export async function backgroundStatus(path, taskId, cancel = false) {
  const dir = jobDir(taskId);
  const file = join(dir, "status.json");
  if (!(await lstat(dir)).isDirectory()) throw Error("INVALID_INSTALL_TASK");
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 16384) throw Error("INVALID_INSTALL_STATUS");
  const { project, updated, ...state } = JSON.parse(await readFile(file, "utf8"));
  if (project !== projectKey(path) || state.taskId !== taskId) throw Error("INSTALL_PROJECT_MISMATCH");
  if (!state.finished && Date.now() - updated > 270000) throw Error("INSTALL_STATUS_STALE: 核对原安装任务和项目锁，勿重复安装。");
  if (cancel && !state.finished) {
    // Signal only this task. Never send a signal to a PID from a project file.
    await writeFile(join(dir, "cancel"), "", {flag:"wx", mode:0o600}).catch(error => {
      if (error.code !== "EEXIST") throw error;
    });
    return { taskId, status:"cancelling", finished:false };
  }
  return state;
}

const installGuide = {key:"dependencies",message:"项目依赖还未准备好。我会检查安装任务、网络和版本要求。可以继续处理页面，构建和预览要等依赖就绪。"};

async function worker(path, registry) {
  const taskId = randomBytes(16).toString("hex");
  const dir = jobDir(taskId);
  const project = projectKey(path);
  const controller = new AbortController();
  let started = false, progress = {};
  const update = (event, finished = false) => {
    const message = { ...progress, ...event, taskId, finished };
    writeFileSync(join(dir,"next"), JSON.stringify({ ...message, project, updated:Date.now() }), {mode:0o600});
    renameSync(join(dir,"next"), join(dir,"status.json"));
    if (!started) {
      started = true;
      process.send(message, () => { if (process.connected) process.disconnect(); });
    }
  };
  await mkdir(dir, {mode:0o700});
  const timer = setInterval(() => {
    if (existsSync(join(dir,"cancel"))) controller.abort();
  }, 400);
  try {
    const result = await installDependencies(path, { registry, signal:controller.signal, taskId, emit(event) {
      if (event.status === "checking-cache") update({ ...event, nextStep:"正在检查本机 npm 缓存，继续编写应用，编译前再查看状态。" });
      if (event.status === "comparing-registries") update({...event,nextStep:"正在后台比较镜像和官方源的实际下载速度，继续开发。"});
      if (event.status === "npm-exited") progress = {...progress,...event};
      if (event.status === "starting") {
        progress = {registry:event.registry, registryReason:event.registryReason, sampleMs:event.sampleMs, firstChunkMs:event.firstChunkMs, fallbackCause:event.fallbackCause, attempt:event.attempt};
        update({ ...event, nextStep:"立即继续写页面和 DCAPI 服务代码，不要停下来轮询。编译或运行前用 status 检查结果。" });
      }
      if (event.status === "installing") update(event);
    }});
    // Publish success only after the installer has released its lock.
    update({status:result.status, environment:result.environment, sdkBackup:result.sdkBackup}, true);
  } catch (error) {
    update({status:"failed", chatGuide:installGuide, error:error.message.split(":")[0].match(/^[A-Z_]+$/)?.[0] ?? "INSTALL_FAILED"}, true);
  } finally {
    clearInterval(timer);
  }
}

export async function startInstall(path, registry = "auto") {
  if (registry !== "auto" && !Object.hasOwn(registries, registry)) throw Error("INVALID_REGISTRY");
  const plan = await dependencyPlan(path);
  if (!plan.installRequired) return {status:"reused", finished:true, environment:plan.environment};
  return new Promise((accept, reject) => {
    const child = fork(new URL(import.meta.url), ["worker", plan.root, "--registry=" + registry], {
      detached:true, windowsHide:true, execArgv:[], stdio:["ignore","ignore","ignore","ipc"],
    });
    child.once("error", reject);
    child.once("exit", () => reject(Error("BACKGROUND_START_FAILED: 核对原任务和安装锁，继续开发，构建前再检查。")));
    child.once("message", message => {
      child.unref();
      accept(message);
    });
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [mode, path, option] = process.argv.slice(2);
    if (!path || process.argv.length > 5) throw Error("Usage: install-dependencies.mjs plan|compare|start|install PROJECT [--registry=auto|official|mirror] or status|cancel PROJECT TASK_ID");
    if (mode === "compare") {
      if (option !== undefined) throw Error("Usage: install-dependencies.mjs compare PROJECT");
      const {root,sdkVersion} = await dependencyPlan(path);
      if (!sdkVersion) throw Error("EXACT_SDK_VERSION_REQUIRED");
      const request = await npmSampleTransport(await npmCommand(),root);
      if (!request) throw Error("SAMPLING_UNAVAILABLE: 当前 npm 离线、项目有专用配置或缺少兼容的 npm 网络模块。");
      const result = await measureRegistries(sdkVersion,chooseRegistry("auto",sdkVersion),{request});
      console.log(JSON.stringify({status:"compared",sdkVersion,...result,registry:registries[result.selected],installed:false}));
    } else if (mode === "status" || mode === "cancel") {
      console.log(JSON.stringify(await backgroundStatus(path, option, mode === "cancel")));
    } else {
      if (option !== undefined && !["--registry=auto", "--registry=official", "--registry=mirror"].includes(option)) throw Error("INVALID_REGISTRY");
      const registry = option?.split("=")[1] ?? "auto";
      if (mode === "plan") console.log(JSON.stringify(await dependencyPlan(path)));
      else if (mode === "start") console.log(JSON.stringify(await startInstall(path, registry)));
      else if (mode === "worker" && process.send) await worker(path, registry);
      else if (mode === "install") await installDependencies(path, {registry});
      else throw Error("INVALID_INSTALL_MODE");
    }
  } catch (error) {
    console.error(JSON.stringify({ status: "failed", error: error.message, chatGuide:installGuide }));
    process.exitCode = 1;
  }
}
