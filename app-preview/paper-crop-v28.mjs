import {ministryLayout} from './ministry-layout.mjs';
const PAGES={
 moet:{width:ministryLayout.page_size[0],height:ministryLayout.page_size[1],markers:ministryLayout.markers},
 three:{width:1024,height:1536,markers:[[84.5,96.5],[964.4,105.5],[944.4,1401.6],[70.4,1389.5]]},
 '120':{width:1024,height:1536,markers:[[150,480],[737,485],[745,1375],[121,1375]]}
};
function homography(from,to){
 if(!Array.isArray(to)||to.length!==4||to.some(p=>!Array.isArray(p)||p.length<2||p.some(v=>!Number.isFinite(Number(v)))))return null;
 const m=[];
 for(let i=0;i<4;i++){
  const [x,y]=from[i],[u,v]=to[i];
  m.push([x,y,1,0,0,0,-x*u,-y*u,u]);
  m.push([0,0,0,x,y,1,-x*v,-y*v,v]);
 }
 for(let i=0;i<8;i++){
  let pivot=i;
  for(let j=i+1;j<8;j++)if(Math.abs(m[j][i])>Math.abs(m[pivot][i]))pivot=j;
  if(Math.abs(m[pivot][i])<1e-8)return null;
  [m[i],m[pivot]]=[m[pivot],m[i]];
  const factor=m[i][i];for(let k=i;k<9;k++)m[i][k]/=factor;
  for(let j=0;j<8;j++)if(j!==i){
   const f=m[j][i];for(let k=i;k<9;k++)m[j][k]-=f*m[i][k];
  }
 }
 const h=m.map(row=>row[8]);
 return (x,y)=>{
  const denom=h[6]*x+h[7]*y+1;
  if(Math.abs(denom)<1e-7)return [NaN,NaN];
  return [(h[0]*x+h[1]*y+h[2])/denom,(h[3]*x+h[4]*y+h[5])/denom];
 };
}
function area(points){
 let total=0;
 for(let i=0;i<4;i++){const a=points[i],b=points[(i+1)%4];total+=a[0]*b[1]-b[0]*a[1];}
 return Math.abs(total/2);
}
/* Map two source points to two destination points in a triangle without
 * modifying any pixels in the original archived photo. */
function triangle(ctx,src,from,to){
 const [s0,s1,s2]=from,[d0,d1,d2]=to;
 const sx1=s1[0]-s0[0],sy1=s1[1]-s0[1],sx2=s2[0]-s0[0],sy2=s2[1]-s0[1];
 const dx1=d1[0]-d0[0],dy1=d1[1]-d0[1],dx2=d2[0]-d0[0],dy2=d2[1]-d0[1];
 const det=sx1*sy2-sx2*sy1;
 if(Math.abs(det)<1e-7)return;
 const a=(dx1*sy2-dx2*sy1)/det,c=(dx2*sx1-dx1*sx2)/det;
 const b=(dy1*sy2-dy2*sy1)/det,d=(dy2*sx1-dy1*sx2)/det;
 const e=d0[0]-a*s0[0]-c*s0[1],f=d0[1]-b*s0[0]-d*s0[1];
 ctx.save();
 ctx.beginPath();
 // Slight overlap removes anti-aliased seams between adjacent mesh cells.
 const mx=(d0[0]+d1[0]+d2[0])/3,my=(d0[1]+d1[1]+d2[1])/3;
 for(let i=0;i<3;i++){
  const p=to[i],length=Math.hypot(p[0]-mx,p[1]-my)||1;
  const x=p[0]+(p[0]-mx)*.55/length,y=p[1]+(p[1]-my)*.55/length;
  if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
 }
 ctx.closePath();ctx.clip();
 ctx.setTransform(a,b,c,d,e,f);
 ctx.drawImage(src,0,0);
 ctx.restore();
}
export function paperCanvas(original,stored){
 const spec=PAGES[stored.form]||PAGES.three;
 const project=homography(spec.markers,stored.markers);
 if(!project)return null;
 const corners=[[0,0],[spec.width,0],[spec.width,spec.height],[0,spec.height]].map(p=>project(...p));
 if(corners.some(p=>p.some(v=>!Number.isFinite(v))))return null;
 const minX=Math.min(...corners.map(p=>p[0])),maxX=Math.max(...corners.map(p=>p[0]));
 const minY=Math.min(...corners.map(p=>p[1])),maxY=Math.max(...corners.map(p=>p[1]));
 // Reject implausible geometry rather than show an empty/cut-off page.
 if(area(corners)<original.width*original.height*.025||
    maxX-minX<80||maxY-minY<100||
    minX < -original.width*.15||minY < -original.height*.15||
    maxX > original.width*1.15||maxY > original.height*1.15)return null;
 const result=document.createElement('canvas');
 result.width=1200;result.height=Math.round(1200*spec.height/spec.width);
 const g=result.getContext('2d',{alpha:false});
 g.fillStyle='#fff';g.fillRect(0,0,result.width,result.height);
 const cols=8,rows=12;
 for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
  const x0=col*spec.width/cols,x1=(col+1)*spec.width/cols;
  const y0=row*spec.height/rows,y1=(row+1)*spec.height/rows;
  const source=[project(x0,y0),project(x1,y0),project(x1,y1),project(x0,y1)];
  const dest=[[x0*result.width/spec.width,y0*result.height/spec.height],
   [x1*result.width/spec.width,y0*result.height/spec.height],
   [x1*result.width/spec.width,y1*result.height/spec.height],
   [x0*result.width/spec.width,y1*result.height/spec.height]];
  triangle(g,original,[source[0],source[1],source[2]],[dest[0],dest[1],dest[2]]);
  triangle(g,original,[source[0],source[2],source[3]],[dest[0],dest[2],dest[3]]);
 }
 return result;
}

export function normalizedMarkers(form,canvas){const spec=PAGES[form];if(!spec)throw Error('Loại phiếu không hợp lệ');return spec.markers.map(([x,y])=>[x*canvas.width/spec.width,y*canvas.height/spec.height]);}
export function usableMarks(m){if(!Array.isArray(m)||m.length!==4||m.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))return false;let sign=0;for(let i=0;i<4;i++){const a=m[i],b=m[(i+1)%4],c=m[(i+2)%4],cross=(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);if(!cross||(sign&&Math.sign(cross)!==sign))return false;sign=Math.sign(cross);}return area(m)>100;}
