/**
 * Physical A4 pages for customer/supplier statements.
 * Each document's movement is booked once, even if invoice items span pages.
 * The same source is injected verbatim into the server's PDF print runtime.
 */
export async function paginatePartyStatementPrint(root: HTMLElement): Promise<number> {
  // Landscape pages have a different physical height. Always paginate after
  // the chosen A4 orientation is applied to the measured source document.
  const paperHeightMm=root.dataset.reportOrientation==='landscape'?210:297;
  // This function is also serialized into the standalone print runtime.
  const pageLimit=(page:HTMLElement)=>{
    const css=root.ownerDocument.defaultView!.getComputedStyle(page);
    return (paperHeightMm-.4)*96/25.4-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
  };
  const doc=root.ownerDocument;
  const table=root.querySelector<HTMLTableElement>('table.report-table[data-statement-opening-balance]');
  if(!table)return 0;
  if(root.dataset.statementPaginated==='true')
    return root.querySelectorAll('.statement-printed-page').length;
  await Promise.race([doc.fonts.ready,new Promise<void>(resolve=>setTimeout(resolve,10000))]);
  await Promise.all(Array.from(root.querySelectorAll('img')).map(async img=>{
    if(!img.complete||!img.naturalWidth)
      await Promise.race([img.decode().catch(()=>{}),new Promise<void>(resolve=>setTimeout(resolve,9000))]);
  }));
  const originalParent=table.parentElement;
  const section=originalParent?.parentElement;
  if(!originalParent||!section)throw Error('STATEMENT_PRINT_STRUCTURE_INVALID');
  const rootChildren=Array.from(root.children) as HTMLElement[];
  const idx=rootChildren.indexOf(section);
  if(idx<0)throw Error('STATEMENT_PRINT_BODY_NOT_FOUND');
  const before=rootChildren.slice(0,idx).map(e=>e.cloneNode(true) as HTMLElement);
  const after=[
    ...Array.from(section.children).filter(e=>e!==originalParent),
    ...rootChildren.slice(idx+1)
  ].map(e=>e.cloneNode(true) as HTMLElement);
  const titleRowSelector='tr[data-statement-transaction]';
  const itemRowSelector='table[data-statement-item-subtable] > tbody > tr[data-statement-item]';
  const normalBody=Array.from(table.tBodies).find(t=>!t.classList.contains('statement-final-summary'));
  const summaryBody=Array.from(table.tBodies).find(t=>t.classList.contains('statement-final-summary'));
  if(!normalBody||!table.tHead)throw Error('STATEMENT_PRINT_TABLE_INVALID');
  const openingRow=normalBody.querySelector<HTMLTableRowElement>('tr[data-statement-opening-row]');
  const transactionRows=Array.from(normalBody.children).filter(x=>x.tagName==='TR') as HTMLTableRowElement[];
  const openingBalance=Number(table.dataset.statementOpeningBalance);
  if(!Number.isFinite(openingBalance))throw Error('STATEMENT_PRINT_OPENING_INVALID');

  type Group={rows:HTMLTableRowElement[];debit:number;credit:number;balance:number;
    itemCount:number;detailRowIndex:number};
  const groups:Group[]=[];
  let current:Group|undefined;
  for(const tr of transactionRows){
    if(tr===openingRow)continue;
    if(tr.matches(titleRowSelector)){
      const debit=Number(tr.dataset.statementDebit);
      const credit=Number(tr.dataset.statementCredit);
      const balance=Number(tr.dataset.statementBalance);
      if(![debit,credit,balance].every(Number.isFinite))throw Error('STATEMENT_PRINT_AMOUNTS_INVALID');
      current={rows:[tr],debit,credit,balance,itemCount:0,detailRowIndex:-1};
      groups.push(current);
    }else if(current){
      current.rows.push(tr);
    }else{
      // A zero-transaction placeholder is printable, with no ledger movement.
      current={rows:[tr],debit:0,credit:0,balance:openingBalance,
        itemCount:0,detailRowIndex:-1};
      groups.push(current);
    }
  }
  for(const g of groups){
    const type=g.rows[0]?.dataset.statementDocumentType;
    if(type!=='invoice'&&type!=='purchase')continue;
    const index=g.rows.findIndex(row=>row.hasAttribute('data-statement-items-detail-row'));
    if(index<0)continue;
    const n=g.rows[index].querySelectorAll(itemRowSelector).length;
    if(n>0){g.detailRowIndex=index;g.itemCount=n;}
  }

  const sourceClass=originalParent.className;
  root.replaceChildren();
  root.classList.add('statement-paged-print');
  type Page={page:HTMLElement;body:HTMLElement;table:HTMLTableElement;wrap:HTMLElement;
    debit:number;credit:number;balance:number;hasTransaction:boolean};
  const pages:Page[]=[];

  const hasRoom=(p:Page)=>{
    const maxHeight=pageLimit(p.page);
    return p.body.getBoundingClientRect().height<=maxHeight+0.5;
  };
  // Closing-only sheets must not inherit a table heading when no ledger
  // movement or invoice continuation is printed underneath it.
  const newPage=(withTransactionTable=true)=>{
    const page=doc.createElement('section');
    page.className='statement-printed-page'+(pages.length===0?' statement-first-page':' statement-follow-page');
    page.setAttribute('dir','rtl');
    const body=doc.createElement('div');
    body.className='statement-printed-content';
    page.appendChild(body);
    const footer=doc.createElement('div');
    footer.className='statement-page-footer';
    footer.setAttribute('dir','rtl');
    page.appendChild(footer);
    root.appendChild(page);
    if(pages.length===0)for(const e of before)body.appendChild(e.cloneNode(true));
    const wrap=doc.createElement('div');
    wrap.className=sourceClass;
    wrap.classList.add('statement-page-table-wrap');
    const copy=table.cloneNode(false) as HTMLTableElement;
    copy.appendChild(table.tHead!.cloneNode(true));
    copy.appendChild(doc.createElement('tbody'));
    wrap.appendChild(copy);
    if(withTransactionTable)body.appendChild(wrap);
    const p:Page={page,body,table:copy,wrap,debit:0,credit:0,
      balance:pages.length===0?openingBalance:pages.at(-1)!.balance,
      hasTransaction:false};
    pages.push(p);
    return p;
  };
  const plainBody=(group:Group)=>{
    const body=doc.createElement('tbody');
    body.className='statement-page-transaction';
    for(const tr of group.rows)body.appendChild(tr.cloneNode(true));
    return body;
  };
  /** A split part includes its invoice heading, the subtable header and >=1 real
   * item. Notes are displayed on the first part only; original item indices
   * remain unchanged. The six-field financial strip is on the final part only.
   */
  const invoicePart=(group:Group,start:number,end:number)=>{
    if(!(group.itemCount>0&&start>=0&&end>start&&end<=group.itemCount))
      throw Error('STATEMENT_PRINT_INVALID_ITEM_SPAN');
    const body=doc.createElement('tbody');
    body.className='statement-page-transaction statement-page-invoice-part';
    body.dataset.statementInvoicePart=(start===0?'first':'continued');
    for(const [rowIndex,original] of group.rows.entries()){
      if(start>0&&rowIndex!==0&&rowIndex!==group.detailRowIndex)continue;
      const row=original.cloneNode(true) as HTMLTableRowElement;
      if(start>0&&rowIndex===0){
        row.removeAttribute('data-statement-transaction');
        row.removeAttribute('data-statement-debit');
        row.removeAttribute('data-statement-credit');
        row.removeAttribute('data-statement-balance');
        row.setAttribute('data-statement-continuation','true');
        if(row.cells[0])row.cells[0].textContent='-';
        // Do not repeat the booked amount or the ledger balance.
        for(let k=3;k<=5;k++)if(row.cells[k])row.cells[k].textContent='-';
        const name=row.querySelector('[data-statement-main-title]');
        if(name&&!name.textContent?.startsWith('تابع '))name.textContent='تابع '+(name.textContent||'فاتورة');
      }
      if(rowIndex===group.detailRowIndex){
        const inner=row.querySelector('table[data-statement-item-subtable]');
        if(!inner)throw Error('STATEMENT_PRINT_INVOICE_TABLE_MISSING');
        const items=Array.from(inner.querySelectorAll('tbody > tr[data-statement-item]'));
        if(items.length!==group.itemCount)throw Error('STATEMENT_PRINT_INVOICE_ITEMS_MISMATCH');
        for(let i=0;i<items.length;i++)if(i<start||i>=end)items[i].remove();
        if(end<group.itemCount){
          inner.querySelector('tfoot')?.remove();
          row.querySelector('[data-statement-invoice-financial]')?.remove();
          row.querySelector('[data-statement-invoice-photos]')?.remove();
        }
      }
      body.appendChild(row);
    }
    return body;
  };
  const book=(p:Page,g:Group,first:boolean)=>{
    p.hasTransaction=true;
    if(first){
      p.debit+=g.debit;
      p.credit+=g.credit;
      p.balance=g.balance;
    }
  };
  const appendMeasured=(p:Page,body:HTMLElement)=>{
    p.table.appendChild(body);
    const fits=hasRoom(p);
    if(!fits)body.remove();
    return fits;
  };
  let p=newPage();
  if(openingRow)p.table.tBodies[0].appendChild(openingRow.cloneNode(true));
  for(const group of groups){
    // Keep a full invoice on one page when it fits. For other document types,
    // preserve the existing no-split policy (receipts, clearings, etc).
    if(appendMeasured(p,plainBody(group))){
      book(p,group,true);
      continue;
    }
    if(group.itemCount===0){
      if(!p.hasTransaction&&pages.length===1&&openingRow)
        throw Error('STATEMENT_PRINT_FIRST_TRANSACTION_TOO_TALL');
      if(!p.hasTransaction)throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
      p=newPage();
      if(!appendMeasured(p,plainBody(group)))
        throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
      book(p,group,true);
      continue;
    }

    // At the end of a page, start the next invoice here ONLY if its heading,
    // subtable header and at least one complete item can fit. Otherwise move
    // the whole invoice to a fresh page and try fitting it there.
    let start=0;
    let booked=false;
    while(start<group.itemCount){
      if(start>0){
        // The final continuation may fit in full, including totals/photos.
        const fullRemainder=invoicePart(group,start,group.itemCount);
        if(appendMeasured(p,fullRemainder)){
          book(p,group,false);
          start=group.itemCount;
          break;
        }
      }
      // A partial segment must leave at least one item for a later page.
      let largest=0;
      // Find the greatest printable item count without scanning every row
      // prefix. This keeps even very long invoices responsive.
      let low=start+1;
      let high=group.itemCount-1;
      while(low<=high){
        const end=Math.floor((low+high)/2);
        const candidate=invoicePart(group,start,end);
        if(appendMeasured(p,candidate)){
          largest=end;
          candidate.remove();
          low=end+1;
        }else{
          high=end-1;
        }
      }
      if(largest>start){
        const partial=invoicePart(group,start,largest);
        if(!appendMeasured(p,partial))throw Error('STATEMENT_PRINT_FRAGMENT_UNSTABLE');
        book(p,group,!booked);
        booked=true;
        start=largest;
        p=newPage();
        continue;
      }
      // The last, single item together with the financial strip must fit on
      // one page; do not print a heading alone or an empty item continuation.
      if(p.hasTransaction||pages.length===1){
        p=newPage();
        if(start===0&&appendMeasured(p,plainBody(group))){
          book(p,group,true);
          start=group.itemCount;
          break;
        }
        if(start>0)continue;
        // Fresh page with no preceding invoice: next loop tries first item.
        continue;
      }
      throw Error('STATEMENT_PRINT_ONE_ITEM_TOO_TALL');
    }
  }

  const finalBlocks:HTMLElement[]=[];
  if(summaryBody){
    const last=doc.createElement('div');
    last.className='statement-final-summary-wrap';
    const totalTable=table.cloneNode(false) as HTMLTableElement;
    totalTable.appendChild(summaryBody.cloneNode(true));
    last.appendChild(totalTable);
    finalBlocks.push(last);
  }
  finalBlocks.push(...after);
  // Treat the statement totals, amount in words, stamp and signature as one
  // closing unit. Never ship the stamp alone to an otherwise empty A4 sheet.
  const ending=doc.createElement('div');
  ending.className='statement-closing-blocks';
  ending.dataset.reportClosing='true';
  for(const block of finalBlocks)ending.appendChild(block);
  p.body.appendChild(ending);
  if(!hasRoom(p)){
    ending.remove();
    const previous=p;
    p=newPage(false);
    // If this needs a new sheet, carry the final unsplit transaction with it
    // so the last page contains real statement content as well as approval.
    // Do not move an invoice fragment: its reference and totals must stay in order.
    const bodies=Array.from(previous.table.tBodies).filter(x=>
      x.classList.contains('statement-page-transaction'));
    const last=bodies.at(-1);
    const mayMove=Boolean(last&&bodies.length>1&&
      !last!.hasAttribute('data-statement-invoice-part')&&
      last!.querySelector('tr[data-statement-transaction]'));
    if(mayMove&&last){
      p.body.appendChild(p.wrap);
      p.table.appendChild(last);
      p.body.appendChild(ending);
      if(!hasRoom(p)){
        ending.remove();
        previous.table.appendChild(last);
        p.wrap.remove();
      }else{
        p.hasTransaction=true;
      }
    }
    if(!ending.parentElement){
      p.body.appendChild(ending);
      if(!hasRoom(p)){
        ending.remove();
        // Extremely tall custom conclusions still paginate block by block;
        // never crop signatures or discard any final content.
        for(const block of finalBlocks){
          p.body.appendChild(block);
          if(!hasRoom(p)){
            block.remove();
            if(p.body.children.length<=1)
              throw Error('STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL');
            p=newPage(false);
            p.body.appendChild(block);
            if(!hasRoom(p))throw Error('STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL');
          }
        }
      }
    }
  }
  // Recompute page-local ledger totals after moving the final transaction.
  // This changes visual pagination only; transaction rows are never duplicated.
  let carried=openingBalance;
  for(const page of pages){
    const rows=Array.from(page.table.querySelectorAll<HTMLTableRowElement>(
      'tr[data-statement-transaction]'));
    page.debit=rows.reduce((sum,row)=>sum+Number(row.dataset.statementDebit||0),0);
    page.credit=rows.reduce((sum,row)=>sum+Number(row.dataset.statementCredit||0),0);
    if(rows.length)carried=Number(rows.at(-1)!.dataset.statementBalance);
    page.balance=carried;
  }
  // Strip phantom table headers on any sheet without a real table body row.
  // An amount summary and a stamp are closing content, not a ledger table;
  // they must never cause a repeated "م / التاريخ / البيان / مدين..." heading.
  for(let i=pages.length-1;i>=0;i--){
    const sheet=pages[i];
    const hasTableRows=Array.from(sheet.table.tBodies).some(body=>body.rows.length>0);
    if(!hasTableRows)sheet.wrap.remove();
    // An entirely empty trailing sheet must not consume a PDF page number.
    if(i>0&&!sheet.body.textContent?.trim()&&
       !sheet.body.querySelector('img,svg,canvas')){
      sheet.page.remove();
      pages.splice(i,1);
    }
  }
  const fixed=(n:number)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  for(let i=0;i<pages.length;i++){
    const page=pages[i];
    if(!page.hasTransaction&&i>0)page.balance=pages[i-1].balance;
    const footer=page.page.querySelector('.statement-page-footer')!;
    const fields=[
      'الصفحة رقم '+(i+1)+' من '+pages.length,
      'إجمالي دائن الصفحة: '+fixed(page.credit),
      'إجمالي مدين الصفحة: '+fixed(page.debit),
      'رصيد الصفحة: '+fixed(page.balance)
    ];
    for(const field of fields){
      const span=doc.createElement('span');
      span.textContent=field;
      footer.appendChild(span);
    }
  }
  // A document must be booked exactly once. A split invoice repeats only
  // its visual reference heading; all real item rows and totals remain unique.
  const expectedTransactions=groups.filter(g=>g.rows[0].hasAttribute('data-statement-transaction')).length;
  if(root.querySelectorAll('tr[data-statement-transaction]').length!==expectedTransactions)
    throw Error('STATEMENT_PRINT_DUPLICATE_TRANSACTION');
  const expectedItems=groups.reduce((n,g)=>n+g.itemCount,0);
  if(root.querySelectorAll(itemRowSelector).length!==expectedItems)
    throw Error('STATEMENT_PRINT_MISSING_INVOICE_ITEM');
  if(groups.reduce((n,g)=>n+Math.round(g.debit*100),0)!==
      pages.reduce((n,x)=>n+Math.round(x.debit*100),0) ||
     groups.reduce((n,g)=>n+Math.round(g.credit*100),0)!==
      pages.reduce((n,x)=>n+Math.round(x.credit*100),0))
    throw Error('STATEMENT_PRINT_DUPLICATE_LEDGER_AMOUNT');
  root.dataset.statementPaginated='true';
  return pages.length;
}
