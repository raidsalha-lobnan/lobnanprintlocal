-- Lobnan accounting cross-ledger integrity audit.
-- Non-destructive: every statement executes inside READ ONLY transaction.
-- Usage: psql -X -v ON_ERROR_STOP=1 -d lobnan_main -f scripts/accounting-integrity-audit.sql
-- A balanced trial balance does NOT prove subsidiary balances or account routing.
\pset pager off
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT 'AS_OF' AS check_type, NOW()::text AS detail, NULL::numeric AS discrepancy;

-- Record counts show which workflows actually have evidence to audit.
SELECT 'COUNT_' || entity,COUNT(*)::text,NULL::numeric FROM sync_records
 WHERE workspace='lobnan_main' AND entity IN
 ('invoices','purchases','purchaseReturns','salesReturns','vouchers','expenses',
 'payrollSheets','employeeAdvances','employeeDeductions','employeeIncentives',
 'journalEntries','stockMovements','inventory','parties','treasuries','accounts')
 AND value IS NOT NULL GROUP BY entity ORDER BY entity;

-- No posted journal may be unbalanced, and all account codes must exist in COA.
WITH lines AS (
 SELECT j.record_id AS id,l->>'accountCode' AS account_code,
 COALESCE((l->>'debit')::numeric,0) AS dr,
 COALESCE((l->>'credit')::numeric,0) AS cr
 FROM sync_records j CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries'
)
SELECT 'UNBALANCED_JOURNALS',COUNT(*)::text,SUM(ABS(delta))
 FROM (SELECT id,SUM(dr-cr) AS delta FROM lines GROUP BY id
 HAVING ABS(SUM(dr-cr))>0.005) x;
WITH lines AS (
 SELECT j.record_id,l->>'accountCode' AS account_code
 FROM sync_records j CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries'
)
SELECT 'JOURNAL_UNKNOWN_GL_CODES',COALESCE(string_agg(DISTINCT l.account_code,','),'none'),
 COUNT(*)::numeric FROM lines l LEFT JOIN sync_records a
 ON a.workspace='lobnan_main' AND a.entity='accounts' AND a.value->>'code'=l.account_code
 WHERE a.record_id IS NULL;

-- Account cards: stored amounts must be a projection of general ledger, not an independent truth.
WITH posted AS (
 SELECT l->>'accountCode' AS code,
 SUM(COALESCE((l->>'debit')::numeric,0)-COALESCE((l->>'credit')::numeric,0)) AS delta
 FROM sync_records j CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries' GROUP BY 1
), diffs AS (
 SELECT a.value->>'code' AS code,
 COALESCE((a.value->>'balance')::numeric,0) -
 CASE WHEN a.value->>'type' IN('asset','expense') THEN COALESCE(p.delta,0)
 ELSE -COALESCE(p.delta,0) END AS d
 FROM sync_records a LEFT JOIN posted p ON p.code=a.value->>'code'
 WHERE a.workspace='lobnan_main' AND a.entity='accounts'
)
SELECT 'GENERAL_LEDGER_CARD_DISCREPANCY',COUNT(*) FILTER(WHERE ABS(d)>0.005)::text,
 COALESCE(SUM(ABS(d)),0) FROM diffs;

-- Compare revenue only for POSTED invoices (or invoices that already have
-- posting evidence). QUO-numbered, unposted quotations are not sales.
-- Do not silently lose actual unposted invoices: report them separately.
WITH journal_amount AS (
 SELECT j.value->>'referenceId' AS id,
 SUM(CASE WHEN l->>'accountCode' IN('4101','4102','4103','4201','2103','2104')
 THEN COALESCE((l->>'credit')::numeric,0)-COALESCE((l->>'debit')::numeric,0) ELSE 0 END) AS posted
 FROM sync_records j CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries' AND j.value IS NOT NULL
 AND j.value->>'referenceType' IN('pos_invoice','invoice_correction') GROUP BY 1
)
SELECT 'INVOICES_VS_REVENUE',
 COUNT(*) FILTER(WHERE ABS(COALESCE((i.value->>'baseTotalAmount')::numeric,
   (i.value->>'totalAmount')::numeric)-COALESCE(j.posted,0))>0.005)::text,
 COALESCE(SUM(COALESCE((i.value->>'baseTotalAmount')::numeric,
   (i.value->>'totalAmount')::numeric)-COALESCE(j.posted,0)),0)
 FROM sync_records i LEFT JOIN journal_amount j ON j.id=i.record_id
 WHERE i.workspace='lobnan_main' AND i.entity='invoices' AND i.value IS NOT NULL
 AND (i.value->>'isAccountingPosted'='true' OR j.id IS NOT NULL);

