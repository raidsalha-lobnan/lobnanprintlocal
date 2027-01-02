import {parseRawTableToDraftRows, type SheetInvoiceRow} from './liveSheetService';

/** Only a presentation/clipboard adapter. This module never posts accounting entries. */
export const GRID_FIELDS = [
  {value:'ignore', label:'— غير مستخدم —', header:''},
  {value:'date', label:'التاريخ', header:'تاريخ'},
  {value:'customer', label:'العميل', header:'اسم العميل'},
  {value:'item', label:'البيان / الصنف', header:'البيان'},
  {value:'totalAmount', label:'إجمالي المبلغ', header:'المبلغ'},
  {value:'notes', label:'ملاحظات الدفع', header:'ملاحظات الدفع'},
  {value:'invoiceNotes', label:'ملاحظات الفاتورة', header:'ملاحظات الفاتورة'},
  {value:'paymentTreasury', label:'صندوق الدفع', header:'صندوق الدفع'},
  {value:'paymentMethod', label:'طريقة الدفع', header:'طريقة الدفع'},
  {value:'unitPrice', label:'سعر الوحدة', header:'سعر'},
  {value:'quantity', label:'الكمية', header:'كمية'},
  {value:'count', label:'العدد', header:'عدد'},
  {value:'length', label:'الطول', header:'طول'},
  {value:'width', label:'العرض', header:'عرض'}
] as const;

export type GridField = typeof GRID_FIELDS[number]['value'];
export type GridFieldMapping = Record<number, GridField>;
export type GridCellValues = Record<string,string>;
export const GRID_MAX_ROWS = 5000;
export const GRID_MAX_COLS = 60;

const valueAt=(matrix:ReadonlyArray<ReadonlyArray<string>>,row:number,col:number)=>
  String(matrix[row]?.[col]??'').trim();
const nonempty=(v:unknown)=>String(v??'').trim().length>0;
const datePattern=/^(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4}|\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2})$/;

/** Return the same physical grid coordinates, including empty leading columns. */
export function gridMatrixFromCells(cells:GridCellValues):string[][]{
  const keys=Object.keys(cells).filter(key=>nonempty(cells[key]));
  if(!keys.length)return [];
  const coords=keys.map(key=>key.split(':').map(Number));
  if(coords.some(([r,c])=>!Number.isSafeInteger(r)||!Number.isSafeInteger(c)||
     r<0||c<0||r>=GRID_MAX_ROWS||c>=GRID_MAX_COLS))
    throw Error('نطاق الخلايا خارج الحد المسموح.');
  const rowCount=Math.max(...coords.map(p=>p[0]))+1;
  const colCount=Math.max(...coords.map(p=>p[1]))+1;
  return Array.from({length:rowCount},(_,r)=>
    Array.from({length:colCount},(_,c)=>String(cells[r+':'+c]??''))
  );
}

/** An optional first row of labels is never treated as a financial transaction. */
function headerRole(v:string):GridField{
  const s=String(v||'').toLowerCase().trim().replace(/[\s_\-]+/g,'');
  if(!s)return 'ignore';
  if(/تاريخ|^date$|^dt$/.test(s))return 'date';
  if(/عميل|زبون|customer|client|اسمالمشتري/.test(s))return 'customer';
  if(/صنف|بيان|تفصيل|شرح|وصف|description|^item$|^product$/.test(s))return 'item';
  if(/اجمالي|إجمالي|مبلغ|صافي|total|amount/.test(s))return 'totalAmount';
  if(/صندوقالدفع|صندوقالتحصيل|^treasury$|paymenttreasury|cashbox/.test(s))return 'paymentTreasury';
  if(/ملاحظ.*فاتور|invoicenotes?|invoiceremarks/.test(s))return 'invoiceNotes';
  if(/ملاحظ|notes?|remarks/.test(s))return 'notes';
  if(/طريقةالدفع|payment|نوعالدفع/.test(s))return 'paymentMethod';
  if(/سعر|price/.test(s))return 'unitPrice';
  if(/كمية|مساحة|quantity/.test(s))return 'quantity';
  if(/عدد|تكرار|count/.test(s))return 'count';
  if(/طول|length/.test(s))return 'length';
  if(/عرض|width/.test(s))return 'width';
  return 'ignore';
}

