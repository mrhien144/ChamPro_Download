/* ChấmPro authenticated D1/R2 sync API. ISOLATED FEATURE, NOT ENABLED BY DEFAULT.
 * Designed for offline-first consumers: no grading, camera or scoring code here.
 *
 * Requires migration 0004_sync_records.sql and env.BUCKET (R2). The Worker
 * must verify a short-lived first-party session BEFORE calling this module.
 * Never accept wpUserId, account_id, owner, R2 key, or paid plan from client.
 */
const LIMIT=100,MAX_JSON=32768,MAX_PHOTO=2097152;
// Answer keys and grading rules are persisted INSIDE the exam payload; the
// legacy client has no standalone 'answer' collection. Reject that unsupported
// record type instead of returning a record the client cannot safely apply.
const kinds=new Set(['exam','student','result']);
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const fail=(error,status=400)=>reply({ok:false,error},status);
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(id);
const validKind=kind=>kinds.has(kind);
function reader(row){
 return {kind:row.kind,id:row.record_id,revision:row.revision,
  modifiedAt:row.updated_at,deletedAt:row.deleted_at||null,
  payload:JSON.parse(row.payload_json),
  ...(row.kind==='result'&&Object.prototype.hasOwnProperty.call(row,'photo_sha256')?{photoSha256:row.photo_sha256||null}:{})};
}
async function account(env,who){
 const id=who?.id;
 if(typeof id!=='string'||!/^wp:[1-9]\d*$/.test(id))return null;
 return (await env.DB.prepare("SELECT id FROM accounts WHERE id=? AND status='active'").bind(id).first())?.id||null;
}
async function readJson(req){
 const raw=await req.text();
 if(raw.length>MAX_JSON)throw Object.assign(Error('Bản ghi quá lớn'),{status:413});
 try{return JSON.parse(raw);}catch{throw Object.assign(Error('JSON không hợp lệ'),{status:400});}
}
// The class collection is separate: old clients never encounter a new
// record kind in /records. Table is a fixed server-side choice, never input.
const normalizeClass=name=>name.trim().replace(/\s+/gu,' ').normalize('NFC').toLowerCase();
async function classId(name){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalizeClass(name)));
 return 'class-'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
