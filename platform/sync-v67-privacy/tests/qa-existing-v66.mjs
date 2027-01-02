import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import worker from '../worker-v67-privacy.js';
import {readFileSync} from 'node:fs';
const db=new DatabaseSync(':memory:');
db.exec(`
CREATE TABLE accounts(id TEXT PRIMARY KEY,status TEXT,wp_user_id INTEGER,email TEXT,display_name TEXT,plan TEXT,expires_at TEXT);
CREATE TABLE sync_classes(account_id TEXT,kind TEXT,record_id TEXT,revision INTEGER,payload_json TEXT);
CREATE TABLE sync_records(account_id TEXT,kind TEXT,record_id TEXT,revision INTEGER,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,deleted_at TEXT,PRIMARY KEY(account_id,kind,record_id));
CREATE TABLE sync_photos(account_id TEXT,result_id TEXT,object_key TEXT,sha256 TEXT,metadata_json TEXT,byte_size INTEGER,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(account_id,result_id));
CREATE TABLE sync_exam_purges(account_id TEXT,exam_id TEXT,PRIMARY KEY(account_id,exam_id));
CREATE TABLE sync_photo_writes(account_id TEXT,result_id TEXT,token TEXT,expires_at INTEGER,PRIMARY KEY(account_id,result_id));
CREATE TABLE cp_devices(account_id TEXT,device_id TEXT,label TEXT,created_at TEXT,last_seen_at TEXT);
CREATE TABLE cp_photo_objects(account_id TEXT,result_id TEXT,r2_object_key TEXT,mime_type TEXT,size_bytes INTEGER,sha256 TEXT,created_at TEXT,deleted_at TEXT);
CREATE TABLE cp_records(account_id TEXT,record_type TEXT,record_id TEXT,revision INTEGER,payload_json TEXT,updated_at TEXT,deleted_at TEXT);
CREATE TABLE cp_sync_receipts(account_id TEXT,device_id TEXT,operation_id TEXT,created_at TEXT);
CREATE TABLE usage_events(account_id TEXT);
CREATE TABLE bonus_credits(account_id TEXT);
CREATE TABLE admin_audit(account_id TEXT);
INSERT INTO accounts(id,status) VALUES ('wp:101','active'),('wp:102','active');`);
db.exec(readFileSync(new URL('../source/0007_privacy_jobs.sql',import.meta.url),'utf8'));
function prep(sql,p=[]){return {sql,p,bind(...params){return prep(sql,params)},async first(){return db.prepare(sql).get(...p)||null},async all(){return {results:db.prepare(sql).all(...p)}},async run(){return {meta:{changes:Number(db.prepare(sql).run(...p).changes)}}}}}
const DB={prepare:prep,async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>({meta:{changes:Number(db.prepare(s.sql).run(...s.p).changes)}}));db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
const objects=new Map();let failDelete=false;
const BUCKET={async put(k,b){objects.set(k,b)},async get(k){return objects.has(k)?{body:objects.get(k)}:null},async list({prefix,limit}){const keys=[...objects.keys()].filter(k=>k.startsWith(prefix));return {objects:keys.slice(0,limit).map(key=>({key})),truncated:keys.length>limit}},async delete(keys){if(failDelete)throw Error('Transient R2 error');for(const k of Array.isArray(keys)?keys:[keys])objects.delete(k)}};
const secret='synthetic-local-only-test-hmac-key-12345678901234567890';
const env={DB,BUCKET,CHAMPRO_SYNC_ENABLED:'1',CHAMPRO_SYNC_QA_ONLY:'1',CHAMPRO_SYNC_QA_WP_IDS:'101,102',ALLOWED_ORIGINS:'https://champro.mrhien.com',CHAMPRO_SYNC_HMAC_SECRET:secret};
function token(id,deviceId){const n=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),s=enc({alg:'HS256',typ:'JWT'})+'.'+enc({iss:'https://mrhien.com',aud:'champro-sync',scope:'sync',sub:String(id),deviceId,iat:n,exp:n+600});return s+'.'+createHmac('sha256',secret).update(s).digest('base64url')}
const web=token(101,'web'),phone=token(101,'cp-11111111-1111-4111-8111-111111111111'),other=token(102,'web');
async function call(path,t,method='GET',body,expected=200,headers={}){const res=await worker.fetch(new Request('https://qa.invalid'+path,{method,headers:{...(t?{Authorization:'Bearer '+t}:{}),...headers},body:body===undefined?undefined:body instanceof Uint8Array?body:JSON.stringify(body)}),env);assert.equal(res.status,expected,path+' '+await res.clone().text());return res}
const data=async(...args)=>(await call(...args)).json();
const rec=(t,kind,id,payload,rev=0,expected=200)=>data('/api/sync/records',t,'POST',{kind,id,payload,baseRevision:rev,deleted:false},expected);
const fetchRows=async t=>Object.fromEntries((await data('/api/sync/records?photos=1',t)).records.map(r=>[r.id,r]));
const result=(id,examId='e1')=>({id,examId,sbd:'1001',studentName:'Synthetic',score:1});
const pic=(t,id,n,base='')=>data('/api/sync/photo?resultId='+id,t,'POST',new Uint8Array([255,216,n,255,217]),200,{'content-type':'image/jpeg','x-photo-base-sha256':base,'x-photo-metadata':btoa(JSON.stringify({markers:[[0,0],[1,0],[1,1],[0,1]],form:'three',digits:3,examId:'e1'}))});
const del=(t,id,examId='e1',expected=200)=>data('/api/sync/delete-result',t,'POST',{resultId:id,examId,confirm:'delete-result'},expected);
await del(null,'a','e1',401);
for(const t of [web,other]){await rec(t,'exam','e1',{id:'e1',name:'test'});await rec(t,'result','a',result('a'));await pic(t,'a',1);}
await rec(web,'result','ab',result('ab'));await pic(web,'ab',3);
await rec(web,'result','b',result('b'));await pic(web,'b',4);
await pic(phone,'a',2,(await fetchRows(web)).a.photoSha256);
await del(web,'a','wrong-exam',409);assert.equal((await fetchRows(web)).a.deletedAt,null);
const first=await del(web,'a');assert.equal(first.complete,true);
let rows=await fetchRows(phone);assert.deepEqual(rows.a.payload,{examId:'e1',purged:true});assert(rows.a.deletedAt);assert.equal(rows.ab.deletedAt,null);assert.equal(rows.e1.deletedAt,null);assert.equal((await fetchRows(other)).a.deletedAt,null);
assert(![...objects.keys()].some(k=>k.startsWith('champro-sync/wp:101/photos/a/')));assert([...objects.keys()].some(k=>k.startsWith('champro-sync/wp:101/photos/ab/')));assert([...objects.keys()].some(k=>k.startsWith('champro-sync/wp:102/photos/a/')));
await rec(phone,'result','a',result('a'),rows.a.revision,409);await call('/api/sync/photo?resultId=a',phone,'GET',undefined,409);
await del(web,'a');assert.equal((await fetchRows(phone)).a.revision,rows.a.revision);
await del(web,'not-yet-uploaded');await rec(phone,'result','not-yet-uploaded',result('not-yet-uploaded'),0,409);
db.prepare('INSERT INTO sync_photo_writes VALUES(?,?,?,?)').run('wp:101','b','lease',Date.now()+300000);
assert.equal((await del(web,'b')).complete,false);assert((await fetchRows(phone)).b.deletedAt);assert([...objects.keys()].some(k=>k.includes('/b/')));
db.prepare('DELETE FROM sync_photo_writes WHERE account_id=? AND result_id=?').run('wp:101','b');
failDelete=true;await data('/api/sync/status?summary=1',web);assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_exam_purges').get().n,1);
failDelete=false;const summary=await data('/api/sync/status?summary=1',phone);assert.equal(summary.purgesPending,0);assert.equal(summary.resultDelete,true);assert(![...objects.keys()].some(k=>k.includes('/b/')));
await data('/api/sync/delete-exam',web,'POST',{examId:'e1',confirm:'delete-exam'});rows=await fetchRows(phone);assert(rows.e1.deletedAt&&rows.ab.deletedAt);assert.equal((await fetchRows(other)).e1.deletedAt,null);
console.log('PASS exact Worker: single result, duplicate student, other account, photos, retries, stale upload, existing exam cascade');

