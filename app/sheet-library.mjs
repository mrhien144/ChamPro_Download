const cards=[...document.querySelectorAll('#page-sheets [data-family]')];
const seq=new WeakMap();
async function update(card){
 const n=(seq.get(card)||0)+1;seq.set(card,n);
 const family=card.dataset.family,digits=card.querySelector('[data-digits]')?.value||'4',name=family==='cv1239'?'cv1239':family+'-'+digits;
 const url='./sheets/'+name+'.pdf',img=card.querySelector('img'),status=card.querySelector('[data-status]'),a=card.querySelector('[data-download]'),missing=card.querySelector('[data-unavailable]');
 img.hidden=true;status.hidden=false;status.textContent='Đang kiểm tra tệp mẫu...';a.hidden=true;missing.hidden=false;
 try{const r=await fetch(url,{method:'HEAD',cache:'no-cache'});if(seq.get(card)!==n)return;if(!r.ok||!String(r.headers.get('content-type')).includes('pdf'))throw Error('Missing PDF');a.href=url;a.download=family==='hiensoft'?'Phieu HienSoft.pdf':name+'.pdf';a.hidden=false;missing.hidden=true;
 img.onload=()=>{if(seq.get(card)===n){img.hidden=false;status.hidden=true;}};
 img.onerror=()=>{if(seq.get(card)===n){img.hidden=true;status.hidden=false;status.textContent='Bạn có thể tải PDF để xem phiếu.';}};
 img.src='./sheets/'+name+'.png';
 }catch(e){if(seq.get(card)===n)status.textContent='Tệp PDF gốc chưa được tải lên máy chủ.';}
}
for(const card of cards)card.querySelector('[data-digits]')?.addEventListener('change',()=>update(card));
document.querySelector('[data-page="sheets"]').addEventListener('click',()=>cards.forEach(update));