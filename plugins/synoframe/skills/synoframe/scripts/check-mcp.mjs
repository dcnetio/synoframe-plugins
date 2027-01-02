// Local inventory is read-only. --online enables signed public update checks and caching. Only the active host can supply its live serverVersion.
// Never execute a configured command, load code from a profile or print paths, credentials or custom settings.
import { accessSync, constants, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { expectedVersion, skillVersion, minimumMcpVersion, maximumMcpVersionExclusive, workBuddyPin, inWorkBuddyConnector, bundledNpxCli, manualPanelGuide } from "./connect-mcp.mjs";
import { standaloneServer, serverNameFor, compare, stable, getUpdates, resolvePolicy } from "./update-policy.mjs";

const [host,...args] = process.argv.slice(2);
const online = args.includes("--online");
const workspace = args.includes("--workspace");
const unavailable = args.includes("--unavailable");
const hostConnector = args.includes("--connector-enabled");
const marketplaceFailed = args.includes("--marketplace-failed");
// This signal comes from the task after one unsuccessful refresh. A saved
// switch or installed plugin cannot prove that a task has navigation tools.
const browserUnavailable = args.includes("--browser-unavailable");
if (browserUnavailable && (host !== "workbuddy" || !workspace || unavailable || marketplaceFailed || online))
  process.exit(2);
if ((hostConnector || marketplaceFailed) && host !== "workbuddy") process.exit(2);
const remaining = args.filter(v=>!["--online","--refresh","--no-cache-write","--workspace","--unavailable","--browser-unavailable","--connector-enabled","--marketplace-failed"].includes(v));
// Marketplace refresh errors happen before npx. They do not prove the service is absent.
if (marketplaceFailed && (!workspace || unavailable || online || remaining.length)) process.exit(2);
if (unavailable && (!workspace || remaining.length)) process.exit(2);
if (remaining.length>1 || (!online && (args.includes("--refresh") || args.includes("--no-cache-write")))) process.exit(2);
if (!["workbuddy", "codex", "dsh-desktop", "dsh-web"].includes(host)) {
  console.error("Usage: node check-mcp.mjs workbuddy|codex|dsh-desktop|dsh-web [serverVersion] [--connector-enabled] [--workspace [--unavailable | --browser-unavailable | --marketplace-failed]] [--online [--refresh] [--no-cache-write]]");
  process.exit(2);
}
const home = homedir();
const entries = [];
let uncertain = false;
function read(path, parse = JSON.parse, optional = false) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error();
    const value = parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    if (parse === JSON.parse && !object(value)) throw Error();
    return value;
  } catch (e) {
    if (!optional && e.code !== "ENOENT") uncertain = true;
    return undefined;
  }
}
const object = x => x && typeof x === "object" && !Array.isArray(x);
const pluginName = /^synoframe(?:@|$)/i;
const alias = /(?:@dcnetio\/synoframe-mcp(?:@|\b)|synoframe-local-mcp\b)/i;
function add(source, disabled = false, npm = false, pin, server) {
  entries.push({ source, disabled, npm, server, configuredVersion:typeof pin === "string" && stable.test(pin) ? pin : undefined });
}
let standardWorkBuddy = false;
const standardCodex = new Set();

let skillNotice;
let browserPlugin = "unknown";
// A saved preference is not proof of tool availability in the current task.
// Ignore unreadable or ambiguous preferences independently of MCP registration.
function browserControl() {
  const path = join(home, ".workbuddy", "settings.json");
  try {
    if (!lstatSync(path).isFile()) return "unknown";
    const plugins = read(path, JSON.parse, true)?.enabledPlugins;
    if (!object(plugins)) return "unknown";
    const keys = Object.keys(plugins).filter(k => k.startsWith("browser-use@"));
    if (keys.length !== 1 || typeof plugins[keys[0]] !== "boolean") return "unknown";
    return plugins[keys[0]] ? "enabled" : "disabled";
  } catch { return "unknown"; }
}
// Local WorkBuddy state is only a hint. Never select a different account or
// expose profile IDs, settings or any other fields from the state file.
const services = ["synoframe",standaloneServer];
const plugins = services.map(id => "plugin:synoframe:" + id);
function connectorSwitch(root) {
  const dir = join(root,"connectors");
  try {
    const profiles = readdirSync(dir,{withFileTypes:true}).filter(d =>
      d.isDirectory() && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(d.name));
    if (!profiles.length) return;
    if (profiles.length !== 1) { uncertain = true; return; }
    const path = join(dir,profiles[0].name,"connector-states.v3.json");
    if (!lstatSync(path).isFile()) { uncertain = true; return; }
    const state = read(path);
    if (!Array.isArray(state?.enabled) || !state.enabled.every(id => typeof id === "string") ||
        !object(state.userDisabled)) { uncertain = true; return; }
    const ids = [...services,...plugins];
    if (ids.some(id => id in state.userDisabled && typeof state.userDisabled[id] !== "boolean")) { uncertain = true; return; }
    const disabled = server => state.userDisabled[server] || state.userDisabled["plugin:synoframe:"+server];
    const enabled = services.filter(server => !disabled(server) &&
      (state.enabled.includes(server) || state.enabled.includes("plugin:synoframe:"+server)));
    const off = services.filter(disabled);
    if (enabled.length || off.length) return {enabled,off};
  } catch (error) {
    if (error.code !== "ENOENT") uncertain = true;
  }
}

