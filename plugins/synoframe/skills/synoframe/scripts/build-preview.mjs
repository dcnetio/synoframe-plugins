// Run explicitly under the host's normal trusted-project build rules. Never
// invoked by a web page or MCP. No installer, package scripts or server.
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { lstat, realpath, readFile, mkdir, writeFile, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

const htmlTags = new Set(("a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr").split(" "));

// Use the original JSX offsets (1-based), before React, minification or any
// insertion. Like go-js-builder/htmlspec, never decorate custom renderers.
export function locate(ts, path, code) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  const icons = new Set();
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !/^(lucide-react|@ant-design\/icons|react-icons(?:\/.*)?)$/.test(stmt.moduleSpecifier.text)) continue;
    const names = stmt.importClause?.namedBindings;
    if (names && ts.isNamedImports(names)) for (const item of names.elements) icons.add(item.name.text);
  }
  const edits = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source);
      if (htmlTags.has(name) || icons.has(name)) {
        const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
        const attrs = node.attributes.properties;
        for (const attr of attrs) {
          if (ts.isJsxAttribute(attr) && /^data-source-(file|line|col)$/.test(attr.name.getText(source))) {
            edits.push([attr.getStart(source), attr.end, ""]);
          }
        }
        const pos = node.tagName.end;
        edits.push([pos, pos, ` data-source-file={${JSON.stringify("/" + path)}} data-source-line="${line+1}" data-source-col="${character+1}"`]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  let result = "", last = 0;
  for (const [start, end, text] of edits.sort((a,b) => a[0]-b[0])) {
    result += code.slice(last, start) + text;
    last = end;
  }
  return result + code.slice(last);
}

async function directory(path) {
  if (!(await lstat(path)).isDirectory()) throw Error("Expected a real directory");
}

async function readManifest(root, name) {
  const file = join(root, name);
  const stat = await lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat) return;
  if (!stat.isFile() || stat.size > 8 << 20) throw Error("Invalid dependency manifest: " + name);
  return readFile(file);
}

