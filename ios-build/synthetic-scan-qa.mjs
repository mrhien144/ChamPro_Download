// Deterministic synthetic QA for the original ChấmPro v17 OMR engine.
// The source OMR modules are NOT modified. Synthetic data contains no student data.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {createRequire} from 'node:module';

const workspace=process.cwd();
const app=path.join(workspace,'_iosqa/app');
const reference=path.join(workspace,'app-preview');
const require=createRequire(path.join(workspace,'_iosqa/package.json'));
const {createCanvas}=require('@napi-rs/canvas');
globalThis.document={createElement(tag){
 assert.equal(tag,'canvas');
 return createCanvas(1,1);
}};
function hash(file){return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
for(const file of ['grader.mjs','omr-native.mjs','omr-verified-paper.mjs','omr-printed-120.mjs','auto-scan-policy.mjs','omr.mjs']){
 assert.equal(hash(path.join(app,file)),hash(path.join(reference,file)),file+' not identical to Android v17');
}
const referenceReader=(await import('../app-preview/omr-native.mjs')).readSheet;
const iosReader=(await import('../_iosqa/app/omr-native.mjs')).readSheet;
const layouts=JSON.parse(fs.readFileSync(path.join(app,'layouts.json'),'utf8'));
const codeByLength={3:'102',4:'1023'};
const scale=1.45;
function createSheet(layout,background=255){
 const [pageW,pageH]=layout.page_size;
 const canvas=createCanvas(Math.round(pageW*scale),Math.round(pageH*scale));
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='rgb('+background+','+background+','+background+')';
 ctx.fillRect(0,0,canvas.width,canvas.height);
 const markerTone=background<220?10:0;
 ctx.fillStyle='rgb('+markerTone+','+markerTone+','+markerTone+')';
 for(const [x,y] of layout.markers){
  const side=21*scale;
  ctx.fillRect(x*scale-side/2,y*scale-side/2,side,side);
 }
 const mark=(point,r=3.3)=>{
  ctx.beginPath();ctx.arc(point[0]*scale,point[1]*scale,r*scale,0,2*Math.PI);
  ctx.fill();
 };
 const expectedSbd='012345';
 layout.candidate_no.forEach((column,i)=>mark(column[Number(expectedSbd[i])]));
 const expectedCode=codeByLength[layout.exam_code.length];
 assert.ok(expectedCode,'Unsupported code length');
 layout.exam_code.forEach((column,i)=>mark(column[Number(expectedCode[i])]));
 const expectedI='ABCD'.repeat(30).slice(0,Math.min(layout.parts.I.length,18));
 for(let i=0;i<expectedI.length;i++)mark(layout.parts.I[i][i%4]);
 const expectedII=[];
 for(const question of (layout.parts.II||[]).slice(0,4)){
  let answer='';
  question.forEach((pair,j)=>{mark(pair[j%2]);answer+=(j%2?'S':'Đ');});
  expectedII.push(answer);
 }
 const expectedIII=[];
 for(const [i,question] of (layout.parts.III||[]).slice(0,2).entries()){
  let answer='';
  question.forEach((column,j)=>{const digit=(i+j)%10;mark(column[digit+2]);answer+=String(digit);});
  expectedIII.push(answer);
 }
 return {canvas,expectedSbd,expectedCode,expectedI,expectedII,expectedIII};
}
const times=[];
for(const [name,layout] of Object.entries(layouts)){
 for(const background of [255,200]){
  const {canvas,expectedSbd,expectedCode,expectedI,expectedII,expectedIII}=createSheet(layout,background);
  const counts={I:18,II:expectedII.length,III:expectedIII.length};
  let referenceResult,iosResult;
  for(let i=0;i<3;i++){
   const t0=performance.now();
   referenceResult=referenceReader(canvas,layout,null,counts);
   const t1=performance.now();
   iosResult=iosReader(canvas,layout,null,counts);
   const t2=performance.now();
   if(i>0)times.push({name,background,referenceMs:t1-t0,iosMs:t2-t1});
  }
  const common=result=>({sbd:result.sbd,examCode:result.examCode,I:result.I,codeConfidence:result.codeConfidence,uncertain:result.uncertain});
  assert.deepEqual(common(iosResult),common(referenceResult),name+' Android/iOS parity');
  assert.equal(iosResult.sbd,expectedSbd,name+' SBD');
  assert.equal(iosResult.examCode,expectedCode,name+' examCode');
  assert.equal(iosResult.I.join(''),expectedI,name+' Part I answers');
  assert.deepEqual(iosResult.II,expectedII,name+' Part II answers');
  assert.deepEqual(iosResult.III,expectedIII,name+' Part III answers');
  assert.equal(iosResult.codeConfidence,1,name+' codeConfidence');
  console.log('PASS '+name+' background='+background+' SBD='+iosResult.sbd+' code='+iosResult.examCode+' I='+iosResult.I.join('')+' II='+iosResult.II.join('|')+' III='+iosResult.III.join('|'));
 }
}
const percentile=(arr,p)=>{const s=arr.slice().sort((a,b)=>a-b);return Number(s[Math.min(s.length-1,Math.ceil(s.length*p)-1)].toFixed(1));};
const report={
 label:'Synthetic Canvas OMR QA on GitHub macOS Node: NOT measured on iPhone',
 source:'ChấmPro v17, byte-identical OMR Android/iOS',
 fixtures:Object.keys(layouts).length*2,
 samples:times.length,
 referenceP50Ms:percentile(times.map(v=>v.referenceMs),.50),
 referenceP95Ms:percentile(times.map(v=>v.referenceMs),.95),
 iosP50Ms:percentile(times.map(v=>v.iosMs),.50),
 iosP95Ms:percentile(times.map(v=>v.iosMs),.95),
 allExpectedSbdCodeAndPartsI_II_IIICorrect:true,
 iPhoneSpeedVerified:false,
 notes:'Synthetic layouts without real-world blur, tilt, glare or printed paper. Do not compare across different runners or claim iPhone parity.'
};
const output=path.join(workspace,'_iosqa/synthetic-scan-qa.json');
fs.writeFileSync(output,JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
