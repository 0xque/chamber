import {useEffect,useState,type FormEvent} from "react";
import {api} from "./api";
import {Button,Heading,Register,type Column} from "./components";
import type {Workspace} from "./types";

type Row={
 id:string;client_id:string;task_id:string|null;task_title:string|null;status:"open"|"replied"|"closed";
 client_name:string;authority:string;reference:string;subject:string;received_on:string;response_due_on:string|null;
};
type Detail=Row&{receipt_location:string;reply_reference:string|null;reply_location:string|null;reply_on:string|null;
 replied_by_name:string|null;closed_by_name:string|null;closed_at:string|null;close_note:string|null};
type Result={items:Row[];has_more:boolean};
const states={open:"Awaiting response",replied:"Response recorded",closed:"Closed"};

export default function NoticeRegister({workspace,preview,onAssignment}:{workspace:Workspace;preview:boolean;onAssignment:(id:string)=>void}){
 const [status,setStatus]=useState("active");
 const [page,setPage]=useState(0);
 const [query,setQuery]=useState("");
 const [search,setSearch]=useState("");
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<Result|null>(null);
 const [selection,setSelection]=useState<string|null>(null);
 const [detail,setDetail]=useState<Detail|null>(null);
 const [adding,setAdding]=useState(false);
 const [client,setClient]=useState("");
 const [action,setAction]=useState<"reply"|"close"|null>(null);
 const [error,setError]=useState("");
 const [saved,setSaved]=useState("");
 const [busy,setBusy]=useState(false);
 const disabled=preview||workspace.user.role==="staff";

 useEffect(()=>{
  if(disabled)return;
  let alive=true;
  setResult(null);
  const params=new URLSearchParams({status,page:String(page),q:search});
  void api<Result>("/api/notices?"+params).then(data=>{if(alive)setResult(data)})
   .catch(error=>{if(alive)setError(error.message)});
  return()=>{alive=false};
 },[disabled,status,page,search,revision]);

 useEffect(()=>{
  if(disabled||!selection){setDetail(null);return;}
  let alive=true;
  void api<{notice:Detail}>("/api/notices/"+selection).then(data=>{if(alive)setDetail(data.notice)})
   .catch(error=>{if(alive)setError(error.message)});
  return()=>{alive=false};
 },[disabled,selection,revision]);

 async function submit(event:FormEvent<HTMLFormElement>,nextAction?:"reply"|"close"){
  event.preventDefault();setBusy(true);setError("");setSaved("");
  const data=Object.fromEntries(new FormData(event.currentTarget));
  try{
   if(nextAction){await api("/api/notices/"+selection,"PATCH",{...data,action:nextAction});setAction(null);}
   else{
    const created=await api<{id:string}>("/api/notices","POST",data);
    setSelection(created.id);setAdding(false);setClient("");
   }
   setRevision(value=>value+1);
   setSaved(nextAction==="reply"?"Response recorded.":nextAction==="close"?"Notice closed.":"Notice recorded.");
  }catch(error){setError(error instanceof Error?error.message:String(error))}
  finally{setBusy(false)}
 }

 const columns:Column<Row>[]=[
  {key:"reference",title:"Notice",render:item=><><button className="cell-link" onClick={()=>{if(selection!==item.id){setDetail(null);setSelection(item.id)}setAction(null);setAdding(false);setError("");setSaved("")}}>{item.reference}</button><div className="secondary-cell">{item.subject} · {item.authority}</div></>},
  {key:"client",title:"Client",render:item=>item.client_name},
  {key:"received",title:"Received",render:item=>item.received_on},
  {key:"due",title:"Response due",render:item=>item.response_due_on??"—"},
  {key:"status",title:"Status",render:item=>states[item.status]}
 ];
 const linkedTasks=workspace.tasks.filter(task=>task.client_id===client);
 return <section aria-label="Notice Register">
  <Heading title="Notice Register" subtitle="Track received notices, responses and closure" actions={!disabled&&<Button kind="primary" onClick={()=>{setAdding(true);setSelection(null);setError("");setSaved("")}}>Record notice</Button>}/>
  {disabled?<p>Sign in as a principal or manager to view notices.</p>:<>
   {error&&<p className="alert" role="alert">{error}</p>}
   {saved&&<p role="status" className="notice">{saved}</p>}
   <div className="toolbar">
    <label>Status <select className="control" value={status} onChange={event=>{setStatus(event.target.value);setPage(0)}}>
     <option value="active">Active</option><option value="open">Awaiting response</option><option value="replied">Response recorded</option><option value="closed">Closed</option><option value="all">All notices</option>
    </select></label>
    <form className="tp-desk-search" onSubmit={event=>{event.preventDefault();setSearch(query.trim());setPage(0)}}>
     <input className="search" id="register-search" aria-label="Find notices" value={query} onChange={event=>setQuery(event.target.value)}/><Button type="submit">Find</Button>
    </form>
   </div>
   <Register columns={columns} rows={result?.items??[]} empty={result?"No matching notices":"Loading notices…"}/>
   {(page>0||result?.has_more)&&<div className="toolbar">
    <Button disabled={page===0||!result} onClick={()=>setPage(value=>value-1)}>Previous</Button>
    <span>Page {page+1}</span><Button disabled={!result?.has_more} onClick={()=>setPage(value=>value+1)}>Next</Button>
   </div>}
   {adding&&<div className="detail-card">
    <h2>Record a notice</h2>
    <form onSubmit={submitEvent=>void submit(submitEvent)}><div className="fields">
     <label className="field">Client <select name="client_id" required value={client} onChange={event=>setClient(event.target.value)}>
      <option value="">Select client</option>{workspace.clients.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
     </select></label>
     <label className="field">Response assignment <select name="task_id" key={client} disabled={!client||busy}>
      <option value="">No linked assignment</option>{linkedTasks.map(task=><option key={task.id} value={task.id}>{task.title}{task.period?" · "+task.period:""}</option>)}
     </select></label>
     <label className="field">Authority <input name="authority" maxLength={100} required/></label>
     <label className="field">Notice reference <input name="reference" maxLength={180} required/></label>
     <label className="field">Subject <input name="subject" maxLength={180} required/></label>
     <label className="field">Received date <input type="date" name="received_on" required/></label>
     <label className="field">Response date on the notice <input type="date" name="response_due_on"/></label>
     <label className="field">Notice evidence location <input name="receipt_location" maxLength={300} required/></label>
    </div><div className="form-actions">
     <Button onClick={()=>setAdding(false)}>Cancel</Button><Button type="submit" kind="primary" disabled={busy}>Save notice</Button>
    </div></form>
   </div>}
   {detail&&<div className="detail-card">
    <h2>{detail.reference} · {detail.subject}</h2>
    <p>{detail.client_name} · {detail.authority} · {states[detail.status]}</p>
    <p>Received {detail.received_on} · Response due {detail.response_due_on??"—"}</p>
    <p>Notice evidence location: {detail.receipt_location}</p>
    {detail.task_id&&<Button onClick={()=>onAssignment(detail.task_id!)}>Open {detail.task_title??"response assignment"}</Button>}
    {detail.reply_reference&&<p>Reply {detail.reply_reference} · {detail.reply_on} · Recorded by {detail.replied_by_name} · {detail.reply_location}</p>}
    {detail.closed_at&&<p>Closed {detail.closed_at.slice(0,10)} by {detail.closed_by_name} · {detail.close_note}</p>}
    <div className="toolbar">
     {detail.status==="open"&&<Button onClick={()=>setAction("reply")}>Record response</Button>}
     {detail.status!=="closed"&&<Button onClick={()=>setAction("close")}>Close notice</Button>}
    </div>
    {action&&<form key={action} onSubmit={event=>void submit(event,action)}>
     {action==="reply"?<div className="fields">
      <label className="field">Response acknowledgement reference <input name="reference" maxLength={180} required/></label>
      <label className="field">Response date <input type="date" name="date" required/></label>
      <label className="field">Response evidence location <input name="location" maxLength={300} required/></label>
     </div>:<label className="field">Reason for closing <textarea name="note" maxLength={600} required/></label>}
     <div className="form-actions"><Button onClick={()=>setAction(null)}>Cancel</Button><Button type="submit" kind="primary" disabled={busy}>{action==="reply"?"Save response":"Confirm closure"}</Button></div>
    </form>}
   </div>}
  </>}
 </section>;
}
