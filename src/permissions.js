// Central client-visibility contract. Every caller MUST also bind firm_id.
export function clientScope(user,alias="c"){
 if(user.role==="principal")return {sql:"1=1",args:[]};
 if(user.role==="manager")return {
  sql:"("+alias+".manager_id=? OR EXISTS (SELECT 1 FROM tasks assigned "+
   "LEFT JOIN users member ON member.id=assigned.assignee_id AND member.firm_id=assigned.firm_id "+
   "WHERE assigned.firm_id="+alias+".firm_id AND assigned.client_id="+alias+".id "+
   "AND assigned.status!='done' AND (assigned.assignee_id=? OR member.manager_id=?)))",
  args:[user.id,user.id,user.id]
 };
 return {
  sql:"EXISTS (SELECT 1 FROM tasks assigned WHERE assigned.firm_id="+alias+".firm_id "+
   "AND assigned.client_id="+alias+".id AND assigned.status!='done' AND assigned.assignee_id=?)",
  args:[user.id]
 };
}
export async function canReadClient(db,user,clientId){
 const scope=clientScope(user,"c");
 const row=await db.prepare("SELECT c.id FROM clients c WHERE c.firm_id=? AND c.id=? AND c.archived_at IS NULL AND "+scope.sql)
  .bind(user.firm_id,clientId,...scope.args).first();
 return !!row;
}
// Inferred visibility from an assignment is not authority to change client master data.
export function canManageClient(user,client){
 if(!client||client.firm_id!==user.firm_id||client.archived_at!==null)return false;
 return user.role==="principal"||(user.role==="manager"&&client.manager_id===user.id);
}
export async function validClientManager(db,firmId,managerId){
 if(!managerId)return true;
 const user=await db.prepare("SELECT id FROM users WHERE firm_id=? AND id=? AND role IN ('principal','manager') AND active=1")
  .bind(firmId,managerId).first();
 return !!user;
}

// An explicitly assigned staff reviewer may read that assignment and its checklist.
export function staffReviewScope(user,alias="t"){
 if(user.role!=="staff")return {sql:"0=1",args:[]};
 return {
  sql:alias+".reviewer_id=? AND ("+alias+".status='review' OR ("+alias+".status='done' AND "+alias+".completed_by=?))",
  args:[user.id,user.id]
 };
}

export async function canReadAssignedReview(db,user,taskId){
 if(user.role!=="staff")return false;
 const scope=staffReviewScope(user);
 const row=await db.prepare("SELECT t.id FROM tasks t JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id WHERE t.firm_id=? AND t.id=? AND c.archived_at IS NULL AND ("+scope.sql+")")
  .bind(user.firm_id,taskId,...scope.args).first();
 return !!row;
}

// Completion can remove a manager's general client scope. Retain access to the
// individual required filing if they completed it or manage its assignee.
export function managerFilingScope(user,alias="t"){
 if(user.role!=="manager")return {sql:"0=1",args:[]};
 return {
  sql:alias+".status='done' AND "+alias+".filing_required=1 AND ("+alias+".completed_by=? OR "+alias+".assignee_id=? OR EXISTS ("+
   "SELECT 1 FROM users member WHERE member.id="+alias+".assignee_id AND member.firm_id="+alias+".firm_id AND member.manager_id=?))",
  args:[user.id,user.id,user.id]
 };
}

export async function canReadManagedFiling(db,user,taskId){
 if(user.role!=="manager")return false;
 const scope=managerFilingScope(user);
 const row=await db.prepare("SELECT t.id FROM tasks t JOIN clients c ON c.id=t.client_id AND c.firm_id=t.firm_id WHERE t.firm_id=? AND t.id=? AND c.archived_at IS NULL AND ("+scope.sql+")")
  .bind(user.firm_id,taskId,...scope.args).first();
 return !!row;
}
