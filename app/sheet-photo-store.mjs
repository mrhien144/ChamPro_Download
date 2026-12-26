import {cropReviewPaper} from './paper-view.mjs';
import {shortCellMarks} from './result-review.mjs';
/**
 * ChấmPro optional photo archive. Independent from grade storage and OMR.
 * No network calls. All failures are non-fatal to grading.
 */
import {platformOwner} from './sync/web-token.mjs';
import {webAccountStorage} from './account-storage.mjs';
const DB_NAME=webAccountStorage(platformOwner()).photos,STORE='photos';
let opening=null,queue=[],busy=false;
const purgedPhotoIds=new Set(),purgedExamIds=new Map();
function isPurgedPhoto(id,examId){return purgedPhotoIds.has(id)||(purgedExamIds.has(examId)&&!purgedExamIds.get(examId).has(id));}
export function openPhotoDb(){
 if(!('indexedDB' in globalThis))return Promise.reject(Error('Thiết bị không hỗ trợ IndexedDB'));
 if(!opening)opening=new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB_NAME,1);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'id'});};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error||Error('Không mở được kho ảnh'));
 }).catch(e=>{opening=null;throw e;});
 return opening;
}
async function transaction(mode,operation){
 const db=await openPhotoDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE);
  let value;
  tx.oncomplete=()=>resolve(value);
  tx.onerror=()=>reject(tx.error||Error('Lỗi lưu ảnh'));
  tx.onabort=()=>reject(tx.error||Error('Giao dịch ảnh bị hủy'));
  const req=operation(store);
  if(req){req.onsuccess=()=>{value=req.result;};req.onerror=()=>reject(req.error);}
 });
}
export const getSheetPhoto=id=>transaction('readonly',s=>s.get(id));
export const removeSheetPhoto=id=>{purgedPhotoIds.add(id);return transaction('readwrite',s=>s.delete(id));};
export async function removeExamPhotos(examId,ids=[],kept=[]){
 const keep=new Set(kept);for(const id of ids)if(!keep.has(id))purgedPhotoIds.add(id);
 if(examId)purgedExamIds.set(examId,keep);
 const db=await openPhotoDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),cursor=tx.objectStore(STORE).openCursor();
  cursor.onsuccess=()=>{const row=cursor.result;if(!row)return;if(!keep.has(row.value.id)&&isPurgedPhoto(row.value.id,row.value.examId))row.delete();row.continue();};
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
export const listSheetPhotoIds=()=>transaction('readonly',s=>s.getAllKeys());
// Every new photo write has an independent local version. Existing archives
// without the field retain an immutable fallback token until first write.
export const sheetPhotoVersion64=record=>record?(record.archiveRevision||String(record.createdAt||'')+':'+String(record.blob?.size||0)):null;
const photoRevision64=()=>globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(16).slice(2);
function photoRow64(id,record){
 return {id,blob:record.blob,markers:record.markers,angle:record.angle||0,form:record.form||'three',digits:record.digits||3,
  examId:record.examId||'',examCode:record.examCode||'',createdAt:record.createdAt||new Date().toISOString(),archiveRevision:photoRevision64()};
}
export async function putSheetPhoto(id,record,expectedVersion=undefined,canApply=()=>true){
 if(isPurgedPhoto(id,record?.examId)||typeof id!=='string'||!/^[a-zA-Z0-9:_-]{1,100}$/.test(id)||
   !(record?.blob instanceof Blob)||record.blob.type!=='image/jpeg'||
   record.blob.size>2*1024*1024||!Array.isArray(record.markers)||record.markers.length!==4)
  throw Error('Ảnh phiếu tải về không hợp lệ');
 if(expectedVersion===undefined)return transaction('readwrite',s=>s.put(photoRow64(id,record)));
 const db=await openPhotoDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
  let failure=null,written=null;
  tx.oncomplete=()=>resolve(written);
  tx.onerror=()=>reject(failure||tx.error||Error('Lỗi lưu ảnh đồng bộ'));
  tx.onabort=()=>reject(failure||tx.error||Error('Giao dịch ảnh đã dừng'));
  const req=store.get(id);
  req.onsuccess=()=>{
   if(!canApply()||sheetPhotoVersion64(req.result)!==expectedVersion){
    failure=Object.assign(Error('Ảnh phiếu đã thay đổi; chưa ghi đè'),{code:'SYNC_CONFLICT'});tx.abort();return;
   }
   const next=photoRow64(id,record);written=next.archiveRevision;store.put(next);
  };
 });
}