// Read-only preflight. No npm calls, configuration imports or project code.
// An explicit previous export is useful after download_app creates a new
// empty folder for the same application. Never search unrelated projects.
export async function checkEnvironment(root, depsFrom = root, { allDirect = false } = {}) {
  const project = resolve(root), deps = resolve(depsFrom);
  await directory(project);
  await directory(deps);
  // npm may already have unpacked the top-level manifests while still writing
  // transitive modules. Only the installer's own full check runs under its lock.
  if (!allDirect && await lstat(join(deps, ".synoframe-install.lock")).catch(error => {
    if (error.code !== "ENOENT") throw error;
  })) return {ready:false, reason:"install-in-progress"};
  const pkg = await readManifest(project, "package.json");
  if (!pkg) return {ready:false, reason:"missing-package-json"};
  const manifest = JSON.parse(pkg.toString("utf8"));
  if (project !== deps) {
    const other = await readManifest(deps, "package.json");
    if (!other || !pkg.equals(other)) return {ready:false, reason:"different-package-json"};
    for (const name of ["npm-shrinkwrap.json","package-lock.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb"]) {
      const lock = await readManifest(project, name);
      if (lock && !lock.equals((await readManifest(deps, name)) ?? Buffer.alloc(0))) {
        return {ready:false, reason:"different-lockfile", file:name};
      }
    }
  }
  const modules = join(deps,"node_modules");
  const installed = await lstat(modules).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!installed) return {ready:false, reason:"missing-node-modules"};
  if (!installed.isDirectory()) return {ready:false, reason:"invalid-node-modules"};
  const checked = new Set(["typescript","vite","react","react-dom"]);
  // A partial export can still build if unused starter libraries are absent.
  // Vite resolves actual imports. The install planner audits every declared dependency.
  const buildPackages = new Set(["react-is","@types/react","@types/react-dom","lucide-react","react-router-dom",
    "web-dc-api","multiformats","@vitejs/plugin-react","tailwindcss","postcss","autoprefixer"]);
  // Partial previews can omit unused UI packages, but must not reuse stale
  // installations after a major upgrade (e.g. the v3 and v4 panel APIs).
  const checkIfInstalled = new Set(["i18next","react-i18next","framer-motion","react-resizable-panels",
    "antd","@ant-design/icons","@ant-design/v5-patch-for-react-19"]);
  const declared = name => manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
  for (const name of Object.keys({...manifest.dependencies,...manifest.devDependencies})) {
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) throw Error("Invalid dependency name");
    if (allDirect || buildPackages.has(name) || checkIfInstalled.has(name)) checked.add(name);
  }
  const missing = [], versions = {};
  let sdk;
  for (const name of checked) {
    const data = await readManifest(modules, name + "/package.json");
    if (!data) {
      if (allDirect || !checkIfInstalled.has(name)) missing.push(name);
    } else {
      const pkg = JSON.parse(data);
      versions[name] = pkg.version;
      if (name === "web-dc-api") sdk = pkg;
    }
  }
  // After an interrupted npm extraction the manifest may precede the actual
  // browser module or declarations. Inspect paths without executing the package.
  if (sdk && (!/^\d+\.\d+\.\d+$/.test(declared("web-dc-api")) || sdk.version === declared("web-dc-api"))) {
    const entry = sdk.exports?.["."] ?? sdk.exports;
    const runtime = typeof entry === "string" ? entry :
      entry?.import?.default ?? entry?.import ?? sdk.module ?? entry?.default ?? sdk.main;
    const types = entry?.import?.types ?? entry?.types ?? sdk.types ?? sdk.typings;
    for (const [field, value] of [["runtime", runtime], ["types", types]]) {
      const path = typeof value === "string" && value.replace(/^\.\//,"");
      if (!path || !/^[\w./-]+$/.test(path) || path.split("/").some(part => !part || part.startsWith("."))) {
        return {ready:false, reason:"incomplete-sdk", field};
      }
      const info = await lstat(join(modules,"web-dc-api",path)).catch(error=>{
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      });
      if (!info?.isFile() || !info.size) return {ready:false, reason:"incomplete-sdk", field};
    }
  }
  if (missing.length) return {ready:false, reason:"missing-packages", missing};
  // A matching manifest or lockfile does not guarantee a fresh installation.
  for (const name of checked) {
    if (!Object.hasOwn(versions, name)) continue;
    const actual = versions[name];
    const expected = /^\d+\.\d+\.\d+$/.test(declared(name)) ? declared(name) : undefined;
    if (expected && actual !== expected) {
      return {ready:false, reason:"version-mismatch", name, expected, actual};
    }
    if (name === "react-dom" && (!versions.react || actual !== versions.react)) {
      return {ready:false, reason:"version-mismatch", name, expected:versions.react, actual};
    }
  }
  // npm may hoist dag-pb or nest it under a UnixFS dependency. A stale
  // codec can break reads even when the SDK and root multiformats match.
  const codec = "@ipld/dag-pb";
  const rule = manifest.overrides?.[codec];
  const pin = typeof rule === "string" ? rule : rule?.["."];
  if (sdk && /^\d+\.\d+\.\d+$/.test(pin)) {
    for (const parent of ["", "web-dc-api", "@helia/unixfs", "ipfs-unixfs-importer", "ipfs-unixfs-exporter"]) {
      const base = parent ? join(modules, parent, "node_modules") : modules;
      const data = await readManifest(base, codec + "/package.json");
      if (!data) continue;
      const actual = JSON.parse(data).version;
      if (actual !== pin) return {ready:false, reason:"version-mismatch", name:codec, expected:pin, actual};
    }
  }
  return {ready:true, node:process.versions.node, vite:versions.vite, reused:project !== deps};
}

