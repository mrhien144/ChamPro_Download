// iOS presentation helpers. No image processing and no observer on live frames.
const $=id=>document.getElementById(id);
function hide(id,wrapper=null){const node=$(id);if(node)(wrapper?node.closest(wrapper)||node:node).classList.add('cp-compact-hidden');}
function setup(){
 for(const id of ['startCamera','snap','stopCamera','torch','rotateCamera','openPhoto','testEngine','studentsSample','answerMatrixTemplate','exportKeys','resultsCSV','exportSummaryExcel','exportSummaryCSV','downloadShareExcel'])hide(id);
 for(const id of ['autoScan','photoFile','studentsFile','keysFile'])hide(id,'label');
 hide('scanInfo');
 const page=$('page-students'),form=$('studentForm'),submit=form.querySelector('button[type=submit]');
 const actions=document.createElement('div');actions.className='cp-student-actions';
 const old=$('qrStudentOpen').parentElement;const qr=$('qrStudentOpen');qr.type='button';actions.append(submit,qr);form.append(actions);old.classList.add('cp-compact-hidden');
 qr.textContent='Quét QR học sinh';qr.classList.add('primary');$('qrAnswerOpen').classList.add('primary');
 page.querySelector('.card > p.hint')?.classList.add('cp-compact-hidden');
 const filters=$('studentSearch').parentElement;filters.classList.add('cp-student-filters');
 const select=document.createElement('select');select.id='cpStudentClass';select.setAttribute('aria-label','Chọn lớp');filters.insertBefore(select,$('studentSearch'));
 const prev=$('examForm').elements.gradeClass,classes=document.createElement('select');
 classes.name='gradeClass';classes.required=true;classes.setAttribute('aria-label','Khối hoặc lớp');prev.replaceWith(classes);
 const list=()=>[...new Set((window.champroAppData?.getDb()?.students||[]).map(s=>String(s.classroom||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi',{numeric:true}));
 function options(node,values,placeholder){
  const old=node.value;node.replaceChildren(new Option(placeholder,''));
  for(const x of values)node.add(new Option(x,x));
  if(values.includes(old))node.value=old;else if(node===select&&values.length)node.value=values[0];
 }
 function updateClasses(){
  const values=list();options(select,values,'Tất cả lớp');
  options(classes,values,'Chọn lớp');
  if(!classes.value&&values.length===1)classes.value=values[0];
  select.dispatchEvent(new Event('change'));
 }
 select.addEventListener('change',()=>{$('studentSearch').dispatchEvent(new Event('input'));if(select.value)form.elements.classroom.value=select.value;});
 form.addEventListener('submit',()=>{const cls=form.elements.classroom.value.trim();queueMicrotask(()=>{if(list().includes(cls)){select.value=cls;select.dispatchEvent(new Event('change'));}});},{capture:true});
 window.addEventListener('champro-db-updated',()=>{if(document.body.classList.contains('scan-active'))return;updateClasses();});
 // Classic shell is loaded before modules: wait for the original account-scoped DB.
 let tries=0;const ready=()=>{if(window.champroAppData){updateClasses();return;}if(tries++<100)setTimeout(ready,100);};ready();
 const home=$('page-home'),steps=home.querySelector('.steps');
 if(steps){const grid=document.createElement('div');grid.className='cp-quick-grid';for(const [p,title] of [['exams','Đề & đáp án'],['students','Danh sách học sinh'],['review','Xem lại bài'],['results','Bảng điểm']]){const b=document.createElement('button');b.type='button';b.textContent=title;b.onclick=()=>document.querySelector('#nav [data-page="'+p+'"]')?.click();grid.append(b);}steps.replaceWith(grid);}
 const intro=home.querySelector('.page-heading .muted');if(intro)intro.textContent='Chấm nhanh · Chính xác · Quản lý theo lớp';
 const notice=home.querySelector('.notice');if(notice)notice.textContent='Dữ liệu lưu trên thiết bị. Sao lưu định kỳ để bảo vệ điểm và ảnh phiếu.';
 const placeholder=$('cameraPlaceholder');placeholder.replaceChildren(document.createTextNode('Đang mở camera…'));
 const retry=document.createElement('button');retry.type='button';retry.textContent='Thử mở lại camera';retry.onclick=()=>$('startCamera').click();placeholder.append(retry);
 // Keep the old QR start control as a recovery action if permissions are denied.
 const review=$('page-review');if(review){const h=review.querySelector('.cp-native-scan-history-heading p');if(h)h.textContent='Lọc môn, xem phiếu và sửa điểm.';}
 const summaryHint=$('page-results').querySelector('.summary-select .hint');if(summaryHint)summaryHint.textContent='Chọn môn cộng tổng điểm và xếp hạng.';
 const exams=$('page-exams');for(const el of exams.querySelectorAll('.columns > .card > .hint, #keyEditor > .muted'))el.classList.add('cp-compact-hidden');
 $('cpKeySummary').textContent='Chọn môn, quét QR hoặc tạo mã đề.';
 // Collapse the long answer editor by section; preserve full manual editing.
 $('cpKeyGrid').addEventListener('toggle',ev=>{if(ev.target.matches('details')&&ev.target.open&&ev.isTrusted){for(const el of $('cpKeyGrid').querySelectorAll('details[open]'))if(el!==ev.target)el.open=false;}},true);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
