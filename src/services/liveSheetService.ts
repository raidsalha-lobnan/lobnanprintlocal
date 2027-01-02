import * as XLSX from 'xlsx';
import { Invoice, InvoiceItem, PaymentMethod, Party, InventoryItem, TreasuryAccount, LineAttachment } from '../types';
import { isSquareMeterUnit } from '../utils/unitsOfMeasure';
import {splitWorkDescription,rankWorkNameCandidates,confidentlyMatched,singleRelevantNameMatch,uniqueCustomerSurnameMatch} from './smartExcelDraftParser';

export interface DraftInvoiceItem {
  id: string;
  itemName: string;
  itemCode?: string;
  unit?: string;
  length?: number;
  width?: number;
  count?: number;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  /** Distinguish an explicit Excel/manual price from automatic catalog pricing. */
  priceOrigin?:'excel'|'catalog'|'manual';
  discount?:number;
  tax?:number;
  notes?: string;
  attachments?: LineAttachment[];
  matchedInventoryId?: string;
  matchedInventoryName?: string;
  imageThumbnail?: string; // الصورة المصغرة للبند
  hasDimensions?: boolean;
  /** Expanded measurement editor; for piece items dimensions are descriptive. */
  dimensionsExpanded?:boolean;
  /** A printed size without a unit must not become square metres by guessing. */
  measurementNeedsConfirmation?:boolean;
  /** The operator confirmed the displayed dimensions are metres before area posting. */
  measurementsConfirmed?:boolean;
  rawCells?: (string | number)[];
  /** Interpretation of free-text work entry, never a posting authorization. */
  parsedFromDescription?:boolean;
  sourceText?:string;
  inheritedFromPrior?:boolean;
  parseWarnings?:string[];
  catalogCandidates?:Array<{id:string;name:string;score:number}>;
}

export interface MultiItemDraftInvoice {
  id: string;
  invoiceNumber?: string;
  date: string;
  customerName: string;
  customerId?: string;
  /** Account type used for the registered ID in the customer field. */
  counterpartyType?:'customer'|'supplier'|'employee';
  customerPhone?: string;
  subCustomerId?: string;
  subCustomerName?: string;
  subCustomerPhone?: string;
  paymentMethod: PaymentMethod;
  notes?: string;
  paymentNotes?: string;
  /** Cashier-only draft editor fields, not posting instructions. */
  additionalCharges?:number;
  taxRate?:number;
  taxEnabled?:boolean;
  pricingTier?:'retail'|'wholesale'|'special';
  useLastCustomerPrice?:boolean;
  items: DraftInvoiceItem[];
  totalAmount: number;
  selected: boolean;
  isApproved: boolean;
  rawRowIndices?: number[];
  sourceDailyDate?: string;
  sourceDailyRowIds?: string[];

  // Original Excel preview metadata for transparency & direct comparison
  rawHeaders?: string[];
  rawRowCells?: (string | number)[][];
  matchedPartyStatus?: 'exact' | 'sub' | 'fuzzy' | 'none';
  originalCustomerName?:string;
  customerMatchCandidates?:Array<{id:string;name:string;score:number}>;
  /** Keep the source total separate until the lines reconcile; never spread it arbitrarily. */
  sourceTotalAmount?:number;
  sourceDescription?:string;
  /** Stable read-only Excel source identity for duplicate-safe draft import. */
  sourceOneDriveRowKey?:string;
  sourceOneDriveFingerprint?:string;
  sourceOneDriveFileId?:string;
  sourceOneDriveEtag?:string;
  sourceOneDriveRowStable?:boolean;
  matchedTreasuryStatus?: 'matched' | 'default' | 'review';
  paymentTreasury?: string;
  sourcePaymentMethod?: string;
  autoPaymentLeg?: 'cash' | 'bank';

  // Payment Console Fields
  discount?: number;
  discountType?: 'amount' | 'percent';
  currency?: string;
  currencySymbol?: string;
  exchangeRate?: number;
  cashAmount?: string;
  cashCurrency?: string;
  cashExchangeRate?: number;
  cashTreasuryCode?: string;
  bankAmount?: string;
  bankCurrency?: string;
  bankExchangeRate?: number;
  bankTreasuryCode?: string;
}

export interface SheetInvoiceRow {
  id: string;
  date: string;
  customerName: string;
  itemName: string;
  itemCode?: string;
  length?: number;
  width?: number;
  count?: number;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  notes?: string;
  paymentNotes?: string;
  invoiceNotes?: string;
  paymentTreasury?: string;
  sourcePaymentMethod?: string;
  imageThumbnail?: string;
  attachments?: any[];
  hasDimensions?: boolean;
  isApproved: boolean;
  selected: boolean;
  rawRowIndex?: number;
  rawHeaders?: string[];
  rawCells?: (string | number)[];
  sourceDescription?:string;
}

export const DEFAULT_ONEDRIVE_SHEET_URL =
  'https://onedrive.live.com/:x:/g/personal/2C6421372CD957A5/IQA5UtDwvisnTb-S6rJ0rvplAXISiz68tZtnqdV-TrsvJGE?rtime=WwATJjzV3kg&redeem=aHR0cHM6Ly8xZHJ2Lm1zL3gvYy8yQzY0MjEzNzJDRDk1N0E1L0lRQTVVdER3dmlzblRiLVM2ckowcnZwbEFYSVNpejY4dFp0bnFkVi1UcnN2SkdFP2U9VWpqdWR0';

/**
 * دالة ذكية لتطبيع النصوص العربية لتسهيل المطابقة الدقيقة
 */
export function normalizeArabicText(text: string = ''): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '') // إزالة التشكيل والتنوين
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[-_.,()/\\]/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * دالة ذكية لمطابقة وتحديد أسماء الأعمدة في ملف الإكسل
 */
/**
 * دالة شاملة لاستخراج التاريخ بدقة من أي صيغة (رقم إكسل التسلسلي مثل 46032، نص عربي، صيغة ميلادية، ISO، كائن Date)
 */
