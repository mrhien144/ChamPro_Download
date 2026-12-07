// Android v30: explicit, ID-scoped deletion. Never delete students or other subjects.
export function deletionPlan(db,{examId=null,resultIds=[]}={}){
 const selected=new Set(resultIds),examIds=examId?[examId]:[];
 const removed=db.results.filter(r=>selected.has(r.id)||(examId&&r.examId===examId));
 const ids=new Set(removed.map(r=>r.id));
 return {...db,exams:db.exams.filter(e=>!examIds.includes(e.id)),results:db.results.filter(r=>!ids.has(r.id)),
 deletedExamIds:[...new Set([...(db.deletedExamIds||[]),...examIds])],
 deletedResultIds:[...new Set([...(db.deletedResultIds||[]),...ids])]};
}
export function retainDeletionGuards(previous,next){
 const exams=new Set([...(previous.deletedExamIds||[]),...(next.deletedExamIds||[])]),ids=new Set([...(previous.deletedResultIds||[]),...(next.deletedResultIds||[])]);
 // A server exam deletion must also remove its dependent results.
 const live=new Set(next.exams.map(e=>e.id));for(const e of previous.exams)if(!live.has(e.id))exams.add(e.id);
 for(const r of previous.results)if(exams.has(r.examId)||!next.results.some(x=>x.id===r.id))ids.add(r.id);
 for(const r of next.results)if(exams.has(r.examId))ids.add(r.id);
 return {...next,exams:next.exams.filter(e=>!exams.has(e.id)),results:next.results.filter(r=>!exams.has(r.examId)&&!ids.has(r.id)),deletedExamIds:[...exams],deletedResultIds:[...ids]};
}
export function purgeLegacyOrphans(db){
 const live=new Set(db.exams.map(e=>e.id));let next=db;
 for(const examId of new Set(db.results.filter(r=>r.examId&&!live.has(r.examId)).map(r=>r.examId)))next=deletionPlan(next,{examId});
 return next;
}
