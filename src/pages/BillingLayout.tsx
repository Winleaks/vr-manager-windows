import { Routes, Route, Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, FileText, Settings, ArrowLeft, Users, Receipt, Package, ShoppingBag, Download, FileMinus2, FilePlus2, History } from 'lucide-react';
import { BillingExports } from './BillingExports';
import { BillingDashboard } from './BillingDashboard';
import { BillingClients } from './BillingClients';
import { BillingInvoices } from './BillingInvoices';
import { BillingOrders } from './BillingOrders';
import { BillingSettings } from './BillingSettings';
import { BillingProducts } from './BillingProducts';
import { BillingCreditNotes } from './BillingCreditNotes';
import { BillingManualInvoice } from './BillingManualInvoice';
import { BillingPayments } from './BillingPayments';
import { NavigationMemory, NavigationView } from '../components/NavigationMemory';

function Sidebar() {
  const location = useLocation();
  const isActive = (path: string) => location.pathname === path;

  return (
    <div className="w-64 bg-slate-900 text-white flex flex-col h-screen shadow-xl z-10 relative">
      <div className="p-6 text-xl font-bold border-b border-slate-800 flex items-center gap-3">
        <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center">
          <FileText size={18} className="text-white" />
        </div>
        Facturare
      </div>
      <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
        <Link to="/" className="flex items-center gap-3 p-3 rounded-lg font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors mb-4">
          <ArrowLeft size={20} />
          Înapoi la Hub
        </Link>
        <Link to="/facturare/dashboard" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/dashboard') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <LayoutDashboard size={20} />
          Dashboard
        </Link>
        <Link to="/facturare/comenzi" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/comenzi') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <ShoppingBag size={20} />
          Comenzi
        </Link>
        <Link to="/facturare/facturi" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/facturi') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <Receipt size={20} />
          Facturi
        </Link>
        <Link to="/facturare/plati" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/plati') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}><History size={20} />Istoric Plăți</Link>
        <Link to="/facturare/factura-manuala" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/factura-manuala') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <FilePlus2 size={20} />
          Factură manuală
        </Link>
        <Link to="/facturare/credit-notes" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/credit-notes') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}><FileMinus2 size={20} />Credit Notes</Link>
        <Link to="/facturare/clienti" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/clienti') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <Users size={20} />
          Clienți & Entități
        </Link>
        <Link to="/facturare/produse" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/produse') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <Package size={20} />
          Produse
        </Link>
        <Link to="/facturare/exporturi" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/exporturi') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}><Download size={20} />Exporturi</Link>
        <Link to="/facturare/setari" className={`flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${isActive('/facturare/setari') ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
          <Settings size={20} />
          Setări Facturare
        </Link>
      </nav>
    </div>
  );
}

export function BillingLayout() {
  const { pathname } = useLocation();
  return (
    <NavigationMemory><div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      <Sidebar />
      <main data-navigation-scroll className="flex-1 min-w-0 overflow-y-auto">
        <NavigationView name={pathname} restore={!pathname.endsWith('/clienti')}>
        <Routes>
          <Route path="/dashboard" element={<BillingDashboard />} />
          <Route path="/plati" element={<BillingPayments />} />
          <Route path="/comenzi" element={<BillingOrders />} />
          <Route path="/facturi" element={<BillingInvoices />} />
          <Route path="/factura-manuala" element={<BillingManualInvoice />} />
          <Route path="/credit-notes" element={<BillingCreditNotes />} />
          <Route path="/clienti" element={<BillingClients />} />
          <Route path="/produse" element={<BillingProducts />} />
          <Route path="/exporturi" element={<BillingExports />} />
          <Route path="/setari" element={<BillingSettings />} />
          <Route path="*" element={<div className="p-8">În lucru...</div>} />
        </Routes>
        </NavigationView>
      </main>
    </div></NavigationMemory>
  );
}
