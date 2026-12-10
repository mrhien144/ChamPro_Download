import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {saveIosFile, writeIosWorkbook, shareIosText, copyIosText} from './ios-files.mjs';
import {grade, parseRows, toCsv} from '../../app-preview/grader.mjs';
import {deletionPlan, retainDeletionGuards} from '../../app-preview/delete-records-v30.mjs';

const build = process.env.CHAMPRO_IOS_BUILD;
test('v30 payload retains every UI control and all protected data/scan modules', () => {
  assert.ok(build, 'CHAMPRO_IOS_BUILD must identify prepared output');
  const manifest = JSON.parse(fs.readFileSync(path.join(build,'parity-manifest.json')));
  assert.equal(manifest.sourceCommit, '94a2a6c495e173b07ebe2c9dea8b676437086c5c');
  for (const name of manifest.protectedFiles) assert.equal(manifest.androidBundle[name], manifest.iosBundle[name], name);
  const html = fs.readFileSync(path.join(build,'app/index.html'),'utf8');
  const original = fs.readFileSync(new URL('../../app-preview/index.html',import.meta.url),'utf8');
  for (const [,id] of original.matchAll(/\bid="([^"]+)"/g)) assert.ok(html.includes('id="'+id+'"'), id);
  assert.ok(html.includes('cpNativeLoginForm') && html.includes('cpNativeRegisterForm') && html.includes('cpNativeResetForm'));
  assert.ok(html.includes('Thông tin nâng cấp'), 'No unilateral payment-flow removal');
});
test('same v30 grading rules: flexible answer, partial II score, decimal III and leading-zero SBD', () => {
  const e={counts:{I:2,II:1,III:1},rules:{I:.25,II:[0,.1,.25,.5,1],III:.25},keys:{'101':{I:['A','B|C'],II:['ĐSĐS'],III:['2.5']}}};
  assert.equal(grade(e,{examCode:'101',I:['A','C'],II:['ĐSĐS'],III:['2,5']}).total,1.75);
  assert.equal(grade(e,{examCode:'101',I:['B','C'],II:['ĐS??'],III:['3']}).total,.5);
  assert.equal(grade(e,{examCode:'101',I:['A','BC'],II:['????'],III:['']}).total,.25);
  assert.equal(parseRows(toCsv([['SBD','Họ tên'],['001234','Nguyễn, An']]))[1][0],'001234');
});
test('v30 exam and selected-result deletion stay scoped, and stale sync does not restore deleted records', () => {
  const db={exams:[{id:'bio'},{id:'math'}],students:[{id:'student'}],results:[{id:'a',examId:'bio'},{id:'b',examId:'math'},{id:'c',examId:'bio'}]};
  const deleted=deletionPlan(db,{examId:'bio'});
  assert.deepEqual(deleted.results.map(x=>x.id),['b']);
  assert.deepEqual(deleted.exams.map(x=>x.id),['math']);
  assert.deepEqual(deleted.students,db.students);
  assert.deepEqual(retainDeletionGuards(deleted,db).results.map(x=>x.id),['b']);
  assert.deepEqual(deletionPlan(db,{resultIds:['a']}).results.map(x=>x.id),['b','c']);
  assert.equal(db.results.length,3,'original fixture is not mutated');
});
test('iOS export preserves Unicode and all binary bytes, and failed writes never report success', async () => {
  let saved, shared;
  globalThis.Capacitor={getPlatform:()=> 'ios',Plugins:{Filesystem:{writeFile:async args=>(saved=args,{uri:'file:///test/export'})},Share:{share:async args=>{shared=args;}}}};
  const bytes=Uint8Array.from({length:33001},(_,i)=>i%256);
  await saveIosFile(new File([bytes],'Kết quả.xlsx'));
  assert.deepEqual(new Uint8Array(Buffer.from(saved.data,'base64')),bytes);
  assert.equal(saved.directory,'DOCUMENTS');assert.equal(shared,undefined);
  await saveIosFile(new File(['Nguyễn An;0012'],'điểm.csv'),{share:true});
  assert.equal(saved.directory,'CACHE');assert.deepEqual(shared.files,['file:///test/export']);
  globalThis.Capacitor.Plugins.Filesystem.writeFile=async()=>{throw Error('Full storage');};
  await assert.rejects(saveIosFile(new File(['x'],'x.csv')),/Full storage/);
});
test('iOS workbook export keeps all cells and SBD text', async () => {
  const require=createRequire(import.meta.url);
  const X=require('../../app-preview/vendor/xlsx.full.min.js');
  let bytes;
  globalThis.Capacitor={getPlatform:()=> 'ios',Plugins:{Filesystem:{writeFile:async args=>{bytes=Buffer.from(args.data,'base64');return {uri:'file:///test/scores.xlsx'};}}}};
  const book=X.utils.book_new();X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['SBD','Tên','Điểm'],['0012','Nguyễn An',9.25]]),'BangDiem');
  await writeIosWorkbook(X,book,'BangDiem.xlsx');
  const actual=X.read(bytes,{type:'buffer'});
  assert.deepEqual(X.utils.sheet_to_json(actual.Sheets.BangDiem,{header:1}),[['SBD','Tên','Điểm'],['0012','Nguyễn An',9.25]]);
});
test('individual score share and copy use exact text without server upload', async () => {
  let shared,copied;
  globalThis.Capacitor={getPlatform:()=> 'ios',Plugins:{Share:{share:async x=>{shared=x;}},Clipboard:{write:async x=>{copied=x;}}}};
  const text='Nguyễn An\nSBD: 0012\nSinh: 9,25';
  await shareIosText({title:'Điểm',text});await copyIosText(text);
  assert.deepEqual(shared,{title:'Điểm',text});assert.deepEqual(copied,{string:text});
});