function workbuddy() {
  const root = join(home, ".workbuddy");
  // Installed files do not establish whether either Skill is enabled.
  if (["synoframe", "synoframe__skillhub"].every(dir => {
    const md = read(join(root, "skills", dir, "SKILL.md"), String, true);
    const header = md?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    return header && /^name: synoframe$/m.test(header);
  })) skillNotice = "发现 WorkBuddy 和 SkillHub 两份同名独立技能，启用状态待核实。若重复触发，请在技能管理中只启用一份。";

  const config = read(join(root, "mcp.json"));
  const disabled = config?.disabledMcpServers ?? [];
  const keys = new Set();
  if (!Array.isArray(disabled)) uncertain = true;
  else for (const key of disabled) {
    if (typeof key === "string") keys.add(key.toLowerCase());
    else uncertain = true;
  }
  const beforeSwitch = uncertain;
  const saved = connectorSwitch(root);
  // A current task can confirm activation even if the local account is
  // ambiguous. Preserve a known legacy key, never infer it from the flag.
  if (hostConnector) uncertain = beforeSwitch;
  const state = hostConnector && !saved?.enabled.length ? undefined : saved;
  const pluginDisabled = plugins.some(id => keys.has(id));
  const disabledOnly = (pluginDisabled || keys.has(standaloneServer)) && config.mcpServers === undefined;
  if (config && Object.keys(config).length && !disabledOnly && !object(config.mcpServers)) uncertain = true;
  const bundled = inWorkBuddyConnector();
  for (const [name, item] of Object.entries(config?.mcpServers ?? {})) {
    if (!object(item)) { uncertain = true; continue; }
    const id = name.toLowerCase();
    const plugin = plugins.includes(id);
    const command = [item.command, ...(Array.isArray(item.args) ? item.args : [])].filter(v => typeof v === "string").join(" ");
    if (!plugin && !services.includes(id) && !alias.test(command)) continue;
    const server = plugin ? id.split(":").at(-1) : services.includes(id) ? id : undefined;
    // A plain synoframe-mcp without our manual host marker could also be
    // a legacy 0.3.22 service. Protect it without claiming connector priority.
    const managed = plugin || (server && item.staticEnv?.SYNOFRAME_HOST === "workbuddy");
    const ambiguous = !managed && id === standaloneServer && item.env?.SYNOFRAME_HOST !== "workbuddy";
    const off = item.disabled === true || item.enabled === false || keys.has(id) ||
      (managed && (state?.off.includes(server) || keys.has("plugin:synoframe:" + server)));
    const standard = !bundled && !managed && !ambiguous && !off && name === server && workBuddyPin(item);
    if (standard) standardWorkBuddy = true;
    add(managed ? "connector" : ambiguous ? "unverified" : "service", off, /\bnpx\b/i.test(command), standard?.pin, server);
  }
  const registry = read(join(root, "plugins", "installed_plugins.json"));
  if (registry && !object(registry.plugins)) uncertain = true;
  if (workspace && !marketplaceFailed && object(registry?.plugins)) {
    const records = Object.entries(registry.plugins).filter(([key])=>key.startsWith("browser-use@"));
    // Registration, the opt-in switch and usable task tools are independent.
    if (!records.length) browserPlugin = "not_listed";
    else if (records.length === 1 && Array.isArray(records[0][1])) {
      const rows = records[0][1];
      if (!rows.length) browserPlugin = "not_listed";
      else if (rows.every(object)) browserPlugin = "listed";
    }
  }
  const installed = Object.entries(registry?.plugins ?? {}).filter(([key,value]) =>
    pluginName.test(key) && (!Array.isArray(value) || value.length));
  // One installation can have a switch, a cached entry and a namespaced
  // tool. Count those once. A manual registration remains a separate source.
  const explicit = entries.filter(item => item.source === "connector");
  const enabled = state?.enabled ?? [];
  // The host flag confirms a connector, but gives no key for legacy installs.
  // Keep a single explicit managed key when available.
  const inferred = hostConnector && !explicit.length && !enabled.length ? ["synoframe"] : enabled;
  for (const server of inferred) {
    if (explicit.some(item => item.server === server)) continue;
    const disabled = keys.has("plugin:synoframe:" + server) ||
      (keys.has(server) && !entries.some(item => item.server === server));
    add("connector", disabled, false, undefined, server);
  }
  if (!explicit.length && !inferred.length && (state || bundled)) {
    const server = state?.off[0] ?? "synoframe";
    add("connector", !!state || keys.has("plugin:synoframe:" + server) ||
      (keys.has(server) && !entries.some(item => item.server === server)), false, undefined, server);
  }
  if ((hostConnector || enabled.length) && !entries.some(item => item.source === "connector" && !item.disabled)) uncertain = true;
  const accounted = entries.filter(item => item.source === "connector").length;
  for (let i = accounted; i < installed.length; i++) add("plugin", pluginDisabled || !!state?.off.length);
  // A disabled key can outlive its cached entry. Never start a fallback on that basis.
  if (!entries.length && (pluginDisabled || keys.has(standaloneServer))) add("plugin", true);
  if (!entries.length && services.some(id => keys.has(id))) uncertain = true;
  entries.sort((a,b) => Number(a.disabled) - Number(b.disabled) ||
    Number(b.source === "connector") - Number(a.source === "connector"));
  if (entries[0]?.source === "connector") standardWorkBuddy = false;
}

