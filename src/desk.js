import {clientScope,managerFilingScope,staffReviewScope} from "./permissions.js";

const pageSize=30;
const pendingDocuments="d.status IN ('missing','requested','rejected')";
const unverifiedDocuments="d.status='received'";
const confirmedFiling="EXISTS (SELECT 1 FROM filing_evidence f WHERE f.firm_id=t.firm_id AND f.task_id=t.id AND f.confirms_filing=1)";
const notFiled="t.status='done' AND t.filing_required=1 AND NOT "+confirmedFiling;
const counts="SELECT COUNT(*) FROM documents d WHERE d.firm_id=t.firm_id AND d.task_id=t.id AND ";
const filters={
 overdue:"(t.status!='done' OR ("+notFiled+")) AND t.due_date<?",
 chase:"t.status!='done' AND missing_count>0",
 review:"t.status='review'",
 filing:notFiled,
 unassigned:"t.status!='done' AND assignee.id IS NULL",
 filed:"t.status='done' AND "+confirmedFiling
};
const dateInIndia=()=>new Date(Date.now()+19_800_000).toISOString().slice(0,10);

export async function handleDesk(request,db,user,{output,fail,clean}){
 const url=new URL(request.url);
 const scope=clientScope(user,"c"),staff=user.role==="staff",manager=user.role==="manager";
 const reviewScope=staffReviewScope(user);
 const filingScope=managerFilingScope(user);
 const visible=staff?"(("+scope.sql+" AND t.assignee_id=?) OR ("+reviewScope.sql+"))":manager?"("+scope.sql+" OR ("+filingScope.sql+"))":scope.sql;
 const relation=`FROM tasks t JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id
  LEFT JOIN users assignee ON assignee.id=t.assignee_id AND assignee.firm_id=t.firm_id AND assignee.active=1
  LEFT JOIN users reviewer ON reviewer.id=t.reviewer_id AND reviewer.firm_id=t.firm_id AND reviewer.active=1
  WHERE t.firm_id=? AND c.archived_at IS NULL AND ${visible}`;
 const scopedArgs=[user.firm_id,...scope.args,...(staff?[user.id,...reviewScope.args]:filingScope.args)];
 const names="c.name AS client_name,assignee.name AS assignee_name,reviewer.name AS reviewer_name";
 const match=url.pathname.match(/^\/api\/desk\/([a-f0-9-]+)$/);
 if(match){
  const assignment=await db.prepare("SELECT t.*,"+names+",("+confirmedFiling+") AS filed "+relation+" AND t.id=?")
   .bind(...scopedArgs,match[1]).first();
  if(!assignment)return fail("Assignment not found",404);
  const documents=await db.prepare("SELECT id,task_id,client_id,name,status,requested_at,received_at,verified_at,updated_at FROM documents WHERE firm_id=? AND task_id=? ORDER BY name,id")
   .bind(user.firm_id,assignment.id).all();
  return output({assignment,documents:documents.results});
 }
 if(url.pathname!=="/api/desk")return fail("Not found",404);
 const today=dateInIndia();
 const filter=url.searchParams.get("queue")||"open";
 if(filter!=="open"&&!Object.hasOwn(filters,filter))return fail("Unknown desk queue");
 if(staff&&["filing","filed","unassigned"].includes(filter))return fail("Insufficient permission",403);
 const rawPage=Number(url.searchParams.get("page")||0);
 const page=Number.isSafeInteger(rawPage)?Math.max(0,Math.min(rawPage,100000)):0;
 const query=clean(url.searchParams.get("q"),120).toLowerCase();
 const filterSql=staff&&filter==="overdue"?"t.status!='done' AND t.due_date<?":filter==="open"?(staff?"t.status!='done'":"(t.status!='done' OR ("+notFiled+"))"):filters[filter];
 const search=query?" AND (instr(lower(c.name),?)>0 OR instr(lower(t.title),?)>0 OR instr(lower(t.service),?)>0 OR instr(lower(COALESCE(t.period,'')),?)>0)":"";
 const rows=(await db.prepare(`SELECT t.id,t.title,t.service,t.period,t.status,t.priority,t.due_date,t.ask_by_date,t.filing_required,${names},
  (${counts+pendingDocuments}) AS missing_count,
  (${counts+unverifiedDocuments}) AS unverified_count,
  (${confirmedFiling}) AS filed
  ${relation} AND (${filterSql})${search}
  ORDER BY CASE WHEN (t.due_date<?) OR (missing_count>0 AND t.ask_by_date<=?) THEN 0 ELSE 1 END,
   COALESCE(CASE WHEN missing_count>0 AND (t.due_date IS NULL OR t.ask_by_date<t.due_date) THEN t.ask_by_date END,t.due_date,'9999-12-31'),
   CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,t.id LIMIT ? OFFSET ?`)
  .bind(...scopedArgs,...(filter==="overdue"?[today]:[]),...(query?Array(4).fill(query):[]),today,today,pageSize+1,page*pageSize).all()).results;
 return output({items:rows.slice(0,pageSize),page,has_more:rows.length>pageSize,today});
}
