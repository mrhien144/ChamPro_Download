#!/usr/bin/env python3
"""Configure generated native project; source Android/web files are never modified."""
import json
import plistlib
import re
import shutil
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
src = Path(__file__).resolve().parent
app = root / 'ios/App/App'
assert (app / 'Info.plist').exists(), 'Run cap add/sync ios first'
p = app / 'Info.plist'
v = plistlib.loads(p.read_bytes())
v.update(NSCameraUsageDescription='ChấmPro dùng camera để đọc phiếu trả lời và mã QR, chấm bài trên thiết bị.',
         CFBundleDisplayName='ChấmPro', UIFileSharingEnabled=True,
         LSSupportsOpeningDocumentsInPlace=True,
         UISupportedInterfaceOrientations=['UIInterfaceOrientationPortrait'])
v['CFBundleURLTypes'] = [{'CFBundleURLName':'com.champro.app.auth', 'CFBundleURLSchemes':['champrotest145']}]
p.write_bytes(plistlib.dumps(v))

# Use the existing compiled AppDelegate source to avoid editing Xcode source lists.
p = app / 'AppDelegate.swift'
code = p.read_text()
assert 'class ChamProBridgeViewController' not in code, 'Project already configured'
p.write_text(code + '\n' + (src / 'ChamProDevice.swift').read_text())
p = app / 'Base.lproj/Main.storyboard'
s = p.read_text()
assert s.count('customClass="CAPBridgeViewController"') == 1
s = s.replace('customClass="CAPBridgeViewController" customModule="Capacitor"',
              'customClass="ChamProBridgeViewController" customModule="App" customModuleProvider="target"')
assert 'customClass="ChamProBridgeViewController"' in s
p.write_text(s)
# Capacitor 8 creates the live controller in SceneDelegate on current iOS.
# Configuring only the storyboard would leave the native torch plugin unloaded.
p = app / 'SceneDelegate.swift'
s = p.read_text()
assert s.count('window?.rootViewController = CAPBridgeViewController()') == 1
p.write_text(s.replace('window?.rootViewController = CAPBridgeViewController()',
                       'window?.rootViewController = ChamProBridgeViewController()'))
p = root / 'ios/App/App.xcodeproj/project.pbxproj'
s = p.read_text()
s, count = re.subn(r'IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;', 'IPHONEOS_DEPLOYMENT_TARGET = 15.4;', s)
assert count >= 2, 'Unknown deployment target layout'
s = re.sub(r'MARKETING_VERSION = [\d.]+;', 'MARKETING_VERSION = 30.0;', s)
s = re.sub(r'CURRENT_PROJECT_VERSION = [\d.]+;', 'CURRENT_PROJECT_VERSION = 30000;', s)
p.write_text(s)
shutil.copy2(root / 'node_modules/pako/dist/pako.min.js', root / 'app/vendor/pako.min.js')
# The filesystem timestamp reason corresponds only to files the user exports.
manifest = {'NSPrivacyTracking': False, 'NSPrivacyTrackingDomains': [],
            'NSPrivacyAccessedAPITypes': [{'NSPrivacyAccessedAPIType':'NSPrivacyAccessedAPICategoryFileTimestamp', 'NSPrivacyAccessedAPITypeReasons':['C617.1']}],
            'NSPrivacyCollectedDataTypes': []}
# Keep as a reviewable input. Do not assert the final App Store privacy disclosure
# until account/server data handling has been reviewed with the owner.
(root / 'PrivacyInfo.review-required.xcprivacy').write_bytes(plistlib.dumps(manifest))
print('Configured iOS 15.4+ native project. Privacy disclosure/signing/device QA remain pending.')
