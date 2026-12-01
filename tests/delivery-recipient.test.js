import assert from "node:assert/strict";
import {readdirSync,readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {drainDeliveryQueue,handleDelivery} from "../src/delivery.js";
import {clean} from "../src/validation.js";

const firm="a1",actor="a2",client="a3",contact="a4";
const batch="11111111-1111-4111-8111-111111111111",message="22222222-2222-4222-8222-222222222222";
const at="2026-01-02T10:00:00.000Z";
const scheduledRecipient="original@example.test",newRecipient="changed@example.test";
const user={id:actor,firm_id:firm,role:"principal"};
const output=(body,status=200)=>({status,body});

function fixture(t,{linked=false,state="queued",primary=scheduledRecipient,email=scheduledRecipient,active=1,recipient=scheduledRecipient}={}){
 const sqlite=new DatabaseSync(":memory:");
 t.after(()=>sqlite.close());
 const dir=new URL("../migrations/",import.meta.url);
 for(const name of readdirSync(dir).filter(x=>x.endsWith(".sql")).sort())
  sqlite.exec(readFileSync(new URL(name,dir),"utf8"));
 const run=(sql,...args)=>sqlite.prepare(sql).run(...args);
 run("INSERT INTO firms(id,name,created_at) VALUES(?,?,?)",firm,"Synthetic firm",at);
 run("INSERT INTO users(id,firm_id,name,email,role,salt,password_hash,created_at) VALUES(?,?,?,?,'principal',?,?,?)",
  actor,firm,"Synthetic principal","actor@example.test","fixture","fixture",at);
 run("INSERT INTO clients(id,firm_id,name,email,created_at,updated_at) VALUES(?,?,?,?,?,?)",client,firm,"Synthetic client",primary,at,at);
 run("INSERT INTO client_contacts(id,firm_id,client_id,name,email,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
  contact,firm,client,"Synthetic contact",email,active,at,at);
 run("INSERT INTO reminder_rules(id,firm_id,quiet_start,quiet_end,created_at) VALUES(?,?,?,?,?)","r",firm,"00:00","00:00",at);
 const batchState=state==="draft"?"draft":state==="failed"?"completed":"queued";
 run("INSERT INTO message_batches(id,firm_id,created_by,channel,period,status,recipient_count,created_at) VALUES(?,?,?,?,'2026-01',?,1,?)",
  batch,firm,actor,"email",batchState,at);
 run("INSERT INTO messages(id,firm_id,batch_id,client_id,contact_id,channel,recipient,body,status,created_at,last_status_at,next_attempt_at) VALUES(?,?,?,?,?,'email',?,?,?,?,?,?)",
  message,firm,batch,client,linked?contact:null,recipient,"Synthetic message text only",state,at,at,at);
 function prepare(sql){
  const make=(args=[])=>{
   const write=()=>({meta:sqlite.prepare(sql).run(...args)});
   return {
    bind:(...next)=>make(next),first:async()=>sqlite.prepare(sql).get(...args)??null,
    all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>write(),write,
   };
  };
  return make();
 }
 const db={prepare,batch:async statements=>{
  sqlite.exec("BEGIN");
  try{const results=statements.map(s=>s.write());sqlite.exec("COMMIT");return results;}
  catch(e){sqlite.exec("ROLLBACK");throw e;}
 }};
 // Synthetic readiness flags only. Every test replaces global fetch with a no-network stub.
 const env={DB:db,CHAMBER_ALLOW_DELIVERY:"true",GMAIL_FIRM_ID:firm,
  GMAIL_CLIENT_ID:"fixture",GMAIL_CLIENT_SECRET:"fixture",GMAIL_REFRESH_TOKEN:"fixture",GMAIL_FROM_ADDRESS:"mailbox@example.test"};
 const outbound=t.mock.method(globalThis,"fetch",async()=>{throw new Error("Test disallows all provider network traffic");});
 const deps={output,fail:(msg,status=400)=>output({error:msg},status),clean,iso:()=>at,bodyJSON:req=>req.json(),
  audit:async()=>db.prepare("INSERT INTO activity(id,firm_id,actor_id,event,entity_type,entity_id,at) VALUES(?,?,?,?,?,?,?)")
   .bind(crypto.randomUUID(),firm,actor,"fixture","message",message,at)};
 return {
  drain:()=>drainDeliveryQueue(env),
  noNetwork:()=>assert.equal(outbound.mock.callCount(),0),
  route:(action,body)=>handleDelivery(new Request("https://fixture.example.test/api/delivery/batches/"+batch+"/"+action,
   {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),env,user,deps),
  row:()=>sqlite.prepare("SELECT status,recipient,error FROM messages WHERE id=?").get(message),
 };
}

test("scheduled email fails closed before network when the primary address has changed",async t=>{
 const f=fixture(t,{primary:newRecipient});
 const result=await f.drain();
 assert.equal(result.failed,1);
 assert.equal(f.row().status,"failed");assert.equal(f.row().recipient,scheduledRecipient);
 assert.match(f.row().error,/recipient changed/i);
 f.noNetwork();
});

test("scheduled email does not fall back when its selected contact is inactive",async t=>{
 const f=fixture(t,{linked:true,active:0});
 const result=await f.drain();
 assert.equal(result.failed,1);
 assert.equal(f.row().status,"failed");
 f.noNetwork();
});

test("manual retry refuses a stale linked address",async t=>{
 const f=fixture(t,{linked:true,email:newRecipient,state:"failed"});
 assert.equal((await f.route("retry",{message_id:message})).status,409);
 assert.equal(f.row().status,"failed");assert.equal(f.row().recipient,scheduledRecipient);
 f.noNetwork();
});

test("manual retry can requeue the same active contact without sending immediately",async t=>{
 const f=fixture(t,{linked:true,state:"failed",email:scheduledRecipient.toUpperCase()});
 assert.equal((await f.route("retry",{message_id:message})).status,200);
 assert.equal(f.row().status,"queued");assert.equal(f.row().recipient,scheduledRecipient);
 f.noNetwork();
});

test("initial queue also refuses to fall back to a primary address for an inactive selected contact",async t=>{
 const f=fixture(t,{linked:true,state:"draft",active:0});
 assert.equal((await f.route("queue",{confirm_count:1,confirm_names:"CONFIRM"})).status,409);
 assert.equal(f.row().status,"draft");
 f.noNetwork();
});
