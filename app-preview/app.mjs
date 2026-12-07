import {grade,parseRows,toCsv,validateForSave} from './grader.mjs';
import {sortResults,exportResultPdf} from './result-pdf.mjs';
import {AUTO_SCAN_INTERVAL_MS,autoSaveDecision} from './auto-scan-policy.mjs';
import {allocateExamPoints} from './compact-points.mjs';
import {initFlexibleKeyEditor,setFlexibleCounts,refreshFlexibleKeyEditor} from './answer-flex-editor.mjs';
import {readSheet} from './omr-native.mjs';
import {ministryLayout} from './ministry-layout.mjs';
import {readMinistrySheet} from './ministry-omr.mjs';
import {findDuplicate,hasScore} from './duplicate-v22.mjs';
import {readVerifiedWithMarkers} from './omr-verified-paper.mjs';
import {readPrinted120WithMarkers} from './omr-printed-120.mjs';
import {preserveSbd,canonicalSbd,validSbd,findStudentForSbd} from './student-identity.mjs';
import {enqueueSheetPhoto,showSheetPhoto} from './sheet-photo-store.mjs';
import {guardDeletedPhotos,purgeDeletedPhotos} from './sheet-photo-store.mjs';
import {deletionPlan,retainDeletionGuards,purgeLegacyOrphans} from './delete-records-v30.mjs';
import {regradeAffectedResults,correctedRecord} from './result-review.mjs';
import {renderResultEditor,bindResultEditor,collectResultEditor} from './result-review-ui.mjs';
import {queueLocalMirror,readLocalMirror,isValidSnapshot,getLocalStorageStatus,requestPersistentLocalStorage} from './local-data-store.mjs';
const $=id=>document.getElementById(id);
// Canvas-only OMR: no heavy OpenCV startup on Samsung browsers.

const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const storedKey='champro-app-preview-v1';
let lastSheetSeen=0;
let lastFrameTime=-1,historyFilterInitialized=false,pdfBusy=false;
// Camera diagnostics remain hidden; only saved result carries the review flag.
function scanAlert(){}
function resetScanAlert(){lastFrameTime=-1;}
const findScanStudent=(exam,sbd)=>!validSbd(sbd)?null:exam.form==='moet'?(db.students.find(s=>preserveSbd(s.sbd)===preserveSbd(sbd))||null):findStudentForSbd(db.students,sbd);
const fresh=()=>({schema:1,exams:[],students:[],results:[]});
let db=fresh(),layouts=null,cvPromise=null,stream=null,autoTimer=null,captureBusy=false,review=null,lastAuto=null,lastSaved='',installPrompt=null,lastReviewImage='',cameraRotation=0;
try{const old=JSON.parse(localStorage.getItem(storedKey)||'null');if(old&&Array.isArray(old.exams)&&Array.isArray(old.students)&&Array.isArray(old.results))db=old;}catch(e){console.warn('localStorage invalid',e)}
let selectedResults=new Set(),deleting=false;
function cleanDeletedPhotos(){guardDeletedPhotos(db.deletedResultIds,db.deletedExamIds);return purgeDeletedPhotos(db.deletedResultIds,db.deletedExamIds);}
const id=()=>globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(16).slice(2);
function save(){try{localStorage.setItem(storedKey,JSON.stringify(db));}catch(e){toast('Không lưu được: bộ nhớ trình duyệt đầy. Hãy xuất bản sao lưu.');throw e;}render();window.dispatchEvent(new Event('champro-db-updated'));queueLocalMirror(()=>db);}
function toast(m){$('toast').textContent=m;clearTimeout(toast._t);toast._t=setTimeout(()=>$('toast').textContent='',6200);}
function navigate(page){document.body.classList.toggle('scan-active',page==='scan');document.querySelectorAll('.page').forEach(x=>x.classList.toggle('shown',x.id==='page-'+page));document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===page));if(page!=='scan')stopCamera();else syncHistoryExam();window.scrollTo({top:0,behavior:'smooth'});}
function parseLines(text){return String(text||'').split(/\r?\n/).map(x=>x.trim());}
function sendFile(name,text,type='text/plain;charset=utf-8'){const b=new Blob([text],{type}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),3000);}
function examOptions(target,all=false){const prev=target.value;target.innerHTML=(all?'<option value="">Tất cả</option>':'<option value="">-- Chọn kỳ kiểm tra --</option>')+db.exams.map(e=>`<option value="${esc(e.id)}">${esc([e.gradeClass,e.name,e.subject].filter(Boolean).join(' · '))}</option>`).join('');if([...target.options].some(x=>x.value===prev)&&prev)target.value=prev;
 else if(!all&&db.exams.length)target.value=db.exams[0].id;}
function selectedExam(selector='scanExam'){return db.exams.find(x=>x.id===$(selector).value);}
function syncHistoryExam(){const e=$('scanExam')?.value||'';if($('filterExam')){$('filterExam').value=e;renderResults();}}
function render(){
 $('statExams').textContent=new Set(db.exams.map(e=>JSON.stringify([e.gradeClass||'',e.name]))).size;$('statStudents').textContent=db.students.length;$('statResults').textContent=db.results.length;$('statLast').textContent=db.results.length?(db.results.at(-1).pendingCode?'Chờ mã đề':String(db.results.at(-1).score)+'đ'):'—';
 ['scanExam','keyExam','filterExam'].forEach((x,i)=>examOptions($(x),i===2));
 if(!historyFilterInitialized&&$('scanExam').value){historyFilterInitialized=true;$('filterExam').value=$('scanExam').value;}
 $('examList').innerHTML=db.exams.length?db.exams.map(e=>`<div class="record"><div><strong>${esc([e.gradeClass,e.name,e.subject].filter(Boolean).join(' · '))}</strong><small>${e.form==='moet'?'Phiếu TN của Bộ GD&ĐT':e.form==='120'?'120 câu':'3 phần'} · Mã ${e.digits} số · ${Object.keys(e.keys||{}).length} mã đề</small></div><div class="actions"><button class="outline" data-editexam="${esc(e.id)}">Đáp án</button><button class="outline" data-delexam="${esc(e.id)}">Xóa</button></div></div>`).join(''):'<p class="muted">Chưa có kỳ kiểm tra. Hãy tạo ở bên trái.</p>';
 renderStudents();renderResults();
}
function renderStudents(){const keyword=$('studentSearch').value.toLowerCase();const rows=db.students.filter(s=>(s.sbd+' '+s.name+' '+s.classroom).toLowerCase().includes(keyword)).sort((a,b)=>a.classroom.localeCompare(b.classroom)||a.sbd.localeCompare(b.sbd));
 $('studentsTable').innerHTML=rows.map(s=>`<tr><td>${esc(s.sbd)}</td><td>${esc(s.name)}</td><td>${esc(s.classroom)}</td><td><button class="outline" data-delstudent="${esc(s.id)}">Xóa</button></td></tr>`).join('')||'<tr><td colspan="4">Chưa có học sinh.</td></tr>';}
