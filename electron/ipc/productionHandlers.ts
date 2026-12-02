import {createVrBakerClient} from '../integrations/vrBakerIntegration';
import {readPastryReport} from '../integrations/pastryReport';
import type {StockEntry} from '../../src/shared/pastryDaily';
import { productionRepo } from '../database/repositories/productionRepo';
import { handleTrustedIpc } from './trustedHandler';

export function registerProductionHandlers() {
  handleTrustedIpc('get-pastry-report', (_,day:string) => readPastryReport(day));
  handleTrustedIpc('edit-pastry-declaration', async (_,entry:import('../../src/shared/pastryDaily').EditRequest) => {
    await createVrBakerClient().request('pastry.edit',{...entry},entry.request);
  });
  handleTrustedIpc('post-pastry-stock', async (_,entry:StockEntry) => {
    await createVrBakerClient().request('pastry.post',{...entry},entry.request);
  });
  handleTrustedIpc('get-productions', () => {
    return productionRepo.getAll();
  });

  handleTrustedIpc('add-production', (_, productId: number, quantity: number, date: string, notes: string) => {
    return productionRepo.create(productId, quantity, date, notes);
  });
}
