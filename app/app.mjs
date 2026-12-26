import {classRecord63,listClassNames63,withClassCatalog63,normalizeClass63,studentRecord63,rosterMatches63} from './class-catalog63.mjs';
import {relinkRoster63} from './roster-relink63.mjs';
import {grade,parseRows,toCsv,validateForSave} from './grader.mjs';
import {initFlexibleKeyEditor,setFlexibleCounts,refreshFlexibleKeyEditor} from './answer-flex-editor.mjs';
import {examPoints,PARTS} from './exam-points.mjs';
import {initGradedReview} from './graded-review.mjs?v=20261226-review-delete';
import {parseExcelAnswers} from './answer-excel-import.mjs';
import {readMixedTransfers,planMixedTransfer,ackMixedTransfer,verifyMixedTransferOwner,renameMixedTransfer} from './mix-transfer.mjs';
import {AUTO_SCAN_INTERVAL_MS,autoSaveDecision} from './auto-scan-policy.mjs';
import {readSheet} from './omr-native.mjs';
import {ministryLayout} from './ministry-layout.mjs';
import {readMinistrySheet} from './ministry-omr.mjs';
import {readVerifiedWithMarkers} from './omr-verified-paper.mjs';
import {readPrinted120WithMarkers} from './omr-printed-120.mjs';
import {preserveSbd,canonicalSbd,validSbd,findStudentForSbd} from './student-identity.mjs';
import {enqueueSheetPhoto,showSheetPhoto,removeExamPhotos,removeSheetPhoto} from './sheet-photo-store.mjs';
import {removeExamData} from './exam-delete.mjs';
import {platformOwner} from './sync/web-token.mjs';
import {webAccountStorage} from './account-storage.mjs';
const $=id=>document.getElementById(id);
const roomName63=normalizeClass63;
const scopedStudents63=exam=>db.students.filter(st=>!exam?.gradeClass||roomName63(st.classroom)===roomName63(exam.gradeClass));
const scopedStudent63=(exam,sbd)=>{const key=canonicalSbd(sbd);if(!key)return null;const rows=scopedStudents63(exam).filter(st=>canonicalSbd(st.sbd)===key);return rows.length===1?rows[0]:null;};

// Canvas-only OMR: no heavy OpenCV startup on Samsung browsers.

const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const storedKey='champro-web-beta-v1';
// Keep every account's records in a separate persistent namespace. The old
// anonymous key and the already-tested wp:8 namespace remain unchanged.
const accountStore=webAccountStorage(platformOwner()),accountOwner=accountStore.owner;
const dataKey=accountOwner?accountStore.data:storedKey;
const fresh=()=>({schema:1,exams:[],students:[],results:[],classes:[]});
let db=fresh(),layouts=null,cvPromise=null,stream=null,autoTimer=null,captureBusy=false,review=null,lastAuto=null,lastSaved='',installPrompt=null,lastReviewImage='',cameraRotation=0;
try{const old=JSON.parse(localStorage.getItem(dataKey)||'null');if(old&&Array.isArray(old.exams)&&Array.isArray(old.students)&&Array.isArray(old.results))db=withClassCatalog63(old);}catch(e){console.warn('localStorage invalid',e)}
const id=()=>globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(16).slice(2);
let catalogTimer64=null;
function queueClassCatalog64(){
 if(catalogTimer64!==null)return;
 const hasMissing=()=>listClassNames63(db).some(n=>!(db.classes||[]).some(c=>normalizeClass63(c.name)===normalizeClass63(n)));
 if(!hasMissing())return;
 catalogTimer64=setTimeout(async()=>{
  catalogTimer64=null;
  if(accountOwner!==platformOwner())return;
  if(captureBusy||stream||$('reviewDialog').open){queueClassCatalog64();return;}
  try{let updated=false;
   for(const room of listClassNames63(db)){
    if(db.classes.some(c=>normalizeClass63(c.name)===normalizeClass63(room)))continue;
    const next=await classRecord63(room);
    if(accountOwner!==platformOwner()||captureBusy||stream||$('reviewDialog').open){queueClassCatalog64();return;}
    if(listClassNames63(db).some(n=>normalizeClass63(n)===normalizeClass63(room))&&!db.classes.some(c=>c.id===next.id)){db.classes.push(next);updated=true;}
   }
   if(updated)save();
  }catch(e){console.warn('Lớp chưa đồng bộ:',e.message);}
 },500);
}
function save(){db=withClassCatalog63(db);try{localStorage.setItem(dataKey,JSON.stringify(db));}catch(e){toast('Không lưu được: bộ nhớ trình duyệt đầy. Hãy xuất bản sao lưu.');throw e;}render();window.dispatchEvent(new Event('champro-db-updated'));queueClassCatalog64();}
function toast(m){$('toast').textContent=m;clearTimeout(toast._t);toast._t=setTimeout(()=>$('toast').textContent='',6200);}
function navigate(page){if(page==='scan')page='graded';document.body.classList.toggle('scan-active',page==='scan');document.querySelectorAll('.page').forEach(x=>x.classList.toggle('shown',x.id==='page-'+page));document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===page));if(page!=='scan')stopCamera();window.scrollTo({top:0,behavior:'smooth'});}
function parseLines(text){return String(text||'').split(/\r?\n/).map(x=>x.trim());}
function sendFile(name,text,type='text/plain;charset=utf-8'){const b=new Blob([text],{type}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),3000);}
function examOptions(target,all=false){const prev=target.value;target.innerHTML=(all?'<option value="">Tất cả</option>':'<option value="">-- Chọn kỳ kiểm tra --</option>')+db.exams.map(e=>`<option value="${esc(e.id)}">${esc([e.gradeClass,e.name,e.subject].filter(Boolean).join(' · '))}</option>`).join('');if([...target.options].some(x=>x.value===prev)&&prev)target.value=prev;
 else if(!all&&db.exams.length)target.value=db.exams[0].id;}
function selectedExam(selector='scanExam'){return db.exams.find(x=>x.id===$(selector).value);}
function render(){
 $('statExams').textContent=new Set(db.exams.map(e=>JSON.stringify([e.gradeClass||'',e.name]))).size;$('statStudents').textContent=db.students.length;$('statResults').textContent=db.results.length;$('statLast').textContent=db.results.length?String(db.results.at(-1).score)+'đ':'—';
 ['scanExam','keyExam','filterExam'].forEach((x,i)=>examOptions($(x),i===2));
 $('examList').innerHTML=db.exams.length?db.exams.map(e=>`<div class="record"><div><strong>${esc([e.gradeClass,e.name,e.subject].filter(Boolean).join(' · '))}</strong><small>${e.form==='moet'?'Phiếu Bộ GD&ĐT':e.form==='120'?'120 câu':'3 phần'} · Mã ${e.digits} số · ${Object.keys(e.keys||{}).length} mã đề</small></div><div class="actions exam-row-actions"><button type="button" class="outline" data-importkeys="${esc(e.id)}">Nhập đáp án Excel</button><button class="outline" data-assignroom="${esc(e.id)}">Chọn lớp</button><button class="outline" data-editexam="${esc(e.id)}">Đáp án</button><button class="outline" data-delexam="${esc(e.id)}">Xóa</button></div></div>`).join(''):'<p class="muted">Chưa có kỳ kiểm tra. Hãy tạo ở bên trái.</p>';
 renderStudents();renderClassCatalog63();renderResults();refreshOpenKey();gradedReview?.render();
}
function renderClassCatalog63(){
 const host=$('studentForm');if(!host)return;
 let panel=$('cpClassCatalog63');
 if(!panel){
  panel=document.createElement('div');panel.id='cpClassCatalog63';panel.className='record';panel.style.display='block';
  const title=document.createElement('strong');title.textContent='Danh sách lớp (có thể tạo lớp chưa nhập học sinh)';
  const controls=document.createElement('div');controls.style.display='flex';controls.style.flexWrap='wrap';controls.style.gap='8px';controls.style.margin='8px 0';
  const name=document.createElement('input');name.id='cpClassName63';name.placeholder='Tên lớp, ví dụ 12A10';name.maxLength=100;name.setAttribute('aria-label','Tên lớp mới');
  const create=document.createElement('button');create.type='button';create.className='outline';create.textContent='Tạo lớp';
  create.onclick=async()=>{
   try{
    const record=await classRecord63(name.value);
    if(accountOwner!==platformOwner())throw Error('Phiên tài khoản thay đổi; tải lại trang.');
    if((db.classes||[]).some(c=>c.id===record.id)){toast('Lớp đã tồn tại.');return;}
    db=withClassCatalog63(db);db.classes.push(record);save();name.value='';toast('Đã tạo lớp '+record.name+'; có thể nhập học sinh sau.');
   }catch(e){toast(e.message||'Không tạo được lớp');}
  };
  const list=document.createElement('div');list.id='cpClassNames63';list.style.display='flex';list.style.gap='6px';list.style.flexWrap='wrap';
  controls.append(name,create);panel.append(title,controls,list);host.before(panel);
 }
 const list=$('cpClassNames63');list.replaceChildren();
 for(const room of listClassNames63(db)){
  const b=document.createElement('button');b.type='button';b.className='outline';b.textContent=room+' · '+db.students.filter(x=>normalizeClass63(x.classroom)===normalizeClass63(room)).length+' HS';
  b.onclick=()=>{if(host.elements.classroom)host.elements.classroom.value=room;};list.append(b);
 }
 if(!list.childElementCount){const p=document.createElement('small');p.textContent='Chưa có lớp';list.append(p);}
}
function renderStudents(){const keyword=$('studentSearch').value.toLowerCase();const rows=db.students.filter(s=>(s.sbd+' '+s.name+' '+s.classroom).toLowerCase().includes(keyword)).sort((a,b)=>a.classroom.localeCompare(b.classroom)||a.sbd.localeCompare(b.sbd));
 $('studentsTable').innerHTML=rows.map(s=>`<tr><td>${esc(s.sbd)}</td><td>${esc(s.name)}</td><td>${esc(s.classroom)}</td><td><button class="outline" data-delstudent="${esc(s.id)}">Xóa</button></td></tr>`).join('')||'<tr><td colspan="4">Chưa có học sinh.</td></tr>';}