function filteredResults(){const e=$('filterExam').value,q=$('resultsSearch').value.toLowerCase();return db.results.filter(r=>(!e||r.examId===e)&&(!q||(r.studentName+' '+r.sbd+' '+r.examCode+' '+(r.rawSbd||'')).toLowerCase().includes(q))).sort((a,b)=>b.savedAt.localeCompare(a.savedAt));}
function historyRows(allInExam=false){const rows=allInExam?db.results.filter(r=>!$('filterExam').value||r.examId===$('filterExam').value):filteredResults();return sortResults(rows,$('resultsSort')?.value||'newest');}
function renderResults(){const rows=historyRows();const visible=new Set(rows.map(r=>r.id));selectedResults=new Set([...selectedResults].filter(id=>visible.has(id)));$('resultsTable').innerHTML=rows.map(r=>`<tr><td><input type="checkbox" class="cp-result-check" data-selectresult="${esc(r.id)}" ${selectedResults.has(r.id)?'checked':''} aria-label="Chọn bài chấm"></td><td>${esc(new Date(r.savedAt).toLocaleString('vi-VN'))}</td><td>${esc(db.exams.find(e=>e.id===r.examId)?.subject||r.subject||'')}</td><td>${esc(r.pendingStudent?'Chưa xác định học sinh':r.studentName)}${r.photoStatus==='failed'?'<small class="cp-pending-code">Thiếu ảnh phiếu</small>':''}</td><td>${esc(r.sbd||'Chưa gán')}</td><td>${esc(r.pendingCode?(r.rawExamCode||'Chưa rõ'):r.examCode)}${r.pendingCode?'<small class="cp-pending-code">KIỂM TRA LẠI MÃ ĐỀ</small>':''}</td><td class="grade">${r.pendingCode?'<span class="cp-pending-code">0 điểm tạm thời</span>':esc(r.score)+' / '+esc(r.max)}</td><td><div class="actions"><button class="outline" data-result="${esc(r.id)}">Xem</button><button class="outline cp-delete-result" data-delete-result="${esc(r.id)}">Xóa</button></div></td></tr>`).join('')||'<tr><td colspan="8">Chưa có kết quả.</td></tr>';refreshSelection();}
function validateExamInput(f){const form=f.get('form'),digits=form==='moet'?4:Number(f.get('digits')),counts={I:Number(f.get('cI')),II:Number(f.get('cII')),III:Number(f.get('cIII'))};if(!f.get('name')?.trim())throw Error('Hãy nhập tên kỳ kiểm tra');if(![3,4].includes(digits))throw Error('Mã đề phải có 3 hoặc 4 chữ số');if(Object.values(counts).some(x=>!Number.isInteger(x)||x<0))throw Error('Số câu không hợp lệ');if(form==='120'&&(counts.I>120||counts.II||counts.III))throw Error('Phiếu 120 câu chỉ dùng phần I (tối đa 120 câu).');if(form!=='120'&&(counts.I>40||counts.II>8||counts.III>6))throw Error('Phiếu 3 phần chỉ hỗ trợ I≤40, II≤8, III≤6 trên mẫu giấy gốc.');return {form,digits,counts};}
$('examForm').addEventListener('submit',ev=>{ev.preventDefault();try{const f=new FormData(ev.target);const v=validateExamInput(f);const gradeClass=String(f.get('gradeClass')||'').trim(),subject=String(f.get('subject')||'').trim(),period=String(f.get('name')||'').trim();
if(!gradeClass||!subject)throw Error('Cần nhập Khối/Lớp và Môn học');
if(db.exams.some(e=>String(e.gradeClass||'').toLowerCase()===gradeClass.toLowerCase()&&e.name.toLowerCase()===period.toLowerCase()&&String(e.subject||'').toLowerCase()===subject.toLowerCase()))throw Error('Môn này đã có trong kỳ kiểm tra. Hãy mở để nhập mã đề khác.');
const allocation=allocateExamPoints(v.form,v.counts,f.get('totalI'),f.get('totalIII'));
 const created={id:id(),name:period,gradeClass,subject,...v,keys:{},rules:allocation.rules};db.exams.push(created);save();
 $('keyExam').value=created.id;$('keyExam').dispatchEvent(new Event('change',{bubbles:true}));
 ev.target.reset();ev.target.elements.digits.disabled=false;toast('Đã tạo kỳ kiểm tra và chọn môn vừa tạo. Tiếp tục nhập đáp án Excel hoặc QR.');}catch(e){toast(e.message);}});
document.querySelector('[name=form]').addEventListener('change',ev=>{const f=$('examForm');f.elements.digits.disabled=ev.target.value==='moet';if(ev.target.value==='moet')f.elements.digits.value='4';if(ev.target.value==='120'){f.elements.cI.value=120;f.elements.cII.value=0;f.elements.cIII.value=0;f.elements.totalI.value=1200;f.elements.totalIII.value=0;}else{f.elements.cI.value=18;f.elements.cII.value=4;f.elements.cIII.value=6;f.elements.totalI.value=4.5;f.elements.totalIII.value=1.5;}});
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
 toast('Đã đặt 10 điểm/câu. Bấm Lưu đáp án & quy tắc để áp dụng cho kỳ kiểm tra này.');
};
function codeEditor(){const e=selectedExam('keyExam');const code=$('keyCode').value.trim();const k=e?.keys?.[code];if(!e)return; if(!/^\d{3,4}$/.test(code)){toast('Nhập mã đề 3 hoặc 4 số.');return;}
 $('ruleI').value=e.rules?.I??(e.form==='120'?10:.25);$('ruleIII').value=e.rules?.III??.25;$('ruleII').value=(e.rules?.II||[0,.1,.25,.5,1]).slice(1).join(',');
 for(const p of ['I','II','III']){
   const field=$('key'+p);
   field.value=(k?.[p]||[]).join('\n');
   const wrapper=field.closest('label');
   if(wrapper)wrapper.hidden=e.form==='120'&&p!=='I';
  }
  const mcqLabel=$('keyI').closest('label');
  if(mcqLabel&&mcqLabel.firstChild?.nodeType===3)
    mcqLabel.firstChild.textContent=e.form==='120'
      ?'Đáp án 120 câu trắc nghiệm A/B/C/D – mỗi đáp án một dòng; A|D nếu cả hai đều đúng '
      :'Phần I – mỗi đáp án một dòng; có thể nhập A|C cho nhiều phương án đúng ';
  setFlexibleCounts(e.counts);update120PointsPreview();
 toast(k?'Đã mở bộ đáp án':'Mã đề mới. Hãy nhập đáp án rồi lưu.');}