async function hasClassRecords(env){
 try{const table=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sync_classes'").first();return table?.name==='sync_classes';}catch{return false;}
}
// Optional summary: exact monotonic record revision totals and a bounded
// deterministic photo manifest digest. Neither depends on wall-clock precision.
// No new schema beyond the existing 0004 tables and additive 0005 classes.
async function changeSummary(env,owner,classes){
 const count=async table=>await env.DB.prepare('SELECT CAST(COUNT(*) AS TEXT) AS n,CAST(COALESCE(SUM(revision),0) AS TEXT) AS rev FROM '+table+' WHERE account_id=?').bind(owner).first();
 const r=await count('sync_records'),c=classes?await count('sync_classes'):{n:'0',rev:'0'};
 const changeStamp=[r?.n,r?.rev,c?.n,c?.rev].map(String).join(':');
 let photoStamp=null,photoVersions=false;
 try{
  if(env.BUCKET){
   const photos=await env.DB.prepare('SELECT result_id,sha256 FROM sync_photos WHERE account_id=? ORDER BY result_id LIMIT 10001').bind(owner).all();
   photoVersions=true;const rows=photos.results||[];
   if(rows.length<=10000){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows.map(p=>[p.result_id,p.sha256]))));
    photoStamp=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
   }
  }
 }catch{} // Preserve legacy record sync if only R2/photo metadata is unavailable.
 return {changeStamp,photoStamp,photoVersions};
}
async function records(req,env,owner,classes=false){
 const table=classes?'sync_classes':'sync_records';

 if(req.method==='GET'){
  const url=new URL(req.url),limit=Math.min(LIMIT,Math.max(1,Number(url.searchParams.get('limit')||LIMIT)));
  const offset=Number(url.searchParams.get('offset')||0);
  if(!Number.isInteger(offset)||offset<0||offset>500000||!Number.isInteger(limit))return fail('Phân trang không hợp lệ');
  const includePhotos=!classes&&url.searchParams.get('photos')==='1'&&Boolean(env.BUCKET);
  const extra=includePhotos?",(SELECT p.sha256 FROM sync_photos p WHERE p.account_id=sync_records.account_id AND p.result_id=sync_records.record_id AND sync_records.kind='result') AS photo_sha256":'';
  const result=await env.DB.prepare('SELECT kind,record_id,revision,payload_json,updated_at,deleted_at'+extra+' FROM '+table+' WHERE account_id=? ORDER BY kind,record_id LIMIT ? OFFSET ?')
   .bind(owner,limit,offset).all();
  const rows=(result.results||[]).map(reader);
  return reply({ok:true,records:rows,nextOffset:rows.length===limit?offset+rows.length:null});
 }
 if(req.method!=='POST')return fail('Phương thức không hợp lệ',405);
 const body=await readJson(req);
 const {kind,id,payload,baseRevision,deleted=false}=body||{};
 if(!(classes?kind==='class':validKind(kind))||!validId(id)||!Number.isSafeInteger(baseRevision)||baseRevision<0||
  !payload||typeof payload!=='object'||Array.isArray(payload)||typeof deleted!=='boolean')return fail('Bản ghi không hợp lệ');
 if(classes){
  // Never accept fabricated class IDs or cross-account owner fields. No
  // cascading student/exam/result deletion, even with a class tombstone.
  if(!deleted){
   if(Object.keys(payload).some(k=>!['id','name'].includes(k))||payload.id!==id||typeof payload.name!=='string'||
       !payload.name.trim()||payload.name.length>100||/[\u0000-\u001f\u007f]/u.test(payload.name)||
       id!==await classId(payload.name))return fail('Tên lớp hoặc mã lớp không hợp lệ');
  }else if(Object.keys(payload).length||!/^class-[a-f0-9]{64}$/.test(id))return fail('Chỉ nhận tombstone lớp hợp lệ');
 }
 // Only an explicit exam purge can cascade. Refuse ordinary writes that
 // could revive a deleted exam/result, including from old offline clients.
 if(!classes&&['exam','result'].includes(kind)&&deleted)return fail('Hãy dùng chức năng xóa kỳ kiểm tra có xác nhận',400);
 if(!classes&&kind==='result'&&!validId(payload.examId))return fail('Mã kỳ kiểm tra không hợp lệ');
 const data=JSON.stringify(payload);
 if(data.length>MAX_JSON-400)return fail('Bản ghi quá lớn',413);
 // Atomic CAS: a concurrent edit cannot silently replace another device's edit.
 const irreversible=!classes&&['exam','result'].includes(kind);
 const examGuard=!classes&&kind==='result'?" AND NOT EXISTS (SELECT 1 FROM sync_records WHERE account_id=? AND kind='exam' AND record_id=? AND deleted_at IS NOT NULL)":"";
 const extraArgs=examGuard?[owner,payload.examId]:[];
 const updated=await env.DB.prepare(
  'INSERT INTO '+table+'(account_id,kind,record_id,revision,payload_json,deleted_at) '+
  'SELECT ?,?,?,?,?,? WHERE (?=0 OR EXISTS (SELECT 1 FROM '+table+' WHERE account_id=? AND kind=? AND record_id=?)) '+examGuard+' '+
  'ON CONFLICT(account_id,kind,record_id) DO UPDATE SET '+
  'revision=excluded.revision,payload_json=excluded.payload_json,deleted_at=excluded.deleted_at,updated_at=CURRENT_TIMESTAMP '+
  'WHERE '+table+'.revision=?'+(irreversible?' AND '+table+'.deleted_at IS NULL':'')
 ).bind(owner,kind,id,baseRevision+1,data,deleted?new Date().toISOString():null,baseRevision,owner,kind,id,...extraArgs,baseRevision).run();
 if(!updated.meta?.changes){
  const prior=await env.DB.prepare('SELECT kind,record_id,revision,payload_json,updated_at,deleted_at FROM '+table+' WHERE account_id=? AND kind=? AND record_id=?').bind(owner,kind,id).first();
  // Lost response/retry of an identical payload is safe for every kind.
  // An equivalent spelling of the same canonical class ID is also safe;
  // never overwrite the first display name or any unrelated field.
  if(prior&&Boolean(prior.deleted_at)===deleted&&(!examGuard||!await env.DB.prepare("SELECT record_id FROM sync_records WHERE account_id=? AND kind='exam' AND record_id=? AND deleted_at IS NOT NULL").bind(owner,payload.examId).first())){
   if(prior.payload_json===data)return reply({ok:true,duplicate:true,kind,id,revision:prior.revision});
   if(classes&&!deleted){const existing=JSON.parse(prior.payload_json);
    if(existing.id===id&&normalizeClass(existing.name)===normalizeClass(payload.name))return reply({ok:true,duplicate:true,kind,id,revision:prior.revision});
   }
  }
  return reply({ok:false,error:'Xung đột dữ liệu; không ghi đè',current:prior?reader(prior):null},409);
 }
 return reply({ok:true,kind,id,revision:baseRevision+1});
}

