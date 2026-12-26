import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reportCsv} from '../src/inventory-csv.mjs';
test('Profit export reconciles operating profit and flags unknown costs',()=>{
 const data={sales:25000,credits:1000,expenses:5000,products:[{name:'=Tea',qty:1,sales:24000,cost:4000,missing:0}],cost_entries:[],daily:[],profit_days:[],spending:[]};
 const csv=reportCsv(data,'2026-01-01','2026-01-01');
 assert.ok(csv.includes('"Operating profit before tax","15000"'));
 assert.ok(csv.includes("'=Tea"));
 data.cost_entries.push({cost:null});
 assert.ok(reportCsv(data,'2026-01-01','2026-01-01').includes('"Operating profit before tax","Pending"'));
});
import {inventoryCsv} from '../src/inventory-csv.mjs';
test('inventory CSV escapes quotes and neutralizes spreadsheet formulas',()=>{
 const csv=inventoryCsv([{name:'=HYPERLINK("bad")',sku:' +SUM(1)',barcode:'123',category:'Tea, coffee',stock_on_hand:5}]);
 assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));assert.ok(csv.includes('"\' +SUM(1)"'));assert.ok(csv.includes('"Tea, coffee"'));
});