$('loadKey').onclick=codeEditor;
$('keyExam').addEventListener('change',()=>{const e=selectedExam('keyExam');if(e){$('keyCode').value=Object.keys(e.keys||{})[0]||''.padStart(e.digits,'0');codeEditor();}});
$('saveKey').onclick=()=>{try{const e=selectedExam('keyExam'),code=$('keyCode').value.trim();if(!e)throw Error('Chưa chọn kỳ kiểm tra');if(!new RegExp('^\\d{'+e.digits+'}$').test(code))throw Error('Mã đề phải đúng '+e.digits+' chữ số');
 const I=parseLines($('keyI').value),II=parseLines($('keyII').value),III=parseLines($('keyIII').value);
 for(const p of ['I','II','III'])if(({I,II,III})[p].filter(Boolean).length!==e.counts[p])throw Error(`Phần ${p} phải có đủ ${e.counts[p]} dòng đáp án`);
 if(I.some(x=>x&&!/^(ALL|[ABCD](\|[ABCD])*)$/i.test(x)))throw Error('Phần I: nhập A–D, A|C hoặc ALL');
 if(II.some(x=>x&&!/^(ALL|[ĐSDđsd*]{4})$/.test(x)))throw Error('Phần II: mỗi ý chọn Đ, S hoặc cả hai (*)');
 if(III.some(x=>x!=='ALL'&&x.split('|').some(v=>!v.trim())))throw Error('Phần III: mỗi đáp án bổ sung phải có giá trị');
  const partII=[0,...$('ruleII').value.split(',').map(x=>Number(x.trim()))];if(partII.length!==5||partII.some(x=>!Number.isFinite(x)||x<0))throw Error('Điểm phần II phải gồm bốn số không âm');
 e.rules={I:Number($('ruleI').value),II:partII,III:Number($('ruleIII').value)};
 if(!Number.isFinite(e.rules.I)||!Number.isFinite(e.rules.III)||e.rules.I<0||e.rules.III<0)throw Error('Điểm số không hợp lệ');
 e.keys[code]={I,II:II.map(s=>s.toUpperCase().replaceAll('D','Đ')),III};const stats=regradeAffectedResults(db,e,'Tự chấm lại khi sửa đáp án mã '+code,code);save();refreshFlexibleKeyEditor();toast(`Đã lưu mã đề ${code}. Đã tự chấm lại ${stats.changed}/${stats.checked} bài có thay đổi điểm.`);
 }catch(e){toast('Chưa lưu: '+e.message);}};
$('examList').addEventListener('click',async ev=>{const edit=ev.target.closest('[data-editexam]'),del=ev.target.closest('[data-delexam]');if(edit){$('keyExam').value=edit.dataset.editexam;const e=selectedExam('keyExam');$('keyCode').value=Object.keys(e?.keys||{})[0]||''.padStart(e?.digits||3,'0');codeEditor();$('keyEditor').scrollIntoView({behavior:'smooth'});}if(del){const e=db.exams.find(x=>x.id===del.dataset.delexam);if(!e)return;const n=db.results.filter(r=>r.examId===e.id).length;if(!confirm(`Xóa môn ${e.subject} · ${e.name}? Toàn bộ đáp án, ${n} bài chấm, điểm và ảnh phiếu của môn này sẽ bị xóa. Không thể hoàn tác.`))return;await deleteRecords({examId:e.id});}});
function refreshSelection(){const rows=historyRows(),n=selectedResults.size,all=$('selectAllResults');if(all){all.checked=rows.length>0&&n===rows.length;all.indeterminate=n>0&&n<rows.length;all.disabled=!rows.length||deleting;}$('deleteSelectedResults').disabled=!n||deleting;$('selectedResultCount').textContent=n+' bài đã chọn';}
async function deleteRecords(options){if(deleting||captureBusy||pdfBusy){toast('Hãy hoàn tất thao tác đang chạy trước khi xóa.');return;}deleting=true;stopCamera();refreshSelection();const before=db;try{db=deletionPlan(db,options);try{save();}catch(e){db=before;throw e;}selectedResults.clear();lastSaved='';lastAuto=null;await cleanDeletedPhotos();toast('Đã xóa dữ liệu và ảnh phiếu liên quan.');}catch(e){toast('Xóa dữ liệu: '+e.message+' (ảnh chưa xóa sẽ được thử lại khi mở ứng dụng)');}finally{deleting=false;render();}}
$('resultsTable').addEventListener('change',ev=>{const b=ev.target.closest('[data-selectresult]');if(!b)return;if(b.checked)selectedResults.add(b.dataset.selectresult);else selectedResults.delete(b.dataset.selectresult);refreshSelection();});
$('selectAllResults').addEventListener('change',ev=>{selectedResults=new Set(ev.target.checked?historyRows().map(r=>r.id):[]);renderResults();});
$('deleteSelectedResults').onclick=()=>{const ids=[...selectedResults];if(ids.length&&confirm('Xóa '+ids.length+' bài đã chọn, gồm điểm và ảnh phiếu? Không thể hoàn tác.'))void deleteRecords({resultIds:ids});};
$('resultsTable').addEventListener('click',ev=>{const b=ev.target.closest('[data-delete-result]');if(b&&confirm('Xóa bài chấm này, gồm điểm và ảnh phiếu? Không thể hoàn tác.'))void deleteRecords({resultIds:[b.dataset.deleteResult]});});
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
$('studentForm').onsubmit=ev=>{ev.preventDefault();try{const f=new FormData(ev.target),sbd=preserveSbd(f.get('sbd'));if(!validSbd(sbd))throw Error('SBD phải gồm 1–12 chữ số');if(db.students.some(s=>s.sbd===sbd))throw Error('SBD đã có trong danh sách');db.students.push({id:id(),sbd,name:String(f.get('name')||'').trim(),classroom:String(f.get('classroom')||'').trim()});save();ev.target.reset();toast('Đã thêm học sinh');}catch(e){toast(e.message);}};
$('studentsTable').addEventListener('click',ev=>{const btn=ev.target.closest('[data-delstudent]');if(!btn)return;const s=db.students.find(x=>x.id===btn.dataset.delstudent);if(confirm('Xóa học sinh '+(s?.name||'')+'?')){db.students=db.students.filter(x=>x.id!==btn.dataset.delstudent);save();}});
$('studentSearch').oninput=renderStudents;$('resultsSearch').oninput=renderResults;$('filterExam').onchange=renderResults;
$('scanExam').addEventListener('change',()=>{lastAuto=null;lastSaved='';syncHistoryExam();});
$('resultsSort').onchange=renderResults;
async function runResultPdf(share){if(pdfBusy)return;if(stream||captureBusy){toast('Hãy dừng camera trước khi xuất PDF để không làm chậm chấm bài.');return;}const rows=historyRows(true);if(!rows.length){toast('Chưa có bài chấm để xuất PDF.');return;}pdfBusy=true;$('exportResultsPDF').disabled=$('shareResultsPDF').disabled=true;try{await exportResultPdf(rows,db.exams,{share,progress:(i,n)=>{$('pdfExportStatus').textContent='Đang tạo PDF '+i+'/'+n+' trang…';}});$('pdfExportStatus').textContent='Đã tạo PDF '+rows.length+' trang.';}catch(e){$('pdfExportStatus').textContent='Không xuất được PDF: '+e.message;toast('PDF: '+e.message);}finally{pdfBusy=false;$('exportResultsPDF').disabled=$('shareResultsPDF').disabled=false;}}
$('exportResultsPDF').onclick=()=>void runResultPdf(false);
$('shareResultsPDF').onclick=()=>void runResultPdf(true);
$('studentsSample').onclick=()=>sendFile('ChamPro_Mau_Danh_Sach_Hoc_Sinh.csv',toCsv([['SBD','Họ tên','Lớp'],['1234','Nguyễn Văn A','12A10']]),'text/csv;charset=utf-8');
async function spreadsheetRows(file,sheetName=null){if(/\.csv$/i.test(file.name))return parseRows(await file.text());if(!/\.xlsx?$/i.test(file.name))throw Error('Chỉ hỗ trợ CSV/XLS/XLSX');
 if(!window.XLSX)await loadScript('./vendor/xlsx.full.min.js','XLSX');
 const data=await file.arrayBuffer(),wb=window.XLSX.read(data,{type:'array',cellText:true});return window.XLSX.utils.sheet_to_json((wb.Sheets[sheetName]||wb.Sheets[wb.SheetNames[0]]),{header:1,defval:'',raw:false});}
