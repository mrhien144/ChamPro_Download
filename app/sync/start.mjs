import {SyncTransport} from './client.mjs';
import {LegacySyncAdapter} from './legacy-adapter.mjs';
/** Bind the active local namespace only after validating the scoped Worker
 * identity. Scan asynchronously after local saves, never in the OMR callback. */
export async function startSync({api,owner,getToken,getDb,saveDb,getPhoto,putPhoto,listPhotoIds,purgePhotos,isBusy=()=>false,onEvent=()=>{},consent=async()=>false,metaKey}){
 if(!/^wp:[1-9]\d*$/.test(String(owner||'')))throw Error('Chưa xác định tài khoản');
 const adapter=new LegacySyncAdapter({getState:getDb,saveState:saveDb,purgePhotos,metaKey});
 const token=await getToken();if(!token)throw Error('Chưa có phiên bảo mật để đồng bộ');
 const check=await fetch(api+'/api/sync/status?summary=1',{headers:{Authorization:'Bearer '+token},mode:'cors',credentials:'omit',cache:'no-store'});
 const result=await check.json().catch(()=>({}));
 if(!check.ok||!result.ok)throw Object.assign(Error(result.error||'Máy chủ chưa cho phép đồng bộ'),{status:check.status});
 if(result.owner!==owner||result.enabled!==true)throw Error('Phiên đăng nhập không thuộc tài khoản đang lưu');
 adapter.classRecords=result.classRecords===true;
 if(!await adapter.bindOwner(owner,{consent}))return {started:false,reason:'consent-rejected'};
 let active=true,scanning=false,scanAgain=false,timer=null;
 const planScan=(delay=180)=>{if(!active||timer!==null)return;timer=setTimeout(()=>{timer=null;void scan();},delay);};
 const transport=new SyncTransport({
  api,getToken,getLocal:(kind,id)=>adapter.getLocal(kind,id),applyRemote:r=>adapter.applyRemote(owner,r),
  getPhoto:getPhoto?async id=>{const file=await getPhoto(id);return file?{...file,syncedSha256:adapter.meta.photos?.[id]?.sha||''}:null;}:null,
  putPhoto:putPhoto?async(id,photo,expectedVersion)=>{
   const version=await putPhoto(id,photo,expectedVersion);
   adapter.meta.photos[id]={sha:photo.syncedSha256||'',version:typeof version==='string'?version:null,updatedAt:new Date().toISOString()};adapter.store();
  }:null,
  isBusy:()=>!active||isBusy(),enabled:true,classRecords:adapter.classRecords,photoVersions:result.photoVersions===true,
  onStatus:async event=>{
   if(!active)return;
   if(event.kind==='capabilities'){adapter.classRecords=event.classRecords===true;planScan(0);}
   if(event.kind==='uploaded'){
    const i=event.record.indexOf(':'),kind=event.record.slice(0,i),id=event.record.slice(i+1);
    if(await adapter.uploaded(owner,kind,id,event.revision,event.hash,event.deleted))planScan(0);
   }
   if(event.kind==='photo-uploaded'){
    adapter.meta.photos[event.record]={sha:event.sha256,version:event.version??null,updatedAt:new Date().toISOString()};adapter.store();
   }
   onEvent(event);
  }
 });
 transport.setAccount(owner);
 async function scan(){
  if(!active)return;if(scanning){scanAgain=true;return;}
  if(isBusy()||globalThis.document?.hidden){planScan(1000);return;}
  scanning=true;
  try{
   do{
    scanAgain=false;
    for(const row of await adapter.changed(owner)){
     if(!active)return;
     if(!transport.blocked.has(transport.key(row.kind,row.id)))transport.enqueueRecord(row);
    }
   }while(scanAgain&&active&&!isBusy());
  }catch(e){onEvent({kind:'local-error',message:String(e.message||e)});}
  finally{scanning=false;}
 }
 const onLocal=()=>{if(active&&!adapter.incoming)planScan();};
 const onPhoto=e=>{if(active&&e?.detail?.status==='saved'&&typeof e.detail.id==='string')transport.enqueuePhoto(e.detail.id);};
 window.addEventListener('champro-db-updated',onLocal);window.addEventListener('champro-photo-status',onPhoto);
 const wake=()=>{if(active){planScan(0);transport.wake();}};
 await scan();
 if(typeof listPhotoIds==='function'&&getPhoto){
  try{
   for(const id of await listPhotoIds()){
    if(!active)break;
    const local=await getPhoto(id),previous=adapter.meta.photos?.[id];
    if(local&&(!previous?.sha||!previous.version||previous.version!==local.version))transport.enqueuePhoto(id);
   }
  }catch(e){onEvent({kind:'photo-queue-error',message:e.message});}
 }
 transport.start();
 return {started:true,owner,transport,adapter,wake,stop(){active=false;clearTimeout(timer);transport.stop();window.removeEventListener('champro-db-updated',onLocal);window.removeEventListener('champro-photo-status',onPhoto);}};
}
