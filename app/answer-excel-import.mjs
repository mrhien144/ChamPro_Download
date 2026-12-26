/** ChamPro / TNMaker / YoungMix answer workbook import.
 * Mirrors QR Web's recognized layouts, validates against the selected exam,
 * then returns the native-compatible answer-key schema without mutating state.
 */
const PARTS=['I','II','III'];
const clean=v=>String(v??'').trim();
const header=v=>clean(v).toLocaleLowerCase('vi-VN').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/\s+/g,'').replace(/\//g,'\\');
const stripInteger=v=>clean(v).replace(/^(\d+)\.0$/,'$1');
const nonempty=row=>row.some(v=>clean(v)!=='');
const countText=c=>PARTS.map(p=>c[p]||0).join(' / ');
function makeKey(){return {I:[],II:[],III:[]};}
function codeFor(value,exam){
 const raw=stripInteger(value);if(!/^\d{1,4}$/.test(raw)||raw.length>exam.digits)throw Error('Mã đề không đúng '+exam.digits+' chữ số: '+raw);
 return raw.padStart(exam.digits,'0');
}
function tf(v){return clean(v).toUpperCase().replace(/TRUE/g,'Đ').replace(/FALSE/g,'S').replace(/D/g,'Đ').replace(/T/g,'Đ').replace(/F/g,'S').replace(/\s+/g,'');}
function answer(p,v,context,warnings){
 let x=clean(v).toUpperCase();
 if(x==='ALL')return 'ALL';
 if(p==='I'){
  x=x.replace(/[\s,;\/|]/g,'');
  if(!/^[ABCD]{1,4}$/.test(x))throw Error(context+': Phần I cần A/B/C/D.');
  return [...new Set(x)].join('|');
 }
 if(p==='II'){
  x=tf(x);if(!/^[ĐS*]{4}$/.test(x))throw Error(context+': Phần II cần đủ 4 ý Đ/S (hoặc *).');return x;
 }
 const pieces=x.split(/[;|]/).map(v=>v.trim());
 if(!pieces.length||pieces.some(s=>!s))throw Error(context+': thiếu đáp án Phần III.');
 return [...new Set(pieces.map(s=>{
  let n=s.replaceAll('−','-').replace(/^\+/,'');
  // QR Web warns about a terminal punctuation mark; normalize the unambiguous
  // numeric value to a native-valid answer and report it instead of silently losing it.
  if(/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)\.$/.test(n)){
   n=n.slice(0,-1);warnings.push(context+': đã bỏ dấu chấm cuối đáp án số.');
  }
  n=n.replace(/^(-?)([.,])/,(m,sign,dot)=>sign+'0'+dot);
  if(!/^-?\d+(?:[.,]\d+)?$/.test(n))throw Error(context+': đáp án Phần III phải là số.');
  return n;
 }))].join('|');
}
function checkCodes(codes,exam){
 if(!codes.length||codes.length>100)throw Error('Cần từ 1 đến 100 mã đề.');
 if(new Set(codes).size!==codes.length)throw Error('Tệp có mã đề trùng nhau.');
 if(exam.digits===4&&new Set(codes.map(c=>c.slice(-3))).size!==codes.length)throw Error('Mã đề 4 số có trùng 3 số cuối.');
}
function countsOf(exam){
 const c=exam?.counts;if(!c||![3,4].includes(exam.digits)||PARTS.some(p=>!Number.isSafeInteger(c[p])||c[p]<0)||!PARTS.some(p=>c[p]))throw Error('Cấu hình kỳ kiểm tra chưa hợp lệ.');
 return c;
}
function ensureCounts(found,expected){
 if(PARTS.some(p=>found[p]!==expected[p]))throw Error('Tệp có số câu I / II / III là '+countText(found)+'; kỳ đã chọn là '+countText(expected)+'. Kiểm tra cấu hình kỳ trước khi nhập.');
}
function normalizeHorizontal(rows,exam){
 const h=rows[0],data=rows.slice(1),groups=[[],[],[]];let phase=0;
 for(let c=1;c<h.length;c++){
  const v=header(h[c]);
  if(!v){if(data.some(r=>clean(r[c])))throw Error('YoungMix: Cột có đáp án nhưng thiếu tiêu đề.');continue;}
  if(/^\d+[abcd]$/.test(v)){
   if(phase===2)throw Error('YoungMix: thứ tự các phần không hợp lệ.');
   phase=1;const n=groups[1].length;
   if(v!==String(Math.floor(n/4)+1)+'abcd'[n%4])throw Error('YoungMix: thiếu hoặc sai thứ tự ý '+v+'.');
  }else if(/^\d+$/.test(v)){
   if(phase===1||(phase===0&&groups[0].length&&v==='1'))phase=2;
   if(v!==String(groups[phase].length+1))throw Error('YoungMix: sai thứ tự câu '+v+'.');
  }else throw Error('YoungMix: tiêu đề cột không nhận diện được: '+v);
  groups[phase].push(c);
 }
 if(groups[1].length%4)throw Error('YoungMix: Phần II không đủ nhóm 4 ý.');
 if(!data.length)throw Error('YoungMix: không có mã đề.');
 if(data.some(r=>r.slice(h.length).some(v=>clean(v))))throw Error('YoungMix: có đáp án ngoài cột tiêu đề.');
 const codes=data.map(r=>codeFor(r[0],exam));checkCodes(codes,exam);
 const cols=[groups[0].map(c=>[c]),[],groups[2].map(c=>[c])];
 for(let j=0;j<groups[1].length;j+=4)cols[1].push(groups[1].slice(j,j+4));
 const counts=cols.map(g=>{let last=-1;g.forEach((q,i)=>{if(data.some(r=>q.some(c=>clean(r[c]))))last=i;});return last+1;});
 // Single numeric column group can be Part I or III (or a continuous matrix);
 // configured counts and per-cell validation resolve the ambiguity without guessing.
 if(counts.filter(Boolean).length>1||counts[1]||counts[2])ensureCounts(Object.fromEntries(PARTS.map((p,i)=>[p,counts[i]])),exam.counts);
 const out=[['Câu\\Mã đề',...codes]];let n=0;
 cols.forEach((g,part)=>g.slice(0,counts[part]).forEach(q=>{
  out.push([String(++n),...data.map(r=>{
   const v=q.map(c=>clean(r[c]));if(v.some(a=>!a))throw Error('YoungMix: mã '+clean(r[0])+' có ô thiếu đáp án.');
   if(part===1){if(!v.every(a=>/^[ĐDSTF*]$/i.test(a)))throw Error('YoungMix: ý Đúng/Sai không hợp lệ.');return v.join('');}return v[0];
  })]);
 }));
 return out;
}
function numbered(v){const s=header(v);return /^(?:cau)?[1-9]\d*$/.test(s)?Number(s.replace(/^cau/,'')):null;}
function parseVertical(rows,exam,format,warnings){
 const head=rows[0],data=rows.slice(1),total=PARTS.reduce((n,p)=>n+exam.counts[p],0);
 if(data.length!==total)throw Error('Tệp có '+data.length+' câu, kỳ đã chọn có '+total+' câu (I / II / III: '+countText(exam.counts)+').');
 const cols=[];
 for(let c=1;c<head.length;c++){
  if(!clean(head[c])){if(data.some(r=>clean(r[c])))throw Error('Có đáp án trong cột không có mã đề.');continue;}
  cols.push([c,codeFor(head[c],exam)]);
 }
 checkCodes(cols.map(x=>x[1]),exam);
 if(data.some(r=>r.slice(head.length).some(v=>clean(v))))throw Error('Tệp có đáp án ngoài cột mã đề.');
 // TNMaker numbers each part from 1. Ensure the reset boundaries match the
 // selected exam instead of just taking the first N rows.
 const ns=data.map(r=>numbered(r[0]));
 if(ns.every(n=>n!==null)){
  const blocks=[];let last=0;
  for(const n of ns){if(n===1){blocks.push(0);last=0;}if(!blocks.length||n!==last+1)throw Error('Thứ tự số câu trong tệp không liên tục.');blocks[blocks.length-1]++;last=n;}
  if(blocks.length>1){
   const expected=PARTS.map(p=>exam.counts[p]).filter(Boolean);
   if(blocks.length!==expected.length||blocks.some((n,i)=>n!==expected[i]))throw Error('Số câu theo từng phần TNMaker không khớp kỳ đã chọn: '+blocks.join(' / ')+'.');
   format='TNMaker (đánh số theo phần)';
  }
 }
 const keys={};
 for(const [col,code] of cols){const key=makeKey();
  for(let q=0;q<total;q++){
   const p=q<exam.counts.I?'I':q<exam.counts.I+exam.counts.II?'II':'III';
   const pos=key[p].length+1;
   key[p].push(answer(p,data[q][col],'Mã '+code+', phần '+p+' câu '+pos,warnings));
  }
  keys[code]=key;
 }
 return {keys,format,counts:{...exam.counts},warnings:[...new Set(warnings)]};
}
function parseLong(rows,exam,warnings){
 const head=rows[0].map(v=>header(v).replace(/_/g,''));
 const i=[head.indexOf('made'),head.indexOf('phan'),head.indexOf('cau'),head.indexOf('dapan')];if(i.some(n=>n<0))throw Error('Không nhận diện định dạng đáp án. Dùng ChấmPro, TNMaker, YoungMix hoặc CSV 4 cột.');
 const keys={},seen=new Set();
 for(const r of rows.slice(1)){
  const code=codeFor(r[i[0]],exam),p=clean(r[i[1]]).toUpperCase(),q=Number(r[i[2]]);
  if(!PARTS.includes(p)||!Number.isSafeInteger(q)||q<1||q>exam.counts[p])throw Error('Sai phần hoặc số câu của mã '+code+'.');
  const k=code+':'+p+':'+q;if(seen.has(k))throw Error('Trùng câu '+k);seen.add(k);
  keys[code]||=makeKey();keys[code][p][q-1]=answer(p,r[i[3]],'Mã '+code+', phần '+p+' câu '+q,warnings);
 }
 checkCodes(Object.keys(keys),exam);
 for(const [code,k] of Object.entries(keys))for(const p of PARTS)if(k[p].length!==exam.counts[p]||Array.from({length:exam.counts[p]},(_,n)=>k[p][n]).some(v=>!v))throw Error('Mã '+code+' thiếu đáp án phần '+p+'.');
 return {keys,format:'CSV 4 cột',counts:{...exam.counts},warnings:[...new Set(warnings)]};
}
export function parseExcelAnswers(input,exam){
 countsOf(exam);
 if(!Array.isArray(input)||input.some(r=>!Array.isArray(r)))throw Error('Tệp Excel không hợp lệ.');
 const rows=input.filter(nonempty);if(rows.length<2)throw Error('Tệp chưa có đáp án.');
 const first=header(rows[0][0]),warnings=[];
 if(first==='de\\cau')return parseVertical(normalizeHorizontal(rows,exam),exam,'YoungMix',warnings);
 if(first==='cau\\made')return parseVertical(rows,exam,'ChấmPro',warnings);
 return parseLong(rows,exam,warnings);
}
