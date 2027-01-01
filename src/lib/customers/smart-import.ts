import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { logAuditEvent, type LogAuditParams } from "@/lib/audit";
import { generateNextDocumentNumber, formatDocumentNumber, getCurrentFiscalYear } from "@/lib/document-series";
import { customerSchema, customerSiteSchema } from "@/lib/schemas/customer";
import { OptionalIndianMobileSchema } from "@/lib/schemas/common";
import { resolveIndianState } from "./bulk-import-constants";
import { fields, matchRows, type Row } from "./import-match";

const rowSchema = z.object({
  source: z.string().max(500), kind: z.enum(["customer","site"]),
  values: z.record(z.string().trim().max(2000)),
}).refine(row => Object.keys(row.values).every(k => fields[row.kind].includes(k)));
export const batchSchema = z.object({
  rows: z.array(rowSchema).min(1).max(2000),
  action: z.enum(["preview","save"]),
  reviewed: z.array(z.object({target:z.string(),skip:z.boolean(),match:z.string(),error:z.string()})).optional(),
});
const mobile = (s = "") => s.replace(/[\s()-]/g,"").replace(/^(?:\+?91|0)(?=[6-9]\d{9}$)/,"");
const customerFields = customerSchema.omit({openingBalance:true}).extend({
  primaryMobile: OptionalIndianMobileSchema,
  openingBalance: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/, "Verify the opening balance"),
});
const siteFields = customerSiteSchema.omit({customerId:true}).extend({
  siteContactDetails: OptionalIndianMobileSchema,
  email: z.string().email().or(z.literal("")),
});
function prepare(row:Row) {
  const v = row.values;
  const state = resolveIndianState(v.state, true);
  const address = v.address || "";
  const geo = {state: state.matched ? state.state : "", stateCode: state.stateCode, pinCode:v.pincode?.replace(/\s/g,"") || ""};
  const gstin = v.gstin?.toUpperCase() || "";
  const customer = customerFields.safeParse({
    ...geo, customerCode:v.customerCode || "AUTO", name:v.customerName, primaryMobile:mobile(v.primaryMobile),
    alternateMobile:mobile(v.alternateMobile), whatsappNumber:mobile(v.whatsappNumber),
    email:v.email || "", pan:v.pan?.toUpperCase() || "", gstin,
    gstStatus:v.gstStatus?.toUpperCase() || (gstin ? "REGISTERED" : "UNREGISTERED"),
    customerType:v.customerType?.toUpperCase() || "COMPANY", legalBusinessName:v.legalBusinessName || v.customerName,
    businessType:v.businessType || null, billingAddress:[address,v.city,v.district].filter((x,i,a)=>x && a.indexOf(x)===i && (!i || !address.toLowerCase().includes(x.toLowerCase()))).join(", "),
    communicationAddress:v.communicationAddress || null,
    openingBalance:(v.openingBalance || "0").replace(/^₹\s*/,"").replace(/,(?=\d{2,3}(?:,|\.|$))/g,""), notes:v.notes || null,
  });
  const site = siteFields.safeParse({
    ...geo, siteCode:v.siteCode || "AUTO", siteName:v.siteName, fullAddress:address,
    city:v.city, district:v.district || v.city, siteOwnerName:v.siteOwnerName, siteOwnerContact:mobile(v.siteOwnerContact),
    siteInCharge:v.siteInCharge, siteContactDetails:mobile(v.phone), email:v.email || "",
    deliveryInstructions:v.deliveryInstructions,projectType:v.projectType?.toUpperCase() || undefined, internalRemarks:v.notes,
  });
  const parsed = row.kind === "customer" ? customer : site;
  let error = parsed.success ? "" : parsed.error.issues.map(e => e.path[0] + " · " + e.message).join(", ");
  if (!address) error = "Address required";
  if (row.kind === "customer" && customer.success && (customer.data.gstStatus !== "UNREGISTERED") !== !!gstin)
    error = "Verify GST status and GSTIN";
  if (row.kind === "site" && v.email && (!v.siteInCharge || !v.phone)) error = "Site email needs a contact name and mobile";
  return {customer,site,error};
}

// Reserve each series once per transaction instead of two round trips per row.
async function reserve(tx:Prisma.TransactionClient, type:"CUST"|"SITE", count:number) {
  if (!count) return [];
  const fiscalYear = getCurrentFiscalYear();
  const first = await generateNextDocumentNumber(type,fiscalYear,tx);
  if (count === 1) return [first];
  const series = await tx.documentSeries.update({
    where:{documentType_fiscalYear:{documentType:type,fiscalYear}},
    data:{currentCounter:{increment:count-1}},
  });
  return [first,...Array.from({length:count-1},(_,i)=>formatDocumentNumber(
    series.prefix,series.currentCounter-count+2+i,series.padding,series.suffix || ""
  ))];
}