function filteredResults(){const e=$('filterExam').value,q=$('resultsSearch').value.toLowerCase();return db.results.filter(r=>(!e||r.examId===e)&&(!q||(r.studentName+' '+r.sbd+' '+r.examCode+' '+(r.rawSbd||'')).toLowerCase().includes(q))).sort((a,b)=>b.savedAt.localeCompare(a.savedAt));}
function renderResults(){$('resultsTable').innerHTML=filteredResults().map(r=>`<tr><td>${esc(Date.parse(r.savedAt)>0?new Date(r.savedAt).toLocaleString('vi-VN'):'Không rõ ngày')}</td><td>${esc(db.exams.find(e=>e.id===r.examId)?.subject||r.subject||'')}</td><td>${esc(r.pendingStudent?'Chưa xác định học sinh':r.studentName)}${r.recognitionIssues?.includes('Trùng bài đã chấm')?' <small>(Trùng bài, kiểm tra)</small>':''}</td><td>${esc(r.sbd||'Chưa gán')}</td><td>${esc(r.pendingCode?(r.rawExamCode||'—'):r.examCode)}${r.pendingCode?' (cần kiểm tra)':''}</td><td class="grade">${r.pendingCode?'0 tạm':esc(r.score)} / ${esc(r.max)}</td><td><button class="outline" data-result="${esc(r.id)}">Xem</button></td></tr>`).join('')||'<tr><td colspan="7">Chưa có kết quả.</td></tr>';}
function formPointValues(form){
 const fields=form.elements;
 return examPoints(fields.form.value,Object.fromEntries(PARTS.map(p=>[p,fields['c'+p].value])),Object.fromEntries(PARTS.map(p=>[p,fields['p'+p].value])),fields.iiStyle.checked?'equal':'standard');
}
function previewExamPoints(){
 const f=$('examForm'),is120=f.elements.form.value==='120';
 const active=PARTS.filter(p=>Number(f.elements['c'+p].value)>0);
 for(const p of PARTS){
  const count=f.elements['c'+p],points=f.elements['p'+p],row=count.closest('[data-exam-part]');
  const unavailable=is120&&p!=='I',auto=!is120&&active.length===1&&active[0]===p;
  row.hidden=unavailable;count.disabled=unavailable;points.disabled=unavailable||Number(count.value)<=0;
  count.max=is120?'120':p==='I'?'40':p==='II'?'8':'6';
  points.readOnly=auto;points.placeholder=auto?'10':'0';
  if(auto&&points.dataset.manual===undefined){points.dataset.manual=points.value;points.value='10';}
  if(!auto&&points.dataset.manual!==undefined){points.value=points.dataset.manual;delete points.dataset.manual;}
  if(points.disabled)points.value='';
 }
 $('examPartIIMode').hidden=is120||Number(f.elements.cII.value)<=0;
 $('examIIStyleHint').textContent=f.elements.iiStyle.checked?'Chia đều: 0,25 · 0,5 · 0,75 · 1':'Mặc định: chuẩn Bộ · 0,1 · 0,25 · 0,5 · 1';
 const box=$('examPointsTotal'),hint=$('examPartsHint');
 try{
  const v=formPointValues(f);
  box.textContent=v.total.toLocaleString('vi-VN',{maximumFractionDigits:6})+' điểm';
  hint.textContent=v.auto?'Một phần có câu: tự đặt 10 điểm như trên app Android.':'Phần bỏ trống không cộng điểm.';
  box.classList.remove('points-invalid');
 }catch(e){box.textContent='Chưa hợp lệ';hint.textContent=e.message;box.classList.add('points-invalid');}
}
function setFormDefaults(){
 const f=$('examForm'),is120=f.elements.form.value==='120';
 if(f.elements.form.value==='moet')f.elements.digits.value='4';
 f.elements.iiStyle.checked=false;
 const ns=is120?[120,0,0]:[18,4,6],ps=is120?['1200','','']:['4,5','4','1,5'];
 PARTS.forEach((p,i)=>{f.elements['c'+p].value=ns[i];const field=f.elements['p'+p];delete field.dataset.manual;field.value=ps[i];});
 previewExamPoints();
}
function validateExamInput(f){const form=f.get('form'),digits=form==='moet'?4:Number(f.get('digits'));if(!f.get('name')?.trim())throw Error('Hãy nhập tên kỳ kiểm tra');if(![3,4].includes(digits))throw Error('Mã đề phải có 3 hoặc 4 chữ số');const {counts,rules}=formPointValues($('examForm'));return {form,digits,counts,rules};}
$('examForm').addEventListener('submit',ev=>{ev.preventDefault();try{const f=new FormData(ev.target);const v=validateExamInput(f);const gradeClass=String(f.get('gradeClass')||'').trim(),subject=String(f.get('subject')||'').trim(),period=String(f.get('name')||'').trim();
if(!subject)throw Error('Cần nhập Môn học; có thể chọn lớp sau');
if(db.exams.some(e=>String(e.gradeClass||'').toLowerCase()===gradeClass.toLowerCase()&&e.name.toLowerCase()===period.toLowerCase()&&String(e.subject||'').toLowerCase()===subject.toLowerCase()))throw Error('Môn này đã có trong kỳ kiểm tra. Hãy mở để nhập mã đề khác.');
db.exams.push({id:id(),name:period,gradeClass,subject,...v,keys:{}});save();ev.target.reset();setFormDefaults();toast('Đã thêm môn vào kỳ kiểm tra. Tiếp tục nhập bộ đáp án.');}catch(e){toast(e.message);}});
document.querySelector('[name=form]').addEventListener('change',setFormDefaults);
$('examParts').addEventListener('input',previewExamPoints);$('examIIStyle').addEventListener('change',previewExamPoints);previewExamPoints();
function update120PointsPreview(){
 const e=selectedExam('keyExam'),panel=$('rule120Panel');
 const is120=e?.form==='120';
 if(panel)panel.hidden=!is120;
 for(const name of ['ruleIII','ruleII']){
  const field=$(name)?.closest('label');
  if(field)field.hidden=Boolean(is120);
 }
 const label=$('ruleI')?.closest('label');
 if(label)label.firstChild.textContent=is120?'Điểm mỗi câu trắc nghiệm (120 câu) ':'Điểm mỗi câu I ';
 if(!is120)return;
 const points=Number($('ruleI').value),count=Number(e.counts.I)||0;
 $('rule120Preview').textContent=Number.isFinite(points)&&points>=0?
   'Tổng điểm tối đa: '+(Math.round(count*points*1000)/1000).toLocaleString('vi-VN')+
   ' điểm ('+count+' câu × '+points.toLocaleString('vi-VN')+' điểm/câu)':
   'Hãy nhập điểm mỗi câu hợp lệ.';
}
$('ruleI').addEventListener('input',update120PointsPreview);
$('reset120Points').onclick=()=>{
 const e=selectedExam('keyExam');if(e?.form!=='120')return;
 $('ruleI').value='10';update120PointsPreview();
 draftMessage();toast('Đã đặt 10 điểm/câu. Bấm Lưu đáp án để áp dụng cho kỳ kiểm tra này.');
};
// Keep an unsaved local draft separate from the synchronized database. A remote
// change to the exact exam/key must not silently overwrite a draft or vice versa.
let keySession=null;
const keySource=(e,code)=>JSON.stringify([e.form,e.digits,e.counts,e.rules,e.keys?.[code]??null]);
const draftValue=()=>JSON.stringify(['keyI','keyII','keyIII','ruleI','ruleII','ruleIII'].map(k=>$(k).value));
const dirtyKey=()=>Boolean(keySession&&draftValue()!==keySession.draft);
function firstCode(e){return Object.keys(e.keys||{}).find(c=>new RegExp('^\\d{'+e.digits+'}$').test(c))||''.padStart(e.digits,'0');}
function draftMessage(){
 const el=$('keyDraftStatus'),ex=selectedExam('keyExam'),code=$('keyCode').value.trim();
 const wrong=!keySession||!ex||keySession.id!==ex.id||keySession.code!==code;
 const stale=Boolean(!wrong&&keySession.source!==keySource(ex,code));
 el.textContent=wrong?'Bấm Mở mã đề để chọn bộ đáp án.':stale?'Đáp án hoặc quy tắc vừa được cập nhật từ thiết bị khác. Bấm Mở mã đề để tải bản mới; chưa thể lưu bản đang sửa.':dirtyKey()?'Có thay đổi chưa lưu.':'';
 el.classList.toggle('key-warning',wrong||stale);
 $('saveKey').disabled=wrong||stale;
 $('keyImportExcel').disabled=!ex;
}
function updateCodeList(e){$('keyCodeList').replaceChildren(...Object.keys(e?.keys||{}).sort().map(code=>{const o=document.createElement('option');o.value=code;return o;}));}
function loadOpenKey(e,code,notice=false){
 const k=e.keys?.[code];
 $('ruleI').value=e.rules?.I??(e.form==='120'?10:.25);$('ruleIII').value=e.rules?.III??.25;$('ruleII').value=(e.rules?.II||[0,.1,.25,.5,1]).slice(1).join(',');
 for(const p of PARTS)$('key'+p).value=(k?.[p]||[]).join('\n');
 setFlexibleCounts(e.counts);update120PointsPreview();updateCodeList(e);
 keySession={id:e.id,code,source:keySource(e,code),draft:draftValue()};draftMessage();
 if(notice)toast(k?'Đã mở bộ đáp án':'Mã đề mới. Hãy nhập đáp án rồi lưu.');
}
function refreshOpenKey(){
 const e=selectedExam('keyExam');updateCodeList(e);
 if(!e){keySession=null;setFlexibleCounts({});draftMessage();return;}
 if(!keySession||keySession.id!==e.id){
  const code=keySession&&keySession.id!==e.id?firstCode(e):(new RegExp('^\\d{'+e.digits+'}$').test($('keyCode').value)?$('keyCode').value:firstCode(e));
  $('keyCode').value=code;loadOpenKey(e,code);return;
 }
 if(keySession.code===$('keyCode').value.trim()&&keySession.source!==keySource(e,keySession.code)&&!dirtyKey())loadOpenKey(e,keySession.code);
 else draftMessage();
}
function codeEditor(){
 const e=selectedExam('keyExam'),code=$('keyCode').value.trim();
 if(!e)return toast('Chưa chọn kỳ kiểm tra');
 if(!new RegExp('^\\d{'+e.digits+'}$').test(code)){draftMessage();return toast('Nhập mã đề đúng '+e.digits+' chữ số.');}
 if(dirtyKey()&&!confirm('Bộ đáp án đang sửa chưa lưu. Bỏ thay đổi để mở mã đề?')){
  if(db.exams.some(x=>x.id===keySession.id))$('keyExam').value=keySession.id;
  $('keyCode').value=keySession.code;draftMessage();return;
 }
 loadOpenKey(e,code,true);
}
$('loadKey').onclick=codeEditor;
$('keyCode').addEventListener('input',draftMessage);
$('keyCode').addEventListener('change',()=>{if([...$('keyCodeList').options].some(x=>x.value===$('keyCode').value))codeEditor();});
$('keyExam').addEventListener('change',()=>{const e=selectedExam('keyExam');if(e){$('keyCode').value=firstCode(e);codeEditor();}});
for(const field of ['keyI','keyII','keyIII','ruleI','ruleII','ruleIII'])$(field).addEventListener('input',draftMessage);
let excelTarget=null,excelImportBusy=false;
const excelShape=e=>JSON.stringify([e.form,e.digits,e.counts]);
function chooseExcel(examId){
 if(excelImportBusy)return toast('Đang đọc tệp đáp án, vui lòng đợi.');
 const e=db.exams.find(x=>x.id===examId);if(!e)return toast('Chưa chọn kỳ kiểm tra.');
 if(dirtyKey()&&keySession?.id===e.id){
  if(!confirm('Bộ đáp án đang sửa chưa lưu. Bỏ bản đang sửa để nhập Excel?'))return;
  // Discard only the explicitly confirmed draft, never another exam's draft.
  if($('keyExam').value===e.id)loadOpenKey(e,keySession.code);
 }
 excelTarget={id:e.id,owner:accountOwner,shape:excelShape(e),keys:JSON.stringify(e.keys||{})};
 $('keysFile').value='';$('keysFile').click();
}
$('keyImportExcel').onclick=()=>{const e=selectedExam('keyExam');if(e)chooseExcel(e.id);else toast('Chưa chọn kỳ kiểm tra');};
$('examList').addEventListener('click',ev=>{const b=ev.target.closest('[data-importkeys]');if(b)chooseExcel(b.dataset.importkeys);});

