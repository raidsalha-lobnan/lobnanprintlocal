/**
 * Live A4 print pagination for ordinary accounting reports.
 *
 * Every finished physical sheet is a real HTML page box and is the sole source
 * for on-demand PDF and printing. Not used for customer/supplier transaction
 * statements, which retain their grouped ledger-specific paginator.
 *
 * This is invoked on a detached, visible-to-layout DOM clone, never on the
 * authoritative React/data tree. It never changes financial values.
 */
export async function paginateGenericA4Report(root:HTMLElement):Promise<number>{
  // Landscape pages have a different physical height. Always paginate after
  // the chosen A4 orientation is applied to the measured source document.
  const paperHeightMm=root.dataset.reportOrientation==='landscape'?210:297;
  // This function is also serialized into the standalone print runtime.
  const pageLimit=(page:HTMLElement)=>{
    const css=root.ownerDocument.defaultView!.getComputedStyle(page);
    return (paperHeightMm-.4)*96/25.4-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
  };
 const doc=root.ownerDocument;
 if(root.dataset.genericPaginated==='true')
   return root.querySelectorAll('.report-generic-page').length;
 await Promise.race([doc.fonts.ready,new Promise<void>(r=>setTimeout(r,10000))]);
 await Promise.all(Array.from(root.querySelectorAll('img')).map(img=>
   img.decode().catch(()=>undefined)));
 const blocks=Array.from(root.children) as HTMLElement[];
 root.replaceChildren();
 root.classList.add('report-generic-paged');

 const pages:Array<{page:HTMLElement;body:HTMLElement}>=[];
 const newPage=()=>{
   const page=doc.createElement('section');
   page.className='report-generic-page'+(pages.length?' report-generic-follow':' report-generic-first');
   page.setAttribute('dir','rtl');
   const body=doc.createElement('div');
   body.className='report-generic-content';
   page.appendChild(body);
   const footer=doc.createElement('footer');
   footer.className='report-generic-footer';
   page.appendChild(footer);
   root.appendChild(page);
   const info={page,body};pages.push(info);
   return info;
 };
 let p=newPage();
 const fits=()=>{
   const limit=pageLimit(p.page);
   return p.body.getBoundingClientRect().height<=limit+.35;
 };
 const excluded=(el:Element)=>el.matches('.print\\:hidden,.no-print,[data-no-print="true"],[data-lobnan-pdf-exclude]');
 const fail=(reason:string):never=>{throw Error('REPORT_GENERIC_'+reason)};
 const appendWhole=(src:Element)=>{
   const el=src.cloneNode(true) as HTMLElement;
   p.body.appendChild(el);
   if(fits())return true;
   el.remove();return false;
 };
 const makeTableFragment=(block:HTMLElement,original:HTMLTableElement)=>{
   let wrap=block===original ? doc.createElement('div') : block.cloneNode(false) as HTMLElement;
   let cursor:HTMLElement=wrap;
   const chain:Element[]=[];
   for(let el:Element|null=original.parentElement;el&&el!==block;el=el.parentElement)chain.unshift(el);
   for(const ancestor of chain){
     const cloned=ancestor.cloneNode(false) as HTMLElement;
     cursor.appendChild(cloned);cursor=cloned;
   }
   const table=original.cloneNode(false) as HTMLTableElement;
   for(const child of Array.from(original.children)){
     if(child.tagName==='COLGROUP'||child.tagName==='THEAD')table.appendChild(child.cloneNode(true));
   }
   cursor.appendChild(table);
   const section=doc.createElement('tbody');
   section.className='report-generic-rows';
   table.appendChild(section);
   return {wrap,table,section};
 };
 const appendTable=(block:HTMLElement,sourceTable:HTMLTableElement)=>{
   const fragments=Array.from(sourceTable.tBodies);
   const rows=fragments.flatMap(tbody=>Array.from(tbody.rows));
   const tail=sourceTable.tFoot;
   let frag=makeTableFragment(block,sourceTable);
   p.body.appendChild(frag.wrap);
   let rowCount=0;
   const tryRow=(row:HTMLTableRowElement)=>{
     const clone=row.cloneNode(true) as HTMLTableRowElement;
     frag.section.appendChild(clone);
     if(fits()){rowCount++;return true;}
     clone.remove();return false;
   };
   for(const row of rows){
     if(tryRow(row))continue;
     const wasEmpty=rowCount===0;
     if(wasEmpty){
       frag.wrap.remove();
       if(p.body.childElementCount===0)fail('TABLE_ROW_TOO_TALL');
     }
     // Preserve the accepted rows in place; the next group starts on a new sheet.
     p=newPage();
     frag=makeTableFragment(block,sourceTable);
     p.body.appendChild(frag.wrap);
     rowCount=0;
     if(!tryRow(row))fail('TABLE_ROW_TOO_TALL');
   }
   if(rowCount===0&&rows.length===0&&tail){
     frag.table.appendChild(tail.cloneNode(true));
     if(!fits()){
       frag.wrap.remove();
       p=newPage();frag=makeTableFragment(block,sourceTable);
       p.body.appendChild(frag.wrap);
       frag.table.appendChild(tail.cloneNode(true));
       if(!fits())fail('TABLE_FOOTER_TOO_TALL');
     }
   }else if(tail){
     frag.table.appendChild(tail.cloneNode(true));
     if(!fits()){
       frag.table.tFoot?.remove();
       p=newPage();frag=makeTableFragment(block,sourceTable);
       p.body.appendChild(frag.wrap);
       frag.table.appendChild(tail.cloneNode(true));
       if(!fits())fail('TABLE_FOOTER_TOO_TALL');
     }
   }
   if(rows.length===0&&!tail){
     // Preserve an empty report table, including an empty-state row if any.
     if(!fits())fail('TABLE_EMPTY_TOO_TALL');
   }
 };
 const appendBlock=(src:Element,depth=0):void=>{
   if(excluded(src))return;
   if(appendWhole(src))return;
   if(depth>10)fail('BLOCK_TOO_DEEP');
   const element=src as HTMLElement;
   const tables=element.matches('table')?[element as HTMLTableElement]:Array.from(element.querySelectorAll('table'));
   // The table must be the only content-bearing descendant in its wrapper;
   // otherwise the outer block needs further structural splitting.
   if(tables.length===1){
     const table=tables[0] as HTMLTableElement;
     const outerText=(element.textContent||'').trim();
     const tableText=(table.textContent||'').trim();
     if(outerText===tableText){
       appendTable(element,table);
       return;
     }
   }
   // A non-table block fits as a unit on the next sheet.
   if(p.body.childElementCount){
     p=newPage();
     if(appendWhole(src))return;
   }
   // Very long card/section: preserve its shell and distribute child blocks.
   const parts=Array.from(src.children);
   if(!parts.length)fail('UNSPLITTABLE_BLOCK');
   let shell=src.cloneNode(false) as HTMLElement;
   p.body.appendChild(shell);
   for(const child of parts){
     if(excluded(child))continue;
     shell.appendChild(child.cloneNode(true));
     if(fits())continue;
     shell.lastElementChild?.remove();
     if(shell.childElementCount===0)shell.remove();
     p=newPage();
     shell=src.cloneNode(false) as HTMLElement;
     p.body.appendChild(shell);
     shell.appendChild(child.cloneNode(true));
     if(fits())continue;
     shell.lastElementChild?.remove();
     if(shell.childElementCount===0)shell.remove();
     // A too-tall child may itself contain tables or sub-blocks.
     appendBlock(child,depth+1);
   }
 };
 for(const block of blocks)appendBlock(block);
 // Do not leave an empty final sheet from a trailing hidden-only block.
 while(pages.length>1&&pages.at(-1)!.body.children.length===0){
   pages.pop()!.page.remove();
 }
 // All ordinary reports: prevent a final page containing only the stamp or
 // signatures by relocating a complete trailing summary or final table row,
 // only when it fits without changing the order or value of transactions.
 if(pages.length>1){
   const last=pages.at(-1)!;
   const previous=pages.at(-2)!;
   const blocks=Array.from(last.body.children);
   const signatureOnly=blocks.length===1 &&
     Boolean(last.body.querySelector('[data-report-signatures]')) &&
     !last.body.querySelector('table');
   if(signatureOnly){
     const limit=pageLimit(last.page);
     const fitsLast=()=>last.body.getBoundingClientRect().height<=limit+.35;
     const preceding=previous.body.lastElementChild as HTMLElement|null;
     if(preceding&&previous.body.children.length>1&&
        !preceding.querySelector('table')&&
        !preceding.hasAttribute('data-report-signatures')){
       last.body.prepend(preceding);
       if(!fitsLast())previous.body.appendChild(preceding);
     }
     if(last.body.children.length===1){
       const tables=Array.from(previous.body.querySelectorAll<HTMLTableElement>(
         'table.report-table'));
       const table=tables.at(-1);
       const tableBody=table?.querySelector<HTMLTableSectionElement>('tbody.report-generic-rows');
       if(table&&tableBody&&tableBody.rows.length>1&&!table.tFoot){
         const moved=tableBody.rows[tableBody.rows.length-1];
         const copy=table.cloneNode(false) as HTMLTableElement;
         for(const child of Array.from(table.children)){
           if(child.tagName==='COLGROUP'||child.tagName==='THEAD')copy.appendChild(child.cloneNode(true));
         }
         const body=doc.createElement('tbody');
         body.className='report-generic-rows';
         body.appendChild(moved);
         copy.appendChild(body);
         const wrapper=doc.createElement('div');
         wrapper.className='statement-page-table-wrap';
         wrapper.appendChild(copy);
         last.body.prepend(wrapper);
         if(!fitsLast()){
           tableBody.appendChild(moved);
           wrapper.remove();
         }
       }
     }
   }
 }
 // Final visual cleanup shared by all non-ledger A4 reports. Report table
 // headings belong to pages with detail rows, never to blank trailing pages.
 for(let i=pages.length-1;i>0;i--){
   const sheet=pages[i];
   const tables=Array.from(sheet.body.querySelectorAll<HTMLTableElement>('table.report-table'));
   for(const table of tables){
     const hasRows=Array.from(table.tBodies).some(body=>body.rows.length>0);
     if(hasRows)continue;
     if(table.tFoot?.rows.length){
       // Grand-total-only page: retain its numeric row without a false heading.
       table.tHead?.remove();
       continue;
     }
     const pageBlock=Array.from(sheet.body.children).find(el=>el===table||el.contains(table));
     const onlyTableContent=pageBlock&&pageBlock.querySelectorAll('table').length===1&&
       (pageBlock.textContent||'').trim()===(table.textContent||'').trim()&&
       !pageBlock.querySelector('img,svg,canvas');
     if(pageBlock&&onlyTableContent){
       pageBlock.remove();
     }else{
       // A mixed content block may contain useful notes/signatures:
       // remove the empty table itself, never its enclosing report content.
       table.remove();
     }
   }
   if(!sheet.body.textContent?.trim()&&!sheet.body.querySelector('img,svg,canvas')){
     sheet.page.remove();
     pages.splice(i,1);
   }
 }
 const approvedFooterNote=root.dataset.reportFooterNote?.trim()||'';
 for(let i=0;i<pages.length;i++){
   const physical=pages[i];
   const limit=pageLimit(physical.page);
   if(physical.body.getBoundingClientRect().height>limit+.5)fail('PAGE_OVERFLOW');
   const footer=physical.page.querySelector('.report-generic-footer')!;
   const label=doc.createElement('span');
   label.textContent='صفحة '+(i+1)+' من '+pages.length;
   footer.appendChild(label);
   // Only documents explicitly supplying their own short note receive a note;
   // no generic balances or extra language are invented for other reports.
   if(approvedFooterNote){
     const note=doc.createElement('span');note.textContent=approvedFooterNote;
     note.className='report-generic-footer-note';
     footer.appendChild(note);
   }
 }
 const sourceText=blocks.map(e=>e.textContent||'').join(' ').replace(/\s+/g,' ');
 const outputText=root.textContent||'';
 if(sourceText.length>20&&outputText.length<sourceText.length*.78)
   fail('MISSING_DOCUMENT_CONTENT');
 root.dataset.genericPaginated='true';
 return pages.length;
}
