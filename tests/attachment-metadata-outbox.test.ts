import test from 'node:test';
import assert from 'node:assert/strict';
import type {Invoice,LineAttachment} from '../src/types';
import {patchInvoiceAttachment} from '../src/services/attachmentMetadataPatch';
import {officialInvoiceAmendment} from '../local-server/invoice-amendments.mjs';

const original:Invoice={
 id:'inv-120',invoiceNumber:'0000120',
 isOfficial:true,isAccountingPosted:true,workflowStatus:'in_progress_internal',
 totalAmount:149.95,paidAmount:49.95,remainingAmount:100,
 items:[{itemId:'line-0',quantity:10,unitPrice:14.995,total:149.95,
   attachments:[]}]
} as unknown as Invoice;
const staged:LineAttachment={
 id:'att-local-original',name:'original-artwork.psd',size:245000,
 type:'application/octet-stream',storageType:'local'
};
test('adding an original changes ONLY nonfinancial attachment metadata',()=>{
 const updated=patchInvoiceAttachment(original,{
  mode:'add',itemIndexOrId:'line-0',attachment:staged
 });
 assert.notEqual(updated,original);
 assert.deepEqual({...updated,items:original.items},original);
 assert.equal(updated.items[0].attachments?.[0].storageType,'local');
 assert.equal(officialInvoiceAmendment(original,updated).allowed,true);
});
test('background Google receipt updates reference without altering invoice ledger',()=>{
 const pending=patchInvoiceAttachment(original,{
  mode:'add',itemIndexOrId:0,attachment:staged
 });
 const verified={...staged,driveFileId:'gd3_fileABCDEFGHIJKL1234567890',
  storageType:'drive' as const,localBlobId:undefined,data:undefined};
 const cloud=patchInvoiceAttachment(pending,{
  mode:'update',itemIndexOrId:0,attachment:verified
 });
 assert.equal(officialInvoiceAmendment(original,cloud).allowed,true);
 assert.deepEqual({invoiceNumber:cloud.invoiceNumber,totalAmount:cloud.totalAmount,
  paidAmount:cloud.paidAmount,remainingBalance:cloud.remainingAmount,
  invoiceId:cloud.id},{
  invoiceNumber:original.invoiceNumber,totalAmount:original.totalAmount,
  paidAmount:original.paidAmount,remainingBalance:original.remainingAmount,
  invoiceId:original.id
 });
 assert.deepEqual(cloud.items[0].attachments?.[0].driveFileId,verified.driveFileId);
 assert.equal(cloud.items[0].attachments?.[0].localBlobId,undefined);
});
test('unknown line or removed attachment cannot be silently added by a stale worker',()=>{
 assert.throws(()=>patchInvoiceAttachment(original,{
  mode:'add',itemIndexOrId:'absent',attachment:staged
 }),/INVOICE_ITEM_ATTACHMENT_TARGET_MISSING/);
 assert.equal(patchInvoiceAttachment(original,{
  mode:'update',itemIndexOrId:0,attachment:{...staged,
   storageType:'drive',driveFileId:'gd3_fileABCDEFGHIJKL1234567890'}
 }),original);
});
test('removing a reference does not delete the shared Drive object or change money',()=>{
 const pending=patchInvoiceAttachment(original,{
  mode:'add',itemIndexOrId:0,attachment:staged
 });
 const deleted=patchInvoiceAttachment(pending,{
  mode:'remove',itemIndexOrId:0,attachment:staged
 });
 assert.deepEqual(deleted.items[0].attachments,[]);
 assert.equal(officialInvoiceAmendment(original,deleted).allowed,true);
});