$('saveKey').onclick=()=>{try{const e=selectedExam('keyExam'),code=$('keyCode').value.trim();if(!e)throw Error('Chưa chọn kỳ kiểm tra');if(!new RegExp('^\\d{'+e.digits+'}$').test(code))throw Error('Mã đề phải đúng '+e.digits+' chữ số');
 if(!keySession||keySession.id!==e.id||keySession.code!==code||keySession.source!==keySource(e,code))throw Error('Mở lại đúng mã đề trước khi lưu.');
 const rows=Object.fromEntries(PARTS.map(p=>[p,e.counts[p]?parseLines($('key'+p).value):[]]));
 const {I,II,III}=rows;
 for(const p of PARTS)if(rows[p].length!==e.counts[p]||rows[p].some(x=>!x))throw Error('Phần '+p+' phải có đủ '+e.counts[p]+' đáp án');
 if(I.some(x=>! /^(ALL|[ABCD](\|[ABCD])*)$/i.test(x)))throw Error('Phần I: chọn A–D hoặc toàn câu');
 if(II.some(x=>! /^(ALL|[ĐSDđsd*]{4})$/.test(x)))throw Error('Phần II: mỗi ý chọn Đ, S hoặc cả hai');
 if(III.some(x=>x!=='ALL'&&x.split('|').some(v=>!v.trim())))throw Error('Phần III: mỗi đáp án bổ sung phải có giá trị');
 const partII=[0,...$('ruleII').value.split(',').map(x=>Number(x.trim()))];if(partII.length!==5||partII.some(x=>!Number.isFinite(x)||x<0))throw Error('Điểm phần II phải gồm bốn số không âm');
 const nextRules={I:Number($('ruleI').value),II:partII,III:Number($('ruleIII').value)};
 if(!Number.isFinite(nextRules.I)||!Number.isFinite(nextRules.III)||nextRules.I<0||nextRules.III<0)throw Error('Điểm số không hợp lệ');
 const previousRules=e.rules,previousKey=e.keys[code],session=keySession;
 e.rules=nextRules;e.keys[code]={I,II:II.map(s=>s.toUpperCase().replaceAll('D','Đ')),III};
 keySession=null;
 try{save();}catch(error){e.rules=previousRules;if(previousKey===undefined)delete e.keys[code];else e.keys[code]=previousKey;keySession=session;draftMessage();throw error;}
 refreshFlexibleKeyEditor();toast('Đã lưu mã đề '+code+'.');
 }catch(e){toast('Chưa lưu: '+e.message);}};
$('examList').addEventListener('click',ev=>{const assign=ev.target.closest('[data-assignroom]');if(assign){const e=db.exams.find(x=>x.id===assign.dataset.assignroom);if(!e)return;const rooms=listClassNames63(db);if(!rooms.length){toast('Hãy tạo lớp trong mục Học sinh; bài chấm được giữ nguyên.');return;}const answer=prompt('Chọn lớp theo số thứ tự:\n'+rooms.map((r,i)=>(i+1)+'. '+r).join('\n'),String(Math.max(1,rooms.indexOf(e.gradeClass)+1)));if(answer===null)return;const room=rooms[Number(answer)-1];if(!room){toast('Lớp không hợp lệ.');return;}if(!confirm('Gán bài kiểm tra và kiểm tra lại SBD theo lớp '+room+'? Điểm và bài làm được giữ.'))return;e.gradeClass=room;relinkRoster63(db);save();return;}const edit=ev.target.closest('[data-editexam]'),del=ev.target.closest('[data-delexam]');if(edit){$('keyExam').value=edit.dataset.editexam;const e=selectedExam('keyExam');$('keyCode').value=e?firstCode(e):'';codeEditor();$('keyEditor').scrollIntoView({behavior:'smooth'});}if(del){const e=db.exams.find(x=>x.id===del.dataset.delexam);if(e)openExamDelete(e);}});
let deletingExam=false,deleteTarget=null;
function openExamDelete(e){
 if(deletingExam)return;
 const dialog=$('deleteExamDialog');
 deleteTarget={kind:'exam',id:e.id};
 $('deleteExamQuestion').textContent='Bạn muốn xóa '+[e.gradeClass,e.name,e.subject].filter(Boolean).join(' · ')+'?';
 $('deleteExamDetail').textContent='Toàn bộ mã đề, đáp án, '+db.results.filter(r=>r.examId===e.id).length+' bài đã chấm, điểm và ảnh phiếu của kỳ kiểm tra này sẽ bị xóa'+(accountOwner?' trên web và máy chủ.':' trên thiết bị này.')+' Không thể hoàn tác.';
 $('deleteExamStatus').textContent='';
 dialog.showModal();
}
function openResultDelete(id){
 if(deletingExam)return;
 const r=db.results.find(x=>x.id===id),e=db.exams.find(x=>x.id===r?.examId);
 if(!r||!e){toast('Không tìm thấy phiếu chấm');return;}
 deleteTarget={kind:'result',id:r.id,examId:e.id};
 $('deleteExamQuestion').textContent='Bạn muốn xóa phiếu của '+(r.studentName||'học sinh chưa xác định')+'?';
 const when=Number.isFinite(Date.parse(r.savedAt))?new Date(r.savedAt).toLocaleString('vi-VN'):'';
 $('deleteExamDetail').textContent=[e.name,e.subject,'SBD '+(r.sbd||r.rawSbd||'—'),'Mã đề '+(r.examCode||'—'),when].filter(Boolean).join(' · ')+'. Chỉ xóa phiếu này, điểm và ảnh liên quan'+(accountOwner?' trên web và thiết bị đã đồng bộ.':' trên thiết bị này.')+' Không xóa học sinh, kỳ kiểm tra hoặc phiếu khác. Không thể hoàn tác.';
 $('deleteExamStatus').textContent='';
 $('deleteExamDialog').showModal();
}
$('deleteExamCancel').onclick=()=>{if(!deletingExam)$('deleteExamDialog').close();};
$('deleteExamDialog').addEventListener('cancel',ev=>{if(deletingExam)ev.preventDefault();});
$('deleteExamConfirm').onclick=async()=>{
 if(deletingExam||!deleteTarget)return;
 const target=deleteTarget,examId=target.kind==='exam'?target.id:target.examId; const single=target.kind==='result';
 deletingExam=true;$('deleteExamConfirm').disabled=$('deleteExamCancel').disabled=true;
 $('deleteExamStatus').textContent=single?'Đang xóa phiếu chấm…':'Đang xóa kỳ kiểm tra…';
 try{
  let cloud={complete:true};
  if(accountOwner){
   const remove=single?window.champroCloudDeleteResult:window.champroCloudDeleteExam;
   if(typeof remove!=='function')throw Error('Đồng bộ chưa sẵn sàng. Hãy kiểm tra mạng và thử lại.');
   cloud=single?await remove(target.id,examId):await remove(examId);
  }
  if(accountOwner!==platformOwner())throw Error('Phiên đăng nhập đã thay đổi.');
  const {next,removed}=single?{next:{...db,results:db.results.filter(r=>r.id!==target.id)},removed:[target.id]}:removeExamData(db,examId);const before=db;db=next;
  try{save();}catch(e){db=before;throw e;}
  try{if(single)await removeSheetPhoto(target.id);else await removeExamPhotos(examId,removed,next.results.map(r=>r.id));}catch(err){console.warn('Chưa dọn hết ảnh trên trình duyệt',err);}
  $('deleteExamDialog').close();
  toast(single?(cloud.complete?'Đã xóa phiếu chấm, điểm và ảnh liên quan.':'Đã xóa phiếu chấm; máy chủ đang dọn ảnh, sẽ tự thử lại.'):(cloud.complete?'Đã xóa kỳ kiểm tra, đáp án, điểm và ảnh phiếu liên quan.':'Đã xóa kỳ kiểm tra và điểm; máy chủ đang dọn ảnh, sẽ tự thử lại.'));
 }catch(e){$('deleteExamStatus').textContent='Chưa hoàn tất: '+String(e.message||e).slice(0,200);}
 finally{deletingExam=false;$('deleteExamConfirm').disabled=$('deleteExamCancel').disabled=false;window.dispatchEvent(new Event('champro-db-updated'));}
};

