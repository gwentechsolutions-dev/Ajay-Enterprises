"use client";

import * as React from "react";
import {Register,tabs} from "./register";
import {ReportRange,ReportExport} from "../report-tools";
import {inr} from "@/lib/accounting/report-display";
import Link from "next/link";
import {
  ReceiptIndianRupee,
  RefreshCw,
  Search,
  ArrowLeft,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertCircle,
  Building,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export default function GstCenterPage(){return <ReportRange monthly>{(start,end)=><Report start={start} end={end}/>}</ReportRange>}
function Report({start,end}:{start:string;end:string}){
  const [activeTab, setActiveTab] = React.useState<typeof tabs[number]>("GSTR1");
  const [register,setRegister]=React.useState<any>(null);
  const [gstData, setGstData] = React.useState<any | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);

  const loadData = async () => {
    setIsLoading(true);
    setGstData(null);
    try {
      const registerRes=await fetch("/api/v1/accounting/gst-register?"+new URLSearchParams({start:start.slice(0,7),end:end.slice(0,7)}));
      setRegister(await registerRes.json());
      const res = await fetch("/api/v1/accounting/reports/gst?"+new URLSearchParams({startDate:start,endDate:end}));
      const data = await res.json();
      if (data.success) {
        setGstData({...data.data,canExport:data.canExport});
      }
    } catch (err) {
      console.error("Failed to load GST reports", err);
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    if(new URLSearchParams(window.location.search).has("customer"))setActiveTab("Customer statements");
    loadData();
  }, []);

  if(!gstData&&!isLoading)return <div role="alert">GST report unavailable. <Button onClick={loadData}>Retry</Button></div>;
  const gstr1 = gstData?.gstr1;
  const gstr3b = gstData?.gstr3b;

  return (
    <div className="space-y-6">

      {register?.company?.testing&&<div data-summary className="text-center font-bold text-amber-900">TEST DOCUMENT — NOT FOR TAX USE</div>}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link
              href="/accounting"
              className="text-slate-400 hover:text-slate-600 transition-colors text-xs flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Accounting Hub
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-[#0B1E36]">GST & Statutory Tax Center</h1>
            <span className="text-xs text-amber-800">Preparation only · Verify adjustments and opening ITC before filing</span>
          </div>
          <p className="text-sm text-slate-500">
            GSTR-1 Outward Supplies, GSTR-3B Monthly Return Summaries & Input Tax Credit (ITC)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={isLoading}
            className="border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Statutory Return Preparation Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
        <div className="text-xs text-amber-900 leading-relaxed">
          <span className="font-semibold">Statutory Return Preparation Mode:</span> The GSTR-1 and GSTR-3B summaries below are derived directly from posted operational invoices, Credit/Debit Notes, and purchase bills with Section 17(5) blocked credit classifications. Your CA files and pays manually on the GST portal. Download the CA workbook from Overview.
        </div>
      </div>

      {/* Tabs */}
      <nav className="flex flex-wrap gap-2 print:hidden">{tabs.map(t=><Button key={t} size="sm" variant={t===activeTab?"default":"outline"} onClick={()=>setActiveTab(t)}>{t==="GSTR1"?"GSTR-1":t==="GSTR3B"?"GSTR-3B":t}</Button>)}</nav>
      {gstData?.canExport&&<ReportExport name={(register?.company?.testing?"TEST-":"")+activeTab+"-"+start+"-"+end} disabled={isLoading||!gstData}/>}
      {register?.error&&<p role="alert">{register.error}</p>}
      {gstData&&register&&!register.error&&activeTab!=="GSTR1"&&activeTab!=="GSTR3B"&&<Register tab={activeTab} start={start.slice(0,7)} end={end.slice(0,7)} data={register} gst={gstData} reload={loadData}/>}
      {/* Tab 1: GSTR-1 */}
      {activeTab === "GSTR1" && (
        <div className="space-y-6">
          <p data-summary className="text-xs text-slate-600">Totals include credit and debit notes. Invoice and HSN/SAC rows show amounts before adjustments.</p>
          <div data-summary className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 uppercase">Total Taxable Value</span>
              <div className="text-xl font-bold text-[#0B1E36] mt-1">
                {inr(gstr1?.netTaxable)}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 uppercase">CGST</span>
              <div className="text-xl font-bold text-slate-800 mt-1">
                {inr(gstr1?.netCgst)}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 uppercase">SGST</span>
              <div className="text-xl font-bold text-slate-800 mt-1">
                {inr(gstr1?.netSgst)}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 uppercase">IGST</span>
              <div className="text-xl font-bold text-slate-800 mt-1">
                {inr(gstr1?.netIgst)}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 uppercase">Total Output Tax</span>
              <div className="text-xl font-bold text-[#F26522] mt-1">
                {inr(gstr1?.netTotalTax)}
              </div>
            </div>
          </div>

          {/* Outward Invoices Table */}
          {gstr1 && [
            {title:"Credit and debit notes",columns:["Group","Note","Type","Invoice","Taxable","CGST","SGST","IGST"],rows:gstr1.creditDebitNotes?.map((n:any)=>[n.group,n.noteNumber,n.noteType,n.originalInvoiceNumber,n.taxableAmount,n.cgstAmount,n.sgstAmount,n.igstAmount])},
            {title:"HSN / SAC summary",columns:["Segment","Rate %","HSN / SAC","Quantity","Taxable","CGST","SGST","IGST"],rows:gstr1.hsnSummary?.map((n:any)=>[n.segment,n.rate,n.hsnSac,n.totalQty,n.taxableValue,n.cgstAmount,n.sgstAmount,n.igstAmount])}
          ].map(section=>section.rows?.length>0&&<div key={section.title} className="overflow-auto rounded-xl border bg-white p-4"><h3 className="font-semibold">{section.title}</h3><table className="w-full text-left text-xs"><thead><tr>{section.columns.map(c=><th key={c} className="p-2">{c}</th>)}</tr></thead><tbody>{section.rows.map((row:string[],i:number)=><tr key={i}>{row.map((v,k)=><td key={k} className="p-2">{v}</td>)}</tr>)}</tbody></table></div>)}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <h3 className="font-bold text-slate-800 text-sm">Outward supplies by GSTR-1 category</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 uppercase border-b border-slate-200">
                  <tr>
                    <th className="p-2.5">Invoice #</th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Customer & GSTIN</th>
                    <th className="p-2.5 text-center">Place of Supply</th>
                    <th className="p-2.5 text-right">Taxable Value</th>
                    <th className="p-2.5 text-right">CGST</th>
                    <th className="p-2.5 text-right">SGST</th>
                    <th className="p-2.5 text-right">IGST</th>
                    <th className="p-2.5 text-right">Invoice Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!gstr1?.invoices || gstr1.invoices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-400">
                        No outward supplies recorded in current period
                      </td>
                    </tr>
                  ) : (
                    gstr1.invoices.map((inv: any) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="p-2.5 font-bold font-mono text-[#0B1E36]">{inv.invoiceNumber}<div className="font-sans font-normal text-slate-600">{inv.group}</div></td>
                        <td className="p-2.5 text-slate-600">
                          {new Date(inv.invoiceDate).toLocaleDateString("en-IN")}
                        </td>
                        <td className="p-2.5">
                          <div className="font-semibold text-slate-800">{inv.customer?.name}</div>
                          <div className="font-mono text-slate-400">{inv.customerGstin || "Unregistered (B2C)"}</div>
                        </td>
                        <td className="p-2.5 text-center font-mono">
                          {inv.placeOfSupply} {inv.isInterState ? "(Inter-State)" : "(Intra-State)"}
                        </td>
                        <td className="p-2.5 text-right font-mono font-medium">
                          {inr(inv.taxableAmount ?? inv.subtotal)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-600">
                          {inr(inv.cgstAmount ?? inv.totalCgst)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-600">
                          {inr(inv.sgstAmount ?? inv.totalSgst)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-600">
                          {inr(inv.igstAmount ?? inv.totalIgst)}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-[#0B1E36]">
                          {inr(inv.grandTotal ?? inv.totalAmount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: GSTR-3B */}
      {activeTab === "GSTR3B" && (
        <div className="space-y-6">
          <div data-summary className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 3.1 Outward Taxable */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">
                3.1 Outward Taxable Supplies
              </span>
              <div className="text-2xl font-bold text-[#0B1E36]">
                {inr(gstr3b?.outwardTaxableSupplies?.taxableValue)}
              </div>
              <div className="text-xs text-slate-500 pt-2 border-t border-slate-100 flex justify-between">
                <span>Output Tax Liability:</span>
                <span className="font-bold text-[#F26522]">
                  {inr(gstr3b?.outwardTaxableSupplies?.totalTax)}
                </span>
              </div>
            </div>

            {/* 4.0 Eligible ITC */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">
                4.0 Eligible Input Tax Credit (ITC)
              </span>
              <div className="text-2xl font-bold text-emerald-600">
                {inr(gstr3b?.eligibleItc?.totalTax)}
              </div>
              <div className="text-xs text-slate-500 pt-2 border-t border-slate-100 flex justify-between">
                <span>Eligible Purchases:</span>
                <span className="font-semibold text-slate-700">
                  {inr(gstr3b?.eligibleItc?.taxableValue)}
                </span>
              </div>
            </div>

            {/* 5.1 Net Tax Payable */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">
                5.1 Net GST Payable in Cash
              </span>
              <div className="text-2xl font-bold text-[#0B1E36]">
                {inr(gstr3b?.netTaxPayable)}
              </div>
              <div className="text-xs text-slate-500 pt-2 border-t border-slate-100 flex justify-between">
                <span>Estimated payment after credit allocation</span>
                <span className="font-bold text-emerald-600">
                  {gstr3b && Number(gstr3b.netTaxPayable) === 0 ? "No estimated payment" : "Payable"}
                </span>
              </div>
            </div>
          </div>

          {/* GSTR-3B Detailed Breakdown Table */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <h3 className="font-bold text-slate-800 text-sm">Monthly Return Tax Offsets Breakdown</h3>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3">Description</th>
                  <th className="p-3 text-right">Integrated Tax (IGST)</th>
                  <th className="p-3 text-right">Central Tax (CGST)</th>
                  <th className="p-3 text-right">State Tax (SGST)</th>
                  <th className="p-3 text-right">Total Tax (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="p-3 font-semibold text-slate-800">
                    (A) Outward Taxable Supplies (Output Tax)
                  </td>
                  <td className="p-3 text-right font-mono">
                    {inr(gstr3b?.outwardTaxableSupplies?.igst)}
                  </td>
                  <td className="p-3 text-right font-mono">
                    {inr(gstr3b?.outwardTaxableSupplies?.cgst)}
                  </td>
                  <td className="p-3 text-right font-mono">
                    {inr(gstr3b?.outwardTaxableSupplies?.sgst)}
                  </td>
                  <td className="p-3 text-right font-mono font-bold text-[#F26522]">
                    {inr(gstr3b?.outwardTaxableSupplies?.totalTax)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 font-semibold text-slate-800">
                    (B) Eligible Input Tax Credit (ITC Available)
                  </td>
                  <td className="p-3 text-right font-mono text-emerald-600">
                    {inr(gstr3b?.eligibleItc?.igst)}
                  </td>
                  <td className="p-3 text-right font-mono text-emerald-600">
                    {inr(gstr3b?.eligibleItc?.cgst)}
                  </td>
                  <td className="p-3 text-right font-mono text-emerald-600">
                    {inr(gstr3b?.eligibleItc?.sgst)}
                  </td>
                  <td className="p-3 text-right font-mono font-bold text-emerald-600">
                    {inr(gstr3b?.eligibleItc?.totalTax)}
                  </td>
                </tr>
                <tr className="bg-slate-50 font-bold">
                  <td className="p-3 text-slate-900">
                    (C) Estimated cash payable
                  </td>
                  {["igst","cgst","sgst"].map(key=><td className="p-3 text-right font-mono" key={key}>{inr(gstr3b?.netPayable?.[key])}</td>)}
                  <td className="p-3 text-right font-mono text-base text-[#0B1E36]">
                    {inr(gstr3b?.netTaxPayable)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

