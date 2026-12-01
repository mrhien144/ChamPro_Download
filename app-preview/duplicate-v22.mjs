export function findDuplicate(results,examId,student,sbd){const raw=String(sbd??'').trim();return results.find(r=>r.examId===examId&&((student?.id&&r.studentId===student.id)||(/^\d+$/.test(raw)&&[r.rawSbd,r.sbd].some(x=>String(x??'')===raw))))||null;}
export function hasScore(r){return Boolean(r&&!r.pendingCode&&r.score!==null&&r.score!==undefined&&Number.isFinite(Number(r.score)));}
