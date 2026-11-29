/* ChấmPro v17 iOS only — authenticated deletion request, never a silent delete. */
const base='https://mrhien.com/wp-json/champro-ios/v1';
const STORE='champro-sync-private-v1';
const STORE_NAME='credentials';
const encode=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
const $=id=>document.getElementById(id);
async function readDeviceKey(device){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(STORE,1);
  req.onerror=()=>reject(req.error||Error('Không mở được khóa thiết bị'));
  req.onsuccess=()=>{
   const db=req.result;
   if(!db.objectStoreNames.contains(STORE_NAME)){db.close();reject(Error('Chưa liên kết khóa thiết bị'));return;}
   const tx=db.transaction(STORE_NAME,'readonly');
   const get=tx.objectStore(STORE_NAME).get('device:'+device);
   get.onsuccess=()=>{db.close();resolve(get.result||null)};
   get.onerror=()=>{db.close();reject(get.error)};
  };
 });
}
async function post(path,body){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),15000);
 try{
  const res=await fetch(base+path,{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ctrl.signal});
  const json=await res.json().catch(()=>({}));
  if(!res.ok||!json.ok)throw Error(json.message||'Chưa gửi được yêu cầu xóa. Dịch vụ máy chủ có thể chưa triển khai.');
  return json;
 }finally{clearTimeout(timer);}
}
async function submitDeletion(){
 const info=window.champroAccountIdentity;
 if(!info?.wpUserId||!info?.deviceId)throw Error('Vui lòng đăng nhập lại để xác nhận tài khoản.');
 if(!navigator.onLine)throw Error('Cần kết nối Internet để gửi yêu cầu.');
 const uid=Number(info.wpUserId),device=String(info.deviceId);
 const key=await readDeviceKey(device);
 if(!key?.privateKey||key.refreshRegisteredUid!==uid)throw Error('Thiết bị chưa xác minh. Vui lòng đăng nhập lại.');
 const request={wpUserId:uid,deviceId:device};
 const challenge=await post('/delete-challenge',request);
 if(!/^[a-f0-9]{48}$/.test(String(challenge.nonce)))throw Error('Mã thử thách không hợp lệ.');
 const payload=['champro-ios-delete-request-v1',uid,device,challenge.nonce].join('\n');
 const signature=new Uint8Array(await crypto.subtle.sign(
  {name:'ECDSA',hash:'SHA-256'},key.privateKey,new TextEncoder().encode(payload)));
 if(signature.length!==64)throw Error('Chữ ký xác thực sai định dạng.');
 return post('/delete-request',{...request,nonce:challenge.nonce,
  signature:encode(signature),confirm:'DELETE_CHAMPRO'});
}
function attach(){
 const btn=$('cpIosDeleteAccount'),status=$('cpIosDeleteStatus');
 if(!btn||!status)return;
 btn.onclick=async()=>{
  if(!confirm('Yêu cầu xóa tài khoản ChấmPro và dữ liệu liên quan? Tài khoản mrhien.com dùng chung nên cần xác minh phạm vi xóa trước khi xử lý.'))return;
  if(!confirm('Xác nhận gửi yêu cầu xóa. Dữ liệu đã đồng bộ có thể không khôi phục được sau khi xử lý.'))return;
  btn.disabled=true;status.textContent='Đang xác minh quyền sở hữu thiết bị…';
  try{
   const response=await submitDeletion();
   status.textContent='Đã ghi nhận yêu cầu '+response.requestId+'. Đây chưa phải thông báo dữ liệu đã bị xóa. Hãy kiểm tra email để xác minh.';
  }catch(e){status.textContent='Không thể gửi yêu cầu: '+(e?.message||String(e));}
  finally{btn.disabled=false;}
 };
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',attach,{once:true});else attach();