$('regradeSaved').onclick=()=>{
 try{
  const exam=selectedExam('keyExam'),code=$('keyCode').value.trim();
  if(!exam||!exam.keys?.[code])throw Error('Hãy lưu đáp án đã sửa cho mã đề này trước');
  const records=db.results.filter(r=>r.examId===exam.id&&r.examCode===code&&r.answers);
  if(!records.length)return toast('Chưa có bài đã lưu của mã đề này để chấm lại');
  const plan=records.map(r=>({r,newGrade:grade(exam,{...r.answers,examCode:code})}));
  const changed=plan.filter(x=>x.r.score!==x.newGrade.total||x.r.max!==x.newGrade.max||
   ['I','II','III'].some(p=>x.r.parts?.[p]!==x.newGrade.points[p]));
  if(!changed.length)return toast('Tất cả '+records.length+' bài đã có điểm đúng theo đáp án hiện tại');
  if(!confirm('Chấm lại '+changed.length+'/'+records.length+' bài đã lưu của mã '+code+'? '+
   'Điểm cũ được ghi vào lịch sử điều chỉnh, đáp án học sinh và thông tin cá nhân giữ nguyên. '+
   'Hãy sao lưu JSON trước nếu cần đối chiếu.'))return;
  const now=new Date().toISOString();
  for(const {r,newGrade} of changed){
   if(!Array.isArray(r.scoreHistory))r.scoreHistory=[];
   r.scoreHistory.push({at:now,oldScore:r.score,oldMax:r.max,oldParts:{...r.parts},
     newScore:newGrade.total,newMax:newGrade.max,reason:'Chấm lại sau khi sửa bộ đáp án mã '+code});
   r.score=newGrade.total;r.max=newGrade.max;r.parts=newGrade.points;
  }
  save();toast('Đã chấm lại '+changed.length+' bài theo bộ đáp án mã '+code+'. Điểm cũ có trong lịch sử.');
 }catch(e){toast('Không chấm lại được: '+e.message);}
};
$('exportKeys').onclick=()=>sendFile('ChamPro_Mau_Nhap_Dap_An.csv',toCsv([['ma_de','phan','cau','dap_an'],['101','I','1','A'],['101','II','1','ĐSĐS'],['101','III','1','1.5']]),'text/csv;charset=utf-8');
$('studentForm').onsubmit=async ev=>{ev.preventDefault();try{
 const f=new FormData(ev.target),sbd=preserveSbd(f.get('sbd')),classroom=String(f.get('classroom')||'').trim(),studentName=String(f.get('name')||'').trim();
 if(!validSbd(sbd))throw Error('SBD phải gồm 1–12 chữ số');
 if(rosterMatches63(db.students,sbd,classroom).length)throw Error('SBD đã có trong lớp này');
 const record=await studentRecord63({sbd,name:studentName,classroom});
 if(accountOwner!==platformOwner())throw Error('Phiên tài khoản thay đổi; tải lại trang.');
 if(rosterMatches63(db.students,sbd,classroom).length)throw Error('SBD vừa được thêm vào lớp này');
 db.students.push(record);relinkRoster63(db);save();ev.target.reset();toast('Đã thêm học sinh');
}catch(e){toast(e.message);}};
$('studentsTable').addEventListener('click',ev=>{const btn=ev.target.closest('[data-delstudent]');if(!btn)return;const s=db.students.find(x=>x.id===btn.dataset.delstudent);if(confirm('Xóa học sinh '+(s?.name||'')+'?'+(accountOwner?' Bản đám mây đã đồng bộ không bị xóa và có thể được tải lại.':''))){db.students=db.students.filter(x=>x.id!==btn.dataset.delstudent);relinkRoster63(db);save();}});
$('studentSearch').oninput=renderStudents;$('resultsSearch').oninput=renderResults;$('filterExam').onchange=renderResults;
$('studentsSample').onclick=()=>sendFile('ChamPro_Mau_Danh_Sach_Hoc_Sinh.csv',toCsv([['SBD','Họ tên','Lớp'],['1234','Nguyễn Văn A','12A10']]),'text/csv;charset=utf-8');
async function spreadsheetRows(file,sheetName=null){if(/\.csv$/i.test(file.name))return parseRows(await file.text());if(!/\.xlsx?$/i.test(file.name))throw Error('Chỉ hỗ trợ CSV/XLS/XLSX');
 if(!window.XLSX){try{await loadScript('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js','XLSX');}catch{await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js','XLSX');}}
 const data=await file.arrayBuffer(),wb=window.XLSX.read(data,{type:'array',cellText:true});return window.XLSX.utils.sheet_to_json((wb.Sheets[sheetName]||wb.Sheets[wb.SheetNames[0]]),{header:1,defval:'',raw:false});}
async function loadScript(src,globalName){await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.async=true;s.onload=resolve;s.onerror=()=>reject(Error('Không tải được thư viện. Cần Internet ở lần sử dụng đầu.'));document.head.append(s);});if(globalName&&!window[globalName])throw Error('Thư viện chưa khởi tạo');}
$('studentsFile').onchange=async ev=>{try{const file=ev.target.files[0];if(!file)return;const rows=await spreadsheetRows(file);const header=(rows[0]||[]).map(x=>String(x).trim().toLowerCase().replace(/\s+/g,''));const idx=(...names)=>header.findIndex(x=>names.includes(x));let i=idx('sbd','sốbáodanh','sob aodanh'.replaceAll(' ',''),'sốbáodanh'.normalize('NFD').replace(/[\u0300-\u036f]/g,'')),j=idx('họtên','hoten','name','fullname'),k=idx('lớp','lop','classroom');if(i<0||j<0)throw Error('Thiếu cột SBD và Họ tên');let added=0,conflicts=0;for(const row of rows.slice(1)){const sbd=preserveSbd(row[i]),name=String(row[j]??'').trim();if(!validSbd(sbd)||!name)continue;const classroom=k<0?'':String(row[k]??'').trim(),same=rosterMatches63(db.students,sbd,classroom);
 if(same.length){const old=same.length===1?same[0]:null;if(old&&old.name===name&&old.sbd!==sbd){old.sbd=sbd;for(const r of db.results)if(r.studentId===old.id)r.sbd=sbd;added++;}else if(!old||old.name!==name)conflicts++;continue;}
 const record=await studentRecord63({sbd,name,classroom});if(accountOwner!==platformOwner())throw Error('Phiên tài khoản thay đổi');
 if(!rosterMatches63(db.students,sbd,classroom).length){db.students.push(record);added++;}
 }relinkRoster63(db);save();toast('Đã nhập/cập nhật '+added+' học sinh.'+(conflicts?' '+conflicts+' SBD trùng trong cùng lớp được giữ nguyên để kiểm tra.':''));}catch(e){toast('Không nhập được: '+e.message);}ev.target.value='';};