-- Missing posting evidence on a non-quotation is NEVER silently exempted.
-- Other explicitly draft documents can be reviewed under their own workflow;
-- only a recognised, unposted quotation is exempt from sales reconciliation.
SELECT 'UNPOSTED_NON_QUOTATION_INVOICES',
 COUNT(*)::text,NULL::numeric FROM sync_records i
 WHERE i.workspace='lobnan_main' AND i.entity='invoices' AND i.value IS NOT NULL
 AND i.value->>'isAccountingPosted' IS DISTINCT FROM 'true'
 AND COALESCE(i.value->>'invoiceNumber','') NOT LIKE 'QUO-%';

-- A quotation that somehow acquired a revenue posting is anomalous, not exempt.
SELECT 'QUOTATION_UNEXPECTED_LEDGER',COUNT(*)::text,NULL::numeric
 FROM sync_records i WHERE i.workspace='lobnan_main' AND i.entity='invoices'
 AND i.value IS NOT NULL AND COALESCE(i.value->>'invoiceNumber','') LIKE 'QUO-%'
 AND EXISTS(
 SELECT 1 FROM sync_records j WHERE j.workspace=i.workspace
  AND j.entity='journalEntries' AND j.value IS NOT NULL
  AND j.value->>'referenceId'=i.record_id
  AND j.value->>'referenceType' IN('pos_invoice','invoice_correction')
 );

