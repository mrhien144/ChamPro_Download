/** v64 web background transport. Compatible with the existing legacy-v1
 * endpoints; optional summary/photo hashes reduce foreground polling work. */
import {validRecord,resolveRecord,planUpload,syncDecision} from './reconcile.mjs';
import {isExplicitPurge} from '../exam-delete.mjs';
const MAX_RECORDS_PER_POLL=100,PHOTO_LIMIT=2*1024*1024,POLL_MS=1800,FULL_SWEEP_MS=15000;
const order={class:0,student:1,exam:2,result:3};
const pause=()=>Object.assign(Error('Đang chấm bài hoặc phiên đã thay đổi'),{code:'SYNC_PAUSE'});
function online(){return globalThis.navigator?.onLine!==false;}
function visible(){return !globalThis.document?.hidden;}
const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const same=(a,b)=>Boolean(a&&b&&canonical(a.payload)===canonical(b.payload)&&Boolean(a.deleted||a.deletedAt)===Boolean(b.deletedAt));
async function blobHash(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');}
function photoVersion(file){return file?.version??file?.archiveRevision??(file?(String(file.createdAt||'')+':'+String(file.blob?.size||0)):null);}
export class SyncTransport{
 constructor({api,getToken,getLocal,applyRemote,getPhoto,putPhoto,onStatus=()=>{},isBusy=()=>false,enabled=false,classRecords=false,photoVersions=false}){
  if(!api?.startsWith('https://'))throw Error('Đồng bộ yêu cầu HTTPS');
  if(typeof getToken!=='function'||typeof getLocal!=='function'||typeof applyRemote!=='function')throw Error('Thiếu kết nối dữ liệu an toàn');
  Object.assign(this,{api:api.replace(/\/$/,''),getToken,getLocal,applyRemote,getPhoto,putPhoto,onStatus,isBusy});
  this.enabled=Boolean(enabled);this.classRecords=Boolean(classRecords);this.photoVersions=Boolean(photoVersions);
  this.dirty=new Map();this.photos=new Set();this.blocked=new Set();this.blockedPhotos=new Set();this.missingPhotos=new Map();
  this.running=false;this.lastError=null;this.account=null;this.retry=0;this.backoffUntil=0;this.scheduleId=null;this.scheduleAt=0;this.pollTimer=null;this.again=false;this.requests=new Set();
  this.changeStamp=null;this.photoStamp=null;this.lastPull=0;
 }
 key(kind,id){return kind+':'+id;}
 setAccount(account){
  if(this.account===account)return;
  if(this.dirty.size||this.photos.size)throw Error('Cần sao lưu và xử lý dữ liệu tài khoản cũ trước khi đổi tài khoản');
  this.account=account;this.blocked.clear();this.blockedPhotos.clear();this.lastError=null;this.retry=0;this.changeStamp=null;this.photoStamp=null;this.lastPull=0;
 }
 enqueueRecord(record){
  if(!this.enabled||!validRecord(record)||record.kind==='class'&&!this.classRecords)return false;
  const key=this.key(record.kind,record.id);if(this.blocked.has(key))return false;
  this.dirty.set(key,{...record,payload:JSON.parse(JSON.stringify(record.payload))});this.schedule(200);return true;
 }
 enqueuePhoto(id){
  if(!this.enabled||typeof id!=='string'||!/^[a-zA-Z0-9:_-]{1,100}$/.test(id)||this.blockedPhotos.has(id))return false;
  this.photos.add(id);this.schedule(200);return true;
 }
 schedule(delay=250){
  if(!this.enabled)return;
  if(this.running){this.again=true;return;}
  const at=Math.max(Date.now()+delay,this.backoffUntil);
  if(this.scheduleId!==null&&this.scheduleAt<=at)return;
  if(this.scheduleId!==null)clearTimeout(this.scheduleId);
  this.scheduleAt=at;this.scheduleId=setTimeout(()=>{this.scheduleId=null;this.scheduleAt=0;void this.flush();},Math.max(0,at-Date.now()));
 }
 wake(){if(!this.enabled)return;this.backoffUntil=0;this.schedule(0);}
 start(){
  if(!this.enabled)return;
  this.onOnline=()=>this.wake();this.onVisible=()=>{if(visible())this.wake();};this.onFocus=()=>this.onVisible();
  window.addEventListener('online',this.onOnline);window.addEventListener('focus',this.onFocus);window.addEventListener('pageshow',this.onFocus);
  document.addEventListener('visibilitychange',this.onVisible);
  this.pollTimer=setInterval(()=>{if(online()&&visible()&&!this.isBusy())this.schedule(0);},POLL_MS);
  this.schedule(0);
 }
 ensure(){if(!this.enabled||this.isBusy()||!visible()||!online())throw pause();}
 async request(path,method='GET',body=null,type='application/json',extraHeaders={}){
  this.ensure();
  const token=await this.getToken();this.ensure();
  if(!token)throw Object.assign(Error('Cần xác thực lại để đồng bộ'),{status:401});
  const control=typeof AbortController==='function'?new AbortController():null;
  if(control)this.requests.add(control);
  const timer=control?setTimeout(()=>control.abort(),12000):null;
  try{
   const res=await fetch(this.api+path,{method,mode:'cors',credentials:'omit',cache:'no-store',
    headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':type}:{}),...extraHeaders},body,...(control?{signal:control.signal}:{})});
   // A committed POST may finish after capture started; acknowledge its CAS
   // revision without mutating the grading database. GET application checks
   // camera/session again before every record/photos write.
   if(!this.enabled)throw pause();
   if(type==='image/jpeg'&&method==='GET'){
    if(!res.ok)throw Object.assign(Error('Chưa tải được ảnh phiếu'),{status:res.status});
    return {blob:await res.blob(),metadata:res.headers.get('x-champro-photo-meta')||'',sha256:res.headers.get('x-content-sha256')||''};
   }
   const payload=await res.json().catch(()=>null);
   if(!res.ok||!payload?.ok)throw Object.assign(Error(payload?.error||'Lỗi đồng bộ'),{status:res.status,data:payload});
   return payload;
  }finally{if(timer)clearTimeout(timer);if(control)this.requests.delete(control);}
 }
 async acknowledge(key,record,revision){
  const current=this.dirty.get(key);
  if(current===record||current?.hash===record.hash)this.dirty.delete(key);
  else if(current)this.dirty.set(key,{...current,revision});
  this.blocked.delete(key);
  await this.onStatus({kind:'uploaded',record:key,revision,hash:record.hash||null,deleted:record.deleted===true,stillDirty:Boolean(this.dirty.get(key))});
 }
 block(key,remote=null,message=''){
  this.blocked.add(key);this.onStatus({kind:'conflict',record:key,remote,message});
 }
 async uploadRecords(){
  // Class/student/exam precede result/photos; cap one batch so another
  // device's records are not starved by a large imported roster.
  const queue=[...this.dirty].filter(([key])=>!this.blocked.has(key)).sort((a,b)=>order[a[1].kind]-order[b[1].kind]).slice(0,50);
  for(const [key,record] of queue){
   this.ensure();
   try{
    const answer=await this.request(record.kind==='class'?'/api/sync/classes':'/api/sync/records','POST',JSON.stringify(planUpload({record,baseRevision:record.revision})));
    if(!Number.isSafeInteger(answer.revision)||answer.revision<record.revision||answer.revision<1)throw Error('Phiên bản máy chủ không hợp lệ');
    await this.acknowledge(key,record,answer.revision);
   }catch(e){
    if(e.status===409){
     const remote=e.data?.current;
     // Network loss after a successful POST is recoverable without overwrite.
     if(validRecord(remote)&&remote.id===record.id&&remote.kind===record.kind&&same(record,remote)){await this.acknowledge(key,record,remote.revision);continue;}
     this.block(key,remote||null);continue;
    }
    if([400,413].includes(e.status)){this.block(key,null,String(e.message||e));continue;}
    throw e;
   }
  }
  return true;
 }
 async downloadRecords(){
  const all=new Map(),photoIds=new Map(),lists=this.classRecords?['/api/sync/classes','/api/sync/records']:['/api/sync/records'];
  for(const path of lists){
   let offset=0,done=false;
   for(let pageNo=0;pageNo<5000;pageNo++){
    this.ensure();
    const query='?limit='+MAX_RECORDS_PER_POLL+'&offset='+offset+(this.photoVersions&&path.endsWith('/records')?'&photos=1':'');
    const page=await this.request(path+query);
    if(!Array.isArray(page.records))throw Error('Danh sách máy chủ không hợp lệ');
    for(const remote of page.records){
     if(!validRecord(remote)||remote.revision<1||(path.endsWith('/classes')?remote.kind!=='class':remote.kind==='class'))throw Error('Sai giao thức đồng bộ');
     const key=this.key(remote.kind,remote.id);
     // Concurrent insert during offset pagination may repeat a row. Keep the
     // newest revision; next summary/full sweep recovers any shifted row.
     if(!all.has(key)||remote.revision>=all.get(key).revision)all.set(key,remote);
    }
    if(page.nextOffset===null){done=true;break;}
    if(!Number.isSafeInteger(page.nextOffset)||page.nextOffset<=offset||page.nextOffset>500000)throw Error('Phân trang máy chủ không hợp lệ');
    offset=page.nextOffset;
   }
   if(!done)throw Error('Quá nhiều bản ghi; cần phân trang an toàn hơn');
  }
  const rows=[...all.values()].sort((a,b)=>order[a.kind]-order[b.kind]);
  for(const remote of rows){
   this.ensure();
   const key=this.key(remote.kind,remote.id),local=await this.getLocal(remote.kind,remote.id);
   this.ensure();
   if(remote.kind==='result'&&!remote.deletedAt)photoIds.set(remote.id,Object.prototype.hasOwnProperty.call(remote,'photoSha256')?remote.photoSha256:undefined);
   if(isExplicitPurge(remote)){
    if(!local||local.dirty||!local.deletedAt||local.revision<remote.revision)await this.applyRemote(remote);
    this.dirty.delete(key);this.blocked.delete(key);
    if(remote.kind==='exam'){
     for(const [k,v] of [...this.dirty])if(v.kind==='result'&&v.payload.examId===remote.id){this.dirty.delete(k);this.blocked.delete(k);this.photos.delete(v.id);this.blockedPhotos.delete(v.id);}
    }else{this.photos.delete(remote.id);this.blockedPhotos.delete(remote.id);this.missingPhotos.delete(remote.id);}
    continue;
   }
   const dirty=this.dirty.has(key)||local?.dirty===true;
   if(dirty&&local&&same(local,remote)){
    await this.acknowledge(key,{...local,hash:local.hash??this.dirty.get(key)?.hash},remote.revision);continue;
   }
   const decision=resolveRecord({local,remote,dirty});
   if(decision.action==='conflict'){this.block(key,remote);continue;}
   if(this.blocked.has(key))continue;
   if(decision.action==='download'){
    try{this.ensure();await this.applyRemote(remote);}
    catch(e){if(e.code==='SYNC_CONFLICT'){this.block(key,remote,e.message);continue;}throw e;}
   }
  }
  await this.downloadPhotos(photoIds);return true;
 }
 clearResolvedConflict(kind,id){this.blocked.delete(this.key(kind,id));this.schedule();}
 async uploadPhotos(){
  if(typeof this.getPhoto!=='function')return;
  for(const id of [...this.photos].slice(0,10)){
   this.ensure();
   if(this.blockedPhotos.has(id)){this.photos.delete(id);continue;}
   const localResult=await this.getLocal('result',id);if(!localResult||localResult.deletedAt){this.photos.delete(id);continue;}
   if(this.dirty.has(this.key('result',id))||this.blocked.has(this.key('result',id)))continue;
   const file=await this.getPhoto(id);this.ensure();
   if(!file){this.photos.delete(id);continue;}
   if(!(file.blob instanceof Blob)||file.blob.type!=='image/jpeg'||file.blob.size<4||file.blob.size>PHOTO_LIMIT){this.photos.delete(id);this.onStatus({kind:'photo-pending',record:id});continue;}
   const metadata={markers:file.markers,form:file.form,digits:file.digits,examId:file.examId,examCode:file.examCode,angle:file.angle||0,createdAt:file.createdAt};
   const bytes=new TextEncoder().encode(JSON.stringify(metadata));
   if(bytes.length>2000){this.photos.delete(id);this.onStatus({kind:'photo-pending',record:id});continue;}
   const digest=await blobHash(file.blob),header=btoa(String.fromCharCode(...bytes));
   try{
    const answer=await this.request('/api/sync/photo?resultId='+encodeURIComponent(id),'POST',file.blob,'image/jpeg',{'X-Photo-Metadata':header,'X-Photo-Base-Sha256':file.syncedSha256||''});
    if(answer.sha256!==digest)throw Error('Ảnh tải lên không khớp checksum xác nhận');
    const latest=await this.getPhoto(id);
    if(photoVersion(latest)===photoVersion(file))this.photos.delete(id);
    await this.onStatus({kind:'photo-uploaded',record:id,sha256:answer.sha256,version:photoVersion(file)});
   }catch(e){
    if(e.status===409){
     // Server may not yet know the result. Keep a real pending photo until
     // its result record finishes syncing; only a hash conflict is blocked.
     if(e.data&&Object.prototype.hasOwnProperty.call(e.data,'currentSha256')){
      if(e.data.currentSha256===digest){this.photos.delete(id);await this.onStatus({kind:'photo-uploaded',record:id,sha256:digest,version:photoVersion(file)});}
      else{this.photos.delete(id);this.blockedPhotos.add(id);this.onStatus({kind:'photo-conflict',record:id,remote:e.data.currentSha256});}
     }else if(!await this.getLocal('result',id)){this.photos.delete(id);this.onStatus({kind:'photo-pending',record:id});}
    }else if([400,413].includes(e.status)){this.photos.delete(id);this.onStatus({kind:'photo-pending',record:id});}
    else throw e;
   }
  }
 }
 async downloadPhotos(resultIds){
  if(typeof this.getPhoto!=='function'||typeof this.putPhoto!=='function')return;
  // Also accept Set/array from older host integrations. Undefined hash means
  // legacy Worker: fetch missing photos, never guess at replacement.
  const manifest=resultIds instanceof Map?resultIds:new Map([...resultIds].map(id=>[id,undefined]));
  for(const [id,remoteSha] of manifest){
   this.ensure();
   if(this.blocked.has(this.key('result',id))||!await this.getLocal('result',id))continue;
   const local=await this.getPhoto(id);this.ensure();
   if(remoteSha===null){if(local&&!this.blockedPhotos.has(id))this.enqueuePhoto(id);continue;}
   if(local){
    if(remoteSha===undefined||remoteSha===local.syncedSha256)continue;
    const localSha=await blobHash(local.blob);
    if(localSha===remoteSha){this.blockedPhotos.delete(id);this.photos.delete(id);await this.onStatus({kind:'photo-uploaded',record:id,sha256:remoteSha,version:photoVersion(local)});continue;}
    // Only a verified unchanged local copy of the former remote hash may
    // be replaced. New/edited photos remain local with a visible conflict.
    if(!local.syncedSha256||localSha!==local.syncedSha256||this.photos.has(id)){
     this.blockedPhotos.add(id);this.photos.delete(id);this.onStatus({kind:'photo-conflict',record:id,remote:remoteSha});continue;
    }
   }else if(remoteSha===undefined&&(this.missingPhotos.get(id)||0)>Date.now())continue;
   try{
    const response=await this.request('/api/sync/photo?resultId='+encodeURIComponent(id),'GET',null,'image/jpeg');
    const meta=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(response.metadata),c=>c.charCodeAt(0))));
    if(!meta||!Array.isArray(meta.markers)||meta.markers.length!==4||meta.markers.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)))||response.blob.type!=='image/jpeg'||response.blob.size<4||response.blob.size>PHOTO_LIMIT)throw Error('Ảnh phiếu đã tải không hợp lệ');
    if(!/^[a-f0-9]{64}$/.test(response.sha256)||await blobHash(response.blob)!==response.sha256)throw Error('Ảnh phiếu không khớp checksum toàn vẹn');
    this.ensure();
    const latest=await this.getPhoto(id);this.ensure();
    if(photoVersion(latest)!==photoVersion(local)||this.photos.has(id)){
     this.blockedPhotos.add(id);this.onStatus({kind:'photo-conflict',record:id,remote:response.sha256});continue;
    }
    // IDB compare-and-set in the web archive closes the final async race.
    await this.putPhoto(id,{...meta,blob:response.blob,syncedSha256:response.sha256},photoVersion(local));
    this.missingPhotos.delete(id);this.blockedPhotos.delete(id);await this.onStatus({kind:'photo-downloaded',record:id});
   }catch(e){
    if(e.status===404){this.missingPhotos.set(id,Date.now()+FULL_SWEEP_MS);continue;}
    if(e.code==='SYNC_CONFLICT'){this.blockedPhotos.add(id);this.onStatus({kind:'photo-conflict',record:id,remote:remoteSha});continue;}
    if(e.status===409)continue;
    throw e;
   }
  }
 }
 async flush(){
  if(!this.enabled||this.running||!this.account||!online()||!visible())return false;
  if(this.isBusy())return false;
  if(Date.now()<this.backoffUntil){this.schedule(this.backoffUntil-Date.now());return false;}
  this.running=true;this.again=false;
  try{
   await this.uploadRecords();this.ensure();
   const status=await this.request('/api/sync/status?summary=1');
   if(status.owner!==this.account||status.enabled!==true)throw Object.assign(Error('Phiên đồng bộ không thuộc tài khoản hiện tại'),{status:403});
   if(status.classRecords===true&&!this.classRecords){this.classRecords=true;await this.onStatus({kind:'capabilities',classRecords:true});this.lastPull=0;}
   this.photoVersions=status.photoVersions===true;
   const stamp=typeof status.changeStamp==='string'?status.changeStamp:null;
   const photos=typeof status.photoStamp==='string'?status.photoStamp:null;
   if(this.lastPull===0||stamp===null||stamp!==this.changeStamp||photos!==this.photoStamp||Date.now()-this.lastPull>=FULL_SWEEP_MS){
    await this.downloadRecords();this.changeStamp=stamp;this.photoStamp=photos;this.lastPull=Date.now();
   }
   await this.uploadPhotos();this.retry=0;this.backoffUntil=0;this.lastError=null;
   this.onStatus({kind:'synced',purgesPending:Number(status.purgesPending||0),conflicts:this.blocked.size+this.blockedPhotos.size,pending:[...this.dirty.keys()].filter(k=>!this.blocked.has(k)).length+this.photos.size});return true;
  }catch(e){
   if(e.code==='SYNC_PAUSE')return false;
   this.lastError=String(e.message||e);this.onStatus({kind:'error',status:e.status||0,message:this.lastError});
   if(syncDecision(e.status||503)==='retry-later'){this.retry=Math.min(6,this.retry+1);this.backoffUntil=Date.now()+Math.min(60000,1200*2**this.retry);}
   else if([401,403].includes(e.status))this.backoffUntil=Date.now()+60000;
   return false;
  }finally{
   this.running=false;
   if(this.enabled&&visible()&&online()&&!this.isBusy()&&(this.again||[...this.dirty.keys()].some(k=>!this.blocked.has(k))||this.photos.size))this.schedule(this.backoffUntil>Date.now()?this.backoffUntil-Date.now():500);
  }
 }
 stop(){
  this.enabled=false;for(const controller of this.requests)controller.abort();this.requests.clear();
  if(this.pollTimer!==null){clearInterval(this.pollTimer);this.pollTimer=null;}
  if(this.scheduleId!==null){clearTimeout(this.scheduleId);this.scheduleId=null;}
  if(this.onOnline)window.removeEventListener('online',this.onOnline);
  if(this.onFocus){window.removeEventListener('focus',this.onFocus);window.removeEventListener('pageshow',this.onFocus);}
  if(this.onVisible)document.removeEventListener('visibilitychange',this.onVisible);
 }
}
