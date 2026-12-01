import {clientScope,canReadClient,canReadAssignedReview,canReadManagedFiling} from "./permissions.js";
// Review, assignment, time and comment workflows. No device surveillance is performed.
export async function handleWork(request,env,user,deps){
 const {output,fail,clean,audit,id,iso,isPrivileged,bodyJSON,validateFirmUser}=deps;
 const db=env.DB,path=new URL(request.url).pathname,method=request.method;
 const elevated=isPrivileged(user);
 if(path==="/api/workload"&&method==="GET"){
  if(!elevated)return fail("Insufficient permission",403);
  const manager=user.role==="manager",scope=clientScope(user,"c");
  const teamArgs=manager?[user.id,user.id]:[];
  const teamSql=alias=>manager?" AND ("+alias+".id=? OR "+alias+".manager_id=?)":"";
  const dueSoon=new Date();dueSoon.setUTCDate(dueSoon.getUTCDate()+14);
  const end=dueSoon.toISOString().slice(0,10);
  const [peopleResult,workResult,timerResult]=await Promise.all([
   db.prepare("SELECT u.id,u.name,u.role,u.capacity_hours_per_week FROM users u WHERE u.firm_id=? AND u.active=1"+teamSql("u")+" ORDER BY u.name")
    .bind(user.firm_id,...teamArgs).all(),
   db.prepare(`SELECT t.assignee_id,COUNT(*) AS assigned,SUM(t.estimated_minutes) AS estimated_minutes,
    SUM(CASE WHEN t.status='in_progress' THEN 1 ELSE 0 END) AS active
    FROM tasks t JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id
    LEFT JOIN users u ON u.id=t.assignee_id AND u.firm_id=t.firm_id AND u.active=1
    WHERE t.firm_id=? AND c.archived_at IS NULL AND ${scope.sql} AND t.status!='done'
     AND (t.due_date IS NULL OR t.due_date<=?)${manager?" AND (t.assignee_id IS NULL OR (u.id=? OR u.manager_id=?))":""}
    GROUP BY t.assignee_id`).bind(user.firm_id,...scope.args,end,...teamArgs).all(),
   db.prepare(`SELECT te.user_id,COUNT(*) AS running FROM time_entries te
    JOIN users u ON u.id=te.user_id AND u.firm_id=te.firm_id AND u.active=1
    JOIN tasks t ON t.id=te.task_id AND t.firm_id=te.firm_id
    JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id
    WHERE te.firm_id=? AND c.archived_at IS NULL AND ${scope.sql} AND te.stopped_at IS NULL${teamSql("u")}
    GROUP BY te.user_id`).bind(user.firm_id,...scope.args,...teamArgs).all()
  ]);
  const people=peopleResult.results,work=workResult.results,timers=timerResult.results;
  const members=people.map(p=>{
   const a=work.find(w=>w.assignee_id===p.id),timer=timers.find(t=>t.user_id===p.id);
   const minutes=Number(a?.estimated_minutes||0);
   return {id:p.id,name:p.name,role:p.role,capacity_hours_per_week:p.capacity_hours_per_week,
    open_tasks:Number(a?.assigned||0),estimated_minutes:minutes,
    load_percent:Math.round(minutes/(Number(p.capacity_hours_per_week)*60)*100),
    work_state:Number(timer?.running||0)>0||Number(a?.active||0)>0?"busy":"free"};
  });
  return output({members,unassigned:work.find(w=>w.assignee_id===null)?.assigned??0,
   policy:"Statuses reflect open Chamber work and manual timers only; no keystrokes or screenshots."});
 }
 const match=path.match(/^\/api\/tasks\/([a-f0-9-]+)\/(assignment|review|comments|timer|time)$/);
 if(!match)return fail("Not found",404);
 const taskId=match[1],kind=match[2],task=await db.prepare("SELECT * FROM tasks WHERE firm_id=? AND id=?").bind(user.firm_id,taskId).first();
 if(!task||(!(await canReadClient(db,user,task.client_id))&&!(await canReadAssignedReview(db,user,taskId))&&(method!=="GET"||!(await canReadManagedFiling(db,user,taskId)))))return fail("Task not found",404);
 const assigned=task.assignee_id===user.id;
 const canAccess=elevated||assigned||task.reviewer_id===user.id;
 if(!canAccess)return fail("Insufficient permission",403);

 if(kind==="assignment"&&method==="PATCH"){
  if(!elevated)return fail("Only a manager can assign work",403);
  const data=await bodyJSON(request);
  const assignee=data.assignee_id===null?"":clean(data.assignee_id===undefined?task.assignee_id:data.assignee_id,100);
  const reviewer=data.reviewer_id===null?"":clean(data.reviewer_id===undefined?task.reviewer_id:data.reviewer_id,100);
  if(assignee&&assignee===reviewer)return fail("Choose a reviewer other than the assignee");
  if(["review","done"].includes(task.status)&&(assignee||null)!==task.assignee_id)return fail("Return work to preparation before changing its assignee",409);
  if(task.status==="done"&&(reviewer||null)!==task.reviewer_id)return fail("This assignment has already been reviewed",409);
  if(!(await validateFirmUser(db,user.firm_id,assignee))||!(await validateFirmUser(db,user.firm_id,reviewer)))
   return fail("Assignee and reviewer must belong to this firm");
  if(user.role==="manager"){
   for(const target of [assignee,reviewer]){
    if(!target)continue;
    const permitted=await db.prepare("SELECT id FROM users WHERE firm_id=? AND id=? AND (id=? OR manager_id=?) AND active=1")
     .bind(user.firm_id,target,user.id,user.id).first();
    if(!permitted)return fail("Only members of your team may be assigned or review this work",403);
   }
  }
  const at=iso();
  const [change]=await db.batch([
   db.prepare("UPDATE tasks SET assignee_id=?,reviewer_id=?,updated_at=? WHERE firm_id=? AND id=? AND status=? AND updated_at=?")
    .bind(assignee||null,reviewer||null,at,user.firm_id,taskId,task.status,task.updated_at),
   db.prepare("INSERT INTO task_events(id,firm_id,task_id,actor_id,from_status,to_status,note,at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1")
    .bind(id(),user.firm_id,taskId,user.id,task.status,task.status,"Assignment changed",at),
   await audit(db,user,"assigned","task",taskId,{assignee_id:assignee||null,reviewer_id:reviewer||null},true)
  ]);
  return change.meta.changes?output({ok:true}):fail("Assignment changed. Refresh and try again.",409);
 }

 if(kind==="review"&&method==="POST"){
  if(task.reviewer_id?task.reviewer_id!==user.id:!elevated)return fail("Reviewer permission required",403);
  const data=await bodyJSON(request);
  const decision=data.decision,note=clean(data.note,1000);
  if(task.status!=="review"||!["approve","return"].includes(decision))return fail("Task must be in review",409);
  if(decision==="return"&&!note)return fail("A reason is required when returning work");
  if(decision==="approve"){
   if(task.assignee_id===user.id||task.submitted_by===user.id)return fail("An independent reviewer must approve this work",403);
   const pending=await db.prepare("SELECT COUNT(*) AS count FROM documents WHERE firm_id=? AND task_id=? AND status NOT IN ('verified','not_applicable')")
    .bind(user.firm_id,taskId).first();
   if(Number(pending?.count||0)>0)return fail("Verify or explicitly waive all required client information before approval",409);
  }
  const status=decision==="approve"?"done":"in_progress",at=iso();
  const verified=decision==="approve"?` AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.firm_id=tasks.firm_id
   AND d.task_id=tasks.id AND d.status NOT IN ('verified','not_applicable'))`:"";
  const [change]=await db.batch([
   db.prepare("UPDATE tasks SET status=?,completed_at=?,completed_by=?,updated_at=?,submitted_by=? WHERE firm_id=? AND id=? AND status='review' AND updated_at=?"+verified)
    .bind(status,decision==="approve"?at:null,decision==="approve"?user.id:null,at,decision==="approve"?task.submitted_by:null,user.firm_id,taskId,task.updated_at),
   db.prepare("INSERT INTO task_events(id,firm_id,task_id,actor_id,from_status,to_status,note,at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1")
    .bind(id(),user.firm_id,taskId,user.id,task.status,status,note||decision,at),
   await audit(db,user,decision==="approve"?"approved":"returned","task",taskId,{reason:note},true)
  ]);
  return change.meta.changes?output({ok:true,status}):fail("Assignment or documents changed. Refresh before reviewing.",409);
 }

 if(kind==="comments"&&method==="GET"){
  const comments=(await db.prepare("SELECT c.id,c.body,c.created_at,u.name AS author FROM task_comments c JOIN users u ON c.user_id=u.id WHERE c.firm_id=? AND c.task_id=? ORDER BY c.created_at,c.id")
   .bind(user.firm_id,taskId).all()).results;
  return output({comments});
 }
 if(kind==="comments"&&method==="POST"){
  if(!elevated&&!assigned&&task.status==="done")return fail("This review is complete",403);
  const data=await bodyJSON(request),body=clean(data.body,2000);
  if(!body)return fail("Comment must contain text");
  const at=iso(),commentId=id();
  await db.batch([
   db.prepare("INSERT INTO task_comments(id,firm_id,task_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)")
    .bind(commentId,user.firm_id,taskId,user.id,body,at),
   await audit(db,user,"commented","task",taskId,{comment_id:commentId})
  ]);
  return output({id:commentId},201);
 }

 if(kind==="timer"&&method==="POST"){
  const data=await bodyJSON(request),action=data.action;
  if(!["start","stop"].includes(action))return fail("Timer action must be start or stop");
  const at=iso();
  if(action==="start"){
   if(task.status==="done"||task.status==="review"||task.status==="waiting"||task.status==="blocked")return fail("Resume actionable work before starting the timer",409);
   if(!assigned&&!elevated)return fail("Only the assignee can start the timer",403);
   try{
    const [change]=await db.batch([
     db.prepare("UPDATE tasks SET status='in_progress',started_at=COALESCE(started_at,?),updated_at=? WHERE firm_id=? AND id=? AND status=? AND updated_at=?")
      .bind(at,at,user.firm_id,taskId,task.status,task.updated_at),
     db.prepare("INSERT INTO time_entries(id,firm_id,task_id,user_id,started_at,created_at) SELECT ?,?,?,?,?,? WHERE changes()=1")
      .bind(id(),user.firm_id,taskId,user.id,at,at),
     db.prepare("INSERT INTO task_events(id,firm_id,task_id,actor_id,from_status,to_status,note,at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1")
      .bind(id(),user.firm_id,taskId,user.id,task.status,"in_progress","Timer started",at),
     await audit(db,user,"started_timer","task",taskId,{},true)
    ]);
    if(!change.meta.changes)return fail("Assignment changed. Refresh before starting the timer.",409);
   }catch(e){if(/UNIQUE|constraint failed/.test(String(e)))return fail("A timer is already running for this user",409);throw e;}
   return output({ok:true,running:true});
  }
  const running=await db.prepare("SELECT id,started_at FROM time_entries WHERE firm_id=? AND task_id=? AND user_id=? AND stopped_at IS NULL")
   .bind(user.firm_id,taskId,user.id).first();
  if(!running)return fail("No running timer for this task",409);
  const minutes=Math.max(1,Math.ceil((Date.now()-new Date(running.started_at).getTime())/60000));
  await db.batch([
   db.prepare("UPDATE time_entries SET stopped_at=?,duration_minutes=? WHERE id=? AND firm_id=?")
    .bind(at,minutes,running.id,user.firm_id),
   await audit(db,user,"stopped_timer","task",taskId,{minutes})
  ]);
  return output({ok:true,running:false,minutes});
 }

 if(kind==="time"&&method==="GET"){
  const rows=(await db.prepare("SELECT user_id,started_at,stopped_at,duration_minutes FROM time_entries WHERE firm_id=? AND task_id=? ORDER BY started_at DESC")
    .bind(user.firm_id,taskId).all()).results;
  return output({entries:rows});
 }
 return fail("Not found",404);
}
