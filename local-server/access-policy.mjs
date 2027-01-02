import {sameProductionEvidence} from './atomic-pos-builder.compiled.mjs';
import {fingerprint,InputError} from './sync-domain.mjs';
import {officialInvoiceAmendment} from './invoice-amendments.mjs';
import {validateAtomicInvoicePosting} from './atomic-invoice-posting.mjs';
import {authoritativeAtomicSaleEffect} from './atomic-pos-ledger-scope.mjs';
import {authoritativeMiniSaleSettlementEffect} from './telegram-mini-sale-settlement.mjs';
/**
 * Server-enforced permissions for the single-workspace transitional API.
 * Fail closed: UI-only permissions and user-selected company/branch are not trusted.
 * Roles and users can only be changed by future credential-aware admin endpoints.
 */
const PERMISSIONS={
  invoices:['view_invoices','view_pos'],
  salesReturns:['view_invoices'],
  printOrders:['view_print_orders'],
  inventory:['view_inventory','view_pos'],
  stockMovements:['view_inventory'],
  warehouseOperations:['view_inventory'],
  warehouses:['view_inventory'],
  purchases:['view_inventory'],
  purchaseReturns:['view_inventory'],
  parties:['view_invoices','view_accounting','view_pos'],
  accounts:['view_accounting'],
  journalEntries:['view_accounting'],
  vouchers:['view_accounting'],
  cheques:['view_accounting'],
  chequeActions:['view_accounting'],
  treasuries:['view_accounting'],
  treasuryTransactions:['view_accounting'],
  expenses:['view_accounting'],
  debtClearings:['view_accounting'],
  employees:['view_accounting','view_settings'],
  employeeAdvances:['view_accounting','view_settings'],
  employeeDeductions:['view_accounting','view_settings'],
  employeeIncentives:['view_accounting','view_settings'],
  payrollSheets:['view_accounting','view_settings'],
  dailyEntrySheets:['view_accounting'],
  companies:['view_dashboard','view_settings'],
  branches:['view_dashboard','view_pos','view_settings'],
  settings:['view_settings'],
  users:['view_settings'],
  roles:['view_settings']
};
const FINANCIAL_ENTITIES=new Set([
  'invoices','vouchers','journalEntries','purchases','purchaseReturns',
  'salesReturns','expenses','stockMovements','treasuryTransactions','debtClearings','cheques','chequeActions'
]);
const GLOBAL_ENTITIES=new Set(['settings','users','roles','companies','branches','accounts','parties','inventory','warehouses']);

const denied=(code='ACCESS_DENIED',detail)=>new InputError(code,403,detail);

