import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventoryCsv} from '../src/inventory-csv.mjs';
test('inventory CSV escapes quotes and neutralizes spreadsheet formulas',()=>{
 const csv=inventoryCsv([{name:'=HYPERLINK("bad")',sku:' +SUM(1)',barcode:'123',category:'Tea, coffee',stock_on_hand:5}]);
 assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));assert.ok(csv.includes('"\' +SUM(1)"'));assert.ok(csv.includes('"Tea, coffee"'));
});