// Explicit, authenticated, per-exam irreversible delete. A compact tombstone
// retains only opaque IDs/revision/date, no names, scores, student IDs or keys.
// It is needed to prevent older/offline clients from re-uploading deleted data.
const tombstoneResultFilter="kind='result' AND deleted_at IS NOT NULL AND json_extract(payload_json,'$.examId')=?";
async function purgeExamPhotos(env,owner,examId){
 const ids=new Set((await env.DB.prepare("SELECT record_id FROM sync_records WHERE account_id=? AND "+tombstoneResultFilter).bind(owner,examId).all()).results.map(row=>row.record_id));
 // Writers hold a short lease before any R2 mutation. Never report cleanup
 // finished while a writer still might be active. Expired claims are scrubbed.
 const active=await env.DB.prepare("SELECT w.result_id FROM sync_photo_writes w JOIN sync_records r ON r.account_id=w.account_id AND r.record_id=w.result_id AND r.kind='result' WHERE w.account_id=? AND r.deleted_at IS NOT NULL AND json_extract(r.payload_json,'$.examId')=? AND w.expires_at>? LIMIT 1").bind(owner,examId,Date.now()).first();
 if(active)return false;
 const prefix='champro-sync/'+owner+'/photos/';
 // R2 stores immutable versions, including superseded JPEGs; delete every
 // key under each exact affected result ID, not just the latest D1 pointer.
 let cursor;
 if(ids.size)do{
  const page=await env.BUCKET.list({prefix,limit:1000,...(cursor?{cursor}:{})});
  const keys=(page.objects||[]).map(x=>x.key).filter(k=>k.startsWith(prefix)&&ids.has(k.slice(prefix.length).split('/')[0]));
  if(keys.length)await env.BUCKET.delete(keys);
  if(page.truncated&&!page.cursor)throw Error('R2 pagination incomplete');
  cursor=page.truncated?page.cursor:null;
 }while(cursor);
 await env.DB.batch([
  env.DB.prepare("DELETE FROM sync_photos WHERE account_id=? AND result_id IN (SELECT record_id FROM sync_records WHERE account_id=? AND "+tombstoneResultFilter+")").bind(owner,owner,examId),
  env.DB.prepare("DELETE FROM sync_photo_writes WHERE account_id=? AND expires_at<=? AND result_id IN (SELECT record_id FROM sync_records WHERE account_id=? AND "+tombstoneResultFilter+")").bind(owner,Date.now(),owner,examId),
  env.DB.prepare("DELETE FROM sync_exam_purges WHERE account_id=? AND exam_id=?").bind(owner,examId)
 ]);
 return true;
}
async function deleteExam(req,env,owner){
 if(req.method!=='POST')return fail('Phương thức không hợp lệ',405);
 const body=await readJson(req),id=body?.examId;
 if(!validId(id)||body?.confirm!=='delete-exam'||Object.keys(body).some(k=>!['examId','confirm'].includes(k)))return fail('Yêu cầu xóa chưa hợp lệ');
 const now=new Date().toISOString(),minimal=JSON.stringify({examId:id,purged:true}),examMarker=JSON.stringify({purged:true});
 // D1 batch transaction: exam and every related result become tombstones
 // atomically. The account ID comes only from the signed session.
 await env.DB.batch([
  env.DB.prepare("INSERT INTO sync_records(account_id,kind,record_id,revision,payload_json,deleted_at) VALUES(?,'exam',?,1,?,?) ON CONFLICT(account_id,kind,record_id) DO UPDATE SET revision=sync_records.revision+1,payload_json=excluded.payload_json,deleted_at=COALESCE(sync_records.deleted_at,excluded.deleted_at),updated_at=CURRENT_TIMESTAMP WHERE sync_records.deleted_at IS NULL OR sync_records.payload_json<>excluded.payload_json").bind(owner,id,examMarker,now),
  env.DB.prepare("UPDATE sync_records SET revision=revision+1,payload_json=?,deleted_at=COALESCE(deleted_at,?),updated_at=CURRENT_TIMESTAMP WHERE account_id=? AND kind='result' AND json_extract(payload_json,'$.examId')=? AND (deleted_at IS NULL OR payload_json<>?)").bind(minimal,now,owner,id,minimal),
  env.DB.prepare("INSERT OR IGNORE INTO sync_exam_purges(account_id,exam_id) VALUES(?,?)").bind(owner,id)
 ]);
 try{
  const done=await purgeExamPhotos(env,owner,id);
  return reply({ok:true,examId:id,complete:done});
 }catch{
  // Durable pending job, retried at next sync status or explicit retry.
  return reply({ok:true,examId:id,complete:false});
 }
}
// Reuse the durable purge-job table with a slash-prefixed key: normal exam
// IDs never contain slash, so a result job cannot collide with an exam job.
const resultJob=id=>'result/'+id;
async function purgeResultPhotos(env,owner,id){
 const active=await env.DB.prepare("SELECT result_id FROM sync_photo_writes WHERE account_id=? AND result_id=? AND expires_at>?").bind(owner,id,Date.now()).first();
 if(active)return false;
 const prefix='champro-sync/'+owner+'/photos/'+id+'/';
 // Exact result prefix, all immutable versions. Repeat first page until empty
 // to avoid skipping keys after deleting a paginated page.
 for(let pageNo=0;pageNo<1000;pageNo++){
  const page=await env.BUCKET.list({prefix,limit:1000});
  const keys=(page.objects||[]).map(x=>x.key);
  if(keys.some(k=>!k.startsWith(prefix)))throw Error('Unexpected R2 key');
  if(!keys.length){if(page.truncated)throw Error('R2 pagination incomplete');break;}
  await env.BUCKET.delete(keys);
  if(pageNo===999)throw Error('R2 cleanup limit; retry');
 }
 await env.DB.batch([
  env.DB.prepare("DELETE FROM sync_photos WHERE account_id=? AND result_id=?").bind(owner,id),
  env.DB.prepare("DELETE FROM sync_photo_writes WHERE account_id=? AND result_id=? AND expires_at<=?").bind(owner,id,Date.now()),
  env.DB.prepare("DELETE FROM sync_exam_purges WHERE account_id=? AND exam_id=?").bind(owner,resultJob(id))
 ]);
 return true;
}
async function deleteResult(req,env,owner){
 if(req.method!=='POST')return fail('Phương thức không hợp lệ',405);
 const body=await readJson(req),id=body?.resultId,examId=body?.examId;
 if(!validId(id)||!validId(examId)||body?.confirm!=='delete-result'||Object.keys(body).some(k=>!['resultId','examId','confirm'].includes(k)))return fail('Yêu cầu xóa phiếu chưa hợp lệ');
 const now=new Date().toISOString(),marker=JSON.stringify({examId,purged:true});
 // If the result has not uploaded yet, create a tombstone to prevent a stale
 // phone pushing it later. A known result attached to another exam is rejected.
 await env.DB.batch([
  env.DB.prepare("INSERT INTO sync_records(account_id,kind,record_id,revision,payload_json,deleted_at) VALUES(?,'result',?,1,?,?) ON CONFLICT(account_id,kind,record_id) DO UPDATE SET revision=sync_records.revision+1,payload_json=excluded.payload_json,deleted_at=COALESCE(sync_records.deleted_at,excluded.deleted_at),updated_at=CURRENT_TIMESTAMP WHERE json_extract(sync_records.payload_json,'$.examId')=? AND (sync_records.deleted_at IS NULL OR sync_records.payload_json<>excluded.payload_json)").bind(owner,id,marker,now,examId),
  env.DB.prepare("INSERT OR IGNORE INTO sync_exam_purges(account_id,exam_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM sync_records WHERE account_id=? AND kind='result' AND record_id=? AND deleted_at IS NOT NULL AND payload_json=?)").bind(owner,resultJob(id),owner,id,marker)
 ]);
 const row=await env.DB.prepare("SELECT payload_json,deleted_at FROM sync_records WHERE account_id=? AND kind='result' AND record_id=?").bind(owner,id).first();
 if(!row?.deleted_at||row.payload_json!==marker)return fail('Phiếu không thuộc kỳ kiểm tra đã chọn',409);
 try{return reply({ok:true,resultId:id,examId,complete:await purgeResultPhotos(env,owner,id)});}
 catch{return reply({ok:true,resultId:id,examId,complete:false});}
}

