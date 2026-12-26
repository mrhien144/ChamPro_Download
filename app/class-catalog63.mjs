/** Explicit empty classes, independent of any student or exam. Shared
 * deterministic ID with Android and Worker. No automatic destructive action. */
export const normalizeClass63=name=>String(name??'').trim().replace(/\s+/gu,' ').normalize('NFC').toLowerCase();
export async function classRecord63(name){
 name=String(name??'').trim();
 if(!name||name.length>100||/[\u0000-\u001f\u007f]/u.test(name)||name==='Chưa có lớp')throw Error('Tên lớp không hợp lệ');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalizeClass63(name)));
 const id='class-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
 return {id,name};
}
export function withClassCatalog63(db){
 return db&&Array.isArray(db.classes)?db:{...db,classes:[]};
}
export function listClassNames63(db){
 const map=new Map();
 for(const raw of [...(db.classes||[]).map(c=>c.name),...(db.students||[]).map(s=>s.classroom),...(db.exams||[]).map(e=>e.gradeClass)]){
  const n=String(raw??'').trim(),k=normalizeClass63(n);
  if(n&&n!=='Chưa có lớp'&&!map.has(k))map.set(k,n);
 }
 return [...map.values()].sort((a,b)=>a.localeCompare(b,'vi',{numeric:true}));
}
// Match Android st63 ID construction for new records; keep all old IDs.
export async function studentRecord63({sbd,name,classroom}){
 sbd=String(sbd??'').trim();name=String(name??'').trim();classroom=String(classroom??'').trim();
 if(!/^\d{1,12}$/.test(sbd)||!name)throw Error('SBD hoặc họ tên không hợp lệ');
 const key=normalizeClass63(classroom||'Chưa có lớp')+'\u0000'+sbd;
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
 return {id:'st63-'+Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join(''),sbd,name,classroom};
}
export function rosterMatches63(students,sbd,room){
 const k=String(sbd??'').trim().replace(/^0+(?=\d)/,'');
 return students.filter(s=>normalizeClass63(s.classroom)===normalizeClass63(room)&&String(s.sbd??'').trim().replace(/^0+(?=\d)/,'')===k);
}
