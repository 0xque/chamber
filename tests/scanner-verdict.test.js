import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {scanCallback} from "../src/files.js";

const fileId="11111111-1111-1111-1111-111111111111";
const sha="1".repeat(64);
function fixture({settledBeforeWrite}={}) {
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE stored_documents(id TEXT PRIMARY KEY,firm_id TEXT,sha256 TEXT,scan_status TEXT,scanned_at TEXT,uploaded_via TEXT,requirement_id TEXT,storage_key TEXT);
    CREATE TABLE documents(id TEXT PRIMARY KEY,firm_id TEXT,status TEXT,received_at TEXT,received_via TEXT,updated_at TEXT);
    CREATE TABLE activity(id TEXT PRIMARY KEY,firm_id TEXT,actor_id TEXT,event TEXT,entity_type TEXT,entity_id TEXT,details TEXT,at TEXT);
    INSERT INTO documents(id,firm_id,status) VALUES('doc','firm','requested');`);
  sql.prepare("INSERT INTO stored_documents VALUES (?, ?, ?, 'pending', NULL, 'portal', 'doc', 'fictional-object')").run(fileId,"firm",sha);
  let deletes=0;
  const env={FILE_SCAN_SECRET:"fixture-only-value",FILES:{async delete(){deletes++;}},DB:{
    prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args),apply:()=>sql.prepare(query).run(...args)}}}},
    async batch(items){
      if(settledBeforeWrite)sql.prepare("UPDATE stored_documents SET scan_status=? WHERE id=?").run(settledBeforeWrite,fileId);
      sql.exec("BEGIN");
      try{
        const result=items.map(item=>({meta:item.apply()}));
        sql.exec("COMMIT");return result;
      }catch(error){sql.exec("ROLLBACK");throw error;}
    }
  }};
  const invoke=status=>scanCallback(new Request("http://localhost/api/file-scan/callback",{
    method:"POST",headers:{"X-Scanner-Token":env.FILE_SCAN_SECRET},body:JSON.stringify({id:fileId,status,sha256:sha})
  }),env);
  return {sql,invoke,deletes:()=>deletes};
}
test("verified clean verdict advances the requirement and writes one audit entry",async()=>{
  const f=fixture();
  assert.equal((await f.invoke("clean")).status,200);
  assert.equal(f.sql.prepare("SELECT status FROM documents").get().status,"received");
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM activity").get().n,1);
  assert.equal((await f.invoke("clean")).status,409);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM activity").get().n,1);
});
test("a verdict that loses the update cannot advance evidence or delete the stored object",async()=>{
  for (const [winner,stale] of [["infected","clean"],["clean","infected"]]) {
    const f=fixture({settledBeforeWrite:winner});
    assert.equal((await f.invoke(stale)).status,409);
    assert.equal(f.sql.prepare("SELECT scan_status FROM stored_documents").get().scan_status,winner);
    assert.equal(f.sql.prepare("SELECT status FROM documents").get().status,"requested");
    assert.equal(f.sql.prepare("SELECT count(*) AS n FROM activity").get().n,0);
    assert.equal(f.deletes(),0);
  }
});
