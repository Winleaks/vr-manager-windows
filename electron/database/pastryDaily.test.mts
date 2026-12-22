import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyProductTotals,type PastryLot} from '../../src/shared/pastryDaily.ts';

test('same product in the daily report adds up across workers, and uses the corrected quantity',()=>{
 const first:PastryLot={id:'one',product:'merdenea',name:'Merdenea',variant:'Brânză',qty:50,worker:'Ana',revision:0,time:'2026-12-01T20:00:00Z'};
 const later={...first,id:'two',worker:'Dan',qty:10};
 const otherVariant={...later,id:'three',product:'merdenea-dulce',variant:'Dulce',qty:4};
 const totals=dailyProductTotals([first,later,otherVariant]);
 assert.equal(totals.length,2);
 assert.equal(totals.find(p=>p.product===first.product)?.qty,60);
 assert.equal(totals.find(p=>p.product===first.product)?.lots.length,2);
 assert.equal(dailyProductTotals([first,{...later,qty:8,revision:1}])[0].qty,58);
 assert.equal(dailyProductTotals([]).length,0);
});

import { productionRows, shiftDate, type PastryReport, type ManualProduction } from '../../src/shared/pastryDaily.ts';

test('production follows the shift across midnight, DST, leap years and year boundaries', () => {
  for (const [production, delivery] of [
    ['2026-12-02', '2026-12-03'], ['2026-12-31', '2027-01-01'],
    ['2024-02-29', '2024-03-01'], ['2026-03-29', '2026-03-30'],
  ]) {
    assert.equal(shiftDate(production, 1), delivery);
    assert.equal(shiftDate(delivery, -1), production);
  }
});

test('daily table reconciles corrected lots and mapped manual quantities by product and unit', () => {
  const product = {id:'a', name:'Plăcintă', variant:'Brânză', stockUnit:'buc', shelf:null};
  const lot = {id:'1',product:'a', name:'Plăcintă',variant:'Brânză',qty:70, time:'2026-12-02T23:50:00Z',worker:'Ana',revision:0};
  const report: PastryReport = {day:'2026-12-03',activeDay:'2026-12-03',products:[product],
    lots:[lot,{...lot,id:'2',qty:11,revision:1,time:'2026-12-03T00:10:00Z'}],journal:[],pending:[],totals:[]};
  const day = '2026-12-02';
  const entry: ManualProduction = {production_date:day,finished_product_id:1,external_product_id:'a',
    product_name:'Plăcintă',production_unit:'BUC',quantity_produced:2,notes:'Schimb 1'};
  assert.equal(productionRows(day, report, [])[0].quantity,81);
  const hidden = {...report, products:[{...product, active:false}]};
  assert.equal(productionRows(day, hidden, [{...entry,active:0}])[0].quantity,83);
  assert.equal(productionRows(day, undefined, [{...entry,active:0}])[0].quantity,2);
  const rows = productionRows(day, report, [entry,{...entry,production_unit:'kg'}, {...entry,external_product_id:null},
    {...entry,production_date:'2026-12-01'}]);
  assert.equal(rows.length,3);
  const mixed = rows.find(row=>row.manual && row.pastry);
  assert.equal(mixed?.quantity,83);
  assert.deepEqual(mixed?.notes,['Schimb 1']);
  assert.deepEqual(productionRows('2026-12-03',report,[entry]),[]);
});

test('cele 759 din raportul pentru livrarea din 2 decembrie apar exclusiv la fabricația din 1 decembrie',()=>{
  const lots=[120,267,70,135,84,72,11].map((qty,i)=>({id:String(i),product:String(i===6?2:i),name:'Produs '+(i===6?2:i),
    qty,revision:0,time:'2026-12-02T00:10:00Z',worker:'Ana',variant:null}));
  const report:PastryReport={day:'2026-12-02',activeDay:'2026-12-03',products:[],lots,journal:[],pending:[],totals:[]};
  const rows=productionRows('2026-12-01',report,[]);
  assert.equal(rows.length,6);
  assert.equal(rows.reduce((n,r)=>n+r.quantity,0),759);
  assert.equal(productionRows('2026-12-02',report,[]).length,0);
});

import {officeProductionDay} from '../../src/shared/pastryDaily.ts';
test('management opens on yesterday in London even when the pastry shift is stale',()=>{
  assert.equal(officeProductionDay(new Date('2026-12-03T16:44:00Z')),'2026-12-02');
  assert.equal(officeProductionDay(new Date('2026-07-01T23:30:00Z')),'2026-07-01');
});
