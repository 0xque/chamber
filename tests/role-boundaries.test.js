import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readdirSync,readFileSync} from "node:fs";
import {test} from "node:test";
import {handleWork} from "../src/work.js";
import {handleClientMaster} from "../src/clients.js";
import {clean,validEmail} from "../src/validation.js";
import {gstinCheckCharacter} from "../src/client-validation.js";

const userA={id:"a1",firm_id:"aa",role:"principal"};
const manager={id:"a2",firm_id:"aa",role:"manager"};
const otherManager={id:"a3",firm_id:"aa",role:"manager"};
const staff={id:"a4",firm_id:"aa",role:"staff"};
const otherStaff={id:"a5",firm_id:"aa",role:"staff"};
const otherPrincipal={id:"b1",firm_id:"bb",role:"principal"};
const at="2026-01-02T10:00:00.000Z";
const iso=()=>at;
const id=()=>crypto.randomUUID();
const output=(data,status=200)=>({data,status});
const fail=(message,status=400)=>output({error:message},status);

// Execute the real prepared SQL on an ephemeral SQLite database, not a Worker or a live D1.
function setup(t){
 const sqlite=new DatabaseSync(":memory:");
 t.after(()=>sqlite.close());
 const migrationDir=new URL("../migrations/",import.meta.url);
 for(const file of readdirSync(migrationDir).filter(x=>x.endsWith(".sql")).sort())
  sqlite.exec(readFileSync(new URL(file,migrationDir),"utf8"));
 const put=(sql,...args)=>sqlite.prepare(sql).run(...args);
 for(const firm of ["aa","bb"])put("INSERT INTO firms(id,name,created_at) VALUES(?,?,?)",firm,"Synthetic "+firm,at);
 for(const [user,managerId] of [[userA,null],[manager,null],[otherManager,null],[staff,manager.id],[otherStaff,otherManager.id],[otherPrincipal,null]]){
  put("INSERT INTO users(id,firm_id,name,email,role,salt,password_hash,created_at,manager_id) VALUES(?,?,?,?,?,?,?,?,?)",
   user.id,user.firm_id,"Synthetic "+user.id,user.id+"@example.test",user.role,"fixture","fixture",at,managerId);
 }
 for(const [id,firm,owner] of [["ca","aa",manager.id],["cb","aa",otherManager.id],["cc","aa",otherManager.id],["cd","bb",otherPrincipal.id],["ce","aa",manager.id]]){
  put("INSERT INTO clients(id,firm_id,name,created_at,updated_at,manager_id) VALUES(?,?,?,?,?,?)",id,firm,"Synthetic "+id,at,at,owner);
 }
 for(const [id,firm,client,assignee,minutes] of [
  ["da","aa","ca",staff.id,25],["db","aa","cb",staff.id,35],["dc","aa","cc",otherStaff.id,60],
  ["dd","bb","cd",otherPrincipal.id,80],["de","aa","ca",null,10],["df","aa","cc",null,20],["d0","bb","cd",null,30],
 ]){
  put("INSERT INTO tasks(id,firm_id,client_id,title,service,assignee_id,estimated_minutes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",id,firm,client,"Synthetic task","Tax",assignee,minutes,at,at);
 }
 for(const [entry,firm,task,actor] of [["f1","aa","da",staff.id],["f2","aa","dc",otherStaff.id],["f3","bb","dd",otherPrincipal.id]]){
  put("INSERT INTO time_entries(id,firm_id,task_id,user_id,started_at,created_at) VALUES(?,?,?,?,?,?)",entry,firm,task,actor,at,at);
 }
 function prepare(sql){
  const make=(args=[])=>({
   bind:(...next)=>make(next),
   first:async()=>sqlite.prepare(sql).get(...args)??null,
   all:async()=>({results:sqlite.prepare(sql).all(...args)}),
   runSQL:()=>({meta:sqlite.prepare(sql).run(...args)})
  });
  return make();
 }
 const db={prepare,batch:async statements=>{
  sqlite.exec("BEGIN");
  try{const results=statements.map(x=>x.runSQL());sqlite.exec("COMMIT");return results;}
  catch(e){sqlite.exec("ROLLBACK");throw e;}
 }};
 const deps={output,fail,clean,validEmail,iso,id,bodyJSON:req=>req.json(),isPrivileged:user=>user.role!=="staff",
  audit:async(_db,user,event,object,objectId,details={},onlyIfChanged=false)=>{
   const values=onlyIfChanged?"SELECT ?,?,?,?,?,?,? WHERE changes()=1":"VALUES(?,?,?,?,?,?,?)";
   return prepare("INSERT INTO activity(id,firm_id,actor_id,event,entity_type,entity_id,at) "+values)
    .bind(id(),user.firm_id,user.id,event,object,objectId,at);
  }};
 const req=(path,method="GET",body)=>{
  const options={method};
  if(body!==undefined)Object.assign(options,{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
  return new Request("https://fixture.example.test"+path,options);
 };
 return {
  sqlite,put,
  workload:user=>handleWork(req("/api/workload"),{DB:db},user,deps),
  client:(user,path,method,data,overrides)=>handleClientMaster(req("/api/clients/"+path,method,data),{DB:db},user,{...deps,...overrides}),
 };
}

test("manager workload exposes only their active team and its visible work; principal remains firm-wide",async t=>{
 const f=setup(t);
 assert.equal((await f.workload(staff)).status,403);
 const own=(await f.workload(manager)).data;
 assert.deepEqual(own.members.map(row=>row.id).sort(),[manager.id,staff.id].sort());
 assert.equal(own.unassigned,1);
 const report=own.members.find(row=>row.id===staff.id);
 assert.deepEqual([report.open_tasks,report.estimated_minutes,report.work_state],[2,60,"busy"]);
 const principal=(await f.workload(userA)).data;
 assert.equal(principal.members.length,5);
 assert.equal(principal.unassigned,2);
 const nextFirm=(await f.workload(otherPrincipal)).data;
 assert.deepEqual(nextFirm.members.map(row=>row.id),[otherPrincipal.id]);
 assert.equal(nextFirm.unassigned,1);
});

test("inferred manager visibility permits reads but no Client Master changes; owner and principal still can act",async t=>{
 const f=setup(t);
 assert.equal((await f.client(manager,"cb/profile")).status,200);
 assert.equal((await f.client(manager,"cc/profile")).status,403);
 assert.equal((await f.client(manager,"cd/profile")).status,404);
 assert.equal((await f.client(manager,"cb","PATCH",{name:"Synthetic alternative"})).status,403);
 assert.equal((await f.client(manager,"cb/contacts","POST",{name:"Synthetic Contact"})).status,403);
 assert.equal((await f.client(manager,"cb/gstins","POST",{gstin:"placeholder"})).status,403);
 assert.equal((await f.client(manager,"cb/archive","POST",{})).status,403);
 assert.equal(f.sqlite.prepare("SELECT manager_id FROM clients WHERE id='cb'").get().manager_id,otherManager.id);
 assert.equal((await f.client(manager,"ca","PATCH",{name:"New synthetic name",manager_id:otherManager.id})).status,200);
 assert.equal(f.sqlite.prepare("SELECT manager_id FROM clients WHERE id='ca'").get().manager_id,manager.id);
 assert.equal((await f.client(manager,"ca/contacts","POST",{name:"New synthetic contact",email:"contact@example.test"})).status,201);
 const gstBase="24ABCDE1234F1Z";
 assert.equal((await f.client(manager,"ca/gstins","POST",{gstin:gstBase+gstinCheckCharacter(gstBase)})).status,201);
 assert.equal((await f.client(manager,"ce/archive","POST",{})).status,200);
 assert.equal((await f.client(userA,"ca","PATCH",{manager_id:otherManager.id})).status,200);
 assert.equal(f.sqlite.prepare("SELECT manager_id FROM clients WHERE id='ca'").get().manager_id,otherManager.id);
 f.put("UPDATE tasks SET status='done' WHERE id='db'");
 assert.equal((await f.client(manager,"cb/profile")).status,403);
});

test("a client reassignment during a manager edit blocks the write and its audit event",async t=>{
 const f=setup(t);
 const result=await f.client(manager,"ca","PATCH",{name:"Synthetic raced edit"},{
  bodyJSON:async req=>{
   f.put("UPDATE clients SET manager_id=? WHERE id='ca'",otherManager.id);
   return req.json();
  }
 });
 assert.equal(result.status,409);
 const stored=f.sqlite.prepare("SELECT name,manager_id FROM clients WHERE id='ca'").get();
 assert.equal(stored.name,"Synthetic ca");
 assert.equal(stored.manager_id,otherManager.id);
 assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM activity WHERE entity_id='ca'").get().n,0);
});
