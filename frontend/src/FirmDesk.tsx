import {useEffect,useRef,useState,type KeyboardEvent} from "react";
import {api} from "./api";
import {Button,Register,type Column} from "./components";
import type {Task,Requirement,Workspace} from "./types";

export type DeskAssignment = Task & {
 client_name:string;
 assignee_name:string|null;
 reviewer_name:string|null;
 filed:number;
};
export type AssignmentDetail = {assignment:DeskAssignment;documents:Requirement[]};
type Row = DeskAssignment & {missing_count:number;unverified_count:number};
type Result = {items:Row[];page:number;has_more:boolean};
const queues=[
 ["open","Open work"],["overdue","Overdue"],["chase","Chase documents"],["review","Review"],
 ["unassigned","Unassigned"],["filing","Awaiting filing"],["filed","Filed"]
] as const;
type Queue = typeof queues[number][0];
type Next = {action:string;owner:string|null;date?:string|null};

function next(row:Row):Next{
 if(row.filed)return {action:"Filed",owner:null};
 if(row.status==="done")return {action:"Confirm filing",owner:null,date:row.due_date};
 if(row.status==="review"){
  return {action:row.unverified_count?"Verify documents and review":"Review assignment",owner:row.reviewer_name,date:row.due_date};
 }
 if(!row.assignee_name)return {action:"Assign an owner",owner:null,date:row.ask_by_date||row.due_date};
 if(row.missing_count||row.status==="waiting"){
  return {action:row.missing_count?"Chase documents ("+row.missing_count+")":"Follow up with client",owner:row.assignee_name,date:row.ask_by_date};
 }
 if(row.status==="blocked")return {action:"Resolve blocker",owner:row.assignee_name,date:row.due_date};
 return {action:row.status==="todo"?"Start preparation":"Continue preparation",owner:row.assignee_name,date:row.due_date};
}

export default function FirmDesk({workspace,preview,onOpen,active}:{workspace:Workspace;preview:boolean;onOpen:(taskId:string)=>void;active:boolean}){
 const [queue,setQueue]=useState<Queue>("open");
 const [page,setPage]=useState(0);
 const [query,setQuery]=useState("");
 const [appliedQuery,setAppliedQuery]=useState("");
 const [result,setResult]=useState<Result|null>(null);
 const [error,setError]=useState("");
 const [attempt,setAttempt]=useState(0);
 const rows=useRef<Array<HTMLButtonElement|null>>([]);
 const staff=workspace.user.role==="staff";
 const visibleQueues=staff?queues.slice(0,4):queues;

 useEffect(()=>{
  if(preview||!active)return;
  let alive=true;
  setResult(null);setError("");
  const params=new URLSearchParams({queue,page:String(page),q:appliedQuery});
  void api<Result>("/api/desk?"+params).then(data=>{if(alive)setResult(data)})
   .catch(error=>{if(alive)setError(error.message)});
  return()=>{alive=false};
 },[queue,page,appliedQuery,attempt,preview,active,workspace]);

 function move(event:KeyboardEvent<HTMLButtonElement>,index:number){
  if(!["ArrowUp","ArrowDown","Home","End"].includes(event.key))return;
  event.preventDefault();
  event.stopPropagation();
  const last=(result?.items.length??1)-1;
  const offset=event.key==="ArrowUp"?index-1:event.key==="ArrowDown"?index+1:event.key==="Home"?0:last;
  rows.current[Math.max(0,Math.min(offset,last))]?.focus();
 }

 const columns:Column<Row>[]=[
  {key:"assignment",title:"Assignment / Client",render:(row)=>{
   const index=result?.items.indexOf(row)??0;
   return <><button className="cell-link" ref={element=>{rows.current[index]=element}} onKeyDown={event=>move(event,index)} onClick={()=>onOpen(row.id)}>{row.title}</button>
    <div className="secondary-cell">{row.client_name} · {row.service}{row.period?" · "+row.period:""}</div></>;
  }},
  {key:"action",title:"Next action",render:row=>next(row).action},
  {key:"owner",title:"Responsible",render:row=>next(row).owner??(row.status==="review"||row.status==="done"&&!row.filed?"Principal or manager":"—")},
  {key:"actionby",title:"Action by",render:row=>next(row).date??"—"},
  {key:"due",title:"Assignment due",render:row=>row.due_date??"—"}
 ];

 return <section className="tp-sheet tp-firm-desk" aria-labelledby="firm-desk-title">
  <h2 className="tp-panel-title" id="firm-desk-title">Firm Desk</h2>
  {preview?<p className="tp-subnote">Sign in to see your firm's assignment queue.</p>:<>
   <div className="toolbar">
    <label>Queue <select className="control" value={queue} onChange={event=>{setQueue(event.target.value as Queue);setPage(0)}}>
     {visibleQueues.map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    <form className="tp-desk-search" onSubmit={event=>{event.preventDefault();setAppliedQuery(query.trim());setPage(0)}}>
     <input className="search" id="register-search" aria-label="Find assignments" placeholder="Client, assignment, service or period" value={query} onChange={event=>setQuery(event.target.value)}/>
     <Button type="submit">Find</Button>
    </form>
    <Button onClick={()=>setAttempt(value=>value+1)}>Refresh queue</Button>
   </div>
   {error?<p role="alert" className="alert">{error}</p>:<Register columns={columns} rows={result?.items??[]} empty={result?"No assignments in this queue":"Loading assignments…"}/>}
   {(page>0||result?.has_more)&&<div className="toolbar">
    <Button disabled={page===0||!result} onClick={()=>setPage(value=>value-1)}>Previous</Button>
    <span>Page {page+1}</span>
    <Button disabled={!result?.has_more} onClick={()=>setPage(value=>value+1)}>Next</Button>
   </div>}
  </>}
 </section>;
}
