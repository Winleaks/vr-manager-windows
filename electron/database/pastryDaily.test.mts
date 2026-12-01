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