$('keysFile').onchange=async ev=>{
 const file=ev.target.files?.[0],target=excelTarget;excelTarget=null;
 if(!file||!target)return;
 excelImportBusy=true;
 try{
  if(file.size>5*1024*1024)throw Error('Tệp đáp án không được vượt quá 5 MB.');
  // Use the same named sheet as the QR page; fallback to its first sheet.
  const rows=await spreadsheetRows(file,'DapAn');
  if(target.owner!==accountOwner||platformOwner()!==accountOwner)throw Error('Phiên đăng nhập đã thay đổi; chưa nhập tệp.');
  const exam=db.exams.find(e=>e.id===target.id);if(!exam||excelShape(exam)!==target.shape)throw Error('Kỳ hoặc cấu hình đã thay đổi; chưa nhập tệp.');
  const result=parseExcelAnswers(rows,exam),incoming=result.keys,before=JSON.parse(target.keys);
  if(Object.keys(incoming).some(c=>JSON.stringify(before[c])!==JSON.stringify(exam.keys?.[c])))throw Error('Đáp án đã thay đổi trên thiết bị khác trong lúc đọc tệp. Hãy nhập lại để đối chiếu.');
  const changed=Object.keys(incoming).filter(c=>JSON.stringify(exam.keys?.[c])!==JSON.stringify(incoming[c]));
  const replace=changed.filter(c=>exam.keys?.[c]);
  if(replace.length&&!confirm('Tệp Excel có '+replace.length+' mã đề đã tồn tại ('+replace.slice(0,12).join(', ')+(replace.length>12?'…':'')+'). Thay đáp án của các mã này? Điểm cũ chỉ đổi khi chấm lại.'))return;
  if(result.warnings.length&&!confirm('Đã nhận '+result.format+'. '+result.warnings.slice(0,3).join(' ')+' Kiểm tra và tiếp tục lưu?'))return;
  if(changed.length){
   const original=exam.keys,nextKeys={...(original||{}),...incoming};
   if(new TextEncoder().encode(JSON.stringify({...exam,keys:nextKeys})).length>31000)throw Error('Bộ đáp án quá lớn để đồng bộ với điện thoại. Chia thành các kỳ kiểm tra nhỏ hơn; chưa thay đổi dữ liệu.');
   exam.keys=nextKeys;
   try{save();}catch(err){exam.keys=original;throw err;}
  }
  // Keep drafts for other exams. Otherwise open the saved key for editing.
  if(!dirtyKey()){
   $('keyExam').value=exam.id;
   const code=Object.keys(incoming).sort()[0];$('keyCode').value=code;loadOpenKey(exam,code);
   $('keyEditor').scrollIntoView({behavior:'smooth'});
  }
  toast('Đã nhập '+Object.keys(incoming).length+' mã đề · '+result.format+(replace.length?' · Đã cập nhật '+replace.length+' mã':'')+'. Có thể chỉnh đáp án.');
 }catch(e){toast('Không nhập được đáp án: '+e.message);}
 finally{excelImportBusy=false;ev.target.value='';}
};
$('resultsCSV').onclick=()=>sendFile('ChamPro_Ket_Qua.csv',toCsv([['Thời gian','Kỳ kiểm tra','Môn học','Họ tên','Lớp','SBD','Mã đề','Điểm','Điểm tối đa','Phần I','Phần II','Phần III'],...filteredResults().map(r=>[r.savedAt,db.exams.find(e=>e.id===r.examId)?.name||r.period||'',db.exams.find(e=>e.id===r.examId)?.subject||r.subject||'',r.studentName,r.classroom,r.sbd,r.examCode,r.score,r.max,r.parts.I,r.parts.II,r.parts.III])]),'text/csv;charset=utf-8');
$('resultsTable').addEventListener('click',ev=>{
 const b=ev.target.closest('[data-result]');if(!b)return;const r=db.results.find(x=>x.id===b.dataset.result);if(!r)return;
 const ex=db.exams.find(x=>x.id===r.examId),dlg=$('reviewDialog');
 const choices='<option value="">-- Chọn học sinh --</option>'+db.students.map(st=>'<option value="'+esc(st.id)+'" '+(r.studentId===st.id?'selected':'')+'>'+esc(st.sbd)+' - '+esc(st.name)+'</option>').join('');
 $('reviewBody').innerHTML='<p><strong>'+esc(r.studentName||'Chưa xác định học sinh')+'</strong> · '+esc(r.sbd||'Chưa gán SBD')+' · Mã đề '+esc(r.examCode)+'</p>'+
  '<p class="success">Điểm: '+esc(r.score)+' / '+esc(r.max)+'</p>'+
  '<p>Phần I: '+esc(r.answers.I?.join(', '))+'</p><p>Phần II: '+esc(r.answers.II?.join(' | '))+'</p><p>Phần III: '+esc(r.answers.III?.join(' | '))+'</p>'+
  '<p class="hint">'+(ex?'Chỉnh SBD không thay đổi điểm số.':'Kỳ kiểm tra gốc đã bị xóa.')+'</p>'+
   (r.scoreHistory?.length?'<details><summary>Lịch sử điều chỉnh điểm ('+r.scoreHistory.length+')</summary>'+
    r.scoreHistory.map(h=>'<p>'+esc(new Date(h.at).toLocaleString('vi-VN'))+
    ': '+esc(h.oldScore)+' / '+esc(h.oldMax)+' → '+esc(h.newScore)+' / '+esc(h.newMax)+
    ' ('+esc(h.reason||'Chỉnh đáp án')+')</p>').join('')+'</details>':'')+
  '<div class="review-data"><label>SBD đọc từ phiếu <input value="'+esc(r.rawSbd||r.sbd||'')+'" readonly></label>'+
  '<label>SBD cần gán <input id="assignSbd" value="'+esc(r.sbd||'')+'" inputmode="numeric" placeholder="Nhập SBD đúng"></label>'+
  '<label>Chọn học sinh <select id="assignStudent">'+choices+'</select></label></div>'+
  '<button type="button" class="primary" data-assign-result="'+esc(r.id)+'">Lưu SBD / học sinh (giữ nguyên điểm)</button>';
 $('saveReview').hidden=true;dlg.showModal();
 // Draw the server-synced JPEG as a separate optional view, never in grader.
 if(accountOwner){
  const photoContainer=document.createElement('div');
  photoContainer.className='champro-cloud-photo-review';
  $('reviewBody').append(photoContainer);
  void showSheetPhoto(photoContainer,r,ex);
 }
});
$('reviewBody').addEventListener('click',ev=>{
 const btn=ev.target.closest('[data-assign-result]');if(!btn)return;
 try{
  const record=db.results.find(x=>x.id===btn.dataset.assignResult);if(!record)throw Error('Không tìm thấy bài');
  const entered=preserveSbd($('assignSbd').value),selected=db.students.find(st=>st.id===$('assignStudent').value),student=selected||scopedStudent63(db.exams.find(e=>e.id===record.examId),entered);
  if(!student)throw Error('SBD chưa có trong danh sách; nhập học sinh hoặc chọn đúng học sinh');const assignedExam=db.exams.find(e=>e.id===record.examId);if(assignedExam?.gradeClass&&roomName63(student.classroom)!==roomName63(assignedExam.gradeClass))throw Error('Học sinh không thuộc lớp đã chọn');
  if(entered&&canonicalSbd(entered)!==canonicalSbd(student.sbd))throw Error('SBD nhập không khớp học sinh đã chọn');
  if(db.results.some(x=>x.id!==record.id&&x.examId===record.examId&&x.studentId===student.id))throw Error('Học sinh này đã có bài cùng môn/kỳ, tránh lưu trùng');
  record.studentId=student.id;record.studentName=student.name;record.classroom=student.classroom;record.sbd=student.sbd;record.pendingStudent=false;
  save();$('reviewDialog').close();toast('Đã gán '+student.sbd+' - '+student.name+'; giữ nguyên điểm');
 }catch(e){toast('Không gán được SBD: '+e.message);}
});
$('backupBtn').onclick=()=>sendFile('ChamPro_SaoLuu_'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(db,null,2),'application/json');
$('restoreFile').onchange=async ev=>{try{const f=ev.target.files[0];if(!f)return;const data=JSON.parse(await f.text());if(!Array.isArray(data.exams)||!Array.isArray(data.students)||!Array.isArray(data.results)||data.schema!==1)throw Error('Không phải tệp sao lưu đúng định dạng');if(!confirm(`Khôi phục ${data.exams.length} kỳ kiểm tra, ${data.students.length} học sinh, ${data.results.length} bài? Dữ liệu hiện tại sẽ bị thay thế.`))return;db=withClassCatalog63({...data,classes:Array.isArray(data.classes)?data.classes:db.classes});save();toast('Đã khôi phục dữ liệu');}catch(e){toast(e.message)}ev.target.value='';};
// Camera, auto scanning, OCR gating.
// Do not depend on a single external host: try the local GitHub Pages vendor first.
async function loadOpenCvScript(url){
 return new Promise((resolve,reject)=>{
  const tag=document.createElement('script');tag.src=url;tag.async=true;
  const timer=setTimeout(()=>{tag.remove();reject(Error('Quá thời gian tải '+url));},20000);
  tag.onload=()=>{clearTimeout(timer);resolve();};
  tag.onerror=()=>{clearTimeout(timer);tag.remove();reject(Error('Không kết nối được '+url));};
  document.head.appendChild(tag);
 });
}
async function awaitCvReady(){
 if(window.cv&&typeof window.cv.then==='function'){
  window.cv=await Promise.race([Promise.resolve(window.cv),new Promise((_,reject)=>setTimeout(()=>reject(Error('OpenCV khởi tạo quá lâu')),35000))]);
 }
 const start=performance.now();
 while(!window.cv?.Mat){
  if(performance.now()-start>35000)throw Error('OpenCV không tạo được đối tượng Mat');
  await new Promise(r=>setTimeout(r,180));
 }
 return window.cv;
}
async function ensureCv(){
 if(window.cv?.Mat)return window.cv;
 if(cvPromise)return cvPromise;
 $('cvStatus').textContent='Đang tải bộ nhận diện ảnh…';
 cvPromise=(async()=>{
  const sources=['./vendor/opencv.js',
    'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
    'https://unpkg.com/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
    'https://docs.opencv.org/4.10.0/opencv.js'];
  const errors=[];
  for(const src of sources){
   try{
    $('scanStatus').textContent='Đang khởi động bộ nhận diện ảnh…';
    if(!window.cv)await loadOpenCvScript(src);
    const ready=await awaitCvReady();
    $('cvStatus').textContent='Bộ nhận diện đã sẵn sàng';
    $('scanStatus').textContent='Bộ nhận diện đã sẵn sàng · Đưa đủ 4 ô đen vào vùng ngắm';
    return ready;
   }catch(e){
    errors.push(src.split('/')[2]||'tệp cục bộ');
    console.warn('OpenCV load failed',src,e);
    if(window.cv&&!window.cv.Mat)window.cv=null;
   }
  }
  throw Error('Không tải được OpenCV từ '+errors.join(', ')+'. Hãy kiểm tra mạng và thử nút "Kiểm tra bộ xử lý ảnh".');
 })().catch(e=>{cvPromise=null;$('cvStatus').textContent='Lỗi bộ nhận diện ảnh';throw e});
 return cvPromise;
}
async function ensureLayouts(){if(!layouts){const r=await fetch('./layouts.json',{cache:'force-cache'});if(!r.ok)throw Error('Không tải được tọa độ mẫu phiếu');layouts=await r.json();}return layouts;}
// The four outer printed fiducials are A4 portrait: 547.28 x 793.89 PDF points.
// Never resize the guide's X and Y independently: that made it look square on phones.
// object-fit:contain keeps the complete frame; the guide is fitted ONLY in visible pixels.
const FIDUCIAL_ASPECT=547.2756/793.8898;
function cameraGuideMetrics(sw,sh,videoW,videoH){
 if(!(sw>0&&sh>0&&videoW>0&&videoH>0))return null;
 const aspect=videoW/videoH;
 const viewW=Math.min(sw,sh*aspect),viewH=Math.min(sh,sw/aspect);
 const markerW=Math.min(viewW*.90,viewH*.90*FIDUCIAL_ASPECT);
 const markerH=markerW/FIDUCIAL_ASPECT;
 return {viewW,viewH,markerW,markerH,aspect};
}
function fitGuideToVisibleVideo(){
 const v=$('video'),surface=$('cameraSurface'),guide=$('captureGuide'),note=$('videoFormatNote');
 // Never infer physical document orientation merely from videoWidth/videoHeight.
 // Mobile camera metadata may report landscape frames even while the preview is upright.
 const rotated=cameraRotation!==0;
 v.classList.toggle('rotate-landscape',rotated);
 v.style.setProperty('--camera-rotation',cameraRotation+'deg');
 if(rotated){v.style.width=surface.clientHeight+'px';v.style.height=surface.clientWidth+'px';}
 else {v.style.width='';v.style.height='';}
 // The video uses object-fit: cover. Calculate the A4 marker guide from the
 // visible portrait viewport, not from the uncropped landscape camera ratio.
 // The original, un-cropped camera frame is still used to read OMR.
 const sw=surface.clientWidth,sh=surface.clientHeight;
 if(!(sw>0&&sh>0&&v.videoWidth&&v.videoHeight)){
  guide.style.width='';guide.style.height='';
  if(note)note.textContent='Khung phiếu A4 · giữ điện thoại dọc';
  return;
 }
 const markerH=Math.min(sh*.88,sw*.91/FIDUCIAL_ASPECT);
 const markerW=markerH*FIDUCIAL_ASPECT;
 guide.style.width=Math.round(markerW)+'px';
 guide.style.height=Math.round(markerH)+'px';
 if(note)note.textContent='Camera toàn khung · vùng A4 '+v.videoWidth+'×'+v.videoHeight+(rotated?' · Xoay '+cameraRotation+'°':'');
}
$('video').addEventListener('loadedmetadata',fitGuideToVisibleVideo);
$('video').addEventListener('resize',fitGuideToVisibleVideo);
window.addEventListener('resize',fitGuideToVisibleVideo);
if(typeof ResizeObserver!=='undefined')new ResizeObserver(fitGuideToVisibleVideo).observe($('cameraSurface'));
async function startCamera(){if(stream)return;try{if(!navigator.mediaDevices?.getUserMedia)throw Error('Cần HTTPS và trình duyệt hỗ trợ camera');const cameraOptions={audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1080},height:{ideal:1440},aspectRatio:{ideal:3/4},frameRate:{ideal:30,max:30}}};
let s;try{s=await navigator.mediaDevices.getUserMedia(cameraOptions);}catch(firstError){
 // Some browsers/cameras reject portrait constraints; fall back to rear camera.
 s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
}stream=s;$('video').srcObject=s;await $('video').play();fitGuideToVisibleVideo();$('cameraPlaceholder').hidden=true;$('scanMode').textContent='Camera đang mở';$('scanStatus').textContent='Đặt phiếu phẳng, đủ 4 ô đen trong hình';if($('autoScan').checked)autoTimer=setInterval(autoScanOnce,AUTO_SCAN_INTERVAL_MS);void ensureLayouts().catch(e=>{$('scanStatus').textContent='Không tải được tọa độ phiếu: '+e.message;});}catch(e){toast('Camera: '+e.message);$('scanStatus').textContent=e.message;}}
function stopCamera(){if(autoTimer){clearInterval(autoTimer);autoTimer=null;}if(stream){stream.getTracks().forEach(x=>x.stop());stream=null;}$('video').srcObject=null;$('cameraPlaceholder').hidden=false;$('scanMode').textContent='Đã dừng';lastAuto=null;}
$('startCamera').onclick=startCamera;$('stopCamera').onclick=stopCamera;
$('rotateCamera').onclick=()=>{cameraRotation=cameraRotation===0?270:cameraRotation===270?90:0;fitGuideToVisibleVideo();$('scanStatus').textContent=cameraRotation?'Đã xoay khung hình '+cameraRotation+'°; tiếp tục quét.':'Đã khôi phục hướng camera gốc.';};
$('autoScan').onchange=()=>{if(autoTimer){clearInterval(autoTimer);autoTimer=null;}if(stream&&$('autoScan').checked)autoTimer=setInterval(autoScanOnce,AUTO_SCAN_INTERVAL_MS);};
$('torch').onclick=async()=>{try{const t=stream?.getVideoTracks()[0];if(!t)throw Error('Camera chưa mở');const can=t.getCapabilities?.();if(!can?.torch)throw Error('Thiết bị hoặc trình duyệt không hỗ trợ đèn');await t.applyConstraints({advanced:[{torch:!Boolean(t.getSettings().torch)}]});}catch(e){toast(e.message);}};
function captureVideo(){
 const v=$('video');if(!stream||!v.videoWidth)throw Error('Camera chưa sẵn sàng');
 const scale=Math.min(1,1500/Math.max(v.videoWidth,v.videoHeight));
 const w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);
 const c=$('capture');c.width=cameraRotation?h:w;c.height=cameraRotation?w:h;
 const ctx=c.getContext('2d',{willReadFrequently:true});
 if(cameraRotation===90){ctx.translate(c.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(v,0,0,w,h);}
 else if(cameraRotation===270){ctx.translate(0,c.height);ctx.rotate(-Math.PI/2);ctx.drawImage(v,0,0,w,h);}
 else ctx.drawImage(v,0,0,w,h);
 return c;
}
function imageCanvas(img){const c=$('capture'),scale=Math.min(1,2000/Math.max(img.naturalWidth,img.naturalHeight));c.width=Math.round(img.naturalWidth*scale);c.height=Math.round(img.naturalHeight*scale);c.getContext('2d',{willReadFrequently:true}).drawImage(img,0,0,c.width,c.height);return c;}
// Camera sensors may expose sideways frames despite the phone being upright.
// Inspect actual OMR geometry in 0/90/270/180-degree versions, not videoWidth alone.
// After a successful read, keep the winning orientation to speed up subsequent frames.
function rotatedCanvas(original,degrees){
 if(!degrees)return original;
 const w=original.width,h=original.height;
 const c=document.createElement('canvas');
 c.width=degrees===90||degrees===270?h:w;
 c.height=degrees===90||degrees===270?w:h;
 const g=c.getContext('2d',{willReadFrequently:true});
 if(degrees===90){g.translate(c.width,0);g.rotate(Math.PI/2);}
 else if(degrees===270){g.translate(0,c.height);g.rotate(-Math.PI/2);}
 else if(degrees===180){g.translate(c.width,c.height);g.rotate(Math.PI);}
 g.drawImage(original,0,0);
 return c;
}
let lastGoodOrientation=null,scanDirectionAttempt=0;
async function trySheetOrientations(c,layout,cv,exam,manual=false){
 const results=[],errors=[];
 const normal=[lastGoodOrientation,0,90,270,180].filter((v,i,all)=>v!==null&&all.indexOf(v)===i);
 // Most frames use only the previous valid angle; periodically try all angles
 // until a real student and exam code are read, including sideways sensor frames.
 const fullSearch=manual||lastGoodOrientation===null||(++scanDirectionAttempt%3===0&&!lastAuto);
 const directions=fullSearch?normal:normal.slice(0,1);
 for(const deg of directions){
  // Yield before entering synchronous OpenCV: update the progress message on Samsung.
  if(manual)await new Promise(resolve=>requestAnimationFrame(resolve));
  try{
   const rotated=rotatedCanvas(c,deg);
   // The existing reader locates the four outside fiducials. For the original
   // three-part 3-digit printed sheet, read actual bubble centers afterward.
   // All other paper formats continue to use their unchanged legacy reader.
   const locator=readSheet(rotated,layout,cv,exam.counts);
   const verified=exam.form!=='120'&&Number(exam.digits)===3&&layout.exam_code?.length===3;
   const result=exam.form==='moet'?readMinistrySheet(rotated,locator.markers,exam.counts,layout):exam.form==='120'?
     readPrinted120WithMarkers(rotated,locator.markers,exam.counts,exam.digits):
     (verified?readVerifiedWithMarkers(rotated,locator.markers,exam.counts):locator);
   const knownStudent=Boolean(scopedStudent63(exam,result.sbd));
   const knownCode=Boolean(exam.keys?.[result.examCode]);
   // Prefer a valid code from the selected exam; never invent or replace a code.
   const score=(knownCode&&result.codeConfidence===1?12:0)+(knownStudent?2:0)+(result.confidence||0)*3-
    Math.min(2,(result.uncertain?.length||0)*.025);
   results.push({result,deg,score,knownStudent,knownCode});
   if(knownCode&&result.codeConfidence===1&&result.confidence>=.95&&!result.uncertain.some(x=>!x.startsWith('SBD '))){lastGoodOrientation=deg;break;}
  }catch(e){errors.push(deg+'°: '+e.message);}
 }
 if(!results.length){lastGoodOrientation=null;throw Error('Không xác định được mốc phiếu ('+errors.slice(0,2).join(' | ').slice(0,180)+')');}
 results.sort((a,b)=>b.score-a.score);
 if(results[0].knownCode&&results[0].result.codeConfidence===1)lastGoodOrientation=results[0].deg;
 return results[0];
}
async function readCanvas(c,manual=false,origin='camera'){if(captureBusy)return;const exam=selectedExam();if(!exam){$('scanStatus').textContent='Chưa chọn môn/kỳ kiểm tra. Hãy tạo đề, nhập đáp án và chọn kỳ kiểm tra trước khi chấm.';if(manual)toast('Hãy tạo và chọn kỳ kiểm tra trước');return;}
 // Roster can be attached after scoring.
 if(!manual&&!Object.keys(exam.keys||{}).length){$('scanStatus').textContent='Chưa có bộ đáp án cho '+(exam.subject||exam.name)+'. Vào Đề & đáp án để nhập mã đề trước khi chấm.';return;}
 captureBusy=true;if(manual)lastReviewImage=c.toDataURL('image/jpeg',.65);const t0=performance.now();$('scanStatus').textContent='Đang phân tích phiếu…';if(manual)await new Promise(resolve=>requestAnimationFrame(resolve));try{
  const geometry=await ensureLayouts(),cv=null;
  const key='ChamPro_Phieu_'+(exam.form==='120'?'120Cau':'3Phan')+'_MaDe'+exam.digits;
  const layout=exam.form==='moet'?ministryLayout:geometry[key];
  if(!layout)throw Error('Không có tọa độ mẫu phiếu '+key);
  const match=await trySheetOrientations(c,layout,cv,exam,manual),result=match.result;
  if(match.deg&&origin==='camera'&&stream&&match.knownCode&&result.confidence>=.9){
    // OCR already rotated the captured frame. Do not rotate the live preview:
    // doing so makes consecutive scans disagree and blocks automatic grading.
    $('scanStatus').textContent='Đã nhận diện hướng ảnh '+match.deg+'°';
   }
  if(match.knownCode&&result.codeConfidence===1){$('captureGuide').classList.add('detected');setTimeout(()=>$('captureGuide').classList.remove('detected'),550);}$('scanInfo').textContent=`Đã đọc SBD ${result.sbd||'?'}, mã đề ${result.examCode||'?'}; độ tin cậy ${(result.confidence*100).toFixed(0)}%; ${result.uncertain.length} ô cần xem. ${(performance.now()-t0).toFixed(0)} ms`;
  $('scanStatus').textContent='Đã nhận diện SBD '+(result.sbd||'?')+' · mã đề '+(result.examCode||'?')+' · '+(performance.now()-t0).toFixed(0)+' ms';
  if(manual){openReview(exam,result,match.deg,c);return;}
  const student=scopedStudent63(exam,result.sbd),issues=validateForSave(exam,student,result);
   // Blank response cells in the short-answer section are valid; partially
   // detected digits or signs must be reviewed rather than auto-saved.
   if(result.engine==='ChấmPro calibrated printed-sheet v1'&&
      [result.I,result.II,result.III].flat().some(v=>String(v).includes('?')))
     issues.push('Còn ký tự chưa rõ trên phiếu');
  if(exam.form==='moet'&&result.sbdUnclear)issues.push('SBD chưa rõ');
  if(result.codeConfidence!==1)issues.push('Mã đề chưa đọc đủ');
  if(issues.length){
   lastAuto=null;
   const mismatch=issues.includes('Mã đề chưa tồn tại trong bộ đáp án');
   const stored=Object.keys(exam.keys||{}).sort();
   const note=mismatch
    ?'Camera đọc mã '+(result.examCode||'(trống)')+' · Môn/kỳ đang chọn: '+[exam.gradeClass,exam.name,exam.subject].filter(Boolean).join(' · ')+' · Mã đã lưu: '+(stored.join(', ')||'(trống)')+'. '
    :'';
   $('scanStatus').textContent='Chưa thể lưu: '+note+issues.slice(0,3).join('; ');
   $('scanInfo').textContent+=' | '+note+issues.join('; ');
   return;
  }
  const fingerprint=JSON.stringify([exam.id,student?.id||(exam.form==='moet'?result.sbd:'CHUA_GAN'),result.examCode,result.I.slice(0,exam.counts.I),result.II.slice(0,exam.counts.II),result.III.slice(0,exam.counts.III)]);
  const decision=autoSaveDecision({fingerprint,lastSaved,lastAuto,result,knownCode:match.knownCode,knownStudent:!!student,now:Date.now()});
  if(decision==='confirm'){lastAuto={fingerprint,time:Date.now()};$('scanStatus').textContent='Đã đọc mã đề và đáp án. Giữ yên để xác nhận lần hai…';return;}
  if(decision==='duplicate'){$('scanStatus').textContent='Phiếu này vừa chấm, hãy đổi phiếu tiếp theo';return;}
  const done=saveResult(exam,student,result,true);lastSaved=fingerprint;lastAuto=null;lastGoodOrientation=match.deg;
 // Capture JPEG only AFTER scoring has returned; never await network or encoding.
 queueSheetFrame(done.id,c,result.markers,match.deg,exam);
  $('scanStatus').textContent='Đã chấm: '+done.score+'/'+done.max+' điểm'+(student?'':' · Chưa xác định học sinh; gán SBD trong Kết quả');
 }catch(e){if(manual)toast('Không nhận diện được: '+e.message+'; có thể nhập thủ công.');$('scanStatus').textContent='Không nhận diện: '+e.message;$('scanInfo').textContent='Lỗi nhận diện: '+e.message;lastAuto=null;if(manual){openReview(exam,{sbd:'',examCode:'',I:[],II:[],III:[],confidence:0,uncertain:['Chưa đọc được ảnh – nhập tay']});}}
 finally{captureBusy=false;}}