export async function resolveAccess(pool,workspace,profile,initialAdminId=''){
  if(!profile||profile.status!=='active'||typeof profile.id!=='string')
    throw denied();
  if(!profile.roleId||typeof profile.roleId!=='string')throw denied('ROLE_REQUIRED');
  const result=await pool.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='roles' AND record_id=$2 LIMIT 1",
    [workspace,profile.roleId]);
  const role=result.rows[0]?.value;
  const explicitlyConfiguredAdmin=!!initialAdminId && profile.id===initialAdminId;
  const systemAdmin=role && ['SYS_ADMIN','GEN_MGR'].includes(role.code);
  // No implicit admin grant from a name, email, user id, or unverified role label.
  const admin=!!(explicitlyConfiguredAdmin||systemAdmin);
  if(!admin && !role)throw denied('ROLE_NOT_IMPORTED');
  const permissions=role?.permissions||{};
  const overrides=profile.customPermissions||{};
  function can(key){
    if(Object.prototype.hasOwnProperty.call(overrides,key))
      return overrides[key]===true;
    return admin||permissions[key]===true;
  }
  const accessibleBranches=Array.isArray(profile.allowedBranchIds)
    ? profile.allowedBranchIds.filter(v=>typeof v==='string'):[];

  function branchScope(value,entity){
    if(admin)return true;
    if(!value||typeof value!=='object')return true;
    if(profile.companyId && value.companyId && value.companyId!==profile.companyId)return false;
    const branch=value.branchId||value.defaultBranchId;
    if(branch) return accessibleBranches.includes('*')||accessibleBranches.includes(branch);
    // Missing branch identifiers for financial records need administrator review.
    return GLOBAL_ENTITIES.has(entity) || accessibleBranches.includes('*');
  }

  function canRead(entity,value,id){
    if(!Object.prototype.hasOwnProperty.call(PERMISSIONS,entity))return false;
    if(entity==='users' && id===profile.id)return true;
    if(entity==='roles' && id===profile.roleId)return true;
    if(entity==='settings'){
      // Every authenticated active user needs the public, sanitized workspace
      // identity and print assets. Server response filtering hides admin secrets.
      return branchScope(value,entity);
    }
    if(entity==='users'||entity==='roles'){
      return can('view_settings')&&branchScope(value,entity);
    }
    if(!can('view'))return false;
    if(!PERMISSIONS[entity].some(can))return false;
    return branchScope(value,entity);
  }

  function canChange(entity,value,previous){
    if(!Object.prototype.hasOwnProperty.call(PERMISSIONS,entity))return false;
    if(entity==='users'||entity==='roles'||entity==='cheques')return false;
    if(entity==='chequeActions'&&(
      previous!==null||!value||!can('view_accounting')||!can('add')||
      !(['receive_transfer'].includes(value.kind)
        ?can('create_receipt')&&can('create_payment')
        :['receive'].includes(value.kind)
        ?can('create_receipt')
        :['issue','deliver','endorse'].includes(value.kind)
        ?can('create_payment')
        :value.kind==='reverse_clearance'?can('transfer_funds')&&can('edit'):can('transfer_funds'))
    ))return false;
    if(value===null && FINANCIAL_ENTITIES.has(entity))return false;
    // Official invoices allow descriptive amendments only; money and posted
    // financial dimensions remain protected by the domain service.
    if((previous?.isOfficial === true || previous?.isAccountingPosted === true) && entity==='invoices' &&
       !officialInvoiceAmendment(previous,value).allowed)return false;
    if(!canRead(entity,value||previous,null))return false;
    if(!branchScope(value,entity)||!branchScope(previous,entity))return false;
    // Financial and configuration writes require explicit role permissions.
    const isNew=previous==null;
    if(!can(isNew?'add':'edit'))return false;
    if(entity==='vouchers' && !can('create_receipt')&&!can('create_payment'))return false;
    if(entity==='vouchers' && value?.voucherNumber==='AUTO-PAYMENT'&&!can('create_payment'))return false;
    if(entity==='treasuryTransactions'&&!can('transfer_funds')&&!can('create_receipt')&&!can('create_payment'))return false;
    if(entity==='settings'&&!can('view_settings'))return false;
    return true;
  }

  // Financial revisions use a separate server-only command, not ordinary sync.
  function canReviseInvoice(previous,proposed){
    // Authorized invoice editors need not receive journal-ledger visibility:
    // the service alone computes and posts balancing entries atomically.
    if(!previous||!proposed||!can('edit'))return false;
    if(!canRead('invoices',previous,previous.id))return false;
    if(!canRead('invoices',proposed,proposed.id))return false;
    return branchScope(previous,'invoices')&&branchScope(proposed,'invoices');
  }
  function canDeleteInvoice(invoice){return !!invoice && can('soft_delete') && canRead('invoices',invoice,invoice.id);}
  function canDeletePurchase(invoice){return !!invoice && can('soft_delete') && canRead('purchases',invoice,invoice.id);}
  return {profile,admin,role,can,canRead,canChange,canReviseInvoice,canDeleteInvoice,canDeletePurchase};
}

