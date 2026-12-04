import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const app=readFileSync('android-build/account-direct.mjs','utf8');
const ui=readFileSync('android-build/prepare-preview-apk.py','utf8');
const php=readFileSync('platform/wordpress/champro-native-auth.php','utf8');
test('native login reuses verified PKCE and does not open browser',()=>{
 const body=app.slice(app.indexOf('function startLogin(){'),app.indexOf('function bindNativeAuth(){'));
 assert.match(body,/nativePost\('\/login'/);
 assert.match(body,/await exchange\(j.ticket,j.state\)/);
 assert.doesNotMatch(body,/openFirstParty|localStorage\.setItem|window\.open/);
 assert.match(app,/credentials:'omit',cache:'no-store'/);
});
test('all three account forms and explicit browser fallback exist',()=>{
 for(const id of ['cpNativeLoginForm','cpNativeRegisterForm','cpNativeResetForm','cpBrowserFallback','cpShowRegister','cpShowReset'])assert.ok(ui.includes('id="'+id+'"'));
 assert.match(ui,/autocomplete="one-time-code"/);
 assert.match(php,/wp_authenticate\(\$login,\$pass\)/);
 assert.match(php,/wp_insert_user/);
 assert.match(php,/reset_password\(\$user,\$pass\)/);
 assert.match(php,/cp25_consume\('register'/);
 assert.match(php,/cp25_consume\('reset'/);
});
test('v24 camera, recognition, scoring, local data and cloud worker are unmodified',()=>{
 execFileSync('git',['diff','--exit-code','d983684aeac2f7763a9c2f2e8230ba14a517f78b','HEAD','--','app-preview/','android-build/enable-preview-camera.py','android-build/native-app.js','android-build/native-app.css','android-build/offline-license.mjs','android-build/sync-device.mjs','android-build/app-sync.mjs','platform/worker/','platform/wordpress/champro-direct-login.php','platform/wordpress/champro-bridge.php']);
});
