"use client";

import { useState } from "react";
import { Building2, Users, Sparkles, Loader2 } from "lucide-react";
import * as XLSX from "xlsx";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fields, mapSheet, type Row, type Kind, type Review } from "@/lib/customers/import-match";

async function post(body: object) {
  const res = await fetch("/api/v1/customers/bulk-import/smart",{
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body),
  });
  const json = await res.json().catch(()=>null);
  if (!res.ok || !json) throw Error(json?.error || "Could not confirm the request. Check the customer list before retrying.");
  return json;
}

type Mapping = {
  source:string; kind:Kind; labels:string[]; columns:Record<string,number>;
  cells:Map<string,string[]>;
};

async function extract(file: File, kind: Kind, progress:(s:string)=>void, notes:string[], mappings:Mapping[]) {
  if (file.size > 10*1024*1024 || !/\.(xlsx?|csv|pdf)$/i.test(file.name)) throw Error("Choose a PDF, Excel or CSV file up to 10 MB.");
  const rows:Row[] = [];
  const buffer = await file.arrayBuffer();
  if (/\.pdf$/i.test(file.name)) {
    const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(buffer), { isOffscreenCanvasSupported:false });
    let context = "";
    try {
      for (let page=1; page<=doc.numPages; page++) {
        const source = file.name + " · page " + page;
        progress(source + " of " + doc.numPages);
        const image = await renderPageAsImage(doc,page,{width:1800,format:"jpeg",quality:0.88,toDataURL:true});
        const result = await post({action:"scan",kind,image,context});
        context = result.headers || context;
        notes.push(source+" · "+result.rows.length+" extracted");
        if (result.uncertain || !result.rows.length) notes.push(source + " · Check against original. Page unclear or empty.");
        result.rows.forEach((values:Row["values"],i:number)=>rows.push({kind,source:source + " · " + (i+1),values}));
        if (rows.length>2000) throw Error("Limit each import to 2,000 rows.");
      }
    } finally { await doc.loadingTask.destroy(); }
  } else {
    const wb = XLSX.read(buffer,{type:"array",raw:true,cellText:true});
    for (const [index,name] of wb.SheetNames.entries()) {
      const source = file.name + " · " + name;
      if (wb.Workbook?.Sheets?.[index]?.Hidden) { notes.push(source+" · Hidden sheet skipped"); continue; }
      const sheet = wb.Sheets[name];
      if (!sheet["!ref"]) continue;
      const range = XLSX.utils.decode_range(sheet["!ref"]);
      if (range.e.r > 20000 || range.e.c > 149) throw Error(source+" · Sheet exceeds the supported range.");
      const grid = XLSX.utils.sheet_to_json<string[]>(sheet,{header:1,raw:false,defval:"",blankrows:true,range:0});
      if (!grid.some(r=>r.some(Boolean))) continue;
      progress(source);
      const sample = grid.slice(0,25).map(r=>r.map(c=>String(c).slice(0,120)));
      const {header,columns} = await post({action:"scan",kind,sample});
      const mapped = mapSheet(kind,source,grid,header,columns);
      const cells = new Map<string,string[]>();
      grid.forEach((values,i)=>cells.set(source+" · row "+(i+1),values));
      mappings.push({kind,source,labels:grid[header],columns,cells});
      rows.push(...mapped);
    }
  }
  if (!rows.length) throw Error(file.name + " · No rows found. Check the export or use manual mapping.");
  return rows;
}

