import React, { useState } from 'react';
import {AccountingBooksPanels} from './AccountingBooksPanels';
import {bookMoney,makeTrialBalance} from '../utils/accountingBooks';
import {isManualJournalAccountEligible} from '../sync-next/manualJournalPosting.mjs';
import type {ManualJournalQueueAudit} from '../sync-next/manualJournalQueueAudit';
import {describeManualJournalLedgerReadiness, type ManualJournalLedgerReadinessReport} from '../sync-next/manualJournalLedgerReadiness';
import {describeSubledgerFindingKind, type SubledgerAuditCountReport} from '../sync-next/subledgerAuditCounts';
import { DateInput } from '../components/common/DateInput';
import { useAccounting } from '../context/AccountingContext';
import { Account, AccountType, JournalEntry } from '../types';
import {
  BookOpenCheck,
  Plus,
  Filter,
  CheckCircle,
  AlertCircle,
  FileSpreadsheet,
  ListOrdered,
  Layers,
  ArrowDownLeft,
  ArrowUpRight,
  TrendingUp,
  Search
} from 'lucide-react';

export const AccountingView: React.FC = () => {
  const { accounts, journalEntries, addJournalEntry, addAccount, settings, unifiedRepository } = useAccounting();

  const [activeTab, setActiveTabState] = useState<'chart' | 'journal' | 'ledger' | 'trial'>(() => {
    try {
      const saved = localStorage.getItem('accounting_active_subtab');
      if (saved && ['chart', 'journal', 'ledger', 'trial'].includes(saved)) {
        return saved as any;
      }
    } catch {}
    return 'journal';
  });

  const setActiveTab = React.useCallback((tab: 'chart' | 'journal' | 'ledger' | 'trial') => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('accounting_active_subtab', tab);
    } catch {}
  }, []);

  const [selectedLedgerAccount, setSelectedLedgerAccountState] = useState<string>(() => {
    try {
      return localStorage.getItem('accounting_selected_ledger') || '1101';
    } catch {}
    return '1101';
  });

  const setSelectedLedgerAccount = React.useCallback((acc: string) => {
    setSelectedLedgerAccountState(acc);
    try {
      localStorage.setItem('accounting_selected_ledger', acc);
    } catch {}
  }, []);
  const chartTrial=React.useMemo(()=>makeTrialBalance(journalEntries,accounts),[journalEntries,accounts]);
  const chartRowsByCode=React.useMemo(()=>new Map(chartTrial.rows.map(row=>[row.code,row])),[chartTrial]);
  const [showNewEntryModal, setShowNewEntryModal] = useState(false);
  const [entryError, setEntryError] = useState('');
  const [postingEntry,setPostingEntry]=useState(false);
  const manualEntryInFlight=React.useRef(false);
  const manualEntryAccounts=React.useMemo(()=>accounts.filter(
    isManualJournalAccountEligible),[accounts]);
  const [manualQueueAudit,setManualQueueAudit]=useState<ManualJournalQueueAudit|null>(null);
  const [manualQueueAuditError,setManualQueueAuditError]=useState('');
  const [manualQueueAuditing,setManualQueueAuditing]=useState(false);
  const manualAuditInFlight=React.useRef(false);
  const inspectManualQueue=async()=>{
    if(manualAuditInFlight.current)return;
    manualAuditInFlight.current=true;
    setManualQueueAuditing(true);
    setManualQueueAuditError('');
    try{
      if(!unifiedRepository)throw Error('لم تجهز قاعدة البيانات المحلية بعد.');
      // Reads local outbox only. No network or financial write is issued.
      const audit=await unifiedRepository.inspectManualJournalQueueReadOnly();
      setManualQueueAudit(audit);
    }catch(error){
      setManualQueueAudit(null);
      setManualQueueAuditError('تعذر فحص طابور هذا الجهاز: '+String(error));
    }finally{
      manualAuditInFlight.current=false;
      setManualQueueAuditing(false);
    }
  };
  const [manualLedgerReport,setManualLedgerReport]=useState<ManualJournalLedgerReadinessReport|null>(null);
  const [manualLedgerError,setManualLedgerError]=useState('');
  const [manualLedgerAuditing,setManualLedgerAuditing]=useState(false);
  const ledgerAuditInFlight=React.useRef(false);
  const inspectManualLedger=async()=>{
    if(ledgerAuditInFlight.current)return;
    ledgerAuditInFlight.current=true;
    setManualLedgerAuditing(true);
    setManualLedgerError('');
    try{
      if(!unifiedRepository)throw Error('قاعدة الجهاز غير جاهزة.');
      // Exactly one authenticated admin GET; PostgreSQL uses a READ ONLY snapshot.
      // Never request a full invoice/bootstrap download or submit a sync command.
      const report=await unifiedRepository.inspectPostgresManualJournalLedgerReadinessReadOnly();
      setManualLedgerReport(report);
    }catch(error){
      setManualLedgerReport(null);
      setManualLedgerError('تعذر تدقيق أستاذ PostgreSQL (قد يتطلب صلاحية المدير): '+String(error));
    }finally{
      ledgerAuditInFlight.current=false;
      setManualLedgerAuditing(false);
    }
  };

  const [subledgerReport,setSubledgerReport]=useState<SubledgerAuditCountReport|null>(null);
  const [subledgerError,setSubledgerError]=useState('');
  const [subledgerAuditing,setSubledgerAuditing]=useState(false);
  const subledgerAuditInFlight=React.useRef(false);
  const inspectSubledger=async()=>{
    if(subledgerAuditInFlight.current)return;
    subledgerAuditInFlight.current=true;
    setSubledgerAuditing(true);
    setSubledgerError('');
    try{
      if(!unifiedRepository)throw Error('قاعدة الجهاز غير جاهزة.');
      const result=await unifiedRepository.inspectPostgresSubledgerCountsReadOnly();
      setSubledgerReport(result);
    }catch(error){
      setSubledgerReport(null);
      setSubledgerError(String(error).includes('SUBLEDGER_AUDIT_API_UPDATE_REQUIRED')
        ?'نسخة خدمة API لا تتضمن تصنيف الملاحظات الجديد. حدّث خدمة API إلى إصدار البرنامج المعتمد، ثم أعد الفحص.'
        :'تعذر فحص الدفاتر الفرعية (يتطلب صلاحية المدير): '+String(error));
    }finally{
      subledgerAuditInFlight.current=false;
      setSubledgerAuditing(false);
    }
  };

  const [showNewAccountModal, setShowNewAccountModal] = useState(false);

  // New Journal Entry Form State
  const [entryDate, setEntryDate] = useState(new Date().toISOString().split('T')[0]);
  const [entryDesc, setEntryDesc] = useState('');
  const [entryLines, setEntryLines] = useState<Array<{ accountCode: string; debit: number; credit: number; desc: string }>>([
    { accountCode: '', debit: 0, credit: 0, desc: '' },
    { accountCode: '', debit: 0, credit: 0, desc: '' }
  ]);

  // New Account Form State
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<AccountType>('expense');
  const [newAccDesc, setNewAccDesc] = useState('');
  const [newAccOpening,setNewAccOpening]=useState(0);
  const [newAccSaving,setNewAccSaving]=useState(false);

  // Total debits and credits in manual entry
  const totalDebit = entryLines.reduce((acc, l) => acc + (Number(l.debit) || 0), 0);
  const totalCredit = entryLines.reduce((acc, l) => acc + (Number(l.credit) || 0), 0);
  const validAmount = (n: number) => Number.isFinite(Number(n)) &&
    Number(n) >= 0 && Number.isSafeInteger(Math.round(Number(n)*100)) &&
    Math.abs(Number(n)*100-Math.round(Number(n)*100))<1e-6;
  const entryLinesValid=entryLines.length>=2&&entryLines.every(l=>
    manualEntryAccounts.some(a=>a.code===l.accountCode) &&
    validAmount(l.debit) && validAmount(l.credit) &&
    ((Number(l.debit)>0&&Number(l.credit)===0)||(Number(l.credit)>0&&Number(l.debit)===0))
  );
  const isBalanced = entryLinesValid&&Math.round(totalDebit*100)===Math.round(totalCredit*100)&&totalDebit>0;

  const handleAddLine = () => {
    setEntryLines([...entryLines, { accountCode: '', debit: 0, credit: 0, desc: '' }]);
  };

  const handleRemoveLine = (index: number) => {
    if (entryLines.length > 2) {
      setEntryLines(entryLines.filter((_, idx) => idx !== index));
    }
  };

  const handleLineChange = (index: number, field: string, value: any) => {
    setEntryLines(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const handleSubmitEntry=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(manualEntryInFlight.current)return;
    if(!isBalanced||!entryDesc.trim()){
      setEntryError('أكمل البيان وحدد حسابين مسموحين على الأقل، ويجب أن يتساوى المدين والدائن.');
      return;
    }
    manualEntryInFlight.current=true;
    setPostingEntry(true);
    setEntryError('');
    try{
      await addJournalEntry({
        date:entryDate,description:entryDesc,referenceType:'manual',
        lines:entryLines.map(l=>{
          const acc=manualEntryAccounts.find(a=>a.code===l.accountCode);
          return {accountCode:l.accountCode,accountName:acc?.name||'',
            debit:Number(l.debit)||0,credit:Number(l.credit)||0,
            description:l.desc||entryDesc};
        })
      });
      setShowNewEntryModal(false);
      setEntryDesc('');
      setEntryLines([
        {accountCode:'',debit:0,credit:0,desc:''},
        {accountCode:'',debit:0,credit:0,desc:''}
      ]);
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      setEntryError(message.includes('MANUAL_JOURNAL_LEDGER_BASELINE_REVIEW')
        ?'رصيد الحساب لا يطابق قيوده التاريخية؛ يلزم فحص محاسبي قبل إنشاء القيد. لم يتغير شيء.'
        :message.includes('MANUAL_JOURNAL_CONTROL_ACCOUNT')
        ?'حسابات الصناديق والبنوك والذمم والمخزون تتطلب سندًا أو إجراءً ماليًا مخصصًا، ولا تقبل قيدًا يدويًا مباشرًا.'
        :'فشل الحفظ المحلي، وبقي القيد غير معتمد. '+message);
    }finally{
      manualEntryInFlight.current=false;
      setPostingEntry(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccCode || !newAccName||newAccSaving) return;
    setNewAccSaving(true);
    try{await addAccount({
      code: newAccCode,
      name: newAccName,
      type: newAccType,
      description: newAccDesc,
      initialBalance: ['asset','liability','equity'].includes(newAccType)?newAccOpening:0
    });}catch(e){alert(e instanceof Error?e.message:String(e));return;}finally{setNewAccSaving(false);}
    setNewAccOpening(0);
    setShowNewAccountModal(false);
    setNewAccCode('');
    setNewAccName('');
    setNewAccDesc('');
  };

  const getAccountTypeLabel = (type: AccountType) => {
    switch (type) {
      case 'asset': return { label: 'أصول', class: 'bg-emerald-50 text-emerald-700' };
      case 'liability': return { label: 'خصوم (التزامات)', class: 'bg-rose-50 text-rose-700' };
      case 'equity': return { label: 'حقوق ملكية', class: 'bg-purple-50 text-purple-700' };
      case 'revenue': return { label: 'إيرادات', class: 'bg-sky-50 text-sky-700' };
      case 'expense': return { label: 'مصروفات', class: 'bg-amber-50 text-amber-700' };
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Tab Navigation */}
      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <BookOpenCheck className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">النظام المحاسبي ودفاتر اليومية والأستاذ</h2>
            <p className="text-[10px] text-slate-400 font-light">نظام القيد المزدوج المتوازن، شجرة الحسابات، وميزان المراجعة</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-slate-100 p-0.5 rounded-md flex items-center text-xs font-semibold">
            <button
              onClick={() => setActiveTab('journal')}
              className={`px-2.5 py-1 rounded transition-all cursor-pointer text-xs ${
                activeTab === 'journal' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              دفتر اليومية العامة
            </button>
            <button
              onClick={() => setActiveTab('chart')}
              className={`px-2.5 py-1 rounded transition-all cursor-pointer text-xs ${
                activeTab === 'chart' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              دليل الحسابات
            </button>
            <button
              onClick={() => setActiveTab('ledger')}
              className={`px-2.5 py-1 rounded transition-all cursor-pointer text-xs ${
                activeTab === 'ledger' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              دفتر الأستاذ
            </button>
            <button
              onClick={() => setActiveTab('trial')}
              className={`px-2.5 py-1 rounded transition-all cursor-pointer text-xs ${
                activeTab === 'trial' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ميزان المراجعة
            </button>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={inspectManualQueue}
              disabled={manualQueueAuditing}
              title="قراءة طابور القيود على الجهاز الحالي فقط؛ لا حذف ولا تعديل ولا إرسال للشبكة"
              className="px-3 py-1.5 text-xs rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {manualQueueAuditing?'جارٍ فحص الطابور...':'فحص القيود القديمة على هذا الجهاز'}
            </button>
            <button
              type="button"
              onClick={inspectManualLedger}
              disabled={manualLedgerAuditing}
              title="مقارنة أرصدة حسابات الأستاذ مع القيود المعتمدة في PostgreSQL؛ قراءة فقط دون بيانات مالية"
              className="px-3 py-1.5 text-xs rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {manualLedgerAuditing?'جارٍ تدقيق الأستاذ...':'مطابقة أستاذ PostgreSQL (قراءة فقط)'}
            </button>
            <button type="button" onClick={inspectSubledger}
              disabled={subledgerAuditing}
              title="فحص أولي لملاحظات ربط الدفاتر الفرعية؛ قراءة فقط دون أسماء أو مبالغ"
              className="px-3 py-1.5 text-xs rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {subledgerAuditing?'جارٍ فحص الدفاتر الفرعية...':'فحص ترابط الدفاتر الفرعية (قراءة فقط)'}
            </button>
          <button
            onClick={() => setShowNewEntryModal(true)}
            disabled={manualEntryAccounts.length===0}
            title={manualEntryAccounts.length===0
              ?'لا توجد حسابات غير محمية مؤهلة للقيد اليدوي. حسابات العملاء والموردين والخزائن والمخزون محمية عمدًا.'
              :'إنشاء قيد يدوي للحسابات غير المحمية فقط'}
            className="flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3 py-1.5 rounded-md shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>قيد يومية يدوي</span>
          </button>
          </div>
        </div>
      </div>

      {activeTab==='journal'&&accounts.length>0&&manualEntryAccounts.length===0&&(
        <div className="border border-slate-200 rounded-md p-2.5 text-xs text-slate-600" role="status">
          لا توجد حسابات مؤهلة لقيد اليومية اليدوي في شجرة الحسابات الحالية.
          الحسابات النظامية والذمم والخزائن والمخزون لا يمكن استعمالها كطريقة التفاف على مساراتها المحاسبية المعتمدة.
          لن ننشئ قيودًا أو حسابات بديلة تلقائيًا.
        </div>
      )}

      {activeTab==='journal'&&manualQueueAudit&&(
        <div className="border border-slate-200 rounded-md p-2.5 text-xs text-slate-700">
          <strong>فحص قراءة فقط لطابور هذا الجهاز:</strong>
          {' '}أوامر قيود يدوية قديمة: {manualQueueAudit.legacyManualCount}
          {' '} (معلقة: {manualQueueAudit.legacyPendingCount}،
          متعارضة أو مرفوضة: {manualQueueAudit.legacyBlockedCount}).
          {' '}أوامر بالصيغة المركزية: {manualQueueAudit.atomicV1Count}.
          <div className="text-slate-500 mt-1">
            لم يتغير أي قيد أو رصيد أو أمر مزامنة. هذا الفحص لا يشمل الأجهزة الأخرى ولا يؤكد اعتماد PostgreSQL.
          </div>
        </div>
      )}
      {activeTab==='journal'&&manualQueueAuditError&&(
        <div className="text-xs text-rose-700" role="alert">{manualQueueAuditError}</div>
      )}

      {activeTab==='journal'&&manualLedgerReport&&(
        <div className="border border-slate-200 rounded-md p-3 text-xs text-slate-700" role="status">
          <strong>فحص أرصدة الأستاذ على PostgreSQL (قراءة فقط):</strong>
          {' '}إجمالي سجلات الحسابات: {manualLedgerReport.counts.accountRecords}،
          سجلات القيود: {manualLedgerReport.counts.journalRecords}،
          حسابات محمية: {manualLedgerReport.counts.protectedAccounts}،
          حسابات غير صالحة: {manualLedgerReport.counts.invalidAccountRecords}.
          <div className="mt-1">
            {' '}الحسابات المؤهلة: {manualLedgerReport.counts.eligibleAccounts}،
          متطابقة: {manualLedgerReport.counts.verifiedEligibleAccounts}،
          بها فروقات: {manualLedgerReport.counts.mismatchedEligibleAccounts}،
          أرصدة غير صالحة: {manualLedgerReport.counts.invalidBalanceAccounts}.
          </div>
          <div className="mt-1">
            <strong>مقارنة أولية للحسابات المحمية مع أسطر القيود الصالحة فقط:</strong>
            {' '}مطابقة حسابيًا: {manualLedgerReport.counts.protectedMatchedJournalNet}،
            بها اختلاف أولي: {manualLedgerReport.counts.protectedDifferentFromJournalNet}،
            بلا حركة قيد قابلة للمقارنة: {manualLedgerReport.counts.protectedWithoutJournalEvidence}،
            رصيد غير صالح: {manualLedgerReport.counts.protectedInvalidBalanceAccounts}،
            مستبعدة لتكرار كود الحساب: {manualLedgerReport.counts.protectedDuplicateCodeRecords}.
          </div>
          <div className="mt-1 text-slate-500">
            المقارنة الأولية لا تثبت سلامة أرصدة العملاء أو الموردين أو الخزائن أو المخزون،
            ولا تصلح وحدها لاعتماد مركزية المحاسبة أو تصحيح القيود التاريخية.
          </div>
          <div className="mt-1">
            القيود غير المتوازنة: {manualLedgerReport.counts.unbalancedJournalEntries}،
            قيود غير مكتملة: {manualLedgerReport.counts.malformedJournalEntries}،
            حسابات مكررة: {manualLedgerReport.counts.duplicateAccountCodes}،
            أكواد غير موجودة: {manualLedgerReport.counts.orphanAccountCodes}.
          </div>
          <div className="mt-1 text-slate-500">
            {describeManualJournalLedgerReadiness(manualLedgerReport)}
          </div>
          <div className="text-slate-500 mt-1">
            هذا الفحص لا يرسل قيودًا جديدة ولا يعيد المزامنة ولا يغيّر أي حساب أو طابور.
          </div>
        </div>
      )}
      {activeTab==='journal'&&manualLedgerError&&(
        <div className="text-xs text-rose-700" role="alert">{manualLedgerError}</div>
      )}

      {activeTab==='journal'&&subledgerReport&&(
        <div className="border border-slate-200 rounded-md p-3 text-xs text-slate-700" role="status">
          <strong>فحص أولي لترابط الدفاتر الفرعية على PostgreSQL — قراءة فقط:</strong>
          {' '}سجلات حسابات: {subledgerReport.counts.accounts}،
          عملاء وموردون: {subledgerReport.counts.parties}،
          قيود يومية: {subledgerReport.counts.journalEntries}،
          فواتير محذوفة ثبتت سلامة عكس قيودها وحركاتها: {subledgerReport.counts.verifiedDeletedInvoices}،
          مراجع فواتير لها سجل حذف دون إثبات عكس مكتمل: {subledgerReport.counts.unverifiedTombstoneRefs}،
          مراجع فواتير عليها علامة حذف دون إثبات: {subledgerReport.counts.unverifiedSoftDeletedRefs}،
          مراجع فواتير بلا سجل في PostgreSQL: {subledgerReport.counts.noInvoiceRecordRefs}،

          فواتير: {subledgerReport.counts.invoices}،
          سندات: {subledgerReport.counts.vouchers}،
          خزائن: {subledgerReport.counts.treasuries}،
          أصناف: {subledgerReport.counts.inventory}،
          حركات مخزون: {subledgerReport.counts.stockMovements}.
          <div className="mt-1">
            ملاحظات العلاقات المالية: {subledgerReport.counts.financialChainFindings}،
            عالية الأهمية: {subledgerReport.counts.highFinancialFindings}،
            تحتاج مراجعة: {subledgerReport.counts.reviewFinancialFindings}،
            ملاحظات التشغيل الإضافية: {subledgerReport.counts.operationalFindings}.
          </div>
          <div className="mt-1">
            <strong>توزيع الملاحظات حسب مصدر السجل:</strong>
            {' '}الحسابات: {subledgerReport.counts.findingsByEntity.accounts}،
            العملاء والموردون: {subledgerReport.counts.findingsByEntity.parties}،
            السندات: {subledgerReport.counts.findingsByEntity.vouchers}،
            الخزائن: {subledgerReport.counts.findingsByEntity.treasuries}،
            الأصناف وحركات المخزون: {subledgerReport.counts.findingsByEntity.inventory+subledgerReport.counts.findingsByEntity.stockMovements}،
            الفواتير والمشتريات: {subledgerReport.counts.findingsByEntity.invoices+subledgerReport.counts.findingsByEntity.purchases}،
            المصروفات والرواتب: {subledgerReport.counts.findingsByEntity.expenses+subledgerReport.counts.findingsByEntity.payrollSheets}،
            أخرى: {subledgerReport.counts.findingsByEntity.other}.
          </div>
          <div className="mt-2 space-y-1">
            <strong>أنواع الملاحظات المالية وأعدادها (بدون أسماء أو مبالغ):</strong>
            {subledgerReport.counts.financialFindingTypes.length===0
              ?<div>لم تُكتشف ملاحظات مالية ضمن قواعد الفحص الحالي.</div>
              :subledgerReport.counts.financialFindingTypes.map(({kind,count})=>(
                <div key={kind} className="flex flex-wrap items-center gap-2">
                  <span>{describeSubledgerFindingKind(kind)}: <strong>{count}</strong></span>
                  <code className="text-slate-500" dir="ltr">{kind}</code>
                </div>
              ))}
          </div>
          <div className="mt-2 space-y-1">
            <strong>أنواع الملاحظات التشغيلية وأعدادها:</strong>
            {subledgerReport.counts.operationalFindingTypes.length===0
              ?<div>لم تُكتشف ملاحظات تشغيلية ضمن قواعد الفحص الحالي.</div>
              :subledgerReport.counts.operationalFindingTypes.map(({kind,count})=>(
                <div key={kind} className="flex flex-wrap items-center gap-2">
                  <span>{describeSubledgerFindingKind(kind)}: <strong>{count}</strong></span>
                  <code className="text-slate-500" dir="ltr">{kind}</code>
                </div>
              ))}
          </div>
          <div className="mt-1 text-slate-500">
            هذه أعداد ملاحظات التدقيق الحالية وليست شهادة مطابقة لكل رصيد أو حركة،
            وقد توجد حالات تاريخية لا تغطيها القواعد الحالية. لا تغيّر أرصدة أو قيودًا.
            PR #198 غير معتمد للإنتاج بمجرد هذه النتائج، ولو كانت كل الأعداد صفرًا.
          </div>
        </div>
      )}
      {activeTab==='journal'&&subledgerError&&(
        <div className="text-xs text-rose-700" role="alert">{subledgerError}</div>
      )}

      {activeTab === 'journal' && <AccountingBooksPanels mode="journal" entries={journalEntries} accounts={accounts} currency={settings.currency} selectedAccount={selectedLedgerAccount} onAccount={setSelectedLedgerAccount} />}

      {/* Tab 2: Chart of Accounts (دليل الحسابات) */}
      {activeTab === 'chart' && (
        <div className="bg-white rounded-lg border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-2.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-bold text-xs text-slate-900">شجرة الحسابات المعتمدة</h3>
            <button
              onClick={() => setShowNewAccountModal(true)}
              className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة حساب فرعي جديد</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-[11px]">
                <tr>
                  <th className="p-2.5">رمز الحساب</th>
                  <th className="p-2.5">اسم الحساب</th>
                  <th className="p-2.5">النوع والتصنيف</th>
                  <th className="p-2.5">رصيد الأستاذ من القيود</th>
                  <th className="p-2.5">رصيد بطاقة الحساب (للمطابقة)</th>
                  <th className="p-2.5">طبيعة الحساب</th>
                  <th className="p-2.5">الوصف والغرض</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map(acc => {
                  const badge = getAccountTypeLabel(acc.type);
                  const isDebitNature = acc.type === 'asset' || acc.type === 'expense';
                  const derived = chartRowsByCode.get(acc.code);
                  const journalBalance = (derived?.debitBalance||0)-(derived?.creditBalance||0);
                  return (
                    <tr key={acc.code} className="hover:bg-slate-50 transition-colors">
                      <td className="p-2.5 font-mono font-bold text-blue-600">{acc.code}</td>
                      <td className="p-2.5 font-bold text-slate-900">{acc.name}</td>
                      <td className="p-2.5">
                        <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${badge.class}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="p-2.5 font-mono font-bold text-slate-900">
                        {bookMoney(Math.abs(journalBalance))} {settings.currency}
                        <small className="block text-slate-500">{journalBalance>0?'مدين':journalBalance<0?'دائن':'صفر'}</small>
                      </td>
                      <td className="p-2.5 font-mono font-semibold tabular-nums">
                        {acc.balance.toLocaleString('en-US', { minimumFractionDigits: 2,maximumFractionDigits:2 })} {settings.currency}
                        {derived?.storedDifference!==0&&<small className="block text-amber-700">فرق عن الأستاذ {bookMoney(Math.abs(derived?.storedDifference||0))}</small>}
                      </td>
                      <td className="p-2.5 text-slate-500 text-[11px]">
                        {isDebitNature ? 'مدين بطبيعته' : 'دائن بطبيعته'}
                      </td>
                      <td className="p-2.5 text-slate-500 text-[11px]">{acc.description || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'ledger' && <AccountingBooksPanels mode="ledger" entries={journalEntries} accounts={accounts} currency={settings.currency} selectedAccount={selectedLedgerAccount} onAccount={setSelectedLedgerAccount} />}
      {activeTab === 'trial' && <AccountingBooksPanels mode="trial" entries={journalEntries} accounts={accounts} currency={settings.currency} selectedAccount={selectedLedgerAccount} onAccount={setSelectedLedgerAccount} />}

      {/* Modal: Manual Journal Entry */}
      {showNewEntryModal && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-lg max-w-2xl w-full p-4 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-xs text-slate-900 mb-3 flex items-center gap-1.5">
              <BookOpenCheck className="w-4 h-4 text-blue-600" />
              <span>إدخال قيد يومية يدوي مركب</span>
            </h3>

            <form onSubmit={handleSubmitEntry} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1 text-[11px]">تاريخ القيد:</label>
                  <DateInput required value={entryDate} onChange={e => setEntryDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1 text-[11px]">البيان العام للقيد:</label>
                  <input
                    type="text"
                    required
                    value={entryDesc}
                    onChange={e => setEntryDesc(e.target.value)}
                    placeholder="مثال: سداد مصروفات صيانة ماكينة أوفست..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Entry Lines */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 text-xs">أطراف القيد (المدين والدائن):</span>
                  <button
                    type="button"
                    onClick={handleAddLine}
                    className="text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1 cursor-pointer text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة طرف جديد</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {entryLines.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 bg-slate-50 p-2 rounded-md border border-slate-200 items-center">
                      <div className="col-span-5">
                        <select
                          value={line.accountCode}
                          onChange={e => handleLineChange(idx, 'accountCode', e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded p-1.5 font-medium text-xs"
                        >
                          <option value="">اختر حسابًا غير محمي...</option>
                          {manualEntryAccounts.map(a => (
                            <option key={a.code} value={a.code}>
                              {a.code} - {a.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-span-3">
                        <input
                          type="number"
                          step="0.01"
                          placeholder="مدين"
                          value={line.debit || ''}
                          onChange={e => handleLineChange(idx, 'debit', e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded p-1.5 font-mono text-left text-xs"
                        />
                      </div>

                      <div className="col-span-3">
                        <input
                          type="number"
                          step="0.01"
                          placeholder="دائن"
                          value={line.credit || ''}
                          onChange={e => handleLineChange(idx, 'credit', e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded p-1.5 font-mono text-left text-xs"
                        />
                      </div>

                      <div className="col-span-1 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveLine(idx)}
                          disabled={entryLines.length <= 2}
                          className="text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer text-sm"
                        >
                          &times;
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {entryError && <div role="alert" className="text-rose-700 bg-rose-50 text-xs rounded-md border border-rose-200 p-2">{entryError}</div>}

              {/* Balance Validation Bar */}
              <div className="bg-slate-100 p-2.5 rounded-md flex items-center justify-between font-mono font-bold text-xs">
                <div>إجمالي المدين: <span className="text-emerald-700">{totalDebit.toFixed(2)}</span></div>
                <div>إجمالي الدائن: <span className="text-blue-700">{totalCredit.toFixed(2)}</span></div>
                <div>
                  {isBalanced ? (
                    <span className="text-emerald-600 flex items-center gap-1 font-sans text-[11px]">
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>القيد متزن تماماً</span>
                    </span>
                  ) : (
                    <span className="text-rose-600 flex items-center gap-1 font-sans text-[11px]">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>فارق: {Math.abs(totalDebit - totalCredit).toFixed(2)}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {if(!postingEntry)setShowNewEntryModal(false);}} disabled={postingEntry}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md cursor-pointer text-xs"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={postingEntry || !isBalanced || !entryDesc}
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold rounded-md shadow-xs cursor-pointer text-xs"
                >
                  {postingEntry?'جارٍ الحفظ محليًا...':'حفظ القيد محليًا للمزامنة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Account to Chart */}
      {showNewAccountModal && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-lg max-w-sm w-full p-4 shadow-xl border border-slate-200">
            <h3 className="font-bold text-xs text-slate-900 mb-3">إضافة حساب جديد إلى دليل الحسابات</h3>
            <form onSubmit={handleSaveAccount} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">رمز الحساب (الكود):</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: 5206"
                  value={newAccCode}
                  onChange={e => setNewAccCode(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">اسم الحساب:</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: مصروفات التغليف والشحن"
                  value={newAccName}
                  onChange={e => setNewAccName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">نوع الحساب:</label>
                <select
                  value={newAccType}
                  onChange={e => setNewAccType(e.target.value as AccountType)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 text-xs"
                >
                  <option value="asset">أصول (Assets)</option>
                  <option value="liability">خصوم والتزامات (Liabilities)</option>
                  <option value="equity">حقوق ملكية (Equity)</option>
                  <option value="revenue">إيرادات (Revenue)</option>
                  <option value="expense">مصروفات (Expense)</option>
                </select>
              </div>

              {['asset','liability','equity'].includes(newAccType)&&<label className="block">الرصيد الافتتاحي (شيكل)<input type="number" min="0" step=".01" value={newAccOpening} onChange={e=>setNewAccOpening(Number(e.target.value))} className="block w-full border rounded p-2"/></label>}
              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">الوصف والغرض:</label>
                <textarea
                  rows={2}
                  value={newAccDesc}
                  onChange={e => setNewAccDesc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-md p-1.5 text-xs"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewAccountModal(false)}
                  className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-md cursor-pointer text-xs"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-md shadow-xs cursor-pointer text-xs"
                >
                  حفظ الحساب
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
