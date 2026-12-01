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

test('cancelled invoices show credits and refund liability without negative outstanding',()=>{
 const html=documentHtml({...data,order:{...data.order,total_cents:490000,discount_cents:10000,credit_cents:490000,refunded_cents:50000,cancelled_at:'2026-12-01T01:00:00Z'}});
 for(const text of ['CANCELLED ORDER','Discount included','Credits','Refunds paid','Refund still owed','LKR 1,500.00'])assert.ok(html.includes(text),text);
 assert.ok(!html.includes('LKR -'));
});

test('business branding escapes text and accepts only embedded PNG logo data',()=>{
 const business={phone:'0770000000',whatsapp:'0771234567',business_email:'shop@example.test',address:'Shop <address>',registration_number:'REG-1',receipt_message:'Thanks <img src=x>',return_policy:'Return & exchange'};
 const html=documentHtml({...data,business,logo_data_url:'data:image/png;base64,aGVsbG8='});
 for(const text of ['Business logo','Shop &lt;address&gt;','0771234567','shop@example.test','REG-1','Thanks &lt;img src=x&gt;','Return &amp; exchange'])assert.ok(html.includes(text),text);
 assert.ok(html.includes('src="data:image/png;base64,aGVsbG8="'));
 for(const url of ['https://tracker.test/logo.png','javascript:alert(1)','data:image/svg+xml;base64,aGVsbG8=','data:image/png;base64,a" onerror="alert(1)'])assert.ok(!documentHtml({...data,business,logo_data_url:url}).includes('<img class="business-logo"'));
});
