import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const file=root=>path.join(root,'data','frame-settings.json');
export function framesEnabled(root){try{return JSON.parse(fs.readFileSync(file(root),'utf8')).enabled===true}catch{return false}}
export function setFrames(root,enabled){
  if(typeof enabled!=='boolean')throw Error('enabled 必须为布尔值');
  const dest=file(root),tmp=dest+'.'+randomUUID();fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(tmp,JSON.stringify({enabled}));fs.renameSync(tmp,dest);return {enabled};
}