async function resumeExamPurges(env,owner){
 const pending=await env.DB.prepare("SELECT exam_id FROM sync_exam_purges WHERE account_id=? ORDER BY exam_id LIMIT 1").bind(owner).first();
 if(pending)try{const job=pending.exam_id;if(job.startsWith('result/')&&validId(job.slice(7)))await purgeResultPhotos(env,owner,job.slice(7));else if(validId(job))await purgeExamPhotos(env,owner,job);}catch{}
}

async function photo(req,env,owner){
 if(!env.BUCKET)return fail('Kho ảnh chưa sẵn sàng',503);
 const url=new URL(req.url),id=url.searchParams.get('resultId');
 if(!validId(id))return fail('Mã bài chấm không hợp lệ');
 const result=await env.DB.prepare("SELECT record_id,payload_json FROM sync_records WHERE account_id=? AND kind='result' AND record_id=? AND deleted_at IS NULL").bind(owner,id).first();
 if(!result)return fail('Hãy đồng bộ bài chấm trước khi lưu ảnh',409);
 if(req.method==='GET'){
  const meta=await env.DB.prepare('SELECT object_key,sha256,byte_size,metadata_json FROM sync_photos WHERE account_id=? AND result_id=?').bind(owner,id).first();
  if(!meta)return fail('Chưa có ảnh phiếu',404);
  const obj=await env.BUCKET.get(meta.object_key);
  if(!obj)return fail('Ảnh phiếu chưa có trong kho',404);
  return new Response(obj.body,{headers:{'content-type':'image/jpeg','cache-control':'private, no-store',
   'x-content-sha256':meta.sha256,
   'x-champro-photo-meta':btoa(String.fromCharCode(...new TextEncoder().encode(meta.metadata_json||'{}')))}});
 }
 if(req.method!=='POST')return fail('Phương thức không hợp lệ',405);
 if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='image/jpeg')return fail('Chỉ chấp nhận JPEG');
 const length=Number(req.headers.get('content-length')||0);
 if(length>MAX_PHOTO)return fail('Ảnh vượt quá 2 MiB',413);
 const bytes=new Uint8Array(await req.arrayBuffer());
 if(bytes.length<4||bytes.length>MAX_PHOTO||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)
  return fail('Tệp ảnh JPEG không hợp lệ',400);
 const rawMeta=req.headers.get('x-photo-metadata')||'';
 if(rawMeta.length>4096||!/^[A-Za-z0-9+/=]*$/.test(rawMeta))return fail('Thông tin ảnh không hợp lệ');
 let parsedMeta,metaJson;
 try{
  metaJson=new TextDecoder().decode(Uint8Array.from(atob(rawMeta),c=>c.charCodeAt(0)));
  parsedMeta=JSON.parse(metaJson);
 }catch{return fail('Không đọc được thông tin ảnh',400);}
 if(!parsedMeta||!Array.isArray(parsedMeta.markers)||parsedMeta.markers.length!==4||
   parsedMeta.markers.some(p=>!Array.isArray(p)||p.length!==2||
     !p.every(v=>typeof v==='number'&&Number.isFinite(v)))||
   !['three','120','moet','hiensoft'].includes(parsedMeta.form)||
   !Number.isInteger(parsedMeta.digits)||![3,4].includes(parsedMeta.digits)||
   typeof parsedMeta.examId!=='string'||parsedMeta.examId.length>100||
   !Number.isInteger(parsedMeta.angle||0)||![0,90,180,270].includes(parsedMeta.angle||0)||
   metaJson.length>2000)return fail('Tọa độ ảnh không hợp lệ');
 metaJson=JSON.stringify({markers:parsedMeta.markers,form:parsedMeta.form,
  digits:parsedMeta.digits,examId:parsedMeta.examId,examCode:String(parsedMeta.examCode||'').slice(0,4),
  angle:parsedMeta.angle||0,createdAt:String(parsedMeta.createdAt||'').slice(0,40)});
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const base=req.headers.get('x-photo-base-sha256')||'';
 if(base&&!/^[a-f0-9]{64}$/.test(base))return fail('Phiên bản ảnh không hợp lệ',400);
 // Content-addressed immutable objects prevent concurrent writes replacing
 // bytes that another phone uploaded. D1 CAS decides the winning revision.
 const key='champro-sync/'+owner+'/photos/'+id+'/'+hash+'.jpg';
 const old=await env.DB.prepare('SELECT sha256 FROM sync_photos WHERE account_id=? AND result_id=?').bind(owner,id).first();
 if(old?.sha256===hash)return reply({ok:true,duplicate:true,resultId:id,sha256:hash,byteSize:bytes.length});
 if((old?.sha256||'')!==base)return reply({ok:false,error:'Xung đột ảnh phiếu',currentSha256:old?.sha256||null},409);
 const token=crypto.randomUUID(),expires=Date.now()+300000;
 const lease=await env.DB.prepare("INSERT INTO sync_photo_writes(account_id,result_id,token,expires_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM sync_records WHERE account_id=? AND kind='result' AND record_id=? AND deleted_at IS NULL) ON CONFLICT(account_id,result_id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE sync_photo_writes.expires_at<=?").bind(owner,id,token,expires,owner,id,Date.now()).run();
 if(!lease.meta?.changes)return fail('Bài chấm đã xóa hoặc ảnh đang được đồng bộ',503);
 let written=false,committed=false;
 try{
  const valid=await env.DB.prepare("SELECT w.token FROM sync_photo_writes w JOIN sync_records r ON r.account_id=w.account_id AND r.record_id=w.result_id AND r.kind='result' WHERE w.account_id=? AND w.result_id=? AND w.token=? AND w.expires_at>? AND r.deleted_at IS NULL").bind(owner,id,token,Date.now()).first();
  if(!valid)return fail('Bài chấm đã xóa',409);
  await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:'image/jpeg'}});written=true;
  const updated=await env.DB.prepare(
   'INSERT INTO sync_photos(account_id,result_id,object_key,sha256,metadata_json,byte_size) '+
   "SELECT ?,?,?,?,?,? WHERE (?='' OR EXISTS(SELECT 1 FROM sync_photos WHERE account_id=? AND result_id=?)) AND EXISTS(SELECT 1 FROM sync_records WHERE account_id=? AND kind='result' AND record_id=? AND deleted_at IS NULL) AND EXISTS(SELECT 1 FROM sync_photo_writes WHERE account_id=? AND result_id=? AND token=? AND expires_at>?) "+
   'ON CONFLICT(account_id,result_id) DO UPDATE SET object_key=excluded.object_key,sha256=excluded.sha256,metadata_json=excluded.metadata_json,byte_size=excluded.byte_size,updated_at=CURRENT_TIMESTAMP WHERE sync_photos.sha256=?'
  ).bind(owner,id,key,hash,metaJson,bytes.length,base,owner,id,owner,id,owner,id,token,Date.now(),base).run();
  if(!updated.meta?.changes){
   const current=await env.DB.prepare('SELECT sha256 FROM sync_photos WHERE account_id=? AND result_id=?').bind(owner,id).first();
   committed=current?.sha256===hash;
   return reply({ok:false,error:'Ảnh phiếu thay đổi hoặc bài đã xóa',currentSha256:current?.sha256||null},409);
  }
  committed=true;return reply({ok:true,resultId:id,sha256:hash,byteSize:bytes.length});
 }finally{
  // If a delete raced this upload, the new object never survives a failed
  // metadata commit. Do not delete a hash already referenced by live data.
  if(written&&!committed){
   const current=await env.DB.prepare('SELECT object_key FROM sync_photos WHERE account_id=? AND result_id=?').bind(owner,id).first();
   if(current?.object_key!==key)await env.BUCKET.delete(key);
  }
  await env.DB.prepare('DELETE FROM sync_photo_writes WHERE account_id=? AND result_id=? AND token=?').bind(owner,id,token).run();
 }

}
async function handleSync(req,env,who,path){
 if(env.CHAMPRO_SYNC_ENABLED!=='1')return fail('Đồng bộ đang được kiểm thử; chưa kích hoạt',503);
 // Staging safety gate: a global feature toggle must NEVER enable every paid
 // account before two isolated test accounts and devices have been verified.
 // Worker verifies wpId from signed token; caller cannot override this value.
 if(env.CHAMPRO_SYNC_QA_ONLY==='1'){
  const permitted=new Set(String(env.CHAMPRO_SYNC_QA_WP_IDS||'').split(',')
   .map(x=>x.trim()).filter(x=>/^[1-9]\d*$/.test(x)));
  if(!permitted.has(String(who?.wpId||'')))
   return fail('Tài khoản chưa được mở đồng bộ thử nghiệm',403);
 }
 const owner=await account(env,who);
 if(!owner)return fail('Tài khoản chưa được phép đồng bộ',403);
 if(path==='/api/sync/status'&&req.method==='GET'){
  const classRecords=await hasClassRecords(env);
  if(new URL(req.url).searchParams.get('summary')==='1')await resumeExamPurges(env,owner);
  const summary=new URL(req.url).searchParams.get('summary')==='1'?await changeSummary(env,owner,classRecords):{};
  const pendingPurge=await env.DB.prepare('SELECT COUNT(*) AS n FROM sync_exam_purges WHERE account_id=?').bind(owner).first();
  return reply({ok:true,enabled:true,owner,classRecords,examDelete:true,resultDelete:true,purgesPending:Number(pendingPurge?.n||0),...summary});
 }
 if(path==='/api/sync/delete-result')return deleteResult(req,env,owner);
 if(path==='/api/sync/delete-exam')return deleteExam(req,env,owner);
 if(path==='/api/sync/records')return records(req,env,owner);
 if(path==='/api/sync/classes'){if(!await hasClassRecords(env))return fail('Đồng bộ lớp chưa được mở',503);return records(req,env,owner,true);}
 if(path==='/api/sync/photo')return photo(req,env,owner);
 return fail('Không tìm thấy API',404);
}