-- An immediate payment embedded inside a purchase is supported by the
-- PURCHASE journal and a treasury withdrawal referenced to the PURCHASE,
-- not a second independent payment journal/treasury movement.
-- The exception is granted ONLY when the whole bundle has matching IDs,
-- party, posting amounts, treasury evidence, balanced journal and currency.
-- A missing/duplicate leg or a normal standalone voucher stays an anomaly.
WITH voucher_evidence AS (
 SELECT v.record_id,v.workspace,v.value,
 (SELECT COUNT(*) FROM sync_records j
  WHERE j.workspace=v.workspace AND j.entity='journalEntries' AND j.value IS NOT NULL
  AND j.value->>'referenceId'=v.record_id
  AND j.value->>'referenceType'=v.value->>'type') AS journals,
 (SELECT COUNT(*) FROM sync_records t
   CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.value->'transactions','[]'::jsonb)) tx
  WHERE t.workspace=v.workspace AND t.entity='treasuries' AND t.value IS NOT NULL
  AND tx->>'referenceId'=v.record_id) AS movements
 FROM sync_records v
 WHERE v.workspace='lobnan_main' AND v.entity='vouchers' AND v.value IS NOT NULL
), purchase_candidates AS (
 SELECT v.*, p.record_id AS purchase_id,p.value AS purchase_value,
 CASE WHEN v.value->>'paymentMethod'='cash' THEN 'cash'
  WHEN v.value->>'paymentMethod' IN('bank_transfer','e_wallet','cheque') THEN 'bank'
  ELSE NULL END AS payment_kind,
 CASE WHEN v.value->>'paymentMethod'='cash' THEN '1101'
  WHEN v.value->>'paymentMethod' IN('bank_transfer','e_wallet','cheque') THEN '1102'
  ELSE NULL END AS ledger_account,
 COALESCE(NULLIF(v.value->>'baseAmount','')::numeric,
   NULLIF(v.value->>'amount','')::numeric) AS base_amount,
 (SELECT COUNT(*) FROM sync_records j
  WHERE j.workspace=v.workspace AND j.entity='journalEntries' AND j.value IS NOT NULL
  AND j.value->>'referenceId'=v.record_id) AS any_own_journals,
 (SELECT COUNT(*) FROM sync_records t WHERE t.workspace=v.workspace
  AND t.entity='treasuries' AND t.value IS NOT NULL
  AND t.value->>'accountCode'=v.value->>'treasuryAccountCode'
  AND ((t.value->>'type'='cash_box')=(v.value->>'paymentMethod'='cash'))
 ) AS matching_treasuries,
 (SELECT COUNT(*) FROM sync_records t
   CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.value->'transactions','[]'::jsonb)) tx
  WHERE t.workspace=v.workspace AND t.entity='treasuries' AND t.value IS NOT NULL
  AND tx->>'referenceId'=p.record_id AND tx->>'voucherNumber'=v.value->>'voucherNumber'
 ) AS linked_legs,
 (SELECT COUNT(*) FROM sync_records t
   CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.value->'transactions','[]'::jsonb)) tx
  WHERE t.workspace=v.workspace AND t.entity='treasuries' AND t.value IS NOT NULL
  AND t.value->>'accountCode'=v.value->>'treasuryAccountCode'
  AND tx->>'referenceId'=p.record_id AND tx->>'voucherNumber'=v.value->>'voucherNumber'
  AND tx->>'referenceType'='purchase' AND tx->>'type'='withdrawal'
  AND NULLIF(tx->>'baseAmount','')::numeric=-
    COALESCE(NULLIF(v.value->>'baseAmount','')::numeric,
      NULLIF(v.value->>'amount','')::numeric)
  AND COALESCE(NULLIF(tx->>'actualAmount','')::numeric,
    NULLIF(tx->>'amount','')::numeric)=NULLIF(v.value->>'amount','')::numeric
  AND tx->>'currency'=v.value->>'currency'
  AND NULLIF(tx->>'exchangeRate','')::numeric=NULLIF(v.value->>'exchangeRate','')::numeric
 ) AS valid_legs
 FROM voucher_evidence v
 JOIN sync_records p ON p.workspace=v.workspace AND p.entity='purchases'
  AND p.value IS NOT NULL AND p.record_id=v.value->>'relatedDocId'
 WHERE v.value->>'relatedDocType'='purchase'
), checked_candidates AS (
 SELECT pc.*,
 (pc.value->>'type'='payment'
  AND pc.value->>'partyId'=COALESCE(NULLIF(pc.purchase_value->>'counterpartyId',''),
    pc.purchase_value->>'supplierId')
  AND pc.value->>'postingVersion' IS DISTINCT FROM '2'
  AND pc.value->>'employeePostingVersion' IS DISTINCT FROM '3'
  AND pc.payment_kind IS NOT NULL AND pc.base_amount>0
  AND pc.value->>'voucherNumber' IS NOT NULL
  AND pc.record_id=CASE WHEN pc.purchase_id LIKE 'pur-mini-%'
    THEN 'vch-mini-'||SUBSTRING(pc.purchase_id FROM 10)||'-'||pc.payment_kind
    ELSE 'vch-'||pc.purchase_id||'-'||pc.payment_kind END
  AND pc.any_own_journals=0 AND pc.movements=0
  AND pc.matching_treasuries=1
  AND pc.linked_legs=1 AND pc.valid_legs=1
 ) AS has_verified_legs
 FROM purchase_candidates pc
), payment_bundles AS (
 SELECT purchase_id,
 BOOL_AND(COALESCE(has_verified_legs,false)) AS all_evidence_valid,
 COUNT(*) FILTER(WHERE payment_kind='cash') AS cash_count,
 COUNT(*) FILTER(WHERE payment_kind='bank') AS bank_count,
 COALESCE(SUM(base_amount),0) AS total_amount,
 COALESCE(SUM(base_amount) FILTER(WHERE payment_kind='cash'),0) AS cash_amount,
 COALESCE(SUM(base_amount) FILTER(WHERE payment_kind='bank'),0) AS bank_amount
 FROM checked_candidates GROUP BY purchase_id
), purchase_journals AS (
 SELECT j.value->>'referenceId' AS purchase_id,
 COUNT(DISTINCT j.record_id) AS journal_count,
 SUM(COALESCE((l->>'debit')::numeric,0)-
     COALESCE((l->>'credit')::numeric,0)) AS balance_delta,
 SUM(CASE WHEN l->>'accountCode'='1101'
   THEN COALESCE((l->>'credit')::numeric,0)-COALESCE((l->>'debit')::numeric,0)
   ELSE 0 END) AS cash_credit,
 SUM(CASE WHEN l->>'accountCode'='1102'
   THEN COALESCE((l->>'credit')::numeric,0)-COALESCE((l->>'debit')::numeric,0)
   ELSE 0 END) AS bank_credit
 FROM sync_records j
 CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries' AND j.value IS NOT NULL
 AND j.value->>'referenceType'='purchase'
 GROUP BY 1
), verified_embedded AS (
 SELECT pc.record_id
 FROM checked_candidates pc
 JOIN payment_bundles pb ON pb.purchase_id=pc.purchase_id
 JOIN sync_records p ON p.workspace=pc.workspace AND p.entity='purchases'
  AND p.record_id=pc.purchase_id AND p.value IS NOT NULL
 JOIN purchase_journals pj ON pj.purchase_id=pc.purchase_id
 WHERE pb.all_evidence_valid AND pb.cash_count<=1 AND pb.bank_count<=1
 AND pj.journal_count=1 AND ABS(pj.balance_delta)<=0.005
 AND ABS(pj.cash_credit-pb.cash_amount)<=0.005
 AND ABS(pj.bank_credit-pb.bank_amount)<=0.005
 AND ABS(COALESCE(NULLIF(p.value->>'basePaidAmount','')::numeric,
   COALESCE(NULLIF(p.value->>'paidAmount','')::numeric,0)*
   COALESCE(NULLIF(p.value->>'exchangeRate','')::numeric,1))
   -COALESCE(NULLIF(p.value->>'paymentVoucherTotalBase','')::numeric,0)
   -pb.total_amount)<=0.005
)
SELECT 'VOUCHER_POSTING_MISMATCH',
 COUNT(*) FILTER(WHERE e.record_id IS NULL
  AND (v.journals<>1 OR v.movements<>1))::text,
 COALESCE(SUM(ABS(v.journals-1)+ABS(v.movements-1))
  FILTER(WHERE e.record_id IS NULL),0)::numeric
 FROM voucher_evidence v LEFT JOIN verified_embedded e ON e.record_id=v.record_id
