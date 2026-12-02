// PDF vector coordinates, Bộ GD 2025 - CV1239, page 1; units = PDF points.
export const markers=[[18.969,15.55],[573.861,15.231],[574.03,816.527],[18.853,816.552]];
export const pageSize=[589.606323,841.889771];
const row=(xs,y)=>xs.map(x=>[x,y]);
const digits=(xs,start)=>xs.map(x=>Array.from({length:10},(_,i)=>[x,start+16.556*i]));
const ix=[[63.98,87.64,111.30,134.69],[197.20,220.87,244.53,267.91],[330.43,354.09,377.75,401.14],[463.66,487.32,510.98,534.37]];
const iix=[[64.18,87.44],[111.23,134.92],[196.78,220.76],[244.26,267.96],[330.30,353.85],[377.78,401.18],[463.24,486.93],[510.44,534.37]];
const iiix=[[60.92,75.09,89.26,103.44],[145.96,160.13,174.30,188.48],[230.99,245.17,259.34,273.51],[316.03,330.21,344.38,358.55],[401.07,415.25,429.42,443.59],[486.11,500.29,514.46,528.63]];
export const ministryLayout={mode:'moet',page_size:pageSize,markers,candidate_no:digits([413.12,424.46,435.91,447.36,458.82,470.27,481.72,493.06],96.28),exam_code:digits([515.93,527.27,538.68,550.26],96.31),parts:{
 I:Array.from({length:40},(_,i)=>row(ix[Math.floor(i/10)],309.11+14.174*(i%10))),
 II:iix.map(xs=>Array.from({length:4},(_,j)=>row(xs,508.49+14.174*j))),
 III:iiix.map(xs=>xs.map((x,c)=>[...(c===0?[[x,615.59,'-']]:c<3?[[x,631.39,',']]:[]),...Array.from({length:10},(_,d)=>[x,[647.19,662.86,678.78,694.58,710.38,726.17,741.97,757.77,773.56,789.36][d],String(d)])]))
}};
export function decodeColumns(values,{required=0,leftAligned=false}={}){
 const v=values.map(x=>String(x??''));const first=v.findIndex(Boolean),last=v.findLastIndex(Boolean);
 if(first<0)return {value:'',valid:false};
 const used=v.slice(first,last+1);
 const valid=(!required||used.length===required)&&(!leftAligned||first===0)&&used.every(x=>/^\d$/.test(x));
 return {value:used.join(''),valid};
}
export function decodeShort(values){
 const v=values.map(x=>String(x??''));if(v.every(x=>!x))return {value:'',valid:true};
 const value=v.join(''),last=v.findLastIndex(Boolean);
 return {value,valid:v.slice(0,last+1).every(Boolean)&&/^-?\d+(?:,\d+)?$/.test(value)};
}
