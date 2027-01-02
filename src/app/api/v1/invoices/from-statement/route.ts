import {invoicePolicy} from "@/lib/accounting/gst-policy";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { generateNextDocumentNumber, getCurrentFiscalYear } from "@/lib/document-series";
import { generateRentalInvoiceFromStatementSchema } from "@/lib/schemas/accounting";
import {
  calculateGst,
  calculateRoundOff,
} from "@/lib/accounting/gst-engine";
import { postJournalEntry } from "@/lib/accounting/ledger";
import { getSystemAccount } from "@/lib/accounting/chart-of-accounts";
import { resolveAccountByRole } from "@/lib/accounting/account-mapping";
import { validationErrorResponse } from "@/lib/api-validation";
import { logAuditEvent } from "@/lib/audit";
import {
  freezePaymentDetailsFromBankAccount,
  isEligibleForAlternatePaymentDetails,
  type FrozenPaymentDetails,
} from "@/lib/accounting/payment-details";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "billing", "create");

    const body = await req.json();
    const parsed = generateRentalInvoiceFromStatementSchema.safeParse(body);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error);
    }

    const {
      statementId,
      invoiceDate: reqInvDate,
      dueDate: reqDueDate,
      notes,
      taxTreatment = "TAX_INVOICE",
      transportCharges: reqTransport,
      transportDescription,
      paymentBankAccountId,
      paymentDetailsOverride,
    } = parsed.data;

    const statement = await db.rentalStatement.findUnique({
      where: { id: statementId },
      include: {
        customer: true,
        customerSite: true,
        items: {
          include: {
            materialVariant: true,
            customerSite: true,
          },
        },
        siteSummaries: {
          include: { customerSite: true },
        },
      },
    });

    if (!statement) {
      return NextResponse.json({ success: false, error: { message: "Rental Statement not found" } }, { status: 404 });
    }

    // Must be APPROVED or FINALIZED
    if (statement.status !== "APPROVED" && statement.status !== "FINALIZED") {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: `Statement ${statement.statementNumber} is in ${statement.status} status. Only APPROVED or FINALIZED statements can be converted into tax invoices.`,
          },
        },
        { status: 400 }
      );
    }

    // Prevent duplicate invoicing of the same statement
    const existingInvoice = await db.invoice.findFirst({
      where: {
        rentalStatementId: statement.id,
        status: { notIn: ["CANCELLED"] },
      },
    });

    if (existingInvoice) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "DUPLICATE_INVOICE",
            message: `Invoice ${existingInvoice.invoiceNumber} has already been issued for Rental Statement ${statement.statementNumber}. Duplicate invoicing is blocked.`,
          },
        },
        { status: 409 }
      );
    }

    const actor = {
      id: session!.id,
      name: session!.name,
      role: session!.role,
      ipAddress: req.headers.get("x-forwarded-for") || undefined,
    };

    const invoiceDate = reqInvDate ? new Date(reqInvDate) : new Date();
    const dueDate = reqDueDate
      ? new Date(reqDueDate)
      : new Date(invoiceDate.getTime() + 15 * 24 * 60 * 60 * 1000); // 15 days default
    const fiscalYear = getCurrentFiscalYear(invoiceDate);

    const isBillOfSupply=taxTreatment==="BILL_OF_SUPPLY";
    const canUseAlternatePayment = isEligibleForAlternatePaymentDetails(
      taxTreatment,
      statement.customer.gstStatus
    );
    const requestedAlternatePayment = Boolean(paymentBankAccountId || paymentDetailsOverride);

    if (requestedAlternatePayment && !canUseAlternatePayment) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "ALTERNATE_PAYMENT_NOT_ALLOWED",
            message:
              "Alternate payment details can only be changed on a Bill of Supply for GST-unregistered customers.",
          },
        },
        { status: 400 }
      );
    }

    let resolvedPaymentBankAccountId: string | null = null;
    let frozenPaymentDetails: FrozenPaymentDetails | null = null;

    if (canUseAlternatePayment && paymentDetailsOverride) {
      frozenPaymentDetails = freezePaymentDetailsFromBankAccount(
        {
          label: paymentDetailsOverride.label || "One-off Payment Details",
          paymentMode: paymentDetailsOverride.paymentMode,
          bankName: paymentDetailsOverride.bankName,
          accountHolderName: paymentDetailsOverride.accountHolderName,
          accountNumber: paymentDetailsOverride.accountNumber,
          ifscCode: paymentDetailsOverride.ifscCode,
          branchName: paymentDetailsOverride.branchName,
          upiId: paymentDetailsOverride.upiId,
          upiMobile: paymentDetailsOverride.upiMobile,
        },
        "ONE_OFF"
      );
    } else if (canUseAlternatePayment && paymentBankAccountId) {
      const selectedBank = await db.bankAccount.findFirst({
        where: { id: paymentBankAccountId, isActive: true },
      });
      if (!selectedBank) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "PAYMENT_ACCOUNT_NOT_FOUND",
              message: "Selected payment account was not found or is inactive.",
            },
          },
          { status: 404 }
        );
      }
      resolvedPaymentBankAccountId = selectedBank.id;
      frozenPaymentDetails = freezePaymentDetailsFromBankAccount(selectedBank);
    } else {
      const primaryBank = await db.bankAccount.findFirst({
        where: { isActive: true, isPrimary: true },
      });
      if (primaryBank) {
        resolvedPaymentBankAccountId = primaryBank.id;
        frozenPaymentDetails = freezePaymentDetailsFromBankAccount(primaryBank, "PRIMARY_ACCOUNT");
      }
    }

    const categories=["RENTAL"];
    if(statement.totalDamageCharges.gt(0))categories.push("DAMAGE_CHARGE");
    if(statement.totalMissingCharges.gt(0))categories.push("MISSING_CHARGE");
    if(reqTransport && Number(reqTransport)>0)categories.push("TRANSPORT");
    const posResult=await invoicePolicy(invoiceDate,statement.customer,statement.customerSite?[statement.customerSite.stateCode]:statement.items.map(i=>i.customerSite.stateCode),categories,isBillOfSupply);
    const {placeOfSupply,isInterState,supplierStateCode}=posResult;
    const rule=(category:string)=>posResult.rules.find(r=>r.category===category);
    const rentalHsn=rule("RENTAL")!;
    const rentalGstRate=new Prisma.Decimal(rentalHsn.rate);
    const damageHsn=rule("DAMAGE_CHARGE");
    const missingHsn=rule("MISSING_CHARGE");
    const repairGstRate=new Prisma.Decimal(damageHsn?.rate??0);
    const replacementGstRate=new Prisma.Decimal(missingHsn?.rate??0);
    let subtotal = new Prisma.Decimal(0);
    let totalCgst = new Prisma.Decimal(0);
    let totalSgst = new Prisma.Decimal(0);
    let totalIgst = new Prisma.Decimal(0);
    let totalTax = new Prisma.Decimal(0);

    const invoiceItemsData = statement.items.map((it) => {
      const taxable = new Prisma.Decimal(it.rentalAmount);
      const gst = calculateGst({supplierStateCode,
        taxableValue: taxable,
        gstRatePercent: rentalGstRate,
        placeOfSupply,
      });

      subtotal = subtotal.plus(taxable);
      totalCgst = totalCgst.plus(gst.cgstAmount);
      totalSgst = totalSgst.plus(gst.sgstAmount);
      totalIgst = totalIgst.plus(gst.igstAmount);
      totalTax = totalTax.plus(gst.totalTaxAmount);

      return {
        materialVariantId: it.materialVariantId as string | null,
        itemType: "RENTAL",
        itemDescription: `${it.materialVariant.name} - Rental (${it.billableDays} days @ ₹${Number(it.applicableDailyRate).toFixed(2)}/day). Site: ${it.customerSite.siteName}`,
        hsnSacCode: rentalHsn.code,
        quantity: it.closingHeldQty,
        uom: it.materialVariant.uom,
        unitRate: it.applicableDailyRate,
        discountAmount: new Prisma.Decimal(0),
        taxableValue: taxable,
        gstRatePercent: gst.gstRatePercent,
        cgstRatePercent: gst.cgstRatePercent,
        cgstAmount: gst.cgstAmount,
        sgstRatePercent: gst.sgstRatePercent,
        sgstAmount: gst.sgstAmount,
        igstRatePercent: gst.igstRatePercent,
        igstAmount: gst.igstAmount,
        totalAmount: gst.totalAmount,
      };
    });

    // 2. Add Damage Charges if present on statement (SAC 9987 Repair & Maintenance)
    const dmgCharges = new Prisma.Decimal(statement.totalDamageCharges);
    if (dmgCharges.gt(0)) {
      const gstDmg = calculateGst({supplierStateCode, taxableValue: dmgCharges, gstRatePercent: repairGstRate, placeOfSupply });
      subtotal = subtotal.plus(dmgCharges);
      totalCgst = totalCgst.plus(gstDmg.cgstAmount);
      totalSgst = totalSgst.plus(gstDmg.sgstAmount);
      totalIgst = totalIgst.plus(gstDmg.igstAmount);
      totalTax = totalTax.plus(gstDmg.totalTaxAmount);

      invoiceItemsData.push({
        materialVariantId: null,
        itemType: "DAMAGE_CHARGE",
        itemDescription: `Repair & Damage Charges as assessed in Statement ${statement.statementNumber}`,
        hsnSacCode: damageHsn!.code,
        quantity: new Prisma.Decimal(1),
        uom: "Job",
        unitRate: dmgCharges,
        discountAmount: new Prisma.Decimal(0),
        taxableValue: dmgCharges,
        gstRatePercent: gstDmg.gstRatePercent,
        cgstRatePercent: gstDmg.cgstRatePercent,
        cgstAmount: gstDmg.cgstAmount,
        sgstRatePercent: gstDmg.sgstRatePercent,
        sgstAmount: gstDmg.sgstAmount,
        igstRatePercent: gstDmg.igstRatePercent,
        igstAmount: gstDmg.igstAmount,
        totalAmount: gstDmg.totalAmount,
      });
    }

    // 3. Add Missing Material Charges if present (HSN 7308 Equipment Replacement)
    const missCharges = new Prisma.Decimal(statement.totalMissingCharges);
    if (missCharges.gt(0)) {
      const gstMiss = calculateGst({supplierStateCode, taxableValue: missCharges, gstRatePercent: replacementGstRate, placeOfSupply });
      subtotal = subtotal.plus(missCharges);
      totalCgst = totalCgst.plus(gstMiss.cgstAmount);
      totalSgst = totalSgst.plus(gstMiss.sgstAmount);
      totalIgst = totalIgst.plus(gstMiss.igstAmount);
      totalTax = totalTax.plus(gstMiss.totalTaxAmount);

      invoiceItemsData.push({
        materialVariantId: null,
        itemType: "MISSING_CHARGE",
        itemDescription: `Replacement Value for Lost / Unreturned Material in Statement ${statement.statementNumber}`,
        hsnSacCode: missingHsn!.code,
        quantity: new Prisma.Decimal(1),
        uom: "Job",
        unitRate: missCharges,
        discountAmount: new Prisma.Decimal(0),
        taxableValue: missCharges,
        gstRatePercent: gstMiss.gstRatePercent,
        cgstRatePercent: gstMiss.cgstRatePercent,
        cgstAmount: gstMiss.cgstAmount,
        sgstRatePercent: gstMiss.sgstRatePercent,
        sgstAmount: gstMiss.sgstAmount,
        igstRatePercent: gstMiss.igstRatePercent,
        igstAmount: gstMiss.igstAmount,
        totalAmount: gstMiss.totalAmount,
      });
    }

    // 4. Optional Transportation / Freight Charges (Option A & B, SAC 9965)
    // Non-negotiable constraint: Transportation is a one-time charge on the Tax Invoice, NEVER carried forward to monthly statements.
    const transportDecimal = reqTransport && Number(reqTransport) > 0
      ? new Prisma.Decimal(reqTransport)
      : new Prisma.Decimal(0);

    if (transportDecimal.gt(0)) {
      const transportHsn=rule("TRANSPORT")!;
      const transportGstRate=new Prisma.Decimal(transportHsn.rate);
      const gstTransport = calculateGst({supplierStateCode,
        taxableValue: transportDecimal,
        gstRatePercent: transportGstRate,
        placeOfSupply,
      });

      subtotal = subtotal.plus(transportDecimal);
      totalCgst = totalCgst.plus(gstTransport.cgstAmount);
      totalSgst = totalSgst.plus(gstTransport.sgstAmount);
      totalIgst = totalIgst.plus(gstTransport.igstAmount);
      totalTax = totalTax.plus(gstTransport.totalTaxAmount);

      invoiceItemsData.push({
        materialVariantId: null,
        itemType: "TRANSPORT",
        itemDescription: transportDescription || "Transportation & Delivery Freight Charges to Site",
        hsnSacCode: transportHsn.code,
        quantity: new Prisma.Decimal(1),
        uom: "Trip",
        unitRate: transportDecimal,
        discountAmount: new Prisma.Decimal(0),
        taxableValue: transportDecimal,
        gstRatePercent: gstTransport.gstRatePercent,
        cgstRatePercent: gstTransport.cgstRatePercent,
        cgstAmount: gstTransport.cgstAmount,
        sgstRatePercent: gstTransport.sgstRatePercent,
        sgstAmount: gstTransport.sgstAmount,
        igstRatePercent: gstTransport.igstRatePercent,
        igstAmount: gstTransport.igstAmount,
        totalAmount: gstTransport.totalAmount,
      });
    }

    const grandTotalRaw = subtotal.plus(totalTax);
    const { roundedTotal, roundOffAmount } = calculateRoundOff(grandTotalRaw);

    const invoiceNumber = await generateNextDocumentNumber("INV_RENTAL");

    // Pre-resolve all required Chart of Accounts OUTSIDE the transaction.
    // This avoids exhausting Prisma's interactive transaction timeout during network latency or initial account seeding.
    const [arAccount, rentalIncomeAcc, cgstAccount, sgstAccount, igstAccount] = await Promise.all([
      getSystemAccount("1030"),
      getSystemAccount("4010"),
      getSystemAccount("2041"),
      getSystemAccount("2042"),
      getSystemAccount("2043"),
    ]);

    let transportIncomeAcc: any = null;
    if (transportDecimal.gt(0)) {
      try {
        transportIncomeAcc = await resolveAccountByRole("TRANSPORT_INCOME");
      } catch {
        transportIncomeAcc = (await getSystemAccount("4050")) || (await getSystemAccount("4030"));
      }
    }

    let otherExpense: any = null;
    if (!roundOffAmount.isZero()) {
      otherExpense = await getSystemAccount("5060");
    }

    const rentalIncomeCredit = transportDecimal.gt(0) && transportIncomeAcc
      ? subtotal.minus(transportDecimal)
      : subtotal;

    const createdInvoice = await db.$transaction(
      async (tx) => {
        // Create Invoice
        const inv = await tx.invoice.create({
          data: {
            invoiceNumber,
            invoiceType: "RENTAL",
            customerId: statement.customerId,
            customerSiteId: statement.customerSiteId || null,
            rentalStatementId: statement.id,
            invoiceDate,
            dueDate,
            fiscalYear,
            placeOfSupply,
            isInterState,
            customerGstin: posResult.recipient || null,
            customerPan: statement.customer.pan || null,
            subtotal,
            taxableAmount: subtotal,
            cgstAmount: totalCgst,
            sgstAmount: totalSgst,
            igstAmount: totalIgst,
            totalTaxAmount: totalTax,
            roundOff: roundOffAmount,
            grandTotal: roundedTotal,
            paidAmount: new Prisma.Decimal(0),
            outstandingAmount: roundedTotal,
            paymentStatus: "UNPAID",
            status: "POSTED",
            paymentBankAccountId: resolvedPaymentBankAccountId,
            notes: notes || (isBillOfSupply ? `Bill of Supply (Non-GST) generated from Statement ${statement.statementNumber}` : `Generated from Statement ${statement.statementNumber}`),
            createdById: actor.id,
            postedById: actor.id,
            postedAt: new Date(),
            items: {
              create: invoiceItemsData,
            },
          },
        });

        // Build Double-Entry Journal Lines
        const journalLines = [
          {
            accountId: arAccount!.id,
            description: `Rental Invoice ${invoiceNumber} - Receivable from ${statement.customer.name}`,
            debitAmount: roundedTotal,
            creditAmount: new Prisma.Decimal(0),
            customerId: statement.customerId,
            customerSiteId: statement.customerSiteId || null,
          },
          {
            accountId: rentalIncomeAcc!.id,
            description: `Rental Income for ${invoiceNumber}`,
            debitAmount: new Prisma.Decimal(0),
            creditAmount: rentalIncomeCredit,
            customerId: statement.customerId,
            customerSiteId: statement.customerSiteId || null,
          },
        ];

      if (transportDecimal.gt(0) && transportIncomeAcc) {
        journalLines.push({
          accountId: transportIncomeAcc.id,
          description: `Transportation & Freight Charges on ${invoiceNumber}`,
          debitAmount: new Prisma.Decimal(0),
          creditAmount: transportDecimal,
          customerId: statement.customerId,
          customerSiteId: statement.customerSiteId || null,
        });
      }

      if (totalCgst.gt(0)) {
        journalLines.push({
          accountId: cgstAccount!.id,
          description: `CGST Output Liability on ${invoiceNumber}`,
          debitAmount: new Prisma.Decimal(0),
          creditAmount: totalCgst,
          customerId: statement.customerId,
          customerSiteId: statement.customerSiteId || null,
        });
      }
      if (totalSgst.gt(0)) {
        journalLines.push({
          accountId: sgstAccount!.id,
          description: `SGST Output Liability on ${invoiceNumber}`,
          debitAmount: new Prisma.Decimal(0),
          creditAmount: totalSgst,
          customerId: statement.customerId,
          customerSiteId: statement.customerSiteId || null,
        });
      }
      if (totalIgst.gt(0)) {
        journalLines.push({
          accountId: igstAccount!.id,
          description: `IGST Output Liability on ${invoiceNumber}`,
          debitAmount: new Prisma.Decimal(0),
          creditAmount: totalIgst,
          customerId: statement.customerId,
          customerSiteId: statement.customerSiteId || null,
        });
      }

        if (!roundOffAmount.isZero() && otherExpense) {
          journalLines.push({
            accountId: otherExpense.id,
            description: `Round off on ${invoiceNumber}`,
            debitAmount: roundOffAmount.lt(0) ? roundOffAmount.abs() : new Prisma.Decimal(0),
            creditAmount: roundOffAmount.gt(0) ? roundOffAmount.abs() : new Prisma.Decimal(0),
            customerId: statement.customerId,
            customerSiteId: statement.customerSiteId || null,
          });
        }

      const journal = await postJournalEntry(
        {
          journalType: "SALES",
          narration: `${isBillOfSupply ? "Monthly Rental Bill of Supply (Non-GST)" : "Monthly Rental Tax Invoice"} ${invoiceNumber} against Statement ${statement.statementNumber}`,
          referenceDocumentType: "INVOICE",
          referenceDocumentId: inv.id,
          referenceNumber: invoiceNumber,
          lines: journalLines,
        },
        actor,
        tx
      );

      // Snapshot freeze with complete statutory details and rate classifications
      const snapshotPayload = { gstPolicy:posResult,
        frozenAt: new Date().toISOString(),
        invoiceNumber,
        statementNumber: statement.statementNumber,
        taxTreatment: isBillOfSupply ? "BILL_OF_SUPPLY" : "TAX_INVOICE",
        isBillOfSupply,
        billingCycle: {
          periodStart: statement.periodStartDate,
          periodEnd: statement.periodEndDate,
        },
        placeOfSupply: {
          stateCode: placeOfSupply,
          isInterState,
          ruleApplied: posResult.ruleApplied,
          supplierStateCode: posResult.supplierStateCode,
        },
        taxRatesApplied: {
          rentalGstRate,
          repairGstRate,
          replacementGstRate,
          isInterState,
        },
        taxBreakdown: {
          subtotal: subtotal.toString(),
          cgstAmount: totalCgst.toString(),
          sgstAmount: totalSgst.toString(),
          igstAmount: totalIgst.toString(),
          totalTaxAmount: totalTax.toString(),
          roundOff: roundOffAmount.toString(),
          grandTotal: roundedTotal.toString(),
        },
        customerDetails: {
          id: statement.customer.id,
          name: statement.customer.name,
          customerCode: statement.customer.customerCode,
          gstin: statement.customer.gstin,
          pan: statement.customer.pan,
          stateCode: statement.customer.stateCode,
          billingAddress: statement.customer.billingAddress,
        },
        siteDetails: statement.customerSite
          ? {
              id: statement.customerSite.id,
              siteName: statement.customerSite.siteName,
              siteCode: statement.customerSite.siteCode,
              stateCode: statement.customerSite.stateCode,
              address: statement.customerSite.fullAddress,
            }
          : null,
        lineItems: invoiceItemsData.map((item) => ({
          itemType: item.itemType,
          description: item.itemDescription,
          hsnSacCode: item.hsnSacCode,
          quantity: item.quantity.toString(),
          uom: item.uom,
          unitRate: item.unitRate.toString(),
          taxableValue: item.taxableValue.toString(),
          gstRatePercent: item.gstRatePercent,
          cgstAmount: item.cgstAmount.toString(),
          sgstAmount: item.sgstAmount.toString(),
          igstAmount: item.igstAmount.toString(),
          totalAmount: item.totalAmount.toString(),
        })),
        journalNumber: journal.journalNumber,
        paymentDetails: frozenPaymentDetails,
        transportCharges: transportDecimal.gt(0)
          ? {
              taxableValue: transportDecimal.toString(),
              hsnSacCode: rule("TRANSPORT")!.code,
              description: transportDescription || "Transportation & Delivery Freight Charges to Site",
            }
          : null,
      };

      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          journalEntryId: journal.id,
          snapshotPayload,
        },
      });

      // If transport was charged, mark matching unbilled delivery notes as billed on this Tax Invoice
      if (transportDecimal.gt(0)) {
        const dnFilter: Prisma.DeliveryNoteWhereInput = {
          customerId: statement.customerId,
          status: { in: ["APPROVED", "DISPATCHED", "DELIVERED"] },
          isTransportBilled: false,
          transportCharges: { gt: 0 },
        };
        if (statement.customerSiteId) {
          dnFilter.customerSiteId = statement.customerSiteId;
        }
        if (statement.periodEndDate) {
          dnFilter.deliveryDate = { lte: statement.periodEndDate };
        }
        await tx.deliveryNote.updateMany({
          where: dnFilter,
          data: {
            isTransportBilled: true,
            billedInvoiceId: inv.id,
          },
        });
      }

      return inv;
    },
    { maxWait: 15000, timeout: 30000 });

    if (
      frozenPaymentDetails &&
      frozenPaymentDetails.sourceType !== "PRIMARY_ACCOUNT"
    ) {
      await logAuditEvent({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        ipAddress: actor.ipAddress,
        action: "CREATE",
        module: "BILLING",
        entityType: "InvoicePaymentDetails",
        entityId: createdInvoice.id,
        afterState: {
          invoiceNumber: createdInvoice.invoiceNumber,
          taxTreatment,
          customerGstStatus: statement.customer.gstStatus,
          sourceType: frozenPaymentDetails.sourceType,
          sourceBankAccountId: frozenPaymentDetails.sourceBankAccountId,
          label: frozenPaymentDetails.label,
          paymentMode: frozenPaymentDetails.paymentMode,
          upiMobile: frozenPaymentDetails.upiMobile,
          upiId: frozenPaymentDetails.upiId,
          bankName: frozenPaymentDetails.bankName,
          ifscCode: frozenPaymentDetails.ifscCode,
        },
        notes: `Bill of Supply ${createdInvoice.invoiceNumber} issued with alternate ${frozenPaymentDetails.sourceType} payment collection details.`,
      });
    }

    return NextResponse.json(
      {
        success: true,
        data: createdInvoice,
        message: `Rental Invoice ${createdInvoice.invoiceNumber} successfully created from Statement ${statement.statementNumber}.`,
      },
      { status: 201 }
    );
  } catch (error: any) {
    const status = error.message?.startsWith("GST review") ? 422 : error.message?.startsWith("UNAUTHORIZED")
      ? 401
      : error.message?.startsWith("FORBIDDEN")
      ? 403
      : error.message?.includes("DUPLICATE_INVOICE")
      ? 409
      : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}