export function suggestGridFieldMapping(matrix:string[][]):{
  roles:GridFieldMapping; firstRowHasHeaders:boolean
}{
  const populated=matrix.filter(row=>row.some(nonempty));
  if(!populated.length)return {roles:{},firstRowHasHeaders:false};
  const first=populated[0];
  const headerRoles=first.map(headerRole);
  const headerLabels=headerRoles.filter(r=>r!=='ignore');
  const explicitHeaders=populated.length>=2&&headerLabels.length>=2&&
    (headerLabels.includes('customer')||headerLabels.includes('item'));
  if(explicitHeaders){
    const roles:GridFieldMapping={};
    headerRoles.forEach((role,c)=>{
      if(role!=='ignore'&&!Object.values(roles).includes(role))roles[c]=role;
    });
    return {roles,firstRowHasHeaders:true};
  }
  const roles:GridFieldMapping={};
  const width=Math.max(...matrix.map(r=>r.length));
  const samples=Array.from({length:width},(_,c)=>populated.slice(0,6)
    .map(row=>String(row[c]??'').trim()).filter(Boolean));
  const dateCol=samples.findIndex(values=>values.length>0&&
    values.filter(v=>datePattern.test(v)).length>=Math.ceil(values.length*0.6));
  if(dateCol>=0)roles[dateCol]='date';

  // Suggest descriptions, not financial amounts: amounts must be mapped explicitly.
  let descCol=-1,descScore=0;
  samples.forEach((values,c)=>{
    if(c===dateCol||values.length===0)return;
    const score=values.reduce((sum,v)=>sum+Math.min(v.length,110),0)/values.length;
    if(score>descScore&&score>=14){descCol=c;descScore=score;}
  });
  if(descCol>=0)roles[descCol]='item';

  // Prefer a human-name column to the right of the work description.
  const candidates=samples.map((values,c)=>{
    if(c===dateCol||c===descCol||values.length===0)return null;
    const names=values.filter(v=>v.length>=4&&v.length<=45&&
      !/\d/.test(v)&&/^[\p{L}\s.'-]+$/u.test(v)&&v.trim().split(/\s+/).length>=2);
    if(names.length<Math.ceil(values.length*0.65))return null;
    return {col:c,score:names.length/values.length};
  }).filter((v):v is {col:number;score:number}=>Boolean(v));
  candidates.sort((a,b)=>b.score-a.score||b.col-a.col);
  if(candidates[0])roles[candidates[0].col]='customer';
  return {roles,firstRowHasHeaders:false};
}

export function prepareClipboardGridRows(
  matrix:string[][],roles:GridFieldMapping,firstRowHasHeaders:boolean
):SheetInvoiceRow[]{
  if(!matrix.length)return [];
  const entries=Object.entries(roles).filter(([,role])=>role!=='ignore');
  const used=new Set<string>();
  for(const [key,role] of entries){
    const c=Number(key);
    if(!Number.isSafeInteger(c)||c<0||c>=GRID_MAX_COLS||used.has(role))
      throw Error('هناك أكثر من عمود للحقل نفسه، أو عمود غير صالح. راجع مطابقة الأعمدة.');
    used.add(role);
  }
  if(!used.has('customer')||!used.has('item'))
    throw Error('اختر عمود العميل وعمود البيان / الصنف من قوائم المطابقة أعلى الخلايا ثم أعد التحويل.');
  const colFor=(role:GridField)=>entries.find(([,r])=>r===role)?.[0];
  const customerCol=Number(colFor('customer'));
  const itemCol=Number(colFor('item'));
  const firstDataRow=firstRowHasHeaders?1:0;
  const data=matrix.slice(firstDataRow);
  const badRows:number[]=[];
  let count=0;
  data.forEach((row,i)=>{
    if(!row.some(nonempty))return;
    count++;
    if(!nonempty(row[customerCol])||!nonempty(row[itemCol]))badRows.push(firstDataRow+i+1);
  });
  if(!count)throw Error('لا توجد صفوف بيانات لتحويلها إلى مسودات.');
  if(badRows.length)
    throw Error('يلزم اسم عميل وبيان لكل سطر. راجع أسطر الورقة: '+
      badRows.slice(0,8).join('، ')+(badRows.length>8?'…':''));
  const columns=Math.max(matrix.reduce((n,row)=>Math.max(n,row.length),0),
    ...entries.map(([c])=>Number(c)+1));
  const headers=Array.from({length:columns},(_,c)=>{
    const role=roles[c]||'ignore';
    return GRID_FIELDS.find(v=>v.value===role)?.header||'';
  });
  const raw=parseRawTableToDraftRows([headers,...data]);
  if(raw.length!==count)
    throw Error('لم تتطابق أسطر المسودات مع صفوف الورقة. لم يتم حفظ أي سجل.');
  // Synthetic header occupies row zero, but is not a user cell in data-only mode.
  return raw.map(row=>({
    ...row,
    rawRowIndex:Math.max(0,(row.rawRowIndex??1)-(firstRowHasHeaders?0:1))
  }));
}

/**
 * Import just the selected physical Excel row without shifting its row number.
 * Empty/unselected rows remain gaps, so receipt keys still refer to the
 * original source row; this never posts an invoice or accounting entry.
 */
export function prepareSelectedClipboardGridRow(
  matrix:string[][],roles:GridFieldMapping,firstRowHasHeaders:boolean,rowIndex:number
):SheetInvoiceRow[]{
  if(!Number.isSafeInteger(rowIndex)||rowIndex<0||rowIndex>=matrix.length)
    throw Error('حدد سطراً يحتوي على بيانات ثم أعد التحويل.');
  if(firstRowHasHeaders&&rowIndex===0)
    throw Error('الصف الأول محدد كعناوين أعمدة؛ اختر صف بيانات آخر.');
  if(!matrix[rowIndex]?.some(nonempty))
    throw Error('السطر المحدد فارغ؛ اضغط على خلية من السطر الذي تريد تحويله.');
  const scoped=matrix.map((row,index)=>
    index===rowIndex||(firstRowHasHeaders&&index===0)?row:[]
  );
  const rows=prepareClipboardGridRows(scoped,roles,firstRowHasHeaders);
  if(rows.length!==1||rows[0].rawRowIndex!==rowIndex)
    throw Error('تعذّر مطابقة رقم السطر المحدد. لم تُحفظ أي مسودة.');
  return rows;
}
