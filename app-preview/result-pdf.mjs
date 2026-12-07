import {grade} from './grader.mjs';
import {showSheetPhoto,waitForPhotoArchive} from './sheet-photo-store.mjs';
export function sortResults(rows,mode='newest'){
 const sbd=r=>String(r.sbd||r.rawSbd||'');
 return [...rows].sort((a,b)=>{
 if(mode.startsWith('score')){const ap=!!a.pendingCode||a.score==null,bp=!!b.pendingCode||b.score==null;if(ap!==bp)return ap?1:-1;if(!ap){const d=(Number(a.score)-Number(b.score))*(mode==='score-desc'?-1:1);if(d)return d;}}
 if(mode.startsWith('sbd')||mode.startsWith('score')){if(!sbd(a)!==!sbd(b))return sbd(a)?-1:1;const d=sbd(a).localeCompare(sbd(b),'vi',{numeric:true})*(mode==='sbd-desc'?-1:1);if(d)return d;}
 return String(b.savedAt||'').localeCompare(String(a.savedAt||''));
 });
}
export function makePdf(pages){
 if(!pages.length)throw Error('Không có trang PDF');
 const enc=new TextEncoder(),chunks=[],offsets=[0];let pos=0;
 function add(v){const b=typeof v==='string'?enc.encode(v):v;chunks.push(b);pos+=b.byteLength;}
 function obj(id,body){offsets[id]=pos;add(id+' 0 obj\n');body.forEach(add);add('\nendobj\n');}
 add('%PDF-1.4\n');
 obj(1,['<< /Type /Catalog /Pages 2 0 R >>']);
 obj(2,['<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>']);
 pages.forEach((p,i)=>{
 const n=3+i*3,content='q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n';
 obj(n,['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>']);
 obj(n+1,['<< /Type /XObject /Subtype /Image /Width '+p.width+' /Height '+p.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+p.jpeg.byteLength+' >>\nstream\n',p.jpeg,'\nendstream']);
 obj(n+2,['<< /Length '+enc.encode(content).byteLength+' >>\nstream\n',content,'endstream']);
 });
 const xref=pos;add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
 for(let i=1;i<offsets.length;i++)add(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
 add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return new Blob(chunks,{type:'application/pdf'});
}
const fmt=v=>v==null?'—':String(v).replace('.',',');
function line(g,t,y,size=27,bold=false,color='#142b45'){
 g.fillStyle=color;g.font=(bold?'bold ':'')+size+'px Arial,sans-serif';
 let row='';for(const w of String(t).replace(/\s+/g,' ').split(' ')){if(row&&g.measureText(row+' '+w).width>1144){g.fillText(row,48,y,1144);y+=size+8;row=w;}else row+=(row?' ':'')+w;}
 if(row)g.fillText(row,48,y,1144);return y+size+9;
}
async function page(r,e,i,n){
 const c=document.createElement('canvas');c.width=1240;c.height=1754;const g=c.getContext('2d',{alpha:false});
 g.fillStyle='#fff';g.fillRect(0,0,1240,1754);g.fillStyle='#15477c';g.fillRect(0,0,1240,96);
 g.fillStyle='#fff';g.font='bold 39px Arial';g.fillText('CHẤMPRO  |  PHIẾU ĐÃ CHẤM',48,61);
 let y=140;
 y=line(g,'Kỳ kiểm tra: '+(e?.name||r.period||'—')+' · Môn: '+(e?.subject||r.subject||'—'),y,31,true);
 y=line(g,'Họ tên: '+(r.studentName||'Chưa xác định')+' · Lớp: '+(r.classroom||e?.gradeClass||r.gradeClass||'—'),y);
 y=line(g,'SBD: '+(r.sbd||r.rawSbd||'Chưa xác định')+' · Mã đề: '+(r.pendingCode?(r.rawExamCode||'Chưa rõ'):(r.examCode||'—')),y);
 let d=null;if(!r.pendingCode&&e?.keys?.[r.examCode])try{d=grade(e,{...r.answers,examCode:r.examCode});}catch{}
 const p=r.parts||{},counts=e?.counts||{};
 const count=k=>d?d.detail.filter(x=>x.part===k&&x.got>=x.max-1e-8).length+'/'+counts[k]+' = ':'';
 y=line(g,'Phần I: '+count('I')+fmt(p.I)+' · Phần II: '+fmt(p.II)+' · Phần III: '+count('III')+fmt(p.III),y,26);
 if(d&&counts.II){const subs=d.detail.filter(x=>x.part==='II').map(x=>{const a=String(x.response||'').replaceAll('D','Đ'),k=String(x.key||'').replaceAll('D','Đ');return k==='ALL'?'4/4 (toàn câu)':Array.from({length:4},(_,j)=>['Đ','S'].includes(a[j])&&(a[j]===k[j]||k[j]==='*')?1:0).reduce((a,b)=>a+b,0)+'/4';});y=line(g,'Phần II — từng câu: '+subs.join(' · '),y,24);}
 y=line(g,r.pendingCode?'KIỂM TRA LẠI MÃ ĐỀ — 0 điểm tạm thời':'TỔNG ĐIỂM: '+fmt(r.score)+' / '+fmt(r.max),y,34,true,r.pendingCode?'#b91c1c':'#166534');
 if(r.pendingStudent)y=line(g,'Học sinh chưa xác định — cần gán SBD',y,24,true,'#b45309');
 if(r.recognitionIssues?.some(x=>!/^SBD|^Mã đề/.test(x)))y=line(g,'Có ô nhận diện chưa rõ — đối chiếu ảnh gốc.',y,23,true,'#b91c1c');
 g.strokeStyle='#cbd5e1';g.beginPath();g.moveTo(48,y);g.lineTo(1192,y);g.stroke();y+=16;
 const holder=document.createElement('div');await showSheetPhoto(holder,r,r.pendingCode?null:e);
 const photo=holder.querySelector('canvas[data-paper-ready="true"]');
 if(photo?.width&&photo?.height){const scale=Math.min(1144/photo.width,Math.max(1,1650-y)/photo.height);g.drawImage(photo,(1240-photo.width*scale)/2,y,photo.width*scale,photo.height*scale);photo.width=0;photo.height=0;}
 else line(g,'Chưa lưu được ảnh phiếu chuẩn của bài này. Kiểm tra ảnh gốc trong Kết quả.',y+40,24,true,'#b91c1c');
 g.fillStyle='#64748b';g.font='21px Arial';g.fillText('ChấmPro · Xanh: đúng · Đỏ: sai · Vàng: đáp án đúng',48,1700);
 g.textAlign='right';g.fillText('Trang '+i+'/'+n,1192,1735);
 const jpeg=await new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('Không tạo được trang PDF')),'image/jpeg',.88));c.width=0;c.height=0;
 return {width:1240,height:1754,jpeg:new Uint8Array(await jpeg.arrayBuffer())};
}
function base64(blob){return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>no(r.error);r.readAsDataURL(blob);});}
export async function exportResultPdf(rows,exams,{share=false,progress=()=>{}}={}){
 if(!rows.length)throw Error('Chưa có bài chấm');await waitForPhotoArchive();
 const pages=[];for(let i=0;i<rows.length;i++){progress(i+1,rows.length);pages.push(await page(rows[i],exams.find(e=>e.id===rows[i].examId),i+1,rows.length));await new Promise(r=>setTimeout(r,0));}
 const blob=makePdf(pages),name='ChamPro_BaiCham_'+Date.now()+'.pdf';
 const cap=globalThis.Capacitor,fs=cap?.Plugins?.Filesystem,sh=cap?.Plugins?.Share;
 if(cap?.isNativePlatform?.()&&fs&&sh){const saved=await fs.writeFile({path:name,data:await base64(blob),directory:share?'CACHE':'DOCUMENTS',recursive:true});if(share)await sh.share({title:'Phiếu đã chấm ChấmPro',files:[saved.uri],dialogTitle:'Chọn Zalo hoặc ứng dụng nhận PDF'});return {name,uri:saved.uri};}
 const file=new File([blob],name,{type:'application/pdf'});
 if(share&&navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file],title:'Phiếu đã chấm ChấmPro'});return {name};}catch(e){if(e.name==='AbortError')return {name};}}
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);return {name};
}
