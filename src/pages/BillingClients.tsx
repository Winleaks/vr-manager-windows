import { CreditTransfer, TransferHistory } from '../components/CreditTransfer';
import { format } from 'date-fns';
import { notify } from '../utils/feedback';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../shared/api';
import { 
  Building2, Store, RefreshCw, AlertCircle, FileText, ArrowLeft, 
  DollarSign, CheckCircle2, PlusCircle, CreditCard, Banknote,
  ChevronRight, ShieldCheck, Loader2, Search, X, FileMinus2, Edit3, Trash2
} from 'lucide-react';
import { prepareInvoiceDocument } from '../utils/prepareInvoiceDocument';
import { InvoiceEditorModal } from '../components/InvoiceEditorModal';
import { NumericInput } from '../components/NumericInput';
import { TextConfirmationModal } from '../components/TextConfirmationModal';
import { InvoiceDocumentActions } from '../components/InvoiceDocumentActions';
import { StatementActions } from '../components/StatementActions';
import { useNavigationState, useRememberedScroll } from '../hooks/navigationMemory';

interface Company {
  id: number;
  name: string;
  cui?: string;
  reg_com?: string;
  address?: string;
  bank_account?: string;
  bank_name?: string;
  credit_balance?: number;
  stores?: any[];
  unpaidInvoicesCount?: number;
  unpaidTotal?: number;
  supabase_company_id?: string;
  issuer_name?: string;
  issuer_color?: string;
  issuer_assignment_mode?: string;
  vrbaker_missing?: number;
  possible_duplicate?: boolean;
}

