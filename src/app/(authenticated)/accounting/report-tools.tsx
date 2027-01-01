"use client";
import * as React from "react";
import {Button} from "@/components/ui/button";
import {indiaDay,months,fiscalYearFor} from "@/lib/accounting/calendar";
import {toast} from "sonner";

export function ReportRange({monthly=false,children}:{monthly?:boolean;children:(start:string,end:string)=>React.ReactNode}){
 const today=indiaDay();
 const [start,setStart]=React.useState(monthly?today.slice(0,7)+"-01":indiaDay(months(fiscalYearFor())[0].startDate));
 const [end,setEnd]=React.useState(today);
 const [range,setRange]=React.useState("Month");
 const y=Number(start.slice(0,4)),m=Number(start.slice(5,7));
 const month=range==="Quarter"?Math.floor((m-1)/3)*3:range==="Financial year"?3:m-1;
 const from=monthly&&start?new Date(Date.UTC(y-(range==="Financial year"&&m<4?1:0),month,1)).toISOString().slice(0,10):start;
 const finish=monthly&&start?new Date(Date.UTC(Number(from.slice(0,4)),month+(range==="Quarter"?3:range==="Financial year"?12:1),0)).toISOString().slice(0,10):end;
 const through=monthly&&finish>today?today:finish;
 const valid=start&&end&&start<=end;
 return <section id="accounting-report" className="space-y-4">
 <style>{`@media print{@page{size:landscape;margin:10mm}body:has(#accounting-report) aside,body:has(#accounting-report) .sticky,#accounting-report button,#accounting-report a:not(td a){display:none!important}body:has(#accounting-report) aside+div{margin:0!important}#accounting-report *{overflow:visible!important}#accounting-report table{font-size:9pt}}`}</style>
 <div className="flex flex-wrap gap-3 items-center text-sm print:hidden">
 {monthly&&["Month","Quarter","Financial year"].map(v=><Button type="button" size="sm" variant={range===v?"default":"outline"} key={v} onClick={()=>setRange(v)}>{v}</Button>)}
 {monthly?<label>Reporting month <input className="border rounded p-2" type="month" max={today.slice(0,7)} value={start.slice(0,7)} onChange={e=>{
 const m=e.target.value;if(!m){setStart("");return}
 const [y,n]=m.split("-").map(Number);
 setStart(m+"-01");setEnd(m===today.slice(0,7)?today:new Date(Date.UTC(y,n,0)).toISOString().slice(0,10));
 }}/></label>:<>
 <label>Profit & loss from <input className="border rounded p-2" type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
 <label>Reports as of <input className="border rounded p-2" type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></>}
 </div>
 {valid?<React.Fragment key={from+through}><p className="text-xs text-slate-600">{monthly?"GST estimate":"Profit & loss"} · {from} – {through}{!monthly&&" · Ledger and balance sheet as of "+end}</p>{children(from,through)}</React.Fragment>:<p role="alert">Choose a valid date range.</p>}
 </section>
}
export function ReportExport({name,disabled}:{name:string;disabled:boolean}){
 const [busy,setBusy]=React.useState(false);
 const download=async()=>{
 setBusy(true);
 try{
 const root=document.getElementById("accounting-report")!;
 const XLSX=await import("xlsx");
 const book=XLSX.utils.book_new();
 const rows=[[name],[root.querySelector("p")?.innerText||""]];
 for(const element of root.querySelectorAll<HTMLElement>("h2,h3,table,[data-summary]")){
 if(element instanceof HTMLTableElement){
 for(const row of Array.from(element.rows))rows.push(Array.from(row.cells,c=>c.innerText));
 }else rows.push([element.innerText]);
 }
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),"Report");
 XLSX.writeFile(book,name+".xlsx");
 }catch{toast.error("Could not create Excel report")}finally{setBusy(false)}
 };
 return <div className="flex gap-2 print:hidden"><Button variant="outline" size="sm" onClick={download} disabled={disabled||busy} isLoading={busy}>Excel</Button><Button size="sm" disabled={disabled} onClick={()=>window.print()}>Print / Save PDF</Button></div>
}
