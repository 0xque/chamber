import {useCallback,useEffect,useRef,useState} from "react";
import {api,ApiError} from "./api";
import WorkBoard from "./WorkBoard";
import type {AssignmentDetail} from "./FirmDesk";
import type {Workspace} from "./types";

export default function DeskRecord({taskId,workspace,onRefresh,onBack}:{taskId:string;workspace:Workspace;onRefresh:()=>Promise<void>;onBack:()=>void}){
 const [detail,setDetail]=useState<AssignmentDetail|null>(null);
 const [error,setError]=useState("");
 const back=useRef<HTMLButtonElement>(null);
 const path="/api/desk/"+encodeURIComponent(taskId);
 useEffect(()=>{
  back.current?.focus();
  let active=true;
  void api<AssignmentDetail>(path).then(result=>{if(active)setDetail(result)})
   .catch(error=>{if(active)setError(error.message)});
  return()=>{active=false};
 },[path]);
 const refresh=useCallback(async()=>{
  try{
   const [updated]=await Promise.all([api<AssignmentDetail>(path),onRefresh()]);
   setDetail(updated);
  }catch(error){if(error instanceof ApiError&&error.status===404)onBack();else throw error;}
 },[path,onRefresh,onBack]);

 return <>
  <div className="toolbar"><button type="button" className="btn" ref={back} onClick={onBack}>Back to Firm Desk</button></div>
  {error&&<p role="alert" className="alert">{error}</p>}
  {!detail&&!error&&<p role="status">Loading assignment…</p>}
  {detail&&<WorkBoard workspace={workspace} preview={false} mode="board" initialTaskId={taskId} onRefresh={refresh} deskDetail={detail} onClose={onBack}/>}
 </>;
}
