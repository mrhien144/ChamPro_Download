#!/bin/bash
# Export an owner-signed TestFlight/App Store IPA. No upload, no server changes.
set -euo pipefail
umask 077
: "${CHAMPRO_IOS_BUILD:?missing build directory}"
: "${RUNNER_TEMP:?missing runner temp}"
: "${APPLE_P12_BASE64:?missing signing certificate}"
: "${APPLE_P12_PASSWORD:?missing signing password}"
: "${APPLE_PROFILE_BASE64:?missing provisioning profile}"
project="$CHAMPRO_IOS_BUILD/ios/App/App.xcodeproj"
work="$(mktemp -d "$RUNNER_TEMP/champro-sign.XXXXXX")"
keychain="$work/signing.keychain-db"
profile_installed=""
cleanup() {
  if [ -n "$profile_installed" ]; then rm -f "$profile_installed"; fi
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
python3 - "$CHAMPRO_IOS_BUILD/parity-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m['brandingStatus']=='owner-provided-v35', 'Approved branding is required'
for n in m['protectedFiles']:
    assert m['androidBundle'][n]==m['iosBundle'][n], n
PY
xcodebuild -version
python3 - "$work" <<'PY'
import os,sys,base64,pathlib
p=pathlib.Path(sys.argv[1])
for k,n in [('APPLE_P12_BASE64','distribution.p12'),('APPLE_PROFILE_BASE64','distribution.mobileprovision')]:
    (p/n).write_bytes(base64.b64decode(''.join(os.environ[k].split()),validate=True))
PY
security cms -D -i "$work/distribution.mobileprovision" > "$work/profile.plist"
python3 - "$work" <<'PY'
import plistlib,pathlib,sys,datetime,re
p=pathlib.Path(sys.argv[1]); d=plistlib.loads((p/'profile.plist').read_bytes())
team='692GD9T39Z'; ent=d['Entitlements']
assert team in d['TeamIdentifier'], 'Wrong Apple team'
assert ent['application-identifier']==team+'.com.champro.app', 'Wrong Bundle ID'
assert not ent.get('get-task-allow',False), 'Development profile not allowed'
assert not d.get('ProvisionedDevices') and not d.get('ProvisionsAllDevices'), 'Not an App Store profile'
assert d['ExpirationDate'].replace(tzinfo=datetime.timezone.utc)>datetime.datetime.now(datetime.timezone.utc), 'Expired profile'
assert re.fullmatch(r'[A-Fa-f0-9-]{36}',d['UUID'])
(p/'uuid').write_text(d['UUID'])
(p/'name').write_text(d['Name'])
opts={'method':'app-store-connect','destination':'export','signingStyle':'manual','teamID':team,'signingCertificate':'Apple Distribution','provisioningProfiles':{'com.champro.app':d['UUID']},'manageAppVersionAndBuildNumber':False}
(p/'ExportOptions.plist').write_bytes(plistlib.dumps(opts))
PY
keychain_password="$(openssl rand -hex 32)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$work/distribution.p12" -P "$APPLE_P12_PASSWORD" -A -t cert -f pkcs12 -k "$keychain" >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
security find-identity -v -p codesigning "$keychain" | grep -q 'Apple Distribution' || { echo 'No valid Apple Distribution identity'; exit 1; }
uuid="$(cat "$work/uuid")"
mkdir -p "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
profile_installed="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/$uuid.mobileprovision"
cp "$work/distribution.mobileprovision" "$profile_installed"
# Secrets are no longer needed by child processes.
unset APPLE_P12_BASE64 APPLE_P12_PASSWORD APPLE_PROFILE_BASE64
build_number="${GITHUB_RUN_NUMBER:-1}.${GITHUB_RUN_ATTEMPT:-1}"
archive="$work/ChamPro.xcarchive"
xcodebuild -project "$project" -scheme App -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=692GD9T39Z CODE_SIGN_IDENTITY='Apple Distribution' PROVISIONING_PROFILE_SPECIFIER="$(cat "$work/name")" CURRENT_PROJECT_VERSION="$build_number" MARKETING_VERSION=37.0 archive > "$work/archive.log" 2>&1 || { tail -n 60 "$work/archive.log"; exit 1; }
codesign --verify --deep --strict "$archive/Products/Applications/App.app"
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$work/export" -exportOptionsPlist "$work/ExportOptions.plist" > "$work/export.log" 2>&1 || { tail -n 60 "$work/export.log"; exit 1; }
mkdir -p "$RUNNER_TEMP/champro-signed"
python3 - "$work/export" "$RUNNER_TEMP/champro-signed" <<'PY'
import pathlib,sys,zipfile,plistlib,shutil,hashlib
src,dst=map(pathlib.Path,sys.argv[1:]); files=list(src.glob('*.ipa'))
assert len(files)==1,'Expected one IPA'
with zipfile.ZipFile(files[0]) as z:
    assert z.testzip() is None
    infos=[n for n in z.namelist() if n.startswith('Payload/') and n.endswith('.app/Info.plist') and n.count('/')==2]
    assert len(infos)==1
    info=plistlib.loads(z.read(infos[0]))
    assert info['CFBundleIdentifier']=='com.champro.app'
    assert info['CFBundleShortVersionString']=='37.0'
    assert infos[0].replace('Info.plist','embedded.mobileprovision') in z.namelist()
out=dst/'ChamPro-v37.0-AppStore-signed.ipa'; shutil.copyfile(files[0],out)
(dst/'SHA256SUMS.txt').write_text(hashlib.sha256(out.read_bytes()).hexdigest()+'  '+out.name+'\n')
print('Signed IPA exported; no upload or App Review submission performed.')
PY
