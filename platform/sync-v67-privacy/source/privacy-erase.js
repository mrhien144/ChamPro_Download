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
export async function privacyBlocked(db,owner){
 // Fail closed if migration is missing. Rollout must apply additive migration first.
 return Boolean(await first(db,'SELECT account_id FROM champro_privacy_jobs WHERE account_id=?',[owner]));
}
export async function handlePrivacy(req,env,now=Date.now()){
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
