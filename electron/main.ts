import { startSampling } from './performance';
import { repairDecemberDriverCash } from './database/driverCashDateRepair'
import { createVerifiedSnapshot, dbFolder } from './database/db'
import {preparePastryWriter} from './integrations/pastryRecovery';
import {flushPastrySales,readPastryReport,resumePastryChanges} from './integrations/pastryReport';
import {startDriverCashSync,stopDriverCashSync} from './integrations/driverCashNotifications';
import {startBillingPublisher} from './integrations/billingPublisher';
import { startDocumentSync } from './integrations/documentSync';
import { app, BrowserWindow, dialog, session, powerMonitor, Tray, Menu, nativeImage } from 'electron'
import { execFileSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { db, initDb, backupDb, closeDb } from './database/db'
import { pendingFinancialCompanyCount } from './database/financialPublicationState';
import { registerRawMaterialHandlers } from './ipc/rawMaterialHandlers'
import { registerFinishedProductHandlers } from './ipc/finishedProductHandlers'
import { registerRecipeHandlers } from './ipc/recipeHandlers'
import { registerProductionHandlers } from './ipc/productionHandlers'
import { registerStockMovementHandlers } from './ipc/stockMovementHandlers'
import { registerSystemHandlers } from './ipc/systemHandlers'
import { registerDailyCashHandlers } from './ipc/dailyCashHandlers'
import { registerBillingHandlers } from './ipc/billingHandlers'
import { registerProtectedRegistryHandlers } from './ipc/protectedRegistryHandlers'
import { trustIpcSender } from './ipc/trustedHandler'
import { getDeviceRole } from './device/deviceRole'
import { syncViewerFromCloud } from './database/cloudSync'
import { containsLegacyApplicationProcess } from './migration/legacyProcessPolicy'
import { checkForUpdates, initializeUpdater } from './updater/updateCoordinator'
import { cashRepo } from './database/repositories/cashRepo'
import { millisecondsUntilNextLocalMidnight } from './database/cashDayRollover'
import { runStartupCashReconciliation } from './startupCashReconciliation'
import { cleanupStaleProtectedRegistryTemporaryFiles, lockAllProtectedRegistrySessions, startProtectedBillingPublisher, stopProtectedRegistrySync, hasPendingProtectedFinancialPublication } from './protectedRegistry/service'
import { cleanupStaleWindowsShareSnapshots } from './reports/windowsShareSnapshot'
import { createAppLifecycle } from './device/appLifecycle'

const DIST_PATH = path.join(__dirname, '../dist')
process.env.DIST = DIST_PATH
process.env.PUBLIC = app.isPackaged ? DIST_PATH : path.join(DIST_PATH, '../public')

let win: BrowserWindow | null
let cashDayRolloverTimer: ReturnType<typeof setTimeout> | null = null
let confirmedQuit=false;
let hubTray: Tray | null = null;
function confirmFinancialClose() {
  if(confirmedQuit||getDeviceRole()!=='writer'||!db?.open)return true;
  let pending=true;
  try{pending=pendingFinancialCompanyCount(db)>0||hasPendingProtectedFinancialPublication();}catch{/* Unknown is not synchronized. */}
  if(!pending)return true;
  return dialog.showMessageBoxSync({type:'warning',title:'Modificările financiare nu sunt sincronizate',
    message:'Unele modificări financiare nu au fost confirmate de platforma clienților.',
    detail:'Păstrează Hub deschis și reîncearcă sincronizarea. Dacă închizi acum, platforma va folosi ultimul sold confirmat; comenzile clienților pot rămâne blocate până la finalizarea sincronizării.',
    buttons:['Păstrează Hub deschis','Închide oricum'],defaultId:0,cancelId:0})===1;
}
const CASH_RECONCILIATION_TARGET = 241.74
const CASH_RECONCILIATION_MARKER = 'daily_cash_reconciliation_v0_1_83_241_74'

const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

app.enableSandbox()

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

const lifecycle = createAppLifecycle({
  confirmClose: () => {
    if (!confirmFinancialClose()) return false;
    confirmedQuit = true;
    return true;
  },
  canHideToTray: () => process.platform === 'win32' && Boolean(hubTray && !hubTray.isDestroyed()),
  getWindow: () => win,
  createWindow,
  quit: () => app.quit(),
  cleanup: [
    () => { hubTray?.destroy(); hubTray = null; },
    stopProtectedRegistrySync,
    stopDriverCashSync,
    () => { if (cashDayRolloverTimer) clearTimeout(cashDayRolloverTimer) },
    lockAllProtectedRegistrySessions,
    closeDb,
  ],
  reportError: error => console.error('[SHUTDOWN]', error),
})
if (hasSingleInstanceLock) {
  app.on('second-instance', () => lifecycle.reopen())
  app.on('before-quit', event => lifecycle.beforeQuit(event))
  app.on('will-quit', () => lifecycle.willQuit())
}

function isAllowedAppUrl(targetUrl: string) {
  try {
    const parsed = new URL(targetUrl)
    if (VITE_DEV_SERVER_URL) {
      return parsed.origin === new URL(VITE_DEV_SERVER_URL).origin
    }

    if (parsed.protocol !== 'file:') return false
    const targetPath = path.resolve(fileURLToPath(parsed))
    const appPath = path.resolve(path.join(DIST_PATH, 'index.html'))
    return targetPath === appPath
  } catch {
    return false
  }
}

function createHubTray() {
  if (process.platform !== 'win32') return;
  try {
    const icon = nativeImage.createFromPath(path.join(process.env.PUBLIC!, 'tray-icon.png'));
    if (icon.isEmpty()) throw new Error('Pictograma Hub nu este disponibilă.');
    hubTray = new Tray(icon);
    hubTray.setToolTip('Baker Hub — activ în fundal');
    hubTray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Deschide Baker Hub', click: () => lifecycle.reopen() },
      { type: 'separator' },
      { label: 'Închide definitiv', click: () => app.quit() },
    ]));
    hubTray.on('click', () => lifecycle.reopen());
    hubTray.on('double-click', () => lifecycle.reopen());
  } catch {
    hubTray?.destroy();
    hubTray = null;
    console.error('[TRAY] Pictograma nu a putut fi creată; închiderea normală rămâne disponibilă.');
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'VR - Hub Management',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: true,
      spellcheck: false,
    },
  })

  trustIpcSender(win.webContents)
  win.on('close', event => {
    if (process.platform === 'win32') lifecycle.windowClose(event);
  });
  // Windows session termination does not emit app.before-quit.
  win.on('session-end', () => lifecycle.sessionEnding());
  win.on('closed', () => {
    win = null;
    // Quit even if a utility window still exists; don't leave an invisible Writer.
    if (process.platform === 'win32') lifecycle.mainWindowClosed();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppUrl(targetUrl)) event.preventDefault()
  })
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  
  // Remove default menu (File, Edit, View, etc.)
  win.setMenu(null)

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
    win.webContents.openDevTools()
  } else {
    win.loadFile(path.join(DIST_PATH, 'index.html'))
  }

  win.webContents.once('did-finish-load', () => {
    if (app.isPackaged) void checkForUpdates()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  app.setAppUserModelId('com.winleaks.vrhubmanagement')
  cleanupStaleProtectedRegistryTemporaryFiles()
  if (hasSingleInstanceLock) cleanupStaleWindowsShareSnapshots()
  if (process.platform === 'win32' && getDeviceRole() === 'writer') {
    try {
      const processes = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      if (containsLegacyApplicationProcess(processes)) {
        dialog.showErrorBox(
          'Aplicația veche este încă deschisă',
          'Închide VR - Management Hub pe toate calculatoarele înainte de a porni noul Writer VR - Hub Management.',
        );
        app.quit();
        return;
      }
    } catch {
      dialog.showErrorBox(
        'Verificarea tranziției a eșuat',
        'Noul Writer nu pornește deoarece nu a putut verifica dacă aplicația veche este închisă.',
      );
      app.quit();
      return;
    }
  }
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })
  startSampling(() => app.getAppMetrics())
  initDb()
  if (getDeviceRole() === 'writer') {
    preparePastryWriter(db)
    try {
      const moved = await repairDecemberDriverCash(db, () => createVerifiedSnapshot(
        path.join(dbFolder, 'backups', `before-driver-cash-20261212-${Date.now()}.db`)
      ))
      if (moved) console.log(`[Daily Cash] Încasări mutate pe 12 decembrie: ${moved}`)
    } catch (error) {
      console.error('[Daily Cash] Corectarea datei a eșuat', error)
      dialog.showErrorBox('Daily Cash', 'Corectarea încasărilor din 12 decembrie a eșuat. Verifică backupul și repornește aplicația.')
    }
  }
  startDriverCashSync()
  startBillingPublisher()
  powerMonitor.on('resume',startDriverCashSync)
  startProtectedBillingPublisher()
  startDocumentSync()
  if (getDeviceRole() === 'writer') {
    try {
      const reconciliation = await runStartupCashReconciliation({
        markerKey: CASH_RECONCILIATION_MARKER,
        targetBalance: CASH_RECONCILIATION_TARGET,
        hasBalanceReconciliation: (markerKey) => cashRepo.hasBalanceReconciliation(markerKey),
        getActiveDay: () => cashRepo.getActiveDay(true),
        backupDatabase: () => backupDb(),
        reconcileBalanceOnce: (dayId, targetBalance, markerKey) => (
          cashRepo.reconcileBalanceOnce(dayId, targetBalance, markerKey)
        ),
      })
      if (reconciliation.applied) {
        console.log('[DAILY CASH] Soldul Writer a fost reconciliat o singură dată la £241.74.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Operația nu a putut fi finalizată.'
      dialog.showErrorBox('Reconcilierea Daily Cash a eșuat', message)
    }
  }
  // Writer publică snapshot-uri; Viewer descarcă doar versiuni Drive mai noi.
  const runAutomaticBackup = async () => {
    if (getDeviceRole() !== 'writer') return
    const result = await backupDb()
    if (win && !win.isDestroyed()) win.webContents.send('backup-completed', result)
  }
  const runViewerSync = async () => {
    if (getDeviceRole() !== 'viewer') return
    const result = await syncViewerFromCloud()
    if (result.updated && win) win.webContents.send('database-replica-updated', result)
  }
  const runCashDayRollover = async () => {
    if (getDeviceRole() !== 'writer') return
    try {
      const previousDay = cashRepo.getActiveDay(false)
      const currentDay = cashRepo.getActiveDay(true)
      if (previousDay?.id !== currentDay?.id) {
        if (win && !win.isDestroyed()) win.webContents.send('cash-day-rolled-over', currentDay)
        await runAutomaticBackup()
      }
    } catch (error) {
      console.error('Închiderea automată a casei a eșuat:', error)
      if (win && !win.isDestroyed()) {
        win.webContents.send('cash-day-rollover-error', 'Ziua de casă nu a putut fi închisă automat. Verifică Setări și data calculatorului.')
      }
    }
  }
  const scheduleCashDayRollover = () => {
    if (cashDayRolloverTimer) clearTimeout(cashDayRolloverTimer)
    cashDayRolloverTimer = setTimeout(() => {
      void runCashDayRollover().finally(scheduleCashDayRollover)
    }, millisecondsUntilNextLocalMidnight() + 250)
  }
  if (getDeviceRole() === 'writer') {
    void runCashDayRollover()
    scheduleCashDayRollover()
  }
  if (getDeviceRole() === 'writer') void runAutomaticBackup()
  setInterval(() => {
    void runAutomaticBackup()
  }, 10 * 60 * 1000);
  setInterval(() => {
    void runViewerSync()
  }, 60 * 1000);
  registerRawMaterialHandlers()
  registerFinishedProductHandlers()
  registerRecipeHandlers()
  const syncPastryStock=()=>{
    if(getDeviceRole()!=='writer')return;
    void flushPastrySales().catch(()=>{/* persisted for retry */});
    void resumePastryChanges().catch(()=>{/* retained for the next check */});
  };
  const refreshStock=()=>{if(getDeviceRole()==='writer')void readPastryReport('').catch(()=>{/* offline cache remains available */})};
  refreshStock();
  setInterval(refreshStock,60000).unref();
  syncPastryStock();
  setInterval(syncPastryStock,10000).unref();
  registerProductionHandlers()
  registerStockMovementHandlers()
  registerSystemHandlers()
  registerDailyCashHandlers()
  registerBillingHandlers()
  registerProtectedRegistryHandlers()
  initializeUpdater(() => {
    if (!confirmFinancialClose()) return false;
    confirmedQuit = true;
    return true;
  }, () => { confirmedQuit = false; })
  createWindow()
  lifecycle.ready()
  createHubTray()
  setTimeout(() => {
    void runViewerSync()
  }, 2000)
  
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
}).catch((error) => {
  console.error('[STARTUP ERROR] Inițializarea aplicației a eșuat:', error)
  const message = error instanceof Error ? error.message : 'Operația nu a putut fi finalizată.'
  dialog.showErrorBox(
    'VR - Hub Management nu a putut porni',
    `Datele locale nu au fost modificate. Detalii: ${message}`,
  )
  app.quit()
})