// Published MCP 0.3.8 serves the preview as provided. Insert before the SDK
// reads its settings, only in the preview artifact, before hashing it.
export function previewEntry(html) {
  const boot = '<script>if(location.hostname==="127.0.0.1")Object.defineProperty(globalThis,"walletOpenType",{configurable:true,get(){return "iframe"},set(){}});</script>';
  let at = 0;
  // Look only at the prologue, never inside a comment or a later script string.
  for (const tag of [/^<!doctype\s[^>]*>/i, /^<html(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/i, /^<head(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/i]) {
    while (true) {
      at += /^\s*/.exec(html.slice(at))[0].length;
      if (!html.startsWith("<!--", at)) break;
      const end = html.indexOf("-->", at + 4);
      if (end < 0) throw Error("Incomplete preview HTML comment");
      at = end + 3;
    }
    at += tag.exec(html.slice(at))?.[0].length ?? 0;
  }
  if (html.startsWith(boot, at)) return html;
  return html.slice(0, at) + boot + html.slice(at);
}

// Use only installed browsers, never discover a browser through a shell or
// attach to a running user's profile. Windows commonly has Edge but no Chrome.
export function browserCandidates(platform = process.platform, env = process.env) {
  if (platform === "win32") {
    const bases = [...new Set([env["ProgramFiles(x86)"], env.ProgramFiles, env.ProgramW6432, env.LOCALAPPDATA].filter(Boolean))];
    return ["Microsoft/Edge/Application/msedge.exe","Google/Chrome/Application/chrome.exe"]
      .flatMap(path => bases.map(base => join(base,path)));
  }
  if (platform === "darwin") return ["Google Chrome","Microsoft Edge","Chromium"]
    .map(name => "/Applications/"+name+".app/Contents/MacOS/"+name);
  return ["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser","/usr/bin/microsoft-edge"];
}

// Runs inside the disposable page. Do not accept a single frame that
// disappears while the app is loading, or placeholders marked as busy.
function stablePaint(timeout) {
  const start = performance.now();
  let since;
  return new Promise(resolve => {
    function sample() {
      const root = document.getElementById("root") || document.body;
      const visible = document.readyState !== "loading" && root && [root,...root.querySelectorAll("*")].some(el => {
        if (el.matches("script,style,noscript,template") || el.closest('[aria-busy="true"],[role="progressbar"]')) return false;
        if (el.checkVisibility ? !el.checkVisibility({opacityProperty:true, visibilityProperty:true}) :
            getComputedStyle(el).visibility !== "visible") return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 &&
          r.top < innerHeight && r.left < innerWidth &&
          (el.matches("img,svg,canvas,video,input,textarea,button") ||
           Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim()));
      });
      const now = performance.now();
      since = visible ? (since ?? now) : undefined;
      if (visible && now - since >= 300) return resolve(true);
      if (now - start >= timeout) return resolve(false);
      setTimeout(sample, 100);
    }
    sample();
  });
}

const testOrigin = "http://127.0.0.1:4173";
const types = {html:"text/html; charset=utf-8", js:"text/javascript", mjs:"text/javascript",
  css:"text/css", json:"application/json", svg:"image/svg+xml", wasm:"application/wasm"};

// Fresh projects generally have no Playwright. Use a private pipe to a new
// headless process, never expose a debugging port or navigate a user's tab.
async function systemSmoke(exe, timeout, respond, stats) {
  const profile = await mkdtemp(join(tmpdir(),"synoframe-check-"));
  const child = spawn(exe, ["--headless","--no-first-run","--no-default-browser-check",
    "--disable-extensions","--disable-background-networking","--disable-default-apps",
    "--disable-background-timer-throttling","--disable-renderer-backgrounding",
    ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
    "--user-data-dir="+profile,"--no-startup-window","--remote-debugging-pipe"],
    {cwd:profile,stdio:["ignore","ignore","ignore","pipe","pipe"],windowsHide:true});
  const [input, output] = child.stdio.slice(3);
  const closed = new Promise(resolve => child.once("close",resolve));
  const pending = new Map();
  let seq = 0, sessionId, buffer = "", stopped = false, navigating = false;
  function stop() {
    stopped = true;
    for (const {reject} of pending.values()) reject(Error("headless-check-interrupted"));
    pending.clear();
  }
  const timer = setTimeout(stop,timeout+6000);
  child.once("error",stop).once("close",stop);
  input.on("error",stop);
  output.on("error",stop);
  function send(method, params = {}) {
    return new Promise((resolve,reject) => {
      if (stopped) return reject(Error("browser-exited"));
      const id = ++seq;
      pending.set(id,{resolve,reject});
      input.write(JSON.stringify({id,method,params,sessionId})+"\0");
    });
  }
  output.setEncoding("utf8").on("data", chunk => {
    if (stopped) return;
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf("\0")) !== -1) {
      let msg;
      try { msg = JSON.parse(buffer.slice(0,i)); } catch { return stop(); }
      buffer = buffer.slice(i+1);
      const reply = pending.get(msg.id);
      if (reply) {
        pending.delete(msg.id);
        if (msg.error) reply.reject(Error("headless-command-failed"));
        else reply.resolve(msg.result);
      } else if (msg.sessionId === sessionId && msg.method === "Runtime.exceptionThrown") stats.errors++;
      else if (msg.sessionId === sessionId && msg.method === "Fetch.requestPaused") {
        const {requestId,request,resourceType} = msg.params;
        const asset = respond(request.url,request.method,resourceType.toLowerCase());
        const action = asset ? send("Fetch.fulfillRequest",{requestId,responseCode:200,
          responseHeaders:[{name:"Content-Type",value:asset.contentType},
            {name:"Content-Security-Policy",value:"sandbox allow-same-origin allow-scripts; frame-src 'none'; worker-src 'none'"}],
          body:asset.body.toString("base64")}) :
          send("Fetch.failRequest",{requestId,errorReason:"BlockedByClient"});
        action.catch(stop);
      }
    }
  });
  try {
    const {targetId} = await send("Target.createTarget",{url:"about:blank"});
    ({sessionId} = await send("Target.attachToTarget",{targetId,flatten:true}));
    await send("Network.enable");
    await send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await send("Fetch.enable");
    await send("Runtime.enable");
    navigating = true;
    const nav = await send("Page.navigate",{url:testOrigin+"/"});
    if (nav.errorText) throw Error("headless-navigation-failed");
    const {result} = await send("Runtime.evaluate",{
      expression:"("+stablePaint.toString()+")("+Number(timeout)+")",awaitPromise:true,returnByValue:true
    });
    if (typeof result?.value !== "boolean") throw Error("headless-evaluation-failed");
    return result.value;
  } catch (error) {
    if (navigating) throw error;
    return undefined; // Only try another browser if no app code was loaded.
  } finally {
    clearTimeout(timer);
    stop();
    if (child.exitCode === null && child.pid) child.kill();
    await closed;
    await rm(profile,{recursive:true,force:true,maxRetries:4});
  }
}

