/**
 * Physical A4 page boxes for customer/supplier statements.
 * Each page has its own compact accounting footer; no hidden PDF overlays
 * or duplicated totals. Run only on a detached print clone.
 *
 * Self-contained: server print runtime injects this function verbatim.
 */
export async function paginatePartyStatementPrint(root: HTMLElement): Promise<number> {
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
  const normalBody=Array.from(table.tBodies).find(t=>!t.classList.contains('statement-final-summary'));
  const summaryBody=Array.from(table.tBodies).find(t=>t.classList.contains('statement-final-summary'));
  if(!normalBody||!table.tHead)throw Error('STATEMENT_PRINT_TABLE_INVALID');
  const openingRow=normalBody.querySelector<HTMLTableRowElement>('tr[data-statement-opening-row]');
  const transactionRows=Array.from(normalBody.children).filter(x=>x.tagName==='TR') as HTMLTableRowElement[];
  const openingBalance=Number(table.dataset.statementOpeningBalance);
  if(!Number.isFinite(openingBalance))throw Error('STATEMENT_PRINT_OPENING_INVALID');
  const groups: Array<{rows:HTMLTableRowElement[];debit:number;credit:number;balance:number}>=[];
  let current: typeof groups[number]|undefined;
  for(const tr of transactionRows){
    if(tr===openingRow)continue;
    if(tr.matches(titleRowSelector)){
      const debit=Number(tr.dataset.statementDebit);
      const credit=Number(tr.dataset.statementCredit);
      const balance=Number(tr.dataset.statementBalance);
      if(![debit,credit,balance].every(Number.isFinite))throw Error('STATEMENT_PRINT_AMOUNTS_INVALID');
      current={rows:[tr],debit,credit,balance};
      groups.push(current);
    }else if(current){
      current.rows.push(tr);
    }else{
      // Zero-transaction placeholder is still printable but has no ledger delta.
      current={rows:[tr],debit:0,credit:0,balance:openingBalance};
      groups.push(current);
    }
  }
  const sourceClass=originalParent.className;
  root.replaceChildren();
  root.classList.add('statement-paged-print');
  const pages: Array<{
    page:HTMLElement;body:HTMLElement;table:HTMLTableElement;
    debit:number;credit:number;balance:number;hasTransaction:boolean;
  }>=[];
  const mm=96/25.4;
  const hasRoom=(p:typeof pages[number])=>{
    const maxHeight=(297-(pages.indexOf(p)===0?0:8)-16)*mm;
    return p.body.getBoundingClientRect().height<=maxHeight+0.5;
  };
  const newPage=()=>{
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
    body.appendChild(wrap);
    const p={page,body,table:copy,debit:0,credit:0,balance:pages.length===0?openingBalance:pages.at(-1)!.balance,hasTransaction:false};
    pages.push(p);
    return p;
  };
  let p=newPage();
  if(openingRow)p.table.tBodies[0].appendChild(openingRow.cloneNode(true));
  for(const group of groups){
    let transactionBody=doc.createElement('tbody');
    transactionBody.className='statement-page-transaction';
    for(const tr of group.rows)transactionBody.appendChild(tr.cloneNode(true));
    p.table.appendChild(transactionBody);
    if(!hasRoom(p)){
      transactionBody.remove();
      if(!p.hasTransaction&&pages.length===1&&openingRow)
        throw Error('STATEMENT_PRINT_FIRST_TRANSACTION_TOO_TALL');
      p=newPage();
      transactionBody=doc.createElement('tbody');
      transactionBody.className='statement-page-transaction';
      for(const tr of group.rows)transactionBody.appendChild(tr.cloneNode(true));
      p.table.appendChild(transactionBody);
      if(!hasRoom(p))throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
    }
    p.hasTransaction=true;
    p.debit+=group.debit;
    p.credit+=group.credit;
    p.balance=group.balance;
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
  for(const block of finalBlocks){
    p.body.appendChild(block);
    if(!hasRoom(p)){
      block.remove();
      p=newPage();
      p.body.appendChild(block);
      if(!hasRoom(p))throw Error('STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL');
    }
  }
  const fixed=n=>Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  for(let i=0;i<pages.length;i++){
    const page=pages[i];
    // A following page with only closing notes inherits the previous running balance.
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
  // Keep all financial totals and row groups in exactly one physical page box.
  if(groups.reduce((a,x)=>a+x.rows.length,0)!==
    root.querySelectorAll('.statement-page-transaction > tr').length)
    throw Error('STATEMENT_PRINT_MISSING_ROW');
  root.dataset.statementPaginated='true';
  return pages.length;
}