async function loadScript(src,globalName){await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.async=true;s.onload=resolve;s.onerror=()=>reject(Error('Không tải được thư viện. Cần Internet ở lần sử dụng đầu.'));document.head.append(s);});if(globalName&&!window[globalName])throw Error('Thư viện chưa khởi tạo');}
$('studentsFile').onchange=async ev=>{try{const file=ev.target.files[0];if(!file)return;const rows=await spreadsheetRows(file);const header=(rows[0]||[]).map(x=>String(x).trim().toLowerCase().replace(/\s+/g,''));const idx=(...names)=>header.findIndex(x=>names.includes(x));let i=idx('sbd','sốbáodanh','sob aodanh'.replaceAll(' ',''),'sốbáodanh'.normalize('NFD').replace(/[\u0300-\u036f]/g,'')),j=idx('họtên','hoten','name','fullname'),k=idx('lớp','lop','classroom');if(i<0||j<0)throw Error('Thiếu cột SBD và Họ tên');let added=0;for(const row of rows.slice(1)){const sbd=preserveSbd(row[i]),name=String(row[j]??'').trim();if(!validSbd(sbd)||!name)continue;const classroom=k<0?'':String(row[k]??'').trim(),old=findStudentForSbd(db.students,sbd);
 if(old){if(old.name===name&&(!classroom||!old.classroom||classroom===old.classroom)&&old.sbd!==sbd){old.sbd=sbd;for(const r of db.results)if(r.studentId===old.id)r.sbd=sbd;added++;}continue;}
 db.students.push({id:id(),sbd,name,classroom});added++;}save();toast('Đã nhập '+added+' học sinh mới.');}catch(e){toast('Không nhập được: '+e.message);}ev.target.value='';};
