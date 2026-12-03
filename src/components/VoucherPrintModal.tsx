import {displayVoucherNumber} from '../utils/voucherNumbering';
import {documentPdfFilename} from '../../local-server/pdf-filename-policy.mjs';
import {printReportSurface,requirePdfRoot} from '../utils/reportPdfEngine';
import {ReportPdfButton} from './common/ReportPdfButton';
import React from 'react';
import { useAccounting } from '../context/AccountingContext';
import { tafqeet } from '../utils/tafqeet';
import { Printer, X, Receipt } from 'lucide-react';
import { PrintHeader } from './common/PrintHeader';
import { ReportSignatures } from './common/ReportSignatures';
import { OfficialStamp } from './common/OfficialStamp';

export const VoucherPrintModal: React.FC = () => {
  const { selectedVoucherForPrint, setSelectedVoucherForPrint, settings, treasuries, parties, vouchers } = useAccounting();

  if (!selectedVoucherForPrint) return null;

  const voucher = selectedVoucherForPrint;
  const isPayment = voucher.type === 'payment';
  const party = parties.find(p => p.id === voucher.partyId);

  // Treasury / Account name
  const treasury = treasuries.find(t => t.accountCode === voucher.accountCode || t.accountCode === voucher.treasuryAccountCode);
  const treasuryName = treasury?.name || (voucher.paymentMethod === 'cash' ? 'الصندوق الرئيسي' : 'الحساب البنكي');
  // These are independent fields: the voucher note must never include the
  // transfer/payment channel or the receipt reference/note.
  const voucherNote = voucher.description?.trim() || '';
  const receiptNote = (voucher.paymentNotes || voucher.transferReference || '').trim();
  const receiptPaymentLabel =
    voucher.paymentMethod === 'cash'
      ? 'نقداً'
      : voucher.paymentMethod === 'cheque'
        ? `شيك على (${treasuryName})`
        : `حوالة على (${treasuryName})`;

  // Currency & fraction names for Tafqeet
  const getCurrencyNames = (currCode?: string) => {
    switch (currCode) {
      case 'USD':
        return { name: 'دولار أمريكي', frac: 'سنت' };
      case 'JOD':
        return { name: 'دينار أردني', frac: 'فلس' };
      case 'EUR':
        return { name: 'يورو', frac: 'سنت' };
      case 'SAR':
        return { name: 'ريال سعودي', frac: 'هللة' };
      case 'EGP':
        return { name: 'جنيه مصري', frac: 'قرش' };
      case 'ILS':
      default:
        return { name: 'شيكل', frac: 'أغورة' };
    }
  };

  const { name: currName, frac: fracName } = getCurrencyNames(voucher.currency || settings.baseCurrencyCode);
  const amountWords = tafqeet(voucher.amount, currName, fracName);

  const handlePrint = () => {
    void (async()=>{
      await printReportSurface(requirePdfRoot('.voucher-print-sheets',document));
    })().catch(error=>alert('تعذّرت الطباعة: '+(error instanceof Error?error.message:String(error))));
  };

  const getPaymentMethodLabel = (method: string) => {
    switch (method) {
      case 'cash':
        return 'نقداً';
      case 'bank_transfer':
        return 'تحويل بنكي / إيداع';
      case 'cheque':
        return 'شيك مصرفي';
      default:
        return method;
    }
  };

  // Format date display (e.g. 2026 / 09 / 13)
  const formattedDate = (() => {
    if (!voucher.date) return new Date().toISOString().split('T')[0];
    const parts = voucher.date.split('-');
    if (parts.length === 3) {
      return `${parts[0]} / ${parts[1]} / ${parts[2]}`;
    }
    return voucher.date;
  })();

  // Keep the printed receipt date in the familiar DD/MM/YYYY format.
  const receiptHeaderDate = /^\d{4}-\d{2}-\d{2}$/.test(voucher.date || '')
    ? `${voucher.date.slice(8, 10)}/${voucher.date.slice(5, 7)}/${voucher.date.slice(0, 4)}`
    : formattedDate;

  // Party and Sub-Customer display (without code)
  const partyDisplayName = (() => {
    let name = voucher.partyName || (party ? party.name : 'عميل عام');
    if (voucher.subCustomerName) {
      name += ` - ${voucher.subCustomerName}`;
    }
    return name;
  })();

  // Currency symbol
  const currencySymbol = voucher.currencySymbol || (voucher.currency === 'USD' ? '$' : voucher.currency === 'JOD' ? 'د.أ' : voucher.currency === 'SAR' ? 'ر.س' : settings.currency || '₪');

  // Combined Notes & Payment Details String:
  // يكتب ملاحظة السند أولاً ثم آلية الدفع (نقدي / بنكي) مع تفاصيل الحساب
  const notesAndPaymentDetails = (() => {
    // 1. Payment detail string
    let payStr = '';
    if (voucher.paymentMethod === 'cash') {
      payStr = isPayment ? `نقدي - صرف من: ${treasuryName}` : `نقدي - إيداع في: ${treasuryName}`;
    } else if (voucher.paymentMethod === 'bank_transfer') {
      const refStr = voucher.transferReference ? ` (رقم الحوالة: ${voucher.transferReference})` : '';
      payStr = isPayment ? `بنكي - صرف من: ${treasuryName}${refStr}` : `بنكي - إيداع في: ${treasuryName}${refStr}`;
    } else if (voucher.paymentMethod === 'cheque') {
      const chqParts: string[] = ['شيك بنكي'];
      if (voucher.chequeNumber) chqParts.push(`رقم: ${voucher.chequeNumber}`);
      if (voucher.chequeBank) chqParts.push(`بنك: ${voucher.chequeBank}`);
      if (voucher.chequeDueDate) chqParts.push(`استحقاق: ${voucher.chequeDueDate}`);
      chqParts.push(isPayment ? `مسحوب على: ${treasuryName}` : `مودع في: ${treasuryName}`);
      payStr = chqParts.join(' - ');
    } else {
      // card / electronic
      payStr = isPayment ? `بطاقة / شبكة - صرف من: ${treasuryName}` : `بطاقة / شبكة - إيداع في: ${treasuryName}`;
    }

    // 2. Note / Description if present
    const note = voucher.description ? voucher.description.trim() : '';
    const genericDescriptions = [
      'سند تحصيل نقدية',
      'سند صرف نقدية',
      'سند قبض نقدي',
      'دفعة سداد حساب من العميل',
      'سند قبض مالي',
      'سند صرف مالي'
    ];

    if (note && !genericDescriptions.includes(note)) {
      return `${note} - ${payStr}`;
    }

    return payStr;
  })();

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:p-0 print:m-0 print:bg-white print:static print:h-auto print:overflow-visible print-modal-container" dir="rtl">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-300 w-full max-w-3xl overflow-hidden flex flex-col max-h-[95vh] print:max-h-none print:shadow-none print:border-none print:w-full print:rounded-none print:overflow-visible">
        
        {/* Top Control Bar (Hidden when printing) */}
        <div className="bg-slate-900 text-white px-5 py-3 flex items-center justify-between print:hidden border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-blue-600 text-white rounded-lg">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">{isPayment ? 'معاينة سند الصرف' : 'معاينة سند القبض'}</h3>
              <span className="font-mono text-xs text-blue-300">
                {displayVoucherNumber(voucher,vouchers)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <ReportPdfButton filename={documentPdfFilename(isPayment?'سند صرف':'سند قبض',displayVoucherNumber(voucher,vouchers),undefined,voucher.date)} selector=".voucher-print-sheets" scope=".print-modal-container" compact />
            <button
              onClick={handlePrint}
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة السند</span>
            </button>
            <button
              onClick={() => setSelectedVoucherForPrint(null)}
              className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* One A5 landscape receipt on screen; two identical A5 copies when printed on one A4 sheet. */}
        <div className={isPayment ? 'voucher-print-sheets' : 'voucher-print-sheets receipt-a5-sheet'}>
          {(isPayment ? [0] : [0, 1]).map(copyIndex => (
          <div key={copyIndex} data-receipt-print-copy={copyIndex}
            className={`p-6 sm:p-10 flex-1 overflow-y-auto print:p-0 print:m-0 print:overflow-visible text-slate-950 font-sans bg-white select-none printable-paper print-document ${isPayment ? '' : 'receipt-a5-copy'}`}>
          
          {/* 1. الهيدر المرفق بالبرنامج (Official Header) */}
          <div className="mb-4 receipt-a5-letterhead">
            <PrintHeader showBorder={false} />
          </div>

          {/* 2. سند القبض: الرقم أقصى اليمين، العنوان بالوسط، التاريخ أقصى اليسار في سطر واحد */}
          {!isPayment ? (
            <div className="receipt-a5-title grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 my-3 sm:my-4" dir="rtl">
              <span dir="ltr" className="justify-self-stretch text-right font-mono font-extrabold text-xs sm:text-sm text-slate-950 whitespace-nowrap">
                {displayVoucherNumber(voucher,vouchers)}
              </span>
              <span className="justify-self-center bg-black text-white px-6 sm:px-8 py-1.5 sm:py-2 rounded-lg font-black text-base sm:text-xl tracking-wide shadow-xs whitespace-nowrap">
                سند قبض
              </span>
              <span className="justify-self-stretch text-left font-bold text-xs sm:text-sm text-slate-950 whitespace-nowrap">
                التاريخ: <bdi dir="ltr" className="font-mono">{receiptHeaderDate}</bdi>
              </span>
            </div>
          ) : (
            <div className="text-center my-3 sm:my-4">
              <div className="inline-block bg-black text-white px-10 py-1.5 sm:py-2 rounded-lg font-black text-base sm:text-xl tracking-wider shadow-xs">سند صرف</div>
              <div className="mt-1.5 font-mono font-bold text-sm sm:text-base text-slate-900 tracking-wider">{displayVoucherNumber(voucher,vouchers)}</div>
            </div>
          )}

          {/* 3. المبلغ والعملة، وتاريخ سند الصرف فقط (تاريخ القبض أصبح في سطر العنوان) */}
          <div className={`receipt-a5-amount-row flex items-end gap-4 mt-4 mb-6 pb-3 border-b border-slate-200 ${isPayment ? 'justify-between' : 'justify-start'}`}>
            {/* جهة اليمين: العملة والخانة فيها المبلغ مع رمز العملة */}
            <div className={isPayment ? 'flex flex-col items-start text-right' : 'flex flex-row items-center gap-2 text-right'}>
              <span className={isPayment ? 'text-xs font-bold text-slate-700 mb-1' : 'receipt-a5-currency text-xs font-bold text-slate-700 whitespace-nowrap'}>{currName}</span>
              <div className="border-2 border-black rounded-full px-6 py-1.5 min-w-[150px] sm:min-w-[170px] text-center bg-white shadow-2xs">
                <span className="font-mono font-black text-lg sm:text-xl text-black">
                  {voucher.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currencySymbol}
                </span>
              </div>
            </div>

            {/* سند الصرف يحتفظ بتاريخ السطر القديم؛ تاريخ سند القبض صار بجانب العنوان */}
            {isPayment && (
              <div className="flex items-center gap-2 text-sm sm:text-base font-bold pb-2 text-left">
                <span className="text-black font-black">التاريخ:</span>
                <span className="font-mono font-bold tracking-wider text-slate-900">{formattedDate}</span>
              </div>
            )}
          </div>

          {Number(voucher.discountAmount||0)>0 && (
            <div className="flex flex-wrap justify-between gap-2 px-3 py-2 mb-3 border border-slate-300 rounded-md text-sm font-bold">
              <span>{isPayment?'خصم تسوية المورد:':'خصم تسوية العميل:'} <bdi dir="ltr">{Number(voucher.discountAmount).toFixed(2)} {currencySymbol}</bdi></span>
              <span>إجمالي تخفيض الذمة: <bdi dir="ltr">{(Number(voucher.amount)+Number(voucher.discountAmount)).toFixed(2)} {currencySymbol}</bdi></span>
            </div>
          )}

          {/* 4. بنود السند - أسطر نظيفة بدون أسطر نقاط */}
          <div className="receipt-a5-fields space-y-4 my-6 text-sm sm:text-[15px]">
            
            {/* السطر الأول: إستلمت من / يصرف إلى (دون كود العميل) */}
            <div className="flex items-baseline gap-2 py-1">
              <span className="font-black text-black whitespace-nowrap text-base min-w-[100px]">
                {isPayment ? 'صرفت إلى /' : 'إستلمت من /'}
              </span>
              <span className="font-bold text-slate-900 flex-1 px-1 text-right text-base sm:text-lg">
                {partyDisplayName}
              </span>
            </div>

            {/* السطر الثاني: مبلغ وقدره / */}
            <div className="flex items-baseline gap-2 py-1">
              <span className="font-black text-black whitespace-nowrap text-base min-w-[100px]">
                مبلغ وقدره /
              </span>
              <span className="font-bold text-slate-900 flex-1 px-1 text-right">
                {amountWords}
              </span>
            </div>

            {/* ملاحظات سند القبض: النص المسجل في السند فقط، دون دمج طريقة الدفع */}
            <div className="flex items-baseline gap-2 py-1">
              <span className="font-black text-black whitespace-nowrap text-base min-w-[100px]">
                ملاحظات /
              </span>
              <span className="font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed">
                {isPayment ? notesAndPaymentDetails : voucherNote}
              </span>
            </div>

            {/* سطر مستقل لطريقة دفع سند القبض وملاحظة الإيصال */}
            {!isPayment && (
              <div className="flex items-baseline gap-2 py-1">
                <span className="font-black text-black whitespace-nowrap text-base min-w-[100px]">
                  طريقة الدفع /
                </span>
                <span className="font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed">
                  {receiptPaymentLabel}
                  {receiptNote && <span> / {receiptNote}</span>}
                </span>
              </div>
            )}

          </div>

          {/* 5. التوقيعات والختم (Signatures & Stamp Section) */}
          <div className="receipt-a5-signatures">
            {isPayment ? (
              <ReportSignatures columns={2} rightLabel="توقيع المستلم" leftLabel="الختم والاعتماد" />
            ) : (
              <div className="receipt-a5-signature-grid" dir="rtl">
                <div className="receipt-a5-signature-label">توقيع المحاسب / المستلم</div>
                <div className="receipt-a5-hand-stamp">
                  <span className="receipt-a5-hand-stamp-label">الختم والتوقيع</span>
                  {settings.stampUrl && (
                    <div className="receipt-a5-stamp-ink">
                      <OfficialStamp size="3.5cm" />
                    </div>
                  )}
                  {settings.signatureUrl && (
                    <img
                      src={settings.signatureUrl}
                      alt="التوقيع المعتمد"
                      className="receipt-a5-stamp-signature"
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
          ))}
        </div>
      </div>
    </div>
  );
};
