import {invoiceCustomerLabel} from '../utils/customerDisplayName';
import {InvoiceQrPaperCenter} from './common/InvoiceQrCode';
import type {InvoiceQrPart} from '../utils/invoiceQr';
import {ItemNameWithNote} from './common/ItemNameWithNote';
import React from 'react';
import type { Invoice, InvoiceItem } from '../types';
import { PrintHeader } from './common/PrintHeader';
import {getInvoicePrintTitle} from '../utils/invoiceStatusUtils';
import { OfficialStamp } from './common/OfficialStamp';
import { formatDateDisplay } from '../utils/dateUtils';
import { displayDimension, hasVisibleInvoiceDimensions } from '../utils/invoiceDimensions';
import {printedInvoicePartNumber,printedInvoicePageLabel,type InvoicePrintPageAmount} from '../utils/invoicePrintParts';

/** Display only: source is the cashier's invoice item array, in its saved order. */
interface SalesInvoicePrintPageProps {
  invoice: Invoice;
  items: InvoiceItem[];
  pageIndex: number;
  startIndex?: number;
  pageCount: number;
  currency: string;
  treasuries: Array<{ accountCode?: string; name?: string }>;
  isDraft: boolean;
  compact: boolean;
  qrParts?: InvoiceQrPart[];
  customerDisplayName?: string;
  pageAmounts?: InvoicePrintPageAmount;
}

const amount = (value: unknown) => (Number(value) || 0).toFixed(2);