UNION ALL
SELECT 'COUNT_VERIFIED_EMBEDDED_PURCHASE',COUNT(*)::text,NULL::numeric
 FROM verified_embedded;

-- Critical cross-ledger assertion: AR parent/subcustomer balances vs general ledger.
-- Do not make an automatic balancing entry for this difference.
WITH ar AS (
 SELECT COALESCE(SUM(COALESCE((l->>'debit')::numeric,0)-COALESCE((l->>'credit')::numeric,0)),0) total
 FROM sync_records j CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries' AND l->>'accountCode'='1201'
), parties AS (
 SELECT COALESCE(SUM(COALESCE((value->>'balance')::numeric,0)),0) AS total
 FROM sync_records WHERE workspace='lobnan_main' AND entity='parties'
 AND value->>'type' IN('customer','both')
)
SELECT 'AR_VS_CUSTOMER_SUBLEDGERS',ar.total::text || ' vs ' || parties.total::text,
 ar.total-parties.total FROM ar CROSS JOIN parties;

-- Per-customer allocation of the ACTUAL 1201 journal lines.
-- Includes invoice corrections and payments in their existing journal direction.
-- Opening balances are disclosed separately; never post a balancing entry automatically.
WITH sales_ar AS (
 SELECT COALESCE(NULLIF(i.value->>'subCustomerId',''),i.value->>'customerId') party_id,
 SUM(COALESCE((l->>'debit')::numeric,0)-COALESCE((l->>'credit')::numeric,0)) amount
 FROM sync_records j
 JOIN sync_records i ON i.workspace=j.workspace AND i.entity='invoices'
  AND i.record_id=j.value->>'referenceId'
 CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries'
  AND j.value->>'referenceType' IN('pos_invoice','invoice_correction')
  AND l->>'accountCode'='1201'
 GROUP BY 1
), receipts_ar AS (
 SELECT v.value->>'partyId' party_id,
 SUM(COALESCE((l->>'debit')::numeric,0)-COALESCE((l->>'credit')::numeric,0)) amount
 FROM sync_records j
 JOIN sync_records v ON v.workspace=j.workspace AND v.entity='vouchers'
  AND v.record_id=j.value->>'referenceId'
 CROSS JOIN LATERAL jsonb_array_elements(j.value->'lines') l
 WHERE j.workspace='lobnan_main' AND j.entity='journalEntries'
  AND j.value->>'referenceType'='receipt' AND l->>'accountCode'='1201'
 GROUP BY 1
), posted AS (
 SELECT party_id,SUM(amount) total FROM(
  SELECT * FROM sales_ar UNION ALL SELECT * FROM receipts_ar
 ) e GROUP BY 1
)
SELECT 'CUSTOMER_DETAIL_DIFF_' || (p.value->>'code'),
 COALESCE(p.value->>'name','') || ' (journal allocation vs customer card)',
 ROUND(COALESCE(posted.total,0)+COALESCE((p.value->>'openingBalance')::numeric,0)-
 COALESCE((p.value->>'balance')::numeric,0),2)
