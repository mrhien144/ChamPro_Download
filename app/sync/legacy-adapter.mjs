/** Offline-first legacy state adapter v64. Keep existing account metadata and
 * hash format; never infer a cloud deletion from a missing local record. */
import {validRecord} from './reconcile.mjs';
import {removeExamData,isExplicitPurge} from '../exam-delete.mjs';
const FIELDS={exam:'exams',student:'students',result:'results',class:'classes'};
const VERSION=1;
const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(x);
const ownerId=x=>/^wp:[1-9]\d*$/.test(String(x||''));
const text=x=>JSON.stringify(x);
const clone=x=>JSON.parse(text(x));
const conflict=message=>Object.assign(Error(message),{code:'SYNC_CONFLICT'});
async function hashText(raw){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)));
 return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}
function validPayload(kind,id,p){
 if(!p||typeof p!=='object'||p.id!==id)return false;
 const s=k=>typeof p[k]==='string';
 if(kind==='class')return s('name')&&p.name.trim().length>0;
 if(kind==='student')return s('sbd')&&s('name')&&s('classroom');
 if(kind==='exam')return s('name')&&s('form')&&p.counts&&p.keys&&p.rules;
 if(kind==='result')return s('examId')&&s('savedAt')&&p.answers&&p.parts&&Number.isFinite(Number(p.score))&&Number.isFinite(Number(p.max));
 return false;
}
export class LegacySyncAdapter{
 constructor({getState,saveState,purgePhotos=async()=>{},metaKey='champro-sync-local-v1',storage=localStorage}){
  if(typeof getState!=='function'||typeof saveState!=='function')throw Error('Thiếu kho dữ liệu chấm cục bộ');
  this.getState=getState;this.saveState=saveState;this.purgePhotos=purgePhotos;this.metaKey=metaKey;this.storage=storage;
  this.meta={schema:VERSION,owner:null,entries:{},photos:{}};
  try{const old=JSON.parse(storage.getItem(metaKey)||'null');if(old?.schema===VERSION&&old.entries&&typeof old.entries==='object'&&(old.owner===null||ownerId(old.owner)))this.meta={...this.meta,...old,photos:old.photos||{}};}catch{}
  this.incoming=false;this.classRecords=false;this.hashCache=new Map();
 }
 store(){this.storage.setItem(this.metaKey,text(this.meta));}
 async bindOwner(owner,{consent=async()=>false}={}){
  if(!ownerId(owner))throw Error('Tài khoản ChấmPro không hợp lệ');
  if(this.meta.owner&&this.meta.owner!==owner)throw Error('Thiết bị còn dữ liệu của tài khoản khác; phải sao lưu và đối chiếu trước khi đổi tài khoản');
  if(this.meta.owner===owner)return true;
  const state=this.getState(),count=Object.values(FIELDS).reduce((n,k)=>n+(state[k]?.length||0),0);
  if(count&&!await consent(count,owner))return false;
  this.meta.owner=owner;this.store();return true;
 }
 assertOwner(owner){if(!ownerId(owner)||this.meta.owner!==owner)throw Error('Chưa liên kết dữ liệu với tài khoản đang đăng nhập');}
 state(){
  const db=this.getState();
  if(db?.schema!==1||!['exams','students','results'].every(k=>Array.isArray(db[k]))||(this.classRecords&&!Array.isArray(db.classes)))throw Error('Kho bài chấm cục bộ không đúng định dạng');
  return db;
 }
 // Snapshot immutable row values before the digest awaits. A queued record
 // must never retain a pointer to the mutable editor/scoring state.
 snapshot(){
  const db=this.state(),rows=new Map();
  for(const [kind,field] of Object.entries(FIELDS).filter(([kind])=>kind!=='class'||this.classRecords))for(const item of db[field]){
   if(!safeId(item?.id))throw Error('Bản ghi cục bộ không có mã hợp lệ');
   const key=kind+':'+item.id;if(rows.has(key))throw Error('Trùng bản ghi cục bộ: '+key);
   const raw=text(item);rows.set(key,{kind,id:item.id,payload:JSON.parse(raw),raw});
  }
  return rows;
 }
 lookup(kind,id){
  const field=FIELDS[kind];if(!field||kind==='class'&&!this.classRecords)return null;
  const item=this.state()[field].find(x=>x.id===id);if(!item)return null;
  const raw=text(item);return {kind,id,payload:JSON.parse(raw),raw};
 }
 async hashRow(row){
  if(!row)return null;
  const key=row.kind+':'+row.id,cached=this.hashCache.get(key);
  if(cached?.raw===row.raw)return cached.sha;
  const sha=await hashText(row.raw);
  this.hashCache.set(key,{raw:row.raw,sha});return sha;
 }
 async changed(owner){
  this.assertOwner(owner);const present=this.snapshot(),updates=[];
  for(const [key,row] of present){
   const digest=await this.hashRow(row),old=this.meta.entries[key];
   if(old?.hash===digest&&!old.deleted)continue;
   updates.push({kind:row.kind,id:row.id,payload:row.payload,revision:old?.revision||0,hash:digest});
  }
  for(const key of this.hashCache.keys())if(!present.has(key))this.hashCache.delete(key);
  // Deliberately NO inferred tombstones. A local backup restore/clear/delete
  // must not erase another device's exam/results/roster in the cloud.
  return updates;
 }
 async getLocal(kind,id){
  const key=kind+':'+id,row=this.lookup(kind,id),entry=this.meta.entries[key];
  if(!row)return entry?.deleted?{kind,id,payload:{},revision:entry.revision,deletedAt:true,hash:null,dirty:false}:null;
  const digest=await this.hashRow(row);
  return {kind,id,payload:row.payload,revision:entry?.revision||0,hash:digest,dirty:!entry||entry.deleted||entry.hash!==digest};
 }
 async uploaded(owner,kind,id,revision,hashValue,deleted=false){
  this.assertOwner(owner);if(!Number.isSafeInteger(revision)||revision<1)throw Error('Phiên bản máy chủ không hợp lệ');
  const key=kind+':'+id,previous=this.meta.entries[key];
  if(previous?.revision>revision)return true; // stale acknowledgement never rewinds the CAS base
  this.meta.entries[key]={revision,hash:hashValue,deleted};this.store();
  const current=this.lookup(kind,id);return (current?await this.hashRow(current):null)!==hashValue;
 }
 async applyRemote(owner,remote){
  this.assertOwner(owner);
  if(!validRecord(remote)||!Number.isSafeInteger(remote.revision)||remote.revision<1)throw conflict('Bản ghi từ máy chủ không hợp lệ');
  const field=FIELDS[remote.kind];if(!field||remote.kind==='class'&&!this.classRecords)throw conflict('Loại dữ liệu chưa hỗ trợ');
  if(!remote.deletedAt&&!validPayload(remote.kind,remote.id,remote.payload))throw conflict('Nội dung từ máy chủ không hợp lệ; đã giữ dữ liệu');
  const key=remote.kind+':'+remote.id,previous=this.meta.entries[key],row=this.lookup(remote.kind,remote.id);
  if(previous?.revision>remote.revision)return false;
  if(isExplicitPurge(remote)){
   // A confirmed deletion is authoritative, unlike ordinary conflicting edits.
   // Remove only this record and its related local, possibly offline results.
   const state=this.state(),examId=remote.kind==='exam'?remote.id:null;
   const {next,removed}=examId?removeExamData(state,examId):{next:{...state,results:state.results.filter(r=>r.id!==remote.id)},removed:[remote.id]};
   this.incoming=true;
   try{
    await this.saveState(next);
    await this.purgePhotos(examId,removed,next.results.map(r=>r.id));
    for(const id of removed){delete this.meta.photos[id];this.hashCache.delete('result:'+id);}
    this.meta.entries[key]={revision:remote.revision,hash:null,deleted:true};
    this.hashCache.delete(key);this.store();return true;
   }finally{this.incoming=false;}
  }
  const currentHash=await this.hashRow(row);
  // Missing local data without explicit cloud deletion is restored; a real
  // local edit, even before the debounce scan, is never overwritten.
  if(row&&(!previous||previous.deleted||previous.hash!==currentHash))throw conflict('Xung đột dữ liệu cục bộ; chưa tải đè '+key);
  const remoteRaw=remote.deletedAt?null:text(remote.payload);
  const remoteHash=remoteRaw===null?null:await hashText(remoteRaw);
  // Re-read after BOTH asynchronous digests. A change made while hashing is
  // protected by byte equality immediately before the synchronous commit.
  if(this.lookup(remote.kind,remote.id)?.raw!==row?.raw)throw conflict('Bản ghi vừa được chỉnh sửa; giữ nguyên '+key);
  if(remote.deletedAt&&remote.kind==='exam'&&this.state().results.some(r=>r.examId===remote.id))throw conflict('Đề có bài đã chấm; không xóa đề từ xa');
  if(remote.deletedAt&&!row){
   this.meta.entries[key]={revision:remote.revision,hash:null,deleted:true};this.store();return false;
  }
  this.incoming=true;
  try{
   const state=this.state(),copy={...state,[field]:[...state[field]]};
   const idx=copy[field].findIndex(x=>x.id===remote.id);
   if(remote.deletedAt){if(idx>=0)copy[field].splice(idx,1);}
   else if(idx>=0)copy[field][idx]=clone(remote.payload);else copy[field].push(clone(remote.payload));
   await this.saveState(copy);
   this.meta.entries[key]={revision:remote.revision,hash:remoteHash,deleted:Boolean(remote.deletedAt)};
   if(remoteRaw!==null)this.hashCache.set(key,{raw:remoteRaw,sha:remoteHash});else this.hashCache.delete(key);
   this.store();return true;
  }finally{this.incoming=false;}
 }
}
