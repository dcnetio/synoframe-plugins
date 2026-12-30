// A host-local React draft. No MCP session, credentials, account ID or network.
// Copy only explicitly reviewed UI files to a fresh prepare_app export.
import { lstat, mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const marker = ".synoframe-local.json";
const blank = "export default function App() { return null; }";
const entry = "src/App.tsx";
const packageJson = {
  name:"synoframe-local", private:true, type:"module",
  scripts:{build:"vite build", preview:"vite preview --host 127.0.0.1"},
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

export async function initDraft(path) {
  const root=resolve(path);
  await mkdir(root,{recursive:true});
  await directory(root);
  if((await readdir(root)).length) throw Error("Choose a new empty directory for this draft");
  await mkdir(join(root,"src"));
  await mkdir(join(root,"src/app"));
  for(const [file,content] of Object.entries(shell)) await writeFile(join(root,file),content,{flag:"wx"});
  await writeFile(join(root,marker),JSON.stringify({format:"synoframe-local-v1"}),{flag:"wx"});
  return {localOnly:true,status:"local-starter",directory:root,entry,paths:Object.keys(shell)};
}

export async function transferDraft(path,exportDir,paths) {
  const root=resolve(path), dest=resolve(exportDir);
  await directory(root);
  await directory(dest);
  if(JSON.parse(await textFile(root,marker,1024)).format!=="synoframe-local-v1") throw Error("Unknown draft");
  if(!paths.includes(entry)) throw Error("Include src/App.tsx");
  const files=new Map(), seen=new Set();
  let budget=8<<20;
  for(const name of paths) {
    if((name!==entry && !/^src\/app\/.+\.(?:[jt]sx?|css|svg|json)$/.test(name)) ||
      /[\\:\x00-\x1f]/.test(name) || name.split("/").some(part=>!part || part.startsWith(".") ||
        ["node_modules","dist","__proto__"].includes(part.toLowerCase()) || /[. ]$/.test(part)) ||
      seen.has(name.toLowerCase())) throw Error("Invalid or duplicate draft path");
    seen.add(name.toLowerCase());
    const data=await textFile(root,name,budget);
    budget-=data.length;
    files.set(name,data);
  }
  if(!files.get(entry).toString().trim() || files.get(entry).toString().trim()===blank)
    throw Error("Implement the local app first");
  // Never replace the workspace entry, identity or binding files.
  for(const file of ["config/config.json","src/contexts/DCContext.tsx"]) await textFile(dest,file,8<<20);
  if((await readdir(join(dest,"src"))).some(f=>f.toLowerCase()==="app")) throw Error("Fresh export required");
  const file=join(dest,entry);
  const stat=await lstat(file);
  if(!stat.isFile() || stat.nlink!==1 || stat.size>1024) throw Error("Fresh export required");
  const handle=await open(file,"r+");
  try {
    const current=await handle.stat();
    if(current.ino!==stat.ino || current.dev!==stat.dev || (await handle.readFile("utf8")).trim()!==blank)
      throw Error("Fresh export required");
    if(files.size>1) {
      await mkdir(join(dest,"src/app"));
      for(const [name,data] of files) {
        if(name===entry) continue;
        await mkdir(dirname(join(dest,name)),{recursive:true});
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
  return {status:"copied-locally",paths:[...files.keys()],synced:false,published:false};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [mode,root,dest,...paths]=process.argv.slice(2);
  if(mode==="init" && root && !dest) console.log(JSON.stringify(await initDraft(root)));
  else if(mode==="transfer" && root && dest) console.log(JSON.stringify(await transferDraft(root,dest,paths)));
  else throw Error("Usage: local-draft.mjs init EMPTY_DIR | transfer LOCAL_DIR FRESH_EXPORT src/App.tsx [src/app/...]");
}
