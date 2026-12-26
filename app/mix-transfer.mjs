/** Local, account-bound handoff from the Word mixer to ChamPro.
 * This module never writes the account grading DB, sends Word/student data,
 * or puts bearer tokens in the transfer queue. The app acknowledges a
 * transfer only after its existing local save/sync path successfully saves it. */
import {examPoints,PARTS} from './exam-points.mjs';
const PREFIX='champro-mix-transfer-v1-';
const API='https://champro-platform-staging.luckylove1404.workers.dev';
const MAX_PENDING=30,MAX_EXAM_BYTES=31000;
const safeOwner=owner=>typeof owner==='string'&&/^wp:[1-9]\d{0,15}$/.test(owner);
const safeRequest=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const copy=x=>JSON.parse(JSON.stringify(x));
const canon=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canon).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canon(x[k])).join(',')+'}';
const norm=x=>String(x??'').trim().replace(/\s+/gu,' ').normalize('NFC').toLowerCase();
const same=(a,b)=>canon(a)===canon(b);
const defaultSession=()=>globalThis.window?.champroAuthSession;
function tokenOwner(token){
 if(typeof token!=='string'||token.length>4096)return null;
 try{
  const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const p=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'='))),uid=String(p.sub);
  if(p.iss!=='https://mrhien.com'||p.aud!=='champro-platform'||!/^[1-9]\d{0,15}$/.test(uid)||!Number.isSafeInteger(Number(uid))||
     !Number.isSafeInteger(p.exp)||p.exp<=Math.floor(Date.now()/1000))return null;
  return 'wp:'+uid;
 }catch{return null;}
}
export function currentMixedTransferOwner(session=defaultSession()){return tokenOwner(session?.getToken?.());}
/** Verify the actual signed token with the current first-party platform API.
 * Never trust a localStorage owner hint. The response account must be active,
 * match the bearer subject and remain the current browser session. */
export async function verifyMixedTransferOwner(expectedOwner=null,{session=defaultSession(),fetchImpl=globalThis.fetch}={}){
 const token=session?.getToken?.()||await session?.ensure?.();
 const owner=tokenOwner(token);
 if(!owner)throw Error('Hãy đăng nhập tài khoản ChamPro trước khi lưu bộ đáp án.');
 if(expectedOwner!==null&&(!safeOwner(expectedOwner)||owner!==expectedOwner))throw Error('Tài khoản đã thay đổi. Hãy đăng nhập lại đúng tài khoản đã trộn đề.');
 const controller=typeof AbortController==='function'?new AbortController():null;
 const timer=controller?setTimeout(()=>controller.abort(),12000):null;
 let res,data;
 try{
  res=await fetchImpl(API+'/api/me',{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token},...(controller?{signal:controller.signal}:{})});
  data=await res.json().catch(()=>null);
 }catch{throw Error('Chưa kết nối được máy chủ xác thực. Hãy kiểm tra mạng và thử lại.');}
 finally{if(timer)clearTimeout(timer);}
 if(!res.ok||!data?.ok)throw Error('Chưa xác thực được tài khoản ChamPro. Hãy thử lại khi có mạng.');
 if(data.account?.id!==owner||data.account?.status!=='active')throw Error('Tài khoản ChamPro không khớp hoặc chưa được kích hoạt.');
 if(session?.getToken?.()!==token||currentMixedTransferOwner(session)!==owner)throw Error('Phiên đăng nhập vừa thay đổi. Hãy thử lưu lại.');
 return owner;
}
export function mixedTransferKey(owner){
 if(!safeOwner(owner))throw Error('Tài khoản chuyển đề không hợp lệ.');
 return PREFIX+owner.slice(3);
}
const entryKey=(owner,id)=>mixedTransferKey(owner)+':'+id;
function field(value,max,label){
 if(typeof value!=='string')throw Error('Cần nhập '+label+'.');
 const s=value.trim();
 if(!s||s.length>max||/[\u0000-\u001f\u007f]/u.test(s))throw Error('Cần nhập '+label+' hợp lệ (tối đa '+max+' ký tự).');
 return s;
}
function normalizeKey(raw,part,code,n){
 const fail=()=>{throw Error('Mã đề '+code+' · Phần '+part+' · Câu '+n+': đáp án thiếu hoặc không tương thích với ChamPro. Hãy kiểm tra và trộn lại; chưa lưu đề.');};
 if(typeof raw!=='string'||!raw.trim()||raw.length>160||/[\u0000-\u001f\u007f]/u.test(raw))fail();
 const s=raw.trim();
 if(s.toUpperCase()==='ALL')return 'ALL';
 if(part==='I'){
  const v=s.toUpperCase().replace(/[\s,;\/|]/g,'');
  if(!/^[ABCD]{1,4}$/.test(v))fail();
  return [...new Set(v)].join('|');
 }
 if(part==='II'){
  const v=s.toUpperCase().replaceAll('D','Đ').replace(/\s+/g,'');
  if(!/^[ĐS*F]{4}$/.test(v))fail();return v;
 }
 // Native ChamPro short rules accept numeric alternatives. Decimal commas
 // belong to an answer; alternatives use explicit pipes. Preserve numeric
 // value while normalizing only unambiguous notation (+2, −2, .5, -,5).
 const values=s.split('|').map(v=>{
  let n=v.trim().replace(/^−/,'-').replace(/^\+/,'');
  if(/^-?[.,]\d+$/.test(n))n=n.startsWith('-')?'-0'+n.slice(1):'0'+n;
  if(!/^-?\d+(?:[.,]\d+)?$/.test(n))fail();
  return n;
 });
 return values.join('|');
}
function formFor(counts,mode=''){
 const I=counts.I,II=counts.II,III=counts.III;
 if(![I,II,III].every(n=>Number.isInteger(n)&&n>=0)||I+II+III<1)throw Error('Bộ đề không có câu hỏi hợp lệ để chuyển.');
 const form=mode==='120'||(I>40&&!II&&!III)?'120':'three';
 if(form==='120'&&(I>120||II||III)||form==='three'&&(I>40||II>8||III>6))
  throw Error('Bộ đề vượt số câu phiếu ChamPro hỗ trợ (3 phần I≤40, II≤8, III≤6; phiếu 120 chỉ có phần I). Bạn vẫn có thể tải ZIP/Excel.');
 return form;
}
function standardRules(form,counts){
 const raw=form==='120'?{I:10*counts.I,II:0,III:0}:{I:counts.I*.25,II:counts.II,III:counts.III*.25};
 const total=raw.I+raw.II+raw.III;
 const factor=form==='120'||total<=10?1:10/total;
 return examPoints(form,counts,Object.fromEntries(PARTS.map(p=>[p,raw[p]*factor])),'standard');
}
/** Read the exact generated plans, not the original Word questions or the
 * current form controls. Every generated code and answer is accounted for. */
