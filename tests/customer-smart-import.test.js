import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import XLSX from "xlsx";

const require = createRequire(import.meta.url);
function load(name,deps={}) {
  const js = ts.transpile(readFileSync(new URL("../src/lib/"+name+".ts",import.meta.url),"utf8"),
    {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
  const exports = {};
  new Function("exports","require",js)(exports,id=>deps[id] ?? require(id));
  return exports;
}
const rules = load("customers/import-match");
const {mapSheet,matchRows}=rules;
const cust = {kind:"customer",source:"master",values:{customerName:"Example Builders",customerCode:"007",address:"12 Example Road",state:"TN"}};
const site = {kind:"site",source:"sites",values:{customerCode:"007",siteName:"Project A",city:"Chennai",address:"15 Sample Road",state:"TN",pincode:"600001"}};
const existing = {id:"abc",name:"Example Builders",customerCode:"007"};

test("XLSX report title and repeated headings preserve leading zeros and PIN",()=>{
  const header=["S.No","Party","PIN","Account"];
  const sheet = XLSX.utils.aoa_to_sheet([["Customer report"],header,[1,"Example Builders","600126","007"],header]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,sheet,"Customers");
  const parsed=XLSX.read(XLSX.write(wb,{bookType:"xlsx",type:"buffer"}),{type:"buffer"});
  const grid=XLSX.utils.sheet_to_json(parsed.Sheets.Customers,{header:1,raw:false,defval:""});
  const rows=mapSheet("customer","Customers",grid,1,{customerName:1,pincode:2,customerCode:3});
  assert.deepEqual(rows.map(r=>r.values),[{customerName:"Example Builders",pincode:"600126",customerCode:"007"}]);
  assert.throws(()=>mapSheet("customer","Customers",grid,1,{pincode:1,customerCode:1}));
});
test("two sites resolve to the same new customer regardless of order",()=>{
  const review=matchRows([site,cust,{...site,values:{...site.values,siteName:"Project B"}}],[],[]);
  assert.deepEqual(review.map(r=>r.target),["new:1","new:1","new:1"]);
  assert.ok(review.every(r=>!r.error));
});
test("site-only import uses unique normalized name and rejects conflicts",()=>{
  const row={...site,values:{...site.values,customerCode:"",customerName:"  EXAMPLE   Builders "}};
  assert.equal(matchRows([row],[existing],[])[0].target,"abc");
  assert.ok(matchRows([row],[existing,{...existing,id:"xyz",customerCode:"008"}],[])[0].error);
  assert.ok(matchRows([site],[],[])[0].error);
  assert.ok(matchRows([site,{...site,values:{...site.values,customerName:"Wrong"}}],[existing],[])[1].error);
  assert.ok(matchRows([{...row,values:{...row.values,customerCode:"bad"}}],[existing],[])[0].error);
});
test("re-import skips existing rows and blocks duplicate sites in one batch",()=>{
  const fullAddress=site.values.address;
  assert.ok(matchRows([cust,site],[existing],[{customerId:"abc",siteName:"Project A",siteCode:"S1",fullAddress}]).every(p=>p.skip));
  assert.ok(matchRows([site,site],[existing],[])[1].error);
});

test("preview never writes, save links by generated ID and stale review cannot save",async()=>{
  const saved=[];
  const tx={
    customer:{findMany:async()=>[],createManyAndReturn:async({data})=>data.map(r=>({...r,id:"new-id"}))},
    customerSite:{findMany:async()=>[],createManyAndReturn:async({data})=>{saved.push(...data);return data;}},
  };
  const {runBatch}=load("customers/smart-import",{
    "./import-match":rules,
    "./bulk-import-constants":load("customers/bulk-import-constants",{"@/lib/constants/geo-locations":load("constants/geo-locations")}),
    "@/lib/db":{db:{...tx,$transaction:fn=>fn(tx)}},
    "@/lib/schemas/customer":load("schemas/customer",{"./common":load("schemas/common")}),
    "@/lib/schemas/common":load("schemas/common"),
    "@/lib/document-series":{getCurrentFiscalYear:()=>"FY",generateNextDocumentNumber:async()=>"SITE-1"},
    "@/lib/audit":{logAuditEvent:async()=>{}},
  });
  const rows=[cust,site];
  const {plan}=await runBatch({rows,action:"preview"},{});
  assert.deepEqual(plan.map(p=>p.error),["",""]);
  assert.equal(saved.length,0);
  await runBatch({rows,action:"save",reviewed:plan},{});
  assert.equal(saved[0].customerId,"new-id");
  tx.customer.findMany=async()=>[existing];
  await assert.rejects(runBatch({rows,action:"save",reviewed:plan},{}),/Review required/);
  assert.equal(saved.length,1);
});
test("separate customers with identical names need a code on each site",()=>{
  const other={...cust,values:{...cust.values,customerCode:"009"}};
  const noCode={...site,values:{...site.values,customerCode:"",customerName:cust.values.customerName}};
  const plan=matchRows([cust,other,site,noCode],[],[]);
  assert.equal(plan[1].error,"");
  assert.equal(plan[2].target,"new:0");
  assert.match(plan[3].error,/Ambiguous/);
});
test("AI mapping rejects PIN as code and ignores serials, even with a bad model answer", async t=>{
  const {scanExport}=load("customers/import-ai",{"./import-match":rules});
  const old=process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY="fixture";
  t.after(()=>{if(old===undefined)delete process.env.DEEPSEEK_API_KEY;else process.env.DEEPSEEK_API_KEY=old;});
  const response = (data,finish_reason="stop")=>({ok:true,json:async()=>({choices:[{finish_reason,message:{content:JSON.stringify(data)}}]})});
  const mock=t.mock.method(globalThis,"fetch",async()=>response({header:0,columns:{customerCode:0,pincode:1,customerName:2,notes:3}}));
  const result=await scanExport({kind:"customer",sample:[["PIN Code","S.No","Name","Remarks"]]});
  assert.deepEqual(result.columns,{customerName:2,notes:3});
  mock.mock.mockImplementation(async()=>response({rows:[{customerName:"Test",invalid:"drop"}],uncertain:true}));
  const page=await scanExport({kind:"customer",image:"data:image/jpeg;base64,AA=="});
  assert.deepEqual(page.rows,[{customerName:"Test"}]);
  mock.mock.mockImplementation(async()=>response({rows:[]},"length"));
  await assert.rejects(scanExport({kind:"site",image:"data:image/jpeg;base64,AA=="}),/Incomplete/);
});
