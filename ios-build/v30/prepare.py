#!/usr/bin/env python3
"""Reproduce v30 Android payload, then adapt only generated iOS platform entry points."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = '94a2a6c495e173b07ebe2c9dea8b676437086c5c'
OUTPUT = Path(sys.argv[1]).resolve()
if OUTPUT.exists():
    raise SystemExit('Output already exists; choose a new build directory. Nothing was deleted.')
if ROOT == OUTPUT or ROOT in OUTPUT.parents:
    raise SystemExit('Use a separate output directory outside the source repository.')
subprocess.run(['git', 'diff', '--exit-code', BASE, '--', 'app-preview/', 'android-build/', 'platform/', 'tests/'], cwd=ROOT, check=True)
APP = OUTPUT / 'app'
shutil.copytree(ROOT / 'app-preview', APP)
for name in ('native-app.css', 'native-app.js', 'photo-review-apk.mjs', 'account-direct.mjs', 'offline-license.mjs', 'update-app.mjs', 'auth-return.mjs', 'app-sync.mjs', 'sync-device.mjs', 'account-namespace.mjs', 'apk-account-storage.mjs'):
    shutil.copy2(ROOT / 'android-build' / name, APP / name)
subprocess.run([sys.executable, str(ROOT / 'android-build/prepare-preview-apk.py'), str(APP)], check=True)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
before = {str(p.relative_to(APP)): sha(p) for p in sorted(APP.rglob('*')) if p.is_file()}
def replace(name, old, new, count=1):
    p = APP / name
    data = p.read_text(encoding='utf-8')
    if data.count(old) != count:
        raise SystemExit(f'Unexpected v30 source in {name}; refusing to patch: {old[:70]}')
    p.write_text(data.replace(old, new), encoding='utf-8')

# Preserve every control and every business rule. Downloads use Files/Documents;
# camera acquisition and scanning stay on the original v30 getUserMedia pipeline.
replace('app.mjs', "function sendFile(name,text,type='text/plain;charset=utf-8'){const b=new Blob([text],{type}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),3000);}",
        "function sendFile(name,text,type='text/plain;charset=utf-8'){void saveIosFile(new File([text],name,{type})).then(()=>toast('Đã lưu trong Tệp → Trên iPhone → ChấmPro.')).catch(e=>toast('Không lưu được tệp: '+e.message));}")
replace('app.mjs', "const can=t.getCapabilities?.();if(!can?.torch)throw Error('Thiết bị hoặc trình duyệt không hỗ trợ đèn');await t.applyConstraints({advanced:[{torch:!Boolean(t.getSettings().torch)}]});", 'await toggleIosTorch();')
p = APP / 'app.mjs'
p.write_text("import {saveIosFile,toggleIosTorch} from './ios-files.mjs';\n" + p.read_text(encoding='utf-8'), encoding='utf-8')
p = APP / 'advanced.mjs'
p.write_text("import {saveIosFile,writeIosWorkbook,shareIosText,copyIosText} from './ios-files.mjs';\n" + p.read_text(encoding='utf-8'), encoding='utf-8')
replace('advanced.mjs', "  X.writeFile(book,'ChamPro_BangDiem_'+Date.now()+'.xlsx');", "  await writeIosWorkbook(X,book,'ChamPro_BangDiem_'+Date.now()+'.xlsx');toast('Đã lưu trong Tệp → Trên iPhone → ChấmPro.');")
replace('advanced.mjs', "X.writeFile(book,'ChamPro_Mau_DapAn.xlsx');", "await writeIosWorkbook(X,book,'ChamPro_Mau_DapAn.xlsx');toast('Đã lưu trong Tệp → Trên iPhone → ChấmPro.');")
replace('advanced.mjs', "function exportFile(file){\n const url=URL.createObjectURL(file),link=document.createElement('a');\n link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();\n setTimeout(()=>URL.revokeObjectURL(url),60000);\n}",
        "function exportFile(file){return saveIosFile(file);}")
replace('advanced.mjs', " exportFile(sharePrepared);\n shareStatus('Đã tải tệp Excel. Mở Zalo → cuộc trò chuyện → Đính kèm → Tệp.');",
        " void exportFile(sharePrepared).then(()=>shareStatus('Đã lưu trong Tệp → Trên iPhone → ChấmPro.')).catch(e=>shareStatus('Không lưu được: '+e.message));")
replace('advanced.mjs', " if(typeof navigator.share!=='function'){", " if(!globalThis.Capacitor?.Plugins?.Share?.share){")
replace('advanced.mjs', 'try{outcome=navigator.share(data);}', 'try{outcome=shareIosText(data);}')
replace('advanced.mjs', " if(navigator.clipboard?.writeText)navigator.clipboard.writeText(message)", " if(globalThis.Capacitor?.Plugins?.Clipboard?.write)copyIosText(message)")
replace('advanced.mjs', 'https://cdnjs.cloudflare.com/ajax/libs/pako/2.1.0/pako.min.js', './vendor/pako.min.js')
replace('index.html', 'ChấmPro v30. Cập nhật phiên bản qua Google Play.', 'ChấmPro v30. Cập nhật phiên bản qua App Store.')
replace('index.html', '<span>CHẤMPRO · V27</span>', '<span>CHẤMPRO · V30</span>')
# Owner approved the new blue scan-sheet ChấmPro icon and matching logo on 2026-12-09.
# Exact approved asset bytes are pinned; never silently substitute artwork for release.
import os
import struct
import zipfile
brand = ROOT / 'ios-build/v30/branding.zip'
branding_status = 'unverified-source-fallback-qa-only'
if brand.exists():
    with zipfile.ZipFile(brand) as z:
        approved = {'AppIcon.png': '49d058b3aab4b57db5ee586f073ebd6548cd269df68fdcd7d7efc1b2af238098', 'ChamPro-logo.png': '150c81645e8e9f0b6af1a3b0095709d7c4f7ad4d9398cfd6d35177e3b6c7a91e'}
        expected = set(approved)
        if set(z.namelist()) != expected or len(z.namelist()) != len(expected):
            raise SystemExit('branding.zip must contain exactly AppIcon.png and ChamPro-logo.png')
        for name in sorted(expected):
            info = z.getinfo(name)
            if not 33 <= info.file_size <= 8_000_000:
                raise SystemExit('Invalid brand asset size: ' + name)
            data = z.read(name)
            if hashlib.sha256(data).hexdigest() != approved[name]:
                raise SystemExit('Artwork differs from approved ChấmPro iOS branding: ' + name)
            if data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR':
                raise SystemExit('Not a PNG: ' + name)
            w, h = struct.unpack('>II', data[16:24])
            if min(w, h) < 64 or max(w, h) > 4096 or (name == 'AppIcon.png' and (w != h or w < 512)):
                raise SystemExit('Invalid dimensions: ' + name)
            (APP / ('champro-ios-icon.png' if name == 'AppIcon.png' else 'champro-ios-logo.png')).write_bytes(data)
    replace('native-app.js', 'src="./pwa-icon.svg"', 'src="./champro-ios-icon.png"')
    replace('index.html', '<p class="cp-account-subtitle">', '<img src="./champro-ios-logo.png" alt="ChấmPro – Chấm trắc nghiệm" width="340" style="display:block;width:min(100%,340px);height:auto;margin:8px auto 12px"><p class="cp-account-subtitle">')
    branding_status = 'owner-approved-ios-brand-20261209'
else:
    if os.environ.get('CHAMPRO_REQUIRE_ORIGINAL_BRAND') == '1':
        raise SystemExit('Approved ChấmPro iOS branding.zip is required for a release.')
    # Preserve the in-app Android logo exactly. The repository icon is a QA
    # placeholder for the iOS launcher only, not verified as the Play listing.
    shutil.copy2(ROOT / 'web/icons/champro-512.png', APP / 'champro-ios-icon.png')

shutil.copy2(ROOT / 'ios-build/v30/ios-files.mjs', APP / 'ios-files.mjs')
for name in ('package.json', 'package-lock.json', 'capacitor.config.json'):
    src = ROOT / 'ios-build/v30' / name
    if src.exists(): shutil.copy2(src, OUTPUT / name)
after = {str(p.relative_to(APP)): sha(p) for p in sorted(APP.rglob('*')) if p.is_file()}
changed = [name for name in before if before[name] != after[name]]
expected_changes = ['advanced.mjs', 'app.mjs', 'index.html'] + (['native-app.js'] if brand.exists() else [])
assert sorted(changed) == sorted(expected_changes), changed
protected = ['grader.mjs', 'omr.mjs', 'omr-native.mjs', 'omr-verified-paper.mjs', 'omr-printed-120.mjs', 'auto-scan-policy.mjs', 'ministry-omr.mjs', 'ministry-layout.mjs', 'delete-records-v30.mjs', 'result-review.mjs', 'result-pdf.mjs', 'sheet-photo-store.mjs', 'account-direct.mjs', 'offline-license.mjs', 'app-sync.mjs', 'sync-device.mjs']
for name in protected: assert before[name] == after[name], name
(OUTPUT / 'parity-manifest.json').write_text(json.dumps({'sourceCommit': BASE, 'sourceBranch': 'champro-v30-android', 'status': 'unsigned-ios-qa', 'brandingStatus': branding_status, 'brandingIconSha256': sha(APP / 'champro-ios-icon.png'), 'brandingLogoSha256': sha(APP / 'champro-ios-logo.png') if brand.exists() else None, 'changes': changed, 'protectedFiles': protected, 'androidBundle': before, 'iosBundle': after, 'signed': False, 'realIPhoneTested': False, 'appStoreReady': False}, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Prepared v30 iOS bundle; {len(before)-len(changed)} original payload files unchanged. Output: {OUTPUT}')
