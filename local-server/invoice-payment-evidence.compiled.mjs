// src/utils/invoicePaymentEvidence.ts
function invoiceVoucherOrigin(v) {
  if (!v) return void 0;
  const relation = v.relatedDocType || "", id = v.id || "", number = v.voucherNumber || "";
  if (relation === "purchase_settlement" || relation === "invoice_settlement" || relation === "sale_settlement") return void 0;
  if (relation === "invoice_revision" && v.relatedDocId) return "revision";
  if (v.type === "receipt") {
    if (v.relatedDocId && ["sale", "pos_sale", "invoice"].includes(relation)) return "sale";
    if (!relation && (id.startsWith("vch-inv-") || number.startsWith("RCT-INV-"))) return "sale";
  }
  if (v.type === "payment") {
    if (v.relatedDocId && relation === "purchase") return "purchase";
    if (!relation && id.startsWith("vch-pur-") && number.startsWith("PAY-PUR-")) return "purchase";
  }
  return void 0;
}
var isInvoicePaymentEvidence = (v) => invoiceVoucherOrigin(v) !== void 0;
export {
  invoiceVoucherOrigin,
  isInvoicePaymentEvidence
};
