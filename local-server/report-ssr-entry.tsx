import {PayrollPrintModal} from '../src/components/PayrollPrintModal';
import {ChequePrintDocument} from '../src/components/ChequePrintDocument';
import {marginVars} from '../src/utils/printMargins';
import {buildInvoiceQrParts} from '../src/utils/invoiceQr';
import {InvoiceQrAppendix} from '../src/components/common/InvoiceQrCode';
import {documentPdfFilename} from './pdf-filename-policy.mjs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ReportsView} from '../src/components/ReportsView';
import {PurchasePrintModal} from '../src/components/PurchasePrintModal';
import {SalesReturnPrintModal} from '../src/components/SalesReturnsView';
import {VoucherPrintModal} from '../src/components/VoucherPrintModal';
import {SalesInvoicePrintPage} from '../src/components/SalesInvoicePrintPage';
import {PrintHeader} from '../src/components/common/PrintHeader';
import {OfficialStamp} from '../src/components/common/OfficialStamp';
import {renderClearingBody,CLEARING_PRINT_CSS} from '../src/utils/clearingPrintDocument';
import {clearingPdfFilename} from '../src/utils/clearingActions';
import {invoicePdfFilename} from '../src/utils/reportPdfEngine';
import {paginateSalesInvoice} from '../src/utils/paginateSalesInvoice';
import {buildDetailedSalesReportHtml} from '../src/utils/printDetailedSalesInvoiceRegister';
import {formatInvoiceCustomerDisplay} from '../src/utils/partyUtils';
import {isConfirmedSalesInvoice} from '../src/utils/invoiceConfirmation';
export {paginatePartyStatementPrint} from '../src/utils/paginatePartyStatementPrint';
export {paginateEmployeeStatementPrint} from '../src/utils/paginateEmployeeStatementPrint';
export {paginateGenericA4Report} from '../src/utils/paginateGenericA4Report';
export function renderSalesReport(snapshot,{fromDate='',toDate='',periodLabel='كامل الفترة'}={}){
 const invoices=(snapshot.invoices||[]).filter(inv=>isConfirmedSalesInvoice(inv)&&
  (!fromDate||inv.date>=fromDate)&&(!toDate||inv.date<=toDate));
 return buildDetailedSalesReportHtml(invoices,{
  companyName:snapshot.settings?.businessName||'',
  settings:snapshot.settings||{},periodLabel,invoiceTypeLabel:'فواتير المبيعات',
  searchLabel:'',customerName:inv=>formatInvoiceCustomerDisplay(inv,snapshot.parties||[]),
  treasuries:snapshot.treasuries||[],autoPrint:false
 });
}
export function renderReport(snapshot,options={}){
 globalThis.__reportSnapshot=snapshot;
 try{
  const html=renderToStaticMarkup(React.createElement(ReportsView,{
   initialReport:options.type||'customer_statement',
   exportSelection:{partyId:options.partyId,subPartyId:options.subPartyId,
    employeeId:options.employeeId,fromDate:options.fromDate,toDate:options.toDate,
    showItemDetails:options.showItemDetails,showImages:options.showImages}
  }));
  const start=html.indexOf('class="');
  return {html,hasReport:html.includes('report-a4-container'),
   type:options.type||'customer_statement',length:html.length};
 }finally{globalThis.__reportSnapshot=null;}
}

