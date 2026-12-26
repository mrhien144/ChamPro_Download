/** Exact candidate Worker, actual D1 and R2 via official management API.
 * Every mutation scoped ONLY to freshly generated synthetic accounts.
 */
import assert from 'node:assert/strict';
import {createHmac,createHash,randomBytes,randomUUID} from 'node:crypto';
import worker from './worker-v65.js';
const TOKEN=process.env.CLOUDFLARE_API_TOKEN, API='https://api.cloudflare.com/client/v4';
const DBID='e4dc2b7c-8737-4dc2-8c6c-b34ffdd6de6c', BUCKET='champro-photos-staging';
assert(TOKEN,'Missing authorized token');
async function req(path,method='GET',body,ctype='application/json',allow404=false){
 const res=await fetch(API+path,{method,headers:{Authorization:'Bearer '+TOKEN,Accept:'application/json',...(body!==undefined?{'Content-Type':ctype}:{})},body:body===undefined?undefined:ctype==='application/json'?JSON.stringify(body):body,signal:AbortSignal.timeout(30000)});
 if(allow404&&res.status===404)return null;
 if(!res.ok)throw Object.assign(Error('Management API '+method+' HTTP '+res.status),{status:res.status});
 return res;
}
async function envelope(...args){const j=await (await req(...args)).json();assert(j.success,'Management API failed');return j}
const matches=[];
for(const a of (await envelope('/accounts?per_page=50')).result){if(!/^[a-f0-9]{32}$/.test(a.id))continue;const base='/accounts/'+a.id;try{if((await envelope(base+'/d1/database/'+DBID)).result.name==='champro-platform-staging')matches.push(base);}catch{}}
assert.equal(matches.length,1,'Exact account not unique');const base=matches[0],dbPath=base+'/d1/database/'+DBID+'/query',r2Path=base+'/r2/buckets/'+BUCKET+'/objects';
const config=(await envelope(base+'/workers/scripts/champro-sync-staging/settings')).result;
const bindings=Object.fromEntries(config.bindings.map(b=>[b.name,b]));
assert.equal(bindings.DB.id??bindings.DB.database_id,DBID);assert.equal(bindings.BUCKET.bucket_name,BUCKET);
const nonce=randomUUID().replaceAll('-','');
const ids=[String(8000000000000000+Number(BigInt('0x'+randomBytes(5).toString('hex'))%1000000000000n)),String(8001000000000000+Number(BigInt('0x'+randomBytes(5).toString('hex'))%1000000000000n))];
const owners=ids.map(id=>'wp:'+id), emails=ids.map(id=>'qa-purge-'+nonce+'-'+id+'@example.invalid');
const id='qa-exam-'+nonce,rid='qa-result-'+nonce,keep='qa-exam-keep-'+nonce,krid='qa-result-keep-'+nonce;
const prefixes=owners.map(x=>'champro-sync/'+x+'/photos/');
const inserted=[],objects=new Set();
async function query(sql,params=[]){const a=(await envelope(dbPath,'POST',{sql,params})).result;assert(a.length===1&&a[0].success);return a[0]}
function ensureScoped(sql,params){if(sql.startsWith('SELECT name FROM sqlite_master'))return;assert(params.some(x=>owners.includes(x)),'Refusing non-synthetic query');}
function prepared(sql,params=[]){return {sql,params,bind(...p){return prepared(sql,p)},async first(){ensureScoped(sql,params);return (await query(sql,params)).results?.[0]??null},async all(){ensureScoped(sql,params);return query(sql,params)},async run(){ensureScoped(sql,params);return query(sql,params)}}}
const DB={prepare:prepared,async batch(stmts){const batch=stmts.map(({sql,params})=>{ensureScoped(sql,params);return {sql,params}});const a=(await envelope(dbPath,'POST',{batch})).result;assert(a.length===batch.length&&a.every(x=>x.success),'Batch failed');return a}};
function checkedKey(k){assert(prefixes.some(p=>k.startsWith(p))&&k.includes(nonce)&&/^[a-zA-Z0-9_:/.-]+$/.test(k),'Refusing non-synthetic object');return r2Path+'/'+encodeURIComponent(k)}
const R2={async put(k,b){const p=checkedKey(k);objects.add(k);await req(p,'PUT',b,'image/jpeg')},async get(k){const p=checkedKey(k),r=await req(p,'GET',undefined,'application/json',true);return r?{body:r.body}:null},async list({prefix,cursor,limit}){assert(prefixes.includes(prefix));const params=new URLSearchParams({prefix,per_page:String(limit)});if(cursor)params.set('cursor',cursor);const j=await envelope(r2Path+'?'+params);for(const o of j.result)checkedKey(o.key);return {objects:j.result,truncated:!!j.result_info?.is_truncated,cursor:j.result_info?.cursor}},async delete(keys){for(const k of Array.isArray(keys)?keys:[keys]){const response=await req(checkedKey(k),'DELETE',undefined,'application/json',true);if(response){const t=await response.text();if(t){const j=JSON.parse(t);assert(j.success,'R2 delete rejected');}}objects.delete(k)}}};
// Recover ONLY accounts created by the previous failed synthetic QA run.
// Verify email/uid/label and every record ID before cleanup. No real records.
const previous=(await query("SELECT id,wp_user_id,email FROM accounts WHERE display_name='Synthetic QA purge' AND email LIKE 'qa-purge-%@example.invalid' LIMIT 11")).results;
assert(previous.length<=10,'Unexpected synthetic QA count');
let liveR2=true;
try{await R2.list({prefix:prefixes[0],limit:1});console.log('PASS isolated R2 list permission');}
catch(e){if(![401,403].includes(e.status))throw e;liveR2=false;console.log('R2 management token cannot list objects; use in-memory R2 for candidate runtime exercise. Live R2 binding already verified separately.');}
for(const a of previous){
 const m=/^qa-purge-([a-f0-9]{32})-(8[0-9]{15})@example\.invalid$/.exec(a.email);
 assert(m&&a.id==='wp:'+m[2]&&String(a.wp_user_id)===m[2]&&Number(m[2])>=8000000000000000&&Number(m[2])<8002000000000000,'Synthetic recovery proof failed');
 const n=m[1],knownIds=new Set(['qa-exam-'+n,'qa-exam-keep-'+n,'qa-result-'+n,'qa-result-keep-'+n,'qa-offline-'+n]);
 const records=(await query('SELECT kind,record_id FROM sync_records WHERE account_id=?',[a.id])).results;
 assert(records.every(r=>['exam','result'].includes(r.kind)&&knownIds.has(r.record_id)),'Unexpected synthetic record; stop');
 const photos=(await query('SELECT result_id,object_key FROM sync_photos WHERE account_id=?',[a.id])).results;
 const prefix='champro-sync/'+a.id+'/photos/';
 assert(photos.every(r=>knownIds.has(r.result_id)&&r.object_key.startsWith(prefix)&&r.object_key.includes(n)),'Unexpected synthetic photo; stop');
 if(liveR2){
  const q=new URLSearchParams({prefix,per_page:'1000'});const page=await envelope(r2Path+'?'+q);
  assert(!page.result_info?.is_truncated&&page.result.every(o=>o.key.startsWith(prefix)&&knownIds.has(o.key.slice(prefix.length).split('/')[0])),'Unexpected synthetic R2 key; stop');
  for(const o of page.result)await req(r2Path+'/'+encodeURIComponent(o.key),'DELETE',undefined,'application/json',true);
  assert.equal((await envelope(r2Path+'?'+q)).result.length,0,'Synthetic object cleanup incomplete');
 }else{
  // With no R2 read permission, never attempt access via a different identity.
  // No actual image metadata means no acknowledged uploads; previous test may
  // have failed before R2 writes. If metadata exists, require explicit R2 access.
  assert.equal(photos.length,0,'Previous synthetic R2 uploads need an authorized cleanup');
 }
 for(const t of ['sync_photos','sync_photo_writes','sync_exam_purges','sync_records','sync_classes'])await query('DELETE FROM '+t+' WHERE account_id=?',[a.id]);
 await query('DELETE FROM accounts WHERE id=? AND email=?',[a.id,a.email]);
}
console.log('PASS previous synthetic account recovery; count='+previous.length);
const mem=new Map();
let runtimeR2=R2;
if(!liveR2) runtimeR2={async put(k,b){checkedKey(k);mem.set(k,b);objects.add(k)},async get(k){checkedKey(k);return mem.has(k)?{body:mem.get(k)}:null},async list({prefix,limit}){assert(prefixes.includes(prefix));const items=[...mem.keys()].filter(k=>k.startsWith(prefix));assert(items.length<=limit);return {objects:items.map(key=>({key})),truncated:false}},async delete(keys){for(const k of Array.isArray(keys)?keys:[keys]){checkedKey(k);mem.delete(k);objects.delete(k)}}};
const secret=randomBytes(48).toString('hex');
const env={DB,BUCKET:runtimeR2,CHAMPRO_SYNC_ENABLED:'1',CHAMPRO_SYNC_QA_ONLY:'1',CHAMPRO_SYNC_QA_WP_IDS:ids.join(','),ALLOWED_ORIGINS:'https://champro.mrhien.com',CHAMPRO_SYNC_HMAC_SECRET:secret};
function jwt(i,device='web'){const n=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),s=enc({alg:'HS256',typ:'JWT'})+'.'+enc({iss:'https://mrhien.com',aud:'champro-sync',scope:'sync',sub:ids[i],deviceId:device,iat:n,exp:n+600});return s+'.'+createHmac('sha256',secret).update(s).digest('base64url')}
async function call(path,auth,method='GET',body,expected=200,headers={}){const r=await worker.fetch(new Request('https://qa.invalid'+path,{method,headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...headers},body:body===undefined?undefined:body instanceof Uint8Array?body:JSON.stringify(body)}),env);assert.equal(r.status,expected,'Candidate route '+path.split('?')[0]);return r}
async function data(...args){return (await call(...args)).json()}
const web=jwt(0),phone=jwt(0,'cp-'+randomUUID()),other=jwt(1);
const exam=(x,name)=>({id:x,name,gradeClass:'SYNTHETIC',subject:'Hóa',form:'three',digits:3,counts:{I:1,II:0,III:0},rules:{I:10,II:[0,0,0,0,0],III:0},keys:{101:{I:['A'],II:[],III:[]}}});
const result=(x,e)=>({id:x,examId:e,sbd:'0001',examCode:'101',score:10,studentName:'SYNTHETIC',answers:{I:['A'],II:[],III:[]}});
const rec=(auth,kind,id,payload,rev=0,expected=200)=>data('/api/sync/records',auth,'POST',{kind,id,payload,baseRevision:rev,deleted:false},expected);
const getRecords=async auth=>Object.fromEntries((await data('/api/sync/records?photos=1',auth)).records.map(r=>[r.id,r]));
const image=(auth,resultId,examId,n,base='')=>data('/api/sync/photo?resultId='+resultId,auth,'POST',new Uint8Array([255,216,n,255,217]),200,{'Content-Type':'image/jpeg','X-Photo-Base-Sha256':base,'X-Photo-Metadata':btoa(JSON.stringify({markers:[[0,0],[1,0],[1,1],[0,1]],form:'three',digits:3,examId}))});
let failure;
try{
 for(let i=0;i<2;i++){
  assert.equal((await query('SELECT id FROM accounts WHERE id=? OR wp_user_id=?',[owners[i],Number(ids[i])])).results.length,0,'Synthetic ID collision');
  inserted.push(i);
  await query("INSERT INTO accounts(id,wp_user_id,email,display_name,plan,status) VALUES(?,?,?,'Synthetic QA purge','free','active')",[owners[i],Number(ids[i]),emails[i]]);
 }
 await call('/api/sync/delete-exam',null,'POST',{examId:id,confirm:'delete-exam'},401);
 for(const token of [web,other]){await rec(token,'exam',id,exam(id,'Synthetic Hóa'));await rec(token,'result',rid,result(rid,id));await image(token,rid,id,1)}
 await rec(web,'exam',keep,exam(keep,'Synthetic Sinh'));await rec(web,'result',krid,result(krid,keep));await image(web,krid,keep,3);
 const old=(await getRecords(web))[rid].photoSha256;await image(phone,rid,id,2,old);
 const before=await runtimeR2.list({prefix:prefixes[0],limit:1000});assert.equal(before.objects.length,3);
 const ans=await data('/api/sync/delete-exam',web,'POST',{examId:id,confirm:'delete-exam'});assert.equal(ans.complete,true);
 const rows=await getRecords(phone);assert(rows[id].deletedAt&&rows[rid].deletedAt);assert.deepEqual(rows[id].payload,{purged:true});assert.deepEqual(rows[rid].payload,{examId:id,purged:true});assert.equal(rows[keep].deletedAt,null);assert.equal(rows[krid].payload.score,10);
 assert.equal((await getRecords(other))[id].deletedAt,null);
 const files=await runtimeR2.list({prefix:prefixes[0],limit:1000});assert.equal(files.objects.length,1);assert(files.objects[0].key.includes('/'+krid+'/'));assert.equal((await runtimeR2.list({prefix:prefixes[1],limit:1000})).objects.length,1);
 assert.equal((await query('SELECT COUNT(*) AS n FROM sync_photos WHERE account_id=? AND result_id=?',[owners[0],rid])).results[0].n,0);
 await rec(phone,'exam',id,exam(id,'Stale'),rows[id].revision,409);
 await rec(phone,'result','qa-offline-'+nonce,result('qa-offline-'+nonce,id),0,409);
 await call('/api/sync/photo?resultId='+rid,phone,'GET',undefined,409);
 const repeat=await data('/api/sync/delete-exam',web,'POST',{examId:id,confirm:'delete-exam'});assert.equal(repeat.complete,true);
 assert.equal((await getRecords(phone))[id].revision,rows[id].revision);
 console.log('PASS actual D1 and '+(liveR2?'actual R2':'simulated R2')+': isolated accounts, confirmed cascade, all photo versions, stale writes denied, web/phone, unrelated exam preserved.');
}catch(e){failure=e;console.log('Candidate QA failed: '+String(e.message).slice(0,200));}
finally{
 let cleanupError=null;
 for(const k of [...objects])try{await runtimeR2.delete(k)}catch(e){cleanupError=e;console.log("Synthetic QA cleanup error: "+String(e.message).slice(0,200))}
 for(const i of inserted)try{
  const leftover=await runtimeR2.list({prefix:prefixes[i],limit:1000});assert(!leftover.truncated);for(const x of leftover.objects)await runtimeR2.delete(x.key);assert.equal((await runtimeR2.list({prefix:prefixes[i],limit:1000})).objects.length,0);
  const proof=(await query('SELECT id FROM accounts WHERE id=? AND email=?',[owners[i],emails[i]])).results;
  if(proof.length===0){assert.equal((await query('SELECT id FROM accounts WHERE id=?',[owners[i]])).results.length,0,'Synthetic cleanup owner proof failed');continue;}
  assert.equal(proof.length,1,'Synthetic cleanup owner proof failed');
  for(const t of ['sync_photos','sync_photo_writes','sync_exam_purges','sync_records','sync_classes'])await query('DELETE FROM '+t+' WHERE account_id=?',[owners[i]]);
  await query('DELETE FROM accounts WHERE id=? AND email=?',[owners[i],emails[i]]);
  assert.equal((await query('SELECT id FROM accounts WHERE id=?',[owners[i]])).results.length,0);
 }catch(e){cleanupError=e;console.log("Synthetic QA cleanup error: "+String(e.message).slice(0,200))}
 if(cleanupError)throw Error('Synthetic cleanup failed; stop deployment.');
 console.log('PASS isolated synthetic accounts and test objects cleaned.');
}
if(failure)throw failure;
