import {ItemNameWithNote} from './common/ItemNameWithNote';
import {displayDocumentNumber, matchesDocumentNumber, displayDocumentReference} from '../utils/documentNumberDisplay';
import React from 'react';
import { formatNumber } from '../utils/numberFormat';
import { hasVisibleInvoiceDimensions, displayDimension } from '../utils/invoiceDimensions';
import { formatDateDisplay } from '../utils/dateUtils';
import { tafqeet } from '../utils/tafqeet';
import { StatementClosingTotalLine } from './common/StatementClosingTotalLine';
import { PrintHeader } from './common/PrintHeader';
import { OfficialStamp } from './common/OfficialStamp';
import { Image as ImageIcon, Eye } from 'lucide-react';
import type { StatementResult } from '../utils/statementGenerator';
import type { BusinessSettings } from '../types';
import {statementPhotoSources} from '../utils/statementPhotoSources';
import {StatementPrintPhoto} from './StatementPrintPhoto';
import {StatementSingleLineDetails} from './common/StatementSingleLineDetails';
import {invoiceReceiptDetails,formatReceiptStatementNotes,formatClearanceStatementNotes,splitReceiptStatementDisplay} from '../utils/statementPrintLayout';

export interface UnifiedPartyStatementProps {
  partyStatement: StatementResult;
  isCustomer: boolean;
  settings: BusinessSettings;
  clientDisplayName: string;
  fromDate: string;
  toDate: string;
  showItemDetails: boolean;
  showImageThumbnailsInStatement: boolean;
  filterType?: 'all' | 'debit' | 'credit';
  setPreviewModalImage: (image: { url: string; name: string }) => void;
}