export const SalesInvoicePrintPage: React.FC<SalesInvoicePrintPageProps> = ({
  invoice, items, pageIndex, pageCount, currency, treasuries, isDraft, compact, startIndex=pageIndex*15, qrParts=[], customerDisplayName, pageAmounts,
}) => {
  const symbol = invoice.currencySymbol || currency;
  const customerName = customerDisplayName || invoiceCustomerLabel(invoice);
  const total = Number(invoice.totalAmount) || 0;
  const paid = Number(invoice.paidAmount) || 0;
  const remaining = Number.isFinite(Number(invoice.remainingAmount))
    ? Number(invoice.remainingAmount) : Math.max(0, total - paid);
  const tenderSymbol=(code?:string)=>code==='ILS'?'₪':code==='USD'?'$':code==='EUR'?'€':code==='JOD'?'د.أ':code||symbol;
  const cashPaid = Number(invoice.cashPaidAmount) || 0;
  const bankPaid = Number(invoice.bankPaidAmount) || 0;
  const treasuryCode = invoice.bankTreasuryCode || invoice.treasuryAccountCode;
  const treasuryName = treasuries.find(t => t.accountCode === treasuryCode)?.name || treasuryCode || '';
  const paymentChannels: string[] = [];
  if (cashPaid > 0) paymentChannels.push(`نقداً (${amount(cashPaid)} ${tenderSymbol(invoice.cashCurrency)})`);
  if (bankPaid > 0) paymentChannels.push(
    `حوالة على (${treasuryName || 'الصندوق المحدد'}) (${amount(bankPaid)} ${tenderSymbol(invoice.bankCurrency)})`,
  );
  if (paymentChannels.length === 0) {
    if (invoice.paymentMethod === 'cash') paymentChannels.push('نقداً');
    else if (['bank_transfer', 'e_wallet', 'electronic', 'card', 'pos', 'cheque'].includes(invoice.paymentMethod)) {
      paymentChannels.push(`${invoice.paymentMethod === 'cheque' ? 'شيك' : 'حوالة على'} (${treasuryName || 'الصندوق المحدد'})`);
    } else paymentChannels.push('على الحساب');
  }
  const isLastPage = pageIndex === pageCount - 1;

  return (
    <div className={`sales-invoice-page ${compact ? 'sales-invoice-compact' : ''}`} dir="rtl" data-sales-page={pageIndex + 1}>
      <PrintHeader showBorder={false} />
      <div className="sales-invoice-title">
        <span className="sales-invoice-number" dir="ltr">{printedInvoicePartNumber(invoice.invoiceNumber,pageIndex,pageCount)}</span>
        <span className="sales-invoice-title-text">{getInvoicePrintTitle(invoice.workflowStatus,isDraft)}</span>
        <span className="sales-invoice-date" dir="ltr">{formatDateDisplay(invoice.date)}</span>
      </div>

      <section className="sales-invoice-meta">
        <div><strong>اسم العميل:</strong> <span>{customerName}</span></div>
        <div><strong>ملاحظات:</strong> <span className="sales-invoice-note">{invoice.notes || ''}</span></div>
      </section>

      <table className="sales-invoice-items">
        <colgroup>
          <col style={{ width: '4%' }} />
          <col style={{ width: '54%' }} />
          <col style={{ width: '6%' }} />
          <col style={{ width: '6%' }} />
          <col style={{ width: '6%' }} />
          <col style={{ width: '7%' }} />
          <col style={{ width: '7%' }} />
          <col style={{ width: '10%' }} />
        </colgroup>
        <thead>
          <tr>
            <th>م</th><th>الصنف / البيان</th><th>الطول</th><th>العرض</th>
            <th>العدد</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => {
            const showDimensions = hasVisibleInvoiceDimensions(it);
            return (
              <tr key={`${startIndex + i}-${it.itemId}`}>
                <td className="sales-invoice-cell-center">{startIndex + i + 1}</td>
                <td className="sales-invoice-item-name">
                  <ItemNameWithNote name={it.itemName} notes={it.notes} description={it.description} boldName/>
                </td>
                <td className="sales-invoice-cell-center">{displayDimension(it.length, showDimensions)}</td>
                <td className="sales-invoice-cell-center">{displayDimension(it.width, showDimensions)}</td>
                <td className="sales-invoice-cell-center">{displayDimension(it.count, showDimensions)}</td>
                <td className="sales-invoice-cell-center sales-invoice-quantity">{it.quantity}</td>
                <td className="sales-invoice-cell-number">{amount(it.unitPrice)}</td>
                <td className="sales-invoice-cell-number sales-invoice-total">{amount(it.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {(
        <>
          <div className="sales-invoice-payment-area">
            <section className="sales-invoice-payment-info">
              <div className="invoice-payment-text"><div><strong>طريقة الدفع:</strong> <span>{paymentChannels.join(' / ')}</span></div>
              <div><strong>ملاحظة الدفع والإيصال:</strong> <span>{invoice.paymentNotes || ''}</span></div>
              </div>
            </section>
            <section className="sales-invoice-totals">
              {pageCount>1 ? (
                <>
                  <div><strong>إجمالي البنود</strong><bdi dir="ltr">{amount(pageAmounts?.subtotal)} {symbol}</bdi></div>
                  <div><strong>الخصم</strong><bdi dir="ltr">{amount(pageAmounts?.discount)} {symbol}</bdi></div>
                  <div><strong>الضريبة</strong><bdi dir="ltr">{amount(pageAmounts?.tax)} {symbol}</bdi></div>
                  <div className="sales-invoice-part-total"><strong>إجمالي فاتورة {printedInvoicePartNumber(invoice.invoiceNumber,pageIndex,pageCount)}</strong><bdi dir="ltr">{amount(pageAmounts?.total)} {symbol}</bdi></div>
                  {isLastPage&&<div className="sales-invoice-whole-total"><strong>إجمالي الفاتورة الكلي</strong><bdi dir="ltr">{amount(invoice.totalAmount)} {symbol}</bdi></div>}
                </>
              ) : (
                <>
                  <div><strong>الإجمالي</strong><bdi dir="ltr">{amount(invoice.subtotal)} {symbol}</bdi></div>
                  <div><strong>خصم</strong><bdi dir="ltr">{amount(invoice.discountTotal)} {symbol}</bdi></div>
                  <div><strong>مدفوع</strong><bdi dir="ltr">{amount(paid)} {symbol}</bdi></div>
                  <div><strong>متبقي</strong><bdi dir="ltr">{amount(remaining)} {symbol}</bdi></div>
                </>
              )}
            </section>
          </div>
          <div className="sales-invoice-signature sales-signatures-with-center">
            <div className="sales-invoice-signature-receiver">توقيع وختم المستلم</div>
            <div className="sales-signature-center"><InvoiceQrPaperCenter parts={qrParts}/></div>
            <div className="sales-invoice-stamp">
              <span>الختم والتوقيع</span>
              <div className="sales-invoice-stamp-image">
                <OfficialStamp size="4cm" />
              </div>
            </div>
          </div>
        </>
      )}
      {pageCount > 1 && <div className="sales-invoice-page-number">{printedInvoicePageLabel(pageIndex,pageCount)}</div>}
    </div>
  );
};