export async function runBatch(input:z.infer<typeof batchSchema>, actor:LogAuditParams) {
  const rows = input.rows;
  const prepared = rows.map(prepare);
  const review = async (tx:Prisma.TransactionClient) => {
    const [customers,sites] = await Promise.all([
      tx.customer.findMany({select:{id:true,name:true,customerCode:true,gstin:true,primaryMobile:true}}),
      tx.customerSite.findMany({select:{customerId:true,siteName:true,siteCode:true,fullAddress:true}}),
    ]);
    const plan = matchRows(rows,customers,sites);
    // Only explicit customer-level fields from a linked site may fill a new master.
    // A foreman or property owner's phone must stay on the site.
    const extras = new Map<number, Record<string,string>>();
    plan.forEach((p,i) => {
      if (rows[i].kind !== "site" || p.error || p.skip || !p.target.startsWith("new:")) return;
      const index = Number(p.target.slice(4));
      const values = rows[i].values;
      const changes = extras.get(index) ?? {};
      for (const [key,value] of [["primaryMobile",mobile(values.customerMobile)],["gstin",values.customerGstin?.toUpperCase()]]) {
        if (!value || rows[index].values[key]) continue;
        if (changes[key] && changes[key] !== value) p.error = "Sites disagree on customer " + key;
        changes[key] = value;
      }
      extras.set(index,changes);
    });
    for (const [index,changes] of extras) {
      if (!Object.keys(changes).length) continue;
      if (changes.gstin && customers.some(c=>c.gstin?.toUpperCase() === changes.gstin))
        plan[index].error = "Site GSTIN belongs to an existing customer";
      prepared[index] = prepare({...rows[index],values:{...rows[index].values,...changes}});
      plan[index].match += " · From site export: " + Object.values(changes).join(", ");
    }
    const gstOwners = new Set<string>();
    plan.forEach((p,i) => {
      if (p.skip || p.error) return;
      p.error = prepared[i].error;
      const customer = prepared[i].customer;
      if (rows[i].kind === "customer" && customer.success && customer.data.gstin) {
        if (gstOwners.has(customer.data.gstin)) p.error = "Repeated GSTIN in upload";
        gstOwners.add(customer.data.gstin);
      }
    });
    return plan;
  };
  if (input.action === "preview") return {plan: await review(db)};
  return db.$transaction(async tx => {
    const plan = await review(tx);
    if (!input.reviewed || plan.some((p,i) => p.error || p.target !== input.reviewed?.[i]?.target ||
        p.skip !== input.reviewed[i].skip || p.match !== input.reviewed[i].match)) {
      throw Error("Review required. Customer matches or validation changed.");
    }
    const ids = new Map<string,string>();
    const customerData: Prisma.CustomerCreateManyInput[] = [];
    const siteData: Prisma.CustomerSiteCreateManyInput[] = [];
    const contacts = new Map<string,Omit<Prisma.ContactPersonCreateManyInput,"siteId">>();
    const targets = new Map<string,string>();
    const autoCount = (kind:Row["kind"],field:string) => rows.filter((r,i)=>r.kind===kind &&
      !plan[i].skip && (!r.values[field] || r.values[field].toUpperCase()==="AUTO")).length;
    const customerCodes = await reserve(tx,"CUST",autoCount("customer","customerCode"));
    const siteCodes = await reserve(tx,"SITE",autoCount("site","siteCode"));
    for (const [i,p] of plan.entries()) {
      if (p.skip || rows[i].kind !== "customer") continue;
      const result = prepared[i].customer;
      if (!result.success) throw Error("Review required");
      const v = result.data;
      const customerCode = v.customerCode === "AUTO" ? customerCodes.shift()! : v.customerCode;
      targets.set(customerCode,p.target);
      customerData.push({
        ...v, customerCode, primaryMobile:v.primaryMobile || "", openingBalance:new Prisma.Decimal(v.openingBalance),
        email:v.email || null, gstin:v.gstin || null, pan:v.pan || null, pinCode:v.pinCode || null,
      });
    }
    if (customerData.length) {
      const created = await tx.customer.createManyAndReturn({ data:customerData,select:{id:true,customerCode:true} });
      for (const c of created) ids.set(targets.get(c.customerCode)!,c.id);
    }
    for (const [i,p] of plan.entries()) {
      if (p.skip || rows[i].kind !== "site") continue;
      const result = prepared[i].site;
      if (!result.success) throw Error("Review required");
      const {email,...v} = result.data;
      const customerId = ids.get(p.target) ?? p.target;
      const siteCode = v.siteCode === "AUTO" ? siteCodes.shift()! : v.siteCode;
      siteData.push({...v,customerId,siteCode});
      if (v.siteInCharge && v.siteContactDetails) contacts.set(siteCode,{
        customerId,name:v.siteInCharge,mobile:v.siteContactDetails,email:email || null,
        designation:"Site In-Charge",contactType:"SITE_INCHARGE",isPrimary:true,isActive:true,
      });
    }
    if (siteData.length) {
      const created = await tx.customerSite.createManyAndReturn({data:siteData,select:{id:true,siteCode:true}});
      const data = created.flatMap(site=>{
        const contact = contacts.get(site.siteCode);
        return contact ? [{...contact,siteId:site.id}] : [];
      });
      if (data.length) await tx.contactPerson.createMany({data});
    }
    const customers = customerData.length, sites = siteData.length;
    const summary = {customers,sites,skipped:plan.filter(p=>p.skip).length};
    if (customers || sites) await logAuditEvent({...actor,afterState:summary},tx);
    return summary;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60000,maxWait:10000});
}