export function mixedAnswersFromPlans(plans,codes,{mode=''}={}){
 if(!Array.isArray(plans)||!Array.isArray(codes)||!codes.length||codes.length!==plans.length||codes.length>40)throw Error('Chưa có bộ mã đề đã trộn.');
 const ids=codes.map(String),digits=ids[0].length;
 if(![3,4].includes(digits)||new Set(ids).size!==ids.length||ids.some(x=>!new RegExp('^\\d{'+digits+'}$').test(x)))throw Error('Bộ mã đề không hợp lệ (cần mã khác nhau, đủ 3 hoặc 4 chữ số).');
 const counts={};
 for(const p of PARTS){if(!Array.isArray(plans[0]?.order?.[p]))throw Error('Bộ đề chưa có cấu trúc đủ các phần.');counts[p]=plans[0].order[p].length;}
 const form=formFor(counts,mode),keys={};
 for(let j=0;j<ids.length;j++){
  const plan=plans[j],code=ids[j],key={};
  if(!plan?.answer||typeof plan.answer!=='object')throw Error('Mã '+code+' chưa có bảng đáp án.');
  for(const p of PARTS){
   if(!Array.isArray(plan.order?.[p])||plan.order[p].length!==counts[p])throw Error('Số câu của mã '+code+' không giống mã đầu tiên.');
   key[p]=[];
   for(let n=1;n<=counts[p];n++){
    // If the mixer retained a structural uncertainty marker, never convert a
    // guessed key into an apparently complete grading answer. Its original
    // ZIP/QR output remains available to teachers for correction.
    const unit=plan.order[p][n-1],parsed=unit?.q?.parsed;
    if(parsed&&p==='II'&&(parsed.tfUncertain||!Array.isArray(parsed.items)||parsed.items.length!==4))
     throw Error('Mã đề '+code+' · Phần II · Câu '+n+': chưa xác định đủ bốn ý Đúng/Sai. Hãy kiểm tra Word.');
    if(parsed&&p==='I'&&(!Array.isArray(parsed.options)||parsed.options.length!==4))
     throw Error('Mã đề '+code+' · Phần I · Câu '+n+': chưa xác định đủ bốn phương án. Hãy kiểm tra Word.');
    key[p].push(normalizeKey(plan.answer[p+'-'+n],p,code,n));
   }
  }
  keys[code]=key;
 }
 const scoring=standardRules(form,counts);
 return {form,digits,counts,keys,rules:scoring.rules,points:scoring.points,total:scoring.total};
}
function checkedExam(exam,requestId){
 if(!exam||typeof exam!=='object'||Array.isArray(exam)||exam.id!=='mix-'+requestId||
  Object.keys(exam).some(k=>!['id','name','subject','gradeClass','form','digits','counts','rules','keys'].includes(k)))throw Error('Nội dung chuyển đề không hợp lệ.');
 const name=field(exam.name,120,'tên kỳ kiểm tra'),subject=field(exam.subject,60,'môn học'),gradeClass=field(exam.gradeClass,40,'lớp');
 if(![3,4].includes(exam.digits)||!['three','120'].includes(exam.form))throw Error('Mẫu phiếu hoặc số chữ số mã đề không hợp lệ.');
 const counts={};for(const p of PARTS){if(!Number.isInteger(exam.counts?.[p]))throw Error('Cấu trúc số câu không hợp lệ.');counts[p]=exam.counts[p];}
 if(formFor(counts,exam.form==='120'?'120':'')!==exam.form)throw Error('Mẫu phiếu không khớp số câu.');
 const entries=Object.entries(exam.keys||{});if(!entries.length||entries.length>40)throw Error('Bộ đáp án không có mã đề hợp lệ.');
 const keys={};
 for(const [code,source] of entries){
  if(!new RegExp('^\\d{'+exam.digits+'}$').test(code))throw Error('Mã đề không hợp lệ: '+code);
  const key={};for(const p of PARTS){
   if(!Array.isArray(source?.[p])||source[p].length!==counts[p])throw Error('Mã đề '+code+' thiếu đáp án phần '+p+'.');
   key[p]=source[p].map((v,i)=>normalizeKey(v,p,code,i+1));
  }keys[code]=key;
 }
 // Reconstruct known native-compatible rule set, no arbitrary rule injection.
 const rules=standardRules(exam.form,counts).rules;
 if(!same(exam.rules,rules))throw Error('Quy tắc tính điểm không đúng cấu hình chuyển đề.');
 const out={id:exam.id,name,subject,gradeClass,form:exam.form,digits:exam.digits,counts,rules,keys};
 if(new TextEncoder().encode(JSON.stringify(out)).length>MAX_EXAM_BYTES)throw Error('Bộ đáp án quá lớn để đồng bộ an toàn. Bạn vẫn có thể tải ZIP/Excel.');
 return out;
}
export function createMixedTransfer({owner,requestId,metadata,answerData,createdAt=Date.now()}){
 if(!safeOwner(owner)||!safeRequest(requestId)||!Number.isSafeInteger(createdAt)||createdAt<1)throw Error('Mã yêu cầu chuyển đề không hợp lệ.');
 const exam=checkedExam({id:'mix-'+requestId,name:metadata?.name,subject:metadata?.subject,gradeClass:metadata?.gradeClass,
  form:answerData?.form,digits:answerData?.digits,counts:answerData?.counts,rules:answerData?.rules,keys:answerData?.keys},requestId);
 return {schema:1,owner,requestId,createdAt,exam};
}
function checkedEntry(raw,owner,id=null){
 if(!raw||raw.schema!==1||!safeOwner(owner)||raw.owner!==owner||!safeRequest(raw.requestId)||(id!==null&&raw.requestId!==id)||
  !Number.isSafeInteger(raw.createdAt)||raw.createdAt<1||Object.keys(raw).some(k=>!['schema','owner','requestId','createdAt','exam'].includes(k)))
  throw Error('Yêu cầu chuyển đề không hợp lệ hoặc thuộc tài khoản khác.');
 return {schema:1,owner,requestId:raw.requestId,createdAt:raw.createdAt,exam:checkedExam(raw.exam,raw.requestId)};
}
export function readMixedTransfers(owner,{storage=globalThis.localStorage,onInvalid=()=>{}}={}){
 const prefix=mixedTransferKey(owner)+':',out=[];
 for(let i=0;i<storage.length;i++){
  const key=storage.key(i);if(typeof key!=='string'||!key.startsWith(prefix))continue;
  try{const id=key.slice(prefix.length),raw=JSON.parse(storage.getItem(key));out.push(checkedEntry(raw,owner,id));}
  catch(e){onInvalid(key,String(e.message||e));}
 }
 return out.sort((a,b)=>a.createdAt-b.createdAt||a.requestId.localeCompare(b.requestId));
}
/** Persist the pending handoff for this verified account only. Each request
 * has its own key, so unrelated tabs cannot overwrite another pending transfer.
 * The signal key contains an ID only; the caller navigates to same-tab /app/. */