export async function pruneSheetPhotos(retentionDays=365){
 const cutoff=Date.now()-retentionDays*86400000,db=await openPhotoDb();
 return new Promise((resolve,reject)=>{
  let removed=0;const tx=db.transaction(STORE,'readwrite'),cursor=tx.objectStore(STORE).openCursor();
  cursor.onsuccess=()=>{const c=cursor.result;if(!c)return;if(Date.parse(c.value.createdAt)<cutoff){c.delete();removed++;}c.continue();};
  tx.oncomplete=()=>resolve(removed);tx.onerror=()=>reject(tx.error);
 });
}
function encode(canvas){
 return new Promise((resolve,reject)=>{
  if(canvas.toBlob)canvas.toBlob(b=>b?resolve(b):reject(Error('Không mã hóa được ảnh')),'image/jpeg',.78);
  else reject(Error('Trình duyệt không hỗ trợ lưu ảnh'));
 });
}
function waitForIdle(){
 return new Promise(resolve=>{
  if(typeof requestIdleCallback==='function')requestIdleCallback(resolve,{timeout:1200});
  else setTimeout(resolve,60);
 });
}
/**
 * Copy only a confirmed frame, before the shared capture canvas is reused.
 * Compression and IndexedDB write happen later, without blocking scoring.
 * Bounded queue prevents photo work from overwhelming continuous scanning.
 */
