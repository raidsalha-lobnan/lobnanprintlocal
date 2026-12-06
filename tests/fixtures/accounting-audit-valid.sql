-- SYNTHETIC-ONLY data for scripts/test-accounting-audits-isolated.ps1.
-- This is NOT a production migration and must never be applied to lobnan_main.
CREATE TABLE sync_records(
 workspace text NOT NULL,
 entity text NOT NULL,
 record_id text NOT NULL,
 value jsonb,
 PRIMARY KEY(workspace,entity,record_id)
);

INSERT INTO sync_records(workspace,entity,record_id,value) VALUES
('lobnan_main','accounts','gl-1102','{"code":"1102","type":"asset","balance":-3219}'),
('lobnan_main','accounts','gl-1301','{"code":"1301","type":"asset","balance":3219}'),
('lobnan_main','accounts','gl-1201','{"code":"1201","type":"asset","balance":100}'),
('lobnan_main','accounts','gl-4101','{"code":"4101","type":"revenue","balance":100}'),
('lobnan_main','parties','cust1','{"code":"CUST-TEST","type":"customer","balance":100,"name":"Synthetic customer"}'),
('lobnan_main','parties','sup1','{"code":"SUPP-TEST","type":"supplier","balance":0,"name":"Synthetic supplier"}'),
('lobnan_main','invoices','inv-posted','{"id":"inv-posted","invoiceNumber":"INV-TEST","isAccountingPosted":true,"totalAmount":100,"baseTotalAmount":100,"customerId":"cust1"}'),
('lobnan_main','invoices','quote-unposted','{"id":"quote-unposted","invoiceNumber":"QUO-0001","status":"unpaid","type":"pos","isAccountingPosted":false,"totalAmount":1451,"customerId":"cust1"}'),
('lobnan_main','invoices','deleted-invoice',NULL),
('lobnan_main','inventory','item1','{"id":"item1","code":"ITEM-1","stockQuantity":0,"name":"Synthetic item"}'),
('lobnan_main','stockMovements','deleted-stock',NULL),
('lobnan_main','stockMovements','out-zero','{"id":"out-zero","itemId":"item1","type":"out_sale","quantity":0,"sourceInvoiceId":"inv-posted"}'),
('lobnan_main','treasuries','bank1','{"id":"bank1","accountCode":"CASH-1102","type":"bank_app","transactions":[{"id":"m1","referenceId":"pur-fixture","referenceType":"purchase","type":"withdrawal","baseAmount":-3219,"amount":3219,"currency":"ILS","exchangeRate":1,"voucherNumber":"PAY-PUR-TEST-B"}]}'),
('lobnan_main','purchases','pur-fixture','{"id":"pur-fixture","supplierId":"sup1","counterpartyId":"sup1","paidAmount":3219,"basePaidAmount":3219,"exchangeRate":1}'),
('lobnan_main','vouchers','vch-pur-fixture-bank','{"id":"vch-pur-fixture-bank","voucherNumber":"PAY-PUR-TEST-B","type":"payment","partyId":"sup1","paymentMethod":"bank_transfer","amount":3219,"baseAmount":3219,"currency":"ILS","exchangeRate":1,"treasuryAccountCode":"CASH-1102","relatedDocType":"purchase","relatedDocId":"pur-fixture"}'),
('lobnan_main','journalEntries','j-purchase','{"id":"j-purchase","referenceType":"purchase","referenceId":"pur-fixture","lines":[{"accountCode":"1301","debit":3219,"credit":0},{"accountCode":"1102","debit":0,"credit":3219}]}'),
('lobnan_main','journalEntries','j-sales','{"id":"j-sales","referenceType":"pos_invoice","referenceId":"inv-posted","lines":[{"accountCode":"1201","debit":100,"credit":0},{"accountCode":"4101","debit":0,"credit":100}]}');
