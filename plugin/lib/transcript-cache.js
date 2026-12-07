import fs from 'node:fs';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
const dir=root=>path.join(root,'data','transcripts');
function files(root){try{return fs.readdirSync(dir(root)).filter(f=>/^[a-f0-9]{64}\.json$/.test(f))}catch(e){if(e.code==='ENOENT')return [];throw e}}
export function cacheStats(root){const names=files(root);return {entries:names.length,bytes:names.reduce((sum,n)=>sum+fs.statSync(path.join(dir(root),n)).size,0)}}
export function clearSpeech(root){for(const n of files(root))fs.rmSync(path.join(dir(root),n),{force:true});return cacheStats(root)}
function signature(file){try{const s=fs.statSync(file);return [path.resolve(file),s.size,s.mtimeMs]}catch{return [file]}}
function cachePath(root,meta,start,config){
  const key=createHash('sha256').update(JSON.stringify([1,meta.bvid,meta.cid,meta.duration,start,signature(config.model),signature(config.binary)])).digest('hex');return path.join(dir(root),key+'.json');
}
export function lookupSpeech(root,meta,start,config){
  if(!config)return null;const p=cachePath(root,meta,start,config);
  try{const b=JSON.parse(fs.readFileSync(p,'utf8'));if(b.kind==='asr'&&b.start===start&&b.end===Math.min(start+60,meta.duration)&&Array.isArray(b.lines)&&b.lines.every(l=>Number.isFinite(l.from)&&typeof l.content==='string')&&Number.isFinite(b.elapsed))return {...b,cached:true}}catch{}
  return null;
}
export async function cachedSpeech(root,meta,start,config,run){
  const hit=lookupSpeech(root,meta,start,config);if(hit)return hit;
  return storeSpeech(root,meta,config,await run());
}
export function storeSpeech(root,meta,config,b){
  const p=cachePath(root,meta,b.start,config);if(b.kind==='asr'){const tmp=p+'.'+randomUUID();try{fs.mkdirSync(dir(root),{recursive:true});fs.writeFileSync(tmp,JSON.stringify(b));fs.renameSync(tmp,p)}catch{fs.rmSync(tmp,{force:true})}}return b;
}
