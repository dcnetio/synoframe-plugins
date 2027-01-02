// A host-local React draft. No MCP session, credentials, account ID or network.
// Copy only explicitly reviewed source and data declarations to a fresh export.
import { lstat, mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const marker = ".synoframe-local.json";
const blank = "export default function App() { return null; }";
const entry = "src/App.tsx";
const packageJson = {
  name:"synoframe-local", private:true, type:"module",
  scripts:{build:"vite build", postbuild:'node -e "console.log(\'SynoFrame 本机构建完成。请在后台检查首屏和关键交互，保留右侧工作台。可见测试前先在聊天说明开发尚未完成和正在检查的项目。构建成功不证明已接入云端。开发规范及 DCAPI 文档无需登录，请核对实际服务代码、配置读取和待配置状态。请切回工作台，调用 synoframe_list_apps 复核当前账号和登录确认。只在聊天向开发者说明实际依赖的配置和未验证项。登录后接续同步草稿和预览，检查配置。\')"', preview:"vite preview --host 127.0.0.1"},
  dependencies:{react:"19.3.1","react-dom":"19.3.1","react-is":"19.3.1","react-router-dom":"7.18.8"},
  devDependencies:{vite:"6.4.6",typescript:"6.0.3","@types/react":"19.3.4","@types/react-dom":"19.3.0"},
};
const shell = {
  "package.json":JSON.stringify(packageJson,null,2),
  "index.html":'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本机预览</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  "tsconfig.json":JSON.stringify({compilerOptions:{jsx:"react-jsx",target:"ES2022",module:"ESNext",moduleResolution:"Bundler"}}),
  "src/main.tsx":'import { createRoot } from "react-dom/client";\nimport { HashRouter } from "react-router-dom";\nimport App from "./App";\ncreateRoot(document.getElementById("root")!).render(<HashRouter><App /></HashRouter>);\n',
  [entry]:blank+"\n",
};

async function directory(path) {
  if (!(await lstat(path)).isDirectory()) throw Error("Expected a directory without symlinks");
}
async function textFile(root,name,budget) {
  for(let parent=dirname(name);parent!==".";parent=dirname(parent)) await directory(join(root,parent));
  const path=join(root,name);
  const info=await lstat(path);
  if(!info.isFile() || info.size>budget) throw Error("Expected a regular source file within the size limit");
  const bytes=await readFile(path);
  if(bytes.length>budget || bytes.includes(0) || !Buffer.from(bytes.toString()).equals(bytes))
    throw Error("Expected UTF-8 text within the size limit");
  return bytes;
}

// Keep these paths aligned with the public workspace contract. Account and
// service binding files are merged separately against the fresh real export.
export function portableDraftPath(name) {
  return typeof name === "string" &&
    (name===entry || /^src\/(?:app|services|components|pages|hooks|styles|layouts|features|routes|views|assets|lib|stores?|i18n)\/.+\.(?:[jt]sx?|css|svg|json)$/.test(name) ||
      /^src\/entities\/[A-Z]\w*\.entity\.ts$/.test(name) || /^src\/scripts\/init_keyvalue_[\w-]+\.json$/.test(name)) &&
    !/[\\:\x00-\x1f]/.test(name) && !name.split("/").some(part=>!part || part.startsWith(".") ||
      ["node_modules","dist","__proto__"].includes(part.toLowerCase()) || /[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

async function existingTarget(root,name) {
  let parent=root;
  const parts=name.split("/");
  for(const [index,part] of parts.entries()) {
    const names=await readdir(parent);
    if(names.some(value=>value.toLowerCase()===part.toLowerCase() && value!==part))
      throw Error("Conflicting destination path: "+name);
    if(!names.includes(part)) return undefined;
    parent=join(parent,part);
    if(index<parts.length-1) await directory(parent);
  }
  return textFile(root,name,8<<20);
}

async function makeParents(root,name) {
  let parent=root;
  for(const part of name.split("/").slice(0,-1)) {
    parent=join(parent,part);
    try { await mkdir(parent); } catch(error) { if(error.code!=="EEXIST") throw error; }
    await directory(parent);
  }
}

export async function initDraft(path) {
  const root=resolve(path);
  await mkdir(root,{recursive:true});
  await directory(root);
  if((await readdir(root)).length) throw Error("Choose a new empty directory for this draft");
  await mkdir(join(root,"src"));
  await mkdir(join(root,"src/app"));
  for(const [file,content] of Object.entries(shell)) await writeFile(join(root,file),content,{flag:"wx"});
  await writeFile(join(root,marker),JSON.stringify({format:"synoframe-local-v1"}),{flag:"wx"});
  return {localOnly:true,status:"local-starter",directory:root,entry,paths:Object.keys(shell),
    dcapiImplementation:"not_verified",rulesRequireLogin:false,developmentRequiresLogin:true,
    workspace:{verified:false,requiresHostBrowser:true,
      nextStep:"若尚未核实当前任务右栏，使用当前任务提供的内置浏览器工具展开 SynoFrame。若不可用，说明限制并保留本机草稿。此脚本只创建文件，不能打开宿主右栏。工具可用时立即检查右栏，勿等依赖安装或构建。"},
    nextStep:"仅在 synoframe_list_apps 核实 signed_in、loginConfirmed=true 和 appListState=ready 后才可编写界面，依赖清单确定后用 install-dependencies.mjs start 后台安装，保留 taskId 继续写代码，首次编译或运行前用 status 检查。宿主不支持后台时到编译前再安装。此入口尚未接入 DCAPI。无需登录即可读取公开规范和 guide/types，按需求实现服务调用与待配置状态。连接或登录失效时暂停开发。不要把本机构建成功报告为云端功能已经可用。"};
}

export async function transferDraft(path,exportDir,paths) {
  const root=resolve(path), dest=resolve(exportDir);
  await directory(root);
  await directory(dest);
  if(JSON.parse(await textFile(root,marker,1024)).format!=="synoframe-local-v1") throw Error("Unknown draft");
  if(!Array.isArray(paths) || !paths.includes(entry)) throw Error("Include src/App.tsx");
  const files=new Map(), seen=new Set(), spelling=new Map();
  let budget=8<<20;
  for(const name of paths) {
    if(!portableDraftPath(name) || [...seen].some(value=>value===name.toLowerCase() ||
      value.startsWith(name.toLowerCase()+"/") || name.toLowerCase().startsWith(value+"/")))
      throw Error("Invalid or duplicate draft path");
    const parts=name.split("/");
    for(let count=1;count<=parts.length;count++) {
      const part=parts.slice(0,count).join("/"), key=part.toLowerCase();
      if(spelling.has(key) && spelling.get(key)!==part) throw Error("Conflicting draft path case");
      spelling.set(key,part);
    }
    seen.add(name.toLowerCase());
    const data=await textFile(root,name,budget);
    budget-=data.length;
    files.set(name,data);
  }
  if(!files.get(entry).toString().trim() || files.get(entry).toString().trim()===blank)
    throw Error("Implement the local app first");
  // Never replace the workspace entry, identity or binding files.
  for(const file of ["config/config.json","src/contexts/DCContext.tsx"]) await textFile(dest,file,8<<20);
  const file=join(dest,entry);
  const stat=await lstat(file);
  if(!stat.isFile() || stat.nlink!==1 || stat.size>1024) throw Error("Fresh export required");
  // Resolve all known collisions before changing App or writing any new file.
  // Reuse identical files, including those left by an interrupted transfer.
  // Differing files need a reviewed merge and must never be overwritten.
  const reusedPaths=[];
  for(const [name,data] of files) {
    if(name===entry) continue;
    const previous=await existingTarget(dest,name);
    if(previous===undefined) continue;
    if(!previous.equals(data)) throw Error("Review and merge destination file first: "+name);
    reusedPaths.push(name);
  }
  const handle=await open(file,"r+");
  try {
    const current=await handle.stat();
    if(current.ino!==stat.ino || current.dev!==stat.dev || (await handle.readFile("utf8")).trim()!==blank)
      throw Error("Fresh export required");
    if(files.size>1) {
      for(const [name,data] of files) {
        if(name===entry || reusedPaths.includes(name)) continue;
        await makeParents(dest,name);
        await writeFile(join(dest,name),data,{flag:"wx"});
      }
    }
    await handle.truncate(0);
    const data=files.get(entry);
    for(let offset=0;offset<data.length;) {
      const {bytesWritten}=await handle.write(data,offset,data.length-offset,offset);
      if(!bytesWritten) throw Error("Incomplete draft transfer");
      offset+=bytesWritten;
    }
  } finally { await handle.close(); }
  return {status:"copied-locally",paths:[...files.keys()],reusedPaths,synced:false,published:false,
    dcapiImplementation:"not_verified",
    nextStep:"保留正式身份、上下文及配置，逐项接入原有 DCAPI 服务调用并合并依赖。执行工作台校验、构建和已授权的同步，不能把文件复制报告为云端功能已验证。"};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [mode,root,dest,...paths]=process.argv.slice(2);
  if(mode==="init" && root && !dest) {
    console.error("常规新应用请在工作台创建后用 synoframe_prepare_app 导出正式工程。只有用户明确要求仅做本机草稿时才可加 --local-only。");
    process.exitCode=1;
  } else if(mode==="init" && root && dest==="--local-only" && !paths.length) console.log(JSON.stringify(await initDraft(root)));
  else if(mode==="transfer" && root && dest) console.log(JSON.stringify(await transferDraft(root,dest,paths)));
  else throw Error("Usage: local-draft.mjs init EMPTY_DIR --local-only | transfer LOCAL_DIR FRESH_EXPORT src/App.tsx [reviewed source, entity and seed paths]");
}