// Only inspect the manifest of the single cached version of an explicitly
// configured plugin. Do not follow paths supplied by a marketplace manifest.
function codexPluginServer(root,name) {
  const market = /^synoframe@([a-zA-Z0-9_-]+)$/.exec(name)?.[1];
  if (!market) return;
  const dir = join(root,"plugins","cache",market,"synoframe");
  try {
    const versions = readdirSync(dir,{withFileTypes:true}).filter(d=>d.isDirectory() && stable.test(d.name));
    if (versions.length !== 1) return;
    const base = join(dir,versions[0].name);
    const meta = read(join(base,".codex-plugin","plugin.json"),JSON.parse,true);
    if (meta?.name !== "synoframe" || meta.version !== versions[0].name || meta.mcpServers !== "./.mcp.json") return;
    const config = read(join(base,".mcp.json"),JSON.parse,true)?.mcpServers;
    const keys = Object.keys(config ?? {});
    if (keys.length === 1 && services.includes(keys[0]) && object(config[keys[0]])) return keys[0];
  } catch { /* Cache layout is optional. Use live discovery when unclear. */ }
}

const codexOverrides = new Set();
function codex() {
  // Recognize the CLI's normal TOML table layout. Ambiguous syntax needs the host UI.
  const root = process.env.CODEX_HOME || join(home, ".codex");
  if (!isAbsolute(root)) { uncertain = true; return; }
  const text = read(join(root, "config.toml"), String);
  if (!text) return;
  const sections = text.split(/(?=^[ \t]*\[)/m);
  const tables = new Set();
  for (const section of sections) {
    const match = /^\s*\[\s*(mcp_servers|plugins)\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]\s*(?:#.*)?$/m.exec(section);
    if (!match) {
      const env = /^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([\w-]+))\.env\]/.exec(section);
      if (env && tables.has(env[1] || env[2] || env[3])) {
        if (services.includes(env[1] || env[2] || env[3]) &&
            section.trim().split(/\r?\n/).slice(1).some(line=>!/^\s*(?:#.*|SYNOFRAME_ORIGIN\s*=\s*["']https:\/\/synoframe\.com["']|SYNOFRAME_HOST\s*=\s*["']codex["'])?\s*$/.test(line)))
          standardCodex.delete(env[1] || env[2] || env[3]);
        continue;
      }
      if (/^\s*(?:\[.*(?:mcp_servers|plugins)|(?:mcp_servers|plugins)\s*[.=])/m.test(section)
        && /synoframe/i.test(section)) uncertain = true;
      continue;
    }
    const name = match[2] || match[3] || match[4];
    const plugin = match[1] === "plugins";
    if (!plugin) tables.add(name);
    if (plugin ? pluginName.test(name) : services.includes(name.toLowerCase()) || alias.test(section)) {
      // Only a plain CLI registration qualifies for automatic session recovery.
      // An arbitrary command with a package name in its arguments does not.
      if (!plugin && services.includes(name) &&
          /^\s*command\s*=\s*["']npx["']\s*$/m.test(section) &&
          /^\s*args\s*=\s*\[\s*["']-y["']\s*,\s*["']@dcnetio\/synoframe-mcp@\d+\.\d+\.\d+["']\s*\]\s*$/m.test(section) &&
          section.trim().split(/\r?\n/).slice(1).every(line=>/^\s*(?:#.*|(?:command|args)\s*=.*|enabled\s*=\s*true)?\s*$/.test(line))) standardCodex.add(name);
      add(plugin ? "plugin" : "service", /^\s*enabled\s*=\s*false\s*(?:#.*)?$/m.test(section),
        !plugin && /^\s*command\s*=.*\bnpx\b/im.test(section),
        plugin ? undefined : /^\s*args\s*=\s*\[[^\]#]*["']@dcnetio\/synoframe-mcp@(\d+\.\d+\.\d+)["']/m.exec(section)?.[1],
        plugin ? codexPluginServer(root,name) : services.includes(name) ? name : undefined);
    }
  }
  // Codex merges servers by key. An explicit TOML table wins even when
  // disabled. Keep both records visible for diagnostics, never edit either.
  for (const plugin of entries.filter(e => e.source === "plugin" && !e.disabled)) {
    if (!plugin.server) {
      if (entries.some(e=>e.source==="service" && e.disabled)) uncertain = true;
      continue;
    }
    const manual = entries.find(e => e.source === "service" && e.server === plugin.server);
    if (manual) {
      plugin.shadowed = true;
      codexOverrides.add(manual);
      standardCodex.delete(manual.server);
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
  const pin = pkg?.dependencies?.[id];
  const listed = Array.isArray(bundles) && bundles.includes(id);
  let bundleClient;
  if (pin || listed) {
    // A version range or local tarball is not an installed version.
    const base = join(profile,"node_modules",id);
    const installed = read(join(base,"package.json"));
    const version = installed?.name === id ? installed.version : pin;
    let server = typeof version === "string" && stable.test(version) ? serverNameFor(version) : undefined;
    let disabled = !listed;
    if (installed) {
      const patch = read(join(base,"cordis.patch.yml"),String,true);
      let client;
      try {
        const layers = JSON.parse(patch);
        if (Array.isArray(layers) && layers.length === 1 && Array.isArray(layers[0]?.insert) && Object.keys(layers[0]).length === 1) {
          const rows = layers[0].insert.filter(row=>row?.name==="@deepseek-ai/dsh-mcp-client");
          if (rows.length === 1) client = rows[0];
        }
      } catch { /* Do not evaluate unknown bundle formats. */ }
      if (installed.name !== id || installed.dsh?.bundle?.patch !== "./cordis.patch.yml" ||
          client?.id !== standaloneServer || !services.includes(client?.config?.serverName) || client.config.transport !== "stdio" ||
          (client.disabled !== undefined && typeof client.disabled !== "boolean")) uncertain = true;
      server = services.includes(client?.config?.serverName) ? client.config.serverName : undefined;
      disabled ||= client?.disabled === true;
    }
    add("bundle", disabled, false, version, server);
    if (listed && installed && server) bundleClient = entries.at(-1);
  }
  // Recognize an isolated profile switch or the download page's JSON insert.
  // Arbitrary YAML, overrides and mixed patches need host verification.
  for (const file of [join(root, "cordis.patch.yml"), join(profile, "cordis.patch.yml"), join(profile, "cordis.yml")]) {
    const raw = read(file, String);
    if (!/synoframe/i.test(raw || "")) continue;
    let patch;
    try { patch = JSON.parse(raw); } catch { uncertain = true; continue; }
    if (bundleClient && file === join(profile, "cordis.patch.yml") &&
        Array.isArray(patch) && patch.length === 1 && patch[0]?.id === standaloneServer &&
        typeof patch[0].disabled === "boolean" && Object.keys(patch[0]).length === 2) {
      bundleClient.disabled = patch[0].disabled;
      continue;
    }
    const row = patch?.[0]?.insert?.[0];
    const config = row?.config;
    if (file.endsWith("cordis.patch.yml") && Array.isArray(patch) && patch.length === 1 &&
        Object.keys(patch[0] ?? {}).length === 1 && Array.isArray(patch[0]?.insert) && patch[0].insert.length === 1 &&
        row?.id === standaloneServer && row.name === "@deepseek-ai/dsh-mcp-client" &&
        Object.keys(row).every(k => ["id","name","config"].includes(k)) &&
        config?.transport === "stdio" && services.includes(config.serverName) &&
        typeof config.command === "string" && Array.isArray(config.args) &&
        Object.keys(config).every(k => ["serverName","transport","command","args","env"].includes(k))) {
      add("service", false, config.command === "npx", undefined, config.serverName);
    } else uncertain = true;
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
const active = item => !item.disabled && !item.shadowed;
entries.sort((a,b) => Number(active(b)) - Number(active(a)));
const activeCount = entries.filter(active).length;
const registration = activeCount > 1 ? "multiple" : uncertain ? "unknown" :
  !entries.length ? "not_found" : !activeCount ? "disabled" : "configured";
const connectorEntries = entries.filter(item => !item.disabled && item.source === "connector");
const preferConnector = host === "workbuddy" && !uncertain && connectorEntries.length === 1;
const preferredEntry = preferConnector ? connectorEntries[0] :
  registration === "configured" ? entries.find(active) : undefined;
const codexOverride = codexOverrides.has(preferredEntry) ? preferredEntry :
  registration === "disabled" && codexOverrides.size === 1 ? [...codexOverrides][0] : undefined;
const preferredServer = preferredEntry?.server;
// WorkBuddy exposes manual servers as task tools, not marketplace plugins.
// Never construct a tool name from a user-defined alias or profile value.
const preferredSource = preferredEntry?.source;
const manualWorkBuddy = host === "workbuddy" && services.includes(preferredServer) && preferredSource === "service";
const manualCapability = "mcp__" + preferredServer + "__synoframe_get_capabilities";
const pin = preferredEntry?.configuredVersion;
const sessionEligible = !marketplaceFailed && (registration === "not_found" || (registration === "configured" &&
  (standardWorkBuddy || standardCodex.has(preferredServer)) && !!pin && compare(pin,maximumMcpVersionExclusive)<0));
const supplied = remaining[0];
const feed = online ? await getUpdates({refresh:args.includes("--refresh"),readOnly:args.includes("--no-cache-write")}) :
  {source:"local",data:null};
const update = resolvePolicy({skillVersion,minimumMcpVersion,maximumMcpVersionExclusive,expectedVersion},feed,supplied);
function route(base,local) {
  if (preferConnector && !local) return "update_connector";
  const configured = entries[0]?.configuredVersion;
  if (local || registration !== "configured") return "review_connector";
  if (preferredSource === "unverified" || codexOverride) return "review_connector";
  if (standardWorkBuddy && compare(configured,maximumMcpVersionExclusive)>=0) return "review_connector";
  if (standardWorkBuddy && update.status==="required" && compare(configured,update.minimum)<0)
    return "upgrade_workbuddy";
  if (preferredSource === "bundle") return "update_connector";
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
  if (online && preferredSource !== "bundle" && entries[0]?.configuredVersion === update.targetVersion && compare(base,update.targetVersion)<0)
    return {...result,action:"reload_and_recheck"};
  if (["normal","important"].includes(update.status)) return {...result,action:"offer_update",route:route(base,local)};
  return {...result,action:base===update.targetVersion?"matched":"compatible"};
}
// Guidance only. A local inventory cannot navigate a host panel or attest its visibility.
function panelStep({action,runningVersion}) {
  if (marketplaceFailed) {
    if (preferredServer) return {step:"verify_runtime",
      nextStep:"保留当前任务的原连接。新任务只核验已有的 " + preferredServer + "，按实际工具来源调用 synoframe_get_capabilities，成功后继续原任务。不重复刷新市场或启动临时副本。"};
    return {step:"check_registration",
      nextStep:"只读核实当前任务的连接器、延迟工具和独立 MCP。停用或状态不明时先核实，独立 Skill 仅在宿主和本机均确认没有服务后再按首次接入流程处理。不要切换 npm 源或清空缓存。"};
  }
  if (codexOverride && (registration === "disabled" || unavailable || !runningVersion))
    return {step:registration === "disabled" ? "check_registration" : unavailable ? "host_recovery" : "verify_runtime",
      nextStep:"Codex 同名手动配置优先。用 codex mcp list 核实 "+codexOverride.server+" 的启用状态和来源。保留原配置和草稿，不自动启用或另装副本。"};
  if (host.startsWith("dsh-") && registration === "disabled")
    return {step:"check_registration",nextStep:"检查当前 DSH profile 的组合包与 MCP 客户端开关。保留其他 profile，不自动启用或重新安装。"};
  if (!preferConnector && !["configured","not_found"].includes(registration))
    return {step:"check_registration",nextStep:"保留已有配置，核实服务开关、来源冲突或读取权限，不启用临时副本。"};
  if (action === "update_skill") return {step:"update_skill",nextStep:"通过原渠道更新 Skill 并复查，不降级 MCP。"};
  if (preferredSource === "unverified" && (unavailable || action === "verify_runtime"))
    return {step:unavailable ? "host_recovery" : "verify_runtime",
      nextStep:"先在 WorkBuddy 核实 synoframe-mcp 属于自定义服务还是旧连接器，使用原来源检查能力或重连。不改配置、不启动副本。"};
  if (preferConnector && (unavailable || action === "verify_runtime"))
    return {step:unavailable ? "host_recovery" : "verify_runtime",
      nextStep:"复用已有任务的原连接。新任务优先核实托管连接器 "+preferredServer+"，同名工具来源不明时先核对，不按名称猜测。只调用该来源的 synoframe_get_capabilities。不可达时通过 WorkBuddy 重连一次，刷新工具并复查。不安装独立服务。"};
  if (unavailable) {
    if (manualWorkBuddy && !sessionEligible) return {step:"host_recovery",
      nextStep:"仅在 WorkBuddy 的 MCP 管理中核实已有的 "+preferredServer+"，单项重连并刷新工具最多一次。用 ToolSearch 的 tool_names 精确查 "+manualCapability+"，核对来源后实际调用。仍缺失则保留草稿并暂停。不要调用市场插件重连、执行配置中的命令、另起副本或换用其他生成工具。"};
    if (!sessionEligible) return {step:"host_recovery",nextStep:"通过原宿主检查并更新已启用的连接器或插件，刷新工具后核实能力，不另装副本。"};
    const missing = registration === "not_found";
    const args = ["ensure",host,...(online ? ["--online"] : []),...(missing ? [] : ["--fixed-tools"])];
    return {step:missing ? "install" : "start",helperArgs:args,
      ...(host==="workbuddy" && (missing || compare(pin,update.minimum)<0) ? {persistArgs:[...args,"--persist"]} : {}),
      nextStep:(host === "workbuddy" && missing ? "先确认当前任务无 SynoFrame 连接器和已有独立服务，再引导下载独立 MCP 并注册为 synoframe-mcp。" : "") +
        "独立 Skill 确认无可用连接后，完整开发且有配置权限时优先 persistArgs 或宿主注册接口，刷新并复查。临时连接使用 helperArgs，默认使用内置右栏，后台再加 --task-input。纯公开查询仅加 --public-only。"};
  }
  if (action === "verify_runtime") return {step:"verify_runtime",nextStep:
    (host==="workbuddy" ? "先查当前任务的 SynoFrame 连接器开关和延迟工具。已启用时追加 --connector-enabled 复查并优先用它，否则复用已有独立服务。" : "") +
    "先发现并调用 synoframe_get_capabilities。已有服务未启动时由助手单项启动或重连一次。仍不可用时用 --workspace --unavailable 复查，不虚构运行版本。"};
  if (standardWorkBuddy && update.status==="required" && ["upgrade_workbuddy","reload_and_recheck"].includes(action))
    return {step:action==="upgrade_workbuddy" ? "repair" : "reload",
      helperArgs:["repair","workbuddy",runningVersion,...(online ? ["--online","--target="+update.targetVersion] : [])],
      nextStep:"仅独立 Skill 在获准范围内自动执行 connect-mcp.mjs 的 helperArgs，按返回结果重连、复核并恢复原任务。已有兼容配置无需写入。托管连接器只用宿主更新。"};
  if (["reload_and_recheck","reload_or_check_binary"].includes(action))
    return {step:"reload",nextStep:"由助手用宿主提供的单项重连一次，刷新工具并复查 serverVersion。仍未生效时检查提供方和原更新渠道，保留当前任务。"};
  if (!["matched","compatible","verify_local_build","offer_update"].includes(action))
    return {step:"resolve_version",nextStep:"按 action 处理版本问题，重新核验运行版本。先核实右栏是否可见，暂缓申请 MCP 邀请。"};
  return {step:"check_panel", nextStep:
    (host === "workbuddy" ? "使用当前任务的内置浏览器工具。不可用时按右栏检查核对宿主设置。" : "核对宿主可见浏览器。") +
    "复用本任务已连接工作台。纯浏览器模式且无会话时调用一次 synoframe_open_widget（presentation=browser），首个工作台地址使用完整 browserUrl（保留 # 片段，勿发到聊天）。核实右栏可见和当前 sessionId 的 requirePage=true 握手后，再调用 synoframe_list_apps 引导登录。"};
}
// Explain only a verified blocker. A saved pin cannot establish which
// executable is running, and a working provider can be hidden by a proxy.
function workspaceGuide({action,runningVersion}) {
  if (marketplaceFailed) {
    const next = preferredServer ? "我会先检查已有的 " + preferredServer + " 能否继续使用。" :
      registration === "disabled" ? "已有服务处于停用状态。如需使用，请在 WorkBuddy 启用原服务后说「继续」。" :
      "我会先检查当前任务能否复用已有服务，不用反复点安装。";
    return {key:"workbuddy_marketplace_failed",message:"WorkBuddy 更新连接器目录失败，尚未确认本次安装成功。" + next};
  }
  if (unavailable) {
    if (codexOverride)
      return {key:"codex_manual_override",message:"Codex 的手动服务 "+codexOverride.server+" 覆盖了同名插件服务。"+
        (codexOverride.disabled ? "手动服务已停用。请在 MCP 设置里核对要使用的来源，保留原工作台和草稿。" :
        "我会先核对手动服务的实际版本和连接状态，无需重装插件。")};
    if (host.startsWith("dsh-") && registration === "disabled")
      return {key:"provider_disabled",message:"当前 DSH "+(host==="dsh-web"?"网页版":"桌面版")+" 的 SynoFrame 已停用。请在这个版本的插件管理中核对组合包和 MCP 客户端，无需重复安装。"};
    if (preferredSource === "unverified") return {key:"provider_unavailable",message:"已发现 synoframe-mcp，暂时无法确认它的安装来源。我会先核对原服务，请保留工作台和草稿。"};
    if (preferConnector) return {key:"provider_unavailable",message:"已找到 "+preferredServer+" 连接器，当前任务还没连上。我会先尝试重连，请保留原工作台和草稿。"};
    if (host === "workbuddy" && registration === "not_found")
      return {key:"install_standalone",message:"当前任务未发现 SynoFrame 连接器或已有服务。可以通过 Node.js 20+ 和 npx 下载独立 MCP，注册为 synoframe-mcp。如出现下载或配置授权提示，请核对后允许。"};
    const messages={
      disabled:"当前任务里的 SynoFrame 已停用。需要继续时，请在宿主中启用原来的 SynoFrame，再回到这里说「继续」。",
      multiple:host === "workbuddy" ? "检测到多个 SynoFrame 服务配置。请保留原工作台和草稿，在 WorkBuddy 中只启用一个服务。新任务推荐 SynoFrame 托管连接器，选好后请说「继续」。" : "发现多个 SynoFrame 配置。我会先核对当前任务用的是哪一个，保留已有配置和草稿。",
      unknown:"还没确认当前任务可用的 SynoFrame 服务。我会先核对连接器状态，暂时不用重新登录。"
    };
    if (messages[registration]) return {key:"provider_"+registration,message:messages[registration]};
    if (manualWorkBuddy && !sessionEligible)
      return {key:"provider_unavailable",message:"本机已配置 "+preferredServer+"，但当前任务还用不了。请在 WorkBuddy 的 MCP 管理中检查 "+preferredServer+" 的连接状态。显示已连接后，新建任务重新选择 SynoFrame，保留原工作台和草稿。"};
    if (registration==="configured" && !sessionEligible)
      return {key:"provider_unavailable",message:"当前任务还没连上已有的 SynoFrame 服务。我会先检查原插件或连接器，请保留工作台页面。"};
    return;
  }
  if (action==="update_skill")
    return {key:"update_skill",message:"当前 Skill 与连接器版本不兼容。请通过原安装渠道更新 SynoFrame 技能，保留已有工作台和草稿。"};
  if (!runningVersion || compare(runningVersion.split("-")[0],update.minimum)>=0) return;
  const stale = action==="reload_and_recheck" && pin && compare(pin,update.minimum)>=0;
  const reason = "当前任务运行的 MCP 是 "+runningVersion.split("-")[0]+"，本版技能需要 "+update.minimum+" 或更高的兼容版本。";
  const step = stale ? "配置已更新，我会先核对当前任务能否重新连接。" :
    "我会先检查原安装渠道的更新方式，请保留当前页面，无需重复登录。";
  return {key:stale?"reload_provider":"update_provider",message:reason+step};
}
const runtime = versionCheck(supplied);
const control = workspace && host === "workbuddy" && !marketplaceFailed ? browserControl() : undefined;
// A failed browser discovery is independent of the MCP registration and
// version. Keep these facts in the report, but offer no repair/install
// commands until the host can navigate and we can recheck the provider.
const panel = browserUnavailable ? {step:"check_browser_control"} : workspace ? panelStep(runtime) : undefined;
if (manualWorkBuddy && panel && !marketplaceFailed && !browserUnavailable &&
    ["verify_runtime","host_recovery"].includes(panel.step)) {
  panel.toolSearch = {tool_names:[manualCapability]};
}
if (control) {
  panel.browserPlugin = browserPlugin;
  panel.browserControl = control;
  if (control !== "disabled" && !browserUnavailable) {
    panel.browserDiscovery = {
      target:"WorkBuddy Browser", type:"desktop",
      discover:["mcp__browser__browsers_list","mcp__browser__browser_info"],
      newTab:"mcp__browser__tabs_new", navigate:"mcp__browser__tab_goto",
      nextStep:"立即与 MCP 并行查找并调用本任务内置浏览器工具。已有工作台复用，否则先打开一个空白右栏，取得 browserUrl 后直接导航。仅当工具缺失时检查宿主插件状态。",
      ifUnavailable:browserPlugin === "listed"
        ? "已有浏览器插件记录，刷新当前任务的浏览器工具一次，仍不可用时在新任务中启用内置浏览器。无需重装 MCP。"
        : "请先通过 WorkBuddy 核实内置浏览器插件。确认缺少时使用设置 → 浏览器中的官方安装入口，按宿主提示授权。不要安装外部浏览器扩展。"
    };
  }
}
let guide = workspace && workspaceGuide(runtime);
if (manualWorkBuddy && unavailable && panel.step === "host_recovery") {
  panel.firstAction = panel.nextStep;
  delete panel.browserDiscovery;
}
if (browserUnavailable || (control === "disabled" && panel.step === "check_panel")) {
  const message = control === "disabled"
    ? "请在 WorkBuddy 设置 → 浏览器开启「允许 WorkBuddy 控制浏览器」，回到原任务说「继续」。"
    : control === "enabled" && browserPlugin === "listed"
    ? "浏览器控制已开启，但当前任务没有可用的内置浏览器工具。请在新任务选择 Browser，再发送「架码快速自检」。"
    : "当前任务无法控制右栏。请在 WorkBuddy 设置 → 浏览器检查内置浏览器插件和控制开关，无需安装 Chrome 扩展。";
  panel.step = "check_browser_control";
  panel.nextStep = "保留原工作台和草稿。不申请邀请、不索要编号、不等待登录。工具恢复后先复查原服务和会话。仅在用户明确选择手动配对时给手动入口。";
  if (browserUnavailable) {
    panel.firstAction = panel.nextStep;
    guide = {key:"workbuddy_browser_unavailable", message};
  } else panel.nextStep = message + panel.nextStep;
}
console.log(JSON.stringify({ host, scope: supplied ? "host-reported-version" : hostConnector ? "host-reported-connector" : "local-config-only", registration, entries,preferredServer,preferredSource,sessionEligible,skillNotice,
  skillVersion, minimumMcpVersion, maximumMcpVersionExclusive, recommendedMcpVersion:expectedVersion,
  expectedVersion, ...(online ? {update} : {}), ...runtime,
  ...(workspace ? {chatGuide:guide,panel:{
    ...(!browserUnavailable && {manualFallback:manualPanelGuide(host)}),
    firstAction: control === "disabled"
      ? "浏览器控制已关闭。保留已连接页面，并行核实 MCP。新连接先引导开启内置浏览器，暂不申请邀请或查询登录状态。"
      : host === "workbuddy"
      ? "先在当前 WorkBuddy 任务展开或复用右侧内置浏览器，同时按 step 核对 MCP。用内置浏览器工具复用健康会话，或将新会话返回的 127.0.0.1 工作台作为首次导航，不预开官网。连上后再引导登录。报告 MCP 运行版本、工作台连接和账号确认进度。内置浏览器工具不可用时先核实浏览器控制并刷新工具，无需抄编号。用户明确选择手动配对时只发当前任务已生成的 manualUrl 或 panelUrl，没有地址时先核实服务。"
      : "先核对 MCP 并准备当前任务的可见内置浏览器，复用已连接会话或直接打开本机工作台。连上后再引导登录。报告 MCP 运行版本、工作台连接和账号确认进度。内置浏览器工具不可用或导航失败时只发当前任务已生成的 manualUrl 或 panelUrl，没有地址时先核实服务。",
    ...panel,
  }} : {}),
  sessionNpx: process.platform==="win32" ? !!bundledNpxCli() : npx,
  nodeMajor: Number(process.versions.node.split(".")[0]), npx, platform: process.platform, arch: process.arch }));
