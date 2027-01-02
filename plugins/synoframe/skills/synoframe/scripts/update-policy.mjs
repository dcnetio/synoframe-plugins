// Signed version data only. Never accept package names, URLs or commands from a feed.
import { createPublicKey, randomUUID, verify } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const publicKey = "MCowBQYDK2VwAyEAXkHPpUiE+ZdnwnVdiotTA6mUqBjhBGJ05XdzgGubgdw=";
const key = createPublicKey({key:Buffer.from(publicKey,"base64"), format:"der", type:"spki"});
export const feedUrl = "https://get.baybird.cn/synoframe/versions.json";
export const stable = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
export function compare(a,b) {
  const parts = b.split(".").map(Number);
  return a.split(".").map((n,i) => Number(n)-parts[i]).find(Boolean) ?? 0;
}
// Registration names only. The WorkBuddy managed connector keeps its original key.
export const standaloneServer = "synoframe-mcp";
export const serverNameFor = version => compare(version,"0.3.23") < 0 ? "synoframe" : standaloneServer;
const hour = 3600000;
const limit = 16384;
const valid = v => typeof v === "string" && stable.test(v);
function requireValid(ok) { if (!ok) throw Error("INVALID_UPDATE_MANIFEST"); }
function exact(obj, fields) {
  requireValid(obj && Object.keys(obj).sort().join(" ") === fields.split(" ").sort().join(" "));
}

export function verifyManifest(doc, now = Date.now()) {
  const {signature,...data} = doc;
  requireValid(typeof signature === "string" && /^[A-Za-z0-9+/]{86}==$/.test(signature) &&
    verify(null,Buffer.from(JSON.stringify(data)),key,Buffer.from(signature,"base64")));
  exact(data,"schema issuedAt expiresAt skill mcp");
  const {schema,issuedAt,expiresAt,skill,mcp} = data;
  requireValid(schema === "synoframe-updates/v1" && Number.isSafeInteger(issuedAt) && Number.isSafeInteger(expiresAt) &&
    issuedAt <= now + 300000 && expiresAt > now && expiresAt > issuedAt && expiresAt-issuedAt <= 90*24*hour);
  exact(skill,"latest");
  exact(mcp,"latest recommended minimum importance releaseNotes");
  requireValid([skill.latest,mcp.latest,mcp.minimum,mcp.recommended].every(valid) &&
    compare(mcp.latest,mcp.recommended) >= 0 && compare(mcp.recommended,mcp.minimum) >= 0 &&
    ["normal","important"].includes(mcp.importance) && typeof mcp.releaseNotes === "string" &&
    mcp.releaseNotes.length <= 240 && !/[\p{Cc}\p{Cf}]/u.test(mcp.releaseNotes));
  return data;
}

export async function downloadManifest(request=fetch) {
  const response = await request(feedUrl, {redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(2500)});
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error("MANIFEST_UNAVAILABLE");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    requireValid(length <= limit);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function readCache(path, now) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > limit*2) return;
    const {checkedAt,doc,failed} = JSON.parse(readFileSync(path,"utf8"));
    if (!Number.isSafeInteger(checkedAt) || checkedAt > now) return;
    return {checkedAt,doc,failed,data:doc ? verifyManifest(doc,now) : null};
  } catch { return; }
}
function cache(dir,path,checkedAt,doc,failed) {
  const temp = path+"."+randomUUID();
  try {
    mkdirSync(dir,{recursive:true,mode:0o700});
    if (!lstatSync(dir).isDirectory()) return;
    writeFileSync(temp,JSON.stringify({checkedAt,doc,failed}),{flag:"wx",mode:0o600});
    renameSync(temp,path);
  } finally { rmSync(temp,{force:true}); }
}

// No profile, host, installation version or account data is sent.
export async function getUpdates({request=fetch,now=Date.now(),refresh=false,readOnly=false,
  dir=join(homedir(),".cache","synoframe")}={}) {
  const path = join(dir,"versions-v1.json");
  const saved = readCache(path,now);
  if (!refresh && saved && now-saved.checkedAt < (saved.failed ? hour/4 : 6*hour))
    return {source:!saved.data?"offline":saved.failed?"cached_fallback":"cache",data:saved.data};
  let doc, data, source;
  try {
    doc = await downloadManifest(request);
    data = verifyManifest(doc,now);
    const previous = readCache(path,now)?.data ?? saved?.data;
    if (previous) requireValid(data.issuedAt > previous.issuedAt ||
      (data.issuedAt === previous.issuedAt && JSON.stringify(data) === JSON.stringify(previous)));
    source = "online";
  } catch {
    const previous = readCache(path,now) ?? saved;
    data = previous?.data ?? null;
    doc = previous?.doc ?? null;
    source = data ? "cached_fallback" : "offline";
  }
  if (!readOnly) {
    try { cache(dir,path,now,doc,source!=="online"); } catch { /* Unwritable cache must not break a session. */ }
  }
  return {source,data};
}

// A signed recommendation can tighten the minimum but never relax local compatibility.
export function resolvePolicy(local,feed,running) {
  const {skillVersion,minimumMcpVersion,maximumMcpVersionExclusive,expectedVersion} = local;
  const {data,source} = feed;
  const remote = data?.mcp;
  const minimum = remote && compare(remote.minimum,minimumMcpVersion)>0 ? remote.minimum : minimumMcpVersion;
  const target = [expectedVersion,remote?.recommended].filter(v => v && compare(v,minimum)>=0 &&
    compare(v,maximumMcpVersionExclusive)<0).sort((a,b)=>compare(b,a))[0] ?? null;
  const base = valid(running) ? running : undefined;
  const required = !!base && compare(base,minimum)<0;
  const newer = !!base && !!target && compare(base,target)<0 && target===remote?.recommended;
  const status = !target || (base && compare(base,maximumMcpVersionExclusive)>=0) ? "update_skill" :
    !base ? "verify_runtime" : required ? "required" : newer ? remote.importance : "compatible";
  return {source,minimum,targetVersion:target,status,
    latestSkill:data?.skill.latest,skillUpdateAvailable:!!data && compare(data.skill.latest,skillVersion)>0,
    latestMcp:remote?.latest,releaseNotes:newer ? remote.releaseNotes : undefined,
    expiresAt:data?.expiresAt};
}
