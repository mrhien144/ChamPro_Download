// Convert section totals into the existing web/native per-question rules.
// Standard-paper single active section and caps match Android ExamConfig61.
export const PARTS=['I','II','III'];
export const STANDARD_II=[0,.1,.25,.5,1];
export const EQUAL_II=[0,.25,.5,.75,1];
const decimal=(v)=>{const s=String(v??'').trim();return !s?0:/^\d+(?:[.,]\d+)?$/.test(s)?Number(s.replace(',','.')):NaN;};
export function examPoints(form,rawCounts,rawPoints,iiStyle="standard"){
 if(!["standard","equal"].includes(iiStyle))throw Error("Quy tắc Phần II không hợp lệ.");
 const is120=form==='120',limits=is120?[120,0,0]:[40,8,6],max=is120?1200:10;
 const ns=PARTS.map(p=>{const s=String(rawCounts[p]??'').trim();return s===''?0:/^\d+$/.test(s)?Number(s):NaN;});
 if(ns.some((n,i)=>!Number.isInteger(n)||n<0||n>limits[i]))throw Error(is120?'Phiếu 120 câu chỉ dùng phần I, tối đa 120 câu.':'Số câu tối đa: I 40, II 8, III 6.');
 const active=ns.map((n,i)=>n>0?i:-1).filter(i=>i>=0);
 if(!active.length)throw Error('Cần có ít nhất một câu hỏi.');
 const auto=!is120&&active.length===1?active[0]:-1;
 const ps=PARTS.map((p,i)=>ns[i]===0?0:i===auto?10:decimal(rawPoints[p]));
 if(ps.some(p=>!Number.isFinite(p)||p<0))throw Error('Điểm cả phần phải là số không âm.');
 const total=ps.reduce((a,b)=>a+b,0);
 if(total<=0||total>max+1e-9)throw Error('Tổng điểm phải lớn hơn 0 và không vượt quá '+max.toLocaleString('vi-VN')+'.');
 const units=ps.map((p,i)=>ns[i]?p/ns[i]:0);
 return {counts:Object.fromEntries(PARTS.map((p,i)=>[p,ns[i]])),points:Object.fromEntries(PARTS.map((p,i)=>[p,ps[i]])),rules:{I:units[0],II:(iiStyle==="equal"?EQUAL_II:STANDARD_II).map(r=>r*units[1]),III:units[2]},total,auto:auto<0?null:PARTS[auto]};
}
