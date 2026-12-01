import {test} from 'node:test';
import assert from 'node:assert/strict';
import {documentHtml} from '../src/document-html.mjs';
const data={shop_name:'Test Shop',shop_reference:'SD-TEST',generated_at:'2026-12-01T01:00:00Z',order:{id:'order-123',customer_name:'<script>alert(1)</script>',customer_phone:'0770000000',customer_address:'Colombo',created_at:'2026-11-30T20:00:00Z',due_date:'2026-12-02',total_cents:500000,paid_cents:200000},lines:[{description:'Service & design',quantity:1,unit_price_cents:500000}],receipt:null};
test('invoice escapes user content and prints actual balances and Sri Lanka dates',()=>{
 const html=documentHtml(data);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
 for(const text of ['LKR 5,000.00','LKR 2,000.00','LKR 3,000.00','1 Dec 2026','2 Dec 2026','Service &amp; design'])assert.ok(html.includes(text),text);
 assert.ok(html.includes('not proof of payment'));
});
test('receipt identifies one payment without falsely marking the whole order paid',()=>{
 const html=documentHtml({...data,receipt:{id:'receipt-456',amount_cents:100000,method:'bank_transfer',reference:'<img src=x>',created_at:'2026-12-01T01:00:00Z'}});
 for(const text of ['PAYMENT RECEIPT','receipt-456','LKR 1,000.00','LKR 3,000.00','&lt;img src=x&gt;','only the payment shown'])assert.ok(html.includes(text),text);
 assert.ok(!html.includes('<tbody>'));
});
