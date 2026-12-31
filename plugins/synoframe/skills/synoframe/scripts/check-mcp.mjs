// Local inventory is read-only. --online enables signed public update checks and caching. Only the active host can supply its live serverVersion.
// Never execute a configured command, load code from a profile or print paths, credentials or custom settings.
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { expectedVersion, skillVersion, minimumMcpVersion, maximumMcpVersionExclusive, workBuddyPin, bundledNpxCli } from "./connect-mcp.mjs";
import { compare, stable, getUpdates, resolvePolicy } from "./update-policy.mjs";

const [host,...args] = process.argv.slice(2);
const online = args.includes("--online");
const workspace = args.includes("--workspace");
const unavailable = args.includes("--unavailable");
const remaining = args.filter(v=>!["--online","--refresh","--no-cache-write","--workspace","--unavailable"].includes(v));
if (unavailable && (!workspace || remaining.length)) process.exit(2);
if (remaining.length>1 || (!online && (args.includes("--refresh") || args.includes("--no-cache-write")))) process.exit(2);
if (!["workbuddy", "codex", "dsh-desktop", "dsh-web"].includes(host)) {
  console.error("Usage: node check-mcp.mjs workbuddy|codex|dsh-desktop|dsh-web [serverVersion] [--workspace [--unavailable]] [--online [--refresh] [--no-cache-write]]");
  process.exit(2);
}
const home = homedir();
const entries = [];
let uncertain = false;
function read(path, parse = JSON.parse) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error();
    const value = parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    if (parse === JSON.parse && !object(value)) throw Error();
    return value;
  } catch (e) {
    if (e.code !== "ENOENT") uncertain = true;
    return undefined;
  }
}
const object = x => x && typeof x === "object" && !Array.isArray(x);
const pluginName = /^synoframe(?:@|$)/i;
const alias = /(?:@dcnetio\/synoframe-mcp(?:@|\b)|synoframe-local-mcp\b)/i;
function add(source, disabled = false, npm = false, pin) {
  entries.push({ source, disabled, npm, configuredVersion:typeof pin === "string" && stable.test(pin) ? pin : undefined });
}
let standardWorkBuddy = false;
let standardCodex = false;

function workbuddy() {
  const root = join(home, ".workbuddy");
  const config = read(join(root, "mcp.json"));
  const disabled = config?.disabledMcpServers ?? [];
  const pluginKey = "plugin:synoframe:synoframe";
  const pluginDisabled = Array.isArray(disabled) && disabled.includes(pluginKey);
  const disabledOnly = pluginDisabled && config.mcpServers === undefined;
  if (config && Object.keys(config).length && !disabledOnly && !object(config.mcpServers)) uncertain = true;
  if (!Array.isArray(disabled) || disabled.some(name => typeof name !== "string")) uncertain = true;
  for (const [name, item] of Object.entries(config?.mcpServers ?? {})) {
    if (!object(item)) { uncertain = true; continue; }
    const command = [item.command, ...(Array.isArray(item.args) ? item.args : [])].filter(v => typeof v === "string").join(" ");
    if (name === pluginKey || name.toLowerCase() === "synoframe" || alias.test(command)) {
      const standard = name === "synoframe" && workBuddyPin(item);
      if (standard) standardWorkBuddy = true;
      add("service", item.disabled === true || item.enabled === false ||
        (Array.isArray(disabled) && disabled.some(key => String(key).toLowerCase() === name.toLowerCase())), /\bnpx\b/i.test(command),
        standard?.pin);
    }
  }
  if (Array.isArray(disabled) && disabled.some(key => String(key).toLowerCase() === "synoframe") && !entries.length) uncertain = true;
  const registry = read(join(root, "plugins", "installed_plugins.json"));
  if (registry && !object(registry.plugins)) uncertain = true;
  for (const [key, value] of Object.entries(registry?.plugins ?? {})) {
    if (pluginName.test(key) && (!Array.isArray(value) || value.length)) add("plugin", pluginDisabled);
  }
  // The disabled key can outlive the plugin cache. Never infer consent to start a fallback.
  if (pluginDisabled && !entries.length) add("plugin", true);
}