// Only run explicitly for trusted projects. Render in memory so a candidate
// build never replaces the MCP preview the user is looking at.
export async function smokePreview(assets, modules, timeout = 8000, candidates = browserCandidates()) {
  const stats = {blocked:0,errors:0,missing:0};
  function respond(raw, method, type) {
    let url,name;
    try {
      url = new URL(raw);
      name = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    } catch { stats.missing++; return; }
    if (url.origin !== testOrigin || method !== "GET") { stats.blocked++; return; }
    if (!assets.has(name)) {
      if (["document","script","stylesheet"].includes(type)) stats.missing++;
      else if (name !== "favicon.ico") stats.blocked++;
      return;
    }
    return {body:Buffer.from(assets.get(name)), contentType:types[name.split(".").pop()] || "application/octet-stream"};
  }
  let browser,rendered,watchdog;
  try {
    const {chromium} = await import(pathToFileURL(join(modules,"playwright/index.mjs")).href);
    browser = await chromium.launch({headless:true,timeout:5000});
  } catch { /* A normal app needs no browser dependency. */ }
  try {
    if (browser) {
      const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:false});
      await context.route("**/*", route => {
        const r = route.request();
        const asset = respond(r.url(),r.method(),r.resourceType());
        return asset ? route.fulfill(asset) : route.abort();
      });
      const page = await context.newPage();
      page.on("pageerror", () => stats.errors++);
      await page.goto(testOrigin, {waitUntil:"domcontentloaded",timeout});
      rendered = await Promise.race([page.evaluate(stablePaint,timeout),new Promise((_, reject) => {
        watchdog = setTimeout(() => reject(Error("render-timeout")),timeout+1000);
      })]);
    } else {
      for (const exe of candidates.filter(path => existsSync(path)).slice(0,2)) {
        rendered = await systemSmoke(exe,timeout,respond,stats);
        if (rendered !== undefined) break;
      }
      if (rendered === undefined) return {status:"unavailable", reason:"headless-browser-not-available"};
    }
  } catch {
    // Do not print page content, credentials or browser diagnostics.
    return {status:"inconclusive",reason:"headless-check-interrupted",...stats};
  } finally {
    clearTimeout(watchdog);
    await browser?.close().catch(()=>{});
  }
  const status = stats.missing || stats.errors ? "failed" : rendered ? "rendered" : stats.blocked ? "inconclusive" : "failed";
  return {status, engine:browser ? "playwright" : "system", ...stats};
}

