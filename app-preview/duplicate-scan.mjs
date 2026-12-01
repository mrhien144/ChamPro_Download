// No network or database writes. Match within the selected exam/subject.
export function findExistingResult(results,examId,student,sbd){
 const raw=String(sbd??'').trim();
 return results.find(r=>r.examId===examId&&((student?.id&&r.studentId===student.id)||(/^\d+$/.test(raw)&&[r.rawSbd,r.sbd].some(x=>String(x??'')===raw))))||null;
}
export function isScored(record){return Boolean(record&&!record.pendingCode&&record.score!==null&&record.score!==undefined&&Number.isFinite(Number(record.score)));}
export function shouldReleaseScan(lastSeen,now,delay=1000){return now-lastSeen>=delay;}