function codex() {
  // Recognize the CLI's normal TOML table layout. Ambiguous syntax needs the host UI.
  const root = process.env.CODEX_HOME || join(home, ".codex");
  if (!isAbsolute(root)) { uncertain = true; return; }
  const text = read(join(root, "config.toml"), String);
  if (!text) return;
  const sections = text.split(/(?=^[ \t]*\[)/m);
  const services = new Set();
  for (const section of sections) {
    const match = /^\s*\[\s*(mcp_servers|plugins)\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]\s*(?:#.*)?$/m.exec(section);
    if (!match) {
      const env = /^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([\w-]+))\.env\]/.exec(section);
      if (env && services.has(env[1] || env[2] || env[3])) {
        if ((env[1] || env[2] || env[3])==="synoframe" &&
            section.trim().split(/\r?\n/).slice(1).some(line=>!/^\s*(?:#.*|SYNOFRAME_ORIGIN\s*=\s*["']https:\/\/synoframe\.com["']|SYNOFRAME_HOST\s*=\s*["']codex["'])?\s*$/.test(line)))
          standardCodex=false;
        continue;
      }
      if (/^\s*(?:\[.*(?:mcp_servers|plugins)|(?:mcp_servers|plugins)\s*[.=])/m.test(section)
        && /synoframe/i.test(section)) uncertain = true;
      continue;
    }
    const name = match[2] || match[3] || match[4];
    const plugin = match[1] === "plugins";
    if (!plugin) services.add(name);
    if (plugin ? pluginName.test(name) : name.toLowerCase() === "synoframe" || alias.test(section)) {
      // Only a plain CLI registration qualifies for automatic session recovery.
      // An arbitrary command with a package name in its arguments does not.
      if (!plugin && name === "synoframe" &&
          /^\s*command\s*=\s*["']npx["']\s*$/m.test(section) &&
          /^\s*args\s*=\s*\[\s*["']-y["']\s*,\s*["']@dcnetio\/synoframe-mcp@\d+\.\d+\.\d+["']\s*\]\s*$/m.test(section) &&
          section.trim().split(/\r?\n/).slice(1).every(line=>/^\s*(?:#.*|(?:command|args)\s*=.*|enabled\s*=\s*true)?\s*$/.test(line))) standardCodex = true;
      add(plugin ? "plugin" : "service", /^\s*enabled\s*=\s*false\s*(?:#.*)?$/m.test(section),
        !plugin && /^\s*command\s*=.*\bnpx\b/im.test(section),
        plugin ? undefined : /^\s*args\s*=\s*\[[^\]#]*["']@dcnetio\/synoframe-mcp@(\d+\.\d+\.\d+)["']/m.exec(section)?.[1]);
    }
  }
}

function dsh() {
  const root = process.env.DSH_HOME || join(home, ".dsh");
  if (!isAbsolute(root)) { uncertain = true; return; }
  const profile = join(root, "profiles", host.slice(4));
  const pkg = read(join(profile, "package.json"));
  const bundles = pkg?.dsh?.profile?.bundles;
  const id = "@dcnetio/synoframe-dsh";
  if (!Array.isArray(bundles)) uncertain = true;
  if (pkg?.dependencies?.[id] || (Array.isArray(bundles) && bundles.includes(id))) add("bundle", false, false, pkg?.dependencies?.[id]);
  // A patch can disable a bundle or insert a custom connector. Never assume which.
  for (const file of [join(root, "cordis.patch.yml"), join(profile, "cordis.patch.yml"), join(profile, "cordis.yml")]) {
    if (/synoframe/i.test(read(file, String) || "")) uncertain = true;
  }
}

if (host === "workbuddy") workbuddy();
else if (host === "codex") codex();
else dsh();
const npx = (process.env.PATH || "").split(delimiter).filter(isAbsolute).some(dir => {
  try {
    const path = join(dir, process.platform === "win32" ? "npx.cmd" : "npx");
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
});
const registration = entries.length > 1 ? "multiple" : uncertain ? "unknown" :
  !entries.length ? "not_found" : entries[0].disabled ? "disabled" : "configured";
const pin = entries[0]?.configuredVersion;
const sessionEligible = registration === "not_found" || (registration === "configured" &&
  (standardWorkBuddy || standardCodex) && !!pin && compare(pin,maximumMcpVersionExclusive)<0);
const supplied = remaining[0];
const feed = online ? await getUpdates({refresh:args.includes("--refresh"),readOnly:args.includes("--no-cache-write")}) :
  {source:"local",data:null};
const update = resolvePolicy({skillVersion,minimumMcpVersion,maximumMcpVersionExclusive,expectedVersion},feed,supplied);
function route(base,local) {
  const configured = entries[0]?.configuredVersion;
  if (local || registration !== "configured") return "review_connector";
  if (standardWorkBuddy && compare(configured,maximumMcpVersionExclusive)>=0) return "review_connector";
  if (standardWorkBuddy && update.status==="required" && compare(configured,update.minimum)<0)
    return "upgrade_workbuddy";
  if (configured && configured !== base) return "reload_and_recheck";
  if (standardWorkBuddy && configured === base) return "upgrade_workbuddy";
  if (entries[0].source === "service" && !entries[0].npm) return "reload_or_check_binary";
  return "update_connector";
}
function versionCheck(value) {
  const match = /^(\d+\.\d+\.\d+)(-local(?:\.[\w-]+)*)?$/.exec(value || "");
  if (!match || !stable.test(match[1])) return { action:update.targetVersion ? "verify_runtime" : "update_skill", runningVersion:null };
  const [,base,local] = match;
  const result = { runningVersion:value };
  if (!update.targetVersion || compare(base,maximumMcpVersionExclusive)>=0) return {...result,action:"update_skill"};
  if (compare(base,update.minimum)<0) return {...result,action:route(base,local)};
  if (local) return {...result,action:"verify_local_build"};
  if (online && entries[0]?.configuredVersion === update.targetVersion && compare(base,update.targetVersion)<0)
    return {...result,action:"reload_and_recheck"};
  if (["normal","important"].includes(update.status)) return {...result,action:"offer_update",route:route(base,local)};
  return {...result,action:base===update.targetVersion?"matched":"compatible"};
}
// Guidance only. A local inventory cannot navigate a host panel or attest its visibility.
function panelStep({action,runningVersion}) {
  if (!["configured","not_found"].includes(registration))
    return {step:"check_registration",nextStep:"保留已有配置，核实服务开关、来源冲突或读取权限，不启用临时副本。"};
  if (action === "update_skill") return {step:"update_skill",nextStep:"通过原渠道更新 Skill 并复查，不降级 MCP。"};
  if (unavailable) {
    if (!sessionEligible) return {step:"host_recovery",nextStep:"通过原宿主检查并更新已启用的连接器或插件，刷新工具后核实能力，不另装副本。"};
    const missing = registration === "not_found";
    const args = ["ensure",host,...(online ? ["--online"] : []),...(missing ? [] : ["--fixed-tools"])];
    return {step:missing ? "install" : "start",helperArgs:args,
      ...(host==="workbuddy" && (missing || compare(pin,update.minimum)<0) ? {persistArgs:[...args,"--persist"]} : {}),
      nextStep:"独立 Skill 确认无可用连接后，完整开发且有配置权限时优先 persistArgs 或宿主注册接口，刷新并复查。临时连接使用 helperArgs，内置右栏追加 --host-panel，后台再加 --task-input。纯公开查询仅加 --public-only。"};
  }
  if (action === "verify_runtime") return {step:"verify_runtime",nextStep:"先发现并调用 synoframe_get_capabilities。已有服务未启动时由助手单项启动或重连一次。仍不可用时用 --workspace --unavailable 复查，不虚构运行版本。"};
  if (standardWorkBuddy && update.status==="required" && ["upgrade_workbuddy","reload_and_recheck"].includes(action))
    return {step:action==="upgrade_workbuddy" ? "repair" : "reload",
      helperArgs:["repair","workbuddy",runningVersion,...(online ? ["--online","--target="+update.targetVersion] : [])],
      nextStep:"仅独立 Skill 在获准范围内自动执行 connect-mcp.mjs 的 helperArgs，按返回结果重连、复核并恢复原任务。已有兼容配置无需写入。托管连接器只用宿主更新。"};
  if (["reload_and_recheck","reload_or_check_binary"].includes(action))
    return {step:"reload",nextStep:"由助手用宿主提供的单项重连一次，刷新工具并复查 serverVersion。仍未生效时检查提供方和原更新渠道，保留当前任务。"};
  if (!["matched","compatible","verify_local_build","offer_update"].includes(action))
    return {step:"resolve_version",nextStep:"按 action 处理版本问题，重新核验运行版本。右栏工作台已先显示，仅暂缓申请 MCP 邀请。"};
  return {step:"check_panel", nextStep:
    (host === "workbuddy" ? "先查 workbuddy-browser-use，缺少时按右栏检查核对宿主内置网址预览的能力和时机。" : "核对宿主可见浏览器。") +
    "复用本任务工作台。仅在纯浏览器模式且无会话时调用 synoframe_open_widget，再导航到完整 browserUrl，分别核对可见性和握手。"};
}
const runtime = versionCheck(supplied);
console.log(JSON.stringify({ host, scope: supplied ? "host-reported-version" : "local-config-only", registration, entries,sessionEligible,
  skillVersion, minimumMcpVersion, maximumMcpVersionExclusive, recommendedMcpVersion:expectedVersion,
  expectedVersion, ...(online ? {update} : {}), ...runtime,
  ...(workspace ? {panel:{
    firstAction: host === "workbuddy"
      ? "先在当前 WorkBuddy 任务展开或复用右侧内置浏览器，在同一标签显示 https://synoframe.com/?agent=workbuddy；不要等待 MCP、版本检查或登录。先加载 workbuddy-browser-use 技能，再按文档调用实际工具，技能名称未必是工具名称。确认右栏可见并在聊天报告结果后再按 step 处理，勿等项目依赖安装。"
      : "先在当前宿主的可见内置浏览器展开或复用 SynoFrame 工作台，再按 step 处理。不要把右栏显示当作 MCP 已连接。",
    ...panelStep(runtime),
  }} : {}),
  sessionNpx: process.platform==="win32" ? !!bundledNpxCli() : npx,
  nodeMajor: Number(process.versions.node.split(".")[0]), npx, platform: process.platform, arch: process.arch }));
