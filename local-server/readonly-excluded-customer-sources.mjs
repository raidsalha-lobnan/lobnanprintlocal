/**
 * Diagnostic classification only: why one-customer invoice projection stopped.
 * Values, identifiers and free-text descriptions never appear in the output.
 * This does NOT prove permission to correct any customer cache.
 */
const money=x=>{
 if(x===undefined||x===null||x==='')return null;
 const n=Number(x),c=Math.round(n*100);
 return Number.isFinite(n)&&Number.isSafeInteger(c)&&Math.abs(n*100-c)<0.00001?c:null;
};
const live=r=>r?.value!==null&&r?.value!==undefined&&r.value._deleted!==true&&!r.value.deletedAt;
const docTypes=new Set(['salesReturns','purchaseReturns','purchases','debtClearings',
 'printOrders','treasuryTransactions','cheques']);
const journalKinds=new Set(['party_opening','manual_journal','manual','opening_balance',
 'pos_invoice','invoice_correction','receipt','payment','transfer','debt_clearing',
 'sales_return','purchase_return','cheque']);
const magnitudeFields=['amount','baseAmount','totalAmount','baseTotalAmount',
 'totalPrice','remainingBalance','depositPaid','paidAmount'];
const diff=(a,b)=>a!==null&&b!==null?a-b:null;
const eq=(a,b)=>a!==null&&b!==null?a===b:null;
const compare=(n)=>n===null?'invalid':n>0?'debit':n<0?'credit':'zero';

export function classifyExcludedCustomerSources({
 partyId,ownedInvoiceIds=[],targetInvoiceAmount=null,signedOpening=null,
 otherDocuments=[],directPartyJournals=[],documentJournals=[]
}){
 if(typeof partyId!=='string'||!partyId)throw Error('EXTRA_SOURCES_PARTY_REQUIRED');
 const owned=new Set(ownedInvoiceIds);
 const centsOpening=money(signedOpening),centsTarget=money(targetInvoiceAmount);
 const docs=otherDocuments.filter(live);
 const journals=directPartyJournals.filter(live);
 const docJournals=documentJournals.filter(live);
 const documentTypes=docs.map(row=>{
   const d=row.value,related=Object.values({
    invoiceId:d.invoiceId,referenceInvoiceId:d.referenceInvoiceId,
    relatedDocId:d.relatedDocId,sourceInvoiceId:d.sourceInvoiceId,
    associatedInvoiceId:d.associatedInvoiceId
   }).some(id=>owned.has(id));
   const partyLinked=['partyId','customerId','counterpartyId','supplierId']
    .some(key=>d[key]===partyId);
   const matched=docJournals.filter(r=>r.value.referenceId===row.record_id);
   return {
    kind:docTypes.has(row.entity)?row.entity:'other',
    linkedToOneOfCustomersInvoices:related,
    directlyReferencesCustomer:partyLinked,
    containsNonzeroFinancialField:magnitudeFields.some(key=>Number(d[key]||0)!==0),
    standaloneJournalCount:matched.length,
    standaloneJournalWith1201Count:matched.filter(j=>
      (Array.isArray(j.value.lines)?j.value.lines:[])
       .some(l=>String(l.accountCode)==='1201')).length
   };
 });
 const journalTypes=journals.map(row=>{
   const j=row.value,lines=Array.isArray(j.lines)?j.lines:[];
   let debit=0,credit=0,partyAR=0,unattributed=0,invalidLine=false;
   let allocatedPartyLines=0,allARLines=0;
   for(const line of lines){
     const d=money(line.debit??0),c=money(line.credit??0);
     if(d===null||c===null||d<0||c<0){invalidLine=true;continue;}
     debit+=d;credit+=c;
     if(String(line.accountCode)!=='1201')continue;
     allARLines++;
     if(line.counterpartyId===partyId){partyAR+=d-c;allocatedPartyLines++;}
     else if(!line.counterpartyId)unattributed++;
   }
   const sourceMatches=(Array.isArray(j.openingSources)?j.openingSources:[])
    .filter(source=>source.partyId===partyId&&source.type==='customer');
   const sourceCents=sourceMatches.map(x=>
     Number.isSafeInteger(x.signedMinor)?x.signedMinor:null);
   const sourceNet=sourceCents.includes(null)?null:sourceCents.reduce((a,b)=>a+b,0);
   return {
    kind:journalKinds.has(j.referenceType)?j.referenceType:'other',
    directlyReferencesCustomer:j.referenceId===partyId||j.counterpartyId===partyId,
    isBalanced:!invalidLine&&lines.length>0&&debit===credit,
    partyAllocated1201LineCount:allocatedPartyLines,
    all1201LineCount:allARLines,
    unattributed1201LineCount:unattributed,
    party1201Direction:invalidLine?'invalid':compare(partyAR),
    party1201EqualsCurrentInvoice:invalidLine?null:eq(partyAR,centsTarget),
    party1201EqualsSignedOpening:invalidLine?null:eq(partyAR,centsOpening),
    openingSourceForCustomerCount:sourceMatches.length,
    openingSourceMatchesPartyAllocated1201:sourceNet!==null&&!invalidLine?
      sourceNet===partyAR:null,
    partyOpeningVersion:[1,2].includes(j.partyOpeningVersion)?j.partyOpeningVersion:null
   };
 });
 return {
   audit:'READ_ONLY_EXCLUDED_CUSTOMER_SOURCE_CLASSIFICATION',
   readOnly:true,
   otherDocumentKinds:documentTypes,
   directPartyJournalKinds:journalTypes,
   otherDocumentCount:docs.length,
   directPartyJournalCount:journals.length,
   directPartyJournalWithParty1201Count:journalTypes.filter(x=>
     x.partyAllocated1201LineCount>0).length,
   directPartyJournalWithoutParty1201Count:journalTypes.filter(x=>
     x.partyAllocated1201LineCount===0).length,
   // A posted opening journal is not an additional transaction to add to
   // an openingBalance-backed projection.
   readyForAutomaticCorrection:false,
   isProofForAccountingMutation:false
 };
}
