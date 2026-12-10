"""Integrate the Compact iOS UI and HienSoft form into the generated v30 payload.
Only generated files are edited, never the Android/web/server source.
"""
from pathlib import Path
import shutil
import sys

APP=Path(sys.argv[1])
SRC=Path(__file__).resolve().parent
def read(name): return (APP/name).read_text(encoding='utf-8')
def write(name,s): (APP/name).write_text(s,encoding='utf-8')
def rep(name,a,b,count=1):
    s=read(name)
    if s.count(a)!=count: raise RuntimeError(f'{name}: anchor count {s.count(a)} != {count}: {a[:120]}')
    write(name,s.replace(a,b))
def prepend(name,s): write(name,s+'\n'+read(name))
def block(name,start,end,new):
    s=read(name); i=s.index(start); j=s.index(end,i+len(start)); write(name,s[:i]+new+s[j:])
for name in ['compact-ios.css','compact-shell.js','compact-excel.mjs','hiensoft-omr.mjs']:
    shutil.copy2(SRC/name,APP/name)
rep('index.html','</head>','<link rel="stylesheet" href="./compact-ios.css"></head>')
rep('index.html','</body>','<script defer src="./compact-shell.js"></script></body>')
rep('index.html','<button data-page="exams">','<button data-page="review">▤ Xem lại</button><button data-page="exams">')
rep('index.html','<section class="page" id="page-backup">','<section class="page" id="page-review"></section><section class="page" id="page-backup">')
rep('index.html','<option value="moet">Phiếu TN của Bộ GD&ĐT</option>','<option value="moet">Phiếu TN của Bộ GD&ĐT</option><option value="hiensoft">Phiếu HienSoft</option>')
rep('index.html','<th scope="col">Chọn</th><th scope="col">Thời gian</th><th scope="col">Môn</th><th scope="col">Học sinh</th><th scope="col">SBD</th><th scope="col">Mã đề</th><th scope="col">Điểm</th><th scope="col">Chi tiết</th>','<th scope="col">✓</th><th scope="col">Học sinh / SBD</th><th scope="col">Mã đề</th><th scope="col">Điểm</th><th scope="col">Chi tiết</th>')
rep('native-app.js',"const pages=['home','scan','exams','students','results'];","const pages=['home','scan','review','students','exams','results'];")
rep('native-app.js',"exams:'Đề & đáp án',students:","review:'Xem lại',exams:'Đề & ĐA',students:")
rep('native-app.js',"const icons={","const icons={\nreview:'<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"/><path d=\"M8 8h8M8 12h8m-8 4h5\"/>',")
rep('native-app.js','scanPage.append(heading,historyCard);',"$('page-review').append(heading,historyCard);")
# Do not change layout while camera is running; only navigation handles lifecycle.
rep('app.mjs',"if(page!=='scan')stopCamera();else syncHistoryExam();window.scrollTo({top:0,behavior:'smooth'});","if(page!=='scan'){stopCamera();render();}else{syncHistoryExam();$('autoScan').checked=true;void startCamera();}document.querySelector('.main')?.scrollTo({top:0,behavior:'instant'});window.dispatchEvent(new CustomEvent('champro-page-changed',{detail:page}));")
rep('app.mjs',"async function startCamera(){if(stream||deleting)return;","let cameraOpening=false,cameraEpoch=0;\nasync function startCamera(){if(stream||deleting||cameraOpening||document.hidden||!document.body.classList.contains('scan-active')||document.documentElement.classList.contains('cp-license-pending'))return;")
rep('app.mjs',"syncHistoryExam();try{if(!navigator.mediaDevices?.getUserMedia)","cameraOpening=true;const epoch=++cameraEpoch;syncHistoryExam();try{if(!navigator.mediaDevices?.getUserMedia)")
rep('app.mjs',"}stream=s;resetScanAlert();","}if(epoch!==cameraEpoch||document.hidden||!document.body.classList.contains('scan-active')){s.getTracks().forEach(x=>x.stop());return;}stream=s;resetScanAlert();")
rep('app.mjs',"await $('video').play();fitGuideToVisibleVideo();","await $('video').play();if(epoch!==cameraEpoch||stream!==s)return;fitGuideToVisibleVideo();")
rep('app.mjs',"""catch(e){toast('Camera: '+e.message);$('scanStatus').textContent=e.message;}}
function stopCamera(){resetScanAlert();""","""catch(e){if(epoch===cameraEpoch){stopCamera();toast('Camera: '+e.message);$('scanStatus').textContent=e.message;}}finally{cameraOpening=false;if(epoch!==cameraEpoch&&!stream&&!document.hidden&&document.body.classList.contains('scan-active')&&!document.documentElement.classList.contains('cp-license-pending')&&$('scanStatus').textContent!=='Đã dừng'){} }}
function stopCamera(){cameraEpoch++;resetScanAlert();""")
rep('app.mjs',"$('startCamera').onclick=startCamera;$('stopCamera').onclick=stopCamera;","""$('startCamera').onclick=startCamera;$('stopCamera').onclick=stopCamera;
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCamera();else if(document.body.classList.contains('scan-active'))void startCamera();});
window.addEventListener('pagehide',stopCamera);""")
rep('app.mjs',"function renderStudents(){const keyword=$('studentSearch').value.toLowerCase();const rows=db.students.filter(s=>","function renderStudents(){const keyword=$('studentSearch').value.toLowerCase(),cls=$('cpStudentClass')?.value||'';const rows=db.students.filter(s=>(!cls||String(s.classroom||'').trim()===cls)&&")
# Show every identifying field without a wide horizontal table. Date/time and subject
# remain visible via the saved-result detail; the list shows subject in a small line.
block('app.mjs','function renderResults(){','function validateExamInput(',r"""function renderResults(){const rows=historyRows();const visible=new Set(rows.map(r=>r.id));selectedResults=new Set([...selectedResults].filter(id=>visible.has(id)));$('resultsTable').innerHTML=rows.map(r=>'<tr><td><input type="checkbox" class="cp-result-check" data-selectresult="'+esc(r.id)+'" '+(selectedResults.has(r.id)?'checked':'')+' aria-label="Chọn bài chấm"></td><td class="cp-review-name" title="'+esc(new Date(r.savedAt).toLocaleString('vi-VN'))+'"><strong>'+esc(r.pendingStudent?'Không xác định học sinh':r.studentName)+'</strong><small>'+esc(r.sbd||'Không xác định')+' · '+esc(db.exams.find(e=>e.id===r.examId)?.subject||r.subject||'')+(r.photoStatus==='failed'?' · Thiếu ảnh':'')+'</small></td><td>'+esc(r.pendingCode?'Không xác định':r.examCode)+'</td><td class="grade">'+(r.pendingCode?'<span class="cp-pending-code">0 tạm</span>':esc(r.score)+' / '+esc(r.max))+'</td><td><div class="actions"><button class="outline" data-result="'+esc(r.id)+'">Xem</button><button class="outline cp-delete-result" data-delete-result="'+esc(r.id)+'">Xóa</button></div></td></tr>').join('')||'<tr><td colspan="5">Chưa có kết quả.</td></tr>';refreshSelection();}
""")
# New form uses the existing score engine. All old form validation limits unchanged.
prepend('app.mjs',"import {hiensoftLayout,readHienSoft} from './hiensoft-omr.mjs';")
rep('app.mjs',"digits=form==='moet'?4:Number(f.get('digits'))","digits=['moet','hiensoft'].includes(form)?4:Number(f.get('digits'))")
rep('app.mjs',"if(form!=='120'&&(counts.I>40||counts.II>8||counts.III>6))","if(form==='hiensoft'&&(counts.I>120||counts.II>10||counts.III>6))throw Error('Phiếu HienSoft: I≤120, II≤10, III≤6');if(form!=='hiensoft'&&form!=='120'&&(counts.I>40||counts.II>8||counts.III>6))")
rep('app.mjs',"f.elements.digits.disabled=ev.target.value==='moet';if(ev.target.value==='moet')f.elements.digits.value='4';","f.elements.digits.disabled=['moet','hiensoft'].includes(ev.target.value);if(f.elements.digits.disabled)f.elements.digits.value='4';f.elements.cI.max=ev.target.value==='hiensoft'||ev.target.value==='120'?120:40;f.elements.cII.max=ev.target.value==='hiensoft'?10:8;")
rep('app.mjs',"e.form==='moet'?'Phiếu TN của Bộ GD&ĐT':","e.form==='hiensoft'?'Phiếu HienSoft':e.form==='moet'?'Phiếu TN của Bộ GD&ĐT':")
rep('app.mjs',"const layout=exam.form==='moet'?ministryLayout:geometry[key];","const layout=exam.form==='hiensoft'?hiensoftLayout:exam.form==='moet'?ministryLayout:geometry[key];")
rep('app.mjs',"const locator=readSheet(rotated,layout,cv,exam.counts);","const locator=exam.form==='hiensoft'?null:readSheet(rotated,layout,cv,exam.counts);")
rep('app.mjs',"const result=exam.form==='moet'?readMinistrySheet","const result=exam.form==='hiensoft'?readHienSoft(rotated,exam.counts):exam.form==='moet'?readMinistrySheet")
# Same leading-zero semantics as ministry; do not alter matching for old forms.
rep('app.mjs',"exam.form==='moet'?(db.students.find","['moet','hiensoft'].includes(exam.form)?(db.students.find")
rep('app.mjs',"exam.form==='moet'?preserveSbd(student.sbd)!==sbd:","['moet','hiensoft'].includes(exam.form)?preserveSbd(student.sbd)!==sbd:")
rep('app.mjs',"if(exam.form==='moet'&&sbd&&","if(['moet','hiensoft'].includes(exam.form)&&sbd&&")
# Add new form overlay/rectification data; preserve original scoring logic.
prepend('photo-review-apk.mjs',"import {hiensoftLayout} from './hiensoft-omr.mjs';")
rep('photo-review-apk.mjs','const PAGES={','const PAGES={\n hiensoft:{width:hiensoftLayout.page_size[0],height:hiensoftLayout.page_size[1],markers:hiensoftLayout.markers},')
prepend('sheet-photo-store.mjs',"import {hiensoftLayout} from './hiensoft-omr.mjs';")
rep('sheet-photo-store.mjs','const REFS={','const REFS={\n hiensoft:hiensoftLayout.markers,')
rep('sheet-photo-store.mjs',"if(form==='moet')return ministryLayout.parts[part]?.[q-1]||[];","if(form==='hiensoft')return hiensoftLayout.parts[part]?.[q-1]||[];\n if(form==='moet')return ministryLayout.parts[part]?.[q-1]||[];")
rep('sheet-photo-store.mjs',"if(stored.form==='moet'){","if(['moet','hiensoft'].includes(stored.form)){")
# QR permission race: after closing, late streams are stopped rather than leaked.
rep('advanced.mjs',"function openQR(type){","let qrEpoch=0;\nfunction openQR(type){")
rep('advanced.mjs',"$('qrDialog').showModal();}","$('qrDialog').showModal();void $('qrStart').onclick();}")
rep('advanced.mjs',"function stopQR(){cancelAnimationFrame(qrRAF);","function stopQR(){qrEpoch++;cancelAnimationFrame(qrRAF);")
rep('advanced.mjs',"try{stopQR();qrStream=await navigator.mediaDevices.getUserMedia(","try{stopQR();const epoch=qrEpoch;const next=await navigator.mediaDevices.getUserMedia(")
rep('advanced.mjs',"audio:false});$('qrVideo').srcObject=qrStream;await $('qrVideo').play();","audio:false});if(epoch!==qrEpoch||!$('qrDialog').open){next.getTracks().forEach(t=>t.stop());return;}qrStream=next;$('qrVideo').srcObject=qrStream;await $('qrVideo').play();if(epoch!==qrEpoch)return;")
# Preserve all subject scores. On narrower phones combine SBD/name; for >3 subjects
# use a stacked score group so nothing ever requires horizontal swiping.
block('advanced.mjs'," head.innerHTML='<tr>'+['SBD'","function setSettings()",r""" const many=r.subjectNames.length>3;const table=$('summaryTable');table.classList.toggle('cp-many',many);
 const h=s=>'<th class="cp-summary-subject">'+esc(s)+'</th>';
 head.innerHTML='<tr><th class="cp-summary-name">Họ tên / SBD</th>'+(many?'<th>Điểm các môn</th>':r.subjectNames.map(h).join(''))+'<th class="cp-summary-total">'+esc(opts.label)+'</th><th class="cp-summary-rank">XH</th><th class="cp-summary-share">Gửi</th></tr>';
 const cell=v=>'<td class="numeric">'+(v===null?'—':number(v))+'</td>';
 const grouped=values=>'<td><div class="cp-many-scores">'+r.subjectNames.map(s=>'<span>'+esc(s)+': '+(values(s)===null?'—':number(values(s)))+'</span>').join('')+'</div></td>';
 body.innerHTML=r.rows.map(x=>'<tr><td class="cp-summary-name">'+esc(x.family+' '+x.given)+'<small>'+esc(x.sbd)+'</small></td>'+(many?grouped(s=>x.scores[s]):r.subjectNames.map(s=>cell(x.scores[s])).join(''))+'<td class="numeric total">'+(x.total===null?'—':number(x.total))+'</td><td class="numeric rank">'+(x.rank??'—')+'</td><td><button type="button" class="outline share-one" data-share-student="'+esc(x.id)+'" aria-label="Chia sẻ điểm">Gửi</button></td></tr>').join('')+
 [['Trung bình','mean'],['Cao nhất','max'],['Thấp nhất','min'],['Dưới ngưỡng','below']].map(([title,key])=>'<tr class="summary-stat"><td>'+title+'</td>'+(many?grouped(s=>r.subjectsStats[s][key]):r.subjectNames.map(s=>cell(r.subjectsStats[s][key])).join(''))+cell(r.totalStats[key])+'<td></td><td></td></tr>').join('');
}
""")
prepend('advanced.mjs',"import {styledSummaryBytes} from './compact-excel.mjs';")
rep('advanced.mjs',"const report=selectedReport(),X=await xlsx(),workbook=createSummaryWorkbook(X,report);\n const bytes=X.write(workbook,{bookType:'xlsx',type:'array'});","const bytes=styledSummaryBytes(selectedReport());")
rep('advanced.mjs',"Bấm “Tải Excel”, rồi vào Zalo → trò chuyện → Đính kèm → Tệp.","Hãy thử lại trên thiết bị có hỗ trợ chia sẻ tệp.")
rep('advanced.mjs',"Tệp chưa sẵn sàng. Hãy tải Excel để gửi thủ công.","Tệp chưa sẵn sàng. Hãy đóng và mở lại chia sẻ.")
rep('advanced.mjs',". Có thể tải Excel để gửi qua Zalo.",". Hãy thử lại.")
rep('advanced.mjs',". Hãy tải Excel rồi gửi qua Zalo.",". Hãy thử lại.")
# Class lists update once on data changes outside camera; no polling during grading.
# Avoid making the answer form's existing input stale after form.reset().
rep('compact-shell.js',"if(values.includes(old))node.value=old;else if(node===select&&values.length)node.value=values[0];","if(values.includes(old))node.value=old;else if(node===select&&values.length&&!node.dataset.initialized)node.value=values[0];node.dataset.initialized='1';")
# Keep manual answer entry usable, collapse only the other sections on an explicit tap.
rep('compact-shell.js',"""$('cpKeyGrid').addEventListener('toggle',ev=>{if(ev.target.matches('details')&&ev.target.open&&ev.isTrusted){for(const el of $('cpKeyGrid').querySelectorAll('details[open]'))if(el!==ev.target)el.open=false;}},true);""","""$('cpKeyGrid').addEventListener('click',ev=>{const d=ev.target.closest('summary')?.parentElement;if(d?.matches('details')&&!d.open){for(const el of $('cpKeyGrid').querySelectorAll('details[open]'))if(el!==d)el.open=false;}});""")
with (APP/'compact-ios.css').open('a',encoding='utf-8') as f:
    f.write(r"""
.cp-native-app #page-review .cp-native-scan-history-heading{margin:2px 0 6px;padding:0}
.cp-native-app #page-review .cp-native-scan-history-heading h2{font-size:19px}
.cp-native-app #page-review .cp-native-scan-history-heading p{font-size:11px;margin:0}
.cp-native-app #page-review th:nth-child(1){width:7%}
.cp-native-app #page-review th:nth-child(3){width:15%}
.cp-native-app #page-review th:nth-child(4){width:15%}
.cp-native-app #page-review th:nth-child(5){width:22%}
.cp-native-app #page-review td.cp-review-name{text-align:left}
.cp-native-app #page-review td.cp-review-name strong{font-weight:600}
.cp-native-app #page-review td.cp-review-name small{color:#5b718e}
.cp-native-app #summaryTable th.cp-summary-name{width:auto}
.cp-native-app #summaryTable th.cp-summary-subject{width:11%}
.cp-native-app #summaryTable th.cp-summary-total{width:13%}
.cp-native-app #summaryTable th.cp-summary-rank{width:8%}
.cp-native-app #summaryTable th.cp-summary-share{width:11%}
.cp-native-app #summaryTable.cp-many th:first-child{width:36%}
.cp-native-app #page-review .tablewrap,.cp-native-app #page-students .tablewrap,.cp-native-app #page-results .tablewrap{min-width:0!important}
.cp-native-app #page-review .cp-result-bulk{gap:4px}
.cp-native-app #page-review td .actions{flex-direction:row}
.cp-native-app #page-review td button{padding:3px!important}
.cp-native-app #page-scan .side-panel .cp-compact-hidden{display:none!important}
.cp-native-app #page-scan #scanExam{min-width:0;width:100%}
.cp-native-app #page-scan .camera-top small{white-space:normal;overflow-wrap:anywhere}
.cp-native-app #page-scan .camera-top{min-width:0}
.cp-native-app #page-scan .camera-top>*{min-width:0}
.cp-native-app #page-exams #cpKeyGrid .cp-visual-key-section{max-width:100%;min-width:0}
@media(max-width:360px){.cp-native-app .cp-native-tab{font-size:9px}.cp-native-app #page-review td button{font-size:10px!important}.cp-native-app #summaryTable th.cp-summary-share{width:12%}}
""")
# Original module's 180ms interval and all old engines remain byte-identical.
# Existing native-account and StoreKit work is NOT activated here: server delivery is not ready.
print('Integrated Compact UI, QR auto camera, HienSoft form and styled report in iOS only.')
