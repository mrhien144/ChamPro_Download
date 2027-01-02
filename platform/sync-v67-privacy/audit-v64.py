"""Read-only, target-locked Cloudflare preflight. Never logs response bodies, credentials or student data."""
import os, json, urllib.request, urllib.error, hashlib, email, email.policy
BASE='https://api.cloudflare.com/client/v4'
NAME='champro-sync-staging'
DB='e4dc2b7c-8737-4dc2-8c6c-b34ffdd6de6c'
BUCKET='champro-photos-staging'
TOKEN=os.environ.get('CLOUDFLARE_API_TOKEN','')
if not TOKEN: raise SystemExit('BLOCKED: deployment environment Cloudflare credential is unavailable.')
def request(path,method='GET',data=None):
    url=BASE+path
    body=json.dumps(data).encode() if data is not None else None
    req=urllib.request.Request(url,data=body,method=method,headers={'Authorization':'Bearer '+TOKEN,'Accept':'application/json',**({'Content-Type':'application/json'} if body else {})})
    try:
        with urllib.request.urlopen(req,timeout=45) as r:return r.headers,r.read()
    except urllib.error.HTTPError as e:raise RuntimeError(f'Cloudflare HTTP {e.code} for {method} {path.split("/")[-1]}') from None
def obj(path,method='GET',data=None):
    _,raw=request(path,method,data)
    j=json.loads(raw)
    if not j.get('success'):raise RuntimeError('Cloudflare rejected '+path.split('/')[-1])
    return j.get('result')
accounts=obj('/accounts?per_page=50')
candidates=[]
for row in accounts:
    aid=row.get('id','')
    if not aid or not all(c in '0123456789abcdef' for c in aid) or len(aid)!=32:continue
    base='/accounts/'+aid
    try: database=obj(base+'/d1/database/'+DB)
    except RuntimeError:continue
    if database and database.get('name')=='champro-platform-staging':
        candidates.append((base,database))
if len(candidates)!=1:raise SystemExit('BLOCKED: exact D1 deployment account was not uniquely resolved.')
base,db=candidates[0]
print('PASS exact target D1 resolved; no records read')
worker=base+'/workers/scripts/'+NAME
settings=obj(worker+'/settings')
bindings=settings.get('bindings') or []
by_name={b.get('name',''):b for b in bindings}
if by_name.get('DB',{}).get('type')!='d1' or (by_name['DB'].get('id') or by_name['DB'].get('database_id'))!=DB:raise SystemExit('BLOCKED: Worker D1 binding does not match target.')
if by_name.get('BUCKET',{}).get('type')!='r2_bucket' or by_name['BUCKET'].get('bucket_name')!=BUCKET:raise SystemExit('BLOCKED: Worker R2 binding does not match target.')
if by_name.get('CHAMPRO_SYNC_HMAC_SECRET',{}).get('type') not in ('secret_text','inherit'):raise SystemExit('BLOCKED: scoped auth binding missing.')
origins=by_name.get('ALLOWED_ORIGINS',{}).get('text','')
if 'https://champro.mrhien.com' not in origins.split(','):raise SystemExit('BLOCKED: web origin is not configured.')
enabled=by_name.get('CHAMPRO_SYNC_ENABLED',{}).get('text')
qa=by_name.get('CHAMPRO_SYNC_QA_ONLY',{}).get('text')
if enabled not in ('0','1') or qa not in ('0','1'):raise SystemExit('BLOCKED: unexpected sync feature configuration.')
print('PASS exact D1/R2/auth bindings and web origin; enabled='+enabled+' QA-only='+qa)
print('Worker compatibility date:',settings.get('compatibility_date','unknown'))
# Fetch script without printing contents, module names or config bodies.
headers,raw=request(worker)
print('Live Worker source SHA256:',hashlib.sha256(raw).hexdigest(),'bytes:',len(raw))
ctype=headers.get('Content-Type','')
if ctype.lower().startswith('multipart/'):
    message=email.message_from_bytes(('Content-Type: '+ctype+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw,policy=email.policy.default)
    for part in message.iter_parts():
        if part.get_content_type() in ('application/javascript+module','text/javascript+module','application/javascript','text/javascript'):
            chunk=part.get_payload(decode=True) or b''
            print('Live JavaScript module SHA256:',hashlib.sha256(chunk).hexdigest(),'bytes:',len(chunk))
# Query metadata only, never select real rows.
schema=obj(base+'/d1/database/'+DB+'/query','POST',{'sql':"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('sync_records','sync_photos','sync_classes','accounts') ORDER BY name",'params':[]})
tables=[r['name'] for item in schema for r in item.get('results',[]) if r.get('name') in ('sync_records','sync_photos','sync_classes','accounts')]
print('Known schema tables present:',','.join(tables))
if not {'accounts','sync_records','sync_photos'}.issubset(tables):raise SystemExit('BLOCKED: expected existing tables absent.')
bookmark=obj(base+'/d1/database/'+DB+'/time_travel/bookmark')
if not isinstance(bookmark,dict) or not bookmark.get('bookmark'):raise SystemExit('BLOCKED: cannot verify recoverable D1 bookmark.')
print('PASS D1 recovery bookmark exists; no modification performed')