export function filterSnapshot(snapshot,access){
  return {...snapshot,records:snapshot.records.filter(row=>
    access.canRead(row.entity,row.value,row.id))};
}

export function filterEvents(events,access){
  return events.map(event=>({...event,changes:event.changes.filter(change=>
    // Legacy events lack a branch snapshot on tombstones: do not disclose
    // deleted record identities to a user whose branch cannot be verified.
    (change.value !== null || access.admin || (['invoices','purchases','vouchers'].includes(change.entity) && change.deletionScope && access.canRead(change.entity,change.deletionScope,change.id))) &&
    access.canRead(change.entity,change.value===null && change.deletionScope ? change.deletionScope : change.value,change.id))}));
}

/**
 * A cashier allowed to create catalog items may supply their opening stock
 * ONLY in the very same transaction as that new item. This does not grant a
 * general inventory-adjustment or stock-transfer permission.
 */
export function authorizedAtomicOpeningStock(access,command,change,previous){
  if(previous!==null||change?.entity!=='stockMovements')return false;
  if(!access?.can?.('view')||!access.can('view_pos')||!access.can('add'))return false;
  const v=change.value;
  if(!v||v.type!=='in_opening'||v.referenceType!=='opening'||
     typeof v.itemId!=='string'||!v.itemId||
     Number(v.balanceBefore)!==0)return false;
  const qty=Number(v.quantity),price=Number(v.unitPrice),total=Number(v.totalValue);
  if(!Number.isFinite(qty)||qty<=0||!Number.isFinite(price)||price<0||
     !Number.isFinite(total)||Math.abs(qty*price-total)>0.01)return false;
  const matching=command.changes.filter(c=>
    c.entity==='inventory'&&c.id===v.itemId&&c.value&&
    c.expectedVersion===0);
  if(matching.length!==1)return false;
  const item=matching[0].value;
  if(!access.canChange('inventory',item,null))return false;
  if(String(item.code||'')!==String(v.itemCode||'')||
     String(item.category||'')!==String(v.category||'')||
     Number(item.stockQuantity)!==qty||
     Math.abs(Number(item.purchasePrice||0)-price)>0.00001)return false;
  return v.referenceNumber==='OP-'+item.code;
}

