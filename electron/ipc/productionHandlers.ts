import {acknowledge,notices} from '../integrations/pastryRecovery';
import {getDeviceRole} from '../device/deviceRole';
import { db } from '../database/db';
import { dashboardSummary } from '../database/dashboard';
import {readPastryReport,submitPastryChange} from '../integrations/pastryReport';
import type {StockEntry} from '../../src/shared/pastryDaily';
import { productionRepo } from '../database/repositories/productionRepo';
import { handleTrustedIpc } from './trustedHandler';

export function registerProductionHandlers() {
  handleTrustedIpc('get-dashboard-summary', () => dashboardSummary(db, new Date().toISOString().slice(0, 10)));
  handleTrustedIpc('get-pastry-report', async (_,day:string) => {
    const connection=db;
    const snapshot=await readPastryReport(day);
    if(connection!==db||!connection.open)throw Error('Baza s-a schimbat.');
    if(snapshot.writer && getDeviceRole()==='writer')snapshot.recoveries=notices(connection);
    return snapshot;
  });
  handleTrustedIpc('acknowledge-pastry-result', (_,request:string) => acknowledge(db,request));
  handleTrustedIpc('edit-pastry-declaration', async (_,entry:import('../../src/shared/pastryDaily').EditRequest) => {
    await submitPastryChange('pastry.edit',entry);
  });
  handleTrustedIpc('post-pastry-stock', async (_,entry:StockEntry) => {
    await submitPastryChange('pastry.post',entry);
  });
  handleTrustedIpc('get-productions', (_, day?: string) => {
    return productionRepo.getAll(day);
  });

  handleTrustedIpc('add-production', (_, productId: number, quantity: number, date: string, notes: string) => {
    return productionRepo.create(productId, quantity, date, notes);
  });
}
