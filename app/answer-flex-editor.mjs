/** One tabbed answer-key table; the existing serialized key fields remain the
 * source of truth for storage, QR/Excel import, grading and sync. */
const byId=id=>document.getElementById(id);
const PARTS=['I','II','III'];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const lines=p=>byId('key'+p).value.split(/\r?\n/).map(x=>x.trim());
const getRow=(p,q)=>lines(p)[q]||'';
let active='I';
function setRow(p,q,val){
 const el=byId('key'+p),n=count(p),arr=lines(p);
 while(arr.length<n)arr.push('');
 arr[q]=val;el.value=arr.slice(0,n).join('\n');
 el.dispatchEvent(new Event('input',{bubbles:true}));
}
const count=p=>Number(byId('flexAnswers')?.dataset['count'+p]||0);
function bubble(p,q,v,label,on,description){
 return '<label class="key-bubble"><input type="checkbox" data-fp="'+p+'" data-fq="'+q+'" data-fv="'+v+'" aria-label="'+esc(description)+'"'+(on?' checked':'')+'><span>'+esc(label)+'</span></label>';
}
function whole(p,q,on){
 return '<input class="key-whole" type="checkbox" data-fp="'+p+'" data-fq="'+q+'" data-fv="ALL" aria-label="Phần '+p+' câu '+(q+1)+': cho điểm toàn câu"'+(on?' checked':'')+'>';
}
function rowI(q){
 const raw=getRow('I',q).toUpperCase(),all=raw==='ALL',selected=new Set(raw.split(/[|;,/ ]+/));
 return '<tr data-key-row="I:'+q+'"><th scope="row">'+(q+1)+'</th>'+['A','B','C','D'].map(v=>'<td>'+bubble('I',q,v,v,!all&&selected.has(v),'Câu '+(q+1)+', '+v)+'</td>').join('')+'<td>'+whole('I',q,all)+'</td></tr>';
}
function rowII(q){
 const val=getRow('II',q).toUpperCase().replaceAll('D','Đ'),all=val==='ALL';
 return '<tr data-key-row="II:'+q+'"><th scope="row">'+(q+1)+'</th>'+['a','b','c','d'].map((l,i)=>'<td><div class="key-pair">'+bubble('II',q,i+'T','Đ',!all&&['Đ','*'].includes(val[i]),'Câu '+(q+1)+', ý '+l+', Đúng')+bubble('II',q,i+'F','S',!all&&['S','*'].includes(val[i]),'Câu '+(q+1)+', ý '+l+', Sai')+'</div></td>').join('')+'<td>'+whole('II',q,all)+'</td></tr>';
}
function shortLine(q,v,i,all,remove){
 return '<div class="key-short-line"><input type="text" inputmode="text" data-short-q="'+q+'" aria-label="Câu '+(q+1)+', đáp án '+(i+1)+'" value="'+esc(v)+'" placeholder="'+(i?'Đáp án bổ sung':'Nhập đáp án')+'"'+(all?' disabled':'')+'>'+(remove?'<button type="button" class="key-remove" data-short-remove="'+q+'" aria-label="Xóa đáp án bổ sung">×</button>':'')+'</div>';
}
function rowIII(q){
 const val=getRow('III',q),all=val.toUpperCase()==='ALL',vs=all?['']:val.split('|');
 return '<tr data-key-row="III:'+q+'"><th scope="row">'+(q+1)+'</th><td class="key-short-cell"><div data-short-group="'+q+'">'+vs.map((v,i)=>shortLine(q,v,i,all,vs.length>1)).join('')+'</div><button type="button" class="key-add" data-short-add="'+q+'"'+(all?' disabled':'')+'>+ Thêm đáp án</button></td><td>'+whole('III',q,all)+'</td></tr>';
}
function table(p){
 const heads=p==='I'?['A','B','C','D']:p==='II'?['Ý a','Ý b','Ý c','Ý d']:['Đáp án'];
 const row=p==='I'?rowI:p==='II'?rowII:rowIII;
 return '<table class="key-table key-table-'+p+'"><thead><tr><th scope="col">Câu</th>'+heads.map(h=>'<th scope="col">'+h+'</th>').join('')+'<th scope="col">Toàn câu</th></tr></thead><tbody>'+Array.from({length:count(p)},(_,q)=>row(q)).join('')+'</tbody></table>';
}
function showTab(p,focus=false){
 if(!PARTS.includes(p)||!count(p))return;
 active=p;
 for(const part of PARTS){
  const b=byId('keyTab'+part),panel=byId('keyPanel'+part);
  b.hidden=count(part)===0;b.setAttribute('aria-selected',String(part===p));b.tabIndex=part===p?0:-1;
  panel.hidden=part!==p;
 }
 if(focus)byId('keyTab'+p).focus();
}
export function refreshFlexibleKeyEditor(){
 const root=byId('flexAnswers');if(!root)return;
 const available=PARTS.filter(p=>count(p)>0);
 if(!byId('keyExam').value||!available.length){root.hidden=true;return;}
 for(const p of PARTS)byId('flex'+p).innerHTML=count(p)?table(p):'';
 showTab(available.includes(active)?active:available[0]);root.hidden=false;
}
export function setFlexibleCounts(counts){
 const root=byId('flexAnswers');if(!root)return;
 for(const p of PARTS)root.dataset['count'+p]=String(Number(counts?.[p])||0);
 refreshFlexibleKeyEditor();
}
function readShort(q){
 const row=byId('flexIII').querySelector('[data-short-group="'+q+'"]');if(!row)return;
 const values=[...row.querySelectorAll('input[data-short-q]')].map(x=>x.value.trim()).filter(Boolean);
 setRow('III',q,[...new Set(values)].join('|'));
}
function changeChoice(el){
 const p=el.dataset.fp,q=Number(el.dataset.fq),v=el.dataset.fv;
 const row=el.closest('tr');if(!row)return;
 const checks=[...row.querySelectorAll('input[data-fp]')];
 if(v==='ALL'&&el.checked){
  checks.filter(x=>x!==el).forEach(x=>x.checked=false);setRow(p,q,'ALL');
 }else if(p==='III'){
  setRow(p,q,'');
 }else{
  if(v!=='ALL')checks.find(x=>x.dataset.fv==='ALL').checked=false;
  const selected=new Set(checks.filter(x=>x.checked&&x.dataset.fv!=='ALL').map(x=>x.dataset.fv));
  setRow(p,q,p==='I'?['A','B','C','D'].filter(x=>selected.has(x)).join('|'):Array.from({length:4},(_,i)=>selected.has(i+'T')?(selected.has(i+'F')?'*':'Đ'):(selected.has(i+'F')?'S':'?')).join(''));
 }
 if(p==='III'){
  row.outerHTML=rowIII(q);
  byId('flexIII').querySelector('[data-key-row="III:'+q+'"] .key-whole')?.focus({preventScroll:true});
 }
}
export function initFlexibleKeyEditor(){
 const root=byId('flexAnswers');if(!root)return;
 root.addEventListener('click',event=>{
  const tab=event.target.closest('[data-key-tab]');if(tab){showTab(tab.dataset.keyTab);return;}
  const add=event.target.closest('[data-short-add]'),del=event.target.closest('[data-short-remove]');
  if(add){
   const q=Number(add.dataset.shortAdd),group=add.closest('td').querySelector('[data-short-group]');
   const n=group.querySelectorAll('input').length;group.insertAdjacentHTML('beforeend',shortLine(q,'',n,false,true));
   group.lastElementChild.querySelector('input').focus();
  }else if(del){
   const q=Number(del.dataset.shortRemove),group=del.closest('[data-short-group]');del.closest('.key-short-line').remove();
   if(!group.children.length)group.insertAdjacentHTML('beforeend',shortLine(q,'',0,false,false));
   readShort(q);
  }
 });
 root.addEventListener('keydown',event=>{
  const tab=event.target.closest('[data-key-tab]');if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const a=PARTS.filter(p=>count(p)>0),i=a.indexOf(active);const next=event.key==='Home'?a[0]:event.key==='End'?a.at(-1):a[(i+(event.key==='ArrowRight'?1:-1)+a.length)%a.length];event.preventDefault();showTab(next,true);
 });
 root.addEventListener('change',event=>{if(event.target.matches('[data-fp]'))changeChoice(event.target);});
 root.addEventListener('input',event=>{if(event.target.matches('[data-short-q]'))readShort(Number(event.target.dataset.shortQ));});
}
