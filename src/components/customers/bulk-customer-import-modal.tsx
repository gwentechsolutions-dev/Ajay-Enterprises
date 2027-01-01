"use client";

import { SmartImport } from "./smart-import";
import * as React from "react";
import * as XLSX from "xlsx";
import {
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  ArrowLeft,
  FileText,
  Users2,
  Loader2,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { toast } from "sonner";
import {
  SAMPLE_CUSTOMER_TEMPLATE_ROWS,
  SAMPLE_CUSTOMER_SITE_TEMPLATE_ROWS,
} from "@/lib/customers/bulk-import-constants";

interface TargetFieldDef {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}

const TARGET_FIELDS: TargetFieldDef[] = [
  {
    key: "sno",
    label: "S.No",
    required: false,
    aliases: ["s.no", "sno", "sr no", "sr.no", "sl no", "sl.no", "serial", "no"],
  },
  {
    key: "name",
    label: "Customer Name",
    required: true,
    aliases: ["customer name", "customername", "client name", "party name", "name", "company name", "company"],
  },
  {
    key: "address",
    label: "Address",
    required: true,
    aliases: ["address", "billing address", "street", "addr", "location", "address line 1"],
  },
  {
    key: "city",
    label: "City",
    required: false,
    aliases: ["city", "town", "district", "place"],
  },
  {
    key: "state",
    label: "State",
    required: false,
    aliases: ["state", "state name", "province"],
  },
  {
    key: "pincode",
    label: "Pincode",
    required: false,
    aliases: ["pincode", "pin code", "pin", "postal code", "zip", "zipcode"],
  },
  {
    key: "primaryMobile",
    label: "Mobile / Phone",
    required: false,
    aliases: ["mobile", "phone", "primary mobile", "contact", "mobile no", "phone no", "cell"],
  },
  {
    key: "customerCode",
    label: "Customer Code",
    required: false,
    aliases: ["customer code", "customercode", "code", "party code", "id"],
  },
  {
    key: "gstin",
    label: "GSTIN",
    required: false,
    aliases: ["gstin", "gst", "gst no", "gst number"],
  },
  {
    key: "pan",
    label: "PAN",
    required: false,
    aliases: ["pan", "pan no", "pan number"],
  },
  {
    key: "email",
    label: "Email",
    required: false,
    aliases: ["email", "e-mail", "mail"],
  },
  {
    key: "customerType",
    label: "Customer Type",
    required: false,
    aliases: ["customer type", "type", "category"],
  },
];

const SITE_TARGET_FIELDS: TargetFieldDef[] = [
  { key: "sno", label: "S.No", required: false, aliases: ["s.no", "sno", "sr no", "sl no", "no"] },
  {
    key: "customerName",
    label: "Customer Name",
    required: true,
    aliases: ["customer name", "customername", "client name", "party name", "company name", "customer"],
  },
  {
    key: "customerCode",
    label: "Customer Code",
    required: false,
    aliases: ["customer code", "customercode", "code", "party code"],
  },
  {
    key: "siteName",
    label: "Site Name",
    required: false,
    aliases: ["site name", "sitename", "project name", "site", "branch"],
  },
  {
    key: "address",
    label: "Site Address",
    required: true,
    aliases: ["site address", "address", "full address", "location", "street"],
  },
  { key: "city", label: "City", required: false, aliases: ["city", "town", "district", "place"] },
  { key: "state", label: "State", required: false, aliases: ["state", "state name"] },
  { key: "pincode", label: "Pincode", required: false, aliases: ["pincode", "pin code", "pin", "zip"] },
  {
    key: "phone",
    label: "Phone / Mobile",
    required: false,
    aliases: ["phone", "mobile", "contact", "phone no", "mobile no", "primary mobile"],
  },
  {
    key: "siteInCharge",
    label: "Site In-Charge",
    required: false,
    aliases: ["site in-charge", "in-charge", "contact person", "supervisor", "engineer"],
  },
  { key: "gstin", label: "GSTIN", required: false, aliases: ["gstin", "gst", "gst no"] },
  { key: "email", label: "Email", required: false, aliases: ["email", "e-mail"] },
];

interface BulkCustomerImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function BulkCustomerImportModal({ isOpen, onClose, onSuccess }: BulkCustomerImportModalProps) {
  const [smart,setSmart] = React.useState(true);
  const [busy,setBusy] = React.useState("");
  const [importMode, setImportMode] = React.useState<"CUSTOMERS" | "SITES">("CUSTOMERS");
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = React.useState("");
  const [sourceKind, setSourceKind] = React.useState<"EXCEL" | "PDF">("EXCEL");
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [rawSheetRows, setRawSheetRows] = React.useState<Record<string, any>[]>([]);
  const [columnMap, setColumnMap] = React.useState<Record<string, string>>({});
  const [parsing, setParsing] = React.useState(false);

  const [validating, setValidating] = React.useState(false);
  const [validation, setValidation] = React.useState<any | null>(null);
  const [editableRows, setEditableRows] = React.useState<any[]>([]);
  const [skipDuplicates, setSkipDuplicates] = React.useState(true);
  const [createDefaultSite, setCreateDefaultSite] = React.useState(true);
  const [importing, setImporting] = React.useState(false);
  const [importResult, setImportResult] = React.useState<any | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const resetState = () => {
    setStep(1);
    setFileName("");
    setSourceKind("EXCEL");
    setHeaders([]);
    setRawSheetRows([]);
    setColumnMap({});
    setValidation(null);
    setEditableRows([]);
    setImportResult(null);
  };

  const handleClose = () => {
    if (importing || parsing || busy) return;
    setSmart(true);
    resetState();
    onClose();
  };

  const activeFields = importMode === "SITES" ? SITE_TARGET_FIELDS : TARGET_FIELDS;

  const autoMapColumns = (cols: string[], modeOverride?: "CUSTOMERS" | "SITES") => {
    const fields = (modeOverride ?? importMode) === "SITES" ? SITE_TARGET_FIELDS : TARGET_FIELDS;
    const map: Record<string, string> = {};
    for (const field of fields) {
      const match = cols.find((c) => {
        const norm = c.trim().toLowerCase().replace(/[_\-]+/g, " ");
        return field.aliases.some((a) => norm === a || norm.includes(a));
      });
      if (match) {
        map[field.key] = match;
      }
    }
    setColumnMap(map);
  };

  const handleDownloadTemplate = () => {
    const rows =
      importMode === "SITES" ? SAMPLE_CUSTOMER_SITE_TEMPLATE_ROWS : SAMPLE_CUSTOMER_TEMPLATE_ROWS;
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, importMode === "SITES" ? "Sites_Details" : "Customers");
    XLSX.writeFile(
      wb,
      importMode === "SITES"
        ? "INVENTRA_Customer_Sites_Details_Template.xlsx"
        : "INVENTRA_Customer_Import_Template.xlsx"
    );
    toast.success("Sample Excel template downloaded");
  };

  const handleFileSelected = async (file: File) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    setFileName(file.name);

    if (lower.endsWith(".pdf")) {
      setSourceKind("PDF");
      setParsing(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch("/api/v1/customers/bulk-import/parse-pdf", {
          method: "POST",
          body: formData,
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error?.message || "Failed to parse PDF file");
        }
        const pdfRows = json.data?.rows || [];
        const mappedFromPdf = pdfRows.map((r: any, idx: number) => ({
          "S.No": r.sno || idx + 1,
          "Customer Name": r.name || "",
          Address: r.address || "",
          City: r.city || "",
          State: r.state || "",
          Pincode: r.pincode || "",
          Mobile: r.primaryMobile || "",
          GSTIN: r.gstin || "",
        }));
        const cols = Object.keys(mappedFromPdf[0] || {});
        setHeaders(cols);
        setRawSheetRows(mappedFromPdf);
        autoMapColumns(cols);
        toast.success(`Extracted ${mappedFromPdf.length} customer rows from PDF`);
        setStep(2);
      } catch (err: any) {
        toast.error(err.message || "PDF extraction failed");
      } finally {
        setParsing(false);
      }
      return;
    }

    if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".csv")) {
      setSourceKind("EXCEL");
      setParsing(true);
      try {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(firstSheet, { defval: "" });
        if (!rows || rows.length === 0) {
          throw new Error("The uploaded spreadsheet has no data rows.");
        }
        const cols = Object.keys(rows[0]);
        setHeaders(cols);
        setRawSheetRows(rows);
        autoMapColumns(cols);
        toast.success(`Loaded ${rows.length} rows from ${file.name}`);
        setStep(2);
      } catch (err: any) {
        toast.error(err.message || "Failed to read Excel/CSV file");
      } finally {
        setParsing(false);
      }
      return;
    }

    toast.error("Unsupported file format. Please upload .xlsx, .xls, .csv, or .pdf");
  };

  const buildMappedRows = () => {
    return rawSheetRows.map((raw, idx) => {
      const obj: Record<string, any> = { rowNumber: idx + 1 };
      for (const field of activeFields) {
        const srcCol = columnMap[field.key];
        if (srcCol && raw[srcCol] !== undefined) {
          obj[field.key] = raw[srcCol];
        }
      }
      return obj;
    });
  };

  const runValidation = async (rowsToValidate?: any[]) => {
    const payloadRows = rowsToValidate || buildMappedRows();
    if (!rowsToValidate) {
      if (importMode === "CUSTOMERS" && (!columnMap.name || !columnMap.address)) {
        toast.error("Please map both Customer Name and Address columns before validating.");
        return;
      }
      if (importMode === "SITES" && ((!columnMap.customerName && !columnMap.customerCode) || !columnMap.address)) {
        toast.error("Please map Customer Name (or Code) and Site Address before validating.");
        return;
      }
    }

    setValidating(true);
    try {
      const res = await fetch("/api/v1/customers/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: importMode,
          action: "validate",
          rows: payloadRows,
          skipDuplicates,
          createDefaultSite,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Validation failed");
      }
      setValidation(json.data);
      setEditableRows(json.data.rows || []);
      setStep(3);
    } catch (err: any) {
      toast.error(err.message || "Validation failed");
    } finally {
      setValidating(false);
    }
  };

  const handleRowFieldEdit = (rowIndex: number, field: string, value: string) => {
    setEditableRows((prev) =>
      prev.map((r, i) => (i === rowIndex ? { ...r, [field]: value } : r))
    );
  };

  const handleRemoveRow = (rowIndex: number) => {
    setEditableRows((prev) => prev.filter((_, i) => i !== rowIndex));
  };

  const handleExecuteImport = async () => {
    if (editableRows.length === 0) {
      return toast.error("No rows available to import.");
    }
    setImporting(true);
    try {
      const res = await fetch("/api/v1/customers/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: importMode,
          action: "import",
          rows: editableRows,
          skipDuplicates,
          createDefaultSite,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Bulk import failed");
      }
      setImportResult(json.data);
      setStep(4);
      toast.success(`Imported ${json.data.importedCount} customer(s) successfully!`);
      onSuccess();
    } catch (err: any) {
      toast.error(err.message || "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const headerOptions = [
    { value: "", label: "-- Not Mapped --" },
    ...headers.map((h) => ({ value: h, label: h })),
  ];

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-[#0B1E36] flex items-center gap-2">
            <Users2 className="h-5 w-5 text-[#F26522]" />
            Bulk Customer Import (Excel / CSV / PDF)
          </DialogTitle>
        </DialogHeader>

        {step === 1 && <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {[true,false].map(ai => <button type="button" key={String(ai)} aria-pressed={smart===ai}
            className={smart===ai ? "rounded-md bg-[#0B1E36] text-white px-4 py-2" : "px-4 py-2 text-slate-600"}
            disabled={!!busy || parsing} onClick={()=>setSmart(ai)}>{ai ? "DeepSeek import" : "Manual mapping"}</button>)}
        </div>}
        {smart ? <SmartImport busy={busy} setBusy={setBusy} onSuccess={onSuccess} onClose={handleClose}/> : <>
        {/* Step Indicator */}
        <div className="flex items-center gap-2 text-xs border-b border-slate-200 pb-3">
          {[
            { num: 1, label: "1. Upload File" },
            { num: 2, label: "2. Map Columns" },
            { num: 3, label: "3. Validate & Preview" },
            { num: 4, label: "4. Complete" },
          ].map((s) => (
            <div
              key={s.num}
              className={`px-2.5 py-1 rounded-full font-semibold ${
                step === s.num
                  ? "bg-[#0B1E36] text-white"
                  : step > s.num
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-100 text-slate-500"
              }`}
            >
              {s.label}
            </div>
          ))}
        </div>

        {/* STEP 1: UPLOAD */}
        {step === 1 && (
          <div className="space-y-4 py-2">
            {/* Import Mode Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setImportMode("CUSTOMERS")}
                className={`p-3 rounded-xl border text-left transition-all ${
                  importMode === "CUSTOMERS"
                    ? "border-[#0B1E36] bg-[#0B1E36]/5 ring-1 ring-[#0B1E36]"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="text-xs font-bold text-[#0B1E36]">1. Customer Master List</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Upload S.No, Customer Name, Address, City, State, Pincode (creates customers + optional default site).
                </div>
              </button>
              <button
                type="button"
                onClick={() => setImportMode("SITES")}
                className={`p-3 rounded-xl border text-left transition-all ${
                  importMode === "SITES"
                    ? "border-[#F26522] bg-orange-50/70 ring-1 ring-[#F26522]"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="text-xs font-bold text-[#0B1E36]">2. Detailed Sites &amp; Phone (Separate File)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Upload detailed sites, phone, site in-charge, GSTIN — automatically links &amp; enriches existing customers.
                </div>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-600">
                <p className="font-bold text-slate-900">
                  {importMode === "SITES"
                    ? "Upload Separate Detailed Site & Contact Export"
                    : "Import Customer Master from Previous Software"}
                </p>
                <p>
                  Supports Excel (<code>.xlsx</code>, <code>.xls</code>, <code>.csv</code>) and text-based{" "}
                  <code>.pdf</code> files.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={handleDownloadTemplate} className="text-xs shrink-0">
                <Download className="h-3.5 w-3.5 mr-1.5" /> Download Sample Excel
              </Button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileSelected(f);
                e.target.value = "";
              }}
            />

            <div
              onClick={() => !parsing && fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f && !parsing) void handleFileSelected(f);
              }}
              className="border-2 border-dashed border-slate-300 hover:border-[#F26522] rounded-2xl p-10 text-center cursor-pointer transition-colors bg-slate-50/60 hover:bg-orange-50/30"
            >
              {parsing ? (
                <div className="flex flex-col items-center gap-2 text-slate-600">
                  <Loader2 className="h-8 w-8 text-[#F26522] animate-spin" />
                  <p className="font-semibold text-sm">Parsing {fileName}...</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="h-8 w-8 text-emerald-600" />
                    <FileText className="h-8 w-8 text-[#F26522]" />
                  </div>
                  <p className="font-bold text-sm text-slate-900">
                    Click to select or drag &amp; drop Excel / CSV / PDF file
                  </p>
                  <p className="text-xs text-slate-500">Maximum 2,000 customer rows per import (PDF up to 10 MB)</p>
                  <Button type="button" size="sm" className="mt-2 bg-[#0B1E36] text-white text-xs">
                    <Upload className="h-3.5 w-3.5 mr-1.5" /> Browse File
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 2: COLUMN MAPPING */}
        {step === 2 && (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
              <span>
                File: <strong className="text-slate-900">{fileName}</strong>{" "}
                <Badge variant="outline" className="ml-1 text-[10px]">
                  {sourceKind} • {rawSheetRows.length} rows
                </Badge>
              </span>
              <span className="text-slate-500">Verify mapped columns below</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[50vh] overflow-y-auto pr-1">
              {activeFields.map((field) => (
                <div key={field.key} className="p-2.5 rounded-lg border border-slate-200 bg-white space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      {field.label} {field.required && <span className="text-red-500">*</span>}
                    </span>
                    {columnMap[field.key] && (
                      <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">Mapped</Badge>
                    )}
                  </div>
                  <SearchableCombobox
                    options={headerOptions}
                    value={columnMap[field.key] || ""}
                    onChange={(val) => setColumnMap((prev) => ({ ...prev, [field.key]: val }))}
                    placeholder="-- Not Mapped --"
                    searchPlaceholder="Search file column..."
                  />
                </div>
              ))}
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setStep(1)}>
                <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back
              </Button>
              <Button
                type="button"
                onClick={() => runValidation()}
                disabled={validating}
                isLoading={validating}
                loadingText="Validating..."
                className="bg-[#0B1E36] text-white"
              >
                Validate Rows <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* STEP 3: VALIDATE & PREVIEW */}
        {step === 3 && validation && (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                <div className="text-slate-500">Total Rows</div>
                <div className="text-lg font-bold text-slate-900">{editableRows.length}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50">
                <div className="text-emerald-700">Ready to Import</div>
                <div className="text-lg font-bold text-emerald-900">
                  {editableRows.filter((r) => r.isValid && (!skipDuplicates || !r.isDuplicate)).length}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50">
                <div className="text-amber-700">Duplicates</div>
                <div className="text-lg font-bold text-amber-900">
                  {editableRows.filter((r) => r.isDuplicate).length}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-red-200 bg-red-50">
                <div className="text-red-700">Errors</div>
                <div className="text-lg font-bold text-red-900">
                  {editableRows.filter((r) => !r.isValid).length}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="rounded border-slate-300 text-[#F26522]"
                />
                Skip duplicates
              </label>
              {importMode === "CUSTOMERS" && (
                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={createDefaultSite}
                    onChange={(e) => setCreateDefaultSite(e.target.checked)}
                    className="rounded border-slate-300 text-[#F26522]"
                  />
                  Auto-create Primary Construction Site (SITE-01) from address
                </label>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => runValidation(editableRows)}
                disabled={validating}
                className="ml-auto text-xs h-7"
              >
                Re-Validate Edits
              </Button>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-[42vh]">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] sticky top-0">
                  <tr>
                    <th className="px-2.5 py-2">S.No</th>
                    <th className="px-2.5 py-2">Customer Name</th>
                    {importMode === "SITES" && <th className="px-2.5 py-2">Site Name</th>}
                    <th className="px-2.5 py-2">Address</th>
                    <th className="px-2.5 py-2">City</th>
                    <th className="px-2.5 py-2">State</th>
                    <th className="px-2.5 py-2">Pincode</th>
                    <th className="px-2.5 py-2">{importMode === "SITES" ? "Phone" : "Mobile"}</th>
                    <th className="px-2.5 py-2">Status</th>
                    <th className="px-2.5 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {editableRows.map((row, idx) => (
                    <tr key={idx} className={!row.isValid ? "bg-red-50/40" : row.isDuplicate ? "bg-amber-50/40" : ""}>
                      <td className="px-2.5 py-1.5 font-mono text-slate-500">{row.sno || row.rowNumber}</td>
                      <td className="px-2.5 py-1.5 min-w-[160px]">
                        <Input
                          value={importMode === "SITES" ? row.customerName : row.name}
                          onChange={(e) =>
                            handleRowFieldEdit(idx, importMode === "SITES" ? "customerName" : "name", e.target.value)
                          }
                          className="h-7 text-xs"
                        />
                      </td>
                      {importMode === "SITES" && (
                        <td className="px-2.5 py-1.5 min-w-[150px]">
                          <Input
                            value={row.siteName || ""}
                            onChange={(e) => handleRowFieldEdit(idx, "siteName", e.target.value)}
                            className="h-7 text-xs"
                          />
                        </td>
                      )}
                      <td className="px-2.5 py-1.5 min-w-[180px]">
                        <Input
                          value={row.address}
                          onChange={(e) => handleRowFieldEdit(idx, "address", e.target.value)}
                          className="h-7 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 min-w-[100px]">
                        <Input
                          value={row.city}
                          onChange={(e) => handleRowFieldEdit(idx, "city", e.target.value)}
                          className="h-7 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 min-w-[110px]">
                        <Input
                          value={row.state}
                          onChange={(e) => handleRowFieldEdit(idx, "state", e.target.value)}
                          className="h-7 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 min-w-[85px]">
                        <Input
                          value={row.pincode}
                          onChange={(e) => handleRowFieldEdit(idx, "pincode", e.target.value)}
                          className="h-7 text-xs font-mono"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 min-w-[110px]">
                        <Input
                          value={importMode === "SITES" ? row.phone || "" : row.primaryMobile}
                          onChange={(e) =>
                            handleRowFieldEdit(idx, importMode === "SITES" ? "phone" : "primaryMobile", e.target.value)
                          }
                          className="h-7 text-xs font-mono"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {!row.isValid ? (
                          <span className="inline-flex items-center gap-1 text-red-600 font-semibold" title={Object.values(row.errors).join(", ")}>
                            <XCircle className="h-3.5 w-3.5" /> Error
                          </span>
                        ) : row.isDuplicate ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-semibold" title={row.warnings?.duplicate}>
                            <AlertTriangle className="h-3.5 w-3.5" /> Duplicate
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          className="text-slate-400 hover:text-red-600 p-1"
                          title="Remove row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setStep(2)} disabled={importing}>
                <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back
              </Button>
              <Button
                type="button"
                onClick={handleExecuteImport}
                disabled={importing}
                isLoading={importing}
                loadingText="Importing..."
                className="bg-[#F26522] hover:bg-[#EA580C] text-white font-semibold"
              >
                Import {editableRows.filter((r) => r.isValid && (!skipDuplicates || !r.isDuplicate)).length} Customers
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* STEP 4: COMPLETE */}
        {step === 4 && importResult && (
          <div className="py-6 text-center space-y-4">
            <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto" />
            <div>
              <h3 className="text-lg font-bold text-slate-900">Bulk Customer Import Complete</h3>
              <p className="text-sm text-slate-600 mt-1">
                Successfully created <strong>{importResult.importedCount}</strong> customer account(s)
                {importResult.skippedDuplicates > 0
                  ? ` (${importResult.skippedDuplicates} duplicates skipped)`
                  : ""}
                .
              </p>
            </div>
            <Button type="button" onClick={handleClose} className="bg-[#0B1E36] text-white">
              Done &amp; View Customers
            </Button>
          </div>
        )}
        </>}
      </DialogContent>
    </Dialog>
  );
}