const {handlePrivacy,privacyBlocked}=(()=>{
/* ChamPro account privacy worker candidate. Server-to-server only; never accepts
 * a client sync JWT. Two-phase freeze/erase. Not deployed: verify live schema,
 * exact bindings, data retention and WP admin flow before production rollout. */
const enc = new TextEncoder();
const json = (value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const USER=/^[1-9][0-9]{0,14}$/;
const WAIT_MS=20*60*1000;
const LEGACY=['cp_sync_receipts','cp_photo_objects','cp_records','cp_devices'];
const CONTENT=[...LEGACY,'sync_photo_writes','sync_photos','sync_exam_purges','sync_classes','sync_records','usage_events','bonus_credits','admin_audit'];
const KNOWN=new Set([...CONTENT,'accounts','payments','champro_privacy_jobs','champro_privacy_settings']);
const REQUIRED=[...LEGACY,'sync_photo_writes','sync_photos','sync_exam_purges','sync_classes','sync_records','accounts','champro_privacy_jobs'];
const actions=new Set(['start','status','erase']);
const rows=async(db,sql,args=[]) => (await db.prepare(sql).bind(...args).all()).results||[];
const first=async(db,sql,args=[]) => db.prepare(sql).bind(...args).first();
async function authenticate(req,env,now){
 if(req.method!=='POST')return null;
 const raw=await req.text(); if(raw.length>1024)return null;
 let v;try{v=JSON.parse(raw)}catch{return null}
 if(!v||Array.isArray(v)||Object.keys(v).sort().join(',')!=='action,iat,requestId,uid'||
    !actions.has(v.action)||typeof v.uid!=='string'||!USER.test(v.uid)||typeof v.requestId!=='string'||!UUID.test(v.requestId)||
    !Number.isSafeInteger(v.iat)||Math.abs(Math.floor(now/1000)-v.iat)>180)return null;
 const sig=req.headers.get('X-ChamPro-Privacy-Signature')||'';
 if(!/^[0-9a-f]{64}$/.test(sig)||typeof env.CHAMPRO_SYNC_HMAC_SECRET!=='string'||env.CHAMPRO_SYNC_HMAC_SECRET.length<32)return null;
 const key=await crypto.subtle.importKey('raw',enc.encode(env.CHAMPRO_SYNC_HMAC_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const expected=enc.encode('champro-privacy-erase-v1\n'+raw);
 if(!await crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.match(/../g),x=>parseInt(x,16)),expected))return null;
 return {...v,owner:'wp:'+v.uid};
}
async function schema(db){
 const names=(await rows(db,"SELECT name FROM sqlite_master WHERE type='table'")).map(r=>String(r.name));
 for(const n of REQUIRED)if(!names.includes(n))throw Error('schema_missing:'+n);
 // Exact production schemas observed on 2027-01-02, metadata only.
 const legacyCols={
   cp_devices:['account_id','device_id','label','created_at','last_seen_at'],
   cp_photo_objects:['account_id','result_id','r2_object_key','mime_type','size_bytes','sha256','created_at','deleted_at'],
   cp_records:['account_id','record_type','record_id','revision','payload_json','updated_at','deleted_at'],
   cp_sync_receipts:['account_id','device_id','operation_id','created_at']
 };
 for(const n of LEGACY){
   const cols=(await rows(db,'PRAGMA table_info('+n+')')).map(x=>x.name).sort();
   if(cols.join(',')!==[...legacyCols[n]].sort().join(','))throw Error('schema_review:'+n);
 }
 // Never silently complete if new account-associated tables were added.
 for(const n of names){
   if(KNOWN.has(n)||n.startsWith('sqlite_')||n.startsWith('_cf_'))continue;
   if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(n))throw Error('schema_unknown');
   const cols=await rows(db,'PRAGMA table_info('+n+')');
   if(cols.some(c=>['account_id','wp_user_id'].includes(c.name)))throw Error('schema_review:'+n);
 }
 return names;
}
async function snapshot(db,owner,names){
 const counts={};for(const n of CONTENT)if(names.includes(n)){
  counts[n]=Number((await first(db,'SELECT COUNT(*) AS n FROM '+n+' WHERE account_id=?',[owner]))?.n||0);
 }
 if(names.includes('payments'))counts.payments=Number((await first(db,'SELECT COUNT(*) AS n FROM payments WHERE account_id=?',[owner]))?.n||0);
 return counts;
}
async function privacyBlocked(db,owner){
 // Fail closed if migration is missing. Rollout must apply additive migration first.
 return Boolean(await first(db,'SELECT account_id FROM champro_privacy_jobs WHERE account_id=?',[owner]));
}
async function handlePrivacy(req,env,now=Date.now()){
 if(!env.DB||!env.BUCKET)return json({ok:false,error:'missing_bindings'},503);
 // Explicit D1 feature gate avoids a Worker-settings write. Test harnesses
 // may use the environment flag; deployed source remains disabled until verified.
 const v=await authenticate(req,env,now);if(!v)return json({ok:false,error:'unauthorized'},401);
 if(env.CHAMPRO_PRIVACY_ERASE_ENABLED!=='1'){
  try{
   const f=await first(env.DB,"SELECT enabled FROM champro_privacy_settings WHERE name='account_erasure'");
   if(Number(f?.enabled)!==1){
    // Before public activation, allow only a separately recorded, authenticated
    // synthetic QA identity. Requests for every other UID remain disabled.
    const qa=await first(env.DB,'SELECT enabled FROM champro_privacy_settings WHERE name=?',['account_erasure_qa:'+v.owner]);
    if(Number(qa?.enabled)!==1)return json({ok:false,error:'privacy_disabled'},503);
   }
  }catch{return json({ok:false,error:'privacy_disabled'},503)}
 }
 const db=env.DB,owner=v.owner,ref=v.requestId;
 try{
  const names=await schema(db);
  let job=await first(db,'SELECT account_id,request_ref,started_at,finished_at,phase FROM champro_privacy_jobs WHERE account_id=?',[owner]);
  if(job&&job.request_ref!==ref)return json({ok:false,error:'request_conflict'},409);
  if(v.action==='start'){
   if(!job){
    // Atomic account freeze and exact request binding; no user IDs sent back to caller.
    const other=await first(db,'SELECT account_id FROM champro_privacy_jobs WHERE request_ref=?',[ref]);
    if(other)return json({ok:false,error:'request_conflict'},409);
    await db.batch([
     db.prepare('INSERT INTO champro_privacy_jobs(account_id,request_ref,started_at,phase) VALUES(?,?,?,?)').bind(owner,ref,now,'frozen'),
     db.prepare("UPDATE accounts SET status='suspended',plan='free',expires_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND wp_user_id=?").bind(owner,Number(v.uid))
    ]);
    job=await first(db,'SELECT account_id,request_ref,started_at,finished_at,phase FROM champro_privacy_jobs WHERE account_id=?',[owner]);
   }
   return json({ok:true,phase:job.phase,readyAt:job.started_at+WAIT_MS,counts:await snapshot(db,owner,names)});
  }
  if(!job)return json({ok:false,error:'start_required'},409);
  if(v.action==='status'){
   const counts=await snapshot(db,owner,names);
   if(job.phase==='complete'||job.phase==='financial_review'){
    if(CONTENT.some(n=>Number(counts[n]||0)>0))return json({ok:false,error:'content_remaining'},409);
    const a=await first(db,'SELECT status,plan FROM accounts WHERE id=?',[owner]);
    if(job.phase==='complete'&&a)return json({ok:false,error:'account_remaining'},409);
    if(job.phase==='financial_review'&&a&&(a.status!=='suspended'||a.plan!=='free'))return json({ok:false,error:'entitlement_remaining'},409);
    const remaining=await env.BUCKET.list({prefix:'champro-sync/'+owner+'/',limit:1});
    if((remaining.objects||[]).length||remaining.truncated)return json({ok:false,error:'content_remaining'},409);
   }
   return json({ok:true,phase:job.phase,readyAt:job.started_at+WAIT_MS,counts});
  }
  // Repeated erase is safe and rechecks the storage in case another platform
  // component tried to re-create a previously erased account.

  if(now<job.started_at+WAIT_MS)return json({ok:false,error:'wait_for_sessions',readyAt:job.started_at+WAIT_MS},409);
  const active=await first(db,'SELECT COUNT(*) AS n FROM sync_photo_writes WHERE account_id=? AND expires_at>?',[owner,now]);
  if(Number(active?.n||0)>0)return json({ok:false,error:'photo_writes_active'},409);
  const prefix='champro-sync/'+owner+'/';
  // Refuse any cross-account reference to the owned prefix, regardless of
  // the old or new metadata system. Do not list or modify other owners' photos.
  for(const [table,col] of [['sync_photos','object_key'],['cp_photo_objects','r2_object_key']]){
   const shared=await first(db,'SELECT COUNT(*) AS n FROM '+table+' WHERE account_id<>? AND substr('+col+',1,?)=?',[owner,prefix.length,prefix]);
   if(Number(shared?.n||0)>0)throw Error('bucket_scope_mismatch');
  }
  // The audited legacy table has one row with an undocumented key namespace.
  // Never delete an out-of-prefix object just because its metadata has this UID.
  // If that object still exists, the request stays frozen pending a separate,
  // documented ownership/retention investigation. If absent, its stale metadata
  // may be deleted along with its owning account. No key is disclosed in replies.
  const legacyKeys=await rows(db,'SELECT r2_object_key FROM cp_photo_objects WHERE account_id=?',[owner]);
  for(const row of legacyKeys){
   const k=row.r2_object_key;
   if(typeof k!=='string'||!k.length||k.length>1024)throw Error('bucket_legacy_key_review');
   if(!k.startsWith(prefix)){
    const obj=await env.BUCKET.head(k);
    if(obj!==null)throw Error('bucket_legacy_key_review');
   }
  }
  // Delete a bounded immutable prefix per call, re-list until empty. No arbitrary object keys or cross-owner scans.
  for(let round=0;round<5;round++){
   const page=await env.BUCKET.list({prefix,limit:1000});
   const keys=(page.objects||[]).map(o=>o.key);
   if(keys.some(k=>typeof k!=='string'||!k.startsWith(prefix)))throw Error('bucket_scope_mismatch');
   if(!keys.length){if(page.truncated)throw Error('bucket_listing_incomplete');break}
   await env.BUCKET.delete(keys);
  }
  const last=await env.BUCKET.list({prefix,limit:1});
  if((last.objects||[]).length||last.truncated)return json({ok:true,phase:'purging_photos',retry:true});
  // Known content only. Retain financial records for separate, verified legal handling.
  const count=await snapshot(db,owner,names);
  const paid=(count.payments||0)>0;
  const statements=CONTENT.filter(n=>names.includes(n)).map(n=>db.prepare('DELETE FROM '+n+' WHERE account_id=?').bind(owner));
  if(paid){
   // Keep only a restricted, non-usable row necessary for existing accounting FKs.
   // Do NOT mark complete until an administrator verifies retention obligations
   // and the WooCommerce/payment history handling.
   statements.push(db.prepare("UPDATE accounts SET status='suspended', plan='free',expires_at=NULL,email=?,display_name='',updated_at=CURRENT_TIMESTAMP WHERE id=? AND wp_user_id=?").bind('erased-'+v.uid+'@invalid.example',owner,Number(v.uid)));
   statements.push(db.prepare("UPDATE champro_privacy_jobs SET phase='financial_review' WHERE account_id=? AND request_ref=?").bind(owner,ref));
  }else{
   statements.push(db.prepare('DELETE FROM accounts WHERE id=? AND wp_user_id=?').bind(owner,Number(v.uid)));
   statements.push(db.prepare("UPDATE champro_privacy_jobs SET phase='complete',finished_at=? WHERE account_id=? AND request_ref=?").bind(now,owner,ref));
  }
  await db.batch(statements);
  const after=await snapshot(db,owner,names);
  if(CONTENT.some(n=>Number(after[n]||0)>0))throw Error('content_remaining');
  const a=await first(db,'SELECT status,plan FROM accounts WHERE id=?',[owner]);
  if(!paid&&a)throw Error('account_remaining');
  if(paid&&a&&(a.status!=='suspended'||a.plan!=='free'))throw Error('entitlement_remaining');
  return json({ok:true,phase:paid?'financial_review':'complete',counts:after});
 }catch(e){
  const msg=String(e?.message||'');
  return json({ok:false,error:/^(schema_|bucket_|content_|account_|entitlement_)/.test(msg)?msg:'privacy_operation_failed'},503);
 }
}

return {handlePrivacy,privacyBlocked};
})();
/**
 * ChấmPro dedicated sync Worker.
 * NEVER accepts payment/plan changes, never grades scans.
 * Only account-isolated D1 snapshots and R2 photos.
 */
