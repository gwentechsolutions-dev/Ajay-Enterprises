import { db } from "@/lib/db";
export async function isTesting() {
  return (await db.companyProfile.findFirst({ select: { testingMode: true } }))?.testingMode ?? true;
}
export async function markDocument(html: string, frozenTest = false) {
  if (!frozenTest && !(await isTesting())) return html;
  const label = "TEST DOCUMENT — NOT FOR TAX USE";
  const mark =
    '<div style="position:fixed;inset:40% 0 auto;z-index:2147483647;text-align:center;color:rgba(166,45,10,.23);font:bold 28px Arial;transform:rotate(-24deg);pointer-events:none;print-color-adjust:exact">' +
    label +
    '</div><div style="font:bold 13px Arial;color:#9a3412;text-align:center;padding:6px;border:1px solid #ea580c">' +
    label +
    "</div>";
  return /<body\b[^>]*>/i.test(html) ? html.replace(/<body\b[^>]*>/i, (body) => body + mark) : mark + html;
}
