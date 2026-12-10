// HienSoft PDF page 1: vector coordinates in points, 938 actual bubbles.
import {readSheet} from './omr-native.mjs';
import {decodeColumns,decodeShort} from './ministry-layout.mjs';
const ix=[65.197,83.764,102.331,120.898,172.573,191.14,209.707,228.274,279.95,298.517,317.083,335.65,387.326,405.893,424.46,443.027,494.702,513.269,531.836,550.403];
const iy=[261.638,272.693,283.748,294.803,305.858,316.913,327.969,339.024,350.079,361.134,372.189,383.244,394.299,405.354,416.409,427.465,438.52,449.575,460.63,471.685,482.74,493.795,504.85,515.906];
const iix=[61.228,79.37,99.819,119.378,168.605,186.746,207.196,226.755,275.981,294.123,314.572,334.131,383.357,401.499,421.948,441.507,490.734,508.876,529.325,548.884];
const iiix=[58.394,75.559,92.724,109.89,146.74,163.906,181.071,198.236,235.087,252.252,269.417,286.583,323.433,340.598,357.764,374.929,411.78,428.945,446.11,463.276,500.126,517.291,534.457,551.622];
const sy=[89.759,100.899,112.039,123.18,134.32,145.46,156.6,167.74,178.88,190.02];
const dy=[691.654,703.984,716.315,728.646,740.976,753.307,765.638,777.969,790.299,802.63];
const digits=xs=>xs.map(x=>sy.map(y=>[x,y]));
export const hiensoftLayout={mode:'hiensoft',page_size:[595.275574,841.889771],markers:[[19.559,19.559],[575.717,19.559],[575.717,821.764],[19.559,821.764]],candidate_no:digits([405.638,417.543,429.449,441.354,453.26,465.165,477.071,488.976]),exam_code:digits([519.024,530.929,542.835,554.74]),parts:{
 I:Array.from({length:120},(_,q)=>ix.slice(Math.floor(q/24)*4,Math.floor(q/24)*4+4).map(x=>[x,iy[q%24]])),
 II:Array.from({length:10},(_,q)=>[576,588.047,600.095,612.142].map(y=>iix.slice(q*2,q*2+2).map(x=>[x,y]))),
 III:Array.from({length:6},(_,q)=>iiix.slice(q*4,q*4+4).map((x,c)=>[...(c===0?[[x,666.992,'-']]:c===1||c===2?[[x,679.323,',']]:[]),...dy.map((y,d)=>[x,y,String(d)])]))
}};
const locatorLayout={...hiensoftLayout,candidate_no:[],exam_code:[],parts:{}};
function project(from,to){
 const a=[];for(let i=0;i<4;i++){const [x,y]=from[i],[u,v]=to[i];a.push([x,y,1,0,0,0,-x*u,-y*u,u],[0,0,0,x,y,1,-x*v,-y*v,v]);}
 for(let i=0;i<8;i++){let p=i;for(let j=i+1;j<8;j++)if(Math.abs(a[j][i])>Math.abs(a[p][i]))p=j;if(Math.abs(a[p][i])<1e-8)throw Error('Mốc phiếu HienSoft không hợp lệ');[a[p],a[i]]=[a[i],a[p]];const d=a[i][i];for(let k=i;k<9;k++)a[i][k]/=d;for(let j=0;j<8;j++)if(j!==i){const f=a[j][i];for(let k=i;k<9;k++)a[j][k]-=f*a[i][k];}}
 const h=a.map(r=>r[8]);return (x,y)=>{const d=h[6]*x+h[7]*y+1;return [(h[0]*x+h[1]*y+h[2])/d,(h[3]*x+h[4]*y+h[5])/d];};
}
export function readHienSoft(canvas,counts){
 const {markers}=readSheet(canvas,locatorLayout,null,{I:0,II:0,III:0});
 const w=canvas.width,h=canvas.height,pixels=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data,map=project(hiensoftLayout.markers,markers);
 function sample(x,y){const [u,v]=map(x,y),a=Math.round(u),b=Math.round(v);if(a<0||b<0||a>=w||b>=h)return NaN;const i=(b*w+a)*4;return Math.max(pixels[i],pixels[i+1],pixels[i+2]);}
 // Extra square markers and asymmetric right-hand timing bars distinguish this form from other A4 sheets and inverted orientation.
 const square=([x,y])=>[[-2,-2],[2,-2],[0,0],[-2,2],[2,2]].filter(([a,b])=>sample(x+a,y+b)<125).length>=4;
 const marks=[231.024,534.331,633.543].flatMap(y=>[[19.559,y],[575.717,y]]);
 const timing=[61.583,85.961,97.101,108.241,119.381,130.521,141.661,152.802,163.942,175.082,186.222];
 if(marks.filter(square).length<5||timing.filter(y=>sample(575.717,y)<145).length<8)throw Error('Không đúng mẫu phiếu HienSoft hoặc thiếu mốc định vị');
 const uncertain=[];
 function ink([x,y]){let sum=0,n=0;for(const dy of [-2,0,2])for(const dx of [-2,0,2]){sum+=sample(x+dx,y+dy);n++;}const bg=[[-5,0],[5,0],[0,-5],[0,5],[-4,-4],[4,4],[-4,4],[4,-4]].map(([a,b])=>sample(x+a,y+b)).sort((a,b)=>a-b);const base=(bg[3]+bg[4])/2;return Math.max(0,(base-sum/n)/Math.max(base,80));}
 function choose(points,alphabet){let a=-1,b=-1,idx=-1;for(let i=0;i<points.length;i++){const v=ink(points[i]);if(!Number.isFinite(v))return '?';if(v>a){b=a;a=v;idx=i;}else if(v>b)b=v;}if(a<.13)return '';if(a<.23||a-b<.12)return '?';return alphabet[idx];}
 const series=(groups,label)=>groups.map((p,i)=>{const v=choose(p,'0123456789');if(v==='?')uncertain.push(label+' '+(i+1));return v;});
 const s=decodeColumns(series(hiensoftLayout.candidate_no,'SBD')),k=decodeColumns(series(hiensoftLayout.exam_code,'Mã đề'),{required:4});
 if(!s.valid)uncertain.push('SBD chưa rõ');if(!k.valid)uncertain.push('Mã đề chưa đủ 4 số');
 const I=hiensoftLayout.parts.I.slice(0,counts.I).map((p,i)=>{const v=choose(p,'ABCD');if(v==='?')uncertain.push('Phần I câu '+(i+1));return v;});
 const II=hiensoftLayout.parts.II.slice(0,counts.II).map((q,i)=>q.map((p,j)=>{const v=choose(p,'ĐS');if(v==='?')uncertain.push('Phần II câu '+(i+1)+'abcd'[j]);return v||' ';}).join(''));
 const IIIColumns=[],III=hiensoftLayout.parts.III.slice(0,counts.III).map((q,i)=>{const cols=q.map(p=>choose(p,p.map(x=>x[2])));IIIColumns.push(cols);const a=decodeShort(cols);if(!a.valid){uncertain.push('Phần III câu '+(i+1)+' chưa rõ');return '?';}return a.value;});
 return {sbd:s.valid?s.value:'',examCode:k.value,I,II,III,IIIColumns,codeConfidence:k.valid?1:0,sbdUnclear:!s.valid,confidence:uncertain.length?.7:1,uncertain,markers,form:'hiensoft',photoWidth:w,photoHeight:h,engine:'HienSoft PDF vector OMR'};
}