function ClientHeading({company, storeCount, onBack}: {company: Company; storeCount: number; onBack: () => void}) {
  return (
    <div>
      <button
        onClick={onBack}
        className="flex items-center gap-2 text-indigo-600 hover:text-indigo-800 font-medium mb-3 transition-colors text-sm"
      >
        <ArrowLeft size={16} /> Înapoi la lista de clienți
      </button>
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 bg-indigo-600 text-white rounded-2xl flex items-center justify-center font-bold text-xl shadow-md shadow-indigo-600/20">
          <Building2 size={24} />
        </div>
        <div>
          <h1 className="text-3xl font-bold text-slate-900">{company.name}</h1>
          <div className="flex items-center gap-4 text-sm text-slate-500 mt-1 flex-wrap">
            {company.cui && <span>VAT No: <span className="font-semibold text-slate-800">{company.cui}</span></span>}
            {company.reg_com && <span>CRN: <span className="font-semibold text-slate-800">{company.reg_com}</span></span>}
            <span>{storeCount} magazine arondate</span>
            <span className="text-white px-2 py-0.5 rounded-full text-xs font-semibold" style={{ backgroundColor: company.issuer_color || '#64748B' }}>{company.issuer_name || 'Emitent implicit'}{company.issuer_assignment_mode === 'default' ? ' · Implicit' : ''}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BillingClients() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [listVersion, setListVersion] = useState(0);
  const [loadedVersion, setLoadedVersion] = useState(-1);
  const loading = loadedVersion !== listVersion;
  const [listError, setListError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [syncError, setSyncError] = useState(false);
  const [searchQuery, setSearchQuery] = useNavigationState('search', '');

  // Profil companie selectat
  const [selectedCompanyId, setSelectedCompanyId] = useNavigationState<number | null>('company', null);
  const [profileData, setProfileData] = useState<any | null>(null);
  const profileRequest = useRef<symbol | null>(null);
  const opening = useRef<{id: number; read: ReturnType<typeof api.billing.getCompanyProfile>} | null>(null);
  const goBack = () => {
    profileRequest.current = null;
    opening.current = null;
    setSelectedCompanyId(null);
  };
  const openProfile = (companyId: number) => {
    // Start IPC before React removes the list. Consume this read only on this click.
    const read = api.billing.getCompanyProfile(companyId);
    void read.catch(() => {}); // The effect below reports errors if this profile is still open.
    opening.current = { id: companyId, read };
    setSelectedCompanyId(companyId);
  };
  const openCompany = useRef(selectedCompanyId);
  const paymentPending = useRef(false);
  const updatePending = useRef(false);
  const applyingCredit = useRef(false);
  const [activeTab, setActiveTab] = useNavigationState<'unpaid' | 'all' | 'payments' | 'credits' | 'stores'>(`company-${selectedCompanyId}/tab`, 'unpaid');
  const [profileIssuerFilter, setProfileIssuerFilter] = useNavigationState(`company-${selectedCompanyId}/issuer`, 'all');
  const [profileStoreFilter, setProfileStoreFilter] = useNavigationState(`company-${selectedCompanyId}/store`, 'all');
  const profileReady = profileData?.company?.id === selectedCompanyId;
  const scrollRef = useRememberedScroll(selectedCompanyId ? `company-${selectedCompanyId}/${activeTab}` : 'list', selectedCompanyId ? profileReady : !loading);

  const [editingInvoiceId, setEditingInvoiceId] = useState<number | null>(null);
  const [invoiceNotice, setInvoiceNotice] = useState('');

  // Modal Încasare
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState<any | null>(null);
  const [paymentForm, setPaymentForm] = useState<{
    amount: string;
    method: 'cash' | 'transfer';
    bankName: 'Barclays' | 'Virgin' | 'HSBC';
    paymentDate: string;
    notes: string;
    issuerId: string;
  }>({
    amount: '',
    method: 'cash',
    bankName: 'Barclays',
    paymentDate: format(new Date(), 'yyyy-MM-dd'),
    notes: ''
    ,issuerId: ''
  });
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [creditInvoice, setCreditInvoice] = useState<any | null>(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [isWriter, setIsWriter] = useState(false);
  const [isAssigningIssuer, setIsAssigningIssuer] = useState(false);
  const [issuerAssignmentNotice, setIssuerAssignmentNotice] = useState('');
  const [editingPayment, setEditingPayment] = useState<any | null>(null);
  const [paymentEditForm, setPaymentEditForm] = useState({ amount: '', method: 'cash' as 'cash' | 'transfer' | 'card', bankName: '', paymentDate: '', reason: '' });
  const [isUpdatingPayment, setIsUpdatingPayment] = useState(false);
  const [pendingCreditReversal, setPendingCreditReversal] = useState<any | null>(null);
  const [pendingPaymentDeletion, setPendingPaymentDeletion] = useState<any | null>(null);

  useEffect(() => {
    api.system.getDeviceRole().then((device) => setIsWriter(device.role === 'writer')).catch(console.error);
  }, []);

  // The global balance list is expensive. Coalesce profile edits until it is visible.
  useEffect(() => {
    if (selectedCompanyId || !loading) return;
    let current = true;
    setListError('');
    api.billing.getAllCompaniesAndStores().then(data => {
      if (current) setCompanies(data || []);
    }).catch(error => {
      if (!current) return;
      setCompanies([]);
      setListError(error instanceof Error && error.message ? error.message : 'Companiile nu pot fi încărcate.');
    }).finally(() => {
      if (current) setLoadedVersion(listVersion);
    });
    return () => { current = false; };
  }, [selectedCompanyId, loading, listVersion]);

  const loadCompanyProfile = useCallback(async (companyId: number, afterWrite = false) => {
    const request = Symbol();
    profileRequest.current = request;
    try {
      const pending = opening.current;
      opening.current = null;
      const data = await (pending?.id === companyId ? pending.read : api.billing.getCompanyProfile(companyId));
      if (request !== profileRequest.current) return;
      if (data?.company?.id !== companyId) throw new Error('Profilul nu mai este disponibil.');
      setProfileData(data);
    } catch (e) {
      if (request === profileRequest.current) {
        setProfileData(null);
        setSelectedCompanyId(null);
        notify(afterWrite ? 'Operațiunea a fost salvată. Redeschide fișa pentru a verifica soldul înainte de altă operațiune.'
          : e instanceof Error ? e.message : 'Profilul nu poate fi încărcat.');
      }
      console.error('Eroare încărcare profil companie:', e);
    }
  }, [setSelectedCompanyId]);

  useEffect(() => {
    openCompany.current = selectedCompanyId;
    if (selectedCompanyId) {
      setIssuerAssignmentNotice('');
      setInvoiceNotice('');
      void loadCompanyProfile(selectedCompanyId);
    } else {
      setProfileData(null);
    }
    return () => {
      openCompany.current = null;
      profileRequest.current = null;
    };
  }, [selectedCompanyId, loadCompanyProfile]);

  const refreshAfterWrite = async (companyId: number) => {
    setListVersion(value => value + 1);
    if (openCompany.current === companyId) {
      // The write committed. No action should use the pre-payment balance.
      setProfileData(null);
      await loadCompanyProfile(companyId, true);
    }
  };

  const handleSyncWithServer = async () => {
    if (syncing) return;
    try {
      setSyncing(true);
      setSyncNotice('');
      setSyncError(false);
      const result = await api.billing.syncEntities();
      if (!result.success) throw new Error(result.message || 'Sincronizarea a eșuat. Datele locale au fost păstrate.');
      setSyncNotice(`Sincronizare finalizată: ${result.companies} companii, ${result.stores} magazine. ${result.inactiveStores || 0} magazine inactive în platformă, cu asocierile păstrate. ${result.missingCompanies || 0} companii și ${result.missingStores || 0} magazine nu mai apar în platformă; istoricul este păstrat. ${result.possibleDuplicates || 0} înregistrări cu nume repetat necesită verificare, fără unire automată.`);
      setListVersion(value => value + 1);
      if (openCompany.current) await loadCompanyProfile(openCompany.current);
    } catch (e) {
      setSyncError(true);
      setSyncNotice(e instanceof Error ? e.message : 'Sincronizarea a eșuat. Datele locale au fost păstrate.');
    } finally {
      setSyncing(false);
    }
  };

  const assignProfileIssuer = async (selection: string) => {
    if (!profileData?.company?.id || !isWriter) return;
    const issuerId = selection === 'default' ? null : Number(selection);
    if (issuerId !== null && (!Number.isSafeInteger(issuerId) || issuerId <= 0)) return;
    setIsAssigningIssuer(true);
    setIssuerAssignmentNotice('');
    try {
      await api.billing.assignCompanyIssuer(profileData.company.id, issuerId);
      await refreshAfterWrite(profileData.company.id);
      setIssuerAssignmentNotice('Societatea emitentă a fost salvată. Alegerea se aplică numai facturilor viitoare.');
    } catch (error: any) {
      setIssuerAssignmentNotice(`Setarea nu a putut fi salvată: ${error.message || error}`);
    } finally {
      setIsAssigningIssuer(false);
    }
  };

  const handleOpenPaymentModal = (invoice: any = null) => {
    setSelectedInvoiceForPayment(invoice);
    const initialAmount = invoice ? Number(invoice.outstanding ?? (invoice.total_amount - invoice.paid_amount)).toFixed(2) : '';
    setPaymentForm({
      amount: initialAmount,
      method: 'cash',
      bankName: 'Barclays',
      paymentDate: format(new Date(), 'yyyy-MM-dd'),
      notes: invoice ? `Încasare factura #${invoice.invoice_number}` : ''
      ,issuerId: String(invoice?.issuer_id || (profileIssuerFilter !== 'all' ? profileIssuerFilter : profileData?.company?.issuer_id) || '')
    });
    setShowPaymentModal(true);
  };

  const applyCredit = async () => {
    if (!creditInvoice || !profileData?.company || applyingCredit.current) return;
    applyingCredit.current = true;
    try {
      await api.billing.applyCompanyCredit({ companyId: profileData.company.id, issuerId: creditInvoice.issuer_id, invoiceId: creditInvoice.id, amount: Number(creditAmount), reason: creditReason });
      setCreditInvoice(null); setCreditAmount(''); setCreditReason(''); await refreshAfterWrite(profileData.company.id);
    } catch (error: any) { notify(error.message || 'Creditul nu a putut fi aplicat.'); }
    finally { applyingCredit.current = false; }
  };

  const reverseCredit = async (application: any) => {
    setPendingCreditReversal(application);
  };

  const confirmCreditReversal = async (reason: string) => {
    if (!pendingCreditReversal || !profileData?.company?.id) return;
    try {
      await api.billing.reverseCreditApplication(pendingCreditReversal.id, reason);
      setPendingCreditReversal(null);
      await refreshAfterWrite(profileData.company.id);
    } catch (error: any) {
      throw new Error(error.message || 'Aplicarea creditului nu a putut fi reversată.');
    }
  };

  const openPaymentEdit = (payment: any) => {
    setEditingPayment({ ...payment, operationId: crypto.randomUUID() });
    setPaymentEditForm({
      amount: Number(payment.amount).toFixed(2),
      method: payment.method === 'card' ? 'card' : payment.method === 'transfer' ? 'transfer' : 'cash',
      bankName: payment.bank_name || '',
      paymentDate: payment.payment_date,
      reason: '',
    });
  };

  const submitPaymentEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPayment || !profileData?.company?.id || updatePending.current) return;
    const amount = Number(paymentEditForm.amount);
    if (!Number.isFinite(amount) || amount <= 0 || !paymentEditForm.reason.trim()) {
      notify('Introdu o sumă validă și motivul modificării.');
      return;
    }
    updatePending.current = true;
    setIsUpdatingPayment(true);
    try {
      const result = await api.billing.updatePayment({
        id: editingPayment.id,
        operationId: editingPayment.operationId,
        expectedRevision: editingPayment.edit_revision ?? 0,
        amount,
        method: paymentEditForm.method,
        bankName: paymentEditForm.method !== 'cash' && paymentEditForm.bankName ? paymentEditForm.bankName : undefined,
        reason: paymentEditForm.reason.trim(),
        paymentDate: paymentEditForm.paymentDate,
      });
      setEditingPayment(null);
      await refreshAfterWrite(profileData.company.id);
      if (result.allocations?.length > 1) notify(`Încasarea a fost corectată la £${amount.toFixed(2)}. Distribuirea pe facturi și eventualul avans apar separat în istoricul încasărilor.`);
    } catch (error: any) {
      notify('Încasarea nu a putut fi modificată: ' + (error.message || error));
    } finally {
      updatePending.current = false;
      setIsUpdatingPayment(false);
    }
  };

  const confirmPaymentDeletion = async (reason: string) => {
    if (!pendingPaymentDeletion || !profileData?.company?.id) return;
    await api.billing.deletePayment({
      id: pendingPaymentDeletion.id,
      reason,
      operationId: pendingPaymentDeletion.operationId,
      expectedRevision: pendingPaymentDeletion.edit_revision ?? 0,
      expectedAmount: Number(pendingPaymentDeletion.amount),
    });
    setPendingPaymentDeletion(null);
    notify('Încasarea a fost ștearsă. Soldurile au fost recalculate.');
    await refreshAfterWrite(profileData.company.id);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isWriter || !profileData?.company?.id || paymentPending.current) return;

    const numericAmount = parseFloat(paymentForm.amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      notify('Te rugăm să introduci o sumă validă mai mare decât 0!');
      return;
    }
    if (!Number.isSafeInteger(Number(paymentForm.issuerId)) || Number(paymentForm.issuerId) <= 0) {
      notify('Selectează societatea emitentă pentru această încasare.');
      return;
    }

    if (paymentForm.method === 'transfer' && !paymentForm.bankName) {
      notify('Te rugăm să selectezi banca unde s-a primit transferul bancar (Barclays, Virgin sau HSBC)!');
      return;
    }

    paymentPending.current = true;
    setIsSubmittingPayment(true);
    try {
      await api.billing.recordCompanyPayment({
        companyId: profileData.company.id,
        issuerId: Number(paymentForm.issuerId),
        invoiceId: selectedInvoiceForPayment ? selectedInvoiceForPayment.id : undefined,
        amount: numericAmount,
        paymentDate: paymentForm.paymentDate,
        method: paymentForm.method,
        bankName: paymentForm.method === 'transfer' ? paymentForm.bankName : undefined,
        notes: paymentForm.notes.trim()
      });

      notify('Plata a fost înregistrată cu succes!');
      setShowPaymentModal(false);
      await refreshAfterWrite(profileData.company.id);
    } catch (err: any) {
      notify('Eroare la procesarea plății: ' + err.message);
    } finally {
      paymentPending.current = false;
      setIsSubmittingPayment(false);
    }
  };

  const prepareInvoicePdf = async (inv: any) => { await prepareInvoiceDocument(inv.id); };

  const invoiceEditAction = (inv: any) => inv.status !== 'cancelled' && Number(inv.creditedAmount || 0) <= 0.005 && Number(inv.appliedCredit || 0) <= 0.005 && (
    <button type="button" onClick={() => setEditingInvoiceId(inv.id)} disabled={!isWriter}
      title={isWriter ? 'Editează factura' : 'Editare disponibilă numai pe Writer'}
      aria-label="Editează factura"
      className="p-1.5 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors disabled:opacity-40">
      <Edit3 size={16} />
    </button>
  );

  if (selectedCompanyId && !profileReady) {
    const company = companies.find(row => row.id === selectedCompanyId);
    return <div ref={scrollRef} className="p-8 max-w-7xl mx-auto space-y-8">
      {company ? <ClientHeading company={company} storeCount={company.stores?.length ?? 0} onBack={goBack} /> :
        <button onClick={goBack} className="flex items-center gap-2 text-indigo-600 text-sm"><ArrowLeft size={16} /> Înapoi la lista de clienți</button>}
      <div className="flex items-center gap-2 text-slate-500 text-sm" role="status">
        <Loader2 size={16} className="animate-spin" /> Se actualizează facturile și soldurile…
      </div>
    </div>;
  }

  const filteredCompanies = selectedCompanyId ? [] : companies.filter(c =>
    c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.cui && c.cui.toLowerCase().includes(searchQuery.toLowerCase())) ||
    (c.reg_com && c.reg_com.toLowerCase().includes(searchQuery.toLowerCase())) ||
    c.stores?.some(store => store.name?.toLowerCase().includes(searchQuery.toLowerCase()))
  ).sort((a, b) => Number(b.unpaidTotal || 0) - Number(a.unpaidTotal || 0) || a.name.localeCompare(b.name));

  // --- VIZUALIZARE 1: PROFIL COMPANIE ---
  if (selectedCompanyId && profileReady) {
    const { company, stores, invoices: allInvoices, payments: allPayments } = profileData;
    const defaultIssuer = (profileData.issuers || []).find((issuer: any) => issuer.is_default === 1);
    const issuerSelectionValue = company.issuer_assignment_mode === 'explicit'
      ? String(company.issuer_id || '')
      : 'default';
    const invoices = allInvoices.filter((invoice: any) =>
      (profileIssuerFilter === 'all' || String(invoice.issuer_id) === profileIssuerFilter) &&
      (profileStoreFilter === 'all' || String(invoice.store_id) === profileStoreFilter));
    const unpaidInvoices = invoices.filter((invoice: any) => invoice.status !== 'cancelled' && Number(invoice.outstanding || 0) > 0.005);
    const payments = profileIssuerFilter === 'all' ? allPayments : allPayments.filter((payment: any) => String(payment.issuer_id) === profileIssuerFilter);
    const selectedCredit = (profileData.issuerCredits || []).filter((credit: any) => profileIssuerFilter === 'all' || String(credit.issuer_id) === profileIssuerFilter).reduce((sum: number, credit: any) => sum + Number(credit.balance || 0), 0);
    const stats = {
      totalInvoiced: invoices.filter((invoice: any) => invoice.status !== 'cancelled').reduce((sum: number, invoice: any) => sum + Number(invoice.grossAmount || 0), 0),
      totalCredited: invoices.filter((invoice: any) => invoice.status !== 'cancelled').reduce((sum: number, invoice: any) => sum + Number(invoice.creditedAmount || 0), 0),
      totalNet: invoices.filter((invoice: any) => invoice.status !== 'cancelled').reduce((sum: number, invoice: any) => sum + Number(invoice.netAmount || 0), 0),
      totalPaid: invoices.filter((invoice: any) => invoice.status !== 'cancelled').reduce((sum: number, invoice: any) => sum + Number(invoice.cashPaid || 0), 0),
      totalCreditApplied: invoices.filter((invoice: any) => invoice.status !== 'cancelled').reduce((sum: number, invoice: any) => sum + Number(invoice.appliedCredit || 0), 0),
      totalUnpaid: unpaidInvoices.reduce((sum: number, invoice: any) => sum + Number(invoice.outstanding || 0), 0),
      creditBalance: selectedCredit,
    };

    return (
      <div ref={scrollRef} className="p-8 max-w-7xl mx-auto space-y-8">
        {invoiceNotice && <p role="status" className="rounded-xl bg-indigo-50 p-4 text-sm text-indigo-800">{invoiceNotice}</p>}
        {editingInvoiceId !== null && <InvoiceEditorModal
          key={editingInvoiceId}
          invoiceId={editingInvoiceId}
          onClose={() => setEditingInvoiceId(null)}
          onSaved={(_saved, message) => {
            setEditingInvoiceId(null);
            setInvoiceNotice(message);
            void refreshAfterWrite(selectedCompanyId);
          }}
        />}
        {isWriter && <StatementActions companyId={company.id} issuers={profileData.issuers || []} />}
        {/* Header Profil Companie */}
        <div className="flex items-center justify-between flex-wrap gap-4">
          <ClientHeading company={company} storeCount={stores.length} onBack={goBack} />

          <div className="flex items-center gap-3">
            <select value={profileIssuerFilter} onChange={(e) => setProfileIssuerFilter(e.target.value)} className="border border-slate-200 bg-white rounded-xl px-3 py-3 text-sm font-semibold"><option value="all">Toate societățile</option>{(profileData.issuers || []).map((issuer: any) => <option key={issuer.id} value={issuer.id}>{issuer.legal_name}</option>)}</select>
            <button
              disabled={!isWriter || isSubmittingPayment}
              onClick={() => handleOpenPaymentModal(null)}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-3 rounded-xl font-bold transition-colors shadow-md shadow-emerald-600/20"
            >
              <PlusCircle size={20} />
              Înregistrează Încasare Plată
            </button>
          </div>
        </div>

        <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-indigo-600 p-2.5 text-white"><Building2 size={20} /></div>
              <div>
                <h2 className="font-bold text-slate-900">Societatea de pe care facturăm acest client</h2>
                <p className="mt-1 text-sm text-slate-600">Se aplică automat tuturor magazinelor clientului și numai facturilor viitoare. Facturile, plățile și creditele istorice nu se mută.</p>
              </div>
            </div>
            <div className="w-full lg:w-96">
              <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-indigo-800">Facturăm de pe</label>
              <div className="flex items-center gap-2">
                <select
                  value={issuerSelectionValue}
                  onChange={(event) => void assignProfileIssuer(event.target.value)}
                  disabled={!isWriter || isAssigningIssuer}
                  className="w-full rounded-xl border border-indigo-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none focus:border-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="default">Implicit — {defaultIssuer?.legal_name || 'emitentul implicit'}</option>
                  {(profileData.issuers || []).map((issuer: any) => (
                    <option key={issuer.id} value={issuer.id} disabled={!issuer.isReady}>
                      {issuer.legal_name}{!issuer.isReady ? ' — configurare incompletă' : ''}
                    </option>
                  ))}
                </select>
                {isAssigningIssuer && <Loader2 className="shrink-0 animate-spin text-indigo-600" size={20} />}
              </div>
              {!isWriter && <p className="mt-1 text-xs text-slate-500">Setarea poate fi modificată numai pe calculatorul Writer.</p>}
              {issuerAssignmentNotice && <p className={`mt-2 text-xs font-medium ${issuerAssignmentNotice.startsWith('Setarea nu') ? 'text-rose-700' : 'text-emerald-700'}`}>{issuerAssignmentNotice}</p>}
            </div>
          </div>
        </section>

        {/* Carduri Sumar Financiar Companie */}
        {profileStoreFilter !== 'all' && <p role="status" className="text-sm text-indigo-800">Facturile și totalurile de facturare: {stores.find((store: any) => String(store.id) === profileStoreFilter)?.name || 'magazin selectat'}. Creditul disponibil și istoricul încasărilor rămân la nivel de companie.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Facturat</span>
            <div className="text-2xl font-bold text-slate-900 mt-2">£{stats.totalInvoiced.toFixed(2)}</div>
            <span className="text-xs text-slate-400 mt-2">{invoices.length} facturi emise</span>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-amber-200 shadow-sm"><span className="text-xs font-semibold text-slate-500 uppercase">Total Creditat</span><div className="text-2xl font-bold text-amber-700 mt-2">£{stats.totalCredited.toFixed(2)}</div><div className="text-xs text-slate-400 mt-2">Net facturat £{stats.totalNet.toFixed(2)}</div></div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Încasat</span>
            <div className="text-2xl font-bold text-emerald-600 mt-2">£{stats.totalPaid.toFixed(2)}</div>
            <span className="text-xs text-slate-400 mt-2">Credit aplicat £{stats.totalCreditApplied.toFixed(2)}</span>
          </div>

          <div className={`p-6 rounded-2xl border shadow-sm flex flex-col justify-between ${
            stats.totalUnpaid > 0 ? 'bg-rose-50/50 border-rose-200' : 'bg-white border-slate-200'
          }`}>
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Restanță Totală Curentă</span>
            <div className={`text-2xl font-bold mt-2 ${stats.totalUnpaid > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              £{stats.totalUnpaid.toFixed(2)}
            </div>
            <span className="text-xs text-slate-500 mt-2">{unpaidInvoices.length} facturi neachitate</span>
          </div>

          <div className={`p-6 rounded-2xl border shadow-sm flex flex-col justify-between ${
            stats.creditBalance > 0 ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-200'
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Sold Credit / Avans</span>
              <ShieldCheck size={16} className="text-indigo-600" />
            </div>
            <div className="text-2xl font-bold text-indigo-700 mt-2">£{stats.creditBalance.toFixed(2)}</div>
            <span className="text-xs text-indigo-600 mt-2 font-medium">
              {stats.creditBalance > 0 ? 'Disponibil pentru facturi viitoare' : 'Niciun avans existent'}
            </span>
            {isWriter && <CreditTransfer key={company.id} company={company.name}
              preferred={profileData.issuers?.find((item:any) => String(item.id) === profileIssuerFilter)?.code}
              rows={(profileData.issuerCredits || []).map((item:any) => ({issuerCode:item.issuer_code,available:item.balance}))}
              save={async request => {
                await api.billing.transferCredit({...request,companyId:company.id});
                await refreshAfterWrite(company.id);
              }} />}
            <div className="mt-2 space-y-1">{(profileData.issuerCredits || []).map((credit: any) => <div key={credit.issuer_id} className="text-[10px] text-slate-500">{credit.issuer_name}: £{Number(credit.balance).toFixed(2)}</div>)}</div>
          </div>
        </div>

        {/* Tab-uri Navigare Profil */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="border-b border-slate-100 bg-slate-50/50 px-6 flex items-center gap-6 overflow-x-auto">
            <button
              onClick={() => setActiveTab('unpaid')}
              className={`py-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2 ${
                activeTab === 'unpaid'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <AlertCircle size={18} />
              Facturi Restante ({unpaidInvoices.length})
            </button>

            <button
              onClick={() => setActiveTab('all')}
              className={`py-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2 ${
                activeTab === 'all'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileText size={18} />
              Toate Facturile ({invoices.length})
            </button>

            <button
              onClick={() => setActiveTab('payments')}
              className={`py-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2 ${
                activeTab === 'payments'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Banknote size={18} />
              Istoric Încasări ({payments.length})
            </button>

            <button
              onClick={() => setActiveTab('stores')}
              className={`py-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2 ${
                activeTab === 'stores'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Store size={18} />
              Magazine Arondate ({stores.length})
            </button>
            <button onClick={() => setActiveTab('credits')} className={`py-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2 ${activeTab === 'credits' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}><ShieldCheck size={18} />Registru Credit</button>
          </div>

          <div className="p-6">
            {(activeTab === 'all' || activeTab === 'unpaid') && <label className="mb-5 flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-700">
              Facturi pentru magazin
              <select aria-label="Filtrează facturile pe magazin" value={profileStoreFilter} onChange={event => setProfileStoreFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                <option value="all">Toate magazinele</option>
                {stores.map((store: any) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
            </label>}
            {/* TAB 1: FACTURI RESTANTE */}
            {activeTab === 'unpaid' && (
              <div>
                {unpaidInvoices.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">
                    <CheckCircle2 size={40} className="mx-auto mb-3 text-emerald-500" />
                    <p className="font-bold text-slate-800 text-lg">Nu există facturi restante pentru selecția curentă.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase border-b border-slate-200">
                          <th className="py-3 px-4">Factură</th>
                          <th className="py-3 px-4">Data Emiterii</th>
                          <th className="py-3 px-4">Magazin</th>
                          <th className="py-3 px-4">Total Factură</th>
                          <th className="py-3 px-4">Achitat</th>
                          <th className="py-3 px-4 text-rose-600 font-bold">Rest de Plată</th>
                          <th className="py-3 px-4 text-right">Acțiune</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {unpaidInvoices.map((inv: any) => {
                          const due = Number(inv.outstanding || 0);
                          const issuerCredit = Number((profileData.issuerCredits || []).find((credit: any) => credit.issuer_id === inv.issuer_id)?.balance || 0);
                          return (
                            <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3.5 px-4 font-bold text-slate-900">#{inv.invoice_number}{inv.replaces_reference && <small className="block text-indigo-600">Înlocuiește {inv.replaces_reference}</small>}{inv.replacement_reference && <small className="block text-indigo-600">Înlocuită cu {inv.replacement_reference}</small>}</td>
                              <td className="py-3.5 px-4 text-slate-600">{inv.invoice_date}</td>
                              <td className="py-3.5 px-4 font-semibold text-slate-800">{inv.store_name}</td>
                              <td className="py-3.5 px-4 font-medium">£{Number(inv.netAmount ?? inv.total_amount).toFixed(2)}{Number(inv.creditedAmount || 0) > 0 && <div className="text-[10px] font-normal text-amber-700">creditat £{Number(inv.creditedAmount).toFixed(2)}</div>}</td>
                              <td className="py-3.5 px-4 text-emerald-600 font-semibold">£{Number(inv.cashPaid || 0).toFixed(2)} + £{Number(inv.appliedCredit || 0).toFixed(2)} credit</td>
                              <td className="py-3.5 px-4 font-bold text-rose-600">£{due.toFixed(2)}</td>
                              <td className="py-3.5 px-4 text-right">
                                <InvoiceDocumentActions invoiceId={inv.id} status={inv.status} size="compact" preparePdf={() => prepareInvoicePdf(inv)} />
                            {invoiceEditAction(inv)}
                                <button
                                  disabled={!isWriter || isSubmittingPayment}
                                  onClick={() => handleOpenPaymentModal(inv)}
                                  className="ml-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 px-3.5 py-1.5 rounded-lg font-semibold text-xs transition-colors"
                                >
                                  Încasează această factură
                                </button>
                                {issuerCredit > 0.005 && <button onClick={() => { setCreditInvoice(inv); setCreditAmount(Math.min(issuerCredit, due).toFixed(2)); setCreditReason('Aplicare manuală credit client'); }} className="ml-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3.5 py-1.5 rounded-lg font-semibold text-xs">Aplică credit</button>}
                                <button onClick={() => { window.location.hash = `/facturare/credit-notes?invoice=${inv.id}`; }} className="ml-2 bg-amber-50 hover:bg-amber-100 text-amber-800 px-3.5 py-1.5 rounded-lg font-semibold text-xs">Credit Note</button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: TOATE FACTURILE */}
            {activeTab === 'all' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase border-b border-slate-200">
                      <th className="py-3 px-4">Factură</th>
                      <th className="py-3 px-4">Data Emiterii</th>
                      <th className="py-3 px-4">Magazin</th>
                      <th className="py-3 px-4">Valoare Totală</th>
                      <th className="py-3 px-4">Status Plată</th>
                      <th className="py-3 px-4 text-right">Acțiuni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {invoices.map((inv: any) => {
                      const isPaid = inv.status === 'paid' || inv.status === 'credited';
                      const isPartial = inv.status === 'partial';

                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4 font-bold text-slate-900">#{inv.invoice_number}{inv.replaces_reference && <small className="block text-indigo-600">Înlocuiește {inv.replaces_reference}</small>}{inv.replacement_reference && <small className="block text-indigo-600">Înlocuită cu {inv.replacement_reference}</small>}</td>
                          <td className="py-3.5 px-4 text-slate-600">{inv.invoice_date}</td>
                          <td className="py-3.5 px-4 font-semibold text-slate-800">{inv.store_name}</td>
                          <td className="py-3.5 px-4 font-bold">£{Number(inv.netAmount ?? inv.total_amount).toFixed(2)}{Number(inv.creditedAmount || 0) > 0 && <div className="text-[10px] font-normal text-amber-700">creditat £{Number(inv.creditedAmount).toFixed(2)}</div>}</td>
                          <td className="py-3.5 px-4">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                              isPaid ? 'bg-emerald-100 text-emerald-800' : isPartial ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'
                            }`}>
                              {inv.status === 'credited' ? 'Creditată integral' : isPaid ? 'Achitat' : isPartial ? `Parțial (£${Number(inv.cashPaid || inv.paid_amount || 0).toFixed(2)})` : 'Neachitat'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {inv.status !== 'cancelled' && inv.status !== 'credited' && <button onClick={() => { window.location.hash = `/facturare/credit-notes?invoice=${inv.id}`; }} className="p-1.5 text-amber-700 hover:bg-amber-50 rounded transition-colors" title="Creează Credit Note"><FileMinus2 size={16} /></button>}
                            <InvoiceDocumentActions invoiceId={inv.id} status={inv.status} size="compact" preparePdf={() => prepareInvoicePdf(inv)} />
                            {invoiceEditAction(inv)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB 3: ISTORIC ÎNCASĂRI */}
            {activeTab === 'payments' && (
              <div>
                {payments.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 italic">Nu există nicio plată înregistrată încă pentru această companie.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase border-b border-slate-200">
                          <th className="py-3 px-4">Data Plății</th>
                          <th className="py-3 px-4">Suma Încasată</th>
                          <th className="py-3 px-4">Metodă Plată</th>
                          <th className="py-3 px-4">Bancă</th>
                          <th className="py-3 px-4">Factură Aferentă</th>
                          <th className="py-3 px-4">Note / Detalii</th>
                          <th className="py-3 px-4 text-right">Acțiuni</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {payments.map((p: any) => (
                          <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4 font-semibold text-slate-700">{p.payment_date}</td>
                            <td className="py-3.5 px-4 font-bold text-emerald-600">£{p.amount.toFixed(2)}</td>
                            <td className="py-3.5 px-4">
                              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-bold ${
                                p.method === 'cash' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                              }`}>
                                {p.method === 'cash' ? <Banknote size={12} /> : <CreditCard size={12} />}
                                {p.method === 'cash' ? 'Cash' : p.method === 'card' ? 'Card' : p.method === 'transfer' ? 'Transfer Bancar' : p.method}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-slate-800">
                              {p.bank_name ? (
                                <span className="bg-slate-100 px-2 py-0.5 rounded text-xs text-slate-700 border border-slate-200">
                                  {p.bank_name}
                                </span>
                              ) : '—'}
                            </td>
                            <td className="py-3.5 px-4 font-medium text-slate-800">
                              {p.invoice_number ? `#${p.invoice_number}` : <span className="text-indigo-600 font-bold">Avans / Credit · {p.issuer_name || 'Emitent'}</span>}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-500 italic">{p.notes || '—'}</td>
                            <td className="py-3.5 px-4 text-right">{isWriter && <div className="flex justify-end gap-1"><button type="button" onClick={() => openPaymentEdit(p)} className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-indigo-50 hover:text-indigo-700" title="Modifică încasarea" aria-label={`Modifică încasarea de £${Number(p.amount).toFixed(2)}`}><Edit3 size={16} /></button><button type="button" onClick={() => setPendingPaymentDeletion({ ...p, operationId: crypto.randomUUID() })} className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-700" title="Șterge încasarea" aria-label={`Șterge încasarea de £${Number(p.amount).toFixed(2)}`}><Trash2 size={16} /></button></div>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'credits' && <div className="space-y-6"><TransferHistory rows={profileData.creditLedger?.transfers || []} /><div><h3 className="font-bold text-slate-900 mb-3">Surse de credit</h3><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="text-left p-3">Sursă</th><th className="text-left p-3">Emitent</th><th className="text-right p-3">Inițial</th><th className="text-right p-3">Disponibil</th><th className="text-left p-3">Status</th></tr></thead><tbody className="divide-y">{(profileData.creditLedger?.entries || []).filter((entry: any) => profileIssuerFilter === 'all' || String(entry.issuer_id) === profileIssuerFilter).map((entry: any) => <tr key={entry.id}><td className="p-3">{entry.transferred ? 'Transfer între emitenți' : entry.source_type === 'credit_note' ? 'Credit Note' : entry.source_type === 'payment_overpayment' ? 'Supraîncasare' : 'Sold istoric'}</td><td className="p-3">{entry.issuer_name}</td><td className="p-3 text-right">£{Number(entry.original_amount).toFixed(2)}</td><td className="p-3 text-right font-bold">£{Number(entry.available_amount).toFixed(2)}</td><td className="p-3">{entry.status === 'active' ? 'Activ' : 'Reversat'}</td></tr>)}</tbody></table></div></div><div><h3 className="font-bold text-slate-900 mb-3">Aplicări pe facturi</h3><div className="divide-y border rounded-xl">{(profileData.creditLedger?.applications || []).filter((application: any) => profileIssuerFilter === 'all' || String(application.issuer_id) === profileIssuerFilter).map((application: any) => <div key={application.id} className="p-3 flex justify-between items-center"><div><strong>#{application.invoice_number}</strong> · £{Number(application.amount).toFixed(2)}<div className="text-xs text-slate-500">{application.reason}</div></div>{application.reversed_at ? <span className="text-xs text-slate-500">Reversat</span> : <button onClick={() => reverseCredit(application)} className="text-xs font-semibold text-rose-700">Reversează</button>}</div>)}</div></div></div>}

            {/* TAB 4: MAGAZINE ARONDATE */}
            {activeTab === 'stores' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {stores.map((s: any) => (
                  <button type="button" key={s.id} onClick={() => { setProfileStoreFilter(String(s.id)); setActiveTab('all'); }} aria-label={`Vezi facturile magazinului ${s.name}`} className="p-4 border border-slate-200 rounded-xl bg-slate-50/50 flex items-start gap-3 text-left hover:border-indigo-400 hover:bg-indigo-50 focus-visible:outline-indigo-600">
                    <div className="w-8 h-8 bg-indigo-100 text-indigo-600 rounded-lg flex items-center justify-center shrink-0 mt-0.5">
                      <Store size={18} />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900">{s.name}</h4>
                      {s.vrbaker_missing ? <p className="text-xs text-amber-800">Nu mai apare în VR Baker · istoric păstrat</p> : s.platform_active === 0 ? <p className="text-xs text-slate-600">Inactiv în platformă · asocierea și facturarea sunt păstrate</p> : null}
                      {s.address && <p className="text-xs text-slate-500 mt-1">{s.address}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* MODAL ÎNCASARE PLATĂ */}
        {showPaymentModal && (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col">
              <div className="p-5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 bg-emerald-100 text-emerald-700 rounded-lg flex items-center justify-center font-bold">
                    <DollarSign size={18} />
                  </div>
                  <h3 className="font-bold text-slate-900 text-lg">Înregistrează Plată / Încasare</h3>
                </div>
                <button disabled={isSubmittingPayment} onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleSubmitPayment} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Companie</label>
                  <div className="w-full px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl font-bold text-slate-800">
                    {company.name}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Societate emitentă</label>
                  <select value={paymentForm.issuerId} disabled={Boolean(selectedInvoiceForPayment)} onChange={(e) => { setSelectedInvoiceForPayment(null); setPaymentForm((current) => ({ ...current, issuerId: e.target.value })); }} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800">
                    {(profileData.issuers || []).filter((issuer: any) => issuer.is_active === 1).map((issuer: any) => <option key={issuer.id} value={issuer.id}>{issuer.legal_name}</option>)}
                  </select>
                  <p className="text-xs text-slate-500 mt-1">Plata și creditul se distribuie numai facturilor acestui emitent.</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Factură Vizată (Opțional)</label>
                  <select
                    value={selectedInvoiceForPayment ? selectedInvoiceForPayment.id : ''}
                    onChange={(e) => {
                      const id = parseInt(e.target.value);
                      const inv = unpaidInvoices.find((i: any) => i.id === id) || null;
                      setSelectedInvoiceForPayment(inv);
                      if (inv) {
                        setPaymentForm(prev => ({ ...prev, amount: Number(inv.outstanding || 0).toFixed(2) }));
                      }
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800"
                  >
                    <option value="">-- Distribuire automată pe cea mai veche factură neachitată --</option>
                    {unpaidInvoices.filter((inv: any) => String(inv.issuer_id) === paymentForm.issuerId).map((inv: any) => (
                      <option key={inv.id} value={inv.id}>
                        #{inv.invoice_number} ({inv.store_name}) — Restanță: £{Number(inv.outstanding || 0).toFixed(2)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Suma Încasată (£)</label>
                  <NumericInput
                    decimalScale={2}
                    required
                    placeholder="0.00"
                    value={paymentForm.amount}
                    onValueChange={(amount) => setPaymentForm(current => ({ ...current, amount }))}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 text-lg font-mono focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>

                {/* Selecție Metodă Plată */}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1.5">Metodă Plată (Obligatoriu)</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPaymentForm({ ...paymentForm, method: 'cash' })}
                      className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-sm font-bold transition-all ${
                        paymentForm.method === 'cash'
                          ? 'bg-amber-500 text-white border-amber-500 shadow-md shadow-amber-500/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Banknote size={18} /> Cash (Numerar)
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentForm({ ...paymentForm, method: 'transfer' })}
                      className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-sm font-bold transition-all ${
                        paymentForm.method === 'transfer'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <CreditCard size={18} /> Transfer Bancar
                    </button>
                  </div>
                </div>

                {/* Selecție Bancă - Activ doar dacă metoda este Transfer Bancar */}
                {paymentForm.method === 'transfer' && (
                  <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-xl space-y-2">
                    <label className="block text-xs font-bold text-indigo-900 uppercase">Selectează Banca (Obligatoriu)</label>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setPaymentForm({ ...paymentForm, bankName: 'Barclays' })}
                        className={`p-2.5 rounded-lg border text-sm font-bold transition-all ${
                          paymentForm.bankName === 'Barclays'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                        }`}
                      >
                        Barclays
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentForm({ ...paymentForm, bankName: 'Virgin' })}
                        className={`p-2.5 rounded-lg border text-sm font-bold transition-all ${
                          paymentForm.bankName === 'Virgin'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                        }`}
                      >
                        Virgin
                      </button>
                      <button type="button" onClick={() => setPaymentForm({ ...paymentForm, bankName: 'HSBC' })} className={`p-2.5 rounded-lg border text-sm font-bold ${paymentForm.bankName === 'HSBC' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700'}`}>HSBC</button>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Data Încasării</label>
                  <input
                    type="date"
                    required
                    value={paymentForm.paymentDate}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Note / Observații</label>
                  <input
                    type="text"
                    placeholder="Referință sau detalii tranzacție..."
                    value={paymentForm.notes}
                    onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={isSubmittingPayment} onClick={() => setShowPaymentModal(false)}
                    className="px-4 py-2.5 text-sm font-medium border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    Anulează
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingPayment}
                    className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition-colors shadow-sm"
                  >
                    {isSubmittingPayment ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    {isSubmittingPayment ? 'Se procesează...' : 'Confirmă Încasarea'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {editingPayment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
            <div role="dialog" aria-modal="true" aria-labelledby="payment-edit-heading" className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 p-5"><div><h3 id="payment-edit-heading" className="text-lg font-bold text-slate-900">Modifică încasarea</h3><p className="text-xs text-slate-500">{editingPayment.invoice_number ? `Factura #${editingPayment.invoice_number}` : `Avans / credit · ${editingPayment.issuer_name || 'Emitent'}`}</p></div><button type="button" disabled={isUpdatingPayment} aria-label="Închide modificarea încasării" onClick={() => setEditingPayment(null)} className="p-1 text-slate-400 hover:text-slate-700"><X size={20} /></button></div>
              <form onSubmit={submitPaymentEdit}>
                <fieldset disabled={isUpdatingPayment} className="space-y-4 p-6 disabled:opacity-70">
                <label className="block text-xs font-semibold uppercase text-slate-600">Suma încasată (£)<NumericInput decimalScale={2} required value={paymentEditForm.amount} onValueChange={(amount) => setPaymentEditForm((current) => ({ ...current, amount }))} className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 font-mono text-lg font-bold" /></label>
                <div><div className="mb-1.5 text-xs font-semibold uppercase text-slate-600">Metodă plată</div><div className="grid grid-cols-2 gap-3"><button type="button" onClick={() => setPaymentEditForm((current) => ({ ...current, method: 'cash' }))} className={`rounded-xl border p-3 text-sm font-bold ${paymentEditForm.method === 'cash' ? 'border-amber-500 bg-amber-500 text-white' : 'border-slate-200 bg-slate-50 text-slate-700'}`}><Banknote size={17} className="mr-2 inline" />Cash</button><button type="button" onClick={() => setPaymentEditForm((current) => ({ ...current, method: 'transfer' }))} className={`rounded-xl border p-3 text-sm font-bold ${paymentEditForm.method === 'transfer' ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-slate-50 text-slate-700'}`}><CreditCard size={17} className="mr-2 inline" />Transfer</button></div></div>
                <button type="button" aria-pressed={paymentEditForm.method === 'card'} onClick={() => setPaymentEditForm(current => ({ ...current, method: 'card' }))} className="rounded-xl border p-3 text-sm font-bold">Card</button>
                {paymentEditForm.method !== 'cash' && <label className="block text-xs font-semibold uppercase text-slate-600">Banca<select required={paymentEditForm.method === 'transfer'} value={paymentEditForm.bankName} onChange={(event) => setPaymentEditForm((current) => ({ ...current, bankName: event.target.value }))} className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                  <option value="">{paymentEditForm.method === 'transfer' ? 'Selectează banca' : 'Fără bancă specificată'}</option>
                  {paymentEditForm.bankName && !['Barclays', 'Virgin', 'HSBC'].includes(paymentEditForm.bankName) &&
                    <option disabled value={paymentEditForm.bankName}>{paymentEditForm.bankName}</option>}
                  <option value="Barclays">Barclays</option><option value="Virgin">Virgin</option><option value="HSBC">HSBC</option></select></label>}
                <label className="block text-xs font-semibold text-slate-600">Data plății<input required type="date" value={paymentEditForm.paymentDate} onChange={(event) => setPaymentEditForm(current => ({ ...current, paymentDate: event.target.value }))} className="mt-1 block border rounded-xl px-3 py-2.5" /></label>
                <label className="block text-xs font-semibold uppercase text-slate-600">Motivul modificării<input required maxLength={500} value={paymentEditForm.reason} onChange={(event) => setPaymentEditForm((current) => ({ ...current, reason: event.target.value }))} className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" placeholder="Ex.: sumă introdusă greșit" /></label>
                <p className="text-xs text-slate-500">Introdu suma corectă, nu diferența. Pentru o încasare pe factură, surplusul achită celelalte facturi restante ale aceleiași companii și aceluiași emitent, apoi rămâne avans. Alocările apar separat în istoric. Modificarea este păstrată în jurnalul de audit.</p>
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-4"><button type="button" onClick={() => setEditingPayment(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold">Renunță</button><button type="submit" disabled={isUpdatingPayment} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{isUpdatingPayment ? 'Se salvează...' : 'Salvează modificarea'}</button></div>
                </fieldset>
              </form>
            </div>
          </div>
        )}
        {creditInvoice && (
          <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex justify-between gap-3"><div><h3 className="text-lg font-bold">Aplică credit pe factura #{creditInvoice.invoice_number}</h3><p className="text-sm text-slate-500">Numai pentru {creditInvoice.issuer_name}.</p></div><button onClick={() => setCreditInvoice(null)}><X /></button></div>
              <label className="block text-sm font-semibold">Sumă (£)<NumericInput decimalScale={2} value={creditAmount} onValueChange={setCreditAmount} className="block w-full mt-1 border rounded-xl px-3 py-2.5" /></label>
              <label className="block text-sm font-semibold">Motiv<input value={creditReason} onChange={(e) => setCreditReason(e.target.value)} className="block w-full mt-1 border rounded-xl px-3 py-2.5" /></label>
              <div className="text-xs text-slate-500">Rest factură: £{Number(creditInvoice.outstanding || 0).toFixed(2)}. Creditul disponibil este verificat în backend și consumat FIFO.</div>
              <div className="flex justify-end gap-3"><button onClick={() => setCreditInvoice(null)} className="px-4 py-2 border rounded-xl">Renunță</button><button onClick={applyCredit} disabled={!creditReason.trim() || Number(creditAmount) <= 0} className="px-4 py-2 bg-indigo-600 disabled:opacity-50 text-white rounded-xl font-bold">Aplică credit</button></div>
            </div>
          </div>
        )}
        {pendingCreditReversal && <TextConfirmationModal
          title={`Reversează creditul aplicat facturii #${pendingCreditReversal.invoice_number}`}
          description="Creditul va redeveni disponibil pentru aceeași companie și același emitent, iar restul facturii va fi recalculat."
          fieldLabel="Motivul reversării"
          confirmLabel="Reversează creditul"
          dangerous
          onCancel={() => setPendingCreditReversal(null)}
          onConfirm={confirmCreditReversal}
        />}
        {pendingPaymentDeletion && <TextConfirmationModal
          title={`Șterge încasarea de £${Number(pendingPaymentDeletion.amount).toFixed(2)}`}
          description={`Se șterge doar această poziție${pendingPaymentDeletion.invoice_number ? ` de pe factura #${pendingPaymentDeletion.invoice_number}` : ' de avans'}. Restul facturii sau creditul se recalculează; alte alocări ale aceluiași transfer rămân. Operația este consemnată în audit.`}
          fieldLabel="Motivul ștergerii"
          confirmLabel="Șterge încasarea"
          dangerous
          onCancel={() => setPendingPaymentDeletion(null)}
          onConfirm={confirmPaymentDeletion}
        />}
      </div>
    );
  }

  // --- VIZUALIZARE 2: LISTA GENERALĂ DE COMPANII ---
  return (
    <div ref={scrollRef} className="p-8 max-w-7xl mx-auto">
      <div className="flex justify-between items-center flex-wrap gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Clienți & Entități</h1>
          <p className="text-slate-500 mt-2">Gestiunea profilurilor companiilor, restanțelor, plăților și soldului de credit.</p>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={handleSyncWithServer}
            disabled={syncing}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2.5 rounded-xl font-medium shadow-sm shadow-indigo-600/30 transition-colors text-sm"
          >
            <RefreshCw size={18} className={syncing ? "animate-spin" : ""} />
            Sincronizează cu Serverul
          </button>
        </div>
      </div>

      {/* Bară de căutare */}
      {syncNotice && <p role={syncError ? 'alert' : 'status'} className={`mb-4 rounded-xl p-4 text-sm ${syncError ? 'bg-rose-50 text-rose-800' : 'bg-indigo-50 text-indigo-800'}`}>{syncNotice}</p>}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm mb-8">
        <div className="relative">
          <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Caută companie după nume, VAT / CUI, CRN..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center items-center h-64 text-indigo-600 gap-3">
          <Loader2 className="animate-spin" size={32} />
          <span className="font-semibold text-slate-600">Se încarcă companiile...</span>
        </div>
      ) : listError ? (
        <div role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">
          {listError}
          <button type="button" className="ml-3 underline" onClick={() => setListVersion(value => value + 1)}>
            Reîncarcă lista și soldurile
          </button>
        </div>
      ) : filteredCompanies.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-12 text-center">
          <Building2 size={48} className="mx-auto text-slate-300 mb-4" />
          <h3 className="text-lg font-bold text-slate-700 mb-2">Nicio companie găsită</h3>
          <p className="text-slate-500 max-w-md mx-auto">Nu s-au găsit companii conform căutării.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredCompanies.map(company => {
            const hasUnpaid = (company.unpaidInvoicesCount || 0) > 0;
            const hasCredit = (company.credit_balance || 0) > 0;

            return (
              <div 
                key={company.id} 
                onClick={() => openProfile(company.id)}
                className="bg-white rounded-2xl border border-slate-200 hover:border-indigo-500/50 shadow-sm hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group overflow-hidden"
              >
                <div className="p-6">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                        <Building2 size={22} />
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-900 text-lg leading-tight group-hover:text-indigo-600 transition-colors">{company.name}</h3>
                        <p className="text-xs text-slate-600 mt-1">{company.vrbaker_missing ? 'Nu mai apare în VR Baker · istoric păstrat' : /^[0-9a-f-]{36}$/i.test(company.supabase_company_id || '') ? 'Asociată cu VR Baker' : 'Înregistrare locală / neasociată'}</p>
                        {company.possible_duplicate && <p className="text-xs text-amber-800 mt-1">Nume repetat · verifică înregistrările înainte de asociere</p>}
                        <div className="text-xs text-slate-500 mt-1 space-y-0.5">
                          {company.cui && <div>VAT No: <span className="font-mono text-slate-700 font-medium">{company.cui}</span></div>}
                          {company.reg_com && <div>CRN: <span className="font-mono text-slate-700 font-medium">{company.reg_com}</span></div>}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="text-slate-500 flex items-center gap-1.5 font-medium">
                      <Store size={14} className="text-indigo-500" />
                      {company.stores?.length || 0} magazine arondate
                    </span>

                    {hasCredit && (
                      <span className="bg-indigo-50 text-indigo-700 font-bold px-2 py-0.5 rounded-full font-mono">
                        Credit: £{company.credit_balance?.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>

                <div className={`px-6 py-3 border-t flex items-center justify-between text-xs font-semibold ${
                  hasUnpaid ? 'bg-rose-50/60 border-rose-100 text-rose-800' : 'bg-slate-50 border-slate-100 text-slate-600'
                }`}>
                  <span>
                    {hasUnpaid 
                      ? `${company.unpaidInvoicesCount} facturi neachitate (£${company.unpaidTotal?.toFixed(2)})` 
                      : 'Fără restanțe'}
                  </span>
                  <span className="text-indigo-600 flex items-center gap-1 group-hover:translate-x-1 transition-transform font-bold">
                    Vezi Profil <ChevronRight size={14} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
