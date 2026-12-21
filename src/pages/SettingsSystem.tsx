import { confirmAction, notify } from '../utils/feedback';
import { useState, useEffect } from 'react';
import { api } from '../shared/api';
import { 
  Database, 
  Download, 
  Upload, 
  Clock, 
  RefreshCw, 
  Info,
  Cloud,
  CloudUpload,
  CloudDownload,
  FolderSync,
  AlertCircle,
  Trash2,
  Copy,
  CheckCircle
} from 'lucide-react';

export function SettingsSystem() {
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<{
    isConnected: boolean;
    connectionHealthy: boolean;
    syncHealth: 'disconnected' | 'healthy' | 'stale' | 'error';
    userEmail: string | null;
    lastCloudBackup: string | null;
    lastCloudBackupIso: string | null;
    lastUploadAttempt: string | null;
    lastSuccessfulUpload: string | null;
    lastError: string | null;
    rootFolderName: string;
    availableBackups: Array<{
      fileId: string;
      fileName: string;
      mtime: number;
      formattedTime: string;
    }>;
  }>({
    isConnected: false,
    connectionHealthy: false,
    syncHealth: 'disconnected',
    userEmail: null,
    lastCloudBackup: null,
    lastCloudBackupIso: null,
    lastUploadAttempt: null,
    lastSuccessfulUpload: null,
    lastError: null,
    rootFolderName: 'VR - Management',
    availableBackups: [],
  });
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [showBackupList, setShowBackupList] = useState(false);
  const [authUrlModal, setAuthUrlModal] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [deviceRole, setDeviceRole] = useState<'writer' | 'viewer'>('writer');

  useEffect(() => {
    fetchLastBackup();
    fetchCloudStatus();
    api.system.getDeviceRole().then((state) => setDeviceRole(state.role)).catch(() => {});

    const unsubscribeBackup = api.system.onBackupCompleted(() => {
      fetchLastBackup();
      fetchCloudStatus();
    });

    const unsubscribeAuthUrl = api.system.onGoogleAuthUrl((url: string) => {
      setAuthUrlModal(url);
    });

    return () => {
      if (typeof unsubscribeBackup === 'function') unsubscribeBackup();
      if (typeof unsubscribeAuthUrl === 'function') unsubscribeAuthUrl();
    };
  }, []);

  const fetchLastBackup = async () => {
    const time = await api.system.getLastBackupTime();
    if (time) setLastBackup(time);
  };

  const fetchCloudStatus = async () => {
    try {
      const status = await api.system.getCloudStatus();
      if (status) setCloudStatus(status);
    } catch {}
  };

  const handleConnectGoogleDrive = async () => {
    try {
      const res = await api.system.connectGoogleDrive();
      if (res && res.success) {
        if (deviceRole === 'writer' && res.initialSync && !res.initialSync.success) {
          notify(`Contul Google Drive a fost conectat, dar prima copie nu a fost confirmată:\n${res.initialSync.error || 'Eroare necunoscută'}`);
        } else {
          notify(deviceRole === 'writer'
            ? 'Google Drive a fost conectat, iar prima copie a bazei a fost încărcată și verificată.'
            : 'Google Drive a fost conectat, iar verificarea copiei Viewer a fost pornită.');
        }
        await fetchCloudStatus();
      } else {
        notify('Eroare la conectare: ' + (res?.message || 'Eroare necunoscută'));
      }
    } catch (e: any) {
      notify('Eroare: ' + e.message);
    }
  };

  const handleSaveToCloud = async () => {
    setIsSyncingCloud(true);
    try {
      const res = await api.system.saveToCloud();
      if (res && res.success) {
        notify('Baza de date a fost încărcată și verificată în Google Drive cu succes.');
        await fetchCloudStatus();
      } else {
        notify('Eroare la salvarea în cloud:\n' + (res?.error || 'Eroare necunoscută'));
      }
    } catch (e: any) {
      notify('Eroare: ' + e.message);
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleDeviceRole = async (role: 'writer' | 'viewer') => {
    if (role === deviceRole) return;
    const description = role === 'writer'
      ? 'Acest calculator va putea modifica datele și va publica baza în Google Drive.'
      : 'Acest calculator va deveni doar pentru vizualizare și va prelua automat baza din Google Drive.';
    if (!(await confirmAction(`${description}\n\nContinui?`))) return;
    await api.system.setDeviceRole(role);
    setDeviceRole(role);
    if (role === 'viewer' && cloudStatus.isConnected) {
      const result = await api.system.syncViewerNow();
      if (!result.success) notify(result.error || 'Actualizarea din Google Drive a eșuat.');
    }
  };

  const handleViewerSync = async () => {
    setIsSyncingCloud(true);
    try {
      const result = await api.system.syncViewerNow();
      if (result.updated) return; // App receives database-replica-updated.
      if (!result.success) {
        notify(result.error || 'Actualizarea din Google Drive a eșuat.');
      } else {
        notify('Baza locală este deja la zi.');
      }
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleRestoreFromCloud = async (specificPath?: string) => {
    if ((await confirmAction('Ești sigur că vrei să restaurezi baza de date din Cloud? Această acțiune va înlocui baza de date curentă cu cea de pe server/folderul cloud, iar programul se va restarta automat.'))) {
      try {
        const res = await api.system.restoreFromCloud(specificPath);
        if (res && res.success) {
          notify(`Restaurare finalizată cu succes din cloud (Scor articole: ${res.totalItems})! Aplicația se va reîncărca.`);
          window.location.reload();
        } else {
          notify('Eroare la restaurarea din cloud:\n' + (res?.error || 'Nu s-a putut restaura fișierul.'));
        }
      } catch (e: any) {
        notify('Eroare: ' + e.message);
      }
    }
  };

  const handleDisconnectCloud = async () => {
    if ((await confirmAction('Ești sigur că vrei să deconectezi folderul de sincronizare Cloud? Backu-urile existente în folder nu vor fi șterse.'))) {
      await api.system.disconnectCloud();
      fetchCloudStatus();
    }
  };

  const handleManualBackup = async () => {
    const res = await api.system.manualBackup();
    if (res.success) {
      notify(`Backup creat cu succes la:\n${res.path}`);
      fetchLastBackup();
    } else if (!res.canceled) {
      notify(`Eroare la creare backup: ${res.error}`);
    }
  };

  const handleRestoreBackup = async () => {
    if ((await confirmAction('Ești sigur că vrei să încarci un backup? Această acțiune va suprascrie baza de date curentă pentru TOATE modulele din Hub și programul se va restarta automat.'))) {
      const res = await api.system.restoreBackup();
      if (res.success) {
        window.location.reload();
      } else if (!res.canceled) {
        notify('A apărut o eroare la restaurarea bazei de date.');
      }
    }
  };


  const handleCheckUpdates = async () => {
    setIsCheckingUpdate(true);
    try {
      const res = await api.system.checkForUpdates();
      if (!res.success) {
        notify('Eroare la căutarea update-ului:\n' + res.error);
      } else if (res.state.status === 'not-available') {
        notify(`Aplicația este deja la zi (versiunea ${res.state.currentVersion}).`);
      }
    } catch (e: any) {
      notify('Eroare: ' + e.message);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
      {/* Info Bază de Date Centrală */}
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 flex items-start gap-4 text-blue-900 shadow-sm">
        <Info className="w-6 h-6 text-blue-600 flex-shrink-0 mt-0.5" />
        <div className="text-sm">
          <strong className="font-bold block text-base mb-1">Bază de date unificată pentru întregul Hub</strong>
          Toate modulele din aplicație (Stocuri/Producție, Vânzări, Daily Cash, etc.) împart o singură bază de date locală. Când efectuezi un backup sau o restaurare aici, salvezi sau restaurezi datele pentru <strong>toată aplicația</strong>.
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-bold text-slate-900">Rolul acestui calculator</h2>
            <p className="text-sm text-slate-500 mt-1">
              Folosește un singur Writer. Toate celelalte calculatoare trebuie configurate Viewer.
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(['writer', 'viewer'] as const).map((role) => (
              <button
                key={role}
                onClick={() => handleDeviceRole(role)}
                className={`px-5 py-2 rounded-lg text-sm font-bold transition-colors ${deviceRole === role ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {role === 'writer' ? 'Principal (Writer)' : 'Doar vizualizare (Viewer)'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Card Sincronizare Cloud & Server (NEW) */}
      <div className="bg-gradient-to-br from-indigo-900 via-slate-900 to-blue-950 rounded-2xl shadow-xl border border-indigo-500/30 overflow-hidden text-white relative">
        <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20"></div>

        <div className="p-6 border-b border-indigo-500/20 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white/5 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-indigo-500/30">
              <Cloud className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                Replicare prin Google Drive
                {cloudStatus.syncHealth === 'healthy' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                    Funcțională
                  </span>
                ) : cloudStatus.isConnected ? (
                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cloudStatus.syncHealth === 'error' ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                    <AlertCircle size={12} />
                    {cloudStatus.syncHealth === 'error' ? 'Eroare' : 'Copie învechită'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    <AlertCircle size={12} />
                    Neconectat
                  </span>
                )}
              </h2>
              <p className="text-xs text-indigo-200/80">Writer publică baza; calculatoarele Viewer o descarcă automat, fără a putea modifica datele</p>
            </div>
          </div>

          {cloudStatus.lastCloudBackup && (
            <div className="flex items-center gap-2 bg-indigo-950/80 text-indigo-200 px-3.5 py-1.5 rounded-full text-xs font-medium border border-indigo-500/30 shadow-sm backdrop-blur-sm">
              <Clock size={14} className="text-indigo-400" />
              Ultimul Sync: {cloudStatus.lastCloudBackup}
            </div>
          )}
        </div>

        <div className="p-6 relative z-10">
          {!cloudStatus.isConnected ? (
            <div className="space-y-6">
              <div className="bg-white/10 border border-white/10 rounded-xl p-5 backdrop-blur-sm">
                <h3 className="font-bold text-base text-white mb-2 flex items-center gap-2">
                  <FolderSync className="w-5 h-5 text-blue-400" />
                  Cum funcționează sincronizarea între calculatoare?
                </h3>
                <p className="text-indigo-100/80 text-sm leading-relaxed mb-4">
                  Conectează-te la contul de Google Drive pentru a stoca baza de date în siguranță, în cloud, și pentru a o accesa de pe alte dispozitive (ex: de acasă).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-indigo-200">
                  <div className="bg-white/5 p-3.5 rounded-lg border border-white/5">
                    <strong className="text-white block mb-1">1. Cloud API</strong>
                    Comunicare securizată, directă cu Google Drive.
                  </div>
                  <div className="bg-white/5 p-3.5 rounded-lg border border-white/5">
                    <strong className="text-white block mb-1">2. Autentificare</strong>
                    {deviceRole === 'writer' ? 'Baza de date va fi urcată automat.' : 'Baza de date va fi descărcată automat.'}
                  </div>
                  <div className="bg-white/5 p-3.5 rounded-lg border border-white/5">
                    <strong className="text-white block mb-1">3. Alt PC</strong>
                    Viewer verifică automat o versiune nouă la fiecare minut.
                  </div>
                </div>
              </div>

              <button 
                onClick={handleConnectGoogleDrive}
                className="w-full sm:w-auto px-8 py-3 bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/25 transition-all transform hover:-translate-y-0.5 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Cloud className="w-5 h-5" />
                Conectează cu Google Drive
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="bg-black/20 border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="flex items-center gap-3 overflow-hidden">
                  <Cloud className="w-6 h-6 text-indigo-400 flex-shrink-0" />
                  <div className="overflow-hidden">
                    <span className="text-xs text-indigo-300 block font-medium">Cont Google Conectat:</span>
                    <span className="text-sm font-bold text-white truncate block">
                      {cloudStatus.userEmail || (cloudStatus.connectionHealthy ? 'Google Drive conectat' : 'Conexiunea necesită reconectare')}
                    </span>
                    <span className="text-xs text-indigo-200/80 block mt-1">
                      Folder principal: My Drive / {cloudStatus.rootFolderName}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!cloudStatus.connectionHealthy && (
                    <button
                      onClick={handleConnectGoogleDrive}
                      className="text-xs text-blue-200 hover:text-white bg-blue-500/20 hover:bg-blue-500/30 border border-blue-400/30 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
                    >
                      <RefreshCw size={14} />
                      Reconectează
                    </button>
                  )}
                  <button
                    onClick={handleDisconnectCloud}
                    className="text-xs text-rose-300 hover:text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
                  >
                    <Trash2 size={14} />
                    Deconectează
                  </button>
                </div>
              </div>

              {cloudStatus.syncHealth !== 'healthy' && (
                <div className={`rounded-xl border p-4 flex items-start gap-3 ${cloudStatus.syncHealth === 'error' ? 'bg-rose-500/10 border-rose-400/30 text-rose-100' : 'bg-amber-500/10 border-amber-400/30 text-amber-100'}`}>
                  <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <strong className="block mb-1">Copia Google Drive nu este confirmată ca fiind la zi.</strong>
                    {cloudStatus.lastError || `Ultima copie din My Drive / ${cloudStatus.rootFolderName} este mai veche de 20 de minute. Apasă „Sincronizează Acum în Cloud”.`}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {deviceRole === 'writer' ? (
                <div className="bg-white/5 border border-white/10 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <h3 className="font-bold text-white mb-1 flex items-center gap-2">
                      <CloudUpload className="w-5 h-5 text-blue-400" />
                      Salvare Manuală în Cloud
                    </h3>
                    <p className="text-indigo-200/80 text-sm mb-6 leading-relaxed">
                      Trimite pe loc starea curentă a bazei de date pe serverul tău cloud. Aplicația face asta automat și în fundal (la fiecare 10 minute).
                    </p>
                  </div>
                  <button 
                    onClick={handleSaveToCloud}
                    disabled={isSyncingCloud}
                    className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white py-2.5 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2 shadow-md shadow-blue-600/30 cursor-pointer"
                  >
                    <RefreshCw size={18} className={isSyncingCloud ? 'animate-spin' : ''} />
                    {isSyncingCloud ? 'Se sincronizează...' : 'Sincronizează Acum în Cloud'}
                  </button>
                </div>
                ) : (
                <div className="bg-white/5 border border-white/10 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <h3 className="font-bold text-white mb-1 flex items-center gap-2">
                      <CloudDownload className="w-5 h-5 text-blue-400" />
                      Actualizare Viewer
                    </h3>
                    <p className="text-indigo-200/80 text-sm mb-6 leading-relaxed">
                      Verificarea este automată la fiecare minut. Poți verifica și acum, fără a trimite nimic în Drive.
                    </p>
                  </div>
                  <button onClick={handleViewerSync} disabled={isSyncingCloud} className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white py-2.5 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2">
                    <RefreshCw size={18} className={isSyncingCloud ? 'animate-spin' : ''} />
                    {isSyncingCloud ? 'Se verifică...' : 'Actualizează acum'}
                  </button>
                </div>
                )}

                <div className="bg-emerald-950/30 border border-emerald-500/20 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <h3 className="font-bold text-emerald-300 mb-1 flex items-center gap-2">
                      <CloudDownload className="w-5 h-5 text-emerald-400" />
                      Adu Baza de Date de pe Server
                    </h3>
                    <p className="text-emerald-200/80 text-sm mb-6 leading-relaxed">
                      Apasă aici pentru a descărca și înlocui baza locală cu ultima versiune aflată în folderul Cloud.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button 
                      onClick={() => handleRestoreFromCloud()}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 rounded-lg font-bold transition-colors flex items-center justify-center gap-2 shadow-md shadow-emerald-600/30 cursor-pointer"
                    >
                      <CloudDownload size={18} />
                      Restaurează Ultima Versiune
                    </button>
                    {cloudStatus.availableBackups.length > 0 && (
                      <button 
                        onClick={() => setShowBackupList(!showBackupList)}
                        className="px-3 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-medium transition-colors border border-white/10 cursor-pointer"
                        title="Vezi istoric salvări cloud"
                      >
                        Istoric ({cloudStatus.availableBackups.length})
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {showBackupList && cloudStatus.availableBackups.length > 0 && (
                <div className="bg-black/30 border border-white/10 rounded-xl p-4 mt-4">
                  <h4 className="text-sm font-bold text-white mb-3 flex items-center justify-between">
                    <span>Fișiere de siguranță identificate pe Server / Cloud</span>
                    <span className="text-xs font-normal text-indigo-300">Alege o versiune specifică pentru restaurare</span>
                  </h4>
                  <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                    {cloudStatus.availableBackups.map((b, idx) => (
                      <div key={idx} className="bg-white/5 hover:bg-white/10 p-3 rounded-lg flex items-center justify-between border border-white/5 transition-colors text-xs">
                        <div>
                          <div className="font-semibold text-white">{b.fileName}</div>
                          <div className="text-indigo-300 mt-0.5">Data: {b.formattedTime}</div>
                        </div>
                        <button 
                          onClick={() => handleRestoreFromCloud(b.fileId)}
                          className="px-3 py-1.5 bg-emerald-600/80 hover:bg-emerald-600 text-white font-medium rounded transition-colors shadow-sm cursor-pointer"
                        >
                          Restaurează
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Card Backup & Restore */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <div className="flex items-center gap-3">
            <Database className="w-6 h-6 text-blue-600" />
            <div>
              <h2 className="text-lg font-bold text-slate-800">Bază de Date (Backup & Restore)</h2>
              <p className="text-xs text-slate-500">Gestiunea copiilor de siguranță pentru prevenirea pierderii datelor</p>
            </div>
          </div>

          {lastBackup && (
            <div className="flex items-center gap-2 bg-blue-100/70 text-blue-800 px-3.5 py-1.5 rounded-full text-xs font-semibold border border-blue-200">
              <Clock size={14} />
              Ultimul backup automat: {lastBackup}
            </div>
          )}
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="border border-slate-200 rounded-xl p-5 flex flex-col justify-between hover:border-slate-300 transition-colors">
            <div>
              <h3 className="font-bold text-slate-800 mb-1 flex items-center gap-2">
                <Download size={18} className="text-slate-600" />
                Creare Backup Manual
              </h3>
              <p className="text-slate-500 text-sm mb-6 leading-relaxed">
                Generează pe loc un fișier de siguranță conținând toată starea curentă a bazei de date.
              </p>
            </div>
            <button 
              onClick={handleManualBackup}
              className="w-full bg-slate-800 hover:bg-slate-900 text-white py-2.5 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 shadow-sm"
            >
              <Download size={18} />
              Salvează Copie de Siguranță
            </button>
          </div>

          {deviceRole === 'writer' && <div className="border border-rose-100 bg-rose-50/30 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <h3 className="font-bold text-rose-900 mb-1 flex items-center gap-2">
                <Upload size={18} className="text-rose-600" />
                Restaurare Bază de Date
              </h3>
              <p className="text-rose-700/80 text-sm mb-6 leading-relaxed">
                Încarcă un fișier de backup creat anterior pentru a reveni la o stare salvată.
              </p>
            </div>
            <button 
              onClick={handleRestoreBackup}
              className="w-full bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 py-2.5 rounded-lg font-bold transition-colors flex items-center justify-center gap-2 shadow-sm"
            >
              <Upload size={18} />
              Încarcă Bază de Date
            </button>
          </div>}
        </div>
      </div>

      {/* Card Actualizări Sistem */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center gap-3 bg-slate-50/50">
          <RefreshCw className="w-6 h-6 text-emerald-600" />
          <div>
            <h2 className="text-lg font-bold text-slate-800">Actualizări Aplicație (Updates)</h2>
            <p className="text-xs text-slate-500">Verifică disponibilitatea de noi versiuni publicate pe GitHub</p>
          </div>
        </div>
        
        <div className="p-6 flex flex-col md:flex-row justify-between items-center gap-4">
          <div>
            <p className="text-slate-800 font-medium">Sistem de actualizare automată în fundal</p>
            <p className="text-slate-500 text-sm mt-0.5">Aplicația verifică periodic și instalează noile versiuni în mod automat.</p>
          </div>

          <button 
            onClick={handleCheckUpdates}
            disabled={isCheckingUpdate}
            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-lg font-medium transition-colors flex items-center gap-2 shadow-sm flex-shrink-0"
          >
            <RefreshCw size={18} className={isCheckingUpdate ? 'animate-spin' : ''} />
            {isCheckingUpdate ? 'Se caută...' : 'Caută Update-uri'}
          </button>
        </div>
      </div>

      {/* Modal Conectare Google Drive / Selecție Link & Copiere */}
      {authUrlModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 text-indigo-600 mb-4">
              <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
                <Cloud size={24} />
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-900">Conectare Google Drive</h3>
                <p className="text-slate-500 text-xs mt-0.5">Alege cum dorești să deschizi conectarea</p>
              </div>
            </div>

            <p className="text-slate-600 text-sm mb-4 leading-relaxed">
              Link-ul de conectare a fost generat. Poți deschide browser-ul implicit sau poți <strong>copia link-ul</strong> pentru a-l lipi în browser-ul tău preferat (Chrome, Edge, Brave, Firefox etc.).
            </p>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-5 font-mono text-xs text-slate-600 break-all max-h-24 overflow-y-auto">
              {authUrlModal}
            </div>

            <div className="flex flex-col gap-3">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(authUrlModal);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 3000);
                }}
                className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-3 px-4 rounded-xl transition-colors shadow-sm"
              >
                {copiedLink ? <CheckCircle size={18} /> : <Copy size={18} />}
                {copiedLink ? 'Link copiat pe Clipboard! Lipește-l în browser' : 'Copiază Link-ul (Lipește-l în orice browser)'}
              </button>

              <button
                onClick={() => setAuthUrlModal(null)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2.5 px-4 rounded-xl transition-colors text-sm"
              >
                Închide Fereastra
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
