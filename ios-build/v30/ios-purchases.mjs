// iOS-only purchase and account deletion UI; no camera or grader imports.
// The password is used only for explicit reauthentication, never persisted.
const API='https://mrhien.com/wp-json/champro/ios/v1';
const ANNUAL='com.champro.app.pro.annual',LIFETIME='com.champro.app.pro.lifetime';
const $=id=>document.getElementById(id);
let session=null,busy=false,products=[],sessionIdentity=null;
function status(s){$('cpIosStatus').textContent=s;}
function setBusy(v){busy=v;for(const b of $('cpIosPanel').querySelectorAll('button,input'))b.disabled=v;}
function sameIdentity(){
 const id=window.champroAccountIdentity?.wpUserId??null;
 return session&&id===sessionIdentity&&(!id||id===session.wpUserId)&&Date.now()<session.expiresAt*1000;
}
function clearSession(){session=null;products=[];sessionIdentity=null;$('cpIosActions').hidden=true;$('cpIosLogin').hidden=false;}
async function request(path,body,token=null){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const res=await fetch(API+path,{method:'POST',credentials:'omit',cache:'no-store',signal:controller.signal,
   headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok||data.ok!==true)throw Error(data.message||'Máy chủ chưa sẵn sàng. Chưa thực hiện thanh toán.');
  return data;
 }finally{clearTimeout(timer);}
}
function plugin(){const p=globalThis.Capacitor?.Plugins?.ChamProPurchases;if(!p)throw Error('StoreKit chưa khả dụng.');return p;}
function requireSession(){if(!sameIdentity()){clearSession();throw Error('Phiên xác thực đã hết hạn hoặc tài khoản đã đổi. Hãy xác thực lại.');}return session;}
function safeToStart(){
 if(window.champroAppData?.isCameraBusy())throw Error('Hãy dừng camera trước khi mua hoặc khôi phục gói.');
}
async function run(fn){if(busy)return;setBusy(true);try{await fn();}catch(e){status(e.message||'Không hoàn tất thao tác.');}finally{setBusy(false);}}
function renderProducts(){
 for(const [id,button] of [[ANNUAL,'cpIosAnnual'],[LIFETIME,'cpIosLifetime']]){
  const p=products.find(x=>x.id===id);
  const el=$(button);el.hidden=!p||!session?.paymentsReady||!session?.eligible?.includes(id);
  if(p)el.textContent=(id===ANNUAL?'Mua gói 1 năm — ':'Mua gói trọn đời — ')+p.price;
 }
 $('cpIosRestore').hidden=!session?.paymentsReady;
}
async function refresh(){
 // Reuse existing server-signed license flow; never write a local paid flag.
 if(window.champroAccountIdentity?.wpUserId===session?.wpUserId)$('cpRefreshPlan')?.click();
}
async function deliver(t){
 const s=requireSession();
 if(!t||t.accountToken!==s.accountToken||!(/^\d{1,30}$/).test(t.transactionId))throw Error('Giao dịch không thuộc tài khoản đang xác thực.');
 const r=await request('/transaction',{transactionId:t.transactionId},s.token);
 if(r.recorded!==true)throw Error('Máy chủ chưa ghi nhận quyền. Hãy khôi phục giao dịch sau, không mua lại.');
 // Check account again after the network round-trip.
 requireSession();
 await plugin().finish({transactionId:t.transactionId,accountToken:s.accountToken});
 return r;
}
async function recover(sync){
 safeToStart();const s=requireSession();
 if(!s.paymentsReady)throw Error('Máy chủ thanh toán chưa được kích hoạt.');
 const result=await plugin().transactions({accountToken:s.accountToken,sync});
 let delivered=0;
 for(const t of result.transactions||[]){await deliver(t);delivered++;}
 await refresh();
 status(delivered?'Đã đối soát '+delivered+' giao dịch. Quyền sử dụng được xác minh từ máy chủ. Nếu chưa đăng nhập, hãy đăng nhập ChấmPro.':'Không tìm thấy giao dịch Apple của tài khoản này. Gói đã mua trên website vẫn được giữ.');
}
async function buy(id){
 safeToStart();const s=requireSession();
 // Fetch current server eligibility BEFORE presenting Apple's payment sheet.
 const ready=await request('/eligibility',{},s.token);
 requireSession();
 if(!ready.paymentsReady||!ready.eligible?.includes(id))throw Error('Gói chưa sẵn sàng hoặc tài khoản đã có quyền tương ứng.');
 const p=await plugin().purchase({productId:id,accountToken:s.accountToken});
 if(p.status==='cancelled'){status('Đã hủy mua.');return;}
 if(p.status==='pending'){status('Giao dịch đang chờ Apple xác nhận. Hãy khôi phục giao dịch khi được duyệt.');return;}
 if(p.status!=='verified')throw Error('Chưa xác minh được giao dịch.');
 status('Apple đã xác nhận. Đang đồng bộ quyền sử dụng…');
 try{await deliver(p.transaction);await refresh();status('Máy chủ đã ghi nhận giao dịch. Đăng nhập hoặc Cập nhật quyền sử dụng để nhận giấy phép mới.');}
 catch(e){status('Apple đã ghi nhận giao dịch nhưng đồng bộ chưa hoàn tất. Không mua lại; chọn Khôi phục giao dịch. '+e.message);}
}
function boot(){
 if(!$('cpIosPanel'))return;
 $('cpIosLogin').addEventListener('submit',ev=>{ev.preventDefault();void run(async()=>{
  safeToStart();
  const email=$('cpIosEmail').value.trim(),password=$('cpIosPassword').value;
  $('cpIosPassword').value='';
  const identity=window.champroAccountIdentity?.wpUserId??null;
  const s=await request('/session',{email,password});
  if(identity!== (window.champroAccountIdentity?.wpUserId??null)||(identity&&identity!==s.wpUserId))throw Error('Hãy xác thực đúng tài khoản ChấmPro đang sử dụng.');
  session=s;sessionIdentity=identity;
  $('cpIosLogin').hidden=true;$('cpIosActions').hidden=false;
  $('cpIosOwner').textContent='Tài khoản: '+email;
  products=[];renderProducts();
  if(s.paymentsReady){try{products=(await plugin().products()).products||[];}catch(e){status(e.message);renderProducts();return;}}
  renderProducts();
  status(s.paymentsReady?'Chọn gói hoặc khôi phục giao dịch.':'Thanh toán chưa mở. Không có khoản phí nào được thu.');
 });});
 $('cpIosAnnual').onclick=()=>void run(()=>buy(ANNUAL));
 $('cpIosLifetime').onclick=()=>void run(()=>buy(LIFETIME));
 $('cpIosRestore').onclick=()=>void run(()=>recover(true));
 $('cpIosEndSession').onclick=()=>{clearSession();status('Đã kết thúc phiên xác thực.');};
 $('cpIosDelete').onclick=()=>void run(async()=>{
  safeToStart();const s=requireSession();
  if(!confirm('Yêu cầu xóa toàn bộ tài khoản mrhien.com và dữ liệu liên quan? Các dịch vụ khác dùng cùng tài khoản cũng có thể bị ảnh hưởng. Hãy sao lưu trước. Giao dịch Apple không tự hoàn tiền.'))return;
  const result=await request('/delete-account',{confirm:'DELETE_ACCOUNT'},s.token);
  status('Đã tiếp nhận yêu cầu xóa tài khoản. Mã yêu cầu: '+result.requestId+'. Thời hạn dự kiến: '+result.deadline+'. Chưa xóa dữ liệu.');
  clearSession();
 });
 window.addEventListener('champro-account-logout',clearSession);
 window.addEventListener('champro-account-verified',()=>{if(session&&!sameIdentity())clearSession();});
 globalThis.Capacitor?.Plugins?.ChamProPurchases?.addListener?.('transactionChanged',()=>{
  if(session&&sameIdentity()&&!busy&&!$('cpAccountGate')?.hidden&&!window.champroAppData?.isCameraBusy())void run(()=>recover(false));
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