export async function queueMixedTransfer(raw,{storage=globalThis.localStorage,session=defaultSession(),fetchImpl=globalThis.fetch}={}){
 const entry=checkedEntry(raw,raw?.owner);
 const owner=await verifyMixedTransferOwner(entry.owner,{session,fetchImpl});
 if(currentMixedTransferOwner(session)!==owner)throw Error('Phiên đăng nhập đã thay đổi; chưa lưu yêu cầu.');
 const key=entryKey(owner,entry.requestId),prior=storage.getItem(key);
 if(prior){
  const previous=checkedEntry(JSON.parse(prior),owner,entry.requestId);
  if(!same(previous.exam,entry.exam))throw Error('Mã yêu cầu đã chứa một bộ đề khác; chưa ghi đè.');
 }else{
  if(readMixedTransfers(owner,{storage}).length>=MAX_PENDING)throw Error('Còn quá nhiều đề chờ lưu. Hãy mở ChamPro và xử lý trước.');
  storage.setItem(key,JSON.stringify(entry));
 }
 // Verify durable handoff. If signalling fails (quota), the per-request
 // entry still exists and same-tab navigation can consume it safely.
 const saved=checkedEntry(JSON.parse(storage.getItem(key)),owner,entry.requestId);
 if(!same(saved.exam,entry.exam))throw Error('Chưa lưu được bộ đáp án chờ chuyển.');
 try{storage.setItem(mixedTransferKey(owner),entry.requestId);}catch{}
 return {status:'pending',owner,requestId:entry.requestId};
}
/** Pure receiver planning: adding an exam is the app's responsibility; never
 * silently merge or overwrite a pre-existing answer key. */