export function enqueueSheetPhoto({id,canvas,markers,angle=0,form='three',digits=3,examId,examCode}){
 if(!id||!canvas?.width||!canvas?.height||isPurgedPhoto(id,examId))return false;
 if(queue.length>=3)return false;
 const snapshot=document.createElement('canvas');
 const scale=Math.min(1,1400/Math.max(canvas.width,canvas.height));
 snapshot.width=Math.max(1,Math.round(canvas.width*scale));snapshot.height=Math.max(1,Math.round(canvas.height*scale));
 snapshot.getContext('2d').drawImage(canvas,0,0,snapshot.width,snapshot.height);
 const adjusted=(markers||[]).map(([x,y])=>[x*scale,y*scale]);
 queue.push({id,snapshot,markers:adjusted,angle,form,digits,examId,examCode,createdAt:new Date().toISOString()});
 if(!busy)void drain();
 return true;
}
async function drain(){
 busy=true;
 try{
  while(queue.length){
   const item=queue.shift();
   try{
    await waitForIdle();
    const blob=await encode(item.snapshot);
    if(isPurgedPhoto(item.id,item.examId))continue;
    await transaction('readwrite',s=>s.put({
     id:item.id,blob,markers:item.markers,angle:item.angle,form:item.form,
     digits:item.digits,examId:item.examId,examCode:item.examCode,createdAt:item.createdAt,archiveRevision:photoRevision64()
    }));
    globalThis.dispatchEvent(new CustomEvent('champro-photo-status',{detail:{id:item.id,status:'saved'}}));
   }catch(e){
    console.warn('ChấmPro photo archive:',e);
    globalThis.dispatchEvent(new CustomEvent('champro-photo-status',{detail:{id:item.id,status:'failed'}}));
   }finally{item.snapshot.width=0;item.snapshot.height=0;}
  }
 }finally{busy=false;}
}
import {ministryLayout} from './ministry-layout.mjs';
const REFS={moet:ministryLayout.markers,
 three:[[84.5,96.5],[964.4,105.5],[944.4,1401.6],[70.4,1389.5]],
 '120':[[150,480],[737,485],[745,1375],[121,1375]]
};
function projection(from,to){
 if(from?.length!==4||to?.length!==4)return null;
 const a=[],v=[];
 for(let i=0;i<4;i++){
  const [x,y]=from[i],[u,w]=to[i];
  a.push([x,y,1,0,0,0,-x*u,-y*u]);v.push(u);
  a.push([0,0,0,x,y,1,-x*w,-y*w]);v.push(w);
 }
 const m=a.map((r,i)=>[...r,v[i]]);
 for(let i=0;i<8;i++){
  let p=i;for(let j=i+1;j<8;j++)if(Math.abs(m[j][i])>Math.abs(m[p][i]))p=j;
  if(Math.abs(m[p][i])<1e-8)return null;
  [m[i],m[p]]=[m[p],m[i]];
  const q=m[i][i];for(let k=i;k<9;k++)m[i][k]/=q;
  for(let j=0;j<8;j++)if(j!==i){const q=m[j][i];for(let k=i;k<9;k++)m[j][k]-=q*m[i][k];}
 }
 const h=m.map(r=>r[8]);
 return (x,y)=>{const d=h[6]*x+h[7]*y+1;return [(h[0]*x+h[1]*y+h[2])/d,(h[3]*x+h[4]*y+h[5])/d];};
}
function centers(form,part,q){
 if(form==='moet')return ministryLayout.parts[part]?.[q-1]||[];
 if(form==='120'){
  if(part!=='I'||q>120)return [];
  const block=Math.floor((q-1)/30),row=(q-1)%30;
  const x=[[198,222,246,270],[344,369,393,417],[490,515,539,564],[634,659,684,709]][block];
  return x.map(v=>[v+[-14,-6,-4,0][block]*row/29,767.5+19.55*row]);
 }
 if(part==='I'){
  const block=Math.floor((q-1)/10),row=(q-1)%10;
  const x=[[155,197,239,280],[362,403,444,485],[568,609,650,691],[775,817,858,900]][block];
  return x?.map(v=>[v,[578,582,585,588][block]+21.8*row])||[];
 }
 if(part==='II'){
  const x=[[153,195],[237,279],[361,403],[443,484],[565,607],[647,689],[770,812],[853,895]][q-1];
  return x?Array.from({length:4},(_,j)=>x.map(v=>[v,886+2*Math.floor((q-1)/2)+21.5*j])):[];
 }
 if(part==='III'){
  const x=[[142,171,199,227],[275,303,331,359],[406,435,463,491],[536,566,595,623],[667,696,725,753],[799,829,857,885]][q-1];
  const y=[1119,1120,1122,1123,1125,1127][q-1];
  // Exact printed bubble centres used by the verified sheet reader: four
  // columns × ten digits, without approximating a single question centre.
  return x?.map(v=>Array.from({length:10},(_,digit)=>[v,y+22*digit]))||[];
 }
 return [];
}
function mark(ctx,p,color,r=10){
 if(!p||!Number.isFinite(p[0])||!Number.isFinite(p[1]))return;
 ctx.beginPath();ctx.arc(p[0],p[1],r,0,Math.PI*2);
 ctx.lineWidth=Math.max(3,r*.3);ctx.strokeStyle=color;ctx.stroke();
}
export async function showSheetPhoto(container,record,exam){
 container.replaceChildren();
 const note=document.createElement('p');note.className='hint';note.textContent='Đang mở ảnh phiếu đã lưu…';container.append(note);
 try{
  const stored=await getSheetPhoto(record.id);
  if(!stored){note.textContent='Bài này chưa có ảnh lưu trên thiết bị, hoặc ảnh đã được dọn dẹp.';return;}
  const url=URL.createObjectURL(stored.blob),img=new Image();
  try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Ảnh không đọc được'));img.src=url;});
   const c=document.createElement('canvas'),angle=stored.angle||0;
   c.width=angle===90||angle===270?img.height:img.width;
   c.height=angle===90||angle===270?img.width:img.height;
   const g=c.getContext('2d');
   if(angle===90){g.translate(c.width,0);g.rotate(Math.PI/2);}
   else if(angle===270){g.translate(0,c.height);g.rotate(-Math.PI/2);}
   else if(angle===180){g.translate(c.width,c.height);g.rotate(Math.PI);}
   g.drawImage(img,0,0);
   g.setTransform(1,0,0,1,0,0);
   // V66 Android uploads already rectified JPEGs with known canonical fiducials.
   // Use the exact native engine bubble coordinates; do not re-crop that image.
   const native=await import('./native-review-overlay.mjs');
   const nativeForm=native.nativePhotoForm(stored,c.width,c.height);
   if(nativeForm>=0){
    native.drawNativeReview(g,nativeForm,record,exam);
    note.textContent=exam?.keys?.[record.examCode]?'Xanh: đúng · Đỏ: sai · Vàng: đáp án đúng. Vòng màu theo phiếu ChamPro Android.':'Ảnh phiếu gốc; chưa có mã đề hợp lệ để đánh dấu.';
    c.className='champro-archived-photo';c.style.cssText='display:block;width:100%;max-width:960px;height:auto;margin:10px auto';c.setAttribute('aria-label','Ảnh phiếu trả lời đã chấm');container.append(c);return;
   }
   const ref=REFS[stored.form],map=projection(ref,stored.markers);
   const key=exam?.keys?.[record.examCode];
   // Score engine remains the source of truth, including flexible answer keys.
   let gradeDetails=[];
   if(exam&&key){
    const {grade}=await import('./grader.mjs');
    gradeDetails=grade(exam,{...record.answers,examCode:record.examCode}).detail;
   }
   if(map&&gradeDetails.length){
    const radius=Math.max(5,Math.min(c.width,c.height)*.008);
    for(const d of gradeDetails){
     const positions=centers(stored.form,d.part,d.q);
     if(!positions.length)continue;
     const actual=String(d.response||'').toUpperCase(),keyText=String(d.key||'').toUpperCase(),all=keyText==='ALL';
     const correct=all||(d.part==='I'?keyText.split(/[|;/]/).includes(actual):d.got>=d.max-1e-8&&d.max>0);
     const alphabet=d.part==='II'?'ĐS':'ABCD';
     if(d.part==='I'){
      const selected=actual.split(/[+|;/]/).filter(Boolean);
      for(const letter of selected){const index=alphabet.indexOf(letter);if(index>=0)mark(g,map(...positions[index]),correct?'#16a34a':'#e11d48',radius);}
      if(!correct){const accepted=String(d.key||'').toUpperCase().split(/[|;/]/);for(const letter of accepted){const index=alphabet.indexOf(letter);if(index>=0)mark(g,map(...positions[index]),'#eab308',radius*.75);}}
     }else if(d.part==='II'){
      const answer=String(d.key||'').toUpperCase().replaceAll('D','Đ');
      for(let j=0;j<4;j++){
       const letter=actual[j],correctLetter=answer[j],idx=alphabet.indexOf(letter);
       if(idx>=0){const right=all||correctLetter==='F'||letter===correctLetter||correctLetter==='*';mark(g,map(...positions[j][idx]),right?'#16a34a':'#e11d48',radius*.8);}
       if(!all&&letter!==correctLetter&&correctLetter!=='*'&&correctLetter!=='F'){const k=alphabet.indexOf(correctLetter);if(k>=0)mark(g,map(...positions[j][k]),'#eab308',radius*.65);}
      }
     }else if(d.part==='III'&&stored.form==='moet'){
      const observed=record.answers?.IIIColumns?.[d.q-1]??[...String(d.response||'').replace('.',',')];
      const expected=String(d.key||'').split('|').map(v=>v.trim().replace('.',',')).filter(v=>/^-?\d+(?:,\d+)?$/.test(v)&&v.length<=4).sort((a,b)=>[...b].filter((v,i)=>v===observed[i]).length-[...a].filter((v,i)=>v===observed[i]).length)[0]||'';
      for(let col=0;col<positions.length;col++){const v=observed[col],target=expected[col],p=positions[col].find(p=>p[2]===v);if(p)mark(g,map(...p),correct||v===target?'#166534':'#dc2626',radius*.7);if(!correct&&target&&target!==v){const t=positions[col].find(p=>p[2]===target);if(t)mark(g,map(...t),'#eab308',radius*.6);}}
     }else if(d.part==='III'){
      const savedColumns=record.answers?.IIIColumns?.[d.q-1]??null;
      const marks=shortCellMarks(d.response,d.key,savedColumns,4);
      for(const spot of marks){
       const point=positions[spot.column]?.[Number(spot.digit)];
       if(!point)continue;
       const colour=spot.color==='green'?'#166534':spot.color==='red'?'#dc2626':'#eab308';
       mark(g,map(...point),colour,Math.max(5,radius*.82));
      }
     }
    }
   }
   note.textContent=map&&gradeDetails.length?'Xanh đậm: ô đúng · Đỏ: ô tô sai · Vàng: ô đáp án đúng tương ứng. Phần III chỉ tô viền từng ô số, không che nét tô của học sinh. Đáp án đúng bắt đầu ở cột đầu tiên.':'Ảnh phiếu gốc. Chưa đủ dữ liệu tọa độ hoặc đáp án để đánh dấu trực tiếp.';
   // Match APK's paper-only view AFTER marking. The archived JPEG is unchanged.
   let paper=null;
   try{paper=cropReviewPaper(c,stored);}catch(error){console.warn('ChấmPro web paper view:',error);}
   const view=paper||c;
   view.className='champro-archived-photo';
   view.style.cssText='display:block;width:100%;max-width:960px;height:auto;max-height:none;object-fit:contain;margin:10px auto;';
   view.setAttribute('aria-label','Ảnh phiếu trả lời đã chấm');
   container.append(view);
  }finally{URL.revokeObjectURL(url);}
 }catch(e){note.textContent='Không thể mở ảnh: '+e.message;}
}