const label = (key:string) => key.replace(/([A-Z])/g," $1").replace(/^./,s=>s.toUpperCase());
type Props = {onSuccess:()=>void; onClose:()=>void; busy:string; setBusy:(v:string)=>void};
export function SmartImport({onSuccess,onClose,busy,setBusy}:Props) {
  const [files,setFiles] = useState<Partial<Record<Kind,File>>>({});
  const [rows,setRows] = useState<Row[]>([]);
  const [mappings,setMappings] = useState<Mapping[]>([]);
  const [notes,setNotes] = useState<string[]>([]);
  const [plan,setPlan] = useState<Review[]>([]);
  const [error,setError] = useState("");
  const [page,setPage] = useState(0);
  const [edit,setEdit] = useState(-1);
  const [confirmed,setConfirmed] = useState(false);
  const [done,setDone] = useState<{customers:number;sites:number;skipped:number}>();
  const [issuesOnly,setIssuesOnly] = useState(false);
  const resetReview = () => { setConfirmed(false); setPlan([]); setIssuesOnly(false); setError(""); };
  async function run(action:"scan"|"preview"|"save") {
    if (busy) return;
    setError(""); setBusy(action==="save" ? "Saving records…" : "Checking matches…");
    try {
      if (action==="save") {
        const result = await post({action,rows,reviewed:plan});
        setDone(result); onSuccess(); return;
      }
      let batch = rows;
      if (action==="scan") {
        batch = [];
        const log:string[] = [];
        const sheets:Mapping[] = [];
        for (const kind of ["customer","site"] as const) {
          const file = files[kind];
          if (file) batch.push(...await extract(file,kind,setBusy,log,sheets));
        }
        if (batch.length>2000) throw Error("The combined limit is 2,000 rows.");
        setRows(batch); setNotes(log); setMappings(sheets);
      }
      setBusy("Matching customers and sites…");
      const result = await post({action:"preview",rows:batch});
      setPlan(result.plan); setPage(0); setEdit(-1); setConfirmed(false); setIssuesOnly(false);
    } catch (e) {
      resetReview(); setError(e instanceof Error ? e.message : "Import failed");
    } finally { setBusy(""); }
  }
  if (done) return <div className="space-y-4 py-5 text-sm" role="status">
    <h3 className="text-lg font-semibold text-emerald-700">Import complete</h3>
    <p>{done.customers} customers created · {done.sites} sites created · {done.skipped} existing records skipped</p>
    <Button onClick={onClose}>View customers</Button>
  </div>;
  const errors = plan.filter(p=>p.error).length;
  const skipped = plan.filter(p=>p.skip).length;
  const visible = rows.map((r,i)=>({r,i})).filter(({i})=>!issuesOnly || plan[i]?.error);
  const change = (i:number, key:string, value:string) => {
    resetReview(); setPage(Math.floor(i/20));
    setRows(old=>old.map((r,j)=>j===i ? {...r,values:{...r.values,[key]:value}} : r));
  };
  function remap(sheet:Mapping,index:number,field:string) {
    const old = Object.keys(sheet.columns).find(k=>sheet.columns[k]===index);
    if (field===old) return;
    const columns = {...sheet.columns};
    if (old) delete columns[old];
    if (field) columns[field] = index;
    setMappings(prev=>prev.map(m=>m===sheet ? {...m,columns} : m));
    setRows(prev=>prev.map(row=>{
      const cells = sheet.cells.get(row.source);
      if (row.kind!==sheet.kind || !cells) return row;
      const values = {...row.values};
      if (old) delete values[old];
      if (field) values[field] = String(cells[index] ?? "").trim();
      return {...row,values};
    }));
    resetReview();setPage(0);setEdit(-1);
  }
  return <div className="space-y-4 text-sm text-slate-700">
    {!rows.length ? <>
      <p>Use the original exports without a template. Upload both lists together, or upload sites later for customers already in INVENTRA.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["customer","site"] as const).map(kind=>{
          const Icon = kind==="customer" ? Users : Building2;
          return <label key={kind} className="rounded-xl border border-slate-300 p-4 space-y-3">
            <span className="flex items-center gap-2 font-semibold text-[#0B1E36]"><Icon className="h-5 w-5 text-[#EA580C]"/>{kind==="customer"?"Customer list":"Site list"}</span>
            <span className="block text-xs">{kind==="customer"?"One row per customer. Include the old customer code if available.":"One row per site. Include customer code or an exact customer name."}</span>
            <Input type="file" className="text-xs" disabled={!!busy} accept=".xlsx,.xls,.csv,.pdf"
              onChange={e=>{setFiles({...files,[kind]:e.target.files?.[0]});setError("");}} />
          </label>;
        })}
      </div>
      <p className="text-xs">Up to 10 MB per file and 2,000 rows total. DeepSeek receives each PDF page or the first 25 rows of each visible spreadsheet sheet to identify fields. Original files are not archived by INVENTRA.</p>
      <Button disabled={!!busy || (!files.customer && !files.site)} onClick={()=>run("scan")} className="bg-[#0B1E36] text-white">
        <Sparkles className="mr-2 h-4 w-4"/>Scan and match</Button>
    </> : <>
      <div className="flex flex-wrap items-center gap-3 font-medium">
        <span>{rows.filter(r=>r.kind==="customer").length} customers</span><span>{rows.filter(r=>r.kind==="site").length} sites</span>
        {plan.length>0 && <><span>{skipped} existing · skipped</span>
          <button type="button" disabled={!errors || !!busy} className="text-orange-800 underline" onClick={()=>{setIssuesOnly(!issuesOnly);setPage(0);setEdit(-1);}}>{issuesOnly?"Show all":errors+" need review"}</button></>}
      </div>
      {mappings.map((sheet,j)=><details key={j} className="rounded-lg border p-3 text-xs">
        <summary className="cursor-pointer font-medium">{sheet.source} · Review columns ({Object.keys(sheet.columns).length} mapped)</summary>
        <p className="my-2">Changing a field replaces that column for this sheet. Clear the current mapping before reassigning a field.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {sheet.labels.map((heading,index)=>{
            const current = Object.keys(sheet.columns).find(k=>sheet.columns[k]===index);
            return <div key={index}>
              <p className="mb-1 font-medium">{heading || "Column "+(index+1)}</p>
              <SearchableCombobox value={current || ""} placeholder="Ignore column" disabled={!!busy}
                options={fields[sheet.kind].map(k=>({value:k,label:label(k),disabled:k!==current && sheet.columns[k]!==undefined}))}
                onChange={key=>remap(sheet,index,key)}/>
            </div>;
          })}
        </div>
      </details>)}
      <div className="max-h-28 overflow-auto">{notes.map((n,i)=><p key={i} className="text-xs break-words bg-amber-50 p-2 rounded">{n}</p>)}</div>
      <p className="text-xs">Check names, phones, addresses and balances against the originals. Existing customers stay unchanged. Missing phone numbers remain blank. New customers default to Company and use Registered only with GSTIN unless specified. Edit a row to correct a match, then recheck.</p>
      <fieldset disabled={!!busy} className="divide-y max-h-[42vh] overflow-auto rounded-lg border">
        {visible.slice(page*20,page*20+20).map(({r,i})=>{
          const p = plan[i];
          return <div key={i} className="p-3 space-y-2">
            <div className="flex gap-3 items-start">
              <div className="flex-1 min-w-0 break-words">
                <p className="text-xs text-slate-500">{r.source} · {r.kind}</p>
                <strong>{r.values.siteName || r.values.customerName || "Missing name"}</strong>
                <p className={p?.error?"text-red-700":"text-emerald-800"}>{p?.error || (p ? (p.skip?"Skip existing · ":"")+p.match : "Recheck required")}</p>
              </div>
              <button type="button" className="underline" onClick={()=>setEdit(edit===i?-1:i)}>{edit===i?"Close":"Edit"}</button>
              <button type="button" className="text-red-700" onClick={()=>{resetReview();setRows(rows.filter((_,j)=>j!==i));setPage(0);setEdit(-1);if(rows.length===1)setFiles({});}}>Exclude</button>
            </div>
            {edit===i ? <div className="grid gap-2 sm:grid-cols-3">
              {fields[r.kind].map(k=><label key={k} className="text-xs">{label(k)}
                <Input value={r.values[k] || ""} placeholder={label(k)} onChange={e=>change(i,k,e.target.value)}/></label>)}
            </div> : <div className="text-xs break-words">{Object.entries(r.values).filter(([,v])=>v).map(([k,v])=>label(k)+" · "+v).join("  |  ")}</div>}
          </div>;
        })}
      </fieldset>
      <div className="flex flex-wrap gap-3 items-center">
        <Button variant="outline" disabled={!!busy || page===0} onClick={()=>setPage(page-1)}>Previous</Button>
        <span>{page+1} / {Math.ceil(visible.length/20)}</span>
        <Button variant="outline" disabled={!!busy || (page+1)*20>=visible.length} onClick={()=>setPage(page+1)}>Next</Button>
        <button type="button" disabled={!!busy} onClick={()=>{resetReview();setRows([]);setFiles({});setEdit(-1);setPage(0);}}>Start over</button>
      </div>
      {plan.length>0 && !errors && skipped<rows.length ?
        <div className="flex flex-wrap items-center gap-3">
          <label><input type="checkbox" disabled={!!busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I verified the rows and site links.</label>
          <Button disabled={!!busy || !confirmed} onClick={()=>run("save")}>Import {rows.length-skipped} records</Button>
        </div> : skipped===rows.length ? <p>No new records to import.</p> :
        <Button disabled={!!busy} onClick={()=>run("preview")}>Recheck matches</Button>}
    </>}
    {busy && <p role="status" className="flex gap-2"><Loader2 className="h-4 w-4 animate-spin"/>{busy}</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </div>;
}
