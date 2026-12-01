import {useEffect,useState,type FormEvent} from "react";
import {api} from "./api";
import {Button} from "./components";

type Entry={id:string;kind:string;reference:string;filed_on:string;evidence_location:string;note:string;recorded_by:string;created_at:string;confirms_filing:number};
type Evidence={entries:Entry[];filing_required:number};
const kindNames:Record<string,string>={return:"Return",challan:"Challan",acknowledgement:"Acknowledgement",certificate:"Certificate",other:"Other"};

export default function FilingEvidence({taskId,completed,onChange}:{taskId:string;completed:boolean;onChange:()=>void}){
 const [evidence,setEvidence]=useState<Evidence|null>(null);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [busy,setBusy]=useState(false);
 const [revision,setRevision]=useState(0);
 const [confirm,setConfirm]=useState(false);
 const path="/api/filings/"+encodeURIComponent(taskId);
 const filed=evidence?.entries.some(entry=>entry.confirms_filing===1);

 useEffect(()=>{
  let active=true;
  void api<Evidence>(path).then(result=>{if(active)setEvidence(result)})
   .catch(error=>{if(active)setError(error.message)});
  return()=>{active=false};
 },[path,revision]);

 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=event.currentTarget;
  const values=Object.fromEntries(new FormData(form));
  if(confirm)values.kind="acknowledgement";
  setBusy(true);setError("");setNotice("");
  try{
   await api(path,"POST",{...values,confirms_filing:confirm});
   form.reset();setConfirm(false);
   setNotice(confirm?"Filing confirmed.":"Supporting evidence recorded.");
   setRevision(value=>value+1);onChange();
  }catch(error){setError(error instanceof Error?error.message:String(error))}
  finally{setBusy(false)}
 }

 async function changeRequirement(required:boolean){
  setBusy(true);setError("");setNotice("");
  try{
   await api(path,"PATCH",{filing_required:required});
   setRevision(value=>value+1);onChange();
  }catch(error){setError(error instanceof Error?error.message:String(error))}
  finally{setBusy(false)}
 }

 return <section className="board-section" aria-label="Filing">
  <h3>Filing</h3>
  {error&&<p role="alert" className="alert">{error}</p>}
  {notice&&<p role="status" className="notice">{notice}</p>}
  {!evidence&&!error&&<p>Loading filing record…</p>}
  {evidence&&<>
   <p><strong>{filed?"Filed":evidence.filing_required?completed?"Awaiting filing confirmation":"Filing required after approval":"No filing requirement recorded"}</strong></p>
   {!filed&&<label><input type="checkbox" checked={Boolean(evidence.filing_required)} disabled={busy}
    onChange={event=>{setConfirm(false);void changeRequirement(event.target.checked)}}/> This assignment requires filing</label>}
   {evidence.entries.map(entry=><div className="stats-line" key={entry.id}><div className="grow">
    <strong>{entry.confirms_filing?"Filing confirmation":kindNames[entry.kind]} · {entry.reference}</strong>
    <p>Filed on {entry.filed_on} · Recorded by {entry.recorded_by} on {entry.created_at.slice(0,10)}</p>
    <p className="hint">Evidence location: {entry.evidence_location}</p>{entry.note&&<p>{entry.note}</p>}
   </div></div>)}
   {completed&&<form onSubmit={save} className="board-form">
    {Boolean(evidence.filing_required)&&!filed&&<label><input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)}/> Confirm filing using the portal acknowledgement</label>}
    {!confirm&&<label>Evidence type <select name="kind">{Object.entries(kindNames).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></label>}
    <label>{confirm?"Portal acknowledgement reference":"Evidence reference"} <input name="reference" required maxLength={180}/></label>
    <label>Filing date <input name="filed_on" type="date" required/></label>
    <label>Evidence location <input name="evidence_location" required maxLength={300}/></label>
    <label>Note <input name="note" maxLength={500}/></label>
    <Button type="submit" kind="primary" disabled={busy}>{confirm?"Confirm filing":"Record supporting evidence"}</Button>
   </form>}
  </>}
 </section>;
}
