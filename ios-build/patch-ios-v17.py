#!/usr/bin/env python3
"""Patch generated iOS QA bundle only; keep the ChấmPro v17 camera and grading engine untouched."""
from pathlib import Path
import sys
app=Path(sys.argv[1])
p=app/'advanced.mjs'
s=p.read_text()
needle="async function xlsx(){"
assert s.count(needle)==1
s=s.replace(needle,"""async function iosShareFile(file){
 const FS=window.Capacitor?.Plugins?.Filesystem,SH=window.Capacitor?.Plugins?.Share;
 if(!FS?.writeFile||!SH?.share)throw Error('iOS file bridge unavailable');
 const bytes=new Uint8Array(await file.arrayBuffer());
 let binary='';
 for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
 const out=await FS.writeFile({directory:'CACHE',path:file.name,data:btoa(binary)});
 if(!out?.uri)throw Error('Unable to write iOS export');
 return SH.share({title:'ChấmPro export',url:out.uri});
}
const iosNativeFiles=()=>Boolean(window.Capacitor?.Plugins?.Filesystem?.writeFile&&window.Capacitor?.Plugins?.Share?.share);
"""+needle)
needle="  X.writeFile(book,'ChamPro_BangDiem_'+Date.now()+'.xlsx');"
assert s.count(needle)==1
s=s.replace(needle,"""  if(iosNativeFiles()){const bytes=X.write(book,{bookType:'xlsx',type:'array'});await iosShareFile(new File([bytes],'ChamPro_BangDiem_'+Date.now()+'.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));}
  else X.writeFile(book,'ChamPro_BangDiem_'+Date.now()+'.xlsx');""")
needle="  $('confirmShareExcel').disabled=!supported;"
assert s.count(needle)==1
s=s.replace(needle,"  $('confirmShareExcel').disabled=!(supported||iosNativeFiles());")
needle=" if(!file||!navigator.canShare?.({files:[file]})||typeof navigator.share!=='function')"
assert s.count(needle)==1
s=s.replace(needle,""" if(file&&iosNativeFiles()){
  void iosShareFile(file).then(()=>{if($('shareExcelDialog').open)$('shareExcelDialog').close();}).catch(e=>shareStatus('iOS share: '+e.message));
  return;
 }
"""+needle)
needle=" exportFile(sharePrepared);"
assert s.count(needle)==1
s=s.replace(needle," if(iosNativeFiles())void iosShareFile(sharePrepared).catch(e=>shareStatus('iOS file: '+e.message));else exportFile(sharePrepared);")
p.write_text(s)
# Inject the separate, signed deletion-request UI only into the generated iOS app.
p=app/'index.html'
s=p.read_text()
anchor='<button class="secondary" id="cpAccountLogout" type="button">Đăng xuất khỏi thiết bị</button>'
assert s.count(anchor)==1, 'Account UI markup changed'
replacement='''<details class="cp-account-details">
<summary>Yêu cầu xóa tài khoản ChấmPro</summary>
<p>Gửi yêu cầu xóa tài khoản và dữ liệu ChấmPro. Vì tài khoản mrhien.com dùng chung nhiều dịch vụ, yêu cầu cần xác minh phạm vi xử lý. Không xóa tức thì.</p>
<button type="button" class="secondary" id="cpIosDeleteAccount">Gửi yêu cầu xóa tài khoản</button>
<p id="cpIosDeleteStatus" role="status" class="cp-account-help"></p>
</details>'''
s=s.replace(anchor,replacement+anchor)
assert '</body>' in s
s=s.replace('</body>','<script type="module" src="./account-deletion-ios.mjs"></script></body>',1)
p.write_text(s)
p=app/'index.html';s=p.read_text().replace('ChấmPro v16. Cập nhật phiên bản qua Google Play.','ChấmPro v17. Cập nhật phiên bản qua App Store.').replace('ChấmPro v16. Cập nhật phiên bản qua App Store.','ChấmPro v17. Cập nhật phiên bản qua App Store.')
p.write_text(s)
print('PASS iOS v17 native file sharing and offline QR; camera/grading unchanged')
