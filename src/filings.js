import {clientScope,canReadClient,canReadManagedFiling,managerFilingScope} from "./permissions.js";
import {validCalendarDate} from "./domain.js";

const kinds=new Set(["return","challan","acknowledgement","certificate","other"]);
function indiaDate(now){return new Date(now.getTime()+19_800_000).toISOString().slice(0,10);}

export function validateFiling(data,clean,now=new Date()){
 const kind=typeof data.kind==="string"?data.kind:"";
 const reference=clean(data.reference,180),filed_on=clean(data.filed_on,10);
 const evidence_location=clean(data.evidence_location,300),note=clean(data.note,500);
 if(!kinds.has(kind)||!reference||!evidence_location||!validCalendarDate(filed_on)||filed_on>indiaDate(now))return null;
 return {kind,reference,filed_on,evidence_location,note};
}

export async function handleFilings(request,env,user,deps){
 const {output,fail,clean,audit,id,iso,bodyJSON}=deps;
 if(user.role!=="principal"&&user.role!=="manager")return fail("Principal or manager permission required",403);
 const db=env.DB,url=new URL(request.url),scope=clientScope(user,"c"),firm=user.firm_id;
 if(url.pathname==="/api/filings"&&request.method==="GET"){
  const search=clean(url.searchParams.get("q"),120);
  const raw=Number(url.searchParams.get("page")||0),page=Number.isSafeInteger(raw)?Math.max(0,Math.min(raw,10000)):0;
  const filter=url.searchParams.get("filter");
  const filters={
   unrecorded:"evidence_count=0",
   awaiting:"t.filing_required=1 AND filed=0",
   filed:"filed=1"
  };
  if(filter&&filter!=="all"&&!Object.hasOwn(filters,filter))return fail("Unknown evidence filter");
  const terms=filters[filter]?" AND "+filters[filter]:"";
  const filingScope=managerFilingScope(user);
  const query=" FROM tasks t JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id WHERE t.firm_id=? AND c.archived_at IS NULL AND ("+scope.sql+" OR ("+filingScope.sql+")) AND t.status='done'"+terms+(search?" AND (c.name LIKE ? OR t.title LIKE ? OR t.period LIKE ?)":"");
  const args=[firm,...scope.args,...filingScope.args,...(search?Array(3).fill("%"+search+"%"):[])];
  const select=`SELECT t.id,t.title,t.period,t.service,t.due_date,t.filing_required,c.name AS client_name,
   (SELECT COUNT(*) FROM filing_evidence f WHERE f.firm_id=t.firm_id AND f.task_id=t.id) AS evidence_count,
   EXISTS(SELECT 1 FROM filing_evidence f WHERE f.firm_id=t.firm_id AND f.task_id=t.id AND f.confirms_filing=1) AS filed`;
  const rows=(await db.prepare(select+query+" ORDER BY t.completed_at DESC,t.id LIMIT 51 OFFSET ?").bind(...args,page*50).all()).results;
  return output({rows:rows.slice(0,50),page,has_more:rows.length>50});
 }
 const match=url.pathname.match(/^\/api\/filings\/([a-f0-9-]+)$/);
 if(!match)return fail("Not found",404);
 const task=await db.prepare("SELECT id,client_id,status,filing_required FROM tasks WHERE id=? AND firm_id=?").bind(match[1],firm).first();
 if(!task||(!(await canReadClient(db,user,task.client_id))&&!(await canReadManagedFiling(db,user,task.id))))return fail("Assignment not found",404);
 if(request.method==="GET"){
  const entries=(await db.prepare(`SELECT f.id,f.kind,f.reference,f.filed_on,f.evidence_location,f.note,f.created_at,f.confirms_filing,u.name AS recorded_by
   FROM filing_evidence f JOIN users u ON u.id=f.recorded_by AND u.firm_id=f.firm_id
   WHERE f.firm_id=? AND f.task_id=? ORDER BY f.confirms_filing DESC,f.created_at DESC,f.id DESC LIMIT 100`).bind(firm,task.id).all()).results;
  return output({entries,filing_required:task.filing_required});
 }
 if(request.method==="PATCH"){
  const data=await bodyJSON(request);
  if(typeof data.filing_required!=="boolean")return fail("Filing requirement must be true or false");
  const required=data.filing_required?1:0;
  if(task.filing_required===required)return output({ok:true});
  const [change]=await db.batch([
   db.prepare(`UPDATE tasks SET filing_required=?,updated_at=? WHERE firm_id=? AND id=? AND filing_required!=?
    AND NOT EXISTS (SELECT 1 FROM filing_evidence f WHERE f.firm_id=tasks.firm_id AND f.task_id=tasks.id AND f.confirms_filing=1)`)
    .bind(required,iso(),firm,task.id,required),
   await audit(db,user,"changed_filing_requirement","task",task.id,{filing_required:data.filing_required},true)
  ]);
  return change.meta.changes?output({ok:true}):fail("Filing state changed. Refresh the assignment before changing it.",409);
 }
 if(request.method==="POST"){
  if(task.status!=="done")return fail("Complete the assignment before recording filing evidence",409);
  const data=await bodyJSON(request);
  const filing=validateFiling(data,clean);
  if(!filing)return fail("Enter an evidence type, reference, non-future filing date and evidence location");
  if(data.confirms_filing!==undefined&&typeof data.confirms_filing!=="boolean")return fail("Filing confirmation must be true or false");
  const confirms=data.confirms_filing===true;
  if(confirms&&(!task.filing_required||filing.kind!=="acknowledgement"))return fail("Confirm only a required filing using its acknowledgement");
  const existing=confirms?await db.prepare(`SELECT id,confirmed.confirms_filing,confirmed.filed_on,confirmed.evidence_location
   FROM filing_evidence confirmed WHERE firm_id=? AND task_id=? AND kind='acknowledgement' AND reference=?`)
   .bind(firm,task.id,filing.reference).first():null;
  if(existing?.confirms_filing)return fail("This acknowledgement already confirms the filing",409);
  if(existing&&(existing.filed_on!==filing.filed_on||existing.evidence_location!==filing.evidence_location))
   return fail("The acknowledgement is already recorded with another date or evidence location",409);
  const recordId=existing?.id??id(),at=iso();
  const changeEvidence=existing?db.prepare(`UPDATE filing_evidence SET confirms_filing=1 WHERE firm_id=? AND task_id=? AND id=? AND confirms_filing=0
   AND EXISTS(SELECT 1 FROM tasks t WHERE t.firm_id=filing_evidence.firm_id AND t.id=filing_evidence.task_id AND t.status='done' AND t.filing_required=1)`)
   .bind(firm,task.id,recordId):db.prepare(`INSERT INTO filing_evidence(id,firm_id,task_id,kind,reference,filed_on,evidence_location,note,recorded_by,created_at,confirms_filing)
     SELECT ?,t.firm_id,t.id,?,?,?,?,?,?,?,? FROM tasks t WHERE t.firm_id=? AND t.id=? AND t.status='done' AND (?=0 OR t.filing_required=1)`)
     .bind(recordId,filing.kind,filing.reference,filing.filed_on,filing.evidence_location,filing.note,user.id,at,Number(confirms),firm,task.id,Number(confirms));
  try{
   const [change]=await db.batch([
    changeEvidence,
    await audit(db,user,confirms?"confirmed_filing":"recorded","filing_evidence",recordId,{task_id:task.id,kind:filing.kind},true)
   ]);
   if(!change.meta.changes)return fail("Assignment changed. Refresh before recording evidence.",409);
  }catch(e){
   if(/UNIQUE constraint failed/i.test(String(e)))return fail(confirms?"A filing confirmation or this acknowledgement already exists":"This evidence reference is already recorded for this assignment",409);
   throw e;
  }
  return output({id:recordId},existing?200:201);
 }
 return fail("Not found",404);
}
