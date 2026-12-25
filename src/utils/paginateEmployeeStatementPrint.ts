/**
 * Paginate employee ledger entries as complete invoice / detail groups.
 *
 * The generic A4 paginator sees nested item tables and used to split the
 * metadata and empty wrapper shells onto separate pages. Employee rows are
 * grouped here without changing any totals, prices or ledger balances.
 */
export async function paginateEmployeeStatementPrint(root: HTMLElement): Promise<number> {
  // Landscape pages have a different physical height. Always paginate after
  // the chosen A4 orientation is applied to the measured source document.
  const paperHeightMm=root.dataset.reportOrientation==='landscape'?210:297;
  // This function is also serialized into the standalone print runtime.
  const pageLimit=(page:HTMLElement)=>{
    const css=root.ownerDocument.defaultView!.getComputedStyle(page);
    return (paperHeightMm-.4)*96/25.4-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
  };
  const doc = root.ownerDocument;
  // Pagination replaces the source table and removes its identifying attribute.
  // Recognize the already-paginated root before looking up that source.
  if (root.dataset.employeeStatementPaginated === 'true') {
    return root.querySelectorAll('.report-generic-page').length;
  }
  const source = root.querySelector<HTMLTableElement>('table.report-table[data-employee-statement]');
  if (!source) return 0;
  if (!source.tHead || !source.tBodies.length) throw Error('STATEMENT_PRINT_EMPLOYEE_TABLE_INVALID');
  await Promise.race([
    doc.fonts?.ready || Promise.resolve(),
    new Promise<void>(resolve => setTimeout(resolve, 10000))
  ]);
  await Promise.all(Array.from(root.querySelectorAll('img')).map(img =>
    img.decode().catch(() => undefined)
  ));
  const wrapper = source.parentElement;
  const section = wrapper?.parentElement;
  if (!wrapper || !section) throw Error('STATEMENT_PRINT_EMPLOYEE_STRUCTURE_INVALID');
  const rootBlocks = Array.from(root.children) as HTMLElement[];
  const sectionIndex = rootBlocks.indexOf(section);
  const wrapperIndex = Array.from(section.children).indexOf(wrapper);
  if (sectionIndex < 0 || wrapperIndex < 0) throw Error('STATEMENT_PRINT_EMPLOYEE_LOCATION_INVALID');

  const intro = [
    ...rootBlocks.slice(0, sectionIndex),
    ...Array.from(section.children).slice(0, wrapperIndex)
  ] as HTMLElement[];
  const closing = [
    ...Array.from(section.children).slice(wrapperIndex + 1),
    ...rootBlocks.slice(sectionIndex + 1)
  ] as HTMLElement[];
  const bodyRows = Array.from(source.tBodies).flatMap(body => Array.from(body.rows));
  const opening = bodyRows.shift();
  if (!opening) throw Error('STATEMENT_PRINT_EMPLOYEE_OPENING_MISSING');

  // Each main ledger transaction remains attached to its item/payroll details.
  const groups: HTMLTableRowElement[][] = [];
  for (const row of bodyRows) {
    if (row.classList.contains('print-allow-break')) {
      if (!groups.length) throw Error('STATEMENT_PRINT_EMPLOYEE_ORPHAN_DETAILS');
      groups[groups.length - 1].push(row);
    } else {
      groups.push([row]);
    }
  }

  root.replaceChildren();
  root.classList.add('report-generic-paged');
  const pages: Array<{ page: HTMLElement; body: HTMLElement; table: HTMLTableElement; hasEntries: boolean }> = [];

  const fit = (target: typeof pages[number]) => {
    const available = pageLimit(target.page);
    return target.body.getBoundingClientRect().height <= available + 0.35;
  };
  // A final-sheet totals/signatures section is not another ledger table.
  const newPage = (withTransactionTable = true) => {
    const page = doc.createElement('section');
    page.className = 'report-generic-page employee-statement-page' + (pages.length ? ' report-generic-follow' : ' report-generic-first');
    page.dir = 'rtl';
    const body = doc.createElement('div');
    body.className = 'report-generic-content';
    page.appendChild(body);
    const footer = doc.createElement('footer');
    footer.className = 'report-generic-footer';
    page.appendChild(footer);
    root.appendChild(page);
    if (pages.length === 0) {
      for (const item of intro) body.appendChild(item.cloneNode(true));
    }
    const copyWrap = wrapper.cloneNode(false) as HTMLElement;
    copyWrap.classList.add('statement-page-table-wrap');
    const table = source.cloneNode(false) as HTMLTableElement;
    table.removeAttribute('data-employee-statement');
    table.appendChild(source.tHead!.cloneNode(true));
    table.appendChild(doc.createElement('tbody'));
    if (!withTransactionTable) table.tHead?.remove();
    copyWrap.appendChild(table);
    if (withTransactionTable || source.tFoot) body.appendChild(copyWrap);
    const record = {page, body, table, hasEntries: false};
    pages.push(record);
    return record;
  };
  let current = newPage();
  current.table.tBodies[0].appendChild(opening.cloneNode(true));
  if (!fit(current)) throw Error('STATEMENT_PRINT_EMPLOYEE_HEADER_TOO_TALL');

  // Measure invoice/payroll details separately. A continuation must have at
  // least one real detail row and never repeat the booked monetary columns.
  let expectedItems = 0;
  for (const group of groups) {
    const detail = group.length === 2 ? group[1].querySelector<HTMLTableElement>('table.report-sub-table') : null;
    const itemCount = detail ? Array.from(detail.tBodies).reduce((n, b) => n + b.rows.length, 0) : 0;
    expectedItems += itemCount;
    const appendGroup = (target: typeof pages[number], start = 0, end = itemCount) => {
      const tbody = doc.createElement('tbody');
      tbody.className = 'employee-statement-transaction';
      if (start > 0) tbody.dataset.employeeContinuation = 'true';
      const rows = group.map(row => row.cloneNode(true) as HTMLTableRowElement);
      if (start > 0) {
        const heading = rows[0];
        heading.cells[0].textContent = '—';
        heading.cells[2].prepend('تابع ');
        for (let i = 3; i < heading.cells.length; i++) heading.cells[i].textContent = '—';
      }
      if (itemCount > 0) {
        const table = rows[1].querySelector<HTMLTableElement>('table.report-sub-table')!;
        const items = Array.from(table.tBodies).flatMap(b => Array.from(b.rows));
        items.forEach((row, i) => {
          if (i < start || i >= end) row.remove();
          else row.dataset.employeePrintedItem = 'true';
        });
        if (end < itemCount) {
          table.tFoot?.remove();
          rows[1].querySelectorAll('.invoice-financial-strip,[data-statement-invoice-photos]').forEach(el => el.remove());
        }
      }
      tbody.append(...rows);
      target.table.appendChild(tbody);
      if (fit(target)) { target.hasEntries = true; return true; }
      tbody.remove();
      return false;
    };
    if (appendGroup(current)) continue;
    if (!itemCount) {
      if (!current.hasEntries && pages.length > 1) throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
      current = newPage();
      if (!appendGroup(current)) throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
      continue;
    }
    let start = 0;
    while (start < itemCount) {
      if (start > 0 && appendGroup(current, start)) break;
      let low = start + 1, high = itemCount - 1, best = start;
      while (low <= high) {
        const end = Math.floor((low + high) / 2);
        // A trial is removed immediately; it must not count as a ledger entry.
        const had = current.hasEntries;
        if (appendGroup(current, start, end)) {
          current.table.lastElementChild!.remove();
          current.hasEntries = had;
          best = end;
          low = end + 1;
        } else high = end - 1;
      }
      if (best > start) {
        if (!appendGroup(current, start, best)) throw Error('STATEMENT_PRINT_EMPLOYEE_FRAGMENT_UNSTABLE');
        start = best;
        current = newPage();
      } else {
        if (!current.hasEntries && pages.length > 1) throw Error('STATEMENT_PRINT_TRANSACTION_TOO_TALL');
        current = newPage();
        if (appendGroup(current, start)) break;
      }
    }
  }
  // Keep the final totals and approval/stamp sections together. A trailing
  // signature must never be the only content on a separate employee page.
  const ending = doc.createElement('div');
  ending.className = 'employee-statement-closing';
  ending.dataset.reportClosing = 'true';
  for (const block of closing) ending.appendChild(block.cloneNode(true));
  const appendEnding = (target: typeof pages[number]) => {
    const footer = source.tFoot?.cloneNode(true) as HTMLTableSectionElement|undefined;
    if (footer) target.table.appendChild(footer);
    target.body.appendChild(ending);
    if (fit(target)) return true;
    // Match customer/supplier statements: compact only the final sheet if
    // required, keeping the physical stamp and the ledger content unchanged.
    target.page.classList.add('statement-compact-closing');
    if (!fit(target)) target.page.classList.add('statement-compact-rows');
    if (fit(target)) return true;
    target.page.classList.remove('statement-compact-closing', 'statement-compact-rows');
    ending.remove();
    footer?.remove();
    return false;
  };
  if (!appendEnding(current)) {
    // Never sacrifice usable ledger space to keep approval with a transaction.
    current = newPage(false);
    if (!appendEnding(current)) {
      if (source.tFoot) {
        current.table.appendChild(source.tFoot.cloneNode(true));
        if (!fit(current)) throw Error('STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL');
      }
      for (const block of closing) {
        const copy = block.cloneNode(true) as HTMLElement;
        current.body.appendChild(copy);
        if (!fit(current)) {
          copy.remove();
          current = newPage(false);
          current.body.appendChild(copy);
          if (!fit(current)) throw Error('STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL');
        }
      }
    }
  }
  // Ensure no printed sheet contains an orphan "date / description / balance"
  // header. Pages with a standalone grand total retain only the total row,
  // not a table heading that promises transactions which are not there.
  for (let i = pages.length - 1; i >= 0; i--) {
    const sheet = pages[i];
    const hasRows = Array.from(sheet.table.tBodies).some(body => body.rows.length > 0);
    if (!hasRows) {
      sheet.table.tHead?.remove();
      if (!sheet.table.tFoot) sheet.body.querySelector('.statement-page-table-wrap')?.remove();
    }
    if (i > 0 && !sheet.body.textContent?.trim() &&
        !sheet.body.querySelector('img,svg,canvas')) {
      sheet.page.remove();
      pages.splice(i, 1);
    }
  }

  // Prevent missing or duplicated ledger entries and empty physical pages.
  const sourceEntryRows = groups.reduce((total, rows) => total + rows.length, 0);
  const printedEntryRows = root.querySelectorAll('.employee-statement-transaction:not([data-employee-continuation]) > tr').length;
  if (sourceEntryRows !== printedEntryRows ||
      root.querySelectorAll('[data-employee-printed-item]').length !== expectedItems ||
      root.querySelectorAll('.report-generic-page .report-table tfoot').length !== (source.tFoot ? 1 : 0)) {
    throw Error('STATEMENT_PRINT_EMPLOYEE_ROW_MISMATCH');
  }
  for (const page of pages) {
    if (!fit(page)) throw Error('STATEMENT_PRINT_EMPLOYEE_PAGE_OVERFLOW');
    if (!page.body.textContent?.trim()) throw Error('STATEMENT_PRINT_EMPLOYEE_EMPTY_PAGE');
  }
  for (let i = 0; i < pages.length; i++) {
    const label = doc.createElement('span');
    label.textContent = 'صفحة ' + (i + 1) + ' من ' + pages.length;
    pages[i].page.querySelector('.report-generic-footer')!.appendChild(label);
  }
  root.dataset.employeeStatementPaginated = 'true';
  return pages.length;
}