$('keysFile').onchange=async ev=>{try{const e=selectedExam('keyExam');if(!e)throw Error('Hãy chọn kỳ kiểm tra trước');const file=ev.target.files[0];if(!file)return;const rows=await spreadsheetRows(file),head=rows.shift().map(x=>String(x).toLowerCase().trim().replace(/\s+/g,''));const pos=(...a)=>head.findIndex(x=>a.includes(x));const c=pos('ma_de','mãđề','made'),p=pos('phan','phần'),q=pos('cau','câu'),a=pos('dap_an','đápán','dapan');if([c,p,q,a].some(x=>x<0))throw Error('Cần cột ma_de, phan, cau, dap_an');let changed=0;const touched=new Set();for(const row of rows){const code=String(row[c]??'').trim().replace(/\.0$/,'');const part=String(row[p]??'').trim().toUpperCase();const number=Number(row[q]);if(!new RegExp('^\\d{'+e.digits+'}$').test(code)||!['I','II','III'].includes(part)||!Number.isInteger(number)||number<1||number>e.counts[part])continue;const k=e.keys[code]||{I:[],II:[],III:[]};k[part][number-1]=String(row[a]??'').trim();e.keys[code]=k;touched.add(code);changed++;}let reg=0;for(const code of touched){const k=e.keys[code],counts=e.counts;if(['I','II','III'].every(p=>(k[p]||[]).length===counts[p]&&(k[p]||[]).every(v=>String(v??'').trim())))reg+=regradeAffectedResults(db,e,'Tự chấm lại sau khi nhập đáp án mã '+code,code).changed;}save();toast(`Đã nhập ${changed} ô đáp án và tự cập nhật ${reg} bài. Kiểm tra đủ số câu trước khi chấm.`);}catch(e){toast('Không nhập được: '+e.message);}ev.target.value='';};
$('resultsCSV').onclick=()=>sendFile('ChamPro_Ket_Qua.csv',toCsv([['Thời gian','Kỳ kiểm tra','Môn học','Họ tên','Lớp','SBD','Mã đề','Điểm','Điểm tối đa','Phần I','Phần II','Phần III'],...filteredResults().map(r=>[r.savedAt,db.exams.find(e=>e.id===r.examId)?.name||r.period||'',db.exams.find(e=>e.id===r.examId)?.subject||r.subject||'',r.studentName,r.classroom,r.sbd,r.examCode,r.pendingCode?'0 (tạm thời)':r.score,r.max,r.parts.I,r.parts.II,r.parts.III])]),'text/csv;charset=utf-8');
function showSavedResult(resultId,formOverride=null){
 const r=db.results.find(x=>x.id===resultId);if(!r)return;
 const ex=db.exams.find(x=>x.id===r.examId),dlg=$('reviewDialog');
 const view=formOverride||r,body=$('reviewBody');
 const line='<p><strong>'+esc(r.studentName||'Chưa xác định học sinh')+
  '</strong> · '+esc(r.sbd||'Chưa gán SBD')+' · Mã đề '+esc(r.pendingCode?(r.rawExamCode||'Chưa rõ'):r.examCode)+'</p>'+
  (r.pendingCode?'<p class="cp-pending-code">KIỂM TRA LẠI MÃ ĐỀ — 0 điểm tạm thời. Đối chiếu ảnh phiếu, chọn đúng mã đề rồi bấm Lưu chỉnh sửa & chấm lại.</p>':'<p class="success">Điểm hiện tại: '+esc(r.score)+' / '+esc(r.max)+'</p>');
 body.innerHTML=line+(ex?renderResultEditor(view,ex,db.students):
  '<p class="warning">Kỳ kiểm tra gốc đã bị xóa; không thể chỉnh đáp án hoặc chấm lại.</p>');
 const photo=document.createElement('section');photo.className='champro-photo-review';
 photo.setAttribute('aria-label','Ảnh phiếu đã chấm');body.prepend(photo);
 void showSheetPhoto(photo,r,ex);
 if(ex)bindResultEditor(body,db.students);
 dlg.dataset.savedResult=resultId;$('saveReview').hidden=true;
 if(!dlg.open)dlg.showModal();
}
$('resultsTable').addEventListener('click',ev=>{
 const button=ev.target.closest('[data-result]');
 if(button)showSavedResult(button.dataset.result);
});
$('reviewBody').addEventListener('click',ev=>{
 const saveButton=ev.target.closest('#rcSave'),restoreButton=ev.target.closest('#rcRestore');
 if(!saveButton&&!restoreButton)return;
 const resultId=$('reviewDialog').dataset.savedResult,previous=db.results.find(x=>x.id===resultId);
 if(!previous)return;
 const exam=db.exams.find(x=>x.id===previous.examId);
 try{
  if(!exam)throw Error('Không tìm thấy kỳ kiểm tra gốc');
  let changes;
  if(restoreButton){
   if(!previous.machineReadOriginal)throw Error('Không có bản đọc máy ban đầu');
   if(!confirm('Khôi phục SBD, mã đề và các đáp án được máy nhận diện ban đầu rồi chấm lại? Ảnh phiếu gốc được giữ nguyên.'))return;
   const first=previous.machineReadOriginal;
   changes={sbd:first.sbd||'',studentId:first.studentId||'',examCode:first.examCode,
    answers:{I:[...(first.answers?.I||[])],II:[...(first.answers?.II||[])],
     III:[...(first.answers?.III||[])],IIIColumns:first.answers?.IIIColumns||[]},
    reason:'Khôi phục bản đọc máy ban đầu'};
  }else changes=collectResultEditor($('reviewBody'),exam);
  const changed=correctedRecord(db,exam,previous,changes);
  if(!changed.changed){toast('Không có thay đổi nào cần lưu');return;}
  const index=db.results.findIndex(r=>r.id===resultId);
  if(index<0)throw Error('Không tìm thấy kết quả cần cập nhật');
  db.results[index]=changed.record;
  save();showSavedResult(resultId);
  toast('Đã lưu chỉnh sửa và chấm lại: '+changed.record.score+'/'+changed.record.max+' điểm');
 }catch(error){toast('Không thể lưu chỉnh sửa: '+error.message);}
});
$('backupBtn').onclick=()=>sendFile('ChamPro_SaoLuu_'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(db,null,2),'application/json');
$('restoreFile').onchange=async ev=>{try{const f=ev.target.files[0];if(!f)return;const data=JSON.parse(await f.text());if(!Array.isArray(data.exams)||!Array.isArray(data.students)||!Array.isArray(data.results)||data.schema!==1)throw Error('Không phải tệp sao lưu đúng định dạng');if(!confirm(`Khôi phục ${data.exams.length} kỳ kiểm tra, ${data.students.length} học sinh, ${data.results.length} bài? Dữ liệu hiện tại sẽ bị thay thế.`))return;db=data;save();toast('Đã khôi phục dữ liệu');}catch(e){toast(e.message)}ev.target.value='';};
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
 const markerH=Math.min(sh*.88,sw*.91/FIDUCIAL_ASPECT),markerW=markerH*FIDUCIAL_ASPECT;
 guide.style.setProperty('width',Math.round(markerW)+'px','important');
 guide.style.setProperty('height',Math.round(markerH)+'px','important');
 if(note)note.textContent='Camera toàn khung · vùng A4 '+v.videoWidth+'×'+v.videoHeight+(rotated?' · Xoay '+cameraRotation+'°':'');
}
$('video').addEventListener('loadedmetadata',fitGuideToVisibleVideo);
$('video').addEventListener('resize',fitGuideToVisibleVideo);
window.addEventListener('resize',fitGuideToVisibleVideo);
if(typeof ResizeObserver!=='undefined')new ResizeObserver(fitGuideToVisibleVideo).observe($('cameraSurface'));
async function startCamera(){if(stream||deleting)return;if(pdfBusy){toast('Đang xuất PDF, hãy hoàn tất trước khi mở camera.');return;}syncHistoryExam();try{if(!navigator.mediaDevices?.getUserMedia)throw Error('Cần HTTPS và trình duyệt hỗ trợ camera');const cameraOptions={audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1080},height:{ideal:1440},aspectRatio:{ideal:3/4},frameRate:{ideal:30,max:30}}};
let s;try{s=await navigator.mediaDevices.getUserMedia(cameraOptions);}catch(firstError){
 // Some browsers/cameras reject portrait constraints; fall back to rear camera.
 s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
}stream=s;resetScanAlert();const track=s.getVideoTracks()[0];try{const caps=track.getCapabilities?.();const advanced={};if(caps?.focusMode?.includes('continuous'))advanced.focusMode='continuous';if(caps?.zoom&&caps.zoom.min<=1&&caps.zoom.max>=1)advanced.zoom=1;if(Object.keys(advanced).length)void track.applyConstraints({advanced:[advanced]}).catch(()=>{});}catch{}$('video').srcObject=s;await $('video').play();fitGuideToVisibleVideo();$('cameraPlaceholder').hidden=true;$('scanMode').textContent='Camera đang mở';$('scanStatus').textContent='Đặt phiếu phẳng, đủ 4 ô đen trong hình';if($('autoScan').checked){autoTimer=setInterval(autoScanOnce,AUTO_SCAN_INTERVAL_MS);void autoScanOnce();}void ensureLayouts().catch(e=>{$('scanStatus').textContent='Không tải được tọa độ phiếu: '+e.message;});}catch(e){toast('Camera: '+e.message);$('scanStatus').textContent=e.message;}}
function stopCamera(){resetScanAlert();if(autoTimer){clearInterval(autoTimer);autoTimer=null;}if(stream){stream.getTracks().forEach(x=>x.stop());stream=null;}$('video').srcObject=null;$('cameraPlaceholder').hidden=false;$('scanMode').textContent='Đã dừng';lastAuto=null;}
$('startCamera').onclick=startCamera;$('stopCamera').onclick=stopCamera;
$('rotateCamera').onclick=()=>{cameraRotation=cameraRotation===0?270:cameraRotation===270?90:0;fitGuideToVisibleVideo();$('scanStatus').textContent=cameraRotation?'Đã xoay khung hình '+cameraRotation+'°; tiếp tục quét.':'Đã khôi phục hướng camera gốc.';};
$('autoScan').onchange=()=>{if(autoTimer){clearInterval(autoTimer);autoTimer=null;}if(stream&&$('autoScan').checked){autoTimer=setInterval(autoScanOnce,AUTO_SCAN_INTERVAL_MS);void autoScanOnce();}};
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
let lastGoodOrientation=null,scanDirectionAttempt=0,lastReviewCanvas=null;
async function trySheetOrientations(c,layout,cv,exam,manual=false){
 const results=[],errors=[];
 const normal=[lastGoodOrientation,0,90,270,180].filter((v,i,all)=>v!==null&&all.indexOf(v)===i);
 // Most frames use only the previous valid angle; periodically try all angles
 // until a real student and exam code are read, including sideways sensor frames.
 const fullSearch=manual||lastGoodOrientation===null||(++scanDirectionAttempt%3===0&&!lastAuto);
 const directions=fullSearch?normal:normal.slice(0,1);
 for(const deg of directions){
  // The first orientation is attempted immediately during automatic scanning.
  // Yield between expensive alternative orientations and during manual review.
  if(manual||deg!==directions[0])await new Promise(resolve=>requestAnimationFrame(resolve));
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
   const knownStudent=Boolean(findScanStudent(exam,result.sbd));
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
async function readCanvas(c,manual=false,origin='camera'){if(captureBusy)return;const exam=selectedExam();if(!exam){scanAlert('Hãy chọn môn/kỳ kiểm tra trước khi chấm.','error');$('scanStatus').textContent='Chưa chọn môn/kỳ kiểm tra. Hãy tạo đề, nhập đáp án và chọn kỳ kiểm tra trước khi chấm.';if(manual)toast('Hãy tạo và chọn kỳ kiểm tra trước');return;}
 // Roster can be attached after scoring.
 // Even an exam without keys may retain the detected paper for correction.
 captureBusy=true;if(manual)lastReviewImage='';const t0=performance.now();if(manual){$('scanStatus').textContent='Đang phân tích phiếu…';await new Promise(resolve=>requestAnimationFrame(resolve));}try{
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
  if(manual){
    lastReviewImage=c.toDataURL('image/jpeg',.65);
    lastReviewCanvas=document.createElement('canvas');lastReviewCanvas.width=c.width;lastReviewCanvas.height=c.height;
    lastReviewCanvas.getContext('2d').drawImage(c,0,0);
    openReview(exam,result,match.deg);return;}
  // Identity is independent of grading. Never attach an uncertain SBD to a roster record.
  const uncertainSbd=Boolean(result.sbdUnclear||result.uncertain?.some(x=>/^SBD(?:\s|$)/i.test(x))||!validSbd(result.sbd));
  if(uncertainSbd){result.rawSbdRead=result.sbd||'';result.sbd='';}
  const student=findScanStudent(exam,result.sbd);
  const issues=validateForSave(exam,student,{...result,uncertain:(result.uncertain||[]).filter(x=>!/^SBD(?:\s|$)/i.test(x))});
   // Blank response cells in the short-answer section are valid; partially
   // detected digits or signs must be reviewed rather than auto-saved.
   if(result.engine==='ChấmPro calibrated printed-sheet v1'&&
      [result.I,result.II,result.III].flat().some(v=>String(v).includes('?')))
     issues.push('Còn ký tự chưa rõ trên phiếu');
  if(result.codeConfidence!==1)issues.push('Mã đề chưa đọc đủ');
  // Unknown but confidently read exam code: save without grading.
  // Other uncertain answers/incomplete codes still require review.
  const pendingUnknownCode=result.codeConfidence!==1||!match.knownCode;
  result.pendingCode=pendingUnknownCode;
  // A fully located sheet with uncertain code is retained at provisional zero.
  // Do not guess a key even if the partial read matches an existing code.
  const hasReadEvidence=Boolean(student||validSbd(result.sbd)||[result.I,result.II,result.III].flat().some(v=>String(v||'').replace(/[? ]/g,'')));
  const blockingIssues=hasReadEvidence?[]:['Chưa đọc được thông tin trên phiếu'];
  if(issues.length)result.uncertain=[...new Set([...(result.uncertain||[]),...issues])];
  if(blockingIssues.length){
   lastAuto=null;
   const mismatch=issues.includes('Mã đề chưa tồn tại trong bộ đáp án');
   const stored=Object.keys(exam.keys||{}).sort();
   const note=mismatch
    ?'Camera đọc mã '+(result.examCode||'(trống)')+' · Môn/kỳ đang chọn: '+[exam.gradeClass,exam.name,exam.subject].filter(Boolean).join(' · ')+' · Mã đã lưu: '+(stored.join(', ')||'(trống)')+'. '
    :'';
   $('scanStatus').textContent='Chưa thể lưu: '+note+blockingIssues.slice(0,3).join('; ');
   $('scanInfo').textContent+=' | '+note+blockingIssues.join('; ');
   scanAlert(result.codeConfidence!==1?'Không đọc được mã đề. Giữ phiếu thẳng, đủ 4 mốc đen hoặc bấm Quét ngay để sửa mã đề.':blockingIssues.join('; ')+'. Bấm Quét ngay để kiểm tra.','error');
   return;
  }
  const fingerprint=JSON.stringify([exam.id,student?.id||result.sbd||'CHUA_GAN',pendingUnknownCode?'PENDING':result.examCode,result.I.slice(0,exam.counts.I),result.II.slice(0,exam.counts.II),result.III.slice(0,exam.counts.III)]);
  const now=Date.now();
  if(lastSaved===fingerprint)lastSheetSeen=now;
  const decision=autoSaveDecision({fingerprint,lastSaved,lastAuto,result,knownCode:match.knownCode&&!pendingUnknownCode,knownStudent:Boolean(student),now});
  if(decision==='duplicate'){$('scanStatus').textContent='Phiếu này vừa chấm, hãy đổi phiếu tiếp theo';return;}
  if(decision==='confirm'){lastAuto={fingerprint,time:Date.now()};$('scanStatus').textContent='Đang xác nhận phiếu…';return;}
  const done=await saveResult(exam,student,result,true);
   // Photo archiving is optional and never awaited by grading or camera.
   if(done)archiveResultPhoto(done,{canvas:match.deg?rotatedCanvas(c,match.deg):c,markers:result.markers,angle:0,form:exam.form,digits:exam.digits,examId:exam.id,examCode:result.examCode});
   lastSaved=fingerprint;lastSheetSeen=Date.now();lastAuto=null;lastGoodOrientation=match.deg;
  if(!done){$('scanStatus').textContent='Giữ điểm cũ. Đổi phiếu để tiếp tục.';return;}
  scanAlert(done.pendingCode?'Mã đề '+done.examCode+' chưa có đáp án. Đã lưu phiếu, chưa tính điểm.':done.pendingStudent?'Đã chấm điểm · Học sinh không xác định. Gán SBD trong Kết quả.':'',done.pendingCode?'error':'warning');
  $('scanStatus').textContent=done.pendingCode?'Đã lưu phiếu · 0 điểm tạm trong Kết quả (chưa chấm điểm)':'Đã chấm: '+done.score+'/'+done.max+' điểm'+(student?'':' · Chưa xác định học sinh; gán SBD trong Kết quả');
 }catch(e){if(manual)toast('Không nhận diện được: '+e.message+'; có thể nhập thủ công.');$('scanStatus').textContent='Không nhận diện: '+e.message;$('scanInfo').textContent='Lỗi nhận diện: '+e.message;lastAuto=null;if(!manual&&Date.now()-lastSheetSeen>1600)lastSaved='';if(!manual){scanAlert('Chưa nhận diện được phiếu. Đưa đủ 4 ô đen vào hình, giữ máy ổn định.','warning');}if(manual){lastReviewImage=c.toDataURL('image/jpeg',.65);openReview(exam,{sbd:'',examCode:'',I:[],II:[],III:[],confidence:0,uncertain:['Chưa đọc được ảnh – nhập tay']});}}
 finally{captureBusy=false;}}
async function autoScanOnce(){if(!stream||captureBusy||$('reviewDialog').open||!$('autoScan').checked)return;try{const frame=$('video').currentTime;if(frame===lastFrameTime)return;lastFrameTime=frame;await readCanvas(captureVideo(),false);}catch(e){$('scanStatus').textContent=e.message;scanAlert(e.message,'warning');}}
$('snap').onclick=async()=>{try{await readCanvas(captureVideo(),true);}catch(e){toast(e.message)}};
$('openPhoto').onclick=async()=>{const file=$('photoFile').files[0];if(!file)return toast('Hãy chọn ảnh phiếu trước');const url=URL.createObjectURL(file),img=new Image();img.onload=async()=>{try{await readCanvas(imageCanvas(img),true,'photo');}catch(e){toast(e.message);}finally{URL.revokeObjectURL(url);}};img.onerror=()=>{URL.revokeObjectURL(url);toast('Không mở được ảnh')};img.src=url;};
$('testEngine').onclick=async()=>{try{const geometry=await ensureLayouts();if(Object.keys(geometry).length<4)throw Error('Thiếu mẫu phiếu');toast('Bộ đọc ảnh nhẹ và 5 mẫu phiếu đã sẵn sàng');}catch(e){toast(e.message);}};
function openReview(exam,omr,angle=0){delete $('reviewDialog').dataset.savedResult;review={exam,omr,angle};const student=findScanStudent(exam,omr.sbd);const info=omr.uncertain?.length?`<p class="warning">Có ${omr.uncertain.length} ô chưa rõ. Hãy kiểm tra với ảnh phiếu trước khi lưu.</p>`:'<p class="success">Đã nhận dạng. Kiểm tra SBD, mã đề và đáp án trước khi lưu.</p>';
 const field=(p,num,val,opts)=>`<label>${p} ${num}<input data-p="${p}" data-q="${num-1}" ${opts||''} value="${esc(val)}"></label>`;
 $('reviewBody').innerHTML=info+(lastReviewImage?`<details><summary>Ảnh phiếu đang kiểm tra (không lưu vào kết quả)</summary><img src="${lastReviewImage}" alt="Ảnh phiếu để đối chiếu" style="display:block;width:100%;max-height:460px;object-fit:contain;background:#0b1724;margin:8px 0 15px"></details>`:'')+`<div class="review-data"><label>Học sinh<select id="reviewStudent"><option value="">-- Chọn học sinh --</option>${db.students.map(s=>`<option value="${esc(s.id)}" ${student?.id===s.id?'selected':''}>${esc(s.sbd)} - ${esc(s.name)}</option>`).join('')}</select></label><label>SBD đọc từ phiếu<input id="reviewSbd" value="${esc(omr.sbd)}" maxlength="12" inputmode="numeric"></label><label>Mã đề<input id="reviewCode" value="${esc(omr.examCode)}" maxlength="4" inputmode="numeric"></label></div><h3>Phần I</h3><div class="answeredit">${Array.from({length:exam.counts.I},(_,i)=>field('I',i+1,omr.I?.[i]||'', 'maxlength="3"')).join('')}</div>${exam.counts.II?'<h3>Phần II (Đ/S, 4 ý)</h3><div class="answeredit">'+Array.from({length:exam.counts.II},(_,i)=>field('II',i+1,omr.II?.[i]||'', 'maxlength="4"')).join('')+'</div>':''}${exam.counts.III?'<h3>Phần III</h3><div class="answeredit">'+Array.from({length:exam.counts.III},(_,i)=>field('III',i+1,omr.III?.[i]||'', '')).join('')+'</div>':''}`;
 $('saveReview').hidden=false;$('reviewDialog').showModal();}
function askReplacement(old,score){
 const d=$('cpDuplicateDialog');$('cpOldScore').textContent=old.score+' điểm';$('cpNewScore').textContent=score+' điểm';$('cpDuplicateStudent').textContent=[old.studentName,old.sbd||old.rawSbd].filter(Boolean).join(' · ');
 return new Promise(resolve=>{d.returnValue='reject';d.addEventListener('close',()=>resolve(d.returnValue==='accept'),{once:true});d.showModal();});
}
function updatePhotoState(id,status){const r=db.results.find(r=>r.id===id);if(!r)return;r.photoStatus=status;try{save();}catch(e){console.warn('Trạng thái ảnh',e);}}
function archiveResultPhoto(record,options){try{if(!enqueueSheetPhoto({id:record.id,...options}))updatePhotoState(record.id,'failed');}catch(e){console.warn('Lưu ảnh',e);updatePhotoState(record.id,'failed');}}
window.addEventListener('champro-photo-status',e=>updatePhotoState(e.detail.id,e.detail.status));
async function saveResult(exam,student,ans,fromAuto=false){
 const pendingCode=Boolean(ans.pendingCode||!exam.keys?.[ans.examCode]);
 const value=pendingCode?null:grade(exam,{examCode:ans.examCode,I:ans.I,II:ans.II,III:ans.III});
 const maxScore=pendingCode?grade({...exam,keys:{__max:{I:[],II:[],III:[]}}},{examCode:'__max',I:[],II:[],III:[]}).max:value.max;
 const exists=findDuplicate(db.results,exam.id,student,ans.sbd);
 if(hasScore(exists)&&pendingCode){toast('Bài đã có điểm; mã đề mới chưa hợp lệ. Giữ điểm cũ.');return null;}
 if(hasScore(exists)&&!(await askReplacement(exists,value.total)))return null;
 if(exists&&!hasScore(exists)&&pendingCode)return null;
 const record={id:exists?.id||id(),examId:exam.id,gradeClass:exam.gradeClass||student?.classroom||'',subject:exam.subject||'',period:exam.name,
  studentId:student?.id||null,studentName:student?.name||'Chưa xác định học sinh',classroom:student?.classroom||'',sbd:student?.sbd||preserveSbd(ans.sbd),rawSbd:preserveSbd(ans.sbd),rawSbdRead:ans.rawSbdRead||'',
  photoStatus:'pending',pendingStudent:!student,pendingCode,examCode:pendingCode?'':ans.examCode,answers:{I:ans.I,II:ans.II,III:ans.III,IIIColumns:ans.IIIColumns||[]},score:value?.total??0,max:maxScore,parts:value?.points??{I:0,II:0,III:0},rawExamCode:ans.examCode,codeUncertain:pendingCode,recognitionIssues:[...(ans.uncertain||[])],savedAt:new Date().toISOString()};
 if(hasScore(exists))record.scoreHistory=[...(exists.scoreHistory||[]),{at:record.savedAt,oldScore:exists.score,newScore:record.score,reason:'Giáo viên đồng ý thay thế'}];
 const previous=db.results;db.results=db.results.filter(x=>x.id!==record.id);db.results.push(record);try{save();}catch(e){db.results=previous;throw e;}
 $('scanPerson').textContent=record.studentName;$('scanScore').textContent=record.pendingCode?'Đã lưu phiếu · 0 điểm tạm':(student?'SBD '+record.sbd:'Chưa gán SBD')+' · '+record.score+'/'+record.max+' điểm';$('scanMode').textContent=record.pendingCode?'Đã lưu':'Đã chấm';
 const flash=$('resultFlash');$('flashName').textContent=record.studentName;$('flashScore').textContent=record.pendingCode?'0 điểm tạm thời':record.score+'/'+record.max+' điểm';
 flash.hidden=false;clearTimeout(saveResult._flash);saveResult._flash=setTimeout(()=>{flash.hidden=true;$('scanMode').textContent='Sẵn sàng chấm bài tiếp';},1100);
 if(navigator.vibrate)try{navigator.vibrate(90);}catch{}return record;
}
$('saveReview').onclick=async()=>{if(captureBusy)return;captureBusy=true;try{if(!review)return;const student=db.students.find(s=>s.id===$('reviewStudent').value),exam=review.exam,sbd=preserveSbd($('reviewSbd').value),examCode=$('reviewCode').value.trim();if(student&&sbd&&(exam.form==='moet'?preserveSbd(student.sbd)!==sbd:canonicalSbd(student.sbd)!==canonicalSbd(sbd)))throw Error('SBD không khớp học sinh đã chọn');if(exam.form==='moet'&&sbd&&!/^\d{1,8}$/.test(sbd))throw Error('SBD phải có 1–8 chữ số thực tế');if(examCode&&(examCode.length!==Number(exam.digits)||![...examCode].every(c=>c>='0'&&c<='9')))throw Error('Mã đề phải đủ '+exam.digits+' chữ số');
 const answers={sbd,examCode,I:[],II:[],III:[],IIIColumns:[],pendingCode:!exam.keys?.[examCode]};document.querySelectorAll('#reviewBody input[data-p]').forEach(i=>{answers[i.dataset.p][Number(i.dataset.q)]=i.value.trim().toUpperCase()});
 if(!Object.values({I:answers.I,II:answers.II,III:answers.III}).flat().some(Boolean))throw Error('Chưa có câu trả lời nào');
 if(answers.I.some(x=>x&&!/^[ABCD]$/.test(x)))throw Error('Phần I chỉ chọn A/B/C/D');
 if(answers.II.some(x=>x&&!/^[ĐSD? ]{0,4}$/.test(x)))throw Error('Phần II chỉ nhập 4 ký tự Đ/S');
 answers.IIIColumns=answers.III.map((value,i)=>value===review.omr.III?.[i]?(review.omr.IIIColumns?.[i]??null):null);
 const done=await saveResult(exam,student,answers,false);if(!done){lastReviewCanvas=null;$('reviewDialog').close();toast('Giữ nguyên điểm trước');return;}
  if(lastReviewCanvas)archiveResultPhoto(done,{canvas:review.angle?rotatedCanvas(lastReviewCanvas,review.angle):lastReviewCanvas,markers:review.omr.markers,angle:0,form:exam.form,digits:exam.digits,examId:exam.id,examCode});else updatePhotoState(done.id,'failed');
  lastReviewCanvas=null;$('reviewDialog').close();toast(done.pendingCode?'Đã lưu phiếu, chờ sửa mã đề trong Kết quả':'Đã chấm và lưu: '+done.score+'/'+done.max+' điểm');
 }catch(e){toast('Không lưu được: '+e.message);}finally{captureBusy=false;}};
$('closeReview').onclick=()=>{$('reviewDialog').close();lastReviewCanvas=null;delete $('reviewDialog').dataset.savedResult;};
 $('reviewDialog').addEventListener('close',()=>{lastReviewCanvas=null;});
 // Do not auto-delete student sheet photos without a confirmed retention policy.
 const mirrorStatus=$('localStorageStatus');
 async function refreshLocalStatus(){
  if(!mirrorStatus)return;
  try{
   const x=await getLocalStorageStatus();
   const size=n=>n===null?'Chưa xác định':(n/1048576).toFixed(1)+' MB';
   mirrorStatus.textContent='Bản dự phòng trên thiết bị: '+(x.mirrorValid?'Có · '+new Date(x.mirrorAt).toLocaleString('vi-VN'):'Chưa có')+
    ' · Dung lượng dùng: '+size(x.used)+' / '+size(x.quota)+
    ' · Bảo vệ khỏi dọn dẹp tự động: '+(x.persisted?'Đã được cấp':'Chưa được cấp')+
    (x.lastError?' · Lỗi sao lưu: '+x.lastError:'');
  }catch(e){mirrorStatus.textContent='Không đọc được trạng thái lưu trữ: '+e.message;}
 }
 $('refreshLocalStorage')?.addEventListener('click',()=>void refreshLocalStatus());
 $('requestPersistentStorage')?.addEventListener('click',async()=>{
  try{
   const ok=await requestPersistentLocalStorage();
   toast(ok?'Trình duyệt đã cho phép lưu trữ bền vững.':'Trình duyệt chưa cấp quyền lưu trữ bền vững; hãy xuất bản sao lưu định kỳ.');
  }catch(e){toast(e.message);}finally{void refreshLocalStatus();}
 });
 $('recoverLocalMirror')?.addEventListener('click',async()=>{
  try{
   const snapshot=await readLocalMirror();
   if(!isValidSnapshot(snapshot?.data))throw Error('Chưa có bản dự phòng hợp lệ');
   if(!confirm('Khôi phục bản dự phòng ngày '+new Date(snapshot.updatedAt).toLocaleString('vi-VN')+'? Dữ liệu hiện tại sẽ được thay thế. Hãy tải bản sao lưu JSON trước khi tiếp tục.'))return;
   const before=db;db=snapshot.data;
   try{save();toast('Đã khôi phục bản dự phòng trên thiết bị.');}
   catch(e){db=before;throw e;}
  }catch(e){toast('Không thể khôi phục: '+e.message);}finally{void refreshLocalStatus();}
 });
 window.addEventListener('champro-local-mirror',()=>void refreshLocalStatus());
 window.addEventListener('load',()=>{void refreshLocalStatus();},{once:true});
// Install prompt and service-worker registration live in pwa-install.mjs.
document.querySelectorAll('[data-goto]').forEach(el=>el.onclick=()=>navigate(el.dataset.goto));
$('nav').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)navigate(b.dataset.page)});
initFlexibleKeyEditor();
// Repair results left behind by the old exam deletion handler.
const repaired=purgeLegacyOrphans(db);if(repaired!==db){db=repaired;save();}else render();
void cleanDeletedPhotos().catch(e=>console.warn('Dọn ảnh đã xóa',e));
export {getDb,save,toast,spreadsheetRows,loadScript,sendFile};
function getDb(){return db;}
// Additive sync bridge. No network call or camera change in the grading path.
function applySyncDb(next){
 if(next?.schema!==1||!Array.isArray(next.exams)||!Array.isArray(next.students)||!Array.isArray(next.results))
  throw Error('Không thể lưu bản đồng bộ không hợp lệ');
 db=retainDeletionGuards(db,next);save();void cleanDeletedPhotos().catch(e=>console.warn('Xóa ảnh đồng bộ',e));
}
window.champroAppData=Object.freeze({
 getDb,applySyncDb,isCameraBusy:()=>Boolean(captureBusy||stream)
});
