import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {handlePrivacy,privacyBlocked} from '../source/privacy-erase.js';
import worker from '../worker-v67-privacy.js';
const secret='test-only-secret-'+('x'.repeat(48)),now=Date.now();
const ids=['wp:17','wp:18','wp:19'];
const refs=['41c7e5bf-3330-4ff1-8411-4b30712cbdb1','41c7e5bf-3330-4ff1-8411-4b30712cbdb2','41c7e5bf-3330-4ff1-8411-4b30712cbdb3'];
const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
sql.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,wp_user_id INTEGER UNIQUE,email TEXT UNIQUE,display_name TEXT,plan TEXT,status TEXT,expires_at TEXT,updated_at TEXT);
CREATE TABLE payments(order_id INTEGER PRIMARY KEY,account_id TEXT REFERENCES accounts(id),wp_user_id INTEGER,amount_vnd INTEGER);
CREATE TABLE sync_records(account_id TEXT REFERENCES accounts(id),record_id TEXT,payload_json TEXT);
CREATE TABLE sync_classes(account_id TEXT REFERENCES accounts(id),record_id TEXT,payload_json TEXT);
CREATE TABLE sync_photos(account_id TEXT REFERENCES accounts(id),result_id TEXT,object_key TEXT);
CREATE TABLE sync_photo_writes(account_id TEXT REFERENCES accounts(id),result_id TEXT,expires_at INTEGER);
CREATE TABLE sync_exam_purges(account_id TEXT REFERENCES accounts(id),exam_id TEXT);
CREATE TABLE usage_events(account_id TEXT REFERENCES accounts(id),request_id TEXT);
CREATE TABLE bonus_credits(account_id TEXT REFERENCES accounts(id),id TEXT);
CREATE TABLE admin_audit(account_id TEXT,details TEXT);
CREATE TABLE cp_devices(account_id TEXT REFERENCES accounts(id),device_id TEXT,label TEXT,created_at TEXT,last_seen_at TEXT);
CREATE TABLE cp_photo_objects(account_id TEXT REFERENCES accounts(id),result_id TEXT,r2_object_key TEXT,mime_type TEXT,size_bytes INTEGER,sha256 TEXT,created_at TEXT,deleted_at TEXT);
CREATE TABLE cp_records(account_id TEXT REFERENCES accounts(id),record_type TEXT,record_id TEXT,revision INTEGER,payload_json TEXT,updated_at TEXT,deleted_at TEXT);
CREATE TABLE cp_sync_receipts(account_id TEXT,device_id TEXT,operation_id TEXT,created_at TEXT);`);
sql.exec(readFileSync(new URL('../source/0007_privacy_jobs.sql',import.meta.url),'utf8'));
class Statement {
 constructor(q,args=[]){this.q=q;this.args=args;}
 bind(...args){return new Statement(this.q,args);}
 async all(){return {results:sql.prepare(this.q).all(...this.args)};}
 async first(){return sql.prepare(this.q).get(...this.args)||null;}
 async run(){const result=sql.prepare(this.q).run(...this.args);return {success:true,meta:{changes:result.changes}};}
}
const DB={prepare:q=>new Statement(q),async batch(ss){sql.exec('BEGIN');try{const out=[];for(const s of ss)out.push(await s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}};
const objects=new Map(),deleted=[];let sabotage=false;
const BUCKET={async head(key){return objects.has(key)?{key}:null},async list({prefix,limit}){let keys=[...objects.keys()].filter(k=>k.startsWith(prefix));if(sabotage)keys=[ids[1]+'/bad'];return {objects:keys.slice(0,limit).map(key=>({key})),truncated:keys.length>limit}},async delete(keys){for(const k of keys){deleted.push(k);objects.delete(k)}}};
const env={DB,BUCKET,CHAMPRO_SYNC_HMAC_SECRET:secret,CHAMPRO_PRIVACY_ERASE_ENABLED:'1',CHAMPRO_SYNC_ENABLED:'1',ALLOWED_ORIGINS:'https://champro.mrhien.com'};
for(const [i,owner] of ids.entries()){
 sql.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?)').run(owner,17+i,`dummy${i}@example.invalid`,'DEMO','lifetime','active','2028-01-01','');
 for(const name of ['sync_records','sync_classes'])sql.prepare('INSERT INTO '+name+' VALUES(?,?,?)').run(owner,'r1','{"demo":true}');
 sql.prepare('INSERT INTO sync_photos VALUES(?,?,?)').run(owner,'r1','champro-sync/'+owner+'/photos/r1/x.jpg');
 sql.prepare('INSERT INTO sync_photo_writes VALUES(?,?,?)').run(owner,'r1',now-1);
 for(const name of ['sync_exam_purges','usage_events','bonus_credits','admin_audit'])sql.prepare('INSERT INTO '+name+' VALUES(?,?)').run(owner,'r1');
 for(let j=0;j<3;j++)objects.set('champro-sync/'+owner+'/photos/r1/'+j+'.jpg','fixture');
}
sql.prepare('INSERT INTO payments VALUES(?,?,?,?)').run(99,ids[2],19,299000);
for(const owner of ids){
 sql.prepare('INSERT INTO cp_devices VALUES(?,?,?,?,?)').run(owner,'phone','demo','','');
 sql.prepare('INSERT INTO cp_records VALUES(?,?,?,?,?,?,?)').run(owner,'result','legacy',1,'{}','',null);
 sql.prepare('INSERT INTO cp_sync_receipts VALUES(?,?,?,?)').run(owner,'phone','op','');
 sql.prepare('INSERT INTO cp_photo_objects VALUES(?,?,?,?,?,?,?,?)').run(owner,'legacy','champro-sync/'+owner+'/photos/r1/0.jpg','image/jpeg',1,'test','',null);
}
// Simulate an old undocumented namespace and require independent verification.
sql.prepare('UPDATE cp_photo_objects SET r2_object_key=? WHERE account_id=?').run('undocumented/legacy-photo.jpg',ids[1]);
objects.set('undocumented/legacy-photo.jpg','old fixture');
objects.set('champro-sync/wp:170/photos/r1/x.jpg','different account');
const make=(action,uid,requestId,when=now,signature=true)=>{
 const raw=JSON.stringify({action,iat:Math.floor(when/1000),requestId,uid:String(uid)});
 const sign=createHmac('sha256',secret).update('champro-privacy-erase-v1\n'+raw).digest('hex');
 return new Request('https://example.invalid/api/privacy/account-erasure',{method:'POST',headers:{'X-ChamPro-Privacy-Signature':signature?sign:'f'.repeat(64)},body:raw});
};
async function call(action,uid,ref,when=now,signature=true){
 const r=await handlePrivacy(make(action,uid,ref,when,signature),env,when);
 return {status:r.status,...await r.json()};
}
const count=(name,owner)=>sql.prepare('SELECT count(*) AS c FROM '+name+' WHERE account_id=?').get(owner).c;
const noFlag={...env};delete noFlag.CHAMPRO_PRIVACY_ERASE_ENABLED;
let feature=await worker.fetch(make('status',17,refs[0],now),noFlag);
assert.equal((await feature.json()).error,'privacy_disabled');
sql.exec("INSERT INTO champro_privacy_settings(name,enabled) VALUES('account_erasure_qa:wp:17',1)");
feature=await worker.fetch(make('status',17,refs[0],now),noFlag);
assert.equal((await feature.json()).error,'start_required');
feature=await worker.fetch(make('status',18,refs[1],now),noFlag);
assert.equal((await feature.json()).error,'privacy_disabled');
sql.exec("DELETE FROM champro_privacy_settings WHERE name='account_erasure_qa:wp:17'");
sql.exec("UPDATE champro_privacy_settings SET enabled=1 WHERE name='account_erasure'");
feature=await worker.fetch(make('status',17,refs[0],now),noFlag);
assert.equal((await feature.json()).error,'start_required');
assert.equal((await call('start',17,refs[0],now,false)).status,401);
assert.equal((await call('erase',17,refs[0])).error,'start_required');
sql.prepare('UPDATE sync_photo_writes SET expires_at=? WHERE account_id=?').run(now+22*60*1000,ids[0]);
assert.equal((await call('start',17,refs[0])).phase,'frozen');
assert.equal(await privacyBlocked(DB,ids[0]),true);
assert.equal(await privacyBlocked(DB,ids[1]),false);
assert.equal(sql.prepare('SELECT status FROM accounts WHERE id=?').get(ids[0]).status,'suspended');
assert.throws(()=>sql.prepare("UPDATE accounts SET status='active',plan='lifetime' WHERE id=?").run(ids[0]),/champro_account_erased/);
assert.throws(()=>sql.prepare("INSERT INTO sync_records VALUES(?,?,?)").run(ids[0],'bad','{}'),/champro_account_erased/);
assert.throws(()=>sql.prepare("UPDATE sync_records SET payload_json='{}' WHERE account_id=?").run(ids[0]),/champro_account_erased/);

assert.equal((await call('start',18,refs[0])).error,'request_conflict');
assert.equal((await call('erase',17,refs[0])).error,'wait_for_sessions');
assert.equal(count('sync_records',ids[0]),1);
const later=now+21*60*1000;
// The pre-freeze writer still has a lease. No stale writer may extend it after freeze.
assert.equal((await call('erase',17,refs[0],later)).error,'photo_writes_active');
assert.throws(()=>sql.prepare('UPDATE sync_photo_writes SET expires_at=? WHERE account_id=?').run(now,ids[0]),/champro_account_erased/);
sql.prepare('DELETE FROM sync_photo_writes WHERE account_id=?').run(ids[0]);
sabotage=true;
assert.equal((await call('erase',17,refs[0],later)).error,'bucket_scope_mismatch');
assert.equal(deleted.length,0);sabotage=false;
sql.exec('CREATE TABLE future_user_data(account_id TEXT)');
assert.equal((await call('erase',17,refs[0],later)).error,'schema_review:future_user_data');
sql.exec('DROP TABLE future_user_data');
assert.equal((await call('erase',17,refs[0],later)).phase,'complete');
assert.equal(sql.prepare('SELECT count(*) AS c FROM accounts WHERE id=?').get(ids[0]).c,0);
assert.throws(()=>sql.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?)').run(ids[0],17,'test@invalid.example','X','free','active',null,''),/champro_account_erased/);
assert.equal((await call('erase',17,refs[0],later)).phase,'complete');
for(const name of ['cp_devices','cp_records','cp_photo_objects','cp_sync_receipts']){
 assert.equal(count(name,ids[0]),0);
 assert.equal(count(name,ids[1]),1);
}
assert.throws(()=>sql.prepare("INSERT INTO cp_records VALUES(?,?,?,?,?,?,?)").run(ids[0],'result','stale',1,'{}','',null),/champro_account_erased/);
assert.throws(()=>sql.prepare("INSERT INTO bonus_credits VALUES(?,?)").run(ids[0],'stale'),/champro_account_erased/);
assert.equal(count('sync_records',ids[0]),0);
assert.equal(count('sync_records',ids[1]),1);
assert.equal(count('sync_photos',ids[1]),1);
assert.equal(count('bonus_credits',ids[1]),1);
assert.equal(objects.get('champro-sync/wp:170/photos/r1/x.jpg'),'different account');
assert.equal(deleted.length,3);
assert.equal(await privacyBlocked(DB,ids[0]),true);
const base64url=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwtHeader=base64url({alg:'HS256',typ:'JWT'}),iat=Math.floor(Date.now()/1000),jwtBody=base64url({iss:'https://mrhien.com',aud:'champro-sync',scope:'sync',sub:'17',deviceId:'web',iat,exp:iat+600});
const token=jwtHeader+'.'+jwtBody+'.'+createHmac('sha256',secret).update(jwtHeader+'.'+jwtBody).digest('base64url');
const denied=await worker.fetch(new Request('https://example.invalid/api/sync/status',{headers:{Authorization:'Bearer '+token}}),env);
assert.equal(denied.status,403);
// An out-of-prefix object remains untouched and its request is not marked complete.
assert.equal((await call('start',18,refs[1])).phase,'frozen');
assert.equal((await call('erase',18,refs[1],later)).error,'bucket_legacy_key_review');
assert.equal(objects.has('undocumented/legacy-photo.jpg'),true);
assert.equal(count('cp_photo_objects',ids[1]),1);
assert.equal((await call('status',18,refs[1],later)).phase,'frozen');
// Only in this synthetic test: independent ownership remediation established the object is absent.
objects.delete('undocumented/legacy-photo.jpg');
assert.equal((await call('erase',18,refs[1],later)).phase,'complete');
assert.equal(count('cp_photo_objects',ids[1]),0);
assert.equal((await call('start',19,refs[2])).phase,'frozen');
const financial=await call('erase',19,refs[2],later);
assert.equal(financial.phase,'financial_review');
assert.equal(count('sync_records',ids[2]),0);
assert.equal(count('payments',ids[2]),1);
assert.equal(sql.prepare('SELECT email FROM accounts WHERE id=?').get(ids[2]).email,'erased-19@invalid.example');
assert.equal((await call('status',19,refs[2],later)).phase,'financial_review');
console.log('PASS: auth, request binding, freeze, session wait, active writer protection, schema drift, R2 prefix, cross-account isolation, idempotence, sync denial, financial hold, four legacy tables, manual hold for undocumented photo key.');
