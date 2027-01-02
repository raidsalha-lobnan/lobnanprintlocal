import {voucherPartyLabel} from '../utils/customerDisplayName';
import {marginVars} from '../utils/printMargins';
import {displayVoucherNumber} from '../utils/voucherNumbering';
import {documentPdfFilename} from '../../local-server/pdf-filename-policy.mjs';
import {printReportSurface,requirePdfRoot,saveReportPdf} from '../utils/reportPdfEngine';
import {consumePostedVoucherOutput} from '../utils/voucherOutputAfterSave';
import {waitForStatementPrintPhotos} from '../utils/statementPrintReadiness';
import {ReportPdfButton} from './common/ReportPdfButton';
import React,{useEffect,useState} from 'react';
import { useAccounting } from '../context/AccountingContext';
import { tafqeet } from '../utils/tafqeet';
import { Printer, X, Receipt } from 'lucide-react';
import { PrintHeader } from './common/PrintHeader';
import { OfficialStamp } from './common/OfficialStamp';

export const VoucherPrintModal: React.FC = () => {
  const { selectedVoucherForPrint, setSelectedVoucherForPrint, settings, treasuries, parties, vouchers } = useAccounting();

  const [outputError,setOutputError]=useState('');
  const voucherId=selectedVoucherForPrint?.id;
  // Run an optional print/PDF action ONLY after the atomic payment was confirmed.
  // The action is consumed once and never triggers another financial write.
  useEffect(()=>{
    setOutputError('');
    if(!voucherId)return;
    const action=consumePostedVoucherOutput(voucherId);
    if(!action||action==='preview')return;
    let cancelled=false;
    const renderOutput=async()=>{
      // The print surface must have been committed to the DOM by React.
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      if(cancelled)return;
      const root=requirePdfRoot('.voucher-print-sheets',document);
      if(action==='print'){await printReportSurface(root);return;}
      const confirmed=selectedVoucherForPrint;
      if(!confirmed||confirmed.id!==voucherId)throw Error('PRINT_VOUCHER_CHANGED');
      if(!await waitForStatementPrintPhotos())
        throw Error('لم تكتمل صور المستند. يمكنك حفظ PDF من زر المعاينة.');
      await saveReportPdf(root,{
        filename:documentPdfFilename(confirmed.type==='payment'?'سند صرف':'سند قبض',
          displayVoucherNumber(confirmed,vouchers),action==='pdf-single'?'نسخة واحدة':undefined,confirmed.date),
        paper:action==='pdf-single'?'a5-landscape':'a4',
        voucherCopies:action==='pdf-single'?1:2
      });
    };
    void renderOutput().catch(error=>{
      if(cancelled)return;
      console.error('Voucher already posted; output failed',error);
      setOutputError('تم اعتماد السند محاسبيًا، لكن إخراج '+(action==='print'?'الطباعة':'PDF')+
        ' لم يكتمل. استخدم زر الطباعة أو حفظ PDF هنا دون إعادة حفظ العملية.');
    });
    return()=>{cancelled=true;};
  // Intent is keyed to the voucher that was confirmed, not changing account data.
  },[voucherId]);

  if (!selectedVoucherForPrint) return null;

  const voucher = selectedVoucherForPrint;
  const isPayment = voucher.type === 'payment';


  // Treasury / Account name
  const treasury = treasuries.find(t => t.accountCode === voucher.accountCode || t.accountCode === voucher.treasuryAccountCode);
  const treasuryName = treasury?.name || (voucher.paymentMethod === 'cash' ? 'الصندوق الرئيسي' : 'الحساب البنكي');
  // These are independent fields: the voucher note must never include the
  // transfer/payment channel or the receipt reference/note.
  const voucherNote = voucher.description?.trim() || '';
  const receiptNote = (voucher.paymentNotes || voucher.transferReference || '').trim();
  const paymentDetailNote = isPayment ? String(voucher.paymentNotes||'').trim() : receiptNote;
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
  const partyDisplayName = voucherPartyLabel(voucher,parties,isPayment?'المستفيد غير محدد':'عميل عام');

  // Currency symbol
  const currencySymbol = voucher.currencySymbol || (voucher.currency === 'USD' ? '$' : voucher.currency === 'JOD' ? 'د.أ' : voucher.currency === 'SAR' ? 'ر.س' : settings.currency || '₪');

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:p-0 print:m-0 print:bg-white print:static print:h-auto print:overflow-visible print-modal-container" dir="rtl">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-300 w-full max-w-3xl overflow-hidden flex flex-col max-h-[95vh] print:max-h-none print:shadow-none print:border-none print:w-full print:rounded-none print:overflow-visible">
        
        {/* Top Control Bar (Hidden when printing) */}
        <div className="bg-slate-900 text-white px-5 py-3 flex flex-wrap items-center justify-between gap-2 print:hidden border-b border-slate-800">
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

          <div className="flex flex-wrap items-center gap-2">
            <ReportPdfButton filename={documentPdfFilename(isPayment?'سند صرف':'سند قبض',displayVoucherNumber(voucher,vouchers),'نسخة واحدة',voucher.date)} selector=".voucher-print-sheets" scope=".print-modal-container" paper="a5-landscape" voucherCopies={1} label="حفظ PDF نسخة واحدة" compact />
            <ReportPdfButton filename={documentPdfFilename(isPayment?'سند صرف':'سند قبض',displayVoucherNumber(voucher,vouchers),undefined,voucher.date)} selector=".voucher-print-sheets" scope=".print-modal-container" voucherCopies={2} label="حفظ PDF نسختين" compact />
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

        {outputError&&<div role="alert" className="print:hidden border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-800">{outputError}</div>}
        {/* Same two A5 copies on one A4 sheet for receipt and payment vouchers. */}
        <div className="voucher-print-sheets receipt-a5-sheet" style={marginVars(settings.printMargins) as React.CSSProperties} data-print-margins={'vouchers'}>
          {[0,1].map(copyIndex => (
          <div key={copyIndex} data-receipt-print-copy={copyIndex}
            className="p-6 sm:p-10 flex-1 overflow-y-auto print:p-0 print:m-0 print:overflow-visible text-slate-950 font-sans bg-white select-none printable-paper print-document receipt-a5-copy">
          
          {/* 1. الهيدر المرفق بالبرنامج (Official Header) */}
          <div className="mb-4 receipt-a5-letterhead">
            <PrintHeader showBorder={false} />
          </div>

          {/* Shared formal receipt/payment layout: no perimeter border. */}
          <div className="receipt-a5-title grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2" dir="rtl">
            <span className="receipt-a5-number">
              رقم السند: <bdi dir="ltr" className="font-mono">{displayVoucherNumber(voucher,vouchers)}</bdi>
            </span>
            <span className="receipt-a5-title-badge justify-self-center bg-black text-white px-6 sm:px-8 py-1.5 sm:py-2 rounded-lg font-black text-base sm:text-xl whitespace-nowrap">
              {isPayment?'سند صرف':'سند قبض'}
            </span>
            <span className="receipt-a5-date">
              التاريخ: <bdi dir="ltr" className="font-mono">{receiptHeaderDate}</bdi>
            </span>
          </div>

          {/* Compact amount table on the left, preserving the actual currency. */}
          <div className="receipt-a5-amount-row">
            <table className="receipt-a5-amount-table" dir="rtl">
              <thead><tr><th scope="col">العملة</th><th scope="col">المبلغ</th></tr></thead>
              <tbody><tr>
                <td className="receipt-a5-currency">{currName}</td>
                <td><bdi dir="ltr" className="font-mono receipt-a5-amount-value">
                  {currencySymbol} {voucher.amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
                </bdi></td>
              </tr></tbody>
            </table>
          </div>

          {/* Consistent RTL labels, full values, and light internal rules. */}
          <div className="receipt-a5-fields">
            <div className="receipt-a5-field-row">
              <span className="receipt-a5-field-label">{isPayment?'صرفنا إلى':'استلمنا من'}</span>
              <span className="receipt-a5-field-value receipt-a5-party">{partyDisplayName}</span>
            </div>
            <div className="receipt-a5-field-row">
              <span className="receipt-a5-field-label">المبلغ وقدره</span>
              <span className="receipt-a5-field-value">{amountWords}</span>
            </div>
            {Number(voucher.discountAmount||0)>0 && (
              <div className="receipt-a5-field-row">
                <span className="receipt-a5-field-label">{isPayment?'خصم تسوية المورد':'خصم تسوية العميل'}</span>
                <span className="receipt-a5-field-value">
                  <bdi dir="ltr">{Number(voucher.discountAmount).toFixed(2)} {currencySymbol}</bdi>
                  {' · إجمالي تخفيض الذمة: '}<bdi dir="ltr">{(Number(voucher.amount)+Number(voucher.discountAmount)).toFixed(2)} {currencySymbol}</bdi>
                </span>
              </div>
            )}
            <div className="receipt-a5-field-row">
              <span className="receipt-a5-field-label">وذلك عن</span>
              <span className="receipt-a5-field-value">{voucherNote||'—'}</span>
            </div>
            <div className="receipt-a5-field-row">
              <span className="receipt-a5-field-label">{isPayment?'طريقة الصرف':'طريقة الدفع'}</span>
              <span className="receipt-a5-field-value">
                {receiptPaymentLabel}{paymentDetailNote&&<span> / {paymentDetailNote}</span>}
              </span>
            </div>
            {voucher.paymentMethod==='cheque'&&<div className="receipt-a5-field-row">
              <span className="receipt-a5-field-label">بيانات الشيك</span>
              <span className="receipt-a5-field-value">
                {voucher.chequeNumber||'—'} · {voucher.chequeBank||'—'} · استحقاق: {voucher.chequeDueDate||'—'}
              </span>
            </div>}
            {(isPayment&&(voucher.receiptNumber||voucher.transferReference))&&
              <div className="receipt-a5-field-row">
                <span className="receipt-a5-field-label">رقم الإيصال</span>
                <span className="receipt-a5-field-value">{voucher.receiptNumber||voucher.transferReference}</span>
              </div>}
          </div>

          {/* Approved ink effect: the seal is centered ON the word الختم,
              and the accountant/recipient signature is on the same line. */}
          <div className="receipt-a5-signatures">
            <div className="receipt-a5-signature-grid" dir="rtl">
              <div className="receipt-a5-signature-area">
                {settings.signatureUrl&&
                  <img src={settings.signatureUrl} alt="التوقيع المعتمد" className="receipt-a5-stamp-signature"/>}
                <span className="receipt-a5-signature-label">
                  {isPayment?'توقيع مستلم المبلغ':'توقيع المحاسب / المستلم'}
                </span>
              </div>
              <div className="receipt-a5-hand-stamp">
                <span className="receipt-a5-hand-stamp-label">الختم</span>
                {settings.stampUrl&&
                  <div className="receipt-a5-stamp-ink"><OfficialStamp size="4cm"/></div>}
              </div>
            </div>
          </div>
        </div>
          ))}
        </div>
      </div>
    </div>
  );
};

