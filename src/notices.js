import {clientScope} from "./permissions.js";
import {validCalendarDate} from "./domain.js";

const todayInIndia=()=>new Date(Date.now()+19_800_000).toISOString().slice(0,10);
const pageSize=30;

export async function handleNotices(request,env,user,{output,fail,clean,bodyJSON,audit,id,iso,isPrivileged}){
 if(!isPrivileged(user))return fail("Principal or manager permission required",403);
 const db=env.DB,url=new URL(request.url),method=request.method,firm=user.firm_id;
 const scope=clientScope(user,"c");
 const scopedArgs=[firm,...scope.args];
 const relation=`FROM practice_notices n JOIN clients c ON c.id=n.client_id AND c.firm_id=n.firm_id
  LEFT JOIN tasks t ON t.id=n.task_id AND t.firm_id=n.firm_id AND t.client_id=n.client_id
  WHERE n.firm_id=? AND c.archived_at IS NULL AND ${scope.sql}`;

 if(url.pathname==="/api/notices"&&method==="GET"){
  const filter=url.searchParams.get("status")||"active";
  const filters={active:"n.status!='closed'",open:"n.status='open'",replied:"n.status='replied'",closed:"n.status='closed'",all:"1=1"};
  if(!Object.hasOwn(filters,filter))return fail("Unknown notice status");
  const q=clean(url.searchParams.get("q"),120).toLowerCase();
  const search=q?" AND (instr(lower(c.name),?)>0 OR instr(lower(n.reference),?)>0 OR instr(lower(n.subject),?)>0)":"";
  const raw=Number(url.searchParams.get("page")||0);
  const page=Number.isSafeInteger(raw)?Math.max(0,Math.min(raw,100000)):0;
  const items=(await db.prepare(`SELECT n.id,n.client_id,n.authority,n.reference,n.subject,n.received_on,n.response_due_on,n.status,
   c.name AS client_name,n.task_id,t.title AS task_title ${relation} AND (${filters[filter]})${search}
   ORDER BY CASE n.status WHEN 'open' THEN 0 WHEN 'replied' THEN 1 ELSE 2 END,
   COALESCE(n.response_due_on,'9999-12-31'),n.received_on DESC,n.id LIMIT ? OFFSET ?`)
   .bind(...scopedArgs,...(q?[q,q,q]:[]),pageSize+1,page*pageSize).all()).results;
  return output({items:items.slice(0,pageSize),has_more:items.length>pageSize});
 }

 if(url.pathname==="/api/notices"&&method==="POST"){
  const data=await bodyJSON(request);
  const client=clean(data.client_id,100),task=clean(data.task_id,100),authority=clean(data.authority,100);
  const ref=clean(data.reference,180),subject=clean(data.subject,180),location=clean(data.receipt_location,300);
  const received=clean(data.received_on,10),due=clean(data.response_due_on,10);
  if(!authority||!ref||!subject||!location||!validCalendarDate(received)||received>todayInIndia()||
    (due&&!validCalendarDate(due)))return fail("Enter notice details, the received date, an evidence location and any response date stated on the notice");
  const match=await db.prepare(`SELECT c.id FROM clients c WHERE c.firm_id=? AND c.archived_at IS NULL AND ${scope.sql} AND c.id=?
   AND (?='' OR EXISTS(SELECT 1 FROM tasks t WHERE t.firm_id=c.firm_id AND t.client_id=c.id AND t.id=?))`)
   .bind(...scopedArgs,client,task,task).first();
  if(!match)return fail("Select an accessible client and an assignment for that client",404);
  const noticeId=id(),at=iso();
  try{
   await db.batch([
    db.prepare(`INSERT INTO practice_notices(id,firm_id,client_id,task_id,authority,reference,subject,received_on,response_due_on,receipt_location,created_by,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(noticeId,firm,client,task||null,authority,ref,subject,received,due||null,location,user.id,at),
    await audit(db,user,"received","practice_notice",noticeId,{client_id:client,task_id:task||null,response_due_on:due||null})
   ]);
  }catch(error){
   if(/UNIQUE constraint failed/i.test(String(error)))return fail("This notice reference already exists for that client and authority",409);
   throw error;
  }
  return output({id:noticeId},201);
 }

 const match=url.pathname.match(/^\/api\/notices\/([a-f0-9-]+)$/);
 if(!match)return fail("Not found",404);
 const noticeId=match[1];
 const notice=await db.prepare(`SELECT n.*,c.name AS client_name,t.title AS task_title,
  (SELECT name FROM users WHERE firm_id=n.firm_id AND id=n.replied_by) AS replied_by_name,
  (SELECT name FROM users WHERE firm_id=n.firm_id AND id=n.closed_by) AS closed_by_name
  ${relation} AND n.id=?`).bind(...scopedArgs,noticeId).first();
 if(!notice)return fail("Notice not found",404);
 if(method==="GET")return output({notice});
 if(method!=="PATCH")return fail("Not found",404);
 const data=await bodyJSON(request),action=data.action,at=iso();
 let change;
 let eventDetails;
 if(action==="reply"){
  const reference=clean(data.reference,180),location=clean(data.location,300),date=clean(data.date,10);
  if(!reference||!location||!validCalendarDate(date)||date>todayInIndia()||date<notice.received_on)
   return fail("Enter the response date, acknowledgement reference and evidence location");
  change=db.prepare(`UPDATE practice_notices SET status='replied',reply_reference=?,reply_location=?,reply_on=?,replied_by=?,replied_at=?
   WHERE firm_id=? AND id=? AND status='open'`).bind(reference,location,date,user.id,at,firm,noticeId);
  eventDetails={reply_on:date};
 }else if(action==="close"){
  const note=clean(data.note,600);
  if(!note)return fail("Record the reason for closing the notice");
  change=db.prepare(`UPDATE practice_notices SET status='closed',close_note=?,closed_by=?,closed_at=?
   WHERE firm_id=? AND id=? AND status=? AND status!='closed'`).bind(note,user.id,at,firm,noticeId,notice.status);
  eventDetails={from:notice.status};
 }else return fail("Unknown notice action");
 const [saved]=await db.batch([change,await audit(db,user,action==="reply"?"replied":"closed","practice_notice",noticeId,eventDetails,true)]);
 return saved.meta.changes?output({ok:true}):fail("Notice changed. Refresh before updating it.",409);
}
