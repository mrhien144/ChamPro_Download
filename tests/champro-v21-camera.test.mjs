import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const css=readFileSync('android-build/native-app.css','utf8').split('/* v21:').at(-1);
const app=readFileSync('app-preview/app.mjs','utf8');
test('v21 fills preview and retains rotation, large clear corner targets',()=>{assert.match(css,/object-fit:cover!important/);assert.match(css,/rotate\(var\(--camera-rotation,90deg\)\)/);assert.match(css,/width:clamp\(40px,12vw,56px\)/);assert.match(css,/box-shadow:none!important;background:transparent!important/);assert.match(app,/--cp-v21-guide-width/);assert.match(app,/cameraRotation=90;fitGuideToVisibleVideo/);});
test('preview still captures original complete frame',()=>{assert.match(app,/const scale=Math.min\(1,1500\/Math.max\(v.videoWidth,v.videoHeight\)\)/);assert.match(app,/ctx.drawImage\(v,0,0,w,h\)/);});
