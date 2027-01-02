import { db } from "@/lib/db";
export async function isTesting() {
  return (await db.companyProfile.findFirst({ select: { testingMode: true } }))?.testingMode ?? true;
}
export async function markDocument(html: string, frozenTest = false) {
  if (!frozenTest && !(await isTesting())) return html;
  const label = "TEST DOCUMENT — NOT FOR TAX USE";
  const mark =
    '<div style="position:fixed;inset:42% 0 auto;z-index:2147483647;padding:0 12px;text-align:center;color:rgba(166,45,10,.20);font:bold clamp(16px,4.5vw,28px) Arial;transform:rotate(-24deg);pointer-events:none;print-color-adjust:exact;line-height:1.25">' +
    label +
    '</div><div style="font:bold clamp(11px,3vw,13px) Arial;color:#9a3412;text-align:center;padding:6px 10px;border:1px solid #ea580c;background:#fff7ed">' +
    label +
    "</div>";
  return /<body\b[^>]*>/i.test(html) ? html.replace(/<body\b[^>]*>/i, (body) => body + mark) : mark + html;
}
