import {useEffect,useState} from "react";
import FilingEvidence from "./FilingEvidence";
import {api} from "./api";
import {Button,Heading,Register,type Column} from "./components";

type Row={id:string;title:string;client_name:string;period:string|null;service:string;due_date:string|null;evidence_count:number;filing_required:number;filed:number};
type Result={rows:Row[];page:number;has_more:boolean};
export default function FilingRegister({preview,onBack}:{preview:boolean;onBack:()=>void}){
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[page,setPage]=useState(0),[rev,setRev]=useState(0);
 const [result,setResult]=useState<Result|null>(null),[selected,setSelected]=useState<Row|null>(null);
 const [error,setError]=useState(""),[loading,setLoading]=useState(false);
 useEffect(()=>{
  if(preview)return;
  let active=true;setLoading(true);setResult(null);setError("");
  void api<Result>("/api/filings?q="+encodeURIComponent(query)+"&filter="+filter+"&page="+page)
   .then(r=>{if(active)setResult(r)}).catch(e=>{if(active)setError(String(e))}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[query,filter,page,preview,rev]);
 const cols:Column<Row>[]=[
  {key:"client",title:"Client",render:r=>r.client_name},
  {key:"task",title:"Assignment",render:r=><button className="cell-link" onClick={()=>setSelected(r)}>{r.title}</button>},
  {key:"period",title:"Period",render:r=>r.period||"—"},
  {key:"service",title:"Service",render:r=>r.service},
  {key:"filing",title:"Filing",render:r=>r.filed?"Filed":r.filing_required?"Awaiting confirmation":"No requirement recorded"},
  {key:"count",title:"Evidence entries",render:r=>r.evidence_count||"None"}
 ];
 return <section>
  <Heading title="Filing Evidence Register" subtitle="Record acknowledgements separately from assignment completion." actions={<Button onClick={onBack}>Back to compliance calendar</Button>}/>
  <p className="notice">Manual records only. An assignment marked complete is not proof of filing. Not every completed assignment requires a filing. References and evidence locations must be verified by the responsible professional.</p>
  {preview&&<p className="notice">Fictional preview: no filing records are loaded or saved.</p>}
  {error&&<p role="alert" className="alert">{error}</p>}
  <div className="toolbar"><input className="search" aria-label="Find completed assignments" placeholder="Client, assignment or period" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);setSelected(null)}}/>
   <label>Evidence <select className="control" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);setSelected(null)}}><option value="all">All completed work</option><option value="awaiting">Awaiting filing</option><option value="filed">Filed</option><option value="unrecorded">No evidence recorded</option></select></label>
   <Button disabled={preview||loading} onClick={()=>setRev(n=>n+1)}>Refresh</Button>
  </div>
  <Register columns={cols} rows={result?.rows||[]} empty={loading?"Loading assignments…":"No matching completed assignments"}/>
  <div className="toolbar"><Button disabled={page===0||loading} onClick={()=>{setPage(p=>p-1);setSelected(null)}}>Previous</Button><span>Page {page+1}</span><Button disabled={!result?.has_more||loading} onClick={()=>{setPage(p=>p+1);setSelected(null)}}>Next</Button></div>
  {selected&&<div className="detail-card" style={{marginTop:16}}>
   <Heading title={selected.client_name+" · "+selected.title} subtitle={selected.period||"No period"} actions={<Button onClick={()=>setSelected(null)}>Close</Button>}/>
   <FilingEvidence key={selected.id} taskId={selected.id} completed onChange={()=>setRev(n=>n+1)}/>
  </div>}
 </section>;
}
