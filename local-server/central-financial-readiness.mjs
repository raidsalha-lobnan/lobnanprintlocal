import {InputError} from './sync-domain.mjs';

const valueNumber=(key)=>\`COALESCE(value->>'\${key}','0')\`;
const nonzero=key=>\`(\${valueNumber(key)} !~ '^0(\\.0+)?$')\`;
const financialPrint=['totalPrice','depositPaid','remainingBalance','unitCost']
 .map(nonzero).join(' OR ');
/**
 * Pure read-only readiness measurement. This counts potentially incomplete
 * histories and observed server transfer sizes, but never repairs a balance,
 * claims a payment is verified, or sends customer data in the response.
 *
 * Only a selected initial posting or reversal verifies a complete original
 * ledger; global counts are triage signals, not accounting approval.
 */
export async function readCentralFinancialReadiness(pool,workspace){
 if(typeof workspace!=='string'||!workspace||workspace.length>180)
   throw new InputError('READINESS_WORKSPACE_INVALID',422);
 const client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await client.query(\`
   SELECT
    count(*) FILTER(WHERE entity='invoices')::int AS invoices,
    count(*) FILTER(WHERE entity='invoices' AND value->>'isAccountingPosted'='false')::int AS unposted_invoices,
    count(*) FILTER(WHERE entity='invoices' AND value->>'isAccountingPosted'='false'
      AND (\${nonzero('paidAmount')} OR \${nonzero('basePaidAmount')}))::int AS unposted_with_payment,
    count(*) FILTER(WHERE entity='invoices' AND value->>'isAccountingPosted'='false'
      AND value->>'workflowStatus' IN ('ready','delivered'))::int AS unposted_ready_or_delivered,
    count(*) FILTER(WHERE entity='printOrders')::int AS workshop_orders,
    count(*) FILTER(WHERE entity='printOrders' AND (\${financialPrint}))::int AS workshop_orders_with_money,
    count(*) FILTER(WHERE entity='printOrders' AND COALESCE(value->>'associatedInvoiceId','')<>'')::int AS workshop_linked_to_invoice,
    count(*) FILTER(WHERE entity='vouchers' AND value->>'referenceInvoiceId' IS NOT NULL
      AND value->>'status' IS DISTINCT FROM 'reversed')::int AS active_invoice_linked_vouchers,
    count(*) FILTER(WHERE entity='vouchers' AND value->>'status'='reversed')::int AS reversed_vouchers,
    count(*) FILTER(WHERE entity='vouchers' AND COALESCE(value->>'currency','ILS')<>'ILS'
      AND value->>'status' IS DISTINCT FROM 'reversed')::int AS active_foreign_currency_vouchers,
    COALESCE(SUM(octet_length(value::text)),0)::bigint AS record_bytes
   FROM sync_records
   WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL\`,
   [workspace,['invoices','vouchers','printOrders']]);
  const traffic=await client.query(\`
    SELECT count(*)::int AS event_sample_count,
      COALESCE(SUM(octet_length(changes::text)),0)::bigint AS event_bytes,
      COALESCE(MAX(octet_length(changes::text)),0)::int AS largest_event_bytes
    FROM (
      SELECT changes FROM sync_events
      WHERE workspace=$1 ORDER BY sequence DESC LIMIT 200
    ) recent\`,[workspace]);
  await client.query('COMMIT');
  const r=result.rows[0],t=traffic.rows[0];
  const count=key=>Number(r[key]||0);
  const bytes=key=>Number(r[key]||0);
  const n=Number(t.event_sample_count||0),sample=Number(t.event_bytes||0);
  return {ok:true,readOnly:true,workspace,
    scope:'Financial readiness counts; not a posting authorization or real-device traffic benchmark',
    counts:{
      invoices:count('invoices'),
      unpostedInvoices:count('unposted_invoices'),
      unpostedWithPayment:count('unposted_with_payment'),
      unpostedReadyOrDelivered:count('unposted_ready_or_delivered'),
      workshopOrders:count('workshop_orders'),
      workshopOrdersWithMoney:count('workshop_orders_with_money'),
      workshopLinkedToInvoice:count('workshop_linked_to_invoice'),
      activeInvoiceLinkedVouchers:count('active_invoice_linked_vouchers'),
      reversedVouchers:count('reversed_vouchers'),
      activeForeignCurrencyVouchers:count('active_foreign_currency_vouchers')
    },
    traffic:{financialRecordBytes:bytes('record_bytes'),
      sampledEventCount:n,sampledEventBytes:sample,
      averageEventBytes:n?Math.round(sample/n):0,
      maxEventBytes:Number(t.largest_event_bytes||0),
      sampleLimit:200},
    safeguards:{doesNotMutateDatabase:true,noInvoiceOrCustomerDetailsReturned:true,
      cashAndBankPostingRequiresPerInvoiceVerification:true,
      physicalDeviceTrafficNotYetMeasured:true}
  };
 }catch(e){
  await client.query('ROLLBACK').catch(()=>{});
  throw e;
 }finally{client.release();}
}
