/**
 * ChấmPro WEB background sync. Loaded separately from the grader.
 * Requires proven WordPress session + enabled Worker; never uploads a legacy
 * local dataset without explicit owner confirmation.
 */
import {startSync} from './sync/start.mjs';
import {platformOwner,getWebSyncToken,clearWebSyncToken} from './sync/web-token.mjs';
import {getSheetPhoto,putSheetPhoto,listSheetPhotoIds,sheetPhotoVersion64,removeExamPhotos} from './sheet-photo-store.mjs';
const API='https://champro-sync-staging.luckylove1404.workers.dev';
import {webAccountStorage} from './account-storage.mjs';
let active=null,starting=false,waiting=false,retryAfter=0,sessionEpoch=0;
const byId=id=>document.getElementById(id);
function status(message){
 const home=byId('cpWebAutoSyncHome');if(home)home.textContent='Đồng bộ web ChấmPro: '+message;
 let target=byId('cpWebAutoSyncStatus');
 if(!target){
  const area=byId('page-backup');if(!area)return;
  target=document.createElement('p');
  target.id='cpWebAutoSyncStatus';target.setAttribute('role','status');
  target.className='hint';area.prepend(target);
 }
 target.textContent='Đồng bộ web ChấmPro: '+message;
}
function stop(){
 sessionEpoch++;
 active?.stop();active=null;waiting=false;
 clearWebSyncToken();
}
function report(event){
 if(event.kind==='synced')status(event.purgesPending?'Đang dọn ảnh của bài đã xóa trên máy chủ.':event.conflicts?'Có '+event.conflicts+' xung đột; giữ nguyên dữ liệu, cần đối chiếu.':event.pending?'Đang đồng bộ '+event.pending+' bản ghi/ảnh còn lại…':'Dữ liệu đã kiểm tra và đồng bộ an toàn.');
 else if(event.kind==='conflict'||event.kind==='photo-conflict')
  status('CÓ XUNG ĐỘT: giữ cả bản cục bộ và bản máy chủ; cần đối chiếu trước khi sửa tiếp.');
 else if(event.kind==='error'||event.kind==='local-error'||event.kind==='photo-queue-error')
  status('Chưa đồng bộ: '+String(event.message||'Máy chủ chưa phản hồi').slice(0,160));
 else if(event.kind==='photo-uploaded'||event.kind==='uploaded')
  status('Đã tải dữ liệu lên đám mây theo tài khoản.');
}
async function maybeStart(){
 const owner=platformOwner(),auth=window.champroAuthSession;
 if(!owner){if(active||starting)stop();status('Đăng nhập để đồng bộ. Dữ liệu vẫn lưu riêng trên thiết bị.');return;}
 if(active&&active.owner!==owner)stop();
 if(active||starting||!navigator.onLine||document.hidden||Date.now()<retryAfter)return;
 if(!owner||!auth?.getToken?.()){
  if(active){stop();status('Đã ngừng đồng bộ khi phiên đăng nhập thay đổi. Dữ liệu cục bộ vẫn còn.');}
  return;
 }
 // The owner is only a hint parsed from the existing WordPress session.
 // startSync MUST verify a fresh scoped token with Worker and match result.owner.
 if(active&&active.owner!==owner){stop();}
 if(active)return;
 const app=window.champroAppData;
 if(!app||app.syncOwner!==owner){status('Ứng dụng đang chuẩn bị kho dữ liệu tài khoản.');return;}
 starting=true;
 const epoch=sessionEpoch;
 const assertSession=()=>{if(epoch!==sessionEpoch||platformOwner()!==owner||app.syncOwner!==owner)throw Error('Phiên đồng bộ đã thay đổi');};
 const scopedToken=async()=>{assertSession();const token=await getWebSyncToken();assertSession();return token;};
 try{
  status('Đang kiểm tra quyền đồng bộ D1/R2 theo tài khoản…');
  const result=await startSync({
   api:API,owner,getToken:scopedToken,
   getDb:()=>{assertSession();return app.getDb();},saveDb:next=>{assertSession();if(app.isCameraBusy())throw Object.assign(Error('Đang chấm bài'),{code:'SYNC_PAUSE'});return app.applySyncDb(next);},
   getPhoto:async id=>{assertSession();const photo=await getSheetPhoto(id);assertSession();return photo?{...photo,version:sheetPhotoVersion64(photo)}:null;},
   putPhoto:(id,photo,expected)=>{assertSession();return putSheetPhoto(id,photo,expected,()=>epoch===sessionEpoch&&platformOwner()===owner&&!app.isCameraBusy());},listPhotoIds:()=>{assertSession();return listSheetPhotoIds();},purgePhotos:(examId,ids,kept)=>{assertSession();return removeExamPhotos(examId,ids,kept);},
   isBusy:()=>epoch!==sessionEpoch||platformOwner()!==owner||app.isCameraBusy(),metaKey:webAccountStorage(owner).meta,
   consent:async count=>{
    // This namespace was explicitly selected at account login and is not
    // shared with any anonymous or different account's local records.
    assertSession();return app.syncOwner===owner;
   },
   onEvent:event=>{if(epoch===sessionEpoch&&platformOwner()===owner){report(event);window.dispatchEvent(new CustomEvent("champro-sync-event",{detail:event}));if(event.kind==="synced")setTimeout(()=>{if(epoch===sessionEpoch&&platformOwner()===owner&&!app.isCameraBusy())app.reconcileRoster?.();},0);}}
  });
  if(epoch!==sessionEpoch||platformOwner()!==owner){result?.stop?.();return;}
  if(result?.started){active=result;status('Đã kết nối. Tự đồng bộ khi có mạng và camera rảnh.'+(result.adapter.classRecords?'':' Máy chủ cũ chưa mở lớp trống; đề, học sinh, điểm vẫn đồng bộ.'));}
  else status('Dữ liệu cục bộ chưa được người dùng xác nhận, chưa tải lên đám mây.');
 }catch(e){
  if(e?.status===503||/chưa kích hoạt|chưa (mở|cho phép)|Thiếu cấu hình/.test(String(e.message))){
   retryAfter=Date.now()+300000;
   status('Máy chủ chưa bật đồng bộ. Dữ liệu web vẫn được lưu tại thiết bị.');
  }else {retryAfter=Date.now()+10000;status('Chưa kết nối: '+String(e.message||e).slice(0,160));}
 }finally{starting=false;waiting=false;if(epoch!==sessionEpoch&&platformOwner())void maybeStart();}
}
// These are the auth events from main/platform/licensing/auth-session.js.
 // Never copy the preview account-bridge: main's quota UI already owns login.
