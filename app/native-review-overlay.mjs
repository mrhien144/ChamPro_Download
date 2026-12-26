import {NATIVE_MARKS} from './native-review-geometry.mjs';
import {equalShort} from './grader.mjs';
const margins=[12.018497,12.036901,8.840324,8.822781,14.083701,14.083701];
const bottoms=[1452.753123,1427.736528,1426.741579,1425.775592,1446.934317,1446.934317];
const heights=[1464,1440,1436,1434,1462,1462];
export function nativePhotoForm(stored,width,height){
 const f=stored.form==='three'?(stored.digits===4?1:0):stored.form==='moet'?2:stored.form==='hiensoft'?3:stored.form==='120'?(stored.digits===4?5:4):-1;
 if(f<0||width!==1000||height!==heights[f]||Number(stored.angle||0)!==0)return -1;
 const m=margins[f],y=bottoms[f],expected=[[m,m],[1000-m,m],[1000-m,y],[m,y]];
 return Array.isArray(stored.markers)&&stored.markers.length===4&&expected.every((p,i)=>Array.isArray(stored.markers[i])&&p.every((v,j)=>Math.abs(v-stored.markers[i][j])<.2))?f:-1;
}
export function nativeReviewRings(form,record,exam){
 const k=exam?.keys?.[record.examCode];if(!k||!NATIVE_MARKS[form])return [];
 const rows=[],parts=['I','II','III'];
 for(const [p,q,col,c,x,y,r] of NATIVE_MARKS[form]){
  const part=parts[p-1];if(q>=(exam.counts?.[part]||0))continue;
  const raw=String(record.answers?.[part]?.[q]??'').toUpperCase().replaceAll('Đ','D').replaceAll('.',',');
  const key=String(k[part]?.[q]??'').toUpperCase().replaceAll('Đ','D').replaceAll('.',',');
  if(!key)continue;
  const all=key==='ALL';let chosen=false,expected=false,right=false;
  if(p===1){
   const choices=raw.split(/[+|;/]/),valid=key.split(/[|;/]/);
   chosen=choices.includes(c);expected=!all&&valid.includes(c);right=all||choices.length===1&&valid.includes(raw);
  }else if(p===2){
   const want=key[col],have=raw[col];chosen=have===c;expected=!all&&(want===c||want==='*'||want==='B');right=all||want==='F'||(have==='D'||have==='S')&&(want===have||want==='*'||want==='B');
  }else{
   const have=record.answers?.IIIColumns?.[q]?.[col]??raw[col];
   const accepted=key.split('|'),want=accepted.slice().sort((a,b)=>[...b].filter((v,i)=>raw[i]===v).length-[...a].filter((v,i)=>raw[i]===v).length)[0];chosen=have===c;expected=!all&&want[col]===c;right=all||accepted.some(v=>equalShort(raw,v));
  }
  if(chosen||expected&&!right)rows.push({x,y,r,color:chosen?(right?'#00aa3c':'#e0232d'):'#ffb900'});
 }
 return rows;
}
export function drawNativeReview(ctx,form,record,exam){
 for(const {x,y,r,color} of nativeReviewRings(form,record,exam)){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.strokeStyle=color;ctx.lineWidth=2.8;ctx.stroke();}
}
