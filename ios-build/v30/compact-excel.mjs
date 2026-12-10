// Compact iOS report: genuine styled OOXML; no external library/network needed.
// Input is the existing makeReport result, never recompute ranks or scores.
const enc=new TextEncoder();
const xml=x=>String(x??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function col(n){let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
function cell(r,c,v,style){
 const addr=col(c)+r,base='<c r="'+addr+'" s="'+style+'"';
 return typeof v==='number'&&Number.isFinite(v)?base+'><v>'+v+'</v></c>':base+' t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';
}
const font=(bold,color,size=11)=>'<font>'+(bold?'<b/>':'')+'<sz val="'+size+'"/><color rgb="FF'+color+'"/><name val="Calibri"/><family val="2"/></font>';
const fill=color=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>';
const xf=(fontId,fillId,borderId,align,numFmtId=0)=>'<xf numFmtId="'+numFmtId+'" fontId="'+fontId+'" fillId="'+fillId+'" borderId="'+borderId+'" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="'+align+'" vertical="center" wrapText="1"/></xf>';
const edge=n=>'<'+n+' style="thin"><color rgb="FFD5E0EF"/></'+n+'>';
const styles=declaration+'<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.##"/></numFmts>'+
 '<fonts count="4">'+font(false,'172D4A')+font(true,'FFFFFF',15)+font(true,'FFFFFF')+font(true,'173D75')+'</fonts>'+
 '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+fill('173E75')+fill('E7F0FC')+fill('F5F8FD')+fill('EDF4FF')+'</fills>'+
 '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>'+['left','right','top','bottom'].map(edge).join('')+'<diagonal/></border></borders>'+
 '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="13">'+
 [xf(0,0,0,'left'),xf(1,2,0,'center'),xf(3,3,0,'center'),xf(2,2,1,'center'),xf(0,0,1,'left'),xf(0,4,1,'left'),xf(0,0,1,'center',164),xf(0,4,1,'center',164),xf(3,5,1,'center',164),xf(3,3,1,'left'),xf(3,3,1,'center',164),xf(0,0,1,'center'),xf(0,4,1,'center')].join('')+
 '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1?0xedb88320:0)^(n>>>1);return n>>>0;});
function crc32(bytes){let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
function header(n){const b=new Uint8Array(n),v=new DataView(b.buffer);return {b,u16:(p,x)=>v.setUint16(p,x,true),u32:(p,x)=>v.setUint32(p,x,true)};}
function zip(files){
 const chunks=[],central=[];let offset=0,centralSize=0;
 for(const [path,source] of Object.entries(files)){
  const name=enc.encode(path),data=enc.encode(source),crc=crc32(data);
  const h=header(30);h.u32(0,0x04034b50);h.u16(4,20);h.u16(6,0x800);h.u16(12,33);h.u32(14,crc);h.u32(18,data.length);h.u32(22,data.length);h.u16(26,name.length);
  const d=header(46);d.u32(0,0x02014b50);d.u16(4,20);d.u16(6,20);d.u16(8,0x800);d.u16(14,33);d.u32(16,crc);d.u32(20,data.length);d.u32(24,data.length);d.u16(28,name.length);d.u32(42,offset);
  chunks.push(h.b,name,data);central.push(d.b,name);offset+=h.b.length+name.length+data.length;centralSize+=d.b.length+name.length;
 }
 const end=header(22),count=Object.keys(files).length;end.u32(0,0x06054b50);end.u16(8,count);end.u16(10,count);end.u32(12,centralSize);end.u32(16,offset);
 const out=new Uint8Array(offset+centralSize+22);let at=0;for(const x of [...chunks,...central,end.b]){out.set(x,at);at+=x.length;}return out;
}
export function styledSummaryBytes({r,label='Tổng điểm'}){
 const subjects=r.subjectNames,n=subjects.length+4,last=col(n-1),rows=[];
 const add=(i,values,style,height=18)=>rows.push('<row r="'+i+'" ht="'+height+'" customHeight="1">'+values.map((v,c)=>cell(i,c,v,typeof style==='function'?style(c):style)).join('')+'</row>');
 const full=x=>[x,...Array(n-1).fill('')];
 add(1,full('BẢNG ĐIỂM TỔNG HỢP'),1,29);
 add(2,full([r.group.gradeClass,r.group.name].filter(Boolean).join(' · ')),2,22);
 add(3,['SBD','Họ và tên',...subjects,label,'XH'],3,25);
 r.rows.forEach((x,i)=>{
  const name=[x.family,x.given].filter(Boolean).join(' ');
  add(i+4,[String(x.sbd),name,...subjects.map(s=>x.scores[s]??''),x.total??'',x.rank??''],c=>c===0?(i%2?12:11):c===1?(i%2?5:4):c>=n-2?8:(i%2?7:6),name.length>35?30:18);
 });
 const end=r.rows.length+4;
 for(const [idx,[title,key]] of [['Điểm trung bình','mean'],['Điểm cao nhất','max'],['Điểm thấp nhất','min'],['Điểm dưới 5 / dưới ngưỡng tổng','below']].entries()){
  add(end+idx,['',title,...subjects.map(s=>r.subjectsStats[s][key]??''),r.totalStats[key]??'',''],c=>c<2?9:10,22);
 }
 const widths=[13,Math.min(39,Math.max(25,...r.rows.map(x=>[x.family,x.given].join(' ').length+2))),...subjects.map(s=>Math.min(17,Math.max(9,s.length+2))),Math.min(18,Math.max(11,label.length+2)),7];
 const sheet=declaration+'<worksheet xmlns="'+ns+'"><dimension ref="A1:'+last+(end+3)+'"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.join('')+'</sheetData><autoFilter ref="A3:'+last+Math.max(3,end-1)+'"/><mergeCells count="2"><mergeCell ref="A1:'+last+'1"/><mergeCell ref="A2:'+last+'2"/></mergeCells><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="'+(subjects.length>3?'landscape':'portrait')+'" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>';
 const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
 return zip({
  '[Content_Types].xml':declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels':declaration+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':declaration+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="BangDiem" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':declaration+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml':styles,'xl/worksheets/sheet1.xml':sheet
 });
}
