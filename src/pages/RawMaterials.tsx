import { notify } from '../utils/feedback';
import { useLocalList } from '../hooks/useLocalList';
import React, { useRef, useState, useEffect } from 'react';
import { api } from '../shared/api';
import { Plus, Edit, X, Folder } from 'lucide-react';
import { CategoryModal } from '../shared/CategoryModal';
import { NumericInput } from '../components/NumericInput';
import { BilingualProductName } from '../components/BilingualProductName';

interface RawMaterialForm {
  name: string;
  name_ro: string;
  category_id: string;
  unit: string;
  current_stock: number | string;
  minimum_stock: number | string;
  notes: string;
}

const readMaterials = () => api.rawMaterials.getAll();

export default function RawMaterials() {
  const { rows: items, state, reload } = useLocalList<any>(readMaterials);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [categoryVersion, setCategoryVersion] = useState(0);
  const [categoryState, setCategoryState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [categories, setCategories] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [deviceRole, setDeviceRole] = useState<'writer' | 'viewer'>('viewer');

  const [formData, setFormData] = useState<RawMaterialForm>({
    name: '',
    name_ro: '',
    category_id: '',
    unit: 'kg',
    current_stock: 0,
    minimum_stock: 0,
    notes: ''
  });

  useEffect(() => {
    void api.system.getDeviceRole().then(role => setDeviceRole(role.role)).catch(console.error);
  }, []);

  useEffect(() => {
    if (!isModalOpen) return;
    let current = true;
    setCategoryState('loading');
    api.categories.get('raw_material').then(rows => {
      if (!current) return;
      setCategories(rows);
      setFormData(form => form.category_id && !rows.some((row: any) => String(row.id) === form.category_id)
        ? { ...form, category_id: '' } : form);
      setCategoryState('ready');
    }).catch(() => { if (current) setCategoryState('failed'); });
    return () => { current = false; };
  }, [isModalOpen, categoryVersion]);

  const handleOpenModal = (item?: any) => {
    if (item) {
      setEditingItem(item);
      setFormData({
        name: item.name,
        name_ro: item.name_ro || item.name,
        category_id: item.category_id?.toString() || '',
        unit: item.unit,
        current_stock: item.current_stock,
        minimum_stock: item.minimum_stock,
        notes: item.notes || ''
      });
    } else {
      setEditingItem(null);
      setFormData({
        name: '',
        name_ro: '',
        category_id: '',
        unit: 'kg',
        current_stock: 0,
        minimum_stock: 0,
        notes: ''
      });
    }
    setCategoryState('loading');
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending.current || categoryState !== 'ready' || isCategoryModalOpen) return;
    const payload = {
      ...formData,
      category_id: formData.category_id ? parseInt(formData.category_id) : null,
      current_stock: parseFloat(formData.current_stock.toString()) || 0,
      minimum_stock: parseFloat(formData.minimum_stock.toString()) || 0
    };

    pending.current = true;
    setSaving(true);
    try {
      if (editingItem) {
        await api.rawMaterials.update(editingItem.id, payload);
      } else {
        await api.rawMaterials.add(payload);
      }
      setIsModalOpen(false);
      void reload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Materia primă nu a putut fi salvată.');
      console.error(err);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto">
      <div className="flex flex-wrap justify-between items-center gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-slate-800">Materii Prime</h1>
          <p className="text-slate-500 mt-1">Catalog bilingv și stoc gestionate local în programul Windows</p>
        </div>
        <div className="flex gap-3">
          {deviceRole === 'writer' && <>
          <button
            onClick={() => setIsCategoryModalOpen(true)}
            className="bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors shadow-sm"
          >
            <Folder size={18} className="text-slate-500" />
            Gestionează Categorii
          </button>
          <button
            onClick={() => handleOpenModal()}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors shadow-sm"
          >
            <Plus size={20} />
            Adaugă Materie Primă
          </button>
          </>}
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-sm uppercase tracking-wider">
              <th className="p-4 font-semibold">Nume</th>
              <th className="p-4 font-semibold">Categorie</th>
              <th className="p-4 font-semibold text-right">Stoc Curent</th>
              <th className="p-4 font-semibold">UM</th>
              <th className="p-4 font-semibold text-right">Stoc Minim</th>
              <th className="p-4 font-semibold text-center">Acțiuni</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                <td className="p-4">
                  <BilingualProductName name={item.name} nameRo={item.name_ro} />
                </td>
                <td className="p-4 text-slate-600">
                  <span className="bg-slate-100 text-slate-700 px-2 py-1 rounded-md text-xs font-medium">
                    {item.category_name || '-'}
                  </span>
                </td>
                <td className="p-4 text-right">
                  <span className={`font-bold ${item.current_stock <= item.minimum_stock ? 'text-red-600' : 'text-green-600'}`}>
                    {item.current_stock}
                  </span>
                </td>
                <td className="p-4 text-slate-500">{item.unit}</td>
                <td className="p-4 text-right text-slate-500">{item.minimum_stock}</td>
                <td className="p-4 text-center">
                  {deviceRole === 'writer' && <button
                    onClick={() => handleOpenModal(item)}
                    className="p-2 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-blue-50 transition-colors"
                    title="Editează materia primă"
                  >
                    <Edit size={18} />
                  </button>}
                </td>
              </tr>
            ))}
            {state === 'loading' ? (
              <tr><td colSpan={6} className="p-8 text-center">Se încarcă materiile prime...</td></tr>
            ) : state === 'failed' ? (
              <tr><td colSpan={6} role="alert" className="p-8 text-center text-red-700">
                <p>Lista materiilor prime nu a putut fi încărcată.</p>
                <button onClick={() => void reload()} className="underline">Reîncearcă</button>
              </td></tr>
            ) : items.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500">
                  Nu există materii prime adăugate.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex justify-between items-center p-6 border-b border-slate-100">
              <h2 className="text-xl font-bold text-slate-800">
                {editingItem ? 'Editare Materie Primă' : 'Adaugă Materie Primă'}
              </h2>
              <button disabled={saving} onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X size={24} />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Nume în engleză</label>
                <input
                  type="text" required
                  value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})}
                  className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Nume în română</label>
                <input
                  type="text" required
                  value={formData.name_ro} onChange={e => setFormData({...formData, name_ro: e.target.value})}
                  placeholder="Exemplu: Făină integrală"
                  className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500">Diacriticele sunt păstrate exact așa cum sunt introduse.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-sm font-medium text-slate-700">Categorie</label>
                    <button
                      type="button"
                      disabled={saving} onClick={() => setIsCategoryModalOpen(true)}
                      className="text-xs text-blue-600 hover:text-blue-800 hover:underline font-semibold flex items-center gap-1"
                    >
                      + categorii
                    </button>
                  </div>
                  <select
                    disabled={categoryState !== 'ready' || saving}
                    value={formData.category_id} onChange={e => setFormData({...formData, category_id: e.target.value})}
                    className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                  >
                    <option value="">{categoryState === 'loading' ? 'Se încarcă...' : 'Fără categorie'}</option>
                    {categoryState === 'ready' && categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {categoryState === 'failed' && <button type="button" className="text-red-700 underline"
                    onClick={() => setCategoryVersion(value => value + 1)}>Reîncearcă încărcarea categoriilor</button>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Unitate Măsură</label>
                  <select
                    value={formData.unit} onChange={e => setFormData({...formData, unit: e.target.value})}
                    className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                  >
                    <option value="kg">Kilograme (kg)</option>
                    <option value="g">Grame (g)</option>
                    <option value="L">Litri (L)</option>
                    <option value="ml">Mililitri (ml)</option>
                    <option value="buc">Bucăți (buc)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Stoc Curent</label>
                  <NumericInput
                    decimalScale={3} required
                    value={formData.current_stock} onValueChange={current_stock => setFormData(current => ({...current, current_stock}))}
                    className="w-full border border-slate-300 rounded-lg p-2.5 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Stoc Minim (Alertă)</label>
                  <NumericInput
                    decimalScale={3} required
                    value={formData.minimum_stock} onValueChange={minimum_stock => setFormData(current => ({...current, minimum_stock}))}
                    className="w-full border border-slate-300 rounded-lg p-2.5 outline-none"
                  />
                </div>
              </div>
              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <button type="button" disabled={saving} onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg font-medium transition-colors">
                  Anulează
                </button>
                <button type="submit" disabled={saving || categoryState !== 'ready'} className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg font-medium transition-colors shadow-sm">
                  Salvează
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CategoryModal
        isOpen={isCategoryModalOpen}
        onClose={changed => {
          setIsCategoryModalOpen(false);
          if (!changed) return;
          if (isModalOpen) {
            setCategoryState('loading');
            setCategoryVersion(value => value + 1);
          }
          void reload();
        }}
        type="raw_material"
        title="Categorii Materii Prime"
      />
    </div>
  );
}