async function autoScanOnce(){if(!stream||captureBusy||$('reviewDialog').open||!$('autoScan').checked)return;try{await readCanvas(captureVideo(),false);}catch(e){$('scanStatus').textContent=e.message;}}
$('snap').onclick=async()=>{try{await readCanvas(captureVideo(),true);}catch(e){toast(e.message)}};
$('openPhoto').onclick=async()=>{const file=$('photoFile').files[0];if(!file)return toast('Hãy chọn ảnh phiếu trước');const url=URL.createObjectURL(file),img=new Image();img.onload=async()=>{try{await readCanvas(imageCanvas(img),true,'photo');}catch(e){toast(e.message);}finally{URL.revokeObjectURL(url);}};img.onerror=()=>{URL.revokeObjectURL(url);toast('Không mở được ảnh')};img.src=url;};
$('testEngine').onclick=async()=>{try{const geometry=await ensureLayouts();if(Object.keys(geometry).length<4)throw Error('Thiếu mẫu phiếu');toast('Bộ đọc ảnh nhẹ và 4 mẫu phiếu đã sẵn sàng');}catch(e){toast(e.message);}};
function openReview(exam,omr,angle=0,frame=null){review={exam,omr,angle:0,frame:accountOwner&&frame?copyReviewFrame(frame,angle):null};const student=scopedStudent63(exam,omr.sbd);const info=omr.uncertain?.length?`<p class="warning">Có ${omr.uncertain.length} ô chưa rõ. Hãy kiểm tra với ảnh phiếu trước khi lưu.</p>`:'<p class="success">Đã nhận dạng. Kiểm tra SBD, mã đề và đáp án trước khi lưu.</p>';
 const field=(p,num,val,opts)=>`<label>${p} ${num}<input data-p="${p}" data-q="${num-1}" ${opts||''} value="${esc(val)}"></label>`;
 $('reviewBody').innerHTML=info+(lastReviewImage?`<details><summary>Ảnh phiếu đang kiểm tra (không lưu vào kết quả)</summary><img src="${lastReviewImage}" alt="Ảnh phiếu để đối chiếu" style="display:block;width:100%;max-height:460px;object-fit:contain;background:#0b1724;margin:8px 0 15px"></details>`:'')+`<div class="review-data"><label>Học sinh<select id="reviewStudent"><option value="">-- Chọn học sinh --</option>${scopedStudents63(exam).map(s=>`<option value="${esc(s.id)}" ${student?.id===s.id?'selected':''}>${esc(s.sbd)} - ${esc(s.name)}</option>`).join('')}</select></label><label>SBD đọc từ phiếu<input id="reviewSbd" value="${esc(omr.sbd)}" maxlength="12" inputmode="numeric"></label><label>Mã đề<input id="reviewCode" value="${esc(omr.examCode)}" maxlength="4" inputmode="numeric"></label></div><h3>Phần I</h3><div class="answeredit">${Array.from({length:exam.counts.I},(_,i)=>field('I',i+1,omr.I?.[i]||'', 'maxlength="3"')).join('')}</div>${exam.counts.II?'<h3>Phần II (Đ/S, 4 ý)</h3><div class="answeredit">'+Array.from({length:exam.counts.II},(_,i)=>field('II',i+1,omr.II?.[i]||'', 'maxlength="4"')).join('')+'</div>':''}${exam.counts.III?'<h3>Phần III</h3><div class="answeredit">'+Array.from({length:exam.counts.III},(_,i)=>field('III',i+1,omr.III?.[i]||'', '')).join('')+'</div>':''}`;
 $('saveReview').hidden=false;$('reviewDialog').showModal();}