window.addEventListener('champro-auth-updated',()=>{const owner=platformOwner();if(active&&active.owner===owner){clearWebSyncToken();active.wake?.();return;}stop();retryAfter=0;void maybeStart();});
window.addEventListener('champro-auth-logout',()=>{
 stop();status('Ngừng đồng bộ. Bài chấm trên thiết bị vẫn được giữ nguyên.');
});
window.addEventListener('focus',()=>{active?.wake?.();void maybeStart();});
window.addEventListener('online',()=>{retryAfter=0;active?.wake?.();void maybeStart();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){active?.wake?.();void maybeStart();}});
setInterval(()=>{if(!active&&!document.hidden&&navigator.onLine)void maybeStart();},10000);
window.addEventListener('load',()=>void maybeStart(),{once:true});
void maybeStart();

async function cloudDelete(kind,examId,resultId){
 const owner=platformOwner(),app=window.champroAppData;
 if(!owner||app?.syncOwner!==owner||!navigator.onLine)throw Error('Hãy kết nối mạng và đăng nhập đúng tài khoản để xóa.');
 stop();const epoch=sessionEpoch;const check=()=>{if(epoch!==sessionEpoch||platformOwner()!==owner||app.syncOwner!==owner)throw Error('Phiên đăng nhập đã thay đổi');};
 try{
  const token=await getWebSyncToken();check();if(!token)throw Error('Phiên xác thực chưa sẵn sàng.');
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const statusResponse=await fetch(API+'/api/sync/status',{headers,cache:'no-store',mode:'cors',credentials:'omit',signal:AbortSignal.timeout(15000)});
  const capability=await statusResponse.json().catch(()=>({}));check();
  if(!statusResponse.ok||capability.owner!==owner||capability[kind==='result'?'resultDelete':'examDelete']!==true)throw Error('Máy chủ chưa mở xóa đồng bộ cho tài khoản này. Dữ liệu chưa bị xóa.');
  const res=await fetch(API+'/api/sync/delete-'+kind,{method:'POST',headers,body:JSON.stringify(kind==='result'?{examId,resultId,confirm:'delete-result'}:{examId,confirm:'delete-exam'}),cache:'no-store',mode:'cors',credentials:'omit',signal:AbortSignal.timeout(30000)});
  const data=await res.json().catch(()=>({}));check();
  if(!res.ok||!data.ok||data.examId!==examId||(kind==='result'&&data.resultId!==resultId))throw Error(data.error||'Chưa xác nhận được máy chủ. Hãy thử lại.');
  return data;
 }finally{retryAfter=0;setTimeout(()=>void maybeStart(),800);}
};
window.champroCloudDeleteExam=examId=>cloudDelete("exam",examId);
window.champroCloudDeleteResult=(resultId,examId)=>cloudDelete("result",examId,resultId);
