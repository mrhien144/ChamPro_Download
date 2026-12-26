/** User-confirmed exam cascade. Never infer deletion from a missing record. */
export function removeExamData(db,examId) {
 if(typeof examId!=='string'||!/^[a-zA-Z0-9:_-]{1,100}$/.test(examId))throw Error('Mã kỳ kiểm tra không hợp lệ');
 const removed=db.results.filter(r=>r.examId===examId).map(r=>r.id);
 return {next:{...db,exams:db.exams.filter(e=>e.id!==examId),results:db.results.filter(r=>r.examId!==examId)},removed};
}
export function isExplicitPurge(r){return Boolean(r?.deletedAt&&r.payload?.purged===true&&['exam','result'].includes(r.kind));}