export async function buildPreview(root, paths, depsFrom = root, {smoke = false, testOnly = false} = {}) {
  root = resolve(root);
  await directory(root);
  if (!testOnly && existsSync(join(root, ".synoframe-local.json"))) {
    throw Error("LOCAL_DRAFT: 本机草稿只能用 --test-only 检查。工作台交付请用 synoframe_prepare_app 导出正式工程后迁移，已有源码先下载比对。");
  }
  const files = new Map(), seen = new Set();
  const hash = createHash("sha256");
  let budget = 8 << 20;
  // Same explicit portable source list as sync_app. No workspace scan.
  for (const name of [...paths].sort((a,b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    const key = name.toLowerCase();
    if (seen.has(key) || /[\\:\x00-\x1f]/.test(name) ||
        key.split("/").some(part => !part || part.startsWith(".") || ["node_modules","dist","__proto__"].includes(part))) throw Error("Invalid source path");
    seen.add(key);
    for (let dir=dirname(name); dir!=="."; dir=dirname(dir)) await directory(join(root,dir));
    const stat = await lstat(join(root,name));
    if (!stat.isFile() || stat.size > budget) throw Error("Invalid or oversized source: "+name);
    const data = await readFile(join(root,name));
    if ((budget -= data.length) < 0 || !Buffer.from(data.toString()).equals(data)) throw Error("Expected UTF-8 source within 8 MiB");
    files.set(name,data);
    hash.update(name).update("\0").update(createHash("sha256").update(data).digest());
  }
  for (const file of ["index.html","package.json","src/main.tsx"]) if (!files.has(file)) throw Error("Missing "+file);
  const digest = hash.digest("hex");
  const environment = await checkEnvironment(root, depsFrom);
  if (!environment.ready) throw Error("LOCAL_BUILD_UNAVAILABLE: " + JSON.stringify(environment));
  const modules = join(resolve(depsFrom),"node_modules");
  const { default: ts } = await import(pathToFileURL(join(modules,"typescript/lib/typescript.js")).href);
  const { build } = await import(pathToFileURL(join(modules,"vite/dist/node/index.js")).href);
  const buildId = randomBytes(16).toString("hex");
  const work = await mkdtemp(join(await realpath(tmpdir()),"synoframe-vite-"));
  const previous = process.cwd();
  try {
    // Each run starts from the same bytes, even if a plugin writes into
    // the preview tree. Neither build clears or patches the user's dist.
    async function compile(editable) {
      const stage = join(work, editable ? "preview" : "release");
      for (const [name,data] of files) {
        await mkdir(dirname(join(stage,name)), {recursive:true});
        await writeFile(join(stage,name), data);
      }
      await symlink(modules, join(stage,"node_modules"), process.platform==="win32" ? "junction" : "dir");
      process.chdir(stage);
      const result = await build({
        root: stage, envFile:false, logLevel:"error", base:"/", publicDir:false,
        resolve:{dedupe:["react","react-dom","react-router","react-router-dom"]},
        esbuild:{ jsx:"automatic" },
        build:{ write:false, sourcemap:false, manifest:false, ssrManifest:false, emptyOutDir:false },
        plugins:editable ? [{
          name:"synoframe-preview-locations", enforce:"pre",
          transform(code,id) {
            const name=relative(stage,id).split(sep).join("/");
            if (!files.has(name) || !/\.[jt]sx$/.test(name)) return;
            if (files.get(name).toString().replace(/^\uFEFF/,"")!==code) throw Error("JSX changed before location capture: "+name);
            return locate(ts,name,code);
          },
        }] : [],
      });
      const assets = new Map();
      const publicNames = new Set();
      let remaining = 64 << 20;
      function asset(path, data) {
        if (!path || /[\\:\x00-\x1f?#]/.test(path) || path.split("/").some(part => !part || part.startsWith(".")) ||
            assets.has(path) || !/\.(html|m?js|css|json|webmanifest|wasm|svg|png|jpe?g|webp|gif|ico|avif|woff2?|ttf|otf|mp[34]|webm|ogg|wav)$/i.test(path))
          throw Error("Unexpected output path: "+path);
        const key = path.toLowerCase();
        if (publicNames.has(key) || key.split("/").some(part=>["dist","node_modules","__proto__"].includes(part))) {
          throw Error("Invalid or duplicate preview path: "+path);
        }
        publicNames.add(key);
        if (editable && path === "index.html") data = previewEntry(Buffer.from(data).toString("utf8"));
        if (publicNames.size > 2048 || (remaining -= Buffer.byteLength(data)) < 0) {
          throw Error("Preview exceeds MCP limits (2,048 files, 64 MiB)");
        }
        assets.set(path,data);
      }
      for (const item of result.output) asset(item.fileName,item.type==="chunk"?item.code:item.source);
      for (const [path,data] of files) if (path.startsWith("public/") && (!editable || path!=="public/sw.js")) asset(path.slice(7),data);
      if (!assets.has("index.html")) throw Error("Missing preview entry");
      return assets;
    }
    // Never strip editor markers from
    // minified JS or put the production bundle on the preview HTTP origin.
    const assets = await compile(true);
    const renderCheck = smoke || testOnly ? await smokePreview(assets, modules) : undefined;
    if (renderCheck?.status === "failed") throw Error("PREVIEW_CHECK_FAILED: " + JSON.stringify(renderCheck));
    if (testOnly) return {testOnly:true, renderCheck};
    const release = await compile(false);
    const entries = [...release].map(([name,data]) => [name,Buffer.byteLength(data)]);
    const header = Buffer.from(JSON.stringify({digest,entries})+"\n");
    if (header.length > 1<<20) throw Error("Release manifest too large");
    const bundle = Buffer.concat([header,...[...release.values()].map(data=>Buffer.from(data))]);
    const releaseDigest = createHash("sha256").update(bundle).digest("hex");
    const base=join(root,".synoframe-preview");
    await mkdir(base,{recursive:true});
    await directory(base);
    const out=join(base,buildId);
    await mkdir(out);
    for (const [path, data] of assets) {
      await mkdir(dirname(join(out,path)),{recursive:true});
      await writeFile(join(out,path),data,{flag:"wx"});
    }
    const hashes=Object.fromEntries([...assets].map(([name,data])=>[name,createHash("sha256").update(data).digest("hex")]));
    await writeFile(join(out,".release.bin"), bundle,{flag:"wx"});
    await writeFile(join(out,".manifest.json"), JSON.stringify({digest,hashes,releaseDigest}),{flag:"wx"});
    return {buildId, paths:[...assets.keys()], releaseDigest, ...(renderCheck && {renderCheck})};
  } finally {
    process.chdir(previous);
    await rm(work,{recursive:true,force:true});
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const {values, positionals:[root,...paths]} = parseArgs({
    options:{check:{type:"boolean"}, smoke:{type:"boolean"}, "test-only":{type:"boolean"}, "deps-from":{type:"string"}},
    allowPositionals:true, strict:true,
  });
  if (!root || ([values.check,values.smoke,values["test-only"]].filter(Boolean).length > 1) || (!values.check && !paths.length)) throw Error("Usage: node build-preview.mjs [--check | --test-only | --smoke] [--deps-from PREVIOUS_EXPORT] -- EXPORT_DIR index.html package.json src/main.tsx ...");
  try {
    const result = values.check
      ? await checkEnvironment(root, values["deps-from"])
      : await buildPreview(root, paths, values["deps-from"], {smoke:values.smoke,testOnly:values["test-only"]});
    console.log(JSON.stringify(result));
  } catch (error) {
    const chatGuide=String(error.message).startsWith("PREVIEW_CHECK_FAILED")
      ? {key:"render",message:"页面已经编译，但首屏检查未通过。我会先检查加载和渲染问题，修复后再交付预览。"}
      : {key:"build",message:"本机预览尚未准备好。我会先核对依赖和构建错误，再重新检查页面。"};
    console.error(JSON.stringify({status:"failed",chatGuide,error:error.message}));
    process.exitCode=1;
  }
}
