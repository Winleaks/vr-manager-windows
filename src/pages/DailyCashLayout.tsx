import { useProductCatalog } from '../hooks/useProductCatalog';
import { useCashRole } from '../hooks/useCashRole';
import { notify } from '../utils/feedback';
import { useState, useEffect, useRef } from 'react';
import { Routes, Route, Link, useLocation, Navigate } from 'react-router-dom';
import {
  Truck,
  Banknote,
  Settings,
  LayoutDashboard,
  PlusCircle,
  ShoppingCart,
  MinusCircle,
  Lock,
  XCircle
} from 'lucide-react';
import { api } from '../shared/api';
import { DailyCash } from './DailyCash';
import { TransactionHistoryPage, HistoricalZPage } from './DailyCashSubPages';
import { useCashStore } from '../store/cashStore';
import { NumericInput } from '../components/NumericInput';

function DailyCashSidebar() {
  const writer = useCashRole() === 'writer';
  const location = useLocation();
  const isActive = (path: string) => location.pathname === path;

  const { activeDay, drivers, refreshDay, isModalOpen, closeModal } = useCashStore();

  const { catalog, failed: catalogFailed, retry } = useProductCatalog('sale', isModalOpen === 'vanzare', activeDay?.id);
  const { employees, products } = catalog ?? { employees: [], products: [] };

  // Form states
  const [inData, setInData] = useState({ category: 'driver_collection', amount: '', reference_id: '', reference_name: '', notes: '' });
  const [outData, setOutData] = useState({ category: 'purchase', amount: '', notes: '' });
  const [collectionData, setCollectionData] = useState({ name: 'Emi', amount: '', notes: '' });
  const [saleData, setSaleData] = useState({ reference_id: '', reference_name: '', items: [] as {finished_product_id: number, quantity: number, unit_price: number}[] });
  const [currentSaleItem, setCurrentSaleItem] = useState({ finished_product_id: '', quantity: '', unit_price: '' });
  const [saleError, setSaleError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const submitOnce = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      await work();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Operațiunea nu a putut fi salvată.';
      if (isModalOpen === 'vanzare') setSaleError(message);
      notify(message);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const handleInSubmit = async () => {
    if (!inData.amount || !activeDay) return;
    await api.dailyCash.addTransaction({
      cash_day_id: activeDay.id,
      type: 'IN',
      category: inData.category,
      amount: parseFloat(inData.amount),
      reference_id: inData.reference_id === 'other' ? null : parseInt(inData.reference_id),
      reference_name: inData.reference_id === 'other' ? inData.reference_name.trim() : null,
      notes: inData.notes
    });
    closeModal();
    setInData({ category: 'driver_collection', amount: '', reference_id: '', reference_name: '', notes: '' });
    await refreshDay();
  };

  const handleOutSubmit = async () => {
    if (!outData.amount || !activeDay) return;
    await api.dailyCash.addTransaction({
      cash_day_id: activeDay.id,
      type: 'OUT',
      category: outData.category,
      amount: parseFloat(outData.amount),
      notes: outData.notes
    });
    closeModal();
    setOutData({ category: 'purchase', amount: '', notes: '' });
    await refreshDay();
  };

  const handleCollectionSubmit = async () => {
    if (!collectionData.amount || !activeDay) return;
    await api.dailyCash.addTransaction({
      cash_day_id: activeDay.id,
      type: 'OUT',
      category: 'cash_collection',
      amount: parseFloat(collectionData.amount),
      reference_name: collectionData.name,
      notes: collectionData.notes
    });
    closeModal();
    setCollectionData({ name: 'Emi', amount: '', notes: '' });
    await refreshDay();
  };

  const addSaleItem = () => {
    const quantity = Number(currentSaleItem.quantity);
    const unitPrice = Number(currentSaleItem.unit_price);
    if (!products.some(p => String(p.id) === currentSaleItem.finished_product_id) || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
      setSaleError('Selectează produsul și introdu o cantitate și un preț mai mari decât zero.');
      return;
    }
    const items = [...saleData.items, {
        finished_product_id: parseInt(currentSaleItem.finished_product_id),
        quantity,
        unit_price: unitPrice
      }].sort((a, b) => {
        const productA = products.find((product) => product.id === a.finished_product_id);
        const productB = products.find((product) => product.id === b.finished_product_id);
        const orderA = productA?.display_order ?? Number.MAX_SAFE_INTEGER;
        const orderB = productB?.display_order ?? Number.MAX_SAFE_INTEGER;
        return orderA - orderB || String(productA?.name || '').localeCompare(String(productB?.name || ''), 'en-GB');
      });
    setSaleData({
      ...saleData,
      items
    });
    setSaleError('');
    setCurrentSaleItem({ finished_product_id: '', quantity: '', unit_price: '' });
  };

  const removeSaleItem = (idx: number) => {
    const newItems = [...saleData.items];
    newItems.splice(idx, 1);
    setSaleData({...saleData, items: newItems});
  };

  const handleSaleSubmit = async () => {
    if (!catalog) return;
    // A retained draft may reference rows deactivated since the previous opening.
    if (saleData.items.some(item => !products.some(p => p.id === item.finished_product_id))) {
      setSaleError('Un produs nu mai este disponibil. Elimină produsul din bon înainte de încasare.');
      return;
    }
    if (saleData.reference_id && !employees.some(e => String(e.id) === saleData.reference_id)) {
      setSaleError('Angajatul nu mai este disponibil. Selectează din nou destinatarul.');
      return;
    }
    if (saleData.items.length === 0) {
      setSaleError('Adaugă cel puțin un produs pe bon.');
      return;
    }
    if (!activeDay) {
      setSaleError('Ziua de casă este închisă. Redeschide ziua din Dashboard înainte de vânzare.');
      return;
    }

    const totalAmount = saleData.items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      setSaleError('Totalul bonului trebuie să fie mai mare decât zero.');
      return;
    }

    setSaleError('');
    await api.dailyCash.addTransaction({
      cash_day_id: activeDay.id,
      type: 'IN',
      category: 'direct_sale',
      amount: totalAmount,
      reference_id: saleData.reference_id ? parseInt(saleData.reference_id) : null,
      reference_name: saleData.reference_name || null,
      items: saleData.items
    });
    setSaleData({ reference_id: '', reference_name: '', items: [] });
    await refreshDay();
    closeModal();
  };

  return (
    <>
      <div className="w-72 bg-slate-900 text-white flex flex-col h-screen shadow-xl z-10 relative">
        <div className="p-6 text-xl font-bold border-b border-slate-800 flex items-center gap-3">
          <div className="w-8 h-8 bg-emerald-600 rounded-lg flex items-center justify-center">
            <Banknote size={18} className="text-white" />
          </div>
          Daily Cash
        </div>

        <div className="flex-1 flex flex-col overflow-y-auto">
          <nav className="p-4 space-y-1">
            <Link to="/" className="flex items-center gap-3 p-3 rounded-lg font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors mb-4">
              <Settings size={20} />
              Înapoi la Hub
            </Link>
            <Link to="/daily-cash/dashboard" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/dashboard') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <LayoutDashboard size={20} />
              Dashboard
            </Link>

            {writer && <Link to="/soferi" className="flex items-center gap-3 p-3 rounded-lg font-medium text-slate-300 hover:bg-slate-800 hover:text-white">
              <Truck size={20} />
              Șoferi · Cereri și sarcini
            </Link>}
            <Link to="/daily-cash/incasari" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/incasari') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <PlusCircle size={20} />
              Încasări (Șoferi / Alte surse)
            </Link>

            <Link to="/daily-cash/colectari" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/colectari') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <MinusCircle size={20} className="text-orange-400" />
              Colectări
            </Link>

            <Link to="/daily-cash/vanzari" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/vanzari') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <ShoppingCart size={20} />
              Vânzări Directe
            </Link>

            <Link to="/daily-cash/plati" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/plati') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <MinusCircle size={20} />
              Plăți (Achiziții)
            </Link>

            <Link to="/daily-cash/istoric-z" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/daily-cash/istoric-z') ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              <Lock size={20} />
              Istoric Z-uri
            </Link>
          </nav>
        </div>
      </div>

      {/* --- MODALE --- */}
      {/* Modal IN (Incasare Sofer) */}
      {isModalOpen === 'incasare' && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden text-slate-800">
            <div className="p-5 border-b border-slate-100 bg-emerald-50 flex justify-between items-center">
              <h3 className="font-bold text-emerald-800 flex items-center gap-2"><PlusCircle size={20}/> Înregistrare încasare</h3>
              <button disabled={submitting} onClick={closeModal} className="text-slate-400 hover:text-slate-600">&times;</button>
            </div>
            <form onSubmit={e => { e.preventDefault(); void submitOnce(handleInSubmit); }} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Șofer</label>
                <select
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  value={inData.reference_id}
                  onChange={e => setInData({...inData, reference_id: e.target.value})}
                  required
                >
                  <option value="">-- Selectează sursa --</option><option value="other">Altă sursă</option>
                  {drivers.map(d => <option key={d.id} value={d.id}>{d.name} ({d.car_details})</option>)}
                </select>
                {inData.reference_id === 'other' && <label className="block text-sm mt-3">Sursa încasării<input required maxLength={300} value={inData.reference_name} onChange={event => setInData({...inData, reference_name: event.target.value})} className="block w-full border rounded-lg px-3 py-2" /></label>}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Suma (£)</label>
                <NumericInput
                  decimalScale={2} required
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xl font-bold text-emerald-600 bg-white"
                  value={inData.amount}
                  onValueChange={amount => setInData(current => ({...current, amount}))}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Note (Opțional)</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  value={inData.notes}
                  onChange={e => setInData({...inData, notes: e.target.value})}
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button disabled={submitting} type="button" onClick={closeModal} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-lg">Renunță</button>
                <button disabled={submitting} type="submit" className="px-4 py-2 bg-emerald-600 text-white font-medium rounded-lg">Încasează</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal OUT (Plati/Achizitii) */}
      {isModalOpen === 'plata' && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden text-slate-800">
            <div className="p-5 border-b border-slate-100 bg-rose-50 flex justify-between items-center">
              <h3 className="font-bold text-rose-800 flex items-center gap-2"><MinusCircle size={20}/> Plată / Achiziție</h3>
              <button disabled={submitting} onClick={closeModal} className="text-slate-400 hover:text-slate-600">&times;</button>
            </div>
            <form onSubmit={e => { e.preventDefault(); void submitOnce(handleOutSubmit); }} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Tip Cheltuială</label>
                <select
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  value={outData.category}
                  onChange={e => setOutData({...outData, category: e.target.value})}
                >
                  <option value="purchase">Achiziție Marfă / Materie Primă</option>
                  <option value="other_expense">Alte Cheltuieli</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Suma (£)</label>
                <NumericInput
                  decimalScale={2} required
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xl font-bold text-rose-600 bg-white"
                  value={outData.amount}
                  onValueChange={amount => setOutData(current => ({...current, amount}))}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Detalii (Obligatoriu)</label>
                <input
                  type="text" required
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  value={outData.notes}
                  onChange={e => setOutData({...outData, notes: e.target.value})}
                  placeholder="ex. Factură faina Moara, Combustibil etc."
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button disabled={submitting} type="button" onClick={closeModal} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-lg">Renunță</button>
                <button disabled={submitting} type="submit" className="px-4 py-2 bg-rose-600 text-white font-medium rounded-lg">Plătește</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Colectare */}
      {isModalOpen === 'colectare' && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden text-slate-800">
            <div className="p-5 border-b border-slate-100 bg-orange-50 flex justify-between items-center">
              <h3 className="font-bold text-orange-800 flex items-center gap-2"><MinusCircle size={20}/> Colectare</h3>
              <button disabled={submitting} onClick={closeModal} className="text-slate-400 hover:text-slate-600">&times;</button>
            </div>
            <form onSubmit={e => { e.preventDefault(); void submitOnce(handleCollectionSubmit); }} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Către cine?</label>
                <select
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  value={collectionData.name}
                  onChange={e => setCollectionData({...collectionData, name: e.target.value})}
                >
                  <option value="Emi">Emi</option>
                  <option value="Cerasela">Cerasela</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Suma (£)</label>
                <NumericInput
                  decimalScale={2} required
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xl font-bold text-orange-600 bg-white"
                  value={collectionData.amount}
                  onValueChange={amount => setCollectionData(current => ({...current, amount}))}
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button disabled={submitting} type="button" onClick={closeModal} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-lg">Renunță</button>
                <button disabled={submitting} type="submit" className="px-4 py-2 bg-orange-600 text-white font-medium rounded-lg">Salvează</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Vanzare (POS) */}
      {isModalOpen === 'vanzare' && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden text-slate-800">
            <div className="p-5 border-b border-slate-100 bg-emerald-50 flex justify-between items-center">
              <h3 className="font-bold text-emerald-800 flex items-center gap-2"><ShoppingCart size={20}/> Vânzare Directă</h3>
              <button disabled={submitting} onClick={closeModal} className="text-slate-400 hover:text-slate-600">&times;</button>
            </div>

            {catalogFailed ? <p className="p-6" role="alert">Catalogul nu a putut fi încărcat. <button className="underline" onClick={retry}>Reîncearcă</button></p> :
             !catalog ? <p className="p-6" role="status">Se încarcă produsele și angajații…</p> :
            <div inert={submitting} className="flex flex-col md:flex-row flex-1 overflow-hidden">
              {/* Partea Stanga: Client & Produse */}
              <div className="w-full md:w-2/3 p-5 border-r border-slate-100 overflow-y-auto space-y-6">

                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                  <h4 className="font-bold text-slate-700 text-sm border-b border-slate-200 pb-2 mb-2">1. Client / Angajat</h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Selectează Angajat</label>
                      <select
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                        value={saleData.reference_id}
                        onChange={e => setSaleData({...saleData, reference_id: e.target.value, reference_name: ''})}
                      >
                        <option value="">-- Nu e angajat --</option>
                        {saleData.reference_id && !employees.some(e => String(e.id) === saleData.reference_id) &&
                          <option disabled value={saleData.reference_id}>Angajat indisponibil</option>}
                        {employees.map(emp => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">SAU Persoană Fizică (Nume)</label>
                      <input
                        type="text"
                        disabled={!!saleData.reference_id}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm disabled:bg-slate-100 bg-white"
                        value={saleData.reference_name}
                        onChange={e => setSaleData({...saleData, reference_name: e.target.value})}
                      />
                    </div>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3 shadow-sm">
                  <h4 className="font-bold text-slate-700 text-sm border-b border-slate-200 pb-2 mb-2">2. Adaugă Produs pe Bon</h4>
                  <div className="flex gap-2 items-end">
                    <div className="flex-1">
                      <label className="block text-xs text-slate-500 mb-1">Produs Finit</label>
                      <select
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                        value={currentSaleItem.finished_product_id}
                        onChange={e => {
                          const finishedProductId = e.target.value;
                          const selectedProduct = products.find(product => String(product.id) === finishedProductId);
                          setCurrentSaleItem(current => ({
                            ...current,
                            finished_product_id: finishedProductId,
                            unit_price: Number(selectedProduct?.standard_price) > 0
                              ? Number(selectedProduct.standard_price).toFixed(2)
                              : current.unit_price,
                          }));
                        }}
                      >
                        <option value="">-- Alege Produs --</option>
                        {currentSaleItem.finished_product_id && !products.some(p => String(p.id) === currentSaleItem.finished_product_id) &&
                          <option disabled value={currentSaleItem.finished_product_id}>Produs indisponibil</option>}
                        {products.map(p => (
                          <option key={p.id} value={p.id}>{p.name} (Stoc: {p.current_stock?.toFixed(2) || 0} {p.production_unit})</option>
                        ))}
                      </select>
                    </div>
                    <div className="w-24">
                      <label className="block text-xs text-slate-500 mb-1">Cant.</label>
                      <NumericInput
                        integer
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white text-slate-900 caret-slate-900"
                        value={currentSaleItem.quantity}
                        onValueChange={quantity => setCurrentSaleItem(current => ({...current, quantity}))}
                      />
                    </div>
                    <div className="w-24">
                      <label className="block text-xs text-slate-500 mb-1">Preț unit.</label>
                      <NumericInput
                        decimalScale={2}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white text-slate-900 caret-slate-900"
                        value={currentSaleItem.unit_price}
                        onValueChange={unit_price => setCurrentSaleItem(current => ({...current, unit_price}))}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addSaleItem}
                      className="bg-indigo-100 text-indigo-700 hover:bg-indigo-200 px-4 py-2 rounded-lg font-medium transition-colors h-[38px] flex items-center justify-center"
                    >
                      <PlusCircle size={18} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Partea Dreapta: Bon / Receipt */}
              <div className="w-full md:w-1/3 bg-slate-50 p-5 flex flex-col justify-between border-t md:border-t-0 md:border-l border-slate-200">
                <div>
                  <h4 className="font-bold text-slate-700 text-center uppercase tracking-widest text-xs mb-4">Bon Vânzare</h4>
                  <div className="space-y-3 max-h-60 overflow-y-auto">
                    {saleData.items.length === 0 ? (
                      <div className="text-center text-slate-400 text-sm italic mt-8">Bonul este gol</div>
                    ) : (
                      saleData.items.map((item, idx) => {
                        const prod = products.find(p => p.id === item.finished_product_id);
                        const rowTotal = item.quantity * item.unit_price;
                        return (
                          <div key={idx} className="flex justify-between items-center text-sm group">
                            <div>
                              <div className="font-medium text-slate-800">{prod?.name || 'Produs indisponibil'}</div>
                              <div className="text-xs text-slate-500">{item.quantity} x {item.unit_price.toFixed(2)} £</div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-700">{rowTotal.toFixed(2)} £</span>
                              <button onClick={() => removeSaleItem(idx)} className="text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity">
                                <XCircle size={16} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="mt-8 border-t border-slate-200 pt-4">
                  <div className="flex justify-between items-end mb-4">
                    <span className="text-slate-500 font-bold">TOTAL DE PLATĂ</span>
                    <span className="text-3xl font-bold text-indigo-700">
                      {saleData.items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0).toFixed(2)}
                      <span className="text-base text-indigo-400 ml-1">£</span>
                    </span>
                  </div>
                  {saleError && (
                    <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                      {saleError}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void submitOnce(handleSaleSubmit)}
                    disabled={submitting}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 disabled:cursor-wait text-white py-3 rounded-xl font-bold text-lg transition-colors flex justify-center items-center gap-2"
                  >
                    {submitting ? 'Se înregistrează...' : 'Încasează (Cash)'}
                  </button>
                </div>
              </div>

            </div>}
          </div>
        </div>
      )}
    </>
  );
}

export function DailyCashLayout() {
  const loadData = useCashStore(state => state.loadData);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    if (!failed) void loadData().then(() => {
      if (current) setReady(true);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [loadData, failed]);

  useEffect(() => {
    const unsubscribeRollover = api.dailyCash.onDayRolledOver(() => {
      void loadData().catch(() => { setReady(false); setFailed(true); });
    });
    const unsubscribeError = api.dailyCash.onDayRolloverError((message) => {
      notify(message);
    });
    return () => {
      unsubscribeRollover();
      unsubscribeError();
    };
  }, [loadData]);

  if (failed) return <div role="alert" className="p-6">Casa nu a putut fi încărcată. <button onClick={() => setFailed(false)}>Reîncearcă</button> <Link to="/">Hub</Link></div>;
  if (!ready) return <p role="status" className="p-6">Se încarcă datele casei…</p>;
  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      <DailyCashSidebar />
      <main className="flex-1 overflow-y-auto">
        <Routes>
          <Route path="/dashboard" element={<DailyCash />} />
          <Route path="/incasari" element={<TransactionHistoryPage title="Încasări Traseu (Șoferi)" category="driver_collection" icon={<PlusCircle size={24}/>} color="emerald" modalType="incasare" />} />
          <Route path="/vanzari" element={<TransactionHistoryPage title="Vânzări Directe" category="direct_sale" icon={<ShoppingCart size={24}/>} color="emerald" modalType="vanzare" />} />
          <Route path="/plati" element={<TransactionHistoryPage title="Plăți (Achiziții / Cheltuieli)" category="purchase_or_expense" icon={<MinusCircle size={24}/>} color="rose" modalType="plata" />} />
          <Route path="/colectari" element={<TransactionHistoryPage title="Colectări" category="cash_collection" icon={<MinusCircle size={24}/>} color="orange" modalType="colectare" />} />
          <Route path="/istoric-z" element={<HistoricalZPage />} />
          <Route path="*" element={<Navigate to="dashboard" replace />} />
        </Routes>
      </main>
    </div>
  );
}