export async function authorizeCommand(pool,workspace,access,command,options={}){
  if(!command||!Array.isArray(command.changes)||command.changes.length===0||
     command.changes.length>80)throw denied('INVALID_COMMAND');
  // Never trust a mini-sale privilege marker supplied by the public sync API.
  // Only the internal authenticated Telegram route passes this private option.
  if(command.miniSaleSettlement===true&&options.trustedTelegramMiniSale!==true)
   throw denied('MINI_SALE_SETTLEMENT_REQUIRES_SERVER');
  // A confirmed command may be retried after session expiry. Replays must
  // match the same exact request and be owned by the same authenticated user.
  const previousCommand=await pool.query(
    'SELECT fingerprint,actor_id FROM sync_commands WHERE workspace=$1 AND command_id=$2',
    [workspace,command.id]);
  if(previousCommand.rows.length){
    const previous=previousCommand.rows[0];
    if(previous.actor_id!==access.profile.id)throw denied('COMMAND_OWNER_MISMATCH');
    if(previous.fingerprint!==fingerprint(command))throw denied('IDEMPOTENCY_KEY_REUSED');
    return;
  }
  // A POS-only user may persist the *derived evidence* of a fully validated
  // posted sale, but cannot create arbitrary standalone journals or movements.
  const atomicSale=!!command.atomicInvoiceId &&
    validateAtomicInvoicePosting(command)===true;
  const atomicInvoice=atomicSale?command.changes.find(c=>
    c.entity==='invoices'&&c.id===command.atomicInvoiceId)?.value:null;
  const isPosOperator=atomicSale&&access.can('view')&&access.can('view_pos')&&
    access.can('add')&&!!atomicInvoice&&
    access.canRead('invoices',atomicInvoice,command.atomicInvoiceId);
  for(const change of command.changes){
    if(!change || typeof change.id!=='string'||!change.id ||
       typeof change.entity!=='string')throw denied();
    const row=await pool.query(
      'SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
      [workspace,change.entity,change.id]);
    const previous=row.rows[0]?.value||null;
    // A posted invoice's financial modification must go through the central
    // revision API. This is a ledger safeguard, NOT a missing role permission.
    if(change.entity==='invoices'&&change.value!==null&&(previous?.isOfficial===true||previous?.isAccountingPosted===true)&&
       !officialInvoiceAmendment(previous,change.value).allowed)
      throw new InputError('OFFICIAL_INVOICE_REQUIRES_FINANCIAL_REVISION',409,{
        entity:'invoices',id:change.id,
        reason:'Posted financial fields cannot be updated through ordinary sync'
      });
    let restrictedPosEffect=isPosOperator&&previous===null&&
      ['journalEntries','stockMovements'].includes(change.entity)&&
      change.value!==null;
    if(isPosOperator&&['parties','inventory'].includes(change.entity)){
      // This pure check rejects metadata edits, wrong debtor IDs and any
      // quantity/debt delta not justified by the validated invoice bundle.
      authoritativeAtomicSaleEffect(command,change,previous);
      restrictedPosEffect=true;
    }
    const trustedReceiptEffect=options.trustedTelegramMiniSale===true&&
      isPosOperator&&command.miniSaleSettlement===true&&
      ['accounts','treasuries','vouchers'].includes(change.entity);
    if(trustedReceiptEffect){
      if(['accounts','treasuries'].includes(change.entity))
        authoritativeMiniSaleSettlementEffect(command,change,previous);
      if(change.entity==='vouchers'&&previous!==null)
        throw denied('MINI_SALE_RECEIPT_ALREADY_EXISTS');
      // The operator may commit only derived evidence that the trusted
      // accounting service constructed for this exact signed session.
    }
    if(change.entity==='chequeActions'){
      const action=change.value||{};
      if(!access.admin&&(!action.branchId||
         !Array.isArray(access.profile.allowedBranchIds)||
         !(access.profile.allowedBranchIds.includes('*')||
           access.profile.allowedBranchIds.includes(action.branchId))))
        throw denied('CHEQUE_BRANCH_SCOPE_DENIED');
      // Authorize the actual cheque and parties, not just the user-supplied
      // branch marker on an action. Never move another branch's cheque.
      const existing=await pool.query(
        "SELECT value FROM sync_records WHERE workspace=$1 AND entity='cheques' AND record_id=$2",
        [workspace,action.chequeId]);
      const cheque=existing.rows[0]?.value;
      if(cheque&&!access.canRead('cheques',cheque,action.chequeId))
        throw denied('CHEQUE_OTHER_BRANCH_ACCESS_DENIED');
      if(cheque&&action.branchId!==cheque.branchId)
        throw denied('CHEQUE_BRANCH_MISMATCH');
      if(action.kind==='receive_transfer'){
        if(!access.can('create_receipt')||!access.can('create_payment'))
          throw denied('CHEQUE_TRANSFER_BOTH_PERMISSIONS_REQUIRED');
        const ids=[
          {entity:'parties',id:action.sourceId},
          {entity:action.targetType==='employee'?'employees':
            action.targetType==='expense'?'expenses':'parties',id:action.targetId},
          ...(['employee','expense'].includes(action.targetType)?
             [{entity:'expenses',id:action.expenseId}]:[])
        ];
        for(const reference of ids){
          if(typeof reference.id!=='string'||!reference.id)
            throw denied('CHEQUE_TRANSFER_REFERENCE_REQUIRED');
          const item=await pool.query(
            'SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
            [workspace,reference.entity,reference.id]);
          if(!item.rows[0]?.value||!access.canRead(reference.entity,item.rows[0].value,reference.id))
            throw denied('CHEQUE_TRANSFER_PARTY_NOT_VISIBLE');
        }
      }
      const existingHolderIsParty=cheque?.holderId&&
        ['supplier','customer'].includes(cheque.holderType||'supplier');
      for(const id of [action.customerId,action.supplierId,
        cheque?.sourceCustomerId,cheque?.sourceSupplierId,cheque?.supplierId,
        existingHolderIsParty?cheque.holderId:null].filter(Boolean)){
        const source=await pool.query(
          "SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
          [workspace,id]);
        if(!source.rows[0]?.value||!access.canRead('parties',source.rows[0].value,id))
          throw denied('CHEQUE_PARTY_NOT_VISIBLE');
      }
      if(cheque?.targetExpenseId){
        const linked=await pool.query(
          "SELECT value FROM sync_records WHERE workspace=$1 AND entity='expenses' AND record_id=$2",
          [workspace,cheque.targetExpenseId]);
        if(!linked.rows[0]?.value||
          !access.canRead('expenses',linked.rows[0].value,cheque.targetExpenseId))
          throw denied('CHEQUE_LINKED_EXPENSE_NOT_VISIBLE');
      }
      if(cheque?.holderType==='employee'&&cheque.holderId){
        const linked=await pool.query(
          "SELECT value FROM sync_records WHERE workspace=$1 AND entity='employees' AND record_id=$2",
          [workspace,cheque.holderId]);
        if(!linked.rows[0]?.value||
          !access.canRead('employees',linked.rows[0].value,cheque.holderId))
          throw denied('CHEQUE_LINKED_EMPLOYEE_NOT_VISIBLE');
      }
      const code=action.bankTreasuryCode||cheque?.bankTreasuryCode;
      if(code){
        const bank=await pool.query(
          "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value->>'accountCode'=$2",
          [workspace,code]);
        if(bank.rows.length!==1||!access.canRead('treasuries',bank.rows[0].value,bank.rows[0].record_id))
          throw denied('CHEQUE_BANK_NOT_VISIBLE');
      }
    }
    if(change.entity==='inventory'&&!atomicSale&&change.value?.productionCostVersions!==undefined&&!access.admin&&!sameProductionEvidence(change.value.productionCostVersions,previous?.productionCostVersions||[]))throw denied('PRODUCTION_CATALOG_ADMIN_REQUIRED');
    if(command.id?.startsWith('financial-opening-')&&!access.admin)throw denied('FINANCIAL_OPENING_ADMIN_REQUIRED');
    if(command.id?.startsWith('party-opening-')&&!access.admin)throw denied('PARTY_OPENING_ADMIN_REQUIRED');
    if(command.id?.startsWith('treasury-standalone-')){
     const request=command.changes.find(c=>c.entity==='journalEntries'&&c.value?.treasuryStandaloneVersion===1)?.value?.treasuryStandaloneRequest;
     if(!request||!access.can('view_accounting')||!access.can('transfer_funds')||!access.can(request.operationType==='deposit'?'create_receipt':'create_payment'))throw denied('TREASURY_STANDALONE_PERMISSION_DENIED');
    }
    if(command.id?.startsWith('treasury-transfer-')&&!access.can('transfer_funds'))throw denied('TREASURY_TRANSFER_PERMISSION_DENIED');
    if(!access.canChange(change.entity,change.value,previous)&&
       !authorizedAtomicOpeningStock(access,command,change,previous)&&
       !restrictedPosEffect&&!trustedReceiptEffect)
      throw denied('ENTITY_PERMISSION_DENIED',{
        entity:change.entity,id:change.id,
        operation:previous===null?'add':'edit',
        requiredPermission:previous===null?'add':'edit',
        acceptableSections:PERMISSIONS[change.entity]||[],
        roleId:access.profile.roleId,
        branchId:(change.value||previous)?.branchId||null
      });
  }
}