export function planMixedTransfer(db,raw){
 const entry=checkedEntry(raw,raw?.owner),incoming=entry.exam;
 if(db?.schema!==1||!Array.isArray(db.exams))throw Error('Kho bài chấm không đúng định dạng.');
 const byId=db.exams.filter(e=>e?.id===incoming.id);
 const logical=db.exams.filter(e=>norm(e?.name)===norm(incoming.name)&&norm(e?.subject)===norm(incoming.subject)&&norm(e?.gradeClass)===norm(incoming.gradeClass));
 const existing=byId.length?byId:logical;
 if(!existing.length)return {status:'create',exam:copy(incoming)};
 if(existing.length===1){
  const e=existing[0];
  const identity=norm(e.name)===norm(incoming.name)&&norm(e.subject)===norm(incoming.subject)&&norm(e.gradeClass)===norm(incoming.gradeClass);
  const shape=['form','digits','counts','rules'].every(p=>same(e[p],incoming[p]));
  const incomingKeys=Object.entries(incoming.keys),keys=e.keys&&typeof e.keys==='object'&&!Array.isArray(e.keys)?e.keys:{};
  const overlapMatches=incomingKeys.every(([code,key])=>!Object.hasOwn(keys,code)||same(keys[code],key));
  const added=Object.fromEntries(incomingKeys.filter(([code])=>!Object.hasOwn(keys,code)));
  const count=Object.keys(added).length;
  if(identity&&shape&&overlapMatches&&!count)return {status:'already-saved',exam:copy(e)};
  if(identity&&shape&&overlapMatches&&count&&typeof e.id==='string'&&new TextEncoder().encode(JSON.stringify({...e,keys:{...keys,...added}})).length<=MAX_EXAM_BYTES){
   // A receiver may add new codes ONLY after explicit user confirmation and
   // re-planning against the latest DB. Never replace any existing code.
   return {status:'merge',examId:e.id,keys:copy(added),existingCodeCount:Object.keys(keys).length,addedCodeCount:count};
  }
 }
 return {status:'conflict',reason:'Đã có kỳ kiểm tra cùng tên/môn/lớp hoặc trùng mã đề. Bộ đáp án cũ được giữ nguyên; đề chuyển vẫn đang chờ. Hãy đổi tên kỳ hoặc đối chiếu và nhập đáp án thủ công.'};
}
/** Receiver may rename a conflicting pending exam without recreating the
 * mixer output. The original durable entry remains until save/ack. */
export function renameMixedTransfer(raw,newName){
 const entry=checkedEntry(raw,raw?.owner);entry.exam.name=field(newName,120,'tên kỳ kiểm tra');
 return checkedEntry(entry,entry.owner,entry.requestId);
}
export function ackMixedTransfer(owner,requestId,{storage=globalThis.localStorage}={}){
 if(!safeRequest(requestId))throw Error('Mã yêu cầu không hợp lệ.');
 const key=entryKey(owner,requestId),value=storage.getItem(key);
 if(value===null)return false;
 checkedEntry(JSON.parse(value),owner,requestId);
 storage.removeItem(key);
 if(storage.getItem(mixedTransferKey(owner))===requestId)storage.removeItem(mixedTransferKey(owner));
 return true;
}