/** The authoritative financial statement layout shared by Customers and Reports. */
export const UnifiedPartyStatementDocument: React.FC<UnifiedPartyStatementProps> = ({
  partyStatement, isCustomer, settings, clientDisplayName, fromDate, toDate,
  showItemDetails, showImageThumbnailsInStatement, setPreviewModalImage, filterType = 'all',
}) => {
  const partyTafqeet = tafqeet(Math.abs(partyStatement.closingBalance), 'شيكل', 'أغورة');
  const displayedPartyRows = partyStatement.rows.filter(row =>
    filterType === 'debit' ? row.debit > 0 : filterType === 'credit' ? row.credit > 0 : true
  );
  return (
    <>
      <PrintHeader className="!mb-0 print:!mb-0" />
      <div className="border-b border-slate-900 pb-0.5">
        <div dir="rtl" className="statement-document-heading flex w-full items-center justify-between gap-2 py-1 text-slate-900 leading-tight print:py-0.5">
          <div className="min-w-0 whitespace-nowrap text-right text-[13px] font-bold print:text-[11px]">
            {isCustomer ? 'كشف حساب عميل تفصيلي:' : 'كشف حساب مورد تفصيلي:'}{' '}
            <span className={isCustomer ? 'text-blue-900' : 'text-rose-900'}><bdi dir="auto">{clientDisplayName}</bdi></span>
          </div>
          <div className="shrink-0 whitespace-nowrap text-left text-[11px] font-semibold text-slate-700 print:text-[10px]">
            الفترة من <bdi dir="ltr" className="font-mono">{fromDate || 'بداية التعامل'}</bdi>{' '}
            إلى <bdi dir="ltr" className="font-mono">{toDate || 'تاريخ اليوم'}</bdi>
          </div>
        </div>
      </div>
      <div className="space-y-3">
              
              {/* Customers and suppliers use the same compact A4 statement layout.
                  Supplier-specific totals are shown in the shared footer below,
                  not in a separate set of dashboard cards. */}

              {/* Detailed Transactions Table - Optimized Font 12 & A4 Width */}
              <div className="border border-slate-400 rounded-md overflow-x-auto shadow-2xs min-h-0 bg-white print:block print:overflow-visible print:border-none print:shadow-none">
                <table className="w-full text-right report-table border-collapse" data-statement-opening-balance={partyStatement.openingBalance}>
                  <thead>
                    <tr className="bg-slate-800 text-white font-bold border-b border-slate-900 print:bg-slate-200 print:text-slate-900">
                      <th className="w-8 min-w-8 text-center border-l border-slate-600 print:border-slate-400">م</th>
                      <th className="w-24 min-w-24 text-center border-l border-slate-600 print:border-slate-400">التاريخ</th>
                      <th className="border-l border-slate-600 print:border-slate-400">البيان والشرح والتفاصيل الكاملة</th>
                      <th className="w-[66px] min-w-[66px] text-center bg-rose-950/40 print:bg-rose-50 border-l border-slate-600 print:border-slate-400 whitespace-nowrap">
                        مدين
                      </th>
                      <th className="w-[66px] min-w-[66px] text-center bg-emerald-950/40 print:bg-emerald-50 border-l border-slate-600 print:border-slate-400 whitespace-nowrap">
                        دائن
                      </th>
                      <th className="w-[78px] min-w-[78px] text-center bg-slate-700 print:bg-slate-300 whitespace-nowrap">
                        رصيد
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono">
                    {/* ONE carried-forward opening position at the top of
                        every statement. It already includes the original
                        foundational balance and all pre-period transactions,
                        so it must never appear a second time among rows. */}
                    <tr data-statement-opening-row="true" className="bg-slate-100/90 font-bold border-b border-slate-300 text-slate-800">
                      <td className="text-center text-slate-400 font-sans border-l border-slate-300">-</td>
                      <td className="text-center text-slate-600 font-mono border-l border-slate-300">{fromDate || 'بداية التعامل'}</td>
                      <td className="font-sans text-slate-700 font-semibold border-l border-slate-300">
                        رصيد افتتاحي سابق مدور
                        {fromDate ? ` — الرصيد ما قبل تاريخ ${fromDate}` : ' — رصيد بداية التعامل'}
                      </td>
                      <td className="text-left font-bold text-slate-700 font-mono whitespace-nowrap border-l border-slate-300">
                        {partyStatement.openingBalance > 0 ? partyStatement.openingBalance.toFixed(2) : '-'}
                      </td>
                      <td className="text-left font-bold text-slate-700 font-mono whitespace-nowrap border-l border-slate-300">
                        {partyStatement.openingBalance < 0 ? Math.abs(partyStatement.openingBalance).toFixed(2) : '-'}
                      </td>
                      <td className="text-left font-black text-slate-950 bg-slate-100 font-mono whitespace-nowrap">
                        {partyStatement.openingBalance.toFixed(2)}
                      </td>
                    </tr>

                    {displayedPartyRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400 font-sans font-bold">
                          لا توجد حركات مالية مسجلة خلال هذه الفترة المحددة.
                        </td>
                      </tr>
                    ) : (
                      displayedPartyRows.map((row, idx) => {
                        const typeLabel = row.type==='clearance' ? 'مقاصة' : row.typeLabel || (
                          row.type === 'invoice' ? 'فاتورة مبيعات' :
                          row.type === 'receipt' ? 'سند قبض' :
                          row.type === 'payment' ? 'سند صرف' :
                          row.type === 'purchase' ? 'فاتورة مشتريات' :
                          row.type === 'sales_return' ? 'مردودات مبيعات' :
                          row.type === 'purchase_return' ? 'مردودات مشتريات' :
                          row.type === 'clearance' ? 'مقاصة ديون' :
                          row.type === 'opening' ? 'رصيد سابق' : 'حركة مالية'
                        );

                        let note = '';
                        if (row.type === 'invoice') {
                          if (row.invoiceNotes) {
                            note = row.invoiceNotes;
                            if (row.subCustomerName) note += ` [الزبون الفرعي: ${row.subCustomerName}]`;
                          } else if (row.subCustomerName) {
                            note = `[الزبون الفرعي: ${row.subCustomerName}]`;
                          } else if (row.description) {
                            const cleaned = row.description
                              .replace(/^فاتورة مبيعات\s*(\([^)]*\))?\s*(-\s*)?/, '')
                              .replace(/-\s*إجمالي\s*[\d,.]+/gi, '')
                              .replace(/إجمالي\s*[\d,.]+/gi, '')
                              .replace(/-\s*total\s*[\d,.]+/gi, '')
                              .trim();
                            note = cleaned;
                          }
                        } else if (row.type === 'purchase') {
                          if (row.invoiceNotes) {
                            note = row.invoiceNotes;
                          } else if (row.description) {
                            const cleaned = row.description
                              .replace(/^فاتورة مشتريات\s*(\([^)]*\))?\s*(-\s*)?/, '')
                              .replace(/-\s*إجمالي\s*[\d,.]+/gi, '')
                              .replace(/إجمالي\s*[\d,.]+/gi, '')
                              .trim();
                            note = cleaned;
                          }
                        } else if (row.type === 'receipt') {
                          const rawNote = row.voucherNotes || row.description || '';
                          note = rawNote.replace(/^سند قبض\s*(نقدية|شيك|تحويل)?\s*(-\s*)?/, '');
                        } else if (row.type === 'payment') {
                          const rawNote = row.voucherNotes || row.description || '';
                          note = rawNote.replace(/^سند صرف\s*(نقدية|شيك|تحويل)?\s*(-\s*)?/, '');
                        } else if (row.type === 'sales_return' || row.type === 'purchase_return') {
                          const rawNote = row.invoiceNotes || row.voucherNotes || row.description || '';
                          note = rawNote.replace(/^مردودات (مبيعات|مشتريات)\s*(-\s*)?/, '');
                        } else {
                          note = row.description || '';
                        }
                        const trimmedNote = note.trim();
                        // Voucher description, payment note and clearance fields
                        // are independent saved inputs. Never fabricate a summary.
                        const invoiceDetailText = ['invoice','purchase'].includes(row.type) && trimmedNote
                          ? 'ملاحظة: '+trimmedNote : '';
                        const receiptNoteText=row.type==='receipt' && row.receiptAmount!==undefined
                          ? formatReceiptStatementNotes(row.voucherNotes||row.description,
                              row.treasuryName,row.paymentNotes||row.transferReference)
                          : '';
                        const receiptLines=row.invoiceTenders
                          ? invoiceReceiptDetails(row.invoiceTenders,row.voucherNotes)
                          : receiptNoteText?[receiptNoteText]:[];
                        const clearanceDetailText=row.type==='clearance'
                          ? formatClearanceStatementNotes(row.reason,row.voucherNotes)
                          : '';
                        // Split only the PRINTED receipt amount; the ledger
                        // movement and all saved accounting totals stay intact.
                        const split=splitReceiptStatementDisplay(
                          row.credit,
                          row.type==='receipt' && row.receiptAmount!==undefined?row.receiptDiscount:0,
                          row.runningBalance
                        );
                        const receiptRebate=split.discount;
                        const receiptCashCredit=split.cashCredit;
                        const receiptInterimBalance=split.interimBalance;

                        const hasPaymentExtraDetails = row.type === 'payment' && Boolean(
                          row.chequeNumber || row.chequeBank || row.chequeDueDate || row.transferReference ||
                          (row.paymentMethodLabel && row.paymentMethodLabel !== 'نقداً')
                        );

                        return (
                        <React.Fragment key={`${row.id || 'party-row'}-${idx}`}>
                          <tr
                            data-statement-transaction={idx+1}
                            data-statement-document-type={row.type}
                            data-statement-debit={row.debit}
                            data-statement-credit={row.credit}
                            data-statement-balance={row.runningBalance}
                            className={['invoice', 'receipt', 'purchase', 'payment', 'sales_return', 'purchase_return', 'clearance'].includes(row.type)
                              ? 'statement-invoice-title font-bold'
                              : 'bg-white print:bg-white'}
                          >
                            <td className="text-center text-slate-400 font-sans align-middle border-l border-slate-300">{idx + 1}</td>
                            <td className="text-slate-700 whitespace-nowrap text-center align-middle font-mono border-l border-slate-300" dir="ltr">{formatDateDisplay(row.date)}</td>
                            <td className="font-sans text-slate-800 align-middle space-y-1 border-l border-slate-300">
                              {/* سطر مدمج وموحد: نوع العملية - رقم الحركة - الملاحظات */}
                              <div className="font-bold text-slate-900 leading-tight flex flex-wrap items-center gap-1">
                                <span data-statement-main-title className="text-slate-900 font-bold">{typeLabel}</span>
                                {row.referenceNumber && row.referenceNumber !== 'OPENING' && (
                                  <>
                                    <span className="text-slate-400 font-normal">-</span>
                                    <bdi dir="ltr" className="inline-block font-mono font-bold text-slate-800">{displayDocumentReference(row.referenceNumber)}</bdi>
                                  </>
                                )}
                                {row.type==='clearance' && row.counterPartyName?.trim() && (
                                  <>
                                    <span className="text-slate-400 font-normal">-</span>
                                    <bdi dir="auto" className="font-semibold text-slate-800">({row.counterPartyName.trim()})</bdi>
                                  </>
                                )}
                                {trimmedNote && !['invoice','purchase','receipt','clearance'].includes(row.type) && (
                                  <>
                                    <span className="text-slate-400 font-normal">-</span>
                                    <bdi dir="auto" className="text-slate-700 font-medium">{trimmedNote}</bdi>
                                  </>
                                )}
                              </div>

                              {/* تفاصيل إضافية لسند الصرف بدون تكرار السند أو رقمه أو المبلغ */}
                              {hasPaymentExtraDetails && (
                                <div className="mt-1 p-1 bg-amber-50/60 border border-amber-200/80 rounded text-[11px] text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                                  {row.paymentMethodLabel && row.paymentMethodLabel !== 'نقداً' && (
                                    <div>
                                      <span className="text-slate-500">طريقة الصرف: </span>
                                      <span className="font-bold text-slate-800">{row.paymentMethodLabel}</span>
                                    </div>
                                  )}
                                  {row.chequeNumber && (
                                    <div>
                                      <span className="text-slate-500">رقم الشيك: </span>
                                      <span className="font-bold text-slate-900 font-mono">{row.chequeNumber}</span>
                                    </div>
                                  )}
                                  {row.chequeBank && (
                                    <div>
                                      <span className="text-slate-500">البنك: </span>
                                      <span className="font-bold text-slate-800">{row.chequeBank}</span>
                                    </div>
                                  )}
                                  {row.chequeDueDate && (
                                    <div>
                                      <span className="text-slate-500">تاريخ الاستحقاق: </span>
                                      <span className="font-bold text-slate-900 font-mono">{row.chequeDueDate}</span>
                                    </div>
                                  )}
                                  {row.transferReference && (
                                    <div>
                                      <span className="text-slate-500">رقم الحوالة: </span>
                                      <span className="font-bold text-slate-900 font-mono">{row.transferReference}</span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="text-left font-bold text-rose-700 font-mono align-middle whitespace-nowrap border-l border-slate-300">
                              {row.debit > 0 ? row.debit.toFixed(2) : '-'}
                            </td>
                            <td className="text-left font-bold text-emerald-700 font-mono align-middle whitespace-nowrap border-l border-slate-300">
                              {receiptCashCredit > 0 ? receiptCashCredit.toFixed(2) : '-'}
                            </td>
                            <td className="text-left font-black text-slate-900 bg-transparent font-mono align-middle whitespace-nowrap">
                              {(receiptRebate > 0 ? receiptInterimBalance : row.runningBalance).toFixed(2)}
                            </td>
                          </tr>

                          {/* Invoice remarks span the entire table, immediately below
                              the shaded transaction and above the item subtable. */}
                          {invoiceDetailText && (
                            <tr className="statement-detail-line statement-invoice-note-row" data-statement-invoice-note>
                              <td colSpan={6} className="p-0 bg-white">
                                <StatementSingleLineDetails text={invoiceDetailText}/>
                              </td>
                            </tr>
                          )}

                          {/* The voucher description and the separate payment note
                              occupy ONE white row. Do not repeat amount or method. */}
                          {receiptLines.map((line,index)=>(
                            <tr key={index} className="statement-detail-line report-receipt-detail-row" data-statement-receipt-notes>
                              <td colSpan={6} className="p-0 bg-white">
                                <StatementSingleLineDetails text={line}/>
                              </td>
                            </tr>
                          ))}

                          {/* A discount belongs to the same saved voucher but is
                              shown as an additional financial display line.
                              Original total credit = cash line + discount. */}
                          {receiptRebate > 0 && (
                            <tr className="statement-invoice-title statement-receipt-discount-row"
                              data-statement-receipt-discount={receiptRebate}>
                              <td className="text-center font-sans border-l border-slate-300">-</td>
                              <td className="text-center font-mono border-l border-slate-300 whitespace-nowrap" dir="ltr">{formatDateDisplay(row.date)}</td>
                              <td className="font-sans font-bold border-l border-slate-300">
                                خصم سند القبض
                                {row.referenceNumber && <> - <bdi dir="ltr">{displayDocumentReference(row.referenceNumber)}</bdi></>}
                              </td>
                              <td className="text-left font-mono border-l border-slate-300">-</td>
                              <td className="text-left font-mono font-bold border-l border-slate-300 whitespace-nowrap">{receiptRebate.toFixed(2)}</td>
                              <td className="text-left font-mono font-black whitespace-nowrap">{row.runningBalance.toFixed(2)}</td>
                            </tr>
                          )}

                          {/* No labels or repeated party names on clearing details:
                              the header has (counterparty), this line has reason - notes. */}
                          {clearanceDetailText && (
                            <tr className="statement-detail-line statement-clearance-note-row" data-statement-clearance-note>
                              <td colSpan={6} className="p-0 bg-white">
                                <StatementSingleLineDetails text={clearanceDetailText}/>
                              </td>
                            </tr>
                          )}

                          {/* تفاصيل الفاتورة: جدول الأصناف ممتد بالكامل تحت أعمدة مدين ودائن ورصيد */}
                          {row.items && row.items.length > 0 && (showItemDetails || (showImageThumbnailsInStatement && statementPhotoSources(row.items).length > 0)) && (
                            <tr data-statement-items-detail-row className="bg-white print:bg-white print-allow-break">
                              <td colSpan={6} className="p-0 border-b border-slate-300 print-allow-break report-subtable-cell">
                                <div className="w-full bg-white print:border-none print:rounded-none print:overflow-visible print:shadow-none print:block">
                                  {showItemDetails && (
                                  <table data-statement-item-subtable className="w-full text-right report-sub-table border-collapse">
                                    <thead>
                                      <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-300">
                                        <th className="text-center w-8 min-w-8 border-l border-slate-200">م</th>
                                        <th className="border-l border-slate-200">الصنف والبيان</th>
                                        <th className="text-center w-12 min-w-12 border-l border-slate-200">الطول</th>
                                        <th className="text-center w-12 min-w-12 border-l border-slate-200">العرض</th>
                                        <th className="text-center w-10 min-w-10 border-l border-slate-200">العدد</th>
                                        <th className="text-center w-12 min-w-12 border-l border-slate-200">الكمية</th>
                                        <th className="text-left w-16 min-w-16 border-l border-slate-200">السعر</th>
                                        <th className="text-left w-18 min-w-18">الإجمالي</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200">
                                      {row.items.map((it, iIdx) => (
                                        <tr key={iIdx} data-statement-item className="hover:bg-slate-50">
                                          <td className="text-center font-mono font-bold text-slate-700 border-l border-slate-200 py-1">{iIdx + 1}</td>
                                          <td className="font-bold text-slate-900 border-l border-slate-200">
                                            <div>
                                              <ItemNameWithNote name={it.itemName} notes={it.notes} description={it.description} noteClassName="text-slate-600 font-medium"/>
                                              
                                            </div>
                                          </td>
                                          <td className="text-center font-mono text-slate-800 border-l border-slate-200">{displayDimension(it.length, hasVisibleInvoiceDimensions(it))}</td>
                                          <td className="text-center font-mono text-slate-800 border-l border-slate-200">{displayDimension(it.width, hasVisibleInvoiceDimensions(it))}</td>
                                          <td className="text-center font-mono font-bold text-slate-800 border-l border-slate-200">{displayDimension(it.count, hasVisibleInvoiceDimensions(it))}</td>
                                          <td className="text-center font-mono font-bold text-slate-900 border-l border-slate-200">
                                            {it.quantity}
                                          </td>
                                          <td className="text-left font-mono text-slate-800 border-l border-slate-200">{it.unitPrice.toFixed(2)}</td>
                                          <td className="text-left font-mono font-bold text-slate-900">{it.total.toFixed(2)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                    {Boolean((row.discountTotal && row.discountTotal > 0) || (row.taxAmount && row.taxAmount > 0)) && (
                                      <tfoot className="bg-slate-50 border-t border-slate-300 font-bold">
                                        <tr>
                                          <td colSpan={8} className="py-1 px-1.5 text-left font-mono">
                                            <div className="flex items-center justify-end gap-3 text-slate-800">
                                              {row.discountTotal !== undefined && row.discountTotal > 0 && (
                                                <span className="text-rose-600 font-bold">خصم الفاتورة: -{row.discountTotal.toFixed(2)}</span>
                                              )}
                                              {row.taxAmount !== undefined && row.taxAmount > 0 && (
                                                <span className="text-slate-600">الضريبة: +{row.taxAmount.toFixed(2)}</span>
                                              )}
                                            </div>
                                          </td>
                                        </tr>
                                      </tfoot>
                                    )}
                                  </table>
                                  )}

                                  {showItemDetails && row.type === 'invoice' && (
                                    <div data-statement-invoice-financial className="invoice-financial-strip grid grid-cols-6 items-center gap-x-1 border-t border-slate-300 bg-white px-1 py-1 font-bold text-slate-900" dir="rtl">
                                      {([
                                        ['قبل الخصم', row.subtotal ?? row.items.reduce((total, item) => total + item.total, 0)],
                                        ['الخصم', row.discountTotal ?? 0],
                                        ['الضريبة', row.taxAmount ?? 0],
                                        ['الإجمالي', row.totalAmount ?? row.items.reduce((total, item) => total + item.total, 0)],
                                        ['المدفوع', row.paidAmount ?? 0],
                                        ['المتبقي', row.remainingAmount ?? ((row.totalAmount ?? row.items.reduce((total, item) => total + item.total, 0)) - (row.paidAmount ?? 0))],
                                      ] as [string, number][]).map(([label, amount]) => (
                                        <span key={label} className="inline-flex items-center gap-1 whitespace-nowrap">
                                          <span className="text-slate-600">{label}:</span>
                                          <b className="font-mono tabular-nums text-slate-950" dir="ltr">
                                            {amount.toFixed(2)} {row.currencySymbol || settings.currency}
                                          </b>
                                        </span>
                                      ))}
                                    </div>
                                  )}

                                  {/* تحميل الأصل عالي الدقة للطباعة، مع إبقاء 120px للمعاينة السريعة فقط */}
                                  {showImageThumbnailsInStatement && row.items && statementPhotoSources(row.items).length > 0 && (
                                    <div data-statement-invoice-photos className="bg-white p-2 border-t border-slate-200">
                                      <div className="grid grid-cols-7 gap-2.5 w-full print:grid-cols-7">
                                        {statementPhotoSources(row.items).map((photo, idx) => (
                                          <div
                                            key={idx}
                                            className="flex flex-col items-center bg-white border border-slate-200 hover:border-purple-500 hover:shadow-md rounded-lg p-1.5 shadow-2xs w-full cursor-pointer transition-all group"
                                            title={`معاينة صورة "${photo.itemName}" (بند #${photo.itemSeq})`}
                                          >
                                            <div className="relative w-full aspect-square rounded-md overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center p-0.5">
                                              <span className="absolute top-0.5 right-0.5 bg-slate-900/80 text-white text-[8px] font-mono font-black px-1 rounded-xs z-10 print:bg-slate-800">
                                                #{photo.itemSeq}
                                              </span>
                                              <StatementPrintPhoto
                                                thumbnail={photo.preview}
                                                original={photo.original}
                                                alt={photo.itemName}
                                                onClick={src=>setPreviewModalImage({url:src,name:photo.itemName})}
                                                className="max-w-full max-h-full object-contain group-hover:scale-105 transition-transform duration-200 print:transform-none"
                                              />
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                 </div>
                               </td>
                             </tr>
                           )}
                         </React.Fragment>
                       );
                      })
                    )}
                  </tbody>
                  <tbody className="statement-final-summary">
                    <tr className="bg-slate-100 font-bold border-t border-slate-300 text-slate-900">
                      <td colSpan={3} className="text-left font-sans">الإجمالي العام للحركات بالفترة:</td>
                      <td className="text-left font-mono text-rose-800 font-black whitespace-nowrap">
                        {partyStatement.totalDebit.toFixed(2)}
                      </td>
                      <td className="text-left font-mono text-emerald-800 font-black whitespace-nowrap">
                        {partyStatement.totalCredit.toFixed(2)}
                      </td>
                      <td className="text-left font-mono text-slate-900 font-black bg-slate-200/80 whitespace-nowrap">
                        {partyStatement.closingBalance.toFixed(2)} {settings.currency}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* ملخص نهاية الكشف بعد الجدول بتنسيق رسمي ومضغوط سطر واحد للبنرات الأربعة */}
              <div className="mt-2 p-1.5 bg-slate-50 border border-slate-400 rounded-md space-y-1.5 shadow-2xs print:border-slate-300 statement-closing-summary">
                <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                  <div className="bg-white border border-slate-300 rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs">
                    <span className="font-bold text-slate-700 text-[10px] whitespace-nowrap">رصيد سابق:</span>
                    <div className="font-black font-mono text-slate-900 text-[11px] flex items-center gap-1 whitespace-nowrap">
                      <span>{partyStatement.openingBalance.toFixed(2)}</span>
                      <span className="text-[9px] font-sans font-bold text-slate-500">{settings.currency}</span>
                    </div>
                  </div>
                  <div className={`bg-white border ${isCustomer ? 'border-rose-300' : 'border-emerald-300'} rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs`}>
                    <span className={`font-bold text-[10px] whitespace-nowrap ${isCustomer ? 'text-rose-900' : 'text-emerald-900'}`}>إجمالي مدين:</span>
                    <div className={`font-black font-mono text-[11px] ${isCustomer ? 'text-rose-700' : 'text-emerald-700'} flex items-center gap-1 whitespace-nowrap`}>
                      <span>{partyStatement.totalDebit.toFixed(2)}</span>
                      <span className="text-[9px] font-sans font-bold opacity-75">{settings.currency}</span>
                    </div>
                  </div>
                  <div className={`bg-white border ${isCustomer ? 'border-emerald-300' : 'border-rose-300'} rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs`}>
                    <span className={`font-bold text-[10px] whitespace-nowrap ${isCustomer ? 'text-emerald-900' : 'text-rose-900'}`}>إجمالي دائن:</span>
                    <div className={`font-black font-mono text-[11px] ${isCustomer ? 'text-emerald-700' : 'text-rose-700'} flex items-center gap-1 whitespace-nowrap`}>
                      <span>{partyStatement.totalCredit.toFixed(2)}</span>
                      <span className="text-[9px] font-sans font-bold opacity-75">{settings.currency}</span>
                    </div>
                  </div>
                  <div className={`bg-white border rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs ${partyStatement.closingBalance > 0 ? (isCustomer ? 'border-amber-400 bg-amber-50/20' : 'border-rose-400 bg-rose-50/20') : partyStatement.closingBalance < 0 ? (isCustomer ? 'border-blue-400 bg-blue-50/20' : 'border-emerald-400 bg-emerald-50/20') : 'border-slate-300'}`}>
                    <span className="font-bold text-slate-900 text-[10px] whitespace-nowrap">
                      الإجمالي:
                    </span>
                    <div className={`font-black font-mono text-[11px] flex items-center gap-1 whitespace-nowrap ${partyStatement.closingBalance > 0 ? (isCustomer ? 'text-amber-700' : 'text-rose-700') : partyStatement.closingBalance < 0 ? (isCustomer ? 'text-blue-700' : 'text-emerald-700') : 'text-slate-800'}`}>
                      <span>{Math.abs(partyStatement.closingBalance).toFixed(2)}</span>
                      <span className="text-[9px] font-sans font-bold opacity-75">{settings.currency}</span>
                      <span className="text-[9.5px] font-sans font-bold">
                        ({partyStatement.closingBalance > 0 ? 'مدين' : partyStatement.closingBalance < 0 ? 'دائن' : 'متزن'})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Single-line amount in words on the right, numbers at the far left. */}
                <StatementClosingTotalLine
                  words={partyTafqeet}
                  amount={partyStatement.closingBalance.toFixed(2)}
                  currency={settings.currency}
                />
              </div>

              {/* Customer financial statement: only the stamp and signature */}
              {isCustomer ? (
              <div className="statement-stamp-only flex justify-start pt-3 mt-3 border-t border-slate-300 statement-closing-approval" dir="ltr">
                <div className="relative w-[4.3cm] h-[4.3cm] flex items-center justify-center" dir="rtl">
                  <span className="absolute inset-x-0 bottom-[0.85cm] z-0 text-center text-[11px] font-bold text-slate-600">الختم والتوقيع</span>
                  {settings.stampUrl && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                      <OfficialStamp size="4cm" />
                    </div>
                  )}
                  {settings.signatureUrl && (
                    <img
                      src={settings.signatureUrl}
                      alt="Signature"
                      className="absolute bottom-[0.8cm] left-1/2 z-20 max-h-12 max-w-[120px] -translate-x-1/2 object-contain mix-blend-multiply opacity-85 pointer-events-none"
                    />
                  )}
                </div>
              </div>
              ) : (
                <>
{/* Official Signatures Section */}
              <div className="pt-4 border-t border-slate-300 grid grid-cols-3 gap-4 text-center text-[10px] mt-4 statement-closing-approval">
                {/* Right Column */}
                <div className="space-y-4 flex flex-col items-center justify-end">
                  <span className="font-bold text-slate-700 block mb-auto">إعداد وتدقيق المحاسب</span>
                  <div className="border-b border-dashed border-slate-400 w-28 mx-auto mt-6"></div>
                  <span className="text-[10px] text-slate-400 block font-mono">التوقيع والتاريخ</span>
                </div>

                {/* Center Column */}
                <div className="space-y-4 flex flex-col items-center justify-end">
                  <span className="font-bold text-slate-700 block mb-auto">توقيع ومطابقة المورد</span>
                  <div className="border-b border-dashed border-slate-400 w-28 mx-auto mt-6"></div>
                  <span className="text-[10px] text-slate-400 block font-mono">المورد</span>
                </div>

                {/* Left Column - Official Stamp & Signature */}
                <div className="space-y-2 flex flex-col items-center justify-end">
                  <span className="font-bold text-slate-700 block mb-auto">اعتماد الإدارة / التوقيع</span>
                  
                  <div className="min-h-[4.2cm] flex items-center justify-center relative">
                    {settings.stampUrl ? (
                      <div className="relative flex items-center justify-center">
                        <OfficialStamp size="4cm" />
                        {settings.signatureUrl && (
                          <img
                            src={settings.signatureUrl}
                            alt="Signature"
                            className="absolute bottom-1 max-h-12 max-w-[120px] object-contain mix-blend-multiply opacity-85 pointer-events-none"
                          />
                        )}
                      </div>
                    ) : settings.signatureUrl ? (
                      <img
                        src={settings.signatureUrl}
                        alt="Signature"
                        className="max-h-16 max-w-[140px] object-contain mix-blend-multiply opacity-90"
                      />
                    ) : (
                      <div className="border-b border-dashed border-slate-400 w-36 mx-auto mt-10"></div>
                    )}
                  </div>
                  
                  <span className="text-[11px] text-slate-400 block font-mono mt-2">الختم والتوقيع المعتمد</span>
                </div>
              </div>
              </>
              )}

            </div>
    </>
  );
};
