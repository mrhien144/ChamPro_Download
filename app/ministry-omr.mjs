import {ministryLayout,decodeColumns,decodeShort} from './ministry-layout.mjs';
// Separate reader: original v17 engines and timing remain untouched.
function projection(from,to){
 const a=[];
 for(let i=0;i<4;i++){const [x,y]=from[i],[u,v]=to[i];a.push([x,y,1,0,0,0,-x*u,-y*u,u],[0,0,0,x,y,1,-x*v,-y*v,v]);}
 for(let i=0;i<8;i++){let p=i;for(let j=i+1;j<8;j++)if(Math.abs(a[j][i])>Math.abs(a[p][i]))p=j;
 if(Math.abs(a[p][i])<1e-9)throw Error('Mốc phiếu không hợp lệ');
 [a[p],a[i]]=[a[i],a[p]];const d=a[i][i];for(let k=i;k<9;k++)a[i][k]/=d;
 for(let j=0;j<8;j++)if(j!==i){const f=a[j][i];for(let k=i;k<9;k++)a[j][k]-=f*a[i][k];}}
 const h=a.map(r=>r[8]);return (x,y)=>{const d=h[6]*x+h[7]*y+1;return [(h[0]*x+h[1]*y+h[2])/d,(h[3]*x+h[4]*y+h[5])/d];};
}
export function readMinistrySheet(canvas,markers,counts,layout=ministryLayout){
 const ratio=Math.min(1,1800/Math.max(canvas.width,canvas.height)),w=Math.round(canvas.width*ratio),h=Math.round(canvas.height*ratio);
 const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(canvas,0,0,w,h);
 const pixels=g.getImageData(0,0,w,h).data,map=projection(layout.markers,markers.map(p=>p.map(x=>x*ratio))),uncertain=[];
 // Red-channel sampling suppresses the PDF's pink printing (including
 // the preprinted digits in SBD), while retaining graphite/black ink.
 function sample(x,y){const [u,v]=map(x,y),a=Math.round(u),b=Math.round(v);if(a<0||b<0||a>=w||b>=h)return null;const i=(b*w+a)*4;return Math.max(pixels[i],pixels[i+1],pixels[i+2]);}
 function ink(pt){const [x,y]=pt,inside=[],outside=[];
 for(const dy of [-1.8,-.9,0,.9,1.8])for(const dx of [-1.8,-.9,0,.9,1.8])if(dx*dx+dy*dy<=3.5)inside.push(sample(x+dx,y+dy));
 for(const [dx,dy] of [[-5.4,0],[5.4,0],[0,-5.4],[0,5.4],[-4.5,-4.5],[4.5,4.5],[-4.5,4.5],[4.5,-4.5]])outside.push(sample(x+dx,y+dy));
 if(inside.some(x=>x===null)||outside.some(x=>x===null))return NaN;
 outside.sort((a,b)=>a-b);const bg=(outside[3]+outside[4])/2;return Math.max(0,(bg-inside.reduce((a,b)=>a+b,0)/inside.length)/Math.max(bg,80));}
 function choose(points,alphabet){
 const ranks=points.map((p,i)=>({value:alphabet[i],ink:ink(p)})).sort((a,b)=>b.ink-a.ink);
 if(ranks.some(r=>!Number.isFinite(r.ink)))return '?';
 const a=ranks[0],b=ranks[1];if(!a||a.ink<.13)return '';
 if(a.ink<.23||(b&&a.ink-b.ink<.12))return '?';return a.value;
 }
 function series(groups,label){return groups.map((p,i)=>{const v=choose(p,'0123456789');if(v==='?')uncertain.push(label+' '+(i+1));return v;});}
 const s=decodeColumns(series(layout.candidate_no,'SBD'));
 const k=decodeColumns(series(layout.exam_code,'Mã đề'),{required:4});
 if(!s.valid)uncertain.push('SBD chưa rõ hoặc có ô trống ở giữa');
 if(!k.valid)uncertain.push('Mã đề chưa đủ 4 chữ số đã tô');
 const I=layout.parts.I.slice(0,counts.I).map((p,i)=>{const v=choose(p,'ABCD');if(v==='?')uncertain.push('Phần I câu '+(i+1));return v;});
 const II=layout.parts.II.slice(0,counts.II).map((q,i)=>q.map((p,j)=>{const v=choose(p,'ĐS');if(v==='?')uncertain.push('Phần II câu '+(i+1)+'abcd'[j]);return v||' ';}).join(''));
 const IIIColumns=[],III=layout.parts.III.slice(0,counts.III).map((q,i)=>{const cols=q.map(p=>choose(p,p.map(x=>x[2])));IIIColumns.push(cols);
 const a=decodeShort(cols);if(!a.valid)uncertain.push('Phần III câu '+(i+1)+' chưa rõ');return a.value;});
 return {sbd:s.valid?s.value:'',examCode:k.value,I,II,III,IIIColumns,codeConfidence:k.valid?1:0,sbdUnclear:!s.valid,confidence:uncertain.length?.7:1,uncertain,markers,form:'moet',photoWidth:canvas.width,photoHeight:canvas.height,engine:'CV1239 PDF OMR'};
}