export function parseAnyDate(val: any): string {
  if (val === null || val === undefined || val === '') {
    return new Date().toISOString().split('T')[0];
  }

  // إذا كان كائن Date
  if (val instanceof Date && !isNaN(val.getTime())) {
    // 1. إذا كان التاريخ منتصف الليل في توقيت UTC (وهو الغالب في قراءة مكتبات الإكسل)
    if (val.getUTCHours() === 0 && val.getUTCMinutes() === 0) {
      const y = val.getUTCFullYear();
      const m = String(val.getUTCMonth() + 1).padStart(2, '0');
      const d = String(val.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    // 2. غير ذلك، نقوم بالتقريب لأقرب يوم بإضافة 12 ساعة لتجنب انزياح فروق التوقيت عبر منتصف الليل
    const shifted = new Date(val.getTime() + 12 * 3600 * 1000);
    const y = shifted.getFullYear();
    const m = String(shifted.getMonth() + 1).padStart(2, '0');
    const d = String(shifted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // تحويل الأرقام العربية إلى إنجليزية
  let str = String(val).trim()
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());

  // معالجة الأرقام التسلسلية لملفات الإكسل (Excel serial number مثل 46032)
  const num = Number(str);
  if (!isNaN(num) && num >= 30000 && num <= 70000) {
    try {
      // نظام تواريخ إكسل 1900 يبدأ من 30/12/1899 بسبب خطأ السنة الكبيسة الشهير
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const targetDate = new Date(excelEpoch.getTime() + Math.round(num * 86400000));
      if (!isNaN(targetDate.getTime())) {
        const y = targetDate.getUTCFullYear();
        const m = String(targetDate.getUTCMonth() + 1).padStart(2, '0');
        const d = String(targetDate.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    } catch (e) {
      console.error('Error parsing excel serial date:', e);
    }
  }

  // ISO Format: YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return `${y}-${m}-${d}`;
  }

  // Date.parse fallback
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime()) && parsed.getFullYear() > 2000 && parsed.getFullYear() < 2100) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return new Date().toISOString().split('T')[0];
}

/**
 * دالة ذكية لمطابقة وتحديد أسماء الأعمدة في ملف الإكسل
 */
export function identifyColumns(headers: string[]): Record<string, number> {
  const mapping: Record<string, number> = {};

  // الفحص الأولي ذو الأولوية القصوى لعمود التاريخ الحقيقي الذي يحتوي صراحة على كلمة "تاريخ" أو "date"
  headers.forEach((h, idx) => {
    if (!h) return;
    const clean = String(h).trim().toLowerCase().replace(/[\s_\-\/\\]+/g, '');
    if (clean.includes('تاريخ') || clean.includes('date')) {
      if (mapping.date === undefined) mapping.date = idx;
    }
  });

  headers.forEach((h, idx) => {
    if (!h) return;
    const clean = String(h).trim().toLowerCase().replace(/[\s_\-\/\\]+/g, '');

    // Payment fields precede generic name/amount/notes detection.
    if (/صندوقالدفع|صندوقالتحصيل|^treasury$|paymenttreasury|cashbox/.test(clean)) {
      if (mapping.paymentTreasury === undefined) mapping.paymentTreasury = idx;
      return;
    }
    if (/ملاحظ.*فاتور|invoicenotes?|invoiceremarks/.test(clean)) {
      if (mapping.invoiceNotes === undefined) mapping.invoiceNotes = idx;
      return;
    }
    if (/ملاحظ.*(?:دفع|تحصيل)|paymentnotes?|paymentremarks/.test(clean)) {
      if (mapping.paymentNotes === undefined) mapping.paymentNotes = idx;
      return;
    }
    // Date fallback (فقط إذا لم يتم إيجاد عمود "تاريخ" صريح)
    if (mapping.date === undefined && (clean === 'dt' || clean === 'اليوم' || clean === 'يوم')) {
      mapping.date = idx;
    }
    // Customer
    else if (
      clean.includes('عميل') ||
      clean.includes('زبون') ||
      clean.includes('اسم') ||
      clean.includes('customer') ||
      clean.includes('client') ||
      clean.includes('جهة')
    ) {
      if (mapping.customer === undefined) mapping.customer = idx;
    }
    // Item Code
    else if (
      clean.includes('رقمصنف') ||
      clean.includes('كود') ||
      clean.includes('رمز') ||
      clean.includes('code') ||
      clean.includes('sku')
    ) {
      if (mapping.itemCode === undefined) mapping.itemCode = idx;
    }
    // Item Name / Description
    else if (
      clean.includes('صنف') ||
      clean.includes('بيان') ||
      clean.includes('شرح') ||
      clean.includes('مادة') ||
      clean.includes('تفصيل') ||
      clean.includes('item') ||
      clean.includes('product') ||
      clean.includes('desc')
    ) {
      if (mapping.item === undefined) mapping.item = idx;
    }
    // Length
    else if (clean.includes('طول') || clean.includes('length') || clean === 'l' || clean === 'ط') {
      if (mapping.length === undefined) mapping.length = idx;
    }
    // Width
    else if (clean.includes('عرض') || clean.includes('width') || clean === 'w' || clean === 'ع') {
      if (mapping.width === undefined) mapping.width = idx;
    }
    // Count / Repetitions
    else if (clean.includes('عدد') || clean.includes('تكرار') || clean === 'count' || clean === 'qty' || clean === 'ع') {
      if (mapping.count === undefined) mapping.count = idx;
    }
    // Quantity (مساحة / كمية إجمالية)
    else if (clean.includes('كمية') || clean.includes('مساحة') || clean.includes('مجموع') || clean.includes('quantity')) {
      if (mapping.quantity === undefined) mapping.quantity = idx;
    }
    // Price
    else if (clean.includes('سعر') || clean.includes('price') || clean.includes('مفرد') || clean.includes('unitprice')) {
      if (mapping.unitPrice === undefined) mapping.unitPrice = idx;
    }
    // Total Amount
    else if (clean.includes('إجمالي') || clean.includes('اجمالي') || clean.includes('مبلغ') || clean.includes('total') || clean.includes('صافي')) {
      if (mapping.totalAmount === undefined) mapping.totalAmount = idx;
    }
    // Notes (صندوق الدفع أو ملاحظة الدفع أو الملاحظات العامة)
    else if (
      clean.includes('ملاحظ') ||
      clean.includes('note') ||
      clean.includes('remarks') ||
      clean.includes('تعليق') ||
      clean.includes('صندوقالدفع') ||
      clean.includes('ملاحظةالدفع') ||
      clean.includes('ملاحظاتالدفع') ||
      clean.includes('ملاحظاتالتحصيل')
    ) {
      if (mapping.notes === undefined) mapping.notes = idx;
    }
    // Payment Method
    else if (clean.includes('دفع') || clean.includes('طريقة') || clean.includes('payment') || clean.includes('نوع')) {
      if (mapping.paymentMethod === undefined) mapping.paymentMethod = idx;
    }
  });

  return mapping;
}

/**
 * تحويل مصفوفة الصفوف الخام (2D Array) إلى عناصر مسودات فواتير مع حفظ البيانات الأصلية
 */
export function parseRawTableToDraftRows(rawMatrix: any[][]): SheetInvoiceRow[] {
  if (!Array.isArray(rawMatrix) || rawMatrix.length < 2) return [];

  // 1. Locate header row (first row with at least 2 non-empty cells)
  let headerRowIndex = 0;
  for (let i = 0; i < Math.min(rawMatrix.length, 10); i++) {
    const row = rawMatrix[i];
    if (Array.isArray(row) && row.filter(cell => cell !== null && cell !== undefined && String(cell).trim() !== '').length >= 2) {
      headerRowIndex = i;
      break;
    }
  }

  const headers = (rawMatrix[headerRowIndex] || []).map(cell => String(cell || '').trim());
  const colMap = identifyColumns(headers);

  const draftRows: SheetInvoiceRow[] = [];

  for (let r = headerRowIndex + 1; r < rawMatrix.length; r++) {
    const row = rawMatrix[r];
    if (!Array.isArray(row) || row.every(cell => cell === null || cell === undefined || String(cell).trim() === '')) {
      continue;
    }

    // استخراج التاريخ بدقة باستخدام دالة المعالجة الشاملة لجميع صيغ الإكسل
    const rawDateCell = colMap.date !== undefined ? row[colMap.date] : undefined;
    const parsedDate = parseAnyDate(rawDateCell);
    const customerName = (colMap.customer !== undefined ? String(row[colMap.customer] || '') : '').trim() || 'عميل كاشير نقدي';
    
    // عند الاستيراد الملاحظات الموجودة في صندوق الدفع هي ملاحظة الدفع في الجدول المستورد وتكتب فقط هذه الملاحظة لا شيء أخر
    // وحال كانت ملاحظة الدفع في الإكسل لم يدفع لا تكتب في الملاحظات وتضل فارغة
    const read = (key:string) => colMap[key] === undefined ? '' : String(row[colMap[key]] ?? '').trim();
    const rawNotesCol = read('paymentNotes') || read('notes');
    const unpaidNote = /^(?:لم يدفع|غير مدفوع|لم يتم الدفع)$/;
    const paymentNotes = unpaidNote.test(rawNotesCol) ? '' : rawNotesCol;

    // Keep the full work description separate from payment notes; parse it later
    // into suggested items without altering the Excel row or accounting data.
    const sourceDescription=(colMap.item!==undefined?String(row[colMap.item]??''):'').trim();
    const itemName = ''; // match the catalog only after separating each work item
    const itemCode = ''; // ترك كود الصنف فارغاً دائماً عند الاستيراد

    const parseNum = (val: any, fallback = 0): number => {
      if (typeof val === 'number') return isNaN(val) ? fallback : val;
      if (!val) return fallback;
      const clean = String(val).replace(/[^0-9.\-]/g, '');
      const num = parseFloat(clean);
      return isNaN(num) ? fallback : num;
    };

    const length = colMap.length !== undefined ? parseNum(row[colMap.length], 0) : 0;
    const width = colMap.width !== undefined ? parseNum(row[colMap.width], 0) : 0;
    const count = colMap.count !== undefined ? parseNum(row[colMap.count], 1) : 1;

    let quantity = colMap.quantity !== undefined ? parseNum(row[colMap.quantity], 0) : 0;
    if (quantity <= 0) {
      if (length > 0 && width > 0) {
        quantity = Number((length * width * (count || 1)).toFixed(3));
      } else {
        quantity = count > 0 ? count : 1;
      }
    }

    let unitPrice = colMap.unitPrice !== undefined ? parseNum(row[colMap.unitPrice], 0) : 0;
    let totalAmount = colMap.totalAmount !== undefined ? parseNum(row[colMap.totalAmount], 0) : 0;

    if (totalAmount <= 0 && unitPrice > 0 && quantity > 0) {
      totalAmount = Number((unitPrice * quantity).toFixed(2));
    } else if (unitPrice <= 0 && totalAmount > 0 && quantity > 0) {
      unitPrice = Number((totalAmount / quantity).toFixed(2));
    }

    const rawPayment = (colMap.paymentMethod !== undefined ? String(row[colMap.paymentMethod] || '') : '').trim();
    let paymentMethod: PaymentMethod = 'cash';
    // In the actual OneDrive export the payment-status note may be the only
    // indication of an unpaid sale. Never present "لم يدفع" as paid cash.
    if (/^(?:لم يدفع|غير مدفوع|لم يتم الدفع)$/.test(rawNotesCol.trim())) {
      paymentMethod = 'credit';
    } else if (unpaidNote.test(rawPayment) || rawPayment.includes('آجل') || rawPayment.includes('اجل') || rawPayment.includes('ذمم') || rawPayment.toLowerCase().includes('credit')) {
      paymentMethod = 'credit';
    } else if (rawPayment.includes('بنك') || rawPayment.includes('تحويل') || rawPayment.includes('شيك') || rawPayment.includes('فيزا') || rawPayment.includes('بطاقة') || /bank|card/.test(rawPayment.toLowerCase())) {
      paymentMethod = 'bank_transfer';
    }

    draftRows.push({
      id: `draft-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
      date: parsedDate,
      customerName,
      itemName,
      itemCode,
      sourceDescription:sourceDescription||undefined,
      length: length > 0 ? length : undefined,
      width: width > 0 ? width : undefined,
      count: count > 0 ? count : 1,
      quantity: quantity > 0 ? quantity : 1,
      unitPrice: unitPrice >= 0 ? unitPrice : 0,
      totalAmount: totalAmount >= 0 ? totalAmount : Number((unitPrice * quantity).toFixed(2)),
      paymentMethod,
      paymentNotes: paymentNotes || undefined,
      invoiceNotes: read('invoiceNotes') || undefined,
      paymentTreasury: read('paymentTreasury') || undefined,
      sourcePaymentMethod: rawPayment || undefined,
      isApproved: false,
      selected: true,
      rawRowIndex: r,
      rawHeaders: headers,
      rawCells: row.map(c => (c === null || c === undefined ? '' : String(c).trim()))
    });
  }

  return draftRows;
}

/**
 * قراءة ملف إكسل من Buffer أو ArrayBuffer
 */
export function parseExcelBuffer(buffer: ArrayBuffer | Uint8Array): SheetInvoiceRow[] {
  try {
    const uint8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    
    // Check if buffer is actually an HTML web page instead of binary excel
    const sample = new TextDecoder('utf-8', { fatal: false }).decode(uint8.subarray(0, 400)).toLowerCase();
    if (sample.includes('<!doctype html') || sample.includes('<html') || sample.includes('login.live.com') || sample.includes('sign in to your account')) {
      throw new Error('الرابط المعطى محمي ويتطلب تسجيل دخول حساب مايكروسوفت (تم إرجاع صفحة تسجيل الدخول بدلاً من الملف المباشر). يرجى تنزيل الملف ورفعه عبر زر [رفع ملف Excel] أو نسخ ولصق الجدول.');
    }

    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];

    const worksheet = workbook.Sheets[firstSheetName];
    // Preserve physical sheet row numbers even when the worksheet's !ref
    // begins below A1 or contains empty rows between records.
    const origin=XLSX.utils.decode_range(worksheet['!ref']||'A1').s.r;
    const rawData: any[][] = XLSX.utils.sheet_to_json(worksheet, {
      header: 1, blankrows: true
    });
    return parseRawTableToDraftRows(rawData).map(row=>({
      ...row,rawRowIndex:(row.rawRowIndex??0)+origin
    }));
  } catch (err: any) {
    if (err?.message && (err.message.includes('Invalid HTML') || err.message.includes('could not find <table>'))) {
      throw new Error('الرابط المستلم ليس ملف إكسل مباشر أو محمي بكلمة مرور. يرجى استخدام زر [رفع ملف Excel] أو نسخ محتوى الجدول ولصقه.');
    }
    throw err;
  }
}

/**
 * قراءة نص منسوخ من الإكسل (Clipboard TSV / CSV)
 */
export function parseClipboardText(text: string): SheetInvoiceRow[] {
  const clean = text.trim();
  if (!clean) return [];

  const rows = clean.split(/\r?\n/).map(line => {
    if (line.includes('\t')) {
      return line.split('\t');
    }
    // Comma separated with quotes handling
    const parts: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        inQuotes = !inQuotes;
      } else if (c === ',' && !inQuotes) {
        parts.push(cur.trim());
        cur = '';
      } else {
        cur += c;
      }
    }
    parts.push(cur.trim());
    return parts;
  });

  return parseRawTableToDraftRows(rows);
}

/** Resolve only registered, active treasury aliases. The POS cash leg currently
 * supports the single main cash box; other cash boxes must be reviewed. */
export function resolveExcelPaymentTreasury(
  draft:MultiItemDraftInvoice, treasuries:TreasuryAccount[]
):Partial<MultiItemDraftInvoice>{
  // Once the operator has entered an amount, re-running catalog matching
  // cannot reactivate automatic full settlement or replace a selected treasury.
  if(draft.cashAmount!==undefined||draft.bankAmount!==undefined)return {};
  const norm=(v:string='')=>normalizeArabicText(v).replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim();
  const explicit=norm(draft.paymentTreasury);
  const method=norm(draft.sourcePaymentMethod);
  const note=norm(draft.paymentNotes);
  if(draft.paymentMethod==='credit'){
    return explicit ? {matchedTreasuryStatus:'review',autoPaymentLeg:undefined} : {};
  }
  // Match identifier/name exactly, or a unique meaningful bank-name phrase.
  // A generic "بنك" or a shared bank name cannot choose an account.
  const aliases=(t:TreasuryAccount)=>{
    const base=[t.accountCode,t.id,t.name,t.bankName].filter(Boolean).map(x=>norm(x));
    const short=base.map(a=>a.replace(/^(?:بنك|البنك|حساب|صندوق|الصندوق) /,'')).filter(a=>a.length>=4);
    return [...base,...short];
  };
  const active=treasuries.filter(t=>t.status==='active'&&
    (t.type==='cash_box'?t.accountCode==='CASH-1101':/^CASH-\d{4,}$/.test(t.accountCode)));
  const exact=(input:string)=>active.filter(t=>aliases(t).includes(input));
  const generic=/^(?:بنك|البنك|صندوق|الصندوق|نقدي|نقدا|كاش|cash|bank|تحويل|بطاقه|شيك)$/;
  const phrase=(input:string)=>active.filter(t=>aliases(t).some(a=>
    a.length>=4&&!generic.test(a)&&!/^\d+$/.test(a)&&(' '+input+' ').includes(' '+a+' ')));
  const input=explicit||method||note;
  let candidates=input?exact(input):[];
  if(!candidates.length&&input)candidates=phrase(input);
  // On an explicit treasury column only, accept a unique one-character typo
  // in a sufficiently long registered name; never approximate account codes.
  if(explicit&&!candidates.length&&explicit.length>=6&&!/\d/.test(explicit)){
    const oneEdit=(a:string,b:string)=>{
      if(Math.abs(a.length-b.length)>1)return false;
      let i=0,j=0,diff=0;
      while(i<a.length&&j<b.length){
        if(a[i]===b[j]){i++;j++;continue;}
        if(++diff>1)return false;
        if(a.length>=b.length)i++;
        if(b.length>=a.length)j++;
      }
      return diff+(a.length-i)+(b.length-j)<=1;
    };
    candidates=active.filter(t=>aliases(t).some(a=>a.length>=6&&!/\d/.test(a)&&oneEdit(a,explicit)));
  }
  if(!explicit&&!candidates.length&&note&&note!==input){
    candidates=exact(note);
    if(!candidates.length)candidates=phrase(note);
  }
  const mainCash=active.filter(t=>t.type==='cash_box');
  if(!candidates.length&&/^(?:نقدي|نقدا|كاش|cash|الصندوق الرئيسي|صندوق نقدي)$/.test(input))
    candidates=mainCash;
  if(candidates.length===1){
    const treasury=candidates[0];
    const cash=treasury.type==='cash_box';
    return {
      matchedTreasuryStatus:'matched',
      autoPaymentLeg:cash?'cash':'bank',
      paymentMethod:cash?'cash':'bank_transfer',
      cashTreasuryCode:cash?treasury.accountCode:undefined,
      bankTreasuryCode:cash?undefined:treasury.accountCode
    };
  }
  if(explicit||candidates.length>1||/(?:بنك|تحويل|شيك|فيزا|bank)/.test(note)||draft.paymentMethod==='bank_transfer'||draft.paymentMethod==='card')
    return {matchedTreasuryStatus:'review',autoPaymentLeg:undefined,bankTreasuryCode:undefined};
  return {};
}

/** Full imported payments follow the calculated amount until the operator
 * explicitly enters a manual amount or chooses credit. No ledger is written. */
export function syncExcelAutoPayment(draft:MultiItemDraftInvoice):MultiItemDraftInvoice {
  if(!draft.autoPaymentLeg)return draft;
  const rate=(currency:string|undefined,value:number|undefined)=>currency==='ILS'?1:
    Number.isFinite(value)&&Number(value)>0?Number(value):1;
  const base=Number((Math.max(0,Number(draft.totalAmount)||0)*rate(draft.currency||'ILS',draft.exchangeRate)).toFixed(2));
  const cash=draft.autoPaymentLeg==='cash';
  const legRate=cash?rate(draft.cashCurrency||'ILS',draft.cashExchangeRate):rate(draft.bankCurrency||'ILS',draft.bankExchangeRate);
  const value=String(Number((base/legRate).toFixed(2)));
  const cashAmount=cash?value:'0',bankAmount=cash?'0':value;
  return draft.cashAmount===cashAmount&&draft.bankAmount===bankAmount?draft:{...draft,cashAmount,bankAmount};
}

/**
 * نظام المطابقة الذكي: مطابقة اسم العميل، رقم/اسم الصنف، وطريقة الدفع/البنك مع قاعدة بيانات البرنامج
 */
export function autoMatchDraftEntities(
  draft: MultiItemDraftInvoice,
  parties: Party[],
  inventory: InventoryItem[],
  treasuries: TreasuryAccount[]
): MultiItemDraftInvoice {
  const updated: MultiItemDraftInvoice = { ...draft };
  const rawCustTrim = (draft.originalCustomerName || draft.customerName || '').trim();
  const rawCustNorm = normalizeArabicText(rawCustTrim);
  const importedFromExcel=Boolean(draft.rawRowCells?.length||draft.sourceDescription);
  updated.originalCustomerName=rawCustTrim;
  const availableCustomers=parties.filter(p=>p.type==='customer'||p.type==='both');
  const rankedCustomers=rankWorkNameCandidates(rawCustTrim,availableCustomers,4);
  updated.customerMatchCandidates=rankedCustomers.map(p=>({id:p.id,name:p.name,score:p.score}));

  const isGenericCash=['زبون','زبون عام','نقدي','عميل','كاشير','نقدا','زبون نقدي',
    'عميل نقدي','عميل كاشير نقدي','زبون كاشير','كاش','مشتري'].includes(rawCustNorm);

  if(isGenericCash){
    const defaultCash=availableCustomers.find(p=>p.code==='CUST-0001')||
      availableCustomers.find(p=>normalizeArabicText(p.name)==='زبون نقدي');
    updated.customerId=defaultCash?.id||'pt-cust-1';
    updated.customerName=defaultCash?.name||'زبون نقدي';
    updated.subCustomerId=undefined;
    updated.subCustomerName='';
    updated.matchedPartyStatus='exact';
  }else{
    const exactMatches=availableCustomers.filter(p=>
      normalizeArabicText(p.name)===rawCustNorm||
      Boolean(p.code&&normalizeArabicText(p.code)===rawCustNorm));
    const exact=exactMatches.length===1?exactMatches[0]:undefined;
    // An exact, unique registered surname (e.g. الشنطي -> عبد العزيز الشنطي)
    // is a provisional customer match, not proof for accounting posting.
    const surnameMatch=exact?undefined:uniqueCustomerSurnameMatch(rawCustTrim,availableCustomers);
    const confirmed=exact||confidentlyMatched(rankedCustomers)||
      singleRelevantNameMatch(rawCustTrim,rankedCustomers)||surnameMatch;
    if(confirmed){
      const matched=availableCustomers.find(p=>p.id===confirmed.id);
      const parent=matched?.isSubCustomer&&matched.parentPartyId
        ? availableCustomers.find(p=>p.id===matched.parentPartyId):undefined;
      const customer=parent||(matched?.isSubCustomer?undefined:matched);
      if(customer){
        updated.customerId=customer.id;
        updated.customerName=customer.name;
        updated.customerPhone=customer.phone||draft.customerPhone;
        updated.subCustomerId=matched?.isSubCustomer?matched.id:undefined;
        updated.subCustomerName=matched?.isSubCustomer?matched.name:'';
        updated.subCustomerPhone=matched?.isSubCustomer?matched.phone:undefined;
        updated.matchedPartyStatus=matched?.isSubCustomer?'sub':exact?'exact':'fuzzy';
      }
    }
    if(!updated.matchedPartyStatus){
      if(importedFromExcel){
        // Never silently book a named customer's Excel work against the cash
        // customer. Keep the raw name and ranked suggestions for review.
        updated.customerId=undefined;
        updated.customerName=rawCustTrim;
        updated.subCustomerId=undefined;
        updated.subCustomerName='';
        updated.matchedPartyStatus='none';
      }else{
        // Legacy daily-entry behavior is unchanged in this Excel-specific step.
        const cash=availableCustomers.find(p=>p.code==='CUST-0001');
        updated.customerId=cash?.id||'pt-cust-1';
        updated.customerName=cash?.name||'زبون نقدي';
        updated.subCustomerId=undefined;
        updated.subCustomerName='';
        updated.matchedPartyStatus='exact';
      }
    }
  }

  // 2. مطابقة الأصناف المخزنية والتقسيم الذكي للبنود المتعددة
  const expandedItems: DraftInvoiceItem[] = [];

  (updated.items || []).forEach(item => {
    if(item.parsedFromDescription){
      // An already separated work item must never be split again at newlines
      // or matched against the whole free-text row.
      const ranked=rankWorkNameCandidates(item.itemName,inventory,3);
      const confident=confidentlyMatched(ranked);
      const selected=confident||singleRelevantNameMatch(item.itemName,ranked);
      const catalog=selected?inventory.find(p=>p.id===selected.id):undefined;
      expandedItems.push({
        ...item,
        itemName:catalog?.name||item.itemName,
        itemCode:catalog?.code||item.itemCode,
        matchedInventoryId:catalog?.id,
        matchedInventoryName:catalog?.name,
        unit:catalog?.unit||item.unit,
        catalogCandidates:ranked.map(p=>({id:p.id,name:p.name,score:p.score})),
        // Catalog prices are suggestions, not evidence of the Excel sale price.
        // Never create a financial amount from a name similarity guess.
        unitPrice:item.unitPrice||0,
        totalAmount:item.totalAmount||0,
        parseWarnings:[
          ...(item.parseWarnings||[]),
          ...(!catalog&&!item.itemName?['الصنف غير محدد']:[]),
          ...(!catalog&&item.itemName&&!item.sourceText?.includes('مواصلات')
            ?['لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات']:[])
        ]
      });
      return;
    }
    const notesText = (item.notes || '').trim();
    
    // تقسيم ذكي إذا كانت الخانة تحتوي على أسطر متعددة من الإكسل
    const subLines = notesText
      .split(/[\r\n]+/)
      .map(s => s.trim())
      .filter(Boolean);

    if (subLines.length > 1) {
      // تفكيك الأسطر المتعددة الواردة بنفس الخلية إلى بنود مستقلة بالفاتورة
      subLines.forEach((subLine, subIdx) => {
        const itemNorm = normalizeArabicText(subLine);
        const matchedInv = inventory.find(i => {
          const iNorm = normalizeArabicText(i.name);
          return itemNorm && (iNorm === itemNorm || iNorm.includes(itemNorm) || itemNorm.includes(iNorm));
        });

        const isDim = matchedInv ? isSquareMeterUnit(matchedInv.unit, matchedInv.unitCalculationType) : false;
        const qVal = item.quantity > 0 ? item.quantity : 1;

        expandedItems.push({
          ...item,
          id: `${item.id}-sub-${subIdx}`,
          itemName: matchedInv ? matchedInv.name : '',
          itemCode: matchedInv ? matchedInv.code : '',
          matchedInventoryId: matchedInv?.id,
          matchedInventoryName: matchedInv?.name,
          unit: matchedInv?.unit,
          length: isDim ? (item.length || 1) : 1,
          width: isDim ? (item.width || 1) : 1,
          count: isDim ? (item.count || 1) : qVal,
          quantity: qVal,
          notes: subLine,
          unitPrice: matchedInv ? matchedInv.sellingPrice : (subIdx === 0 ? item.unitPrice : 0),
          totalAmount: matchedInv ? Number((matchedInv.sellingPrice * qVal).toFixed(2)) : (subIdx === 0 ? item.totalAmount : 0)
        });
      });
    } else {
      // بند واحد
      const itemNorm = normalizeArabicText(notesText);
      const matchedInv = inventory.find(i => {
        const iNorm = normalizeArabicText(i.name);
        return itemNorm && (iNorm === itemNorm || iNorm.includes(itemNorm) || itemNorm.includes(iNorm));
      });

      const qVal = item.quantity > 0 ? item.quantity : 1;
      const isDim = matchedInv
        ? isSquareMeterUnit(matchedInv.unit, matchedInv.unitCalculationType)
        : (item.unit ? isSquareMeterUnit(item.unit) : false);

      if (matchedInv) {
        expandedItems.push({
          ...item,
          itemName: matchedInv.name,
          itemCode: matchedInv.code,
          matchedInventoryId: matchedInv.id,
          matchedInventoryName: matchedInv.name,
          unit: matchedInv.unit,
          length: isDim ? (item.length || 1) : 1,
          width: isDim ? (item.width || 1) : 1,
          count: isDim ? (item.count || 1) : qVal,
          quantity: qVal,
          notes: notesText,
          unitPrice: item.unitPrice > 0 ? item.unitPrice : matchedInv.sellingPrice || item.unitPrice,
          totalAmount:
            item.totalAmount > 0
              ? item.totalAmount
              : Number((qVal * (matchedInv.sellingPrice || item.unitPrice)).toFixed(2))
        });
      } else {
        expandedItems.push({
          ...item,
          itemName: item.itemName || '',
          itemCode: item.itemCode || '',
          length: isDim ? (item.length || 1) : 1,
          width: isDim ? (item.width || 1) : 1,
          count: isDim ? (item.count || 1) : qVal,
          quantity: qVal,
          notes: notesText
        });
      }
    }
  });

  updated.items = expandedItems;

  // Never infer a bank from the customer or the invoice's description.
  const resolution = resolveExcelPaymentTreasury(updated, treasuries);
  Object.assign(updated, resolution);
  return syncExcelAutoPayment(updated);
}

/**
 * Safely re-check already-saved Excel drafts after customer/catalog data loads.
 * Resolve references only; NEVER alter entered prices, totals, quantities,
 * dimensions, manually selected item IDs, or the original Excel description.
 */
type ExcelMatchSuggestion={id:string;name:string;score:number};
function sameExcelSuggestions(
  a:ReadonlyArray<ExcelMatchSuggestion>|undefined,
  b:ReadonlyArray<ExcelMatchSuggestion>|undefined
):boolean{
  if((a?.length||0)!==(b?.length||0))return false;
  return (a||[]).every((x,i)=>x.id===b?.[i]?.id&&x.name===b?.[i]?.name&&x.score===b?.[i]?.score);
}
function sameExcelWarnings(a:ReadonlyArray<string>|undefined,b:ReadonlyArray<string>|undefined):boolean{
  return (a?.length||0)===(b?.length||0)&&
    (a||[]).every((w,i)=>w===b?.[i]);
}
export function refreshExistingExcelDraftMatches(
  draft:MultiItemDraftInvoice,parties:Party[],inventory:InventoryItem[]
):MultiItemDraftInvoice{
  if(!draft.sourceDescription||draft.isApproved)return draft;
  // Do not reinterpret a customer's manually edited name as the imported one.
  const rawName=(draft.originalCustomerName||draft.customerName||'').trim();
  const customerWasNotEdited=normalizeArabicText(draft.customerName)===normalizeArabicText(rawName);
  const isCustomerType=!draft.counterpartyType||draft.counterpartyType==='customer';
  const suggestedCustomer=isCustomerType
    ?autoMatchDraftEntities({...draft,items:[]},parties,[],[])
    :draft;
  const canApplyCustomer=isCustomerType&&!draft.customerId&&customerWasNotEdited&&
    Boolean(suggestedCustomer.customerId);
  let changed=false;
  const items=draft.items.map(item=>{
    // Manually linked catalog items are authoritative and cannot be remapped.
    if(item.matchedInventoryId)return item;
    const ranked=rankWorkNameCandidates(item.itemName,inventory,4);
    const confident=confidentlyMatched(ranked);
    const selected=confident||singleRelevantNameMatch(item.itemName,ranked);
    const catalog=selected?inventory.find(i=>i.id===selected.id):undefined;
    const candidates=ranked.map(p=>({id:p.id,name:p.name,score:p.score}));
    const warnings=catalog
      ?item.parseWarnings?.filter(w=>w!=='لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات')
      :item.parseWarnings;
    // Stable unchanged drafts are essential: entity hydrations should never
    // trigger a write loop or repeatedly rewrite offline financial records.
    if(item.itemName===(catalog?.name||item.itemName)&&
      item.itemCode===(catalog?.code||item.itemCode)&&
      item.unit===(catalog?.unit||item.unit)&&
      item.matchedInventoryId===catalog?.id&&
      item.matchedInventoryName===catalog?.name&&
      sameExcelSuggestions(item.catalogCandidates,candidates)&&
      sameExcelWarnings(item.parseWarnings,warnings))return item;
    changed=true;
    return {
      ...item,
      itemName:catalog?.name||item.itemName,
      itemCode:catalog?.code||item.itemCode,
      unit:catalog?.unit||item.unit,
      matchedInventoryId:catalog?.id,
      matchedInventoryName:catalog?.name,
      catalogCandidates:candidates,
      parseWarnings:warnings
    };
  });
  const newCustomer=canApplyCustomer?{
    customerId:suggestedCustomer.customerId,
    customerName:suggestedCustomer.customerName,
    customerPhone:suggestedCustomer.customerPhone,
    subCustomerId:suggestedCustomer.subCustomerId,
    subCustomerName:suggestedCustomer.subCustomerName,
    subCustomerPhone:suggestedCustomer.subCustomerPhone,
    originalCustomerName:suggestedCustomer.originalCustomerName,
    matchedPartyStatus:suggestedCustomer.matchedPartyStatus
  }:{};
  if(canApplyCustomer)changed=true;
  const suggestions=customerWasNotEdited?suggestedCustomer.customerMatchCandidates:undefined;
  const updateSuggestions=isCustomerType&&customerWasNotEdited&&
    !sameExcelSuggestions(draft.customerMatchCandidates,suggestions);
  if(updateSuggestions)changed=true;
  if(!changed)return draft;
  return {
    ...draft,
    ...newCustomer,
    ...(updateSuggestions?{customerMatchCandidates:suggestions}:{}),
    items
  };
}

/** True only for values the catalog is permitted to price automatically.
 * Historical/Excel-provided and manually edited prices are never overwritten. */
export function isCatalogPricedDraftItem(item:DraftInvoiceItem):boolean{
  const origin=item.priceOrigin||(Number(item.unitPrice)>0?'excel':'catalog');
  return origin==='catalog';
}

/** Reuse the very same customer special-price resolver used by POS.
 * A zero-price Excel import means an unspecified price, not an agreement
 * to invoice at zero. No invoice/ledger operation occurs here. */
export function priceExcelDraftFromCatalog(
  draft:MultiItemDraftInvoice,
  inventory:ReadonlyArray<InventoryItem>,
  resolvePrice:(item:InventoryItem,customerId?:string)=>number
):MultiItemDraftInvoice{
  if(draft.isApproved)return draft;
  // A draft with complex tax/charges/line discounts is priced in the native
  // POS calculator only, to avoid replacing its exact visible total with an
  // incomplete simplified formula during background catalog hydration.
  if(Number(draft.additionalCharges||0)!==0||
    (draft.taxEnabled&&Number(draft.taxRate||0)>0)||
    draft.items.some(it=>Number(it.discount||0)!==0||Number(it.tax||0)!==0))
    return syncExcelAutoPayment(draft);
  let changed=false;
  const customerId=(!draft.counterpartyType||draft.counterpartyType==='customer')
    ?draft.customerId:undefined;
  const items=draft.items.map(item=>{
    if(!isCatalogPricedDraftItem(item))return item;
    const catalog=inventory.find(i=>i.id===item.matchedInventoryId)||
      inventory.find(i=>Boolean(item.itemCode)&&i.code===item.itemCode);
    if(!catalog)return item;
    const price=Number(resolvePrice(catalog,customerId));
    if(!Number.isFinite(price)||price<0)return item;
    const total=Number((Number(item.quantity||0)*price).toFixed(2));
    if(item.unitPrice===price&&item.totalAmount===total&&
      item.priceOrigin==='catalog')return item;
    changed=true;
    return {...item,unitPrice:price,totalAmount:total,priceOrigin:'catalog' as const};
  });
  if(!changed)return syncExcelAutoPayment(draft);
  const subtotal=items.reduce((sum,it)=>sum+(Number(it.totalAmount)||0),0);
  const discount=Number(draft.discount)||0;
  const discountAmount=draft.discountType==='percent'
    ?subtotal*discount/100:Math.min(subtotal,discount);
  return syncExcelAutoPayment({...draft,items,totalAmount:Math.max(0,
    Number((subtotal-discountAmount).toFixed(2)))});
}

/** Re-check saved drafts automatically as the accounting catalog hydrates. */
export function refreshExcelDraftQueueMatches(
  drafts:ReadonlyArray<MultiItemDraftInvoice>,parties:Party[],inventory:InventoryItem[]
):MultiItemDraftInvoice[]{
  let changed=false;
  const next=drafts.map(draft=>{
    const updated=refreshExistingExcelDraftMatches(draft,parties,inventory);
    if(updated!==draft)changed=true;
    return updated;
  });
  return changed?next:drafts as MultiItemDraftInvoice[];
}

/**
 * تحويل صفوف الإكسل الفردية إلى فواتير متعددة البنود مع خيار التجميع ومطابقة الكيانات
 */
export function convertSingleRowsToMultiDrafts(
  rows: SheetInvoiceRow[],
  groupByCustomer = false,
  parties: Party[] = [],
  inventory: InventoryItem[] = [],
  treasuries: TreasuryAccount[] = []
): MultiItemDraftInvoice[] {
  if (!rows || rows.length === 0) return [];

  let results: MultiItemDraftInvoice[] = [];

  const rowItems=(r:SheetInvoiceRow):DraftInvoiceItem[]=>{
    const extracted=r.sourceDescription?splitWorkDescription(r.sourceDescription):[];
    if(extracted.length===0)return [{
      id:`item-${r.id}`,itemName:r.itemName,itemCode:r.itemCode,
      length:r.length,width:r.width,count:r.count,quantity:r.quantity,
      unitPrice:r.unitPrice,totalAmount:r.totalAmount,notes:r.notes,rawCells:r.rawCells
    }];
    return extracted.map((part,idx)=>{
      // The row total belongs to the single item only when the whole row
      // contains exactly one work item. Multi-item totals remain unallocated.
      const singlePrice=extracted.length===1&&r.totalAmount>0&&!part.totalAmount;
      const amount=singlePrice?r.totalAmount:part.totalAmount||0;
      const qty=part.quantity>0?part.quantity:1;
      return {
        id:`item-${r.id}-part-${idx}`,
        itemName:part.itemName,itemCode:'',
        count:part.count,quantity:qty,length:part.length,width:part.width,
        unitPrice:singlePrice?Number((amount/qty).toFixed(4)):part.unitPrice||0,
        totalAmount:amount,notes:part.sourceText,rawCells:r.rawCells,
        sourceText:part.sourceText,parsedFromDescription:true,
        inheritedFromPrior:part.inheritedName,
        parseWarnings:[
          ...part.warnings,
          ...(singlePrice?['السعر محسوب من إجمالي الصف الوحيد؛ راجعه قبل الاعتماد']:[])
        ]
      };
    });
  };
  const rowTotal=(r:SheetInvoiceRow,items:DraftInvoiceItem[])=>r.sourceDescription
    ? Number(items.reduce((sum,it)=>sum+(Number(it.totalAmount)||0),0).toFixed(2))
    : r.totalAmount;

  if (!groupByCustomer) {
    results = rows.map((r, idx) => ({
      id: r.id || `mdraft-${Date.now()}-${idx}`,
      date: r.date,
      customerName: r.customerName,
      paymentMethod: r.paymentMethod,
      notes: r.invoiceNotes,
      paymentNotes: r.paymentNotes,
      paymentTreasury: r.paymentTreasury,
      sourcePaymentMethod: r.sourcePaymentMethod,
      sourceDescription:r.sourceDescription,
      sourceTotalAmount:r.sourceDescription?r.totalAmount:undefined,
      totalAmount: rowTotal(r,rowItems(r)),
      selected: r.selected !== false,
      isApproved: false,
      rawRowIndices: r.rawRowIndex !== undefined ? [r.rawRowIndex] : [idx],
      rawHeaders: r.rawHeaders,
      rawRowCells: r.rawCells ? [r.rawCells] : undefined,
      items: rowItems(r)
    }));
  } else {
    // Group by customerName + date + paymentMethod
    const groups = new Map<string, MultiItemDraftInvoice>();

    rows.forEach((r, idx) => {
      const rowDate = parseAnyDate(r.date);
      const key = `${(r.customerName || '').trim().toLowerCase()}_${rowDate}_${r.paymentMethod}_${normalizeArabicText(r.paymentTreasury||r.sourcePaymentMethod||r.paymentNotes||'')}`;
      const parsedItems=rowItems(r);
      const parsedTotal=rowTotal(r,parsedItems);

      if (!groups.has(key)) {
        groups.set(key, {
          id: `mdraft-group-${Date.now()}-${idx}`,
          date: rowDate,
          customerName: r.customerName,
          paymentMethod: r.paymentMethod,
          notes: r.invoiceNotes,
          paymentNotes: r.paymentNotes,
          paymentTreasury: r.paymentTreasury,
          sourcePaymentMethod: r.sourcePaymentMethod,
          totalAmount: parsedTotal,
          sourceTotalAmount:r.sourceDescription?r.totalAmount:undefined,
          sourceDescription:r.sourceDescription,
          selected: true,
          isApproved: false,
          rawRowIndices: r.rawRowIndex !== undefined ? [r.rawRowIndex] : [idx],
          rawHeaders: r.rawHeaders,
          rawRowCells: r.rawCells ? [r.rawCells] : [],
          items: parsedItems
        });
      } else {
        const existing = groups.get(key)!;
        existing.items.push(...parsedItems);
        existing.totalAmount = Number((existing.totalAmount + parsedTotal).toFixed(2));
        if(r.sourceDescription)existing.sourceTotalAmount=Number(((existing.sourceTotalAmount||0)+r.totalAmount).toFixed(2));
        if (r.rawRowIndex !== undefined) {
          existing.rawRowIndices = existing.rawRowIndices || [];
          existing.rawRowIndices.push(r.rawRowIndex);
        }
        if (r.rawCells && existing.rawRowCells) {
          existing.rawRowCells.push(r.rawCells);
        }
        if (r.invoiceNotes && !existing.notes?.includes(r.invoiceNotes)) {
          existing.notes = existing.notes ? `${existing.notes} | ${r.invoiceNotes}` : r.invoiceNotes;
        }
        if (r.paymentNotes && !existing.paymentNotes?.includes(r.paymentNotes)) {
          existing.paymentNotes = existing.paymentNotes ? `${existing.paymentNotes} | ${r.paymentNotes}` : r.paymentNotes;
        }
      }
    });

    results = Array.from(groups.values());
  }

  // Apply automatic matching if context entities provided
  if (parties.length > 0 || inventory.length > 0 || treasuries.length > 0) {
    results = results.map(d => autoMatchDraftEntities(d, parties, inventory, treasuries));
  } else {
    results = results.map(d=>syncExcelAutoPayment({...d,...resolveExcelPaymentTreasury(d,treasuries)}));
  }

  return results;
}

/**
 * تحويل مسودة فاتورة مفردة إلى كائن Invoice رسمي جاهز للاعتماد
 */
export function convertDraftRowToInvoice(
  draft: SheetInvoiceRow,
  nextInvoiceNumber: string,
  parties: { id: string; name: string; phone?: string }[],
  inventory: { id: string; name: string; code: string; sellingPrice: number }[],
  currentUserId?: string,
  currentUserName?: string
): Invoice {
  // Try matching customer with existing parties
  const custName = (draft.customerName || '').trim().toLowerCase();
  const itmName = (draft.itemName || '').trim().toLowerCase();
  const matchedParty = parties.find(
    p => (p.name || '').trim().toLowerCase() === custName
  );

  // Try matching item with inventory
  const matchedItem = inventory.find(
    i => (draft.itemCode && i.code?.toLowerCase() === draft.itemCode.toLowerCase()) ||
         (i.name || '').trim().toLowerCase() === itmName ||
         (i.code || '').trim().toLowerCase() === itmName
  );

  const itemQty = draft.quantity > 0 ? draft.quantity : 1;
  const itemPrice = draft.unitPrice >= 0 ? draft.unitPrice : 0;
  const itemTotal = draft.totalAmount >= 0 ? draft.totalAmount : Number((itemQty * itemPrice).toFixed(2));

  const invoiceItem: InvoiceItem = {
    itemId: matchedItem?.id || `item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    itemCode: matchedItem?.code || draft.itemCode || 'CUSTOM',
    itemName: draft.itemName,
    quantity: itemQty,
    unitPrice: itemPrice,
    discount: 0,
    tax: 0,
    taxRate: 0,
    total: itemTotal,
    length: draft.length,
    width: draft.width,
    count: draft.count,
    notes: draft.notes
  };

  const isCredit = draft.paymentMethod === 'credit';
  const paidAmount = isCredit ? 0 : itemTotal;
  const remainingAmount = isCredit ? itemTotal : 0;

  return {
    id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    invoiceNumber: nextInvoiceNumber,
    date: draft.date || new Date().toISOString().split('T')[0],
    customerId: matchedParty?.id || (draft.customerName !== 'عميل كاشير نقدي' ? `cust-${Date.now()}` : undefined),
    customerName: draft.customerName || 'عميل كاشير نقدي',
    customerPhone: matchedParty?.phone,
    type: 'pos',
    items: [invoiceItem],
    subtotal: itemTotal,
    discountTotal: 0,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: itemTotal,
    paidAmount,
    remainingAmount,
    paymentMethod: draft.paymentMethod || 'cash',
    notes: draft.invoiceNotes,
    paymentNotes: draft.paymentNotes,
    status: isCredit ? 'unpaid' : 'paid',
    paymentStatus: isCredit ? 'unpaid' : draft.paymentMethod === 'bank_transfer' ? 'paid_bank' : 'paid_cash',
    workflowStatus: 'new',
    userId: currentUserId,
    userName: currentUserName || 'مدير النظام'
  };
}

/**
 * تحويل مسودة فاتورة متعددة البنود إلى فاتورة رسمية معتمدة
 */
export function convertMultiDraftToInvoice(
  draft: MultiItemDraftInvoice,
  nextInvoiceNumber: string,
  parties: { id: string; name: string; phone?: string }[],
  inventory: { id: string; name: string; code: string; sellingPrice: number }[],
  currentUserId?: string,
  currentUserName?: string
): Invoice {
  const custName = (draft.customerName || '').trim().toLowerCase();
  const matchedParty = parties.find(
    p => (p.name || '').trim().toLowerCase() === custName
  );

  const invoiceItems: InvoiceItem[] = draft.items.map((it, idx) => {
    const curItmName = (it.itemName || '').trim().toLowerCase();
    const matchedItem = inventory.find(
      i => (it.itemCode && i.code?.toLowerCase() === it.itemCode.toLowerCase()) ||
           (i.name || '').trim().toLowerCase() === curItmName ||
           (i.code || '').trim().toLowerCase() === curItmName
    );

    const itemQty = it.quantity > 0 ? it.quantity : 1;
    const itemPrice = it.unitPrice >= 0 ? it.unitPrice : 0;
    const itemTotal = it.totalAmount >= 0 ? it.totalAmount : Number((itemQty * itemPrice).toFixed(2));

    return {
      itemId: matchedItem?.id || `item-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      itemCode: matchedItem?.code || it.itemCode || 'CUSTOM',
      itemName: it.itemName,
      quantity: itemQty,
      unitPrice: itemPrice,
      discount: 0,
      tax: 0,
      taxRate: 0,
      total: itemTotal,
      length: it.length,
      width: it.width,
      count: it.count,
      notes: it.notes,
      imageThumbnail: it.imageThumbnail || ''
    };
  });

  const subtotal = invoiceItems.reduce((sum, item) => sum + item.total, 0);
  
  // Discount Calculation
  let discountVal = 0;
  if (draft.discount && draft.discount > 0) {
    if (draft.discountType === 'percent') {
      discountVal = Number(((subtotal * draft.discount) / 100).toFixed(2));
    } else {
      discountVal = Number(Math.min(subtotal, draft.discount).toFixed(2));
    }
  }

  const netTotal = Math.max(0, Number((subtotal - discountVal).toFixed(2)));

  // Cash & Bank Payments in Base Currency (ILS)
  const cRate = draft.cashExchangeRate && draft.cashExchangeRate > 0 ? draft.cashExchangeRate : 1.0;
  const bRate = draft.bankExchangeRate && draft.bankExchangeRate > 0 ? draft.bankExchangeRate : 1.0;
  const rawCashNum = parseFloat(draft.cashAmount || '') || 0;
  const rawBankNum = parseFloat(draft.bankAmount || '') || 0;
  
  let cashPaidBase = Number((rawCashNum * cRate).toFixed(2));
  let bankPaidBase = Number((rawBankNum * bRate).toFixed(2));

  // Default if user didn't enter specific payment amounts
  if (cashPaidBase === 0 && bankPaidBase === 0) {
    if (draft.paymentMethod === 'cash') {
      cashPaidBase = netTotal;
    } else if (draft.paymentMethod === 'bank_transfer') {
      bankPaidBase = netTotal;
    }
  }

  const totalPaid = Number((cashPaidBase + bankPaidBase).toFixed(2));
  const remainingAmount = Math.max(0, Number((netTotal - totalPaid).toFixed(2)));
  const isFullyPaid = remainingAmount <= 0.001;
  const isCredit = draft.paymentMethod === 'credit' || (!isFullyPaid && totalPaid === 0);

  let paymentMethod: PaymentMethod = draft.paymentMethod || 'cash';
  if (cashPaidBase > 0 && bankPaidBase > 0) {
    paymentMethod = 'cash';
  } else if (bankPaidBase > 0 && cashPaidBase === 0) {
    paymentMethod = 'bank_transfer';
  } else if (isCredit && totalPaid === 0) {
    paymentMethod = 'credit';
  }

  let paymentStatus: Invoice['paymentStatus'] = 'paid_cash';
  if (isFullyPaid) {
    paymentStatus = bankPaidBase > 0 && cashPaidBase === 0 ? 'paid_bank' : 'paid_cash';
  } else if (totalPaid > 0) {
    paymentStatus = bankPaidBase > 0 && cashPaidBase === 0 ? 'partially_paid_bank' : 'partially_paid_cash';
  } else {
    paymentStatus = 'unpaid';
  }

  return {
    id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    invoiceNumber: nextInvoiceNumber,
    date: draft.date || new Date().toISOString().split('T')[0],
    customerId: matchedParty?.id || (draft.customerName !== 'عميل كاشير نقدي' ? `cust-${Date.now()}` : undefined),
    customerName: draft.customerName || 'عميل كاشير نقدي',
    customerPhone: matchedParty?.phone || draft.customerPhone,
    subCustomerId: draft.subCustomerId,
    subCustomerName: draft.subCustomerName,
    subCustomerPhone: draft.subCustomerPhone,
    type: 'pos',
    items: invoiceItems,
    subtotal,
    discountTotal: discountVal,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: netTotal,
    paidAmount: totalPaid,
    remainingAmount,
    cashPaidAmount: cashPaidBase,
    bankPaidAmount: bankPaidBase,
    cashTreasuryCode: draft.cashTreasuryCode,
    bankTreasuryCode: draft.bankTreasuryCode,
    currency: draft.currency || 'ILS',
    currencySymbol: draft.currencySymbol || '₪',
    exchangeRate: draft.exchangeRate || 1.0,
    paymentMethod,
    notes: draft.notes,
    paymentNotes: draft.paymentNotes,
    status: isFullyPaid ? 'paid' : totalPaid > 0 ? 'partial' : 'unpaid',
    paymentStatus,
    workflowStatus: 'new',
    userId: currentUserId,
    userName: currentUserName || 'مدير النظام'
  };
}