FROM sync_records p LEFT JOIN posted ON posted.party_id=p.record_id
WHERE p.workspace='lobnan_main' AND p.entity='parties'
AND ABS(COALESCE(posted.total,0)+COALESCE((p.value->>'openingBalance')::numeric,0)-
 COALESCE((p.value->>'balance')::numeric,0))>0.005
ORDER BY ABS(COALESCE(posted.total,0)+COALESCE((p.value->>'openingBalance')::numeric,0)-
 COALESCE((p.value->>'balance')::numeric,0)) DESC;

-- Stock cross-check, negative inventory is allowed; quantity mismatches aren't.
WITH ledger_qty AS (
 SELECT value->>'itemId' item_id,
 SUM(CASE WHEN value->>'type' LIKE 'in_%' THEN COALESCE((value->>'quantity')::numeric,0)
 WHEN value->>'type' LIKE 'out_%' THEN -COALESCE((value->>'quantity')::numeric,0)
 ELSE 0 END) qty
 FROM sync_records WHERE workspace='lobnan_main' AND entity='stockMovements' AND value IS NOT NULL GROUP BY 1
)
SELECT 'STOCK_QTY_DIFF_' || COALESCE(i.value->>'code',i.record_id),
 COALESCE(i.value->>'name',''),ROUND(COALESCE((i.value->>'stockQuantity')::numeric,0)-COALESCE(q.qty,0),6)
FROM sync_records i LEFT JOIN ledger_qty q ON q.item_id=i.record_id
WHERE i.workspace='lobnan_main' AND i.entity='inventory' AND i.value IS NOT NULL
AND ABS(COALESCE((i.value->>'stockQuantity')::numeric,0)-COALESCE(q.qty,0))>0.000001;

SELECT 'OPENING_STOCK_MOVEMENTS',COUNT(*)::text,NULL::numeric FROM sync_records
WHERE workspace='lobnan_main' AND entity='stockMovements' AND value IS NOT NULL AND value->>'type'='in_opening';

SELECT 'INVENTORY_NEGATIVE_GL',
 COALESCE(value->>'name',''),COALESCE((value->>'balance')::numeric,0)
FROM sync_records WHERE workspace='lobnan_main' AND entity='accounts'
AND value->>'code' IN('1301','1302') AND COALESCE((value->>'balance')::numeric,0)<0;

COMMIT;