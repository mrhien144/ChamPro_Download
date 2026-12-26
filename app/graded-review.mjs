import {listGroups} from './multisubject.mjs';
import {grade} from './grader.mjs';
import {showSheetPhoto,getSheetPhoto} from './sheet-photo-store.mjs';
const $=id=>document.getElementById(id);
const PARTS=['I','II','III'];
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text=x=>String(x??'');
const score=x=>Number.isFinite(Number(x))?Number(x).toLocaleString('vi-VN',{maximumFractionDigits:3}):'—';
const clone=o=>JSON.parse(JSON.stringify(o));
function validKey(exam,code){
 const k=exam.keys?.[code],n=exam.counts;
 return new RegExp('^\\d{'+exam.digits+'}$').test(code)&&k&&PARTS.every(p=>n[p]===0?(!k[p]||Array.isArray(k[p])&&k[p].every(v=>!String(v??'').trim())):Array.isArray(k[p])&&k[p].length===n[p]&&k[p].every(v=>String(v??'').trim()));
}
export function correctSavedGrade(exam,old,code,draft){
 if(!validKey(exam,code))throw Error('Mã đề chưa có đủ đáp án. Hãy kiểm tra trong Đề & đáp án.');
 const answers=clone(old.answers||{});let unresolved=false;
 for(const p of PARTS){
  const n=exam.counts[p],values=draft[p]||[];
  if(values.length!==n)throw Error('Thiếu câu ở phần '+p);
  const tail=Array.isArray(answers[p])?answers[p].slice(n):[];
  answers[p]=values.map((v,i)=>{
   let value=text(v).toUpperCase();
   if(p==='I'){
    value=value.trim();if(!/^(?:[ABCD]|[ABCD](?:\+[ABCD]){1,3}|\+|\?|)$/.test(value))throw Error('Phần I câu '+(i+1)+': đáp án không hợp lệ');
    if(value.includes('+')||value==='?')unresolved=true;
   }else if(p==='II'){
    value=value.replaceAll('D','Đ').padEnd(4,' ');
    if(!/^[ĐS? ]{4}$/.test(value))throw Error('Phần II câu '+(i+1)+': cần bốn ý Đ/S');
    if(value.includes('?'))unresolved=true;
   }else{
    value=value.trim();if(value!==''&&value!=='?'&&!/^-?\d+(?:[,.]\d+)?$/.test(value))throw Error('Phần III câu '+(i+1)+': nhập số hoặc bỏ trống');
    if(value==='?')unresolved=true;
   }
   return value;
  }).concat(tail);
 }
 // Keep original column positions if the corresponding answer is unchanged;
 // manually changed short answers use the printed left-to-right convention.
 if(Array.isArray(answers.IIIColumns))answers.IIIColumns=answers.IIIColumns.map((v,i)=>i<exam.counts.III&&text(old.answers?.III?.[i]).trim()!==answers.III[i]?null:v);
 const next=clone(old),g=grade(exam,{...answers,examCode:code});
 if(!next.machineReadOriginal)next.machineReadOriginal={sbd:old.rawSbd??old.sbd??'',examCode:old.rawExamCode??old.examCode??'',answers:clone(old.answers||{})};
 const now=new Date().toISOString();
 next.scoreHistory=Array.isArray(next.scoreHistory)?next.scoreHistory:[];
 next.scoreHistory.push({at:now,oldScore:old.score,oldMax:old.max,oldParts:{...(old.parts||{})},newScore:g.total,newMax:g.max,reason:'Giáo viên chỉnh bài đã chấm trên web',oldExamCode:old.examCode,newExamCode:code});
 next.examCode=code;next.answers=answers;next.score=g.total;next.max=g.max;next.parts=g.points;
 next.pendingCode=false;next.codeUncertain=false;next.manualEditedAt=now;
 const codeFlags=['Cần kiểm tra mã đề','Kiểm tra lại mã đề','Kiểm tra mã đề','Chưa xác định mã đề','Mã đề chưa rõ'];
 const answerFlags=['Có ô tô chưa rõ','Chưa xác định đáp án'];
 next.recognitionIssues=(Array.isArray(old.recognitionIssues)?old.recognitionIssues:[]).filter(v=>!codeFlags.includes(v)&&!(answerFlags.includes(v)&&!unresolved));
 if(unresolved&&!next.recognitionIssues.includes('Có ô tô chưa rõ'))next.recognitionIssues.push('Có ô tô chưa rõ');
 return next;
}
// Display-only sorting: never reorder saved records or trigger a sync write.
const sbdCollator=new Intl.Collator('vi',{numeric:true,sensitivity:'base'});
const displayedSbd=r=>text(r.sbd||r.rawSbd).trim();
function compareSbd(a,b){
 const x=displayedSbd(a),y=displayedSbd(b),known=v=>/^\d+$/.test(v);
 return Number(known(y))-Number(known(x))||sbdCollator.compare(x,y)||
  sbdCollator.compare(text(a.studentName),text(b.studentName))||text(a.id).localeCompare(text(b.id));
}
function displayScore(r){
 if(r.pendingCode)return 0; // Match the visible “0 tạm”.
 return r.score==null||text(r.score).trim()===''||!Number.isFinite(Number(r.score))?null:Number(r.score);
}
export function compareGradedRows(a,b,mode){
 if(mode==='score-desc'||mode==='score-asc'){
  const x=displayScore(a),y=displayScore(b);
  if(x===null||y===null){if(x!==y)return x===null?1:-1;}
  else if(x!==y)return mode==='score-desc'?y-x:x-y;
 }
 return compareSbd(a,b);
}
export function initGradedReview({getDb,save,toast,canEdit,onDelete}){
 const dlg=$('gradedReviewDialog'),period=$('gradedPeriod'),subject=$('gradedSubject'),search=$('gradedSearch'),sort=$('gradedSort');
 let current=null,photoTimer=null,photoBusy=null,active='I',renderNo=0;
 const options=(el,items,placeholder)=>{
  const before=el.value;el.replaceChildren(new Option(placeholder,''));
  items.forEach(([value,label])=>el.append(new Option(label,value)));
  if(items.some(([v])=>v===before))el.value=before;
  else if(items.length)el.value=items[0][0];
 };
 function render(){
  const db=getDb(),groups=listGroups(db.exams);
  options(period,groups.map(g=>[g.key,[g.gradeClass,g.name].filter(Boolean).join(' · ')]),'Chọn kỳ kiểm tra');
  const group=groups.find(g=>g.key===period.value);
  options(subject,(group?.exams||[]).map(e=>[e.id,e.subject||'Môn học']),'Chọn môn học');
  const q=search.value.toLocaleLowerCase('vi'),all=db.results.filter(r=>r.examId===subject.value);
  const rows=all.filter(r=>(text(r.studentName)+' '+text(r.sbd)+' '+text(r.rawSbd)).toLocaleLowerCase('vi').includes(q)).sort((a,b)=>compareGradedRows(a,b,sort.value));
  $('gradedCount').textContent=all.length?rows.length+' / '+all.length+' bài đã chấm':'Chưa có bài chấm của môn này.';
  $('gradedList').innerHTML=rows.length?'<div class="graded-list-heading"><span>Học sinh / SBD</span><span>Mã đề</span><span>Điểm</span><span></span></div>'+rows.map(r=>'<div class="graded-row"><div><strong>'+esc(r.studentName||'Chưa xác định học sinh')+'</strong><small>SBD '+esc(r.sbd||r.rawSbd||'—')+'</small></div><span>'+esc(r.examCode||r.rawExamCode||'—')+'</span><strong class="graded-row-score">'+(r.pendingCode?'0 tạm':score(r.score))+'<small>/ '+score(r.max)+'</small></strong><div class="graded-row-actions"><button type="button" class="outline" data-graded-id="'+esc(r.id)+'">Xem</button><button type="button" class="outline graded-delete" data-graded-delete="'+esc(r.id)+'">Xóa</button></div></div>').join(''):'<div class="graded-empty">Chưa có bài chấm để xem. Bài được chấm trên điện thoại sẽ xuất hiện tại đây sau khi đồng bộ.</div>';
 }
 // Match the Android ScanEditor58 response editor, not the answer-key editor.
 // One mark per MCQ; tapping the selected mark clears it. Existing uncertain
 // and multiple marks stay intact until the teacher explicitly changes them.
 function mark(value,selected,label){
  return '<button type="button" class="graded-mark" data-review-mark="'+esc(value)+'" aria-pressed="'+String(selected)+'" aria-label="'+esc(label)+'">'+esc(value)+'</button>';
 }
 function storedField(p,i,value,col=''){
  return '<input type="hidden" data-review-part="'+p+'" data-review-index="'+i+'"'+(col!==''?' data-review-col="'+col+'"':'')+' value="'+esc(value)+'">';
 }
 function makeAnswers(exam,record){
  const a=record.answers||{},tabs=[],panels=[];
  for(const p of PARTS){
   if(!exam.counts[p])continue;
   tabs.push('<button type="button" role="tab" data-graded-tab="'+p+'" aria-selected="false">Phần '+p+'</button>');
   const rows=Array.from({length:exam.counts[p]},(_,i)=>{
    const raw=text(a[p]?.[i]),label='Câu '+(i+1);
    if(p==='I'){
     const v=raw.trim().toUpperCase();
     return '<div class="graded-mcq-row" role="group" aria-label="'+label+'" data-review-group>'+storedField(p,i,v)+'<strong>'+(i+1)+'</strong>'+Array.from('ABCD',x=>mark(x,v===x,label+' – '+x)).join('')+'<button type="button" class="graded-response-clear" data-review-clear aria-label="'+label+' – Xóa ô trả lời" title="Xóa ô trả lời">'+esc(v||'—')+'</button></div>';
    }
    if(p==='II'){
     const v=raw.toUpperCase().replaceAll('D','Đ').padEnd(4,' ');
     return '<div class="graded-tf-row"><strong>'+label+'</strong><div class="graded-tf-groups">'+Array.from({length:4},(_,j)=>{
      const sub='abcd'[j],rawValue=v[j],c=['Đ','S','?',' '].includes(rawValue)?rawValue:'?';
      return '<div class="graded-tf-group" role="group" aria-label="'+label+' ý '+sub+'" data-review-group>'+storedField(p,i,c,j)+'<span class="graded-tf-label">'+sub+'<span data-review-uncertain>'+ (c==='?'?' ?':'')+'</span></span><div class="graded-tf-marks">'+mark('Đ',c==='Đ',label+' ý '+sub+' – Đúng')+mark('S',c==='S',label+' ý '+sub+' – Sai')+'</div></div>';
     }).join('')+'</div></div>';
    }
    return '<div class="graded-short-row" data-review-group><strong>'+(i+1)+'</strong><input data-review-part="III" data-review-index="'+i+'" inputmode="decimal" maxlength="32" value="'+esc(raw)+'" placeholder="—" aria-label="'+label+'"><button type="button" class="graded-short-clear" data-review-clear aria-label="'+label+' – Xóa ô trả lời" title="Xóa ô trả lời">✕</button></div>';
   }).join('');
   const header=p==='I'?'<div class="graded-mcq-head" aria-hidden="true"><strong>Câu</strong><strong>A</strong><strong>B</strong><strong>C</strong><strong>D</strong><strong>Đã tô</strong></div>':'';
   panels.push('<section data-graded-panel="'+p+'">'+header+rows+'</section>');
  }
  $('gradedTabs').innerHTML=tabs.join('');$('gradedAnswers').innerHTML=panels.join('');
  chooseTab(PARTS.find(p=>exam.counts[p])||'I');
 }
 function chooseTab(p){active=p;for(const b of $('gradedTabs').querySelectorAll('button'))b.setAttribute('aria-selected',String(b.dataset.gradedTab===p));for(const el of $('gradedAnswers').children)el.hidden=el.dataset.gradedPanel!==p;$('gradedAnswers').scrollTop=0;}
 $('gradedAnswers').onclick=ev=>{
  const b=ev.target.closest('[data-review-mark],[data-review-clear]');if(!b)return;
  const group=b.closest('[data-review-group]'),field=group?.querySelector('[data-review-part]');if(!field)return;
  const empty=field.dataset.reviewPart==='II'?' ':'',picked=b.dataset.reviewMark;
  field.value=picked===undefined||field.value===picked?empty:picked;
  for(const m of group.querySelectorAll('[data-review-mark]'))m.setAttribute('aria-pressed',String(field.value===m.dataset.reviewMark));
  const status=group.querySelector('.graded-response-clear');if(status)status.textContent=field.value||'—';
  const unknown=group.querySelector('[data-review-uncertain]');if(unknown)unknown.textContent=field.value==='?'?' ?':'';
 };
 function draft(exam){
  const a={I:[],II:[],III:[]};for(const p of PARTS)for(let q=0;q<exam.counts[p];q++){
   const fields=[...$('gradedAnswers').querySelectorAll('[data-review-part="'+p+'"][data-review-index="'+q+'"]')];
   a[p].push(p==='II'?fields.map(f=>f.value).join(''):fields[0]?.value??'');
  }return a;
 }
 const snap=(r,e)=>JSON.stringify([r,e.counts,e.rules,e.keys]);
 function updateScore(r){$('gradedScore').innerHTML='<span>ĐIỂM ĐÃ LƯU</span><strong>'+score(r.score)+' <small>/ '+score(r.max)+'</small></strong>';}
 async function photo(force=false){
  if(!current)return;const token=renderNo,id=current.id;if(photoBusy===token)return;
  const db=getDb(),r=db.results.find(x=>x.id===id),e=db.exams.find(x=>x.id===r?.examId);if(!r)return;
  photoBusy=token;
  try{
   if(!force&&$('gradedPhoto').querySelector('canvas'))return;
   if(!force&&!await getSheetPhoto(id))return;
   if(token!==renderNo||!dlg.open)return;
   // Build in a detached element to prevent a slow load for student A showing under B.
   const box=document.createElement('div');await showSheetPhoto(box,r,e);
   if(token===renderNo&&dlg.open)$('gradedPhoto').replaceChildren(...box.childNodes);
  }catch(e){if(token===renderNo)$('gradedPhoto').textContent='Chưa mở được ảnh phiếu. Hãy tải lại sau khi đồng bộ.';}
  finally{if(photoBusy===token)photoBusy=null;}
 }
 function open(id){
  const db=getDb(),r=db.results.find(x=>x.id===id),e=db.exams.find(x=>x.id===r?.examId);if(!r||!e){toast('Không tìm thấy bài hoặc kỳ kiểm tra gốc');return;}
  current={id,base:snap(r,e)};renderNo++;$('gradedReviewPerson').textContent=[r.studentName||'Chưa xác định học sinh','SBD '+(r.sbd||r.rawSbd||'—'),e.subject].filter(Boolean).join(' · ');
  $('gradedCode').value=r.examCode||r.rawExamCode||'';$('gradedCode').maxLength=e.digits;
  $('gradedCodes').replaceChildren(...Object.keys(e.keys||{}).sort().map(v=>new Option(v,v)));
  updateScore(r);makeAnswers(e,r);$('gradedEditStatus').textContent='';$('gradedPhoto').textContent='Đang mở ảnh phiếu…';
  dlg.showModal();void photo(true);clearInterval(photoTimer);photoTimer=setInterval(()=>void photo(),3000);
 }
 $('gradedList').onclick=ev=>{const del=ev.target.closest('[data-graded-delete]');if(del){if(canEdit())onDelete?.(del.dataset.gradedDelete);else toast('Phiên đăng nhập đã thay đổi');return;}const b=ev.target.closest('[data-graded-id]');if(b)open(b.dataset.gradedId);};
 period.onchange=render;subject.onchange=render;search.oninput=render;sort.onchange=render;
 $('gradedTabs').onclick=ev=>{const b=ev.target.closest('[data-graded-tab]');if(b)chooseTab(b.dataset.gradedTab);};
 $('gradedPhotoRefresh').onclick=()=>void photo(true);$('gradedReviewClose').onclick=()=>dlg.close();
 dlg.addEventListener('close',()=>{clearInterval(photoTimer);current=null;renderNo++;$('gradedPhoto').replaceChildren();});
 $('gradedSave').onclick=()=>{
  try{
   if(!current||!canEdit())throw Error('Phiên tài khoản đã thay đổi, hãy mở lại trang.');
   const db=getDb(),i=db.results.findIndex(x=>x.id===current.id),old=db.results[i],e=db.exams.find(x=>x.id===old?.examId);
   if(!old||!e||current.base!==snap(old,e))throw Error('Bài chấm hoặc đáp án đã thay đổi từ thiết bị khác. Đóng và mở lại để tránh ghi đè.');
   const next=correctSavedGrade(e,old,$('gradedCode').value.trim(),draft(e));
   db.results[i]=next;
   try{save();}catch(err){db.results[i]=old;throw err;}
   current.base=snap(next,e);updateScore(next);$('gradedEditStatus').textContent='Đã cập nhật điểm.';toast('Đã cập nhật '+score(next.score)+' / '+score(next.max)+' điểm');renderNo++;void photo(true);
  }catch(e){$('gradedEditStatus').textContent=e.message;}
 };
 return {render};
}
