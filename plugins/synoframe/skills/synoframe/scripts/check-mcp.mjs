// Read-only hints for a host that could not expose SynoFrame tools.
// Never execute a configured command, load code from a profile or print config values.
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

const host = process.argv[2];
if (!["workbuddy", "codex", "dsh-desktop", "dsh-web"].includes(host)) {
  console.error("Usage: node check-mcp.mjs workbuddy|codex|dsh-desktop|dsh-web");
  process.exit(2);
}
const home = homedir();
const entries = [];
let uncertain = false;
function read(path, parse = JSON.parse) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error();
    const value = parse(readFileSync(path, "utf8"));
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
function add(source, disabled = false, npm = false) {
  entries.push({ source, disabled, npm });
}

function workbuddy() {
  const root = join(home, ".workbuddy");
  const config = read(join(root, "mcp.json"));
  const disabled = config?.disabledMcpServers ?? [];
  if (config && Object.keys(config).length && (!object(config.mcpServers) ||
      !Array.isArray(disabled) || disabled.some(name => typeof name !== "string"))) uncertain = true;
  for (const [name, item] of Object.entries(config?.mcpServers ?? {})) {
    if (!object(item)) { uncertain = true; continue; }
    const command = [item.command, ...(Array.isArray(item.args) ? item.args : [])].filter(v => typeof v === "string").join(" ");
    if (name.toLowerCase() === "synoframe" || alias.test(command)) {
      add("service", item.disabled === true || item.enabled === false ||
        (Array.isArray(disabled) && disabled.some(key => String(key).toLowerCase() === name.toLowerCase())), /\bnpx\b/i.test(command));
    }
  }
  if (Array.isArray(disabled) && disabled.some(key => String(key).toLowerCase() === "synoframe") && !entries.length) uncertain = true;
  const registry = read(join(root, "plugins", "installed_plugins.json"));
  if (registry && !object(registry.plugins)) uncertain = true;
  for (const [key, value] of Object.entries(registry?.plugins ?? {})) {
    if (pluginName.test(key) && (!Array.isArray(value) || value.length)) add("plugin");
  }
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
      if (env && services.has(env[1] || env[2] || env[3])) continue;
      if (/^\s*(?:\[.*(?:mcp_servers|plugins)|(?:mcp_servers|plugins)\s*[.=])/m.test(section)
        && /synoframe/i.test(section)) uncertain = true;
      continue;
    }
    const name = match[2] || match[3] || match[4];
    const plugin = match[1] === "plugins";
    if (!plugin) services.add(name);
    if (plugin ? pluginName.test(name) : name.toLowerCase() === "synoframe" || alias.test(section)) {
      add(plugin ? "plugin" : "service", /^\s*enabled\s*=\s*false\s*(?:#.*)?$/m.test(section),
        !plugin && /^\s*command\s*=.*\bnpx\b/im.test(section));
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
  if (pkg?.dependencies?.[id] || (Array.isArray(bundles) && bundles.includes(id))) add("bundle");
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
console.log(JSON.stringify({ host, scope: "local-config-only", registration, entries,
  nodeMajor: Number(process.versions.node.split(".")[0]), npx, platform: process.platform, arch: process.arch }));