function saveResult(exam,student,ans,fromAuto=false){
 const value=grade(exam,{examCode:ans.examCode,I:ans.I,II:ans.II,III:ans.III});
 const exists=student?db.results.find(x=>x.examId===exam.id&&x.studentId===student.id):null;
 if(exists&&!fromAuto&&!confirm('Bài này đã được chấm. Ghi đè kết quả cũ?'))return null;
 if(exists&&fromAuto)throw Error('Bài đã có trong lịch sử, không chấm trùng');
 const record={id:exists?.id||id(),examId:exam.id,gradeClass:exam.gradeClass||student?.classroom||'',subject:exam.subject||'',period:exam.name,
  studentId:student?.id||null,studentName:student?.name||'Chưa xác định học sinh',classroom:student?.classroom||'',sbd:student?.sbd||preserveSbd(ans.sbd),rawSbd:preserveSbd(ans.sbd),
  pendingStudent:!student,examCode:ans.examCode,answers:{I:ans.I,II:ans.II,III:ans.III,...(exam.form==='moet'&&ans.IIIColumns?{IIIColumns:ans.IIIColumns}:{})},score:value.total,max:value.max,parts:value.points,savedAt:new Date().toISOString()};
 db.results=db.results.filter(x=>x.id!==record.id);db.results.push(record);save();
 $('scanPerson').textContent=record.studentName;$('scanScore').textContent=(student?'SBD '+record.sbd:'Chưa gán SBD')+' · '+record.score+'/'+record.max+' điểm';$('scanMode').textContent='Đã chấm';
 const flash=$('resultFlash');$('flashName').textContent=record.studentName;$('flashScore').textContent=record.score+'/'+record.max+' điểm';
 flash.hidden=false;clearTimeout(saveResult._flash);saveResult._flash=setTimeout(()=>{flash.hidden=true;$('scanMode').textContent='Sẵn sàng chấm bài tiếp';},1100);
 if(navigator.vibrate)try{navigator.vibrate(90);}catch{}return record;
}
$('saveReview').onclick=()=>{try{if(!review)return;const student=db.students.find(s=>s.id===$('reviewStudent').value),exam=review.exam,sbd=preserveSbd($('reviewSbd').value),examCode=$('reviewCode').value.trim();if(student&&exam.gradeClass&&roomName63(student.classroom)!==roomName63(exam.gradeClass))throw Error('Học sinh không thuộc lớp đã chọn');if(student&&sbd&&canonicalSbd(student.sbd)!==canonicalSbd(sbd))throw Error('SBD không khớp học sinh đã chọn');if(!exam.keys[examCode])throw Error('Không tìm thấy đáp án cho mã đề '+examCode);
 const answers={sbd,examCode,I:[],II:[],III:[]};document.querySelectorAll('#reviewBody input[data-p]').forEach(i=>{answers[i.dataset.p][Number(i.dataset.q)]=i.value.trim().toUpperCase()});
 if(!Object.values({I:answers.I,II:answers.II,III:answers.III}).flat().some(Boolean))throw Error('Chưa có câu trả lời nào');
 if(answers.I.some(x=>x&&!/^[ABCD]$/.test(x)))throw Error('Phần I chỉ chọn A/B/C/D');
 if(answers.II.some(x=>x&&!/^[ĐSD? ]{0,4}$/.test(x)))throw Error('Phần II chỉ nhập 4 ký tự Đ/S');
 const done=saveResult(exam,student,answers,false);if(!done)return;
 if(review.frame)queueSheetFrame(done.id,review.frame,review.omr.markers,review.angle,exam);
 review=null;$('reviewDialog').close();toast('Đã chấm và lưu: '+done.score+'/'+done.max+' điểm');
 }catch(e){toast('Không lưu được: '+e.message);}};
