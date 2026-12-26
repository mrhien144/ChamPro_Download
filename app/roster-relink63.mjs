/** Relink previously graded sheets without recalculating scores, changing raw
 * SBDs or losing photo/result IDs. Split mixed-class batches only on unique
 * SBD proof, using the same Java name UUID as Android v63/v64. */
import {normalizeClass63} from './class-catalog63.mjs';
const canonical=x=>/^\d{1,12}$/.test(String(x??'').trim())?String(x).trim().replace(/^0+(?=\d)/,''):null;
const name=normalizeClass63;
const stable=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(stable).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}';
const sameExam=(a,b)=>name(a.name)===name(b.name)&&name(a.subject)===name(b.subject);
const compatible=(a,b)=>['form','digits','counts','rules','keys'].every(k=>stable(a[k])===stable(b[k]));
function matches(students,sbd,room){
 const k=canonical(sbd);if(k===null)return [];
 return students.filter(s=>name(s.classroom)&&canonical(s.sbd)===k&&(!room||name(s.classroom)===name(room)));
}
// RFC UUID v3 used only for stable compatibility IDs, NOT for authentication.
function md5(bytes){
 const len=bytes.length,n=((len+9+63)>>6)<<6,padded=new Uint8Array(n);padded.set(bytes);padded[len]=128;
 const v=new DataView(padded.buffer);v.setUint32(n-8,(len*8)>>>0,true);v.setUint32(n-4,Math.floor(len*8/2**32),true);
 const K=Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*2**32)>>>0),S=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21];
 let a0=0x67452301,b0=0xefcdab89,c0=0x98badcfe,d0=0x10325476;
 for(let offset=0;offset<n;offset+=64){
  let a=a0,b=b0,c=c0,d=d0;
  for(let i=0;i<64;i++){
   let f,g;
   if(i<16){f=(b&c)|(~b&d);g=i;}else if(i<32){f=(d&b)|(~d&c);g=(5*i+1)%16;}else if(i<48){f=b^c^d;g=(3*i+5)%16;}else{f=c^(b|~d);g=(7*i)%16;}
   const t=(a+f+K[i]+v.getUint32(offset+g*4,true))>>>0,shift=S[(i>>4)*4+i%4];
   const next=(b+((t<<shift)|(t>>>(32-shift))))>>>0;a=d;d=c;c=b;b=next;
  }
  a0=(a0+a)>>>0;b0=(b0+b)>>>0;c0=(c0+c)>>>0;d0=(d0+d)>>>0;
 }
 const out=new Uint8Array(16),dv=new DataView(out.buffer);[a0,b0,c0,d0].forEach((x,i)=>dv.setUint32(i*4,x,true));return out;
}
export function splitExamId63(source,room){
 const b=md5(new TextEncoder().encode('champro63:'+source+':'+room));b[6]=(b[6]&15)|48;b[8]=(b[8]&63)|128;
 const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
export function relinkRoster63(db){
 let changed=false;
 const patch=(o,p)=>{if(Object.keys(p).some(k=>stable(o[k])!==stable(p[k]))){Object.assign(o,p);changed=true;}};
 const roster=db.students||[];
 for(const source of [...db.exams]){
  const currentRows=db.results.filter(r=>r.examId===source.id);
  let room=String(source.gradeClass||'').trim();
  if(!room&&currentRows.length){
   const valid=currentRows.filter(r=>canonical(r.rawSbd||r.sbd)!==null);
   const hits=valid.map(r=>matches(roster,r.rawSbd||r.sbd,''));
   const rooms=new Map(hits.flat().map(s=>[name(s.classroom),s.classroom]));
   if(valid.length&&hits.every(h=>h.length===1)&&rooms.size===1){
    const one=[...rooms.values()][0];
    if(!db.exams.some(e=>e.id!==source.id&&name(e.gradeClass)===name(one)&&sameExam(e,source))){room=one;patch(source,{gradeClass:room});}
   }
   if(!room){
    const groups=new Map();
    for(const r of currentRows){const hit=matches(roster,r.rawSbd||r.sbd,'');if(hit.length!==1)continue;
     const k=name(hit[0].classroom);if(!groups.has(k))groups.set(k,{room:hit[0].classroom,rows:[]});groups.get(k).rows.push(r);}
    // Keep the original exam as a template or assign it to the final
    // remaining class; do not delete an unresolved/unassigned sheet.
    for(const group of groups.values()){
     const moved=group.rows.filter(r=>r.examId===source.id),remaining=db.results.filter(r=>r.examId===source.id);
     if(!moved.length)continue;
     const same=db.exams.filter(e=>e.id!==source.id&&name(e.gradeClass)===name(group.room)&&sameExam(e,source));
     if(same.length&&(same.length!==1||!compatible(same[0],source)))continue;
     if(!same.length&&moved.length===remaining.length){patch(source,{gradeClass:group.room});break;}
     const id=splitExamId63(source.id,group.room);
     let target=same[0]||db.exams.find(e=>e.id===id);
     if(target&&(!compatible(target,source)||name(target.gradeClass)!==name(group.room)))continue;
     if(!target){target={...JSON.parse(JSON.stringify(source)),id,gradeClass:group.room};db.exams.push(target);changed=true;}
     for(const r of moved)patch(r,{examId:target.id,gradeClass:group.room});
    }
   }
  }
 }
 for(const e of db.exams){
  const rows=db.results.filter(r=>r.examId===e.id),room=String(e.gradeClass||'').trim(),ids=new Map();
  const links=rows.map(r=>{
   const hit=matches(roster,r.rawSbd||r.sbd,room);
   const assigned=r.studentId&&roster.find(s=>s.id===r.studentId);
   const st=room&&assigned&&name(assigned.classroom)===name(room)&&!r.pendingStudent?assigned:room&&hit.length===1?hit[0]:null;
   if(st)ids.set(st.id,(ids.get(st.id)||0)+1);
   return {r,st,hit};
  });
  for(const {r,st,hit} of links){
   const flags=(Array.isArray(r.recognitionIssues)?r.recognitionIssues:[]).filter(x=>!['Không xác định được học sinh','SBD trùng giữa các lớp / học sinh','Chưa xác định môn/lớp','Đã đổi lớp, kiểm tra SBD','Trùng bài đã chấm'].includes(x));
   if(!st){flags.push(hit.length>1?'SBD trùng giữa các lớp / học sinh':'Không xác định được học sinh');if(!room)flags.push('Chưa xác định môn/lớp');}
   if(st&&(ids.get(st.id)||0)>1)flags.push('Trùng bài đã chấm');
   const link=st?{studentId:st.id,studentName:st.name,classroom:st.classroom,sbd:st.sbd,pendingStudent:false,gradeClass:room}:{studentId:null,studentName:'Chưa xác định học sinh',classroom:'',sbd:r.rawSbd||r.sbd||'',pendingStudent:true,gradeClass:room};
   if(flags.length||Array.isArray(r.recognitionIssues))link.recognitionIssues=[...new Set(flags)];
   patch(r,link);
  }
 }
 return changed;
}