/** Use the original components and shared physical row pagination, not a second financial template. */
export function renderDocument(snapshot:any,kind:string,record:any){
 globalThis.__reportSnapshot={...snapshot,selectedPayrollSheetForPrint:kind==='payroll'?record:null,selectedVoucherForPrint:kind==='voucher'?record:null,selectedPurchaseForPrint:kind==='purchase'?record:null,selectedReturnForPrint:kind==='purchaseReturn'?record:null,selectedSalesReturnForPrint:kind==='saleReturn'?record:null};
 try{
  if(kind==='cheque'||kind==='payroll')return {html:renderToStaticMarkup(kind==='cheque'?<ChequePrintDocument cheque={record}/>:<PayrollPrintModal/>),filename:documentPdfFilename(kind==='cheque'?'بيان شيك':'مسير رواتب',record.serial||record.sheetNumber,undefined,record.date||record.createdAt),script:"document.documentElement.dataset.printReady='true';",css:'@media print {thead {display:table-header-group} tr {break-inside:avoid} }'};
  if(kind==='voucher')return {html:renderToStaticMarkup(React.createElement(VoucherPrintModal)),filename:documentPdfFilename(record.type==='payment'?'سند صرف':'سند قبض',record.voucherNumber,undefined,record.date),script:"document.documentElement.dataset.printReady='true';",css:''};
  if(kind==='clearing'){
   const reversed=snapshot.debtClearings.some((r:any)=>r.reversesId===record.id);
   const status=record.reversesId?'قيد عكسي':reversed?(snapshot.debtClearings.some((r:any)=>r.replacesId===record.id)?'معدّل':'ملغى'):'معتمد';
   const html=renderToStaticMarkup(<div id="clearing-print-document" className="clearing-paper"><PrintHeader showBorder={false}/><div dangerouslySetInnerHTML={{__html:renderClearingBody(record,snapshot.settings.currency,status)}}/><div className="clr-sign"><div>توقيع الطرف الأول<span className="clr-line"/></div><div>توقيع الطرف الثاني<span className="clr-line"/></div><div>الختم والتوقيع<span className="clr-line"/><div className="clr-stamp"><OfficialStamp size="4cm"/></div></div></div><div className="clr-foot">تسوية محاسبية دون حركة نقدية أو بنكية.</div></div>);
   return {html,filename:clearingPdfFilename(record),script:"document.documentElement.dataset.printReady='true';",css:CLEARING_PRINT_CSS};
  }
  if(['purchase','purchaseReturn','saleReturn'].includes(kind))return {html:renderToStaticMarkup(React.createElement(kind==='saleReturn'?SalesReturnPrintModal:PurchasePrintModal)),filename:documentPdfFilename(kind==='saleReturn'?'مرتجع مبيعات':kind==='purchaseReturn'?'مرتجع مشتريات':'فاتورة مشتريات',record.returnNumber||record.invoiceNumber,record.customerName||record.supplierName,record.date),script:"document.documentElement.dataset.printReady='true';",css:''};
  if(kind!=='invoice')throw Error('OFFICIAL_DOCUMENT_KIND_INVALID');
  const qrParts=buildInvoiceQrParts(record,snapshot.settings,formatInvoiceCustomerDisplay(record,snapshot.parties||[]),false,snapshot.treasuries||[]);
  const html=renderToStaticMarkup(<div data-print-margins={'invoices'} style={marginVars(snapshot.settings.printMargins) as React.CSSProperties} className={'sales-invoice-print-root sales-invoice-'+(snapshot.settings.reportPaperOrientation==='landscape'?'landscape':'portrait')}  dir="rtl"><div className="sales-invoice-print-wrap"><SalesInvoicePrintPage invoice={record} items={record.items||[]} startIndex={0} pageIndex={0} pageCount={1} currency={record.currencySymbol||snapshot.settings.currency} treasuries={snapshot.treasuries} compact={false} isDraft={false} qrParts={qrParts} customerDisplayName={formatInvoiceCustomerDisplay(record,snapshot.parties||[])}/></div><InvoiceQrAppendix parts={qrParts} number={record.invoiceNumber}/></div>);
  // Measure the same component's rows at physical A4 width after fonts load.
  const script="const paginate="+paginateSalesInvoice.toString()+";"+String.raw`
  (async()=>{
   await document.fonts.ready;
   const root=document.querySelector('.sales-invoice-print-root'),wrap=root.firstElementChild,page=wrap.firstElementChild;
   await Promise.all([...page.images||page.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})));
   const table=page.querySelector('table'),body=table.tBodies[0],rows=[...body.rows],rect=page.getBoundingClientRect();
   const payment=page.querySelector('.sales-invoice-payment-area'),signature=page.querySelector('.sales-invoice-signature');
   const paddingBottom=parseFloat(getComputedStyle(page).paddingBottom);
   const footerHeight=payment?Math.max(0,payment.getBoundingClientRect().bottom-table.getBoundingClientRect().bottom):0;
   const ratio=root.classList.contains('sales-invoice-landscape')?210/297:297/210;
   const cap=rect.width*ratio-paddingBottom-(body.getBoundingClientRect().top-rect.top)-28;
   let capacity=cap;
   const heights=rows.map(r=>r.getBoundingClientRect().height);
   if(root.dataset.printMargins==='invoices'){
    page.dataset.salesPage='2';
    const next=page.getBoundingClientRect();
    capacity=Math.min(cap,next.width*ratio-parseFloat(getComputedStyle(page).paddingBottom)-(body.getBoundingClientRect().top-next.top)-28);
    rows.forEach((row,i)=>heights[i]=Math.max(heights[i],row.getBoundingClientRect().height));
    page.dataset.salesPage='1';
   }
   const counts=paginate(heights,capacity,capacity-footerHeight);
   if(counts.length>1){
    let start=0;const number=page.querySelector('.sales-invoice-number').textContent;
    const fragments=counts.map((count,i)=>{
     const clone=wrap.cloneNode(true),p=clone.firstElementChild;
     const b=p.querySelector('table').tBodies[0];b.replaceChildren(...rows.slice(start,start+count).map(row=>row.cloneNode(true)));start+=count;
     if(i!==counts.length-1){p.querySelector('.sales-invoice-payment-area')?.remove();p.querySelector('.sales-invoice-signature')?.remove();}
     p.dataset.salesPage=String(i+1);p.querySelector('.sales-invoice-number').textContent=number+'-'+(i+1);
     const n=document.createElement('div');n.className='sales-invoice-page-number';n.textContent='صفحة '+(i+1)+' من '+counts.length;p.append(n);return clone;
    });
    if(start!==rows.length)throw Error('INVOICE_PAGINATION_LOST_ROW');const appendix=root.querySelector('[data-invoice-qr-appendix]');root.replaceChildren(...fragments,...(appendix?[appendix]:[]));
   }
   document.documentElement.dataset.printReady='true';
  })();
`;
  return {html,filename:documentPdfFilename(record.workflowStatus==='quotation'?'عرض سعر':'فاتورة مبيعات',record.invoiceNumber,formatInvoiceCustomerDisplay(record,snapshot.parties||[]),record.date),script,css:''};
 }finally{globalThis.__reportSnapshot=null;}
}