$('closeReview').onclick=()=>{review=null;$('reviewDialog').close();};
function copyReviewFrame(frame,angle){
 const oriented=rotatedCanvas(frame,angle);
 const copy=document.createElement('canvas');
 copy.width=oriented.width;copy.height=oriented.height;
 copy.getContext('2d').drawImage(oriented,0,0);
 return copy;
}
function queueSheetFrame(resultId,frame,markers,angle,exam){
 if(!accountOwner||!frame||!Array.isArray(markers)||markers.length!==4)return;
 // Snapshot the exact confirmed frame now, before the reused capture canvas
 // can contain a different student's sheet. Encoding and IDB remain deferred.
 try{
  const accepted=enqueueSheetPhoto({
   id:resultId,canvas:angle?rotatedCanvas(frame,angle):frame,markers,
   angle:0,form:exam.form,digits:exam.digits,examId:exam.id
  });
  if(!accepted)console.warn('Ảnh phiếu chưa lưu được: hàng đợi ảnh đang đầy');
 }catch(e){console.warn('Ảnh phiếu chưa lưu được:',e);}
}
// Offline PWA install prompt
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('installBtn').hidden=false;});
$('installBtn').onclick=async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;$('installBtn').hidden=true;}};
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
document.querySelectorAll('[data-goto]').forEach(el=>el.onclick=()=>navigate(el.dataset.goto));
$('nav').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)navigate(b.dataset.page)});
initFlexibleKeyEditor();
const gradedReview=initGradedReview({getDb,save,toast,canEdit:()=>accountOwner===platformOwner(),onDelete:openResultDelete});
render();queueClassCatalog64();
export {getDb,save,toast,spreadsheetRows,loadScript,sendFile};
function getDb(){return db;}
// Additive, offline-first sync bridge. Keep the historical data key untouched.
function applySyncDb(next){
 if(mixedEmbedded&&localStorage.getItem(dataKey)&&JSON.stringify(withClassCatalog63(JSON.parse(localStorage.getItem(dataKey))))!==JSON.stringify(db))throw Object.assign(Error('Dữ liệu vừa thay đổi ở tab khác'),{code:'SYNC_PAUSE'});
 if(!accountOwner||platformOwner()!==accountOwner)throw Error('Phiên đồng bộ đã thay đổi');
 if(next?.schema!==1||!Array.isArray(next.exams)||!Array.isArray(next.students)||!Array.isArray(next.results))
  throw Error('Không thể lưu dữ liệu đồng bộ không đúng định dạng');
 const previous=db;db=withClassCatalog63(next);
 try{save();}catch(error){db=previous;throw error;}
}
window.champroAppData=Object.freeze({
 getDb,applySyncDb,reconcileRoster:()=>{if(relinkRoster63(db))save();else queueClassCatalog64();},syncOwner:accountOwner,isCameraBusy:()=>Boolean(captureBusy||stream||$('reviewDialog').open||deletingExam||(mixedEmbedded&&!transferFinished))
});

// Same-tab mixer handoff. Never import into a guest or another account.
// Verify server identity before consuming the owner-scoped pending record.
// Existing save() queues the new/updated exam for the normal two-way sync.
const transferId=new URL(location.href).searchParams.get('mixed');
const validTransferId=typeof transferId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(transferId);
const mixedEmbedded=validTransferId&&new URL(location.href).searchParams.get('mixedEmbed')==='1'&&window.parent!==window;
let transferRunning=false,transferFinished=false,embeddedExamId='';
function notifyMixer(status,message=''){
 if(mixedEmbedded)window.parent.postMessage({type:'champro-mixed-transfer',requestId:transferId,status,message},location.origin);
}
window.addEventListener('champro-sync-event',ev=>{
 const e=ev.detail;
 if(mixedEmbedded&&transferFinished&&embeddedExamId&&((e?.kind==='uploaded'&&e.record==='exam:'+embeddedExamId&&!e.stillDirty)||(e?.kind==='synced'&&!e.pending&&!e.conflicts)))notifyMixer('synced');
});
function transferNotice(title,message,{actions=false,rename=false}={}){
 $('mixTransferNotice').hidden=false;$('mixTransferTitle').textContent=title;$('mixTransferMessage').textContent=message;
 $('mixTransferActions').hidden=!actions;$('mixTransferRename').hidden=!rename;
 if(actions)notifyMixer('blocked',message);
}
function finishTransferUrl(){
 const u=new URL(location.href);u.searchParams.delete('mixed');history.replaceState(null,'',u.pathname+u.search+u.hash);
}
function openTransferredExam(exam){
 if(dirtyKey())return; // Never discard a user's unrelated unsaved draft.
 $('keyExam').value=exam.id;const code=firstCode(exam);$('keyCode').value=code;loadOpenKey(exam,code);
}
async function consumeMixedTransfer(renameTo=''){
 if(!validTransferId||transferRunning||transferFinished)return;
 transferRunning=true;
 try{
  if(!accountOwner||platformOwner()!==accountOwner){
   transferNotice('Chờ đăng nhập','Đăng nhập đúng tài khoản đã trộn đề. Bộ đáp án vẫn đang chờ lưu.',{actions:true});return;
  }
  transferNotice('Đang lưu bộ đáp án','Đang xác minh tài khoản ChamPro…');
  const owner=await verifyMixedTransferOwner(accountOwner);
  if(owner!==accountOwner||platformOwner()!==accountOwner)throw Error('Phiên tài khoản đã thay đổi. Chưa lưu bộ đề.');
  const task=async()=>{
   if(platformOwner()!==accountOwner)throw Error('Phiên tài khoản đã thay đổi. Chưa lưu bộ đề.');
   // Prevent this freshly opened app tab from overwriting a concurrent local
   // write from another tab. Reopening the URL reloads authoritative local data.
   const assertLocal=()=>{
    if(platformOwner()!==accountOwner)throw Error('Phiên tài khoản đã thay đổi. Chưa lưu bộ đề.');
    const stored=localStorage.getItem(dataKey);
    if(stored){const disk=withClassCatalog63(JSON.parse(stored));if(JSON.stringify(disk)!==JSON.stringify(db))throw Error('Dữ liệu vừa thay đổi ở tab khác. Nhấn F5 rồi thử lại; bộ đề chờ vẫn được giữ.');}
   };
   assertLocal();
   let entry=readMixedTransfers(owner).find(e=>e.requestId===transferId);
   if(!entry){
    const prior=db.exams.find(e=>e.id==='mix-'+transferId);
    if(prior){transferFinished=true;embeddedExamId=prior.id;finishTransferUrl();notifyMixer('saved');openTransferredExam(prior);transferNotice('Đã lưu vào ChamPro','Bộ đề đã có trong Đề & đáp án.');return;}
    throw Error('Không tìm thấy yêu cầu chờ lưu của tài khoản này. Hãy mở lại trang trộn đề và chuyển bộ đáp án.');
   }
   if(renameTo)entry=renameMixedTransfer(entry,renameTo);
   let plan=planMixedTransfer(db,entry);
   if(plan.status==='conflict'){
    $('mixTransferName').value=entry.exam.name;
    transferNotice('Chưa lưu vì trùng kỳ kiểm tra',plan.reason,{actions:true,rename:true});return;
   }
   let savedExam=plan.exam;
   if(plan.status==='create'){
    db.exams.push(savedExam);
    try{save();}catch(err){db.exams=db.exams.filter(e=>e.id!==savedExam.id);throw err;}
   }else if(plan.status==='merge'){
    if(mixedEmbedded){transferNotice('Cần xác nhận gộp mã đề','Kỳ này đã có mã đề. Mở ChamPro để xác nhận gộp hoặc đổi tên, kết quả trộn vẫn được giữ.',{actions:true,rename:true});return;}
    if(!confirm('Kỳ này đã có '+plan.existingCodeCount+' mã đề. Thêm '+plan.addedCodeCount+' mã mới và giữ nguyên đáp án, điểm cũ?')){
     transferNotice('Bộ đề đang chờ lưu','Chưa thêm mã đề; có thể thử lại hoặc đổi tên kỳ kiểm tra.',{actions:true,rename:true});$('mixTransferName').value=entry.exam.name;return;
    }
    assertLocal();plan=planMixedTransfer(db,entry);
    if(plan.status!=='merge')throw Error('Kỳ kiểm tra vừa thay đổi. Hãy thử lại.');
    const i=db.exams.findIndex(e=>e.id===plan.examId);if(i<0)throw Error('Kỳ kiểm tra gốc đã thay đổi.');
    const before=db.exams[i];
    db.exams[i]=savedExam={...before,keys:{...(before.keys||{}),...(plan.keys||{})}};
    try{save();}catch(err){db.exams[i]=before;throw err;}
   }else if(plan.status!=='already-saved')throw Error('Không xác nhận được bộ đề.');
   // Acknowledgment follows persistence; a retry is safe by request ID.
   try{ackMixedTransfer(owner,transferId);}catch(err){console.warn('Yêu cầu đã lưu nhưng chưa dọn trạng thái chờ:',err.message);}
   transferFinished=true;embeddedExamId=savedExam.id;finishTransferUrl();notifyMixer('saved');openTransferredExam(savedExam);
   transferNotice('Đã lưu vào ChamPro',savedExam.name+' · '+savedExam.subject+' · '+savedExam.gradeClass+' · '+Object.keys(entry.exam.keys).length+' mã đề. Tự đồng bộ với ứng dụng cùng tài khoản khi có mạng.');
   toast('Đã lưu bộ đề trộn vào ChamPro.');
  };
  if(navigator.locks?.request)await navigator.locks.request('champro-mix-import:'+owner,task);
  else await task();
 }catch(e){transferNotice('Bộ đề đang chờ lưu',e.message||'Chưa lưu được. Thử lại sau.',{actions:true});}
 finally{transferRunning=false;}
}
if(validTransferId){
 navigate('exams');void consumeMixedTransfer();
 $('mixTransferRetry').onclick=()=>void consumeMixedTransfer();
 $('mixTransferRenameSave').onclick=()=>{const name=$('mixTransferName').value.trim();if(!name)return toast('Hãy nhập tên kỳ kiểm tra mới.');void consumeMixedTransfer(name);};
 $('mixTransferCancel').onclick=()=>{
  if(transferRunning||transferFinished||!accountOwner||platformOwner()!==accountOwner)return;
  if(!confirm('Hủy bộ đề đang chờ chuyển? Các kỳ kiểm tra đã lưu không thay đổi.'))return;
  try{ackMixedTransfer(accountOwner,transferId);transferFinished=true;finishTransferUrl();$('mixTransferNotice').hidden=true;}
  catch(e){toast(e.message);}
 };
 window.addEventListener('online',()=>void consumeMixedTransfer());
}
// Re-open the correct local namespace when the login changes; never clear data.
function checkAccountNamespace(){if(accountOwner!==platformOwner())location.reload();}
window.addEventListener('champro-auth-updated',checkAccountNamespace);
window.addEventListener('champro-auth-logout',checkAccountNamespace);
window.addEventListener('focus',()=>{const current=platformOwner();if(current&&current!==accountOwner)location.reload();});
