"use client";

import * as React from "react";
import Link from "next/link";
import {
  FileText,
  Plus,
  RefreshCw,
  Search,
  Printer,
  CheckCircle2,
  Clock,
  AlertCircle,
  TrendingUp,
  ReceiptIndianRupee,
  Receipt,
  ArrowRight,
  Filter,
  Truck,
  Landmark,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { TableSkeleton } from "@/components/ui/loading-states";
import { WhatsAppShareButton } from "@/components/ui/whatsapp-share-button";
import { SearchableCombobox, ComboboxOption } from "@/components/ui/searchable-combobox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetchWithClientCache, invalidateClientCache } from "@/lib/client-cache";
import {
  formatPaymentAccountLabel,
  getPaymentDetailsSummaryParts,
  isEligibleForAlternatePaymentDetails,
} from "@/lib/accounting/payment-details";

export default function InvoicesPage() {
  const [invoices, setInvoices] = React.useState<any[]>([]);
  const [statements, setStatements] = React.useState<any[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [typeFilter, setTypeFilter] = React.useState("ALL");
  const [taxFilter, setTaxFilter] = React.useState("ALL"); // ALL, GST, NON_GST

  // Convert Statement Modal
  const [isStatementModalOpen, setIsStatementModalOpen] = React.useState(false);
  const [selectedStatementId, setSelectedStatementId] = React.useState("");
  const [taxTreatment, setTaxTreatment] = React.useState<"TAX_INVOICE" | "BILL_OF_SUPPLY">("TAX_INVOICE");
  const [invDate, setInvDate] = React.useState(() => new Date().toISOString().split("T")[0]);
  const [dueDate, setDueDate] = React.useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().split("T")[0];
  });
  const [invNotes, setInvNotes] = React.useState("");
  const [transportCharges, setTransportCharges] = React.useState("");
  const [transportDescription, setTransportDescription] = React.useState("");
  const [paymentAccounts, setPaymentAccounts] = React.useState<any[]>([]);
  const [paymentSourceMode, setPaymentSourceMode] = React.useState<"SAVED" | "ONE_OFF">("SAVED");
  const [selectedPaymentAccountId, setSelectedPaymentAccountId] = React.useState("");
  const [oneOffPaymentMode, setOneOffPaymentMode] = React.useState<"UPI_ONLY" | "BANK_ONLY" | "BANK_AND_UPI">("UPI_ONLY");
  const [oneOffLabel, setOneOffLabel] = React.useState("");
  const [oneOffUpiMobile, setOneOffUpiMobile] = React.useState("");
  const [oneOffUpiId, setOneOffUpiId] = React.useState("");
  const [oneOffBankName, setOneOffBankName] = React.useState("");
  const [oneOffAccountHolder, setOneOffAccountHolder] = React.useState("");
  const [oneOffAccountNumber, setOneOffAccountNumber] = React.useState("");
  const [oneOffIfsc, setOneOffIfsc] = React.useState("");
  const [oneOffBranch, setOneOffBranch] = React.useState("");
  const [unbilledDns, setUnbilledDns] = React.useState<any[]>([]);
  const [loadingUnbilledDns, setLoadingUnbilledDns] = React.useState(false);
  const [userEditedTransport, setUserEditedTransport] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // View Invoice Detail Modal
  const [activeInvoice, setActiveInvoice] = React.useState<any | null>(null);

  const resetPaymentSelection = React.useCallback((accountsList?: any[]) => {
    const list = accountsList ?? paymentAccounts;
    const primary = list.find((a) => a.isPrimary) || list[0];
    setPaymentSourceMode("SAVED");
    setSelectedPaymentAccountId(primary?.id || "");
    setOneOffPaymentMode("UPI_ONLY");
    setOneOffLabel("");
    setOneOffUpiMobile("");
    setOneOffUpiId("");
    setOneOffBankName("");
    setOneOffAccountHolder("");
    setOneOffAccountNumber("");
    setOneOffIfsc("");
    setOneOffBranch("");
  }, [paymentAccounts]);

  // Auto-detect unbilled delivery notes with transport charges for selected statement
  React.useEffect(() => {
    if (!selectedStatementId) {
      setTransportCharges("");
      setTransportDescription("");
      setUnbilledDns([]);
      setUserEditedTransport(false);
      setTaxTreatment("TAX_INVOICE");
      resetPaymentSelection();
      return;
    }

    const st = statements.find((s) => s.id === selectedStatementId);
    if (!st || !st.customerId) {
      setUnbilledDns([]);
      return;
    }

    setTaxTreatment("TAX_INVOICE");
    resetPaymentSelection();
    let isMounted = true;
    setLoadingUnbilledDns(true);

    const queryUrl = `/api/v1/delivery-notes?customerId=${st.customerId}${
      st.customerSiteId ? `&customerSiteId=${st.customerSiteId}` : ""
    }`;

    fetch(queryUrl)
      .then((res) => res.json())
      .then((json) => {
        if (!isMounted || !json.success || !Array.isArray(json.data)) return;

        // Filter unbilled delivery notes with transport charges > 0 delivered on or before statement period end
        const periodEnd = st.periodEndDate ? new Date(st.periodEndDate) : null;
        const matchingDns = json.data.filter((dn: any) => {
          if (dn.isTransportBilled) return false;
          const charges = Number(dn.transportCharges || 0);
          if (charges <= 0) return false;
          if (periodEnd && dn.deliveryDate) {
            return new Date(dn.deliveryDate) <= periodEnd;
          }
          return true;
        });

        setUnbilledDns(matchingDns);

        const totalUnbilledTransport = matchingDns.reduce(
          (sum: number, dn: any) => sum + Number(dn.transportCharges || 0),
          0
        );

        if (!userEditedTransport) {
          if (totalUnbilledTransport > 0) {
            setTransportCharges(totalUnbilledTransport.toString());
            setTransportDescription(
              `Transportation & Delivery Freight Charges to Site (${matchingDns.map((d: any) => d.dnNumber).join(", ")})`
            );
          } else {
            setTransportCharges("");
            setTransportDescription("");
          }
        }
      })
      .catch((err) => {
        console.error("Error fetching unbilled delivery notes for statement:", err);
      })
      .finally(() => {
        if (isMounted) setLoadingUnbilledDns(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedStatementId, statements, userEditedTransport]);

  const loadData = async (forceRefresh = false) => {
    setIsLoading(true);
    try {
      const [invData, stmtData] = await Promise.all([
        fetchWithClientCache("/api/v1/invoices", {
          forceRefresh,
          onBackgroundUpdate: (fresh) => {
            if (fresh) setInvoices(fresh);
          },
        }),
        fetchWithClientCache("/api/v1/rentals/statements?status=APPROVED,FINALIZED", {
          forceRefresh,
          onBackgroundUpdate: (fresh) => {
            if (fresh) setStatements(fresh);
          },
        }),
      ]);

      if (invData) setInvoices(invData);
      if (stmtData) setStatements(stmtData);
    } catch (err) {
      console.error("Failed to load invoices", err);
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    loadData();
    fetch("/api/v1/invoices/payment-accounts")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.success && Array.isArray(json.data)) {
          setPaymentAccounts(json.data);
          const primary = json.data.find((a: any) => a.isPrimary) || json.data[0];
          if (primary?.id) setSelectedPaymentAccountId(primary.id);
        }
      })
      .catch(() => {});
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const stmtId = params.get("statementId");
      if (stmtId) {
        setSelectedStatementId(stmtId);
        setIsStatementModalOpen(true);
      }
    }
  }, []);

  const selectedStatement = React.useMemo(() => {
    return statements.find((st) => st.id === selectedStatementId) || null;
  }, [statements, selectedStatementId]);

  const canChangePaymentDetails = React.useMemo(
    () =>
      isEligibleForAlternatePaymentDetails(
        taxTreatment,
        selectedStatement?.customer?.gstStatus
      ),
    [taxTreatment, selectedStatement?.customer?.gstStatus]
  );

  const paymentAccountOptions = React.useMemo<ComboboxOption[]>(() => {
    return paymentAccounts.map((acc) => ({
      value: acc.id,
      label: formatPaymentAccountLabel(acc),
      sublabel: acc.isPrimary
        ? "Primary company collection account"
        : acc.paymentMode === "UPI_ONLY"
        ? "UPI / GPay only"
        : acc.ifscCode || acc.bankName || "Saved account",
      badge: acc.isPrimary ? "PRIMARY" : acc.paymentMode === "UPI_ONLY" ? "UPI" : "SAVED",
    }));
  }, [paymentAccounts]);

  const selectedSavedAccount = React.useMemo(
    () => paymentAccounts.find((a) => a.id === selectedPaymentAccountId) || null,
    [paymentAccounts, selectedPaymentAccountId]
  );

  const statementOptions = React.useMemo<ComboboxOption[]>(() => {
    return statements.map((st) => {
      const isAlreadyInvoiced = st.invoices?.some((inv: any) => inv.status !== "CANCELLED");
      const invoiceNo = isAlreadyInvoiced
        ? st.invoices?.find((inv: any) => inv.status !== "CANCELLED")?.invoiceNumber
        : null;
      const amountStr = Number(st.netPayableAmount || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      return {
        value: st.id,
        label: `${st.statementNumber} — ${st.customer?.name || "Customer"} (₹${amountStr})`,
        sublabel: isAlreadyInvoiced
          ? `Already Invoiced (${invoiceNo})`
          : `${st.billingMode === "SITE_WISE" ? st.customerSite?.siteName || "Site" : "Consolidated"} • ${st.status}`,
        badge: isAlreadyInvoiced ? "INVOICED" : st.status,
        disabled: isAlreadyInvoiced,
      };
    });
  }, [statements]);

  const handleConvertStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStatementId) {
      setErrorMsg("Please select an approved statement");
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const payload: any = {
        statementId: selectedStatementId,
        invoiceDate: invDate,
        dueDate,
        notes: invNotes || undefined,
        taxTreatment,
        transportCharges: transportCharges ? parseFloat(transportCharges) : undefined,
        transportDescription: transportDescription || undefined,
      };

      if (canChangePaymentDetails) {
        if (paymentSourceMode === "ONE_OFF") {
          payload.paymentDetailsOverride = {
            paymentMode: oneOffPaymentMode,
            label: oneOffLabel || undefined,
            upiMobile: oneOffPaymentMode !== "BANK_ONLY" ? oneOffUpiMobile || undefined : undefined,
            upiId: oneOffPaymentMode !== "BANK_ONLY" ? oneOffUpiId || undefined : undefined,
            bankName: oneOffPaymentMode !== "UPI_ONLY" ? oneOffBankName || undefined : undefined,
            accountHolderName: oneOffPaymentMode !== "UPI_ONLY" ? oneOffAccountHolder || undefined : undefined,
            accountNumber: oneOffPaymentMode !== "UPI_ONLY" ? oneOffAccountNumber || undefined : undefined,
            ifscCode: oneOffPaymentMode !== "UPI_ONLY" ? oneOffIfsc.toUpperCase() || undefined : undefined,
            branchName: oneOffPaymentMode !== "UPI_ONLY" ? oneOffBranch || undefined : undefined,
          };
        } else if (selectedPaymentAccountId) {
          payload.paymentBankAccountId = selectedPaymentAccountId;
        }
      }

      const res = await fetch("/api/v1/invoices/from-statement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error?.message || "Failed to generate invoice");
      }
      setIsStatementModalOpen(false);
      setSelectedStatementId("");
      setTaxTreatment("TAX_INVOICE");
      setTransportCharges("");
      setTransportDescription("");
      resetPaymentSelection();
      setUnbilledDns([]);
      setUserEditedTransport(false);
      invalidateClientCache("/api/v1/invoices");
      invalidateClientCache("/api/v1/rentals/statements");
      invalidateClientCache("/api/v1/delivery-notes");
      await loadData(true);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredInvoices = invoices.filter((inv) => {
    const matchesSearch =
      inv.invoiceNumber.toLowerCase().includes(search.toLowerCase()) ||
      inv.customer?.name.toLowerCase().includes(search.toLowerCase()) ||
      (inv.customerGstin && inv.customerGstin.toLowerCase().includes(search.toLowerCase()));

    const matchesStatus = statusFilter === "ALL" || inv.paymentStatus === statusFilter;
    const matchesType = typeFilter === "ALL" || inv.invoiceType === typeFilter;
    const matchesTax =
      taxFilter === "ALL" ||
      (taxFilter === "GST" && !inv.snapshotPayload?.isBillOfSupply) ||
      (taxFilter === "NON_GST" && inv.snapshotPayload?.isBillOfSupply);

    return matchesSearch && matchesStatus && matchesType && matchesTax;
  });

  // Calculate totals
  const totalBilled = invoices.reduce((sum, i) => sum + Number(i.grandTotal ?? i.totalAmount ?? 0), 0);
  const totalPaid = invoices.reduce((sum, i) => sum + Number(i.paidAmount ?? 0), 0);
  const totalOutstanding = invoices.reduce((sum, i) => sum + Number(i.outstandingAmount ?? i.balanceAmount ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0B1E36] break-words">Tax Invoices</h1>
          <p className="text-sm text-slate-500">
            GST-compliant sales and monthly rental invoices with automated double-entry ledger posting
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadData(true)}
            disabled={isLoading}
            className="border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setErrorMsg(null);
              setIsStatementModalOpen(true);
            }}
            className="bg-[#F26522] hover:bg-[#EA580C] text-white"
          >
            <ReceiptIndianRupee className="w-4 h-4 mr-2" />
            Convert Statement to Invoice
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">Total Invoices</span>
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-[#0B1E36] mt-2">{invoices.length}</div>
          <div className="text-xs text-slate-500 mt-1">Generated tax invoices</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">Total Billed</span>
            <TrendingUp className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-bold text-[#0B1E36] mt-2">
            ₹{totalBilled.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 mt-1">Gross revenue invoiced</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">Total Collected</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-600 mt-2">
            ₹{totalPaid.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 mt-1">Customer receipts applied</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">Outstanding Balance</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-amber-600 mt-2">
            ₹{totalOutstanding.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 mt-1">Accounts receivable balance</div>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by invoice number, customer name, or GSTIN..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[175px] bg-white">
                <SelectValue placeholder="All Payment Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Payment Statuses</SelectItem>
                <SelectItem value="UNPAID">Unpaid</SelectItem>
                <SelectItem value="PARTIALLY_PAID">Partially Paid</SelectItem>
                <SelectItem value="PAID">Paid</SelectItem>
                <SelectItem value="OVERDUE">Overdue</SelectItem>
              </SelectContent>
            </Select>

            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-full sm:w-[165px] bg-white">
                <SelectValue placeholder="All Invoice Types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Invoice Types</SelectItem>
                <SelectItem value="RENTAL">Rental Invoice</SelectItem>
                <SelectItem value="SALES">Sales Invoice</SelectItem>
                <SelectItem value="SERVICE">Service Invoice</SelectItem>
              </SelectContent>
            </Select>

            <Select value={taxFilter} onValueChange={setTaxFilter}>
              <SelectTrigger className="w-full sm:w-[185px] bg-white">
                <SelectValue placeholder="All Tax Treatments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Tax Treatments</SelectItem>
                <SelectItem value="GST">GST Tax Invoices</SelectItem>
                <SelectItem value="NON_GST">Non-GST / Bill of Supply</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Mobile Invoice Cards */}
        <div className="md:hidden divide-y divide-slate-100">
          {isLoading ? (
            <div className="py-6 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-24 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : filteredInvoices.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No tax invoices found matching your criteria
            </div>
          ) : (
            filteredInvoices.map((inv) => (
              <div key={inv.id} className="py-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono font-bold text-[#0B1E36] text-sm">{inv.invoiceNumber}</div>
                    <div className="text-[11px] text-slate-400">
                      {new Date(inv.invoiceDate).toLocaleDateString("en-IN")} • Due {new Date(inv.dueDate).toLocaleDateString("en-IN")}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                      inv.paymentStatus === "PAID"
                        ? "bg-emerald-100 text-emerald-800"
                        : inv.paymentStatus === "PARTIALLY_PAID"
                        ? "bg-sky-100 text-sky-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {inv.paymentStatus}
                  </span>
                </div>
                <div>
                  <div className="font-semibold text-slate-800">{inv.customer?.name}</div>
                  <div className="text-[11px] text-slate-500">{inv.customerSite?.siteName || "Consolidated / Multiple Sites"}</div>
                </div>
                <div className="flex items-center justify-between bg-slate-50 rounded-lg p-2">
                  <span className="text-slate-500">{inv.invoiceType}</span>
                  <span className="font-mono font-bold text-[#0B1E36] text-sm">
                    ₹{Number(inv.grandTotal ?? inv.totalAmount ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <WhatsAppShareButton doc={inv} docType="INVOICE" />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.open(`/api/v1/invoices/${inv.id}/print`, "_blank")}
                    className="h-8 px-2.5 text-xs"
                  >
                    <Printer className="w-3.5 h-3.5 mr-1" /> Print
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveInvoice(inv)}
                    className="h-8 px-2.5 text-xs text-[#0B1E36]"
                  >
                    View
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm text-left min-w-[950px]">
            <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Invoice #</th>
                <th className="px-4 py-3 whitespace-nowrap">Customer & Site</th>
                <th className="px-4 py-3 whitespace-nowrap">Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Due Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Type</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Taxable</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">GST</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Total Amount</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Status</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <TableSkeleton columns={10} rows={5} />
              ) : filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                    No tax invoices found matching your criteria
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 font-semibold text-[#0B1E36]">
                      {inv.invoiceNumber}
                      {inv.rentalStatement && (
                        <span className="block text-[11px] font-normal text-sky-600">
                          Ref: {inv.rentalStatement.statementNumber}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{inv.customer?.name}</div>
                      <div className="text-xs text-slate-500">
                        {inv.customerSite?.siteName || "Consolidated / Multiple Sites"}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {new Date(inv.invoiceDate).toLocaleDateString("en-IN")}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {new Date(inv.dueDate).toLocaleDateString("en-IN")}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-800">
                        {inv.invoiceType}
                      </span>
                      {Number(inv.totalTaxAmount ?? inv.totalTax ?? 0) === 0 && (
                        <span className="block mt-0.5 text-[10px] font-semibold text-emerald-700">
                          Bill of Supply
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-700">
                      ₹{Number(inv.taxableAmount ?? inv.subtotal ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-slate-600">
                      {Number(inv.totalTaxAmount ?? inv.totalTax ?? 0) === 0 ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {inv.snapshotPayload?.gstPolicy?.reverseCharge?"Reverse charge":inv.snapshotPayload?.isBillOfSupply?"Bill of supply":"No tax collected"}
                        </span>
                      ) : (
                        <>
                          <div>₹{Number(inv.totalTaxAmount ?? inv.totalTax ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</div>
                          <div className="text-[10px] text-slate-400">
                            {inv.isInterState ? "IGST" : "CGST+SGST"}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-[#0B1E36]">
                      ₹{Number(inv.grandTotal ?? inv.totalAmount ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                          inv.paymentStatus === "PAID"
                            ? "bg-emerald-100 text-emerald-800"
                            : inv.paymentStatus === "PARTIALLY_PAID"
                            ? "bg-sky-100 text-sky-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {inv.paymentStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <WhatsAppShareButton doc={inv} docType="INVOICE" />
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => window.open(`/api/v1/invoices/${inv.id}/print`, "_blank")}
                          title="Print A4 Tax Invoice"
                          className="h-8 w-8 p-0 text-slate-600 hover:text-[#F26522]"
                        >
                          <Printer className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setActiveInvoice(inv)}
                          className="h-8 px-2 text-xs text-[#0B1E36] hover:bg-slate-100"
                        >
                          View
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Convert Statement to Invoice Modal */}
      <Dialog open={isStatementModalOpen} onOpenChange={setIsStatementModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-[#0B1E36]">
              Convert Rental Statement to Tax Invoice
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleConvertStatement} className="space-y-4">
            <fieldset
              disabled={isSubmitting}
              className={cn("space-y-4 border-0 p-0 m-0 min-w-0 transition-opacity", isSubmitting && "pointer-events-none opacity-60")}
            >
            {errorMsg && (
              <div className="p-3 text-xs bg-red-50 text-red-600 rounded-md border border-red-200">
                {errorMsg}
              </div>
            )}

            <div>
              <Label className="text-xs font-medium text-slate-700">
                Select Approved Statement *
              </Label>
              <div className="mt-1">
                <SearchableCombobox
                  options={statementOptions}
                  value={selectedStatementId}
                  onChange={(val) => setSelectedStatementId(val)}
                  placeholder="-- Choose Approved Statement --"
                  searchPlaceholder="Search statement # or customer..."
                  emptyText="No approved or finalized statements found."
                  required
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Only statements in APPROVED or FINALIZED status can be invoiced.
              </p>

              {selectedStatement && (
                <div className="mt-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1.5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Customer:</span>
                    <span className="font-semibold text-slate-800">{selectedStatement.customer?.name}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Construction Site:</span>
                    <span className="font-semibold text-slate-800">
                      {selectedStatement.customerSite?.siteName || "Consolidated (All Sites)"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Billing Period:</span>
                    <span className="text-slate-700 font-mono">
                      {new Date(selectedStatement.periodStartDate).toLocaleDateString("en-IN")} to{" "}
                      {new Date(selectedStatement.periodEndDate).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-1.5">
                    <span className="text-slate-700 font-bold">Net Rental Payable:</span>
                    <span className="font-bold font-mono text-emerald-600 text-sm">
                      ₹{Number(selectedStatement.netPayableAmount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Tax Treatment / Bill Type Selector */}
            <div className="p-3 bg-slate-50/80 border border-slate-200 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Receipt className="h-4 w-4 text-[#0B1E36]" />
                  Tax Treatment / Bill Type *
                </Label>
                {selectedStatement?.customer?.gstStatus === "UNREGISTERED" && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    Unregistered Customer
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div
                  onClick={() => setTaxTreatment("TAX_INVOICE")}
                  className={cn(
                    "flex flex-col p-2.5 rounded-lg border text-xs cursor-pointer transition-all",
                    taxTreatment === "TAX_INVOICE"
                      ? "border-[#0B1E36] bg-[#0B1E36]/5 text-slate-900 ring-1 ring-[#0B1E36]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                  )}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>Tax Invoice</span>
                    <span className="text-[10px] font-semibold text-[#F26522] bg-orange-50 px-1.5 py-0.5 rounded border border-orange-200">
                      Configured GST rate
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1">
                    Use for taxable supplies, including unregistered customers.
                  </span>
                </div>

                <div
                  onClick={() => setTaxTreatment("BILL_OF_SUPPLY")}
                  className={cn(
                    "flex flex-col p-2.5 rounded-lg border text-xs cursor-pointer transition-all",
                    taxTreatment === "BILL_OF_SUPPLY"
                      ? "border-emerald-600 bg-emerald-50/60 text-slate-900 ring-1 ring-emerald-600"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                  )}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>Bill of Supply</span>
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                      0% GST (Non-Taxable)
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1">
                    Only for supplies approved for this treatment by your accountant.
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-xs font-medium text-slate-700">Invoice Date *</Label>
                <Input
                  type="date"
                  value={invDate}
                  onChange={(e) => setInvDate(e.target.value)}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-medium text-slate-700">Due Date *</Label>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  required
                  className="mt-1"
                />
              </div>
            </div>

            {/* Optional Transportation / Freight Charges Section */}
            <div className="p-3 bg-orange-50/40 border border-orange-200/70 rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Truck className="h-4 w-4 text-[#F26522]" />
                  Transportation / Freight Charges (₹) (Optional)
                </Label>
                {unbilledDns.length > 0 && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white text-orange-700 border border-orange-200 font-semibold shadow-2xs">
                    {unbilledDns.length} unbilled delivery trip{unbilledDns.length > 1 ? "s" : ""}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.00"
                    value={transportCharges}
                    onChange={(e) => {
                      setTransportCharges(e.target.value);
                      setUserEditedTransport(true);
                    }}
                    className="bg-white font-mono text-xs"
                  />
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    One-time freight charge on this tax invoice (does not carry forward to monthly statements).
                  </span>
                </div>

                <div>
                  <Input
                    placeholder="Freight description (optional)"
                    value={transportDescription}
                    onChange={(e) => setTransportDescription(e.target.value)}
                    className="bg-white text-xs"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    Tariff SAC: 9965 (Goods Transport Agency)
                  </span>
                </div>
              </div>

              {unbilledDns.length > 0 && (
                <div className="text-[11px] text-slate-600 bg-white/90 p-2 rounded border border-orange-100 flex items-center justify-between mt-1">
                  <span>
                    Auto-detected{" "}
                    <strong>
                      ₹
                      {unbilledDns
                        .reduce((sum, d) => sum + Number(d.transportCharges || 0), 0)
                        .toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </strong>{" "}
                    from {unbilledDns.length} unbilled delivery note(s):{" "}
                    <span className="font-mono text-slate-500">{unbilledDns.map((d) => d.dnNumber).join(", ")}</span>
                  </span>
                  {!userEditedTransport && (
                    <span className="text-[10px] text-emerald-600 font-semibold shrink-0 ml-2">Pre-filled</span>
                  )}
                </div>
              )}
            </div>

            {canChangePaymentDetails && (
              <div className="p-3 bg-blue-50/40 border border-blue-200/80 rounded-lg space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Landmark className="h-4 w-4 text-[#0B1E36]" />
                    Payment Collection Details (Bill of Supply · Unregistered)
                  </Label>
                  <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => setPaymentSourceMode("SAVED")}
                      className={cn(
                        "px-2.5 py-1 rounded text-[11px] font-medium transition-colors",
                        paymentSourceMode === "SAVED"
                          ? "bg-[#0B1E36] text-white"
                          : "text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      Saved Account
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentSourceMode("ONE_OFF")}
                      className={cn(
                        "px-2.5 py-1 rounded text-[11px] font-medium transition-colors",
                        paymentSourceMode === "ONE_OFF"
                          ? "bg-[#0B1E36] text-white"
                          : "text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      One-Off Details
                    </button>
                  </div>
                </div>

                {paymentSourceMode === "SAVED" ? (
                  <div className="space-y-2">
                    <SearchableCombobox
                      options={paymentAccountOptions}
                      value={selectedPaymentAccountId}
                      onChange={setSelectedPaymentAccountId}
                      placeholder="Select saved bank / GPay account..."
                      searchPlaceholder="Search bank, label, or GPay number..."
                      emptyText="No saved accounts found. Switch to One-Off Details or add one in Company Profile."
                    />
                    {selectedSavedAccount && (
                      <div className="text-[11px] text-slate-700 bg-white p-2 rounded border border-blue-100 space-y-0.5">
                        {selectedSavedAccount.bankName && (
                          <div>
                            <span className="font-semibold">Bank:</span> {selectedSavedAccount.bankName}
                            {selectedSavedAccount.accountNumberMasked ? ` · A/C ${selectedSavedAccount.accountNumberMasked}` : ""}
                            {selectedSavedAccount.ifscCode ? ` · IFSC ${selectedSavedAccount.ifscCode}` : ""}
                          </div>
                        )}
                        {(selectedSavedAccount.upiMobile || selectedSavedAccount.upiId) && (
                          <div className="flex items-center gap-1.5 text-[#0B1E36] font-medium">
                            <Smartphone className="h-3.5 w-3.5" />
                            <span>
                              {selectedSavedAccount.upiMobile ? `GPay: ${selectedSavedAccount.upiMobile}` : ""}
                              {selectedSavedAccount.upiMobile && selectedSavedAccount.upiId ? " · " : ""}
                              {selectedSavedAccount.upiId ? `UPI: ${selectedSavedAccount.upiId}` : ""}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5 bg-white p-2.5 rounded border border-blue-100">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <Label className="text-[11px] text-slate-600">Payment Mode *</Label>
                        <div className="mt-1">
                          <SearchableCombobox
                            options={[
                              { value: "UPI_ONLY", label: "UPI / GPay Only" },
                              { value: "BANK_ONLY", label: "Bank Account Only" },
                              { value: "BANK_AND_UPI", label: "Bank + UPI / GPay" },
                            ]}
                            value={oneOffPaymentMode}
                            onChange={(val) => setOneOffPaymentMode((val as any) || "UPI_ONLY")}
                            allowClear={false}
                          />
                        </div>
                      </div>
                      <div>
                        <Label className="text-[11px] text-slate-600">Display Label (Optional)</Label>
                        <Input
                          placeholder="e.g. Collection GPay"
                          value={oneOffLabel}
                          onChange={(e) => setOneOffLabel(e.target.value)}
                          className="mt-1 h-9 text-xs"
                        />
                      </div>
                    </div>

                    {oneOffPaymentMode !== "BANK_ONLY" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <Label className="text-[11px] text-slate-600">GPay / PhonePe Number</Label>
                          <Input
                            placeholder="10-digit mobile number"
                            maxLength={10}
                            value={oneOffUpiMobile}
                            onChange={(e) => setOneOffUpiMobile(e.target.value.replace(/\D/g, ""))}
                            className="mt-1 h-9 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-slate-600">UPI ID (Optional)</Label>
                          <Input
                            placeholder="name@okaxis"
                            value={oneOffUpiId}
                            onChange={(e) => setOneOffUpiId(e.target.value)}
                            className="mt-1 h-9 text-xs font-mono"
                          />
                        </div>
                      </div>
                    )}

                    {oneOffPaymentMode !== "UPI_ONLY" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <Label className="text-[11px] text-slate-600">Bank Name *</Label>
                          <Input
                            placeholder="e.g. ICICI Bank"
                            value={oneOffBankName}
                            onChange={(e) => setOneOffBankName(e.target.value)}
                            className="mt-1 h-9 text-xs"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-slate-600">Account Holder Name *</Label>
                          <Input
                            placeholder="Beneficiary name"
                            value={oneOffAccountHolder}
                            onChange={(e) => setOneOffAccountHolder(e.target.value)}
                            className="mt-1 h-9 text-xs"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-slate-600">Account Number *</Label>
                          <Input
                            placeholder="9-25 alphanumeric"
                            value={oneOffAccountNumber}
                            onChange={(e) => setOneOffAccountNumber(e.target.value)}
                            className="mt-1 h-9 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-slate-600">IFSC Code *</Label>
                          <Input
                            placeholder="ICIC0001234"
                            maxLength={11}
                            value={oneOffIfsc}
                            onChange={(e) => setOneOffIfsc(e.target.value.toUpperCase())}
                            className="mt-1 h-9 text-xs font-mono uppercase"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Label className="text-[11px] text-slate-600">Branch Name (Optional)</Label>
                          <Input
                            placeholder="Branch name"
                            value={oneOffBranch}
                            onChange={(e) => setOneOffBranch(e.target.value)}
                            className="mt-1 h-9 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[10px] text-slate-500">
                  These payment details are frozen on this Bill of Supply snapshot when generated. Tax treatment is determined by invoice tax rules and all received payments must still be recorded in the ledger.
                </p>
              </div>
            )}

            <div>
              <Label className="text-xs font-medium text-slate-700">Invoice Notes / Remarks</Label>
              <Input
                placeholder="Optional notes to appear on invoice..."
                value={invNotes}
                onChange={(e) => setInvNotes(e.target.value)}
                className="mt-1"
              />
            </div>

            <div className="bg-slate-50 p-3 rounded-md text-xs text-slate-600 border border-slate-200 space-y-1">
              <div className="font-semibold text-slate-700">
                {taxTreatment === "BILL_OF_SUPPLY"
                  ? "Automated Non-GST Bill of Supply Posting:"
                  : "Automated Tax Invoice & GST Posting:"}
              </div>
              <ul className="list-disc list-inside space-y-0.5 text-slate-500">
                <li>Generates sequential invoice series number (INV-YYYY-NNNN).</li>
                {taxTreatment === "BILL_OF_SUPPLY" ? (
                  <>
                    <li>No GST will be charged (0% tax rate). Taxable = Grand Total.</li>
                    <li>Posts GL journal: Debits Accounts Receivable (1030), Credits Rental Income (4010). Zero tax liability posted.</li>
                    <li>Renders statutory Bill of Supply (Non-GST) for client print & PDF.</li>
                  </>
                ) : (
                  <>
                    <li>Calculates CGST/SGST (intra-state) or IGST (inter-state) with paise round-off.</li>
                    <li>Posts GL journal: Debits Accounts Receivable (1030), Credits Rental Income (4010), Credits GST Output Liability (2041/2042/2043).</li>
                  </>
                )}
                <li>Freezes finalized snapshot payload ensuring immutable financial records.</li>
              </ul>
            </div>
            </fieldset>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsStatementModalOpen(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting}
                isLoading={isSubmitting}
                loadingText={taxTreatment === "BILL_OF_SUPPLY" ? "Generating Bill of Supply..." : "Generating Tax Invoice..."}
                className="bg-[#F26522] hover:bg-[#EA580C] text-white"
              >
                {taxTreatment === "BILL_OF_SUPPLY" ? "Generate Bill of Supply (Non-GST)" : "Generate Tax Invoice"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Invoice Detail View Modal */}
      {activeInvoice && (
        <Dialog open={!!activeInvoice} onOpenChange={() => setActiveInvoice(null)}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
            <DialogHeader className="text-left">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pr-6">
                <DialogTitle className="text-base sm:text-lg font-bold text-[#0B1E36] leading-snug text-left">
                  Invoice {activeInvoice.invoiceNumber}
                </DialogTitle>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <WhatsAppShareButton doc={activeInvoice} docType="INVOICE" />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(`/api/v1/invoices/${activeInvoice.id}/print`, "_blank")}
                    className="text-xs whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5 mr-1.5" />
                    Print A4
                  </Button>
                </div>
              </div>
            </DialogHeader>

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div>
                  <span className="text-slate-500 block">Customer:</span>
                  <span className="font-semibold text-slate-800">{activeInvoice.customer?.name}</span>
                  <span className="block text-slate-500 mt-1">GSTIN: {activeInvoice.customerGstin || "Unregistered"}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Site / Destination:</span>
                  <span className="font-semibold text-slate-800">
                    {activeInvoice.customerSite?.siteName || "Consolidated / Multiple Sites"}
                  </span>
                  <span className="block text-slate-500 mt-1">
                    Place of Supply: State {activeInvoice.placeOfSupply} ({activeInvoice.isInterState ? "Inter-State" : "Intra-State"})
                  </span>
                </div>
              </div>

              {/* Items List */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left">
                  <thead className="bg-slate-100 text-slate-600 font-semibold">
                    <tr>
                      <th className="p-2">Item Description</th>
                      <th className="p-2 text-center">HSN/SAC</th>
                      <th className="p-2 text-right">Qty</th>
                      <th className="p-2 text-right">Rate</th>
                      <th className="p-2 text-right">Taxable</th>
                      <th className="p-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeInvoice.items?.map((item: any, idx: number) => (
                      <tr key={idx}>
                        <td className="p-2 font-medium">{item.itemDescription}</td>
                        <td className="p-2 text-center text-slate-500">{item.hsnSacCode}</td>
                        <td className="p-2 text-right">{Number(item.quantity).toFixed(2)} {item.uom}</td>
                        <td className="p-2 text-right">₹{Number(item.unitRate).toFixed(2)}</td>
                        <td className="p-2 text-right font-medium">₹{Number(item.taxableValue).toFixed(2)}</td>
                        <td className="p-2 text-right font-bold">₹{Number(item.totalAmount).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Financial Summary */}
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-1.5 text-right">
                <div className="flex justify-between">
                  <span className="text-slate-500">Taxable Subtotal:</span>
                  <span className="font-semibold">₹{Number(activeInvoice.taxableAmount ?? activeInvoice.subtotal ?? 0).toFixed(2)}</span>
                </div>
                {Number(activeInvoice.totalTaxAmount ?? activeInvoice.totalTax ?? 0) === 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>Tax (GST):</span>
                    <span>₹0.00 (Bill of Supply / Exempt)</span>
                  </div>
                )}
                {Number(activeInvoice.cgstAmount ?? activeInvoice.totalCgst ?? 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>CGST:</span>
                    <span>₹{Number(activeInvoice.cgstAmount ?? activeInvoice.totalCgst ?? 0).toFixed(2)}</span>
                  </div>
                )}
                {Number(activeInvoice.sgstAmount ?? activeInvoice.totalSgst ?? 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>SGST:</span>
                    <span>₹{Number(activeInvoice.sgstAmount ?? activeInvoice.totalSgst ?? 0).toFixed(2)}</span>
                  </div>
                )}
                {Number(activeInvoice.igstAmount ?? activeInvoice.totalIgst ?? 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST:</span>
                    <span>₹{Number(activeInvoice.igstAmount ?? activeInvoice.totalIgst ?? 0).toFixed(2)}</span>
                  </div>
                )}
                {Number(activeInvoice.roundOff ?? activeInvoice.roundOffAmount ?? 0) !== 0 && (
                  <div className="flex justify-between text-slate-500">
                    <span>Round Off:</span>
                    <span>₹{Number(activeInvoice.roundOff ?? activeInvoice.roundOffAmount ?? 0).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-1 text-sm font-bold text-[#0B1E36]">
                  <span>Grand Total:</span>
                  <span>₹{Number(activeInvoice.grandTotal ?? activeInvoice.totalAmount ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-xs text-emerald-600 font-semibold">
                  <span>Amount Paid:</span>
                  <span>₹{Number(activeInvoice.paidAmount ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-xs text-amber-600 font-bold">
                  <span>Balance Due:</span>
                  <span>₹{Number(activeInvoice.outstandingAmount ?? activeInvoice.balanceAmount ?? 0).toFixed(2)}</span>
                </div>
              </div>

              {activeInvoice.snapshotPayload?.paymentDetails && (() => {
                const pd = activeInvoice.snapshotPayload.paymentDetails;
                const summary = getPaymentDetailsSummaryParts(pd);
                if (!summary.hasBank && !summary.hasUpi) return null;
                return (
                  <div className="bg-blue-50/50 border border-blue-200/80 rounded-lg p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0B1E36]">Frozen Payment Collection Details</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-white border border-blue-200 text-blue-800">
                        {pd.sourceType === "ONE_OFF"
                          ? "One-Off"
                          : pd.sourceType === "SAVED_ACCOUNT"
                          ? "Saved Alternate"
                          : "Primary Account"}
                      </span>
                    </div>
                    {summary.hasBank && <div className="text-slate-700">{summary.bankLine}</div>}
                    {summary.hasUpi && <div className="text-[#0B1E36] font-medium">{summary.upiLine}</div>}
                  </div>
                );
              })()}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setActiveInvoice(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

