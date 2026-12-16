import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifiedPosInvoiceEditBaseline,posInvoiceEditOpeningMessage} from '../src/services/verifiedPosInvoiceEditBaseline';

function exampleInvoice(number='INV-00001178'){
  return {
    id:'inv-draft-1', invoiceNumber:number, date:'2026-12-13',
    customerId:'customer-1', customerName:'عميل',type:'pos',
    currency:'ILS', paymentMethod:'credit', totalAmount:30,paidAmount:0,
    items:[{id:'line-1',itemId:'item-1',itemName:'طباعة',quantity:1,unitPrice:30,total:30}]
  } as any;
}
const stub=(args:{
  local?:any;server?:any;pending?:boolean;
  localVersion?:number;serverVersion?:number;
  localSecond?:any;onRemote?:()=>void;
})=>{
  const calls:string[]=[];
  let reads=0;
  const local={
    confirmedInvoice:async(_id:string)=>{
      calls.push('confirmed');
      reads++;
      if(reads>1&&args.localSecond)return {version:args.localVersion??1,value:args.localSecond};
      return args.local===null?undefined:{version:args.localVersion??1,value:args.local??exampleInvoice()};
    },
    pending:async()=>{
      calls.push('pending');
      return args.pending?[{changes:[{entity:'invoices',id:'inv-draft-1'}]}]:[];
    }
  };
  const repository={
    getLocalDb:()=>local,
    getAuthoritativeInvoiceBaseline:async(_id:string)=>{
      calls.push('remote');
      args.onRemote?.();
      return {id:'inv-draft-1',version:args.serverVersion??1,
        value:args.server??exampleInvoice()};
    }
  };
  return {repository:repository as any,calls};
};

test('an approved invoice opens only after local and PostgreSQL fingerprints agree',async()=>{
 const value=exampleInvoice();
 const {repository,calls}=stub({local:value,server:{...value,updatedAt:'later'}});
 assert.equal((await verifiedPosInvoiceEditBaseline(repository,value.id,true)).invoiceNumber,
   'INV-00001178');
 assert.equal(calls.filter(x=>x==='remote').length,1,'one targeted PostgreSQL read');
 assert.equal(calls.filter(x=>x==='pending').length,2,'verify pending before and after remote fetch');
});

test('a just-approved but pending draft is not opened for unsafe editing',async()=>{
 const {repository,calls}=stub({pending:true});
 await assert.rejects(verifiedPosInvoiceEditBaseline(repository,'inv-draft-1',true),
   /POS_EDIT_PENDING_INVOICE_SYNC/);
 assert.ok(!calls.includes('remote'),'never attempt authoritative read while local posting is pending');
});

test('temporary draft invoice number cannot masquerade as official server invoice',async()=>{
 const {repository}=stub({local:exampleInvoice('TEMP-inv-draft-1'),server:exampleInvoice()});
 await assert.rejects(verifiedPosInvoiceEditBaseline(repository,'inv-draft-1',true),
   /POS_EDIT_WAIT_FOR_AUTHORITATIVE_SNAPSHOT/);
});

test('a newer PostgreSQL version is rejected instead of overwriting another device',async()=>{
 const {repository}=stub({serverVersion:2});
 await assert.rejects(verifiedPosInvoiceEditBaseline(repository,'inv-draft-1',true),
   /POS_EDIT_WAIT_FOR_AUTHORITATIVE_SNAPSHOT/);
});

test('offline-first allows previously confirmed non-pending local snapshot',async()=>{
 const {repository,calls}=stub({});
 assert.equal((await verifiedPosInvoiceEditBaseline(repository,'inv-draft-1',false)).invoiceNumber,
   'INV-00001178');
 assert.equal(calls.includes('remote'),false);
});

test('unconfirmed new invoices and changed snapshot during check are rejected',async()=>{
 await assert.rejects(verifiedPosInvoiceEditBaseline(stub({local:null}).repository,'inv-draft-1',true),
   /POS_EDIT_AWAITING_OFFICIAL_INVOICE/);
 await assert.rejects(verifiedPosInvoiceEditBaseline(
   stub({localSecond:exampleInvoice('INV-00001179')}).repository,'inv-draft-1',true),
   /POS_EDIT_BASELINE_CHANGED_DURING_OPEN/);
});

test('POS editing route uses verified invoice baseline, blocks save until loaded, and offers retry',()=>{
 const s=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
 const start=s.indexOf('// An externally opened posted invoice');
 const end=s.indexOf('const operationHistory=',start);
 assert.ok(start>0&&end>start);
 const open=s.slice(start,end);
 assert.match(open,/localPosInvoiceForEditor\(unifiedRepository,invoiceId/);
 assert.match(open,/loadInvoiceToScreen\(verified,undefined,version\)/);
 assert.doesNotMatch(open,/loadInvoiceToScreen\(invToEdit\)/);
 assert.match(s,/lastLoadedInvoiceIdRef.current!==intendedEditingInvoiceId/);
 assert.match(s,/إعادة التحقق وفتح النسخة المعتمدة/);
 assert.match(posInvoiceEditOpeningMessage(Error('POS_EDIT_PENDING_INVOICE_SYNC')),
   /مزامنة/);
});

test('an unresponsive authoritative edit read times out read-only and remains retryable',async()=>{
 const value=exampleInvoice();
 let remoteStarted=0;
 const repository={
   getLocalDb:()=>({
     confirmedInvoice:async()=>({version:1,value}),
     pending:async()=>[]
   }),
   getAuthoritativeInvoiceBaseline:async()=>{
     remoteStarted++;
     return await new Promise<never>(()=>{});
   }
 } as any;
 await assert.rejects(
   verifiedPosInvoiceEditBaseline(repository,value.id,true,5),
   /POS_EDIT_VERIFICATION_TIMEOUT/
 );
 assert.equal(remoteStarted,1);
 assert.match(posInvoiceEditOpeningMessage(Error('POS_EDIT_VERIFICATION_TIMEOUT')),
   /مهلة التحقق/);
});

test('failed verified open can be cancelled without changing any invoice',()=>{
 const source=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
 assert.match(source,/إلغاء فتح الفاتورة والعودة للكتابة/);
 assert.match(source,/setEditingPosInvoiceId\(null\)/);
 assert.match(source,/requestEditorFocus\(\)/);
});
