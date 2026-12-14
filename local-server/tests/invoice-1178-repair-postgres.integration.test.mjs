import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
import {INVOICE_1178_CASE as c} from '../invoice-1178-specific-repair.mjs';

const url=process.env.TEST_DATABASE_URL;
const runner=fileURLToPath(new URL('../run-invoice-1178-repair.mjs',import.meta.url));
const item=(itemId,quantity,unitPrice,total,other={})=>({
  itemId,category:'print_raw',quantity,unitPrice,total,
  discount:0,tax:0,...other
});
const posting=(id,type,dr,cr,amount)=>({id,referenceId:c.invoiceId,
  referenceType:type,date:'2026-12-09',
  lines:[{accountCode:dr,debit:amount,credit:0},
    {accountCode:cr,debit:0,credit:amount}]});
const movement=(itemId,quantity,totalValue)=>({
  id:'sm-'+itemId,sourceInvoiceId:c.invoiceId,
  referenceType:'pos_invoice',referenceNumber:'TEMP-'+c.invoiceId,
  type:'out_sale',date:'2026-12-09',itemId,
  quantity,totalValue,unitPrice:totalValue/quantity
});
const invoice={
  id:c.invoiceId,invoiceNumber:c.invoiceNumber,
  date:'2026-12-09',postedAt:'2026-12-09T09:00:00Z',
  customerId:c.customerId,counterpartyType:'customer',counterpartyId:c.customerId,
  customerName:'Test Customer',type:'pos',warehouse:'main',isOfficial:true,
  isAccountingPosted:true,paymentMethod:'credit',workflowStatus:'new',
  status:'unpaid',currency:'ILS',exchangeRate:1,
  items:[
    item('inv-1790637265942',28,1,28,{hasDimensions:false}),
    item(c.posterId,7000,30,210000,
      {hasDimensions:true,length:100,width:70,count:1}),
    item('inv-1791059489235',2,31,62,{hasDimensions:false})
  ],
  subtotal:210090,discountTotal:0,taxRate:0,taxAmount:0,additionalCharges:0,
  totalAmount:210090,baseTotalAmount:210090,
  paidAmount:0,basePaidAmount:0,remainingAmount:210090,
  baseRemainingAmount:210090
};

test('isolated PostgreSQL: invoice 1178 dry-run, one atomic repair, unchanged stock and party cache, reject duplicate',
  {skip:!url},async()=>{
  const schema='ci_inv1178_'+crypto.randomUUID().replaceAll('-','');
  const root=new pg.Pool({connectionString:url,max:1});
  const pool=new pg.Pool({connectionString:url,max:1,options:'-c search_path='+schema});
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'invoice1178-test-'));
  try{
    await root.query('CREATE SCHEMA "'+schema+'"');
    await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
    await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[c.workspace]);
    const seed=async(entity,id,value,version=1)=>pool.query(
      'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',
      [c.workspace,entity,id,version,JSON.stringify(value)]);
    await seed('invoices',c.invoiceId,invoice);
    await seed('parties',c.customerId,{
      id:c.customerId,code:'CUST-0017',name:'Test Customer',type:'customer',
      balance:1718,openingBalance:342
    },62);
    await seed('journalEntries','sale-original',posting('sale-original','pos_invoice','1201','4101',210090));
    await seed('journalEntries','cost-original',posting('cost-original','cogs','5101','1301',105028.8));
    for(const [id,qty,cost] of [
      ['inv-1790637265942',28,28],[c.posterId,15,225],
      ['inv-1791059489235',2,0.8]
    ])await seed('stockMovements','sm-'+id,movement(id,qty,cost));
    for(const [code,type,balance] of [
      ['1201','asset',210090],['4101','revenue',210090],
      ['5101','expense',105028.8],['1301','asset',-105028.8]
    ])await seed('accounts','acc-'+code,{
      id:'acc-'+code,code,name:code,type,balance
    });
    const backup=path.join(work,'safe-test-backup.dump');
    await fs.writeFile(backup,Buffer.concat([
      Buffer.from('PGDMP','ascii'),Buffer.alloc(1000000)
    ]));
    const invoke=(mode,approval='')=>spawnSync(process.execPath,[runner,mode],{
      encoding:'utf8',timeout:20000,
      env:{...process.env,DATABASE_URL:url,PGOPTIONS:'-c search_path='+schema,
        INVOICE1178_BACKUP_FILE:backup,INVOICE1178_APPROVE:approval}
    });
    const before=(await pool.query(
      "SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 ORDER BY entity,record_id",
      [c.workspace])).rows;
    const preview=invoke('--dry-run');
    assert.equal(preview.status,0,preview.stderr);
    assert.match(preview.stdout,/DRY_RUN_ONLY_NO_CHANGES/);
    assert.deepEqual((await pool.query(
      "SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 ORDER BY entity,record_id",
      [c.workspace])).rows,before);
    const denied=invoke('--apply');
    assert.notEqual(denied.status,0);
    assert.match(denied.stderr,/EXPLICIT_OPERATOR_APPROVAL_REQUIRED/);
    const applied=invoke('--apply','INV-00001178/540/253.80');
    assert.equal(applied.status,0,applied.stderr);
    assert.match(applied.stdout,/APPLIED_AND_VERIFIED/);
    const record=(await pool.query(
      "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
      [c.workspace,c.invoiceId])).rows[0];
    assert.equal(Number(record.version),2);
    assert.equal(record.value.totalAmount,540);
    assert.equal(record.value.items[1].quantity,15);
    const journals=(await pool.query(
      "SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
      [c.workspace,c.invoiceId])).rows;
    assert.equal(journals.length,4);
    const sum=(account)=>journals.reduce((n,r)=>n+r.value.lines.reduce((x,l)=>
      x+(l.accountCode===account?(l.debit||0)-(l.credit||0):0),0),0);
    assert.equal(sum('1201'),540);
    assert.equal(sum('4101'),-540);
    assert.equal(Number(sum('5101').toFixed(2)),253.8);
    assert.equal(Number(sum('1301').toFixed(2)),-253.8);
    const stock=(await pool.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' ORDER BY record_id",
      [c.workspace])).rows;
    assert.deepEqual(stock,before.filter(x=>x.entity==='stockMovements')
      .map(x=>({record_id:x.record_id,version:x.version,value:x.value})));
    const party=(await pool.query(
      "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
      [c.workspace,c.customerId])).rows[0];
    assert.equal(Number(party.version),62);
    assert.equal(party.value.balance,1718);
    const receipts=(await pool.query(
      'SELECT request_id FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2',
      [c.workspace,c.invoiceId])).rows;
    assert.equal(receipts.length,1);
    const events=(await pool.query(
      'SELECT command_id FROM sync_events WHERE workspace=$1',
      [c.workspace])).rows;
    assert.equal(events.length,1);
    const duplicate=invoke('--apply','INV-00001178/540/253.80');
    assert.notEqual(duplicate.status,0);
    assert.match(duplicate.stderr,/INVOICE_1178_REPAIR_STOP|ALREADY_APPLIED/);
    assert.equal((await pool.query(
      "SELECT count(*)::int AS n FROM sync_records WHERE workspace=$1 AND entity='journalEntries'",
      [c.workspace])).rows[0].n,4);
  }finally{
    await pool.end();
    await root.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');
    await root.end();
    await fs.rm(work,{recursive:true,force:true});
  }
});