const encode=new TextEncoder(),decode=new TextDecoder();
const indexReply=(o,status=200)=>new Response(JSON.stringify(o),{
 status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
function fromB64(s){
 if(!/^[A-Za-z0-9_-]+$/.test(String(s||'')))throw Error('Không hợp lệ');
 return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
}
async function auth(req,env){
 const match=/^Bearer ([A-Za-z0-9._-]{50,8192})$/.exec(req.headers.get('Authorization')||'');
 if(!match)throw Object.assign(Error('Cần xác thực tài khoản'),{status:401});
 const t=match[1].split('.');
 if(t.length!==3)throw Object.assign(Error('Phiên đồng bộ không hợp lệ'),{status:401});
 let head,claims;
 try{head=JSON.parse(decode.decode(fromB64(t[0])));claims=JSON.parse(decode.decode(fromB64(t[1])));}
 catch{throw Object.assign(Error('Phiên đồng bộ bị lỗi'),{status:401});}
 const now=Math.floor(Date.now()/1000);
 if(head.alg!=='HS256'||head.typ!=='JWT'||
   claims.iss!=='https://mrhien.com'||claims.aud!=='champro-sync'||
   claims.scope!=='sync'||!/^[1-9]\d*$/.test(String(claims.sub||''))||
   !(/^(web|cp-[0-9a-f-]{36})$/i).test(String(claims.deviceId||''))||
   !Number.isInteger(claims.iat)||claims.iat>now+60||
   !Number.isInteger(claims.exp)||claims.exp<=now||claims.exp>now+660||
   !env.CHAMPRO_SYNC_HMAC_SECRET||env.CHAMPRO_SYNC_HMAC_SECRET.length<32)
  throw Object.assign(Error('Phiên đồng bộ hết hạn hoặc sai quyền'),{status:401});
 const key=await crypto.subtle.importKey('raw',encode.encode(env.CHAMPRO_SYNC_HMAC_SECRET),
  {name:'HMAC',hash:'SHA-256'},false,['verify']);
 const good=await crypto.subtle.verify('HMAC',key,fromB64(t[2]),encode.encode(t[0]+'.'+t[1]));
 if(!good)throw Object.assign(Error('Chữ ký đồng bộ không hợp lệ'),{status:401});
 return {id:'wp:'+claims.sub,wpId:Number(claims.sub),deviceId:claims.deviceId};
}
export default {
 async fetch(req,env){
  const path=new URL(req.url).pathname,origin=req.headers.get('Origin')||'';
  const allowed=String(env.ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(origin&&!allowed.includes(origin))return indexReply({ok:false,error:'Nguồn truy cập bị chặn'},403);
  const cors={
   'Access-Control-Allow-Origin':origin||'https://champro.mrhien.com',
   'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
   'Access-Control-Allow-Headers':'Authorization,Content-Type,X-Photo-Metadata,X-Photo-Base-Sha256',
   'Access-Control-Expose-Headers':'X-Champro-Photo-Meta,X-Photo-Metadata,X-Content-Sha256',
   'Vary':'Origin','Cache-Control':'no-store'
  };
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  let res;
  try{
   if(path==='/health'&&req.method==='GET')res=indexReply({ok:true,service:'champro-sync'});
   else if(path==='/api/privacy/account-erasure')res=await handlePrivacy(req,env);
   else if(env.CHAMPRO_SYNC_ENABLED!=='1')res=indexReply({ok:false,error:'Đồng bộ chưa kích hoạt'},503);
   else if(!env.DB||!env.BUCKET||!env.CHAMPRO_SYNC_HMAC_SECRET)
    res=indexReply({ok:false,error:'Thiếu cấu hình D1/R2 hoặc khóa đồng bộ'},503);
   else if(!path.startsWith('/api/sync/'))res=indexReply({ok:false,error:'Không tìm thấy API'},404);
   else {const who=await auth(req,env);res=await privacyBlocked(env.DB,who.id)?indexReply({ok:false,error:'Tài khoản ChamPro đã yêu cầu xóa'},403):await handleSync(req,env,who,path);}
  }catch(e){res=indexReply({ok:false,error:e.status?e.message:'Lỗi máy chủ'},e.status||500);}
  for(const [k,v] of Object.entries(cors))res.headers.set(k,v);
  return res;
 }
};

