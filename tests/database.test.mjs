import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Execute the actual migration in PostgreSQL WASM, with only Supabase Auth's
// uid() and role environment stubbed. These are not remote Auth/email tests.
const pg = new PGlite();
const admin = randomUUID(), sellerA = randomUUID(), sellerB = randomUUID();
let shopA, shopB, orderA;
const one = async (sql, params = []) => (await pg.query(sql, params)).rows[0];
async function as(user, sql, params = []) {
  await pg.exec('begin; set local role authenticated;');
  try {
    await pg.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    const result = await pg.query(sql, params);
    await pg.exec('commit');
    return result;
  } catch (error) { await pg.exec('rollback'); throw error; }
}
const lines = [{ description: 'Custom order', quantity: 1, unit_price_cents: 500000 }];
const create = (user, requestId = randomUUID(), advance = 200000, items = lines) => as(user,
  "select public.create_order($1,'Nimal','0771234567','', $2::jsonb,$3,'cash') as id",
  [requestId, JSON.stringify(items), advance]);
const renew = (user, shop, id = randomUUID(), months = 1, amount = 150000 * months) => as(user,
  "select public.renew_shop($1,$2,$3,$4,'BANK-TEST') as expiry", [shop,id,months,amount]);

before(async () => {
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth,public to authenticated,anon,service_role;
    grant execute on function auth.uid() to authenticated,anon,service_role;`);
  await pg.exec(await readFile(new URL('../supabase/migrations/202611290001_core.sql', import.meta.url), 'utf8'));
  for (const id of [admin,sellerA,sellerB]) await pg.query('insert into auth.users values($1)',[id]);
  await pg.query("insert into public.profiles values($1,'admin')", [admin]);
  shopA = (await one("select public.provision_seller($1,$2,'Shop A','a@example.test') as id",[admin,sellerA])).id;
  shopB = (await one("select public.provision_seller($1,$2,'Shop B','b@example.test') as id",[admin,sellerB])).id;
});
after(async () => { await pg.close(); });

test('invited shops start inactive; sellers cannot activate, provision, or assign admin', async () => {
  await assert.rejects(create(sellerA), /subscription is inactive/);
  await assert.rejects(renew(sellerA,shopA), /Admin access required/);
  await assert.rejects(as(sellerA,"update public.profiles set role='admin' where id=$1",[sellerA]), /permission denied/);
  await assert.rejects(as(sellerA,"update public.shops set paid_until=now()+interval '30 days'"), /permission denied/);
  await assert.rejects(as(sellerA,"select public.provision_seller($1,$2,'Evil','evil@example.test')",[admin,sellerA]), /permission denied/);
  await assert.rejects(as(sellerA,'select private.writable_shop()'), /permission denied/);
  await renew(admin,shopA); await renew(admin,shopB);
});
test('LKR 5,000 order and LKR 2,000 advance atomically leave LKR 3,000 owed', async () => {
  const request = randomUUID();
  orderA = (await create(sellerA,request)).rows[0].id;
  const o = (await as(sellerA,'select * from public.orders where id=$1',[orderA])).rows[0];
  assert.equal(Number(o.total_cents)-Number(o.paid_cents),300000);
  assert.equal((await as(sellerA,'select * from public.order_lines where order_id=$1',[orderA])).rows.length,1);
  assert.equal((await as(sellerA,'select * from public.payments where order_id=$1',[orderA])).rows.length,1);
  assert.equal((await create(sellerA,request)).rows[0].id,orderA);
  await assert.rejects(create(sellerA,request,100000), /already saved an order/);
  assert.equal(Number((await one('select count(*) as n from public.orders')).n),1);
});
test('tenant isolation blocks other sellers, platform admin sales reads and forged writes', async () => {
  assert.equal((await as(sellerB,'select * from public.orders where id=$1',[orderA])).rows.length,0);
  assert.equal((await as(sellerB,'select * from public.order_lines where order_id=$1',[orderA])).rows.length,0);
  assert.equal((await as(sellerB,'select * from public.payments where order_id=$1',[orderA])).rows.length,0);
  assert.equal((await as(admin,'select * from public.orders')).rows.length,0);
  await assert.rejects(as(sellerB,"select public.record_payment($1,$2,100,'cash','')",[orderA,randomUUID()]), /Order not found/);
  await assert.rejects(as(sellerA,"update public.orders set paid_cents=total_cents"), /permission denied/);
  await assert.rejects(as(sellerA,'select public.admin_summary()'), /Admin access required/);
});
test('payment retry produces one ledger entry, mismatched retries and overpayments fail', async () => {
  const request = randomUUID();
  const pay = () => as(sellerA,"select public.record_payment($1,$2,100000,'bank_transfer','BANK-1') as id",[orderA,request]);
  const first = (await pay()).rows[0].id;
  assert.equal((await pay()).rows[0].id,first);
  await assert.rejects(as(sellerA,"select public.record_payment($1,$2,150000,'bank_transfer','BANK-1')",[orderA,request]),/already used/);
  await assert.rejects(as(sellerA,"select public.record_payment($1,$2,300000,'cash','')",[orderA,randomUUID()]),/cannot exceed/);
  await assert.rejects(as(sellerA,"select public.record_payment($1,$2,-1,'cash','')",[orderA,randomUUID()]),/must be positive/);
  const o = await one('select * from public.orders where id=$1',[orderA]);
  assert.equal(Number(o.paid_cents),300000);
  assert.equal(Number((await one('select sum(amount_cents) as paid from public.payments where order_id=$1',[orderA])).paid),300000);
});
test('invalid lines and advances leave no partial order or payment records', async () => {
  const before = Number((await one('select count(*) as n from public.orders')).n);
  await assert.rejects(create(sellerA,randomUUID(),600000), /Invalid order total/);
  await assert.rejects(create(sellerA,randomUUID(),0,[...lines,{description:'Invalid',quantity:0,unit_price_cents:100}]), /Invalid order item/);
  await assert.rejects(create(sellerA,randomUUID(),0,[{description:'Fraction',quantity:1.5,unit_price_cents:100}]), /Invalid order item/);
  await assert.rejects(create(sellerA,randomUUID(),0,[]), /between 1 and 100/);
  assert.equal(Number((await one('select count(*) as n from public.orders')).n),before);
});
test('expiry preserves read access but blocks every seller write; renewal restores it', async () => {
  await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
  assert.equal((await as(sellerA,'select * from public.orders where id=$1',[orderA])).rows.length,1);
  await assert.rejects(create(sellerA), /subscription is inactive/);
  await assert.rejects(as(sellerA,"select public.record_payment($1,$2,100,'cash','')",[orderA,randomUUID()]), /subscription is inactive/);
  await renew(admin,shopA);
  assert.ok((await create(sellerA)).rows[0].id);
});
test('early renewal preserves paid time and retried renewal does not extend it twice', async () => {
  const old = new Date((await one('select paid_until from public.shops where id=$1',[shopA])).paid_until);
  const request = randomUUID();
  const next = new Date((await renew(admin,shopA,request)).rows[0].expiry);
  assert.equal(next.getTime()-old.getTime(),30*86400000);
  assert.equal(new Date((await renew(admin,shopA,request)).rows[0].expiry).getTime(),next.getTime());
  await assert.rejects(renew(admin,shopB,request),/already used/);
  await assert.rejects(renew(admin,shopA,randomUUID(),1,1), /must match/);
  assert.equal(Number((await one('select count(*) as n from public.subscription_payments where request_id=$1',[request])).n),1);
});
test('suspension blocks business reads and writes; restoration still respects expiry', async () => {
  await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);
  for (const table of ['orders','order_lines','payments']) assert.equal((await as(sellerA,`select * from public.${table}`)).rows.length,0);
  await assert.rejects(as(sellerA,'select public.seller_summary()'), /access unavailable/);
  await assert.rejects(create(sellerA), /subscription is inactive/);
  // Shop metadata stays available to explain the suspension and show support instructions.
  assert.equal((await as(sellerA,'select * from public.shops')).rows.length,1);
  await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);
  assert.ok((await as(sellerA,'select * from public.orders')).rows.length>0);
});
test('summaries separate subscription income from seller payments; changes are audited', async () => {
  const seller = (await as(sellerA,'select public.seller_summary() as data')).rows[0].data;
  assert.equal(seller.sales_cents,1000000);
  assert.equal(seller.received_cents,500000);
  assert.equal(seller.outstanding_cents,500000);
  const platform = (await as(admin,'select public.admin_summary() as data')).rows[0].data;
  assert.equal(platform.shops,2);
  assert.equal(platform.active,2);
  assert.equal(platform.received_cents,600000);
  assert.ok((await as(admin,"select * from public.audit_log where action='subscription.renewed'")).rows.length>=4);
  assert.equal((await as(sellerA,'select * from public.audit_log')).rows.length,0);
});
test('platform fee changes are admin-only and preserve existing shop pricing', async () => {
  await assert.rejects(as(sellerA,"select public.update_platform_settings(1,'x')"), /Admin access required/);
  await as(admin,"select public.update_platform_settings(200000,'Bank details supplied by admin')");
  assert.equal(Number((await one('select monthly_fee_cents from public.shops where id=$1',[shopA])).monthly_fee_cents),150000);
  assert.equal(Number((await as(sellerA,'select monthly_fee_cents from public.platform_settings')).rows[0].monthly_fee_cents),200000);
});
test('anonymous users have no ledger access or execution privileges', async () => {
  await pg.exec('begin; set local role anon;');
  await assert.rejects(pg.query('select * from public.orders'), /permission denied/);
  await pg.exec('rollback; begin; set local role anon;');
  await assert.rejects(pg.query('select public.seller_summary()'), /permission denied/);
  await pg.exec('rollback;');
});

const customerA = randomUUID(), itemA = randomUUID();
let linkedOrder;
const saveCustomer = (user, id = customerA, version = 0, name = 'Customer A', archived = false) => as(user,
  "select public.save_customer($1,$2,$3,'0770000000','Colombo',$4) as id",[id,version,name,archived]);
const saveItem = (user, id = itemA, version = 0, price = 500000, archived = false) => as(user,
  "select public.save_catalog_item($1,$2,'Service A','service',$3,$4) as id",[id,version,price,archived]);
const linked = (user, request = randomUUID(), customer = customerA, item = itemA) => as(user,
  "select public.create_order_v2($1,$2,'Ignored snapshot','', '',$3::jsonb,200000,'cash') as id",
  [request,customer,JSON.stringify([{catalog_item_id:item,description:'Agreed service',quantity:1,unit_price_cents:500000}])]);
const advance = (user, order, expected, status, request = randomUUID()) => as(user,
  'select public.advance_order_status($1,$2,$3,$4) as status',[order,expected,status,request]);

test('stage 2 migration preserves existing orders and payments', async () => {
  const before = await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]);
  await pg.exec(await readFile(new URL('../supabase/migrations/202611300002_seller_tools.sql', import.meta.url),'utf8'));
  const after = await one('select total_cents,paid_cents,fulfilment_status,customer_id from public.orders where id=$1',[orderA]);
  assert.equal(after.total_cents,before.total_cents); assert.equal(after.paid_cents,before.paid_cents);
  assert.equal(after.fulfilment_status,'new'); assert.equal(after.customer_id,null);
});
test('customer/catalogue saves retry safely, validate values and enforce tenant isolation', async () => {
  await saveCustomer(sellerA); await saveItem(sellerA);
  await saveCustomer(sellerA); await saveItem(sellerA);
  assert.equal(Number((await one('select count(*) as n from public.customers')).n),1);
  assert.equal(Number((await one('select count(*) as n from public.catalog_items')).n),1);
  for(const table of ['customers','catalog_items']) {
    assert.equal((await as(sellerB,`select * from public.${table}`)).rows.length,0);
    assert.equal((await as(admin,`select * from public.${table}`)).rows.length,0);
    await assert.rejects(as(sellerA,`delete from public.${table}`),/permission denied/);
  }
  await assert.rejects(saveCustomer(sellerB),/Customer not found/);
  await assert.rejects(saveItem(sellerB),/Item not found/);
  await assert.rejects(saveCustomer(sellerA,randomUUID(),0,'   '),/check constraint/);
  await assert.rejects(saveItem(sellerA,randomUUID(),0,0),/check constraint/);
  await saveCustomer(sellerA,customerA,1,'Customer renamed');
  await assert.rejects(saveCustomer(sellerA,customerA,1,'Stale overwrite'),/Customer changed/);
});
test('linked order snapshots contact and prices; retries survive later directory changes', async () => {
  const request = randomUUID();
  linkedOrder=(await linked(sellerA,request)).rows[0].id;
  await saveCustomer(sellerA,customerA,2,'New name');
  await saveItem(sellerA,itemA,1,700000);
  const o=await one('select * from public.orders where id=$1',[linkedOrder]);
  assert.equal(o.customer_name,'Customer renamed');assert.equal(o.customer_address,'Colombo');assert.equal(o.customer_id,customerA);
  assert.equal(Number(o.total_cents),500000);assert.equal(Number(o.paid_cents),200000);
  const line=await one('select * from public.order_lines where order_id=$1',[linkedOrder]);
  assert.equal(line.catalog_item_id,itemA);assert.equal(Number(line.unit_price_cents),500000);
  assert.equal((await linked(sellerA,request)).rows[0].id,linkedOrder);
  await assert.rejects(linked(sellerA,request,null),/already saved another order/);
  await assert.rejects(linked(sellerB),/Customer is unavailable/);
  await assert.rejects(linked(sellerB,randomUUID(),null),/Catalogue item is unavailable/);
});
test('archiving preserves history and blocks selection; restoration re-enables it', async () => {
  await saveCustomer(sellerA,customerA,3,'New name',true);
  await assert.rejects(linked(sellerA),/Customer is unavailable/);
  assert.equal((await as(sellerA,'select * from public.orders where customer_id=$1',[customerA])).rows.length,1);
  await saveCustomer(sellerA,customerA,4,'New name',false);
  await saveItem(sellerA,itemA,2,700000,true);
  await assert.rejects(linked(sellerA),/Catalogue item is unavailable/);
  await saveItem(sellerA,itemA,3,700000,false);
  assert.equal((await as(sellerA,'select * from public.catalog_items where id=$1',[itemA])).rows[0].archived,false);
});
test('status transitions are sequential, auditable, idempotent and independent of payments', async () => {
  const request=randomUUID();
  await assert.rejects(advance(sellerB,linkedOrder,'new','preparing'),/Order not found/);
  await assert.rejects(advance(sellerA,linkedOrder,'new','delivered'),/Invalid status transition/);
  await advance(sellerA,linkedOrder,'new','preparing',request);
  await advance(sellerA,linkedOrder,'new','preparing',request);
  await assert.rejects(advance(sellerA,linkedOrder,'new','ready',request),/already used/);
  await assert.rejects(advance(sellerA,linkedOrder,'new','preparing'),/status changed/);
  await advance(sellerA,linkedOrder,'preparing','ready');
  await advance(sellerA,linkedOrder,'ready','delivered');
  await assert.rejects(advance(sellerA,linkedOrder,'delivered','new'),/Invalid status transition/);
  const o=await one('select * from public.orders where id=$1',[linkedOrder]);
  assert.equal(o.fulfilment_status,'delivered');assert.equal(Number(o.paid_cents),200000);
  assert.equal((await as(sellerA,'select * from public.order_status_events where order_id=$1',[linkedOrder])).rows.length,3);
  assert.equal((await as(sellerB,'select * from public.order_status_events')).rows.length,0);
});
test('new features respect expiry and suspension in every write path', async () => {
  await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
  for(const action of [()=>saveCustomer(sellerA),()=>saveItem(sellerA),()=>linked(sellerA),()=>advance(sellerA,orderA,'new','preparing')]) await assert.rejects(action(),/subscription is inactive/);
  assert.equal((await as(sellerA,'select * from public.customers')).rows.length,1);
  await renew(admin,shopA);
  await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);
  for(const table of ['customers','catalog_items','order_status_events']) assert.equal((await as(sellerA,`select * from public.${table}`)).rows.length,0);
  await assert.rejects(saveCustomer(sellerA),/subscription is inactive/);
  await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);
});

let dueOrder; const dueRequest = randomUUID(); let sriLankaToday;
const createDue = (user, request = dueRequest, due = sriLankaToday) => as(user,
 "select public.create_order_v3($1,null,'Due Customer','','INTERNAL PRIVATE NOTE',$2::jsonb,200000,'cash',$3::date) as id",
 [request,JSON.stringify(lines),due]);
const changeDue = (user, order, expected, due, request = randomUUID()) => as(user,
 'select public.set_order_due_date($1,$2::date,$3::date,$4)',[order,expected,due,request]);

test('stage 3 migration preserves balances; due creation is atomic and retry-safe',async()=>{
 const before=await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]);
 await pg.exec(await readFile(new URL('../supabase/migrations/202612010003_due_dates_documents.sql',import.meta.url),'utf8'));
 assert.deepEqual(await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]),before);
 sriLankaToday=(await one("select to_char(now() at time zone 'Asia/Colombo','YYYY-MM-DD') as d")).d;
 dueOrder=(await createDue(sellerA)).rows[0].id;
 assert.equal((await createDue(sellerA)).rows[0].id,dueOrder);
 await assert.rejects(createDue(sellerA,dueRequest,null),/another due date/);
 const n=Number((await one('select count(*) as n from public.orders')).n);
 await assert.rejects(createDue(sellerA,randomUUID(),'1999-01-01'),/check constraint/);
 assert.equal(Number((await one('select count(*) as n from public.orders')).n),n);
});
test('due-date summary uses Sri Lanka calendar and excludes delivered work',async()=>{
 await createDue(sellerA,randomUUID(),'2000-01-01');
 const summary=(await as(sellerA,'select public.seller_summary_v3() as data')).rows[0].data;
 assert.equal(summary.today_date,sriLankaToday);assert.equal(summary.due_today,1);assert.equal(summary.overdue,1);
 await advance(sellerA,dueOrder,'new','preparing');await advance(sellerA,dueOrder,'preparing','ready');await advance(sellerA,dueOrder,'ready','delivered');
 assert.equal((await as(sellerA,'select public.seller_summary_v3() as data')).rows[0].data.due_today,0);
 await assert.rejects(changeDue(sellerA,dueOrder,sriLankaToday,null),/cannot be rescheduled/);
});
test('rescheduling is audited, retry-safe, prevents stale changes and cannot cross tenants',async()=>{
 const id=(await createDue(sellerA,randomUUID(),null)).rows[0].id,request=randomUUID();
 await assert.rejects(changeDue(sellerB,id,null,sriLankaToday),/Order not found/);
 await changeDue(sellerA,id,null,sriLankaToday,request);await changeDue(sellerA,id,null,sriLankaToday,request);
 assert.equal((await as(sellerA,'select * from public.order_due_events where order_id=$1',[id])).rows.length,1);
 await assert.rejects(changeDue(sellerA,id,null,null,request),/already used/);
 await assert.rejects(changeDue(sellerA,id,null,null),/Due date changed/);
 await changeDue(sellerA,id,sriLankaToday,null);
 assert.equal((await one('select due_date from public.orders where id=$1',[id])).due_date,null);
 assert.equal((await as(sellerB,'select * from public.order_due_events')).rows.length,0);
});
test('document snapshot contains exact financials, excludes private notes and checks receipt ownership',async()=>{
 const receipt=(await one('select id from public.payments where order_id=$1',[dueOrder])).id;
 const doc=(await as(sellerA,'select public.order_document($1,$2) as data',[dueOrder,receipt])).rows[0].data;
 assert.equal(doc.order.total_cents,500000);assert.equal(doc.order.paid_cents,200000);assert.equal(doc.receipt.amount_cents,200000);
 assert.equal(doc.lines.length,1);assert.equal(doc.order.note,undefined);assert.equal(doc.order.request_payload,undefined);
 await assert.rejects(as(sellerB,'select public.order_document($1,null)',[dueOrder]),/Order not found/);
 await assert.rejects(as(admin,'select public.order_document($1,null)',[dueOrder]),/Order not found/);
 await assert.rejects(as(sellerA,'select public.order_document($1,$2)',[orderA,receipt]),/Payment not found/);
});
test('expiry permits documents but not scheduling; suspension blocks documents',async()=>{
 await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
 assert.ok((await as(sellerA,'select public.order_document($1,null) as data',[dueOrder])).rows[0].data.order.id);
 await assert.rejects(changeDue(sellerA,orderA,null,sriLankaToday),/subscription is inactive/);
 await assert.rejects(createDue(sellerA,randomUUID()),/subscription is inactive/);
 await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);
 await assert.rejects(as(sellerA,'select public.order_document($1,null)',[dueOrder]),/Order not found/);
 await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);await renew(admin,shopA);
});

const stockItem=randomUUID();
const stockAdjust=(user,delta,request=randomUUID(),item=stockItem)=>as(user,"select public.adjust_stock($1,$2,'Stock count',$3) as balance",[item,delta,request]);
const stockSale=(user,quantity=1,request=randomUUID(),items=null)=>as(user,
 "select public.create_order_v4($1,null,'Stock Customer','','',$2::jsonb,100,'cash',null) as id",
 [request,JSON.stringify(items??[{catalog_item_id:stockItem,description:'Tracked product',quantity,unit_price_cents:10000}])]);
test('inventory migration preserves balances and does not invent historical stock',async()=>{
 const before=await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]);
 await pg.exec(await readFile(new URL('../supabase/migrations/202612010004_inventory.sql',import.meta.url),'utf8'));
 assert.deepEqual(await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]),before);
 const old=await one('select track_stock,stock_on_hand from public.catalog_items where id=$1',[itemA]);
 assert.equal(old.track_stock,false);assert.equal(old.stock_on_hand,0);
 await as(sellerA,"select public.save_catalog_item_v2($1,0,'Tracked product','product',10000,false,true,2)",[stockItem]);
 await assert.rejects(as(sellerA,"select public.save_catalog_item_v2($1,0,'Service','service',10000,false,true,2)",[randomUUID()]),/Invalid inventory settings/);
 await assert.rejects(as(sellerA,"select public.save_catalog_item_v2($1,1,'Tracked product','product',10000,false,false,2)",[stockItem]),/cannot be disabled/);
});
test('opening stock is ledger-backed, idempotent, bounded and isolated',async()=>{
 const request=randomUUID();await stockAdjust(sellerA,5,request);await stockAdjust(sellerA,5,request);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,5);
 await assert.rejects(stockAdjust(sellerA,6,request),/already used/);
 await assert.rejects(stockAdjust(sellerA,-6),/below zero/);
 await assert.rejects(stockAdjust(sellerA,0),/non-zero/);
 await assert.rejects(stockAdjust(sellerB,5),/unavailable/);
 await assert.rejects(as(sellerA,'update public.catalog_items set stock_on_hand=500'),/permission denied/);
 assert.equal((await as(sellerB,'select * from public.stock_movements')).rows.length,0);
 assert.equal((await as(sellerA,'select * from public.stock_movements')).rows.length,1);
});
test('sale deducts stock once; insufficient combined lines roll back order and payment',async()=>{
 const request=randomUUID();const oid=(await stockSale(sellerA,2,request)).rows[0].id;
 assert.equal((await stockSale(sellerA,2,request)).rows[0].id,oid);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,3);
 const before=await one('select (select count(*) from public.orders) as orders,(select count(*) from public.payments) as payments');
 const duplicateLines=[1,2].map(()=>({catalog_item_id:stockItem,description:'Tracked product',quantity:2,unit_price_cents:10000}));
 await assert.rejects(stockSale(sellerA,1,randomUUID(),duplicateLines),/Insufficient stock/);
 assert.deepEqual(await one('select (select count(*) from public.orders) as orders,(select count(*) from public.payments) as payments'),before);
 await advance(sellerA,oid,'new','preparing');await advance(sellerA,oid,'preparing','ready');await advance(sellerA,oid,'ready','delivered');
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,3);
 assert.equal((await as(sellerA,"select * from public.stock_movements where order_id=$1",[oid])).rows.length,1);
});
test('last available unit cannot be sold twice; low stock totals reflect the ledger',async()=>{
 await stockSale(sellerA,2);
 const stats=(await as(sellerA,'select public.inventory_summary() as data')).rows[0].data;
 assert.equal(stats.units,1);assert.equal(stats.low_stock,1);assert.equal(stats.out_of_stock,0);
 await stockSale(sellerA,1);
 await assert.rejects(stockSale(sellerA,1),/Insufficient stock/);
 assert.equal((await as(sellerA,'select public.inventory_summary() as data')).rows[0].data.out_of_stock,1);
 const sum=Number((await one('select sum(quantity_delta) as n from public.stock_movements where item_id=$1',[stockItem])).n);
 assert.equal(sum,0);
});
test('legacy endpoints cannot bypass inventory; custom/service lines remain untracked',async()=>{
 await assert.rejects(create(sellerA),/permission denied/);
 await assert.rejects(linked(sellerA),/permission denied/);
 await assert.rejects(createDue(sellerA,randomUUID()),/permission denied/);
 await assert.rejects(saveItem(sellerA),/permission denied/);
 await stockSale(sellerA,1,randomUUID(),[{description:'Custom service',quantity:1,unit_price_cents:10000}]);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,0);
});
test('inventory respects expiry/suspension and preserves read access when expired',async()=>{
 await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
 await assert.rejects(stockAdjust(sellerA,5),/subscription is inactive/);
 await assert.rejects(stockSale(sellerA),/subscription is inactive/);
 assert.ok((await as(sellerA,'select public.inventory_summary() as data')).rows[0].data);
 await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);
 assert.equal((await as(sellerA,'select * from public.stock_movements')).rows.length,0);
 await assert.rejects(as(sellerA,'select public.inventory_summary()'),/access unavailable/);
 await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);await renew(admin,shopA);
});
const supplierId=randomUUID();let purchaseId,purchaseLine,returnOrder;
const adj=(mode,quantity,expected=0,cost=100,request=randomUUID(),user=sellerA)=>as(user,"select public.adjust_stock_v2($1,$2,$3,$4,$5,'Verified stock count',$6) as data",[stockItem,mode,quantity,expected,cost,request]);
const details=async(sku='SKU-1',request=randomUUID(),user=sellerA,version=null)=>as(user,"select public.save_item_details($1,$2,$3,'123456','General',100,$4)",[stockItem,version??(await one('select version from public.catalog_items where id=$1',[stockItem])).version,sku,request]);
const purchase=(qty=10,cost=200,request=randomUUID(),user=sellerA)=>as(user,"select public.create_purchase($1,'PO-001',$2::jsonb,$3) as id",[supplierId,JSON.stringify([{item_id:stockItem,quantity:qty,unit_cost_cents:cost}]),request]);
const receive=(qty,request=randomUUID(),user=sellerA)=>as(user,"select public.receive_purchase($1,$2::jsonb,'DELIVERY-1',$3)",[purchaseId,JSON.stringify([{line_id:purchaseLine,quantity:qty}]),request]);
const returned=(qty,restock=true,request=randomUUID(),user=sellerA)=>as(user,"select public.record_stock_return($1,$2,$3,$4,'Customer returned goods',$5)",[returnOrder,stockItem,qty,restock,request]);
test('inventory operations migration preserves stock and secures legacy writes',async()=>{
 const before=await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem]);
 await pg.exec(await readFile(new URL('../supabase/migrations/202612010005_inventory_operations.sql',import.meta.url),'utf8'));
 assert.deepEqual(await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem]),before);
 await assert.rejects(stockAdjust(sellerA,1),/permission denied/);
 await as(sellerA,"select public.save_supplier($1,0,'Supplier A','','','',false)",[supplierId]);
 await as(sellerA,"select public.save_supplier($1,0,'Supplier A','','','',false)",[supplierId]);
 await assert.rejects(as(sellerB,"select public.save_supplier($1,1,'Changed','','','',false)",[supplierId]),/not found/);
 assert.equal((await as(sellerB,'select * from public.suppliers')).rows.length,0);
});
test('metadata uniqueness, stale versions and tenant isolation',async()=>{
 await details();await assert.rejects(details('Changed',randomUUID(),sellerA,1),/changed/);
 await assert.rejects(details('Wrong',randomUUID(),sellerB),/not found/);
 await assert.rejects(as(sellerA,"select public.save_item_details($1,$2,'sku-1','','',null,$3)",[itemA,(await one('select version from public.catalog_items where id=$1',[itemA])).version,randomUUID()]),/unique/);
 const req=randomUUID(),v=(await one('select version from public.catalog_items where id=$1',[stockItem])).version;
 await details('SKU-1',req,sellerA,v);await details('SKU-1',req,sellerA,v);
});
test('stock counts reject stale values; adjustments and zero counts are retry safe',async()=>{
 const req=randomUUID();await adj('add',10,0,100,req);await adj('add',10,0,100,req);
 await assert.rejects(adj('add',11,0,100,req),/already used/);
 await assert.rejects(adj('count',5,0),/Stock changed/);
 await adj('count',10,10);await adj('count',8,10);
 await assert.rejects(adj('remove',9),/below zero/);
 await assert.rejects(adj('add',1,0,100,randomUUID(),sellerB),/unavailable/);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,8);
});
test('purchases do not add stock until receipt; whole quantities and ownership enforced',async()=>{
 const req=randomUUID();purchaseId=(await purchase(10,200,req)).rows[0].id;
 assert.equal((await purchase(10,200,req)).rows[0].id,purchaseId);
 purchaseLine=(await one('select id from public.purchase_lines where purchase_order_id=$1',[purchaseId])).id;
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,8);
 await assert.rejects(purchase(1.5),/whole quantities/);await assert.rejects(purchase(1,100,randomUUID(),sellerB),/unavailable/);
 await assert.rejects(receive(1,randomUUID(),sellerB),/not found/);
 await assert.rejects(receive(11),/Invalid/);
 assert.equal((await one('select received from public.purchase_lines where id=$1',[purchaseLine])).received,0);
});
test('partial deliveries calculate weighted average and cannot be received twice',async()=>{
 const req=randomUUID();await receive(2,req);await receive(2,req);
 assert.deepEqual(await one('select stock_on_hand,average_cost_cents from public.catalog_items where id=$1',[stockItem]),{stock_on_hand:10,average_cost_cents:120});
 assert.equal((await one('select status from public.purchase_orders where id=$1',[purchaseId])).status,'partial');
 await assert.rejects(receive(3,req),/already used/);
 await as(sellerA,"select public.cancel_purchase($1,'Supplier cannot deliver',$2)",[purchaseId,randomUUID()]);
 await assert.rejects(receive(1),/closed/);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,10);
 purchaseId=(await purchase(2,120)).rows[0].id;purchaseLine=(await one('select id from public.purchase_lines where purchase_order_id=$1',[purchaseId])).id;
 await receive(2);assert.equal((await one('select status from public.purchase_orders where id=$1',[purchaseId])).status,'received');await assert.rejects(receive(1),/closed/);
});
test('returns require delivery, respect original sold quantities and preserve payments',async()=>{
 returnOrder=(await stockSale(sellerA,3)).rows[0].id;
 assert.equal((await one("select unit_cost_cents from public.stock_movements where order_id=$1 and movement_type='sale'",[returnOrder])).unit_cost_cents,120);
 await assert.rejects(returned(1),/delivered/);
 await advance(sellerA,returnOrder,'new','preparing');await advance(sellerA,returnOrder,'preparing','ready');await advance(sellerA,returnOrder,'ready','delivered');
 const before=await one('select total_cents,paid_cents from public.orders where id=$1',[returnOrder]);
 const req=randomUUID();await returned(1,true,req);await returned(1,true,req);await returned(1,false);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,10);
 await assert.rejects(returned(2),/Invalid return/);await assert.rejects(returned(1,true,randomUUID(),sellerB),/not found/);
 assert.deepEqual(await one('select total_cents,paid_cents from public.orders where id=$1',[returnOrder]),before);
 assert.equal((await as(sellerB,'select * from public.stock_returns')).rows.length,0);
});
test('export matches filters, and expiry allows reads but prohibits operations',async()=>{
 const data=(await as(sellerA,"select public.inventory_export('SKU-1','all',false) as data")).rows[0].data;
 assert.equal(data.rows.length,1);assert.equal(data.rows[0].stock_on_hand,10);
 assert.equal((await as(sellerB,"select public.inventory_export('SKU-1','all',false) as data")).rows[0].data.rows.length,0);
 await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
 await assert.rejects(adj('add',1),/inactive/);await assert.rejects(purchase(),/inactive/);await assert.rejects(returned(1),/inactive/);await assert.rejects(details(),/inactive/);
 assert.equal((await as(sellerA,"select public.inventory_export('','all',false) as data")).rows[0].data.rows.length,1);
 await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);await assert.rejects(as(sellerA,"select public.inventory_export('','all',false)"),/unavailable/);
 await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);await renew(admin,shopA);
});
let shiftId,posOrder,cancelOrder,expenseId;
const cash=(action,amount,shift=shiftId,request=randomUUID(),user=sellerA)=>as(user,"select public.manage_cash($1,$2,'Cash verified',$3,$4) as data",[action,amount,shift??null,request]);
const posSale=(quantity=2,discount=1000,advance=5000,method='cash',request=randomUUID(),user=sellerA)=>as(user,"select public.create_order_v5($1,null,'POS Customer','','',$2::jsonb,$3,$4,null,$5) as id",[request,JSON.stringify([{catalog_item_id:stockItem,description:'Tracked product',quantity,unit_price_cents:10000}]),advance,method,discount]);
const finance=(order,action,amount=0,method='cash',request=randomUUID(),user=sellerA)=>as(user,"select public.adjust_order_finance($1,$2,$3,$4,'Approved correction',$5)",[order,action,amount,method,request]);
const supplierPay=(direction,amount,request=randomUUID(),user=sellerA)=>as(user,"select public.pay_supplier($1,$2,$3,'bank_transfer','Supplier settlement',$4)",[purchaseId,direction,amount,request]);
const supplierReturn=(qty,request=randomUUID(),user=sellerA)=>as(user,"select public.return_to_supplier($1,$2,'Goods accepted by supplier',$3)",[purchaseLine,qty,request]);
test('POS migration preserves historical totals, blocks legacy sales and requires a cash shift',async()=>{
 const before=await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]);
 await pg.exec(await readFile(new URL('../supabase/migrations/202612010006_pos_operations.sql',import.meta.url),'utf8'));
 assert.deepEqual(await one('select total_cents,paid_cents from public.orders where id=$1',[orderA]),before);
 await assert.rejects(stockSale(sellerA),/permission denied/);
 const stockBefore=(await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand;
 await assert.rejects(posSale(),/Open a cash drawer/);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,stockBefore);
 const req=randomUUID();shiftId=(await cash('open',10000,null,req)).rows[0].data.id;
 assert.equal((await cash('open',10000,null,req)).rows[0].data.id,shiftId);
 await assert.rejects(cash('open',0),/already open/);
});
test('discounted sales are atomic and retry-safe with exact cash and document totals',async()=>{
 const req=randomUUID();posOrder=(await posSale(2,1000,5000,'cash',req)).rows[0].id;
 assert.equal((await posSale(2,1000,5000,'cash',req)).rows[0].id,posOrder);
 await assert.rejects(posSale(2,2000,5000,'cash',req),/already used/);
 assert.deepEqual(await one('select total_cents,paid_cents,discount_cents from public.orders where id=$1',[posOrder]),{total_cents:19000,paid_cents:5000,discount_cents:1000});
 const drawer=(await as(sellerA,'select public.cash_summary() as data')).rows[0].data;
 assert.equal(drawer.expected,15000);assert.equal(drawer.movements.length,1);
 await assert.rejects(posSale(1,10000),/Invalid discount/);await assert.rejects(posSale(1,9999,2),/Invalid discount/);
 const doc=(await as(sellerA,'select public.order_document($1,null) as data',[posOrder])).rows[0].data;
 assert.equal(doc.order.discount_cents,1000);assert.equal(doc.order.credit_cents,0);
});
test('credits reduce collection limits and refunds never exceed money owed',async()=>{
 const creditRequest=randomUUID();await finance(posOrder,'credit',15000,'cash',creditRequest);await finance(posOrder,'credit',15000,'cash',creditRequest);
 await assert.rejects(as(sellerA,"select public.record_payment($1,$2,1,'bank_transfer','extra')",[posOrder,randomUUID()]),/outstanding/);
 await assert.rejects(finance(posOrder,'refund',1001),/exceeds/);
 const req=randomUUID();await finance(posOrder,'refund',1000,'cash',req);await finance(posOrder,'refund',1000,'cash',req);
 assert.equal((await one('select refunded_cents from public.orders where id=$1',[posOrder])).refunded_cents,1000);
 assert.equal((await as(sellerA,'select public.cash_summary() as data')).rows[0].data.expected,14000);
 await assert.rejects(finance(posOrder,'credit',4001),/exceeds/);
 await assert.rejects(finance(posOrder,'credit',1,'cash',randomUUID(),sellerB),/not found/);
 await assert.rejects(as(sellerA,"select public.record_payment_legacy($1,$2,1,'cash','')",[posOrder,randomUUID()]),/permission denied/);
});
test('cancellation releases stock once, credits value and prevents progression',async()=>{
 cancelOrder=(await posSale(1,0,100,'bank_transfer')).rows[0].id;
 const before=(await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand;
 const req=randomUUID();await finance(cancelOrder,'cancel',0,'cash',req);await finance(cancelOrder,'cancel',0,'cash',req);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,before+1);
 assert.equal((await one('select credit_cents from public.orders where id=$1',[cancelOrder])).credit_cents,10000);
 await assert.rejects(finance(cancelOrder,'cancel'),/Only undelivered/);
 await assert.rejects(advance(sellerA,cancelOrder,'new','preparing'),/Cancelled/);
 await assert.rejects(changeDue(sellerA,cancelOrder,null,sriLankaToday),/Cancelled/);
 await finance(cancelOrder,'refund',100,'bank_transfer');
 await assert.rejects(finance(returnOrder,'cancel'),/Only undelivered/);
});
test('supplier returns reduce bill and stock, with bounded supplier refunds',async()=>{
 const account=(await as(sellerA,'select public.supplier_account($1) as data',[purchaseId])).rows[0].data;
 assert.equal(account.balance,240);
 await assert.rejects(supplierPay('payment',241),/exceeds/);
 const req=randomUUID();await supplierPay('payment',240,req);await supplierPay('payment',240,req);
 const before=(await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand;
 const ret=randomUUID();await supplierReturn(1,ret);await supplierReturn(1,ret);
 assert.equal((await one('select stock_on_hand from public.catalog_items where id=$1',[stockItem])).stock_on_hand,before-1);
 assert.equal((await as(sellerA,'select public.supplier_account($1) as data',[purchaseId])).rows[0].data.balance,-120);
 await assert.rejects(supplierPay('refund',121),/exceeds/);await supplierPay('refund',120);
 await assert.rejects(supplierReturn(2),/exceeds/);
 await assert.rejects(supplierReturn(1,randomUUID(),sellerB),/not found/);
 await assert.rejects(supplierPay('payment',1,randomUUID(),sellerB),/not found/);
});
test('expenses, reversals and drawer closing reconcile cash with immutable closed shifts',async()=>{
 const request=randomUUID(),run=()=>as(sellerA,"select public.record_expense(500,'cash','Transport','Delivery',$1) as data",[request]);
 expenseId=(await run()).rows[0].data.id;await run();
 assert.equal((await as(sellerA,'select public.cash_summary() as data')).rows[0].data.expected,13500);
 const reverse=randomUUID();await as(sellerA,"select public.reverse_expense($1,'Wrong expense',$2)",[expenseId,reverse]);await as(sellerA,"select public.reverse_expense($1,'Wrong expense',$2)",[expenseId,reverse]);
 await assert.rejects(as(sellerA,"select public.reverse_expense($1,'Again',$2)",[expenseId,randomUUID()]),/already reversed/);
 await cash('out',2000);await cash('in',1000);
 const requestClose=randomUUID();await cash('close',12900,shiftId,requestClose);await cash('close',12900,shiftId,requestClose);
 const shift=await one('select expected_cents,counted_cents from public.cash_shifts where id=$1',[shiftId]);assert.deepEqual(shift,{expected_cents:13000,counted_cents:12900});
 await assert.rejects(cash('in',1),/changed/);
 await assert.rejects(as(sellerA,"select public.record_expense(100,'cash','Transport','Trip',$1)",[randomUUID()]),/Open a cash/);
});
test('reports reconcile credits and cash, protect tenants and respect expiry',async()=>{
 const day=(await one("select (now() at time zone 'Asia/Colombo')::date::text as day")).day;
 const report=(await as(sellerA,'select public.business_report($1,$1) as data',[day])).rows[0].data;
 assert.ok(report.credits>=25000);assert.equal(report.refunds,1100);assert.equal(report.expenses,0);assert.equal(report.supplier_payments,120);
 await assert.rejects(as(sellerA,"select public.business_report('2020-01-01','2026-01-01')"),/366 days/);
 for(const table of ['cash_shifts','cash_movements','expenses','supplier_payments','supplier_returns','order_credits','customer_refunds','pos_actions']){
 assert.equal((await as(sellerB,`select * from public.${table}`)).rows.length,0);await assert.rejects(as(sellerA,`delete from public.${table}`),/permission denied/);
 }
 await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
 await assert.rejects(cash('open',0),/inactive/);await assert.rejects(finance(posOrder,'credit',1),/inactive/);await assert.rejects(supplierReturn(1),/inactive/);
 assert.ok((await as(sellerA,'select public.business_report($1,$1) as data',[day])).rows[0].data);
 await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);await assert.rejects(as(sellerA,'select public.business_report($1,$1)',[day]),/unavailable/);
 await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);await renew(admin,shopA);
});
const logoA=()=>`${shopA}/11111111-1111-4111-8111-111111111111.png`;
const businessBody=()=>({name:'Shop A Updated',business_type:'Retail',contact_name:'Private Contact',phone:'+94 77 123 4567',whatsapp:'0771234567',business_email:'shop@example.test',address:'12 Test Road\nColombo',registration_number:'REG-TEST',receipt_message:'Thank you!',return_policy:'Returns with receipt.',logo_path:logoA()});
const saveBusiness=(version,body=businessBody(),request=randomUUID(),user=sellerA)=>as(user,'select public.save_business_profile($1,$2::jsonb,$3) as data',[version,JSON.stringify(body),request]);
test('business migration creates a private restricted bucket and isolated profile storage',async()=>{
 // Storage service schema is stubbed; SQL/RLS is real. HTTP file-size/MIME enforcement is a separate live check.
 await pg.exec(`create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
 alter table storage.objects enable row level security;grant usage on schema storage to authenticated,anon;
 grant select,insert,update,delete on storage.objects to authenticated;grant select on storage.objects to anon;`);
 await pg.exec(await readFile(new URL('../supabase/migrations/202612010007_business_profile.sql',import.meta.url),'utf8'));
 const bucket=await one("select * from storage.buckets where id='business-logos'");assert.equal(bucket.public,false);assert.equal(bucket.file_size_limit,2097152);assert.deepEqual(bucket.allowed_mime_types,['image/png']);
 await as(sellerA,"insert into storage.objects(bucket_id,name) values('business-logos',$1)",[logoA()]);
 assert.equal((await as(sellerB,"select * from storage.objects where bucket_id='business-logos'")).rows.length,0);
 await assert.rejects(as(sellerB,"insert into storage.objects(bucket_id,name) values('business-logos',$1)",[`${shopA}/${randomUUID()}.png`]),/row-level security/);
 await assert.rejects(as(sellerA,"insert into storage.objects(bucket_id,name) values('business-logos',$1)",[`${shopA}/malicious.svg`]),/row-level security/);
 await as(sellerA,"update storage.objects set name='overwritten' where name=$1",[logoA()]);assert.equal((await one('select name from storage.objects where name=$1',[logoA()])).name,logoA());
});
test('business setup saves profile and name without changing login/subscription, and retries safely',async()=>{
 const before=await one('select email,owner_id,paid_until,monthly_fee_cents from public.shops where id=$1',[shopA]);
 const request=randomUUID();assert.equal((await saveBusiness(0,businessBody(),request)).rows[0].data.version,1);assert.equal((await saveBusiness(0,businessBody(),request)).rows[0].data.version,1);
 assert.deepEqual(await one('select email,owner_id,paid_until,monthly_fee_cents from public.shops where id=$1',[shopA]),before);
 assert.equal((await one('select name from public.shops where id=$1',[shopA])).name,'Shop A Updated');
 assert.equal((await as(sellerB,'select * from public.business_profiles')).rows.length,0);
 await assert.rejects(as(sellerA,"update public.business_profiles set contact_name='Forged'"),/permission denied/);
 await assert.rejects(saveBusiness(0),/changed/);
 await assert.rejects(saveBusiness(1,{...businessBody(),phone:'abc'}),/check constraint/);
 await assert.rejects(saveBusiness(1,{...businessBody(),business_email:'invalid'}),/check constraint/);
 await assert.rejects(saveBusiness(1,{...businessBody(),logo_path:`${shopB}/${randomUUID()}.png`}),/own shop/);
 await assert.rejects(saveBusiness(1,{...businessBody(),logo_path:`${shopA}/${randomUUID()}.png`}),/own shop/);
 await assert.rejects(saveBusiness(1,{...businessBody(),name:'Partial rename',address:''}),/check constraint/);
 assert.equal((await one('select name from public.shops where id=$1',[shopA])).name,'Shop A Updated');
});
test('documents contain public business branding but exclude private contact name',async()=>{
 const doc=(await as(sellerA,'select public.order_document($1,null) as data',[posOrder])).rows[0].data;
 assert.equal(doc.shop_name,'Shop A Updated');assert.equal(doc.business.phone,'+94 77 123 4567');assert.equal(doc.business.logo_path,logoA());assert.equal(doc.business.contact_name,undefined);
 assert.equal(doc.business.receipt_message,'Thank you!');assert.equal(doc.order.discount_cents,1000);
 await saveBusiness(1,{...businessBody(),logo_path:null});assert.equal((await one('select logo_path from public.business_profiles where shop_id=$1',[shopA])).logo_path,null);
 assert.ok((await one('select name from storage.objects where name=$1',[logoA()])).name);
});
test('expired profiles/logos are readable but cannot be changed; suspension blocks reads',async()=>{
 await pg.query("update public.shops set paid_until=now()-interval '1 day' where id=$1",[shopA]);
 assert.equal((await as(sellerA,'select * from public.business_profiles')).rows.length,1);
 assert.equal((await as(sellerA,'select * from storage.objects')).rows.length,1);
 await assert.rejects(saveBusiness(2),/inactive/);
 await assert.rejects(as(sellerA,"insert into storage.objects(bucket_id,name) values('business-logos',$1)",[`${shopA}/${randomUUID()}.png`]),/row-level security/);
 await as(admin,'select public.set_shop_suspended($1,true)',[shopA]);assert.equal((await as(sellerA,'select * from public.business_profiles')).rows.length,0);assert.equal((await as(sellerA,'select * from storage.objects')).rows.length,0);
 await as(admin,'select public.set_shop_suspended($1,false)',[shopA]);await renew(admin,shopA);
});
test('Signup requests are write-only for visitors, deduplicated and reviewed by admins',async()=>{
  await pg.exec(await readFile(new URL('../supabase/migrations/202612250008_seller_requests.sql',import.meta.url),'utf8'));
  async function visitor(sql){
    await pg.exec('begin;set local role anon');
    try {await pg.exec(sql);await pg.exec('commit')} catch(e){await pg.exec('rollback');throw e}
  }
  const insert="insert into public.seller_requests(name,email) values(' Test ',' Test@Example.test ')";
  await visitor(insert);
  await visitor(insert);
  await assert.rejects(visitor("select * from public.seller_requests"));
  await assert.rejects(visitor("insert into public.seller_requests(name,email,status) values('x','fake@test.lk','invited')"));
  await assert.rejects(visitor("insert into public.seller_requests(name,email) values('x','bad')"));
  const query="select * from public.seller_requests";
  assert.equal((await as(sellerA,query)).rows.length,0);
  assert.equal((await as(sellerA,"update public.seller_requests set status='dismissed' returning *")).rows.length,0);
  const pending=(await as(admin,query)).rows;
  assert.equal(pending.length,1);
  assert.equal(pending[0].email,'test@example.test');
  assert.equal(pending[0].name,'Test');
  await as(admin,"update public.seller_requests set status='dismissed'");
  assert.equal((await as(admin,query)).rows[0].status,'dismissed');
  await visitor("insert into public.seller_requests(name,email) values('Shop Z','z@example.test')");
  const z=randomUUID();
  await pg.query('insert into auth.users values($1)',[z]);
  await pg.query("select public.provision_seller($1,$2,'Shop Z','z@example.test')",[admin,z]);
  await visitor("insert into public.seller_requests(name,email) values('Shop Z','z@example.test')");
  assert.deepEqual((await as(admin,query+" where email='z@example.test'")).rows.map(r=>r.status),['invited']);
});
test('POS defaults, admin-only configuration, stays and retry safety',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612260009_business_pos.sql',import.meta.url),'utf8'));
 const owner=randomUUID();
 await pg.exec("begin;set local role anon;insert into public.seller_requests(name,email,pos_type) values('New Hotel','newhotel@example.test','Hotel');commit");
 await pg.query('insert into auth.users values($1)',[owner]);
 const id=(await one("select public.provision_seller($1,$2,'New Hotel','newhotel@example.test') id",[admin,owner])).id;
 assert.equal((await as(owner,'select pos_type from public.shops')).rows[0].pos_type,'Hotel');
 const change="update public.shops set pos_type='Guest house',pos_features=array['rooms'] where id=$1 returning id";
 assert.equal((await as(owner,change,[id])).rows.length,0);
 assert.equal((await as(admin,change,[id])).rows.length,1);
 await assert.rejects(as(owner,"update public.shops set suspended=false"));
 await renew(admin,id,randomUUID(),1,(await one("select monthly_fee_cents fee from public.shops where id=$1",[id])).fee);
 const stay=(room,request=randomUUID(),arrival='2027-02-01',departure='2027-02-03')=>as(owner,"select public.create_pos_order($1,null,'Guest','','',$2::jsonb,0,'cash',null,0,$3::jsonb) id",[request,JSON.stringify(lines),JSON.stringify({room,arrival,departure})]);
 const key=randomUUID(),first=(await stay('A1',key)).rows[0].id;
 assert.equal((await stay('A1',key)).rows[0].id,first);
 await assert.rejects(stay('B1',key),/different details/);
 await assert.rejects(stay('a1'),/already booked/);
 await assert.rejects(stay('A2',randomUUID(),'2027-02-05'),/valid stay/);
 await stay('A1',randomUUID(),'2027-02-03','2027-02-04');
 assert.equal((await as(sellerA,"select * from public.orders where id=$1",[first])).rows.length,0);
});

test('quick bill records net cash once and supports reprinting without another sale', async () => {
  const owner=randomUUID(), request=randomUUID();
  await pg.query('insert into auth.users values($1)',[owner]);
  const id=(await one("select public.provision_seller($1,$2,'Quick Bill','checkout@example.test') id",[admin,owner])).id;
  const fee=(await one('select monthly_fee_cents fee from public.shops where id=$1',[id])).fee;
  await renew(admin,id,randomUUID(),1,fee);
  const sell=()=>as(owner,"select public.create_pos_order($1,null,'Walk-in','','',$2::jsonb,18000,'cash',null,2000,$3::jsonb) id",
   [request,JSON.stringify([{catalog_item_id:null,description:'Lunch',quantity:2,unit_price_cents:10000}]),JSON.stringify({payment:'Cash',cashGiven:'LKR 200.00',cashChange:'LKR 20.00',tableNumber:'A7'})]);
  await assert.rejects(sell(),/Open a cash drawer/);
  await as(owner,"select public.manage_cash('open',0,'Checkout opening cash',null,$1)",[randomUUID()]);
  const bill=(await sell()).rows[0].id;
  assert.equal((await sell()).rows[0].id,bill);
  for(let i=0;i<2;i++){
    const doc=(await as(owner,'select public.order_document($1,null) doc',[bill])).rows[0].doc;
    assert.equal(doc.order.total_cents,18000);
    assert.equal(doc.order.paid_cents,18000);
    assert.equal(doc.lines[0].quantity,2);
  }
  assert.equal((await as(owner,'select public.cash_summary() data')).rows[0].data.expected,18000);
  assert.equal((await as(owner,'select * from public.orders')).rows.length,1);
});

test('Cashier access is shop-scoped, revocable, price checked and attributed',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612260010_cashiers.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),staff=randomUUID(),item=randomUUID();
 for(const id of [owner,staff])await pg.query('insert into auth.users(id) values($1)',[id]);
 const shop=(await one("select public.provision_seller($1,$2,'Staff Test','staffshop@example.test') id",[admin,owner])).id;
 await renew(admin,shop,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[shop])).fee);
 const provision="select public.provision_cashier($1,$2,'Test cashier','staff@example.test')";
 await assert.rejects(as(owner,provision,[owner,staff]),/permission denied/);
 await one(provision,[owner,staff]);
 await as(owner,"select public.save_catalog_item_v2($1,0,'Milk','product',10000,false,true,2)",[item]);
 await pg.query('update public.catalog_items set stock_on_hand=10 where id=$1',[item]);
 await as(owner,"select public.manage_cash('open',0,'test',null,$1)",[randomUUID()]);
 const allow=(who,on=true)=>as(who,'select public.set_cashier($1,$2,true,true,true)',[staff,on]);
 await assert.rejects(allow(staff));await assert.rejects(allow(sellerB));
 const catalog=()=>as(staff,"select * from public.cashier_catalog('Milk',0,false)");
 assert.equal((await catalog()).rows[0].id,item);
 for(const table of ['shops','cashiers','catalog_items','subscription_payments','payments','orders','cash_movements'])
 assert.equal((await as(staff,'select * from public.'+table)).rows.length,0,table);
 const sale=(price=10000,paid=10000,discount=0,product=item,rid=randomUUID())=>as(staff,
 "select public.cashier_sale($1,null,'Buyer','','',$2::jsonb,$3,'cash',null,$4,'{\"cashier\":\"Fake\"}') id",
 [rid,JSON.stringify([{catalog_item_id:product,description:'Milk',quantity:1,unit_price_cents:price}]),paid,discount]);
 await assert.rejects(sale(50,50),/price changed/);
 await assert.rejects(sale(10000,9000,1000),/Discount/);
 await assert.rejects(sale(10000,5000),/Full payment/);
 await assert.rejects(sale(10000,10000,0,null),/Custom/);
 const id=randomUUID(),bill=(await sale(10000,10000,0,item,id)).rows[0].id;
 assert.equal((await sale(10000,10000,0,item,id)).rows[0].id,bill);
 assert.equal((await catalog()).rows[0].stock_on_hand,9);
 assert.equal((await as(staff,'select * from public.orders')).rows[0].pos_details.cashier,'Test cashier');
 assert.equal((await as(owner,'select * from public.orders')).rows[0].cashier_id,staff);
 await as(staff,'select public.order_document($1,null)',[bill]);
 await assert.rejects(as(staff,'select public.order_document($1,null)',[orderA]));
 await assert.rejects(as(staff,"select public.manage_cash('in',100,'test',null,$1)",[randomUUID()]));
 await allow(owner);await sale(10000,5000,1000,null);
 await allow(owner,false);assert.equal((await catalog()).rows.length,0);
 await assert.rejects(sale(),/access unavailable/);
 await assert.rejects(as(staff,'select public.order_document($1,null)',[bill]));
});

test('Profit uses original cost, actual restocks, credits and expense reversals exactly once',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612260011_profit.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Profit Shop','profit@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 const report=async(who=owner)=> (await as(who,"select public.profit_report((now() at time zone 'Asia/Colombo')::date,(now() at time zone 'Asia/Colombo')::date) r")).rows[0].r;
 await as(owner,"select public.save_catalog_item_v2($1,0,'Tea','product',10000,false,true,2)",[item]);
 await pg.query('update public.catalog_items set stock_on_hand=10,average_cost_cents=4000 where id=$1',[item]);
 const sell=async()=> (await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,0,'bank_transfer',null,1501,'{}') id",
 [randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity:2,unit_price_cents:10000},{description:'Service',quantity:1,unit_price_cents:5000}])])).rows[0].id;
 const bill=await sell();
 await pg.query('update public.catalog_items set average_cost_cents=9000 where id=$1',[item]);
 let r=await report();
 assert.equal(r.products[0].cost,8000);assert.equal(r.products[1].missing,1);
 assert.equal(r.profit_days[0].sales,23499);
 const line=r.cost_entries[0].id;
 const cost=(who,unit,old=null)=>as(who,'select public.record_line_cost($1,$2,$3)',[line,unit,old]);
 await assert.rejects(cost(sellerB,0));
 await cost(owner,1500);await assert.rejects(cost(owner,2000));await cost(owner,1000,1500);
 const eid=(await as(owner,"select public.record_expense(1200,'bank_transfer','Rent','Space',$1) r",[randomUUID()])).rows[0].r.id;
 r=await report();assert.equal(r.profit_days[0].cost,9000);assert.equal(r.profit_days[0].expenses,1200);
 assert.equal(r.spending[0].amount,1200);
 await as(owner,"select public.reverse_expense($1,'Wrong amount',$2)",[eid,randomUUID()]);
 await pg.query("update public.orders set fulfilment_status='delivered' where id=$1",[bill]);
 await as(owner,"select public.record_stock_return($1,$2,1,true,'Restocked',$3)",[bill,item,randomUUID()]);
 await as(owner,"select public.record_stock_return($1,$2,1,false,'Damaged',$3)",[bill,item,randomUUID()]);
 await as(owner,"select public.adjust_order_finance($1,'credit',5201,'bank_transfer','Return',$2)",[bill,randomUUID()]);
 const cancelled=await sell();
 await as(owner,"select public.adjust_order_finance($1,'cancel',0,'bank_transfer','Cancelled',$2)",[cancelled,randomUUID()]);
 r=await report();assert.equal(r.profit_days[0].sales,18298);assert.equal(r.profit_days[0].cost,5000);
 assert.equal(r.profit_days[0].expenses,0);assert.equal(r.profit_days[0].missing,0);
 assert.equal(r.products.reduce((sum,p)=>sum+p.sales,0),r.sales-r.credits);
 // Shift only the sale across midnight. The credit, restock and cancelled sale remain today.
 await pg.query("update public.orders set created_at=((now() at time zone 'Asia/Colombo')::date::timestamp at time zone 'Asia/Colombo')-interval '1 second' where id=$1",[bill]);
 r=await report();assert.equal(r.profit_days[0].sales,-5201);assert.equal(r.profit_days[0].cost,-4000);
 assert.equal(r.profit_days[0].missing,0);
 const prior=(await as(owner,"select public.profit_report((now() at time zone 'Asia/Colombo')::date-1,(now() at time zone 'Asia/Colombo')::date-1) r")).rows[0].r;
 assert.equal(prior.profit_days[0].cost,9000);assert.equal(prior.profit_days[0].sales,23499);
 const cashier=(await one('select id from public.cashiers limit 1')).id;
 await assert.rejects(report(cashier));
 await assert.rejects(report(admin));
 await assert.rejects(as(owner,"select public.profit_report('2025-01-01','2026-12-31')"));
});

test('Credit book isolates shops, separates refunds, includes partial receipts and reconciles payments',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612260012_credit_book.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID(),supplier=randomUUID(),customer=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Credit Shop','ledger@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 const book=async(kind,key=null,user=owner,search='',filter='open')=>(await as(user,'select public.credit_book($1,$2,$3,$4,0) r',[kind,key,search,filter])).rows[0].r;
 await as(owner,"select public.save_customer($1,0,'Buyer','0770000000','',false)",[customer]);
 const sale=async(id,paid)=>(await as(owner,"select public.create_pos_order($1,$2,'Buyer','0770000000','',$3::jsonb,$4,'bank_transfer',null,0,'{}') id",[randomUUID(),id,JSON.stringify(lines),paid])).rows[0].id;
 const bill=await sale(customer,100000),over=await sale(customer,500000);
 await sale(null,100);await sale(null,100);
 await as(owner,"select public.adjust_order_finance($1,'credit',15000,'bank_transfer','credit',$2)",[over,randomUUID()]);
 assert.equal((await book('customer')).count,3);
 assert.equal((await book('customer',null,owner,'0770','refund')).count,1);
 let r=await book('customer',customer);
 assert.equal(r.due,400000);assert.equal(r.refund,15000);assert.equal(r.history.at(-1).running,385000);
 const rid=randomUUID();
 for(let i=0;i<2;i++)await as(owner,"select public.record_payment($1,$2,200000,'bank_transfer','part')",[bill,rid]);
 await as(owner,"select public.adjust_order_finance($1,'refund',15000,'bank_transfer','refund',$2)",[over,randomUUID()]);
 r=await book('customer',customer);
 assert.equal(r.due,200000);assert.equal(r.refund,0);assert.equal(r.history.at(-1).running,200000);
 await assert.rejects(book('customer',customer,sellerB));
 await assert.rejects(book('customer',null,admin));
 await assert.rejects(book('customer',null,(await one('select id from public.cashiers limit 1')).id));
 await as(owner,"select public.save_supplier($1,0,'Tea Supplier','','','',false)",[supplier]);
 await as(owner,"select public.save_catalog_item_v2($1,0,'Tea','product',10000,false,true,2)",[item]);
 const po=(await as(owner,"select public.create_purchase($1,'PO-A',$2::jsonb,$3) id",[supplier,JSON.stringify([{item_id:item,quantity:10,unit_cost_cents:2000}]),randomUUID()])).rows[0].id;
 assert.equal((await book('supplier')).due,0);
 const line=(await one('select id from public.purchase_lines where purchase_order_id=$1',[po])).id;
 await as(owner,"select public.receive_purchase($1,$2::jsonb,'receipt',$3)",[po,JSON.stringify([{line_id:line,quantity:5}]),randomUUID()]);
 assert.equal((await book('supplier')).due,10000);
 await as(owner,"select public.pay_supplier($1,'payment',10000,'bank_transfer','paid',$2)",[po,randomUUID()]);
 await as(owner,"select public.return_to_supplier($1,1,'Return',$2)",[line,randomUUID()]);
 r=await book('supplier',supplier);assert.equal(r.refund,2000);assert.equal(r.history.at(-1).running,-2000);
 await as(owner,"select public.pay_supplier($1,'refund',2000,'bank_transfer','returned',$2)",[po,randomUUID()]);
 r=await book('supplier',supplier);assert.equal(r.refund,0);assert.equal(r.history.at(-1).running,0);
 assert.equal((await book('supplier',null,owner,'po-a','settled')).count,1);
 await assert.rejects(book('supplier',supplier,sellerB));
});
test('Owner returns and exchanges settle only the difference and roll back failed replacements',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270013_exchanges.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID(),next=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Exchange Shop','exchange@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 for(const [id,name,price] of [[item,'Tea',10000],[next,'Coffee',12000]])await as(owner,"select public.save_catalog_item_v2($1,0,$2,'product',$3,false,true,10)",[id,name,price]);
 for(const id of [item,next])await as(owner,"select public.adjust_stock_v2($1,'add',10,0,5000,'Opening stock',$2)",[id,randomUUID()]);
 const bill=(await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,27000,'bank_transfer',null,3000,'{}') id",[randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity:3,unit_price_cents:10000}])])).rows[0].id;
 await pg.query("update public.orders set fulfilment_status='delivered' where id=$1",[bill]);
 const settle=async(rep=next,n=1,credit=9000,req=randomUUID(),user=owner,method='bank_transfer')=>(await as(user,"select public.settle_return($1,$2,1,true,'Return item',$3,$4,$5,12000,$6,0,$7) r",[bill,item,credit,rep,n,method,req])).rows[0].r;
 const stock=async id=>(await one('select stock_on_hand n from public.catalog_items where id=$1',[id])).n;
 await assert.rejects(settle(next,1,9001),/discounted/);
 await assert.rejects(settle(next,1,9000,randomUUID(),sellerB));
 await assert.rejects(settle(next,11));
 await assert.rejects(settle(null,1,9000,randomUUID(),owner,'cash'),/drawer/);
 assert.equal(await stock(item),7);
 const rid=randomUUID(),r=await settle(next,1,9000,rid);
 assert.equal(r.difference,3000);
 assert.deepEqual(await settle(next,1,9000,rid),r);
 assert.equal(await stock(next),9);
 assert.equal(await stock(item),8);
 assert.equal((await one('select fulfilment_status s from public.orders where id=$1',[r.replacement])).s,'delivered');
 assert.equal((await settle(null)).difference,-9000);
 assert.equal((await settle()).difference,3000);
 await assert.rejects(settle(),/quantity/);
 const report=(await as(owner,"select public.business_report((now() at time zone 'Asia/Colombo')::date,(now() at time zone 'Asia/Colombo')::date) r")).rows[0].r;
 assert.equal(report.payments,33000);
 assert.equal(report.refunds,9000);
 const swap=async(price,paid)=>{
 const id=(await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,$3,'bank_transfer',null,0,'{}') id",[randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity:1,unit_price_cents:price}]),paid])).rows[0].id;
 await pg.query("update public.orders set fulfilment_status='delivered' where id=$1",[id]);
 return (await as(owner,"select public.settle_return($1,$2,1,false,'Damaged',$3,$4,1,12000,'bank_transfer',$5,$6) r",[id,item,price,next,price-paid,randomUUID()])).rows[0].r;
 };
 assert.equal((await swap(12000,12000)).difference,0);
 assert.equal((await swap(14000,14000)).difference,-2000);
 assert.equal((await swap(10000,2000)).difference,10000);
 assert.equal((await as(owner,"select public.credit_book('customer')->>'due' n")).rows[0].n,'0');
 assert.equal((await as(owner,"select public.credit_book('customer')->>'refund' n")).rows[0].n,'0');
 assert.equal((await one("select count(*)::int n from public.cash_movements where shop_id=$1",[sid])).n,0);
});
test('Rewards are opt-in, scoped, rate-locked, retry safe and follow payments and reversals',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270014_loyalty.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),customer=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Loyalty Shop','loyalty@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 await as(owner,"select public.save_customer($1,0,'Buyer','0770000000','',false)",[customer]);
 const read=async(user=owner)=>(await as(user,'select public.reward_summary($1) r',[customer])).rows[0].r;
 const settings=(on,rate)=>as(owner,'select public.configure_rewards($1,$2)',[on,rate]);
 const sale=async(paid,pts=0,id=randomUUID())=>(await as(owner,pts?
 "select public.reward_sale($1,$2,'Buyer','','',$3::jsonb,$4,'bank_transfer',null,0,'{}',$5) id":
 "select public.create_pos_order($1,$2,'Buyer','','',$3::jsonb,$4,'bank_transfer',null,0,'{}') id",
 [id,customer,JSON.stringify(lines),paid,...(pts?[pts]:[])])).rows[0].id;
 await sale(500000);assert.equal((await read()).enabled,false);
 await settings(true,100);assert.equal((await read()).count,0);
 await assert.rejects(settings(true,0));
 await assert.rejects(read(sellerB));await assert.rejects(read(admin));
 const bill=await sale(20500);assert.equal((await read()).balance,2);
 await settings(true,200);
 await as(owner,"select public.record_payment($1,$2,29500,'bank_transfer','part')",[bill,randomUUID()]);
 assert.equal((await read()).balance,5);
 await assert.rejects(sale(0,6),/Not enough/);
 const rid=randomUUID(),second=await sale(0,5,rid);
 assert.equal(await sale(0,5,rid),second);
 assert.equal((await read()).balance,0);
 assert.equal(Number((await one('select total_cents n from public.orders where id=$1',[second])).n),499500);
 await assert.rejects(sale(0,1),/Not enough/);
 await as(owner,"select public.adjust_order_finance($1,'cancel',0,'bank_transfer','cancel',$2)",[second,randomUUID()]);
 assert.equal((await read()).balance,5);
 await sale(40000);assert.equal((await read()).balance,7);
 await as(owner,"select public.adjust_order_finance($1,'credit',480000,'bank_transfer','return',$2)",[bill,randomUUID()]);
 assert.equal((await read()).balance,4);
 await as(owner,"select public.adjust_order_finance($1,'refund',30000,'bank_transfer','refund',$2)",[bill,randomUUID()]);
 assert.equal((await read()).balance,4);
 await settings(false,100);
 await assert.rejects(sale(0,1),/disabled/);
 await sale(500000);assert.equal((await read()).balance,4);
 await assert.rejects(as(owner,'select * from private.reward_bills'));
});
test('Batches reconcile receipt, FEFO, cancellation, expiry, mixed returns and write-offs',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270015_batches.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID(),supplier=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Batch Shop','batch@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 await as(owner,"select public.save_supplier($1,0,'Supplier','','','',false)",[supplier]);
 await as(owner,"select public.save_catalog_item_v2($1,0,'Tea','product',10000,false,true,2)",[item]);
 const po=(await as(owner,"select public.create_purchase($1,'PO-A',$2::jsonb,$3) id",[supplier,JSON.stringify([{item_id:item,quantity:10,unit_cost_cents:2000}]),randomUUID()])).rows[0].id;
 const line=(await one('select id from public.purchase_lines where purchase_order_id=$1',[po])).id;
 const report=async(user=owner)=>(await as(user,"select public.batch_report('All','',0) r")).rows[0].r;
 const receive=(quantity,batch,expiry,req=randomUUID())=>as(owner,"select public.receive_purchase($1,$2::jsonb,'receipt',$3)",[po,JSON.stringify([{line_id:line,quantity,batch,expiry}]),req]);
 const sale=async quantity=>(await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,0,'bank_transfer',null,0,'{}') id",[randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity,unit_price_cents:10000}])])).rows[0].id;
 const manage=(lot,action,n,req=randomUUID(),user=owner)=>as(user,"select public.manage_batch($1,$2,$3,$4,'Checked','2099-10-01','Checked label',$5)",[item,lot,action,n,req]);
 const day=(await report()).today,rid=randomUUID();
 await assert.rejects(receive(1,'No date'),/both/);
 await receive(3,'Later','2099-01-01',rid);await receive(3,'Later','2099-01-01',rid);
 await receive(2,'Today',day);await receive(4,'Old','2001-01-01');await receive(1);
 const initial=await report();assert.equal(initial.totals.Expired,4);assert.equal(initial.totals.Unassigned,1);
 const expired=initial.rows.find(r=>r.code==='Old').id;
 const staff=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[staff]);
 await one("select public.provision_cashier($1,$2,'Batch cashier','batch-cashier@example.test')",[owner,staff]);
 await assert.rejects(report(staff));
 assert.equal((await as(staff,'select public.batch_limits(array[$1::uuid]) r',[item])).rows[0].r[item].blocked,4);
 await assert.rejects(manage(expired,'remove',1,randomUUID(),staff));
 await assert.rejects(as(owner,"select public.adjust_stock_v2($1,'remove',3,10,null,'Count',$2)",[item,randomUUID()]),/batch/);
 await assert.rejects(manage(null,'assign',2),/unassigned/);
 await assert.rejects(manage(expired,'remove',1,randomUUID(),sellerB));
 assert.equal((await report(sellerB)).count,0);
 await assert.rejects(sale(7),/saleable/);
 const id=await sale(1);
 assert.equal((await report()).totals['Due soon'],1);
 await as(owner,"select public.adjust_order_finance($1,'cancel',0,'bank_transfer','cancel',$2)",[id,randomUUID()]);
 assert.equal((await report()).totals['Due soon'],2);
 await manage(null,'assign',1);
 const bill=await sale(3);
 await pg.query("update public.orders set fulfilment_status='delivered' where id=$1",[bill]);
 await as(owner,"select public.record_stock_return($1,$2,1,true,'Return',$3)",[bill,item,randomUUID()]);
 const held=(await report()).rows.find(r=>r.status==='Held');
 assert.equal(held.qty,1);
 assert.equal((await as(owner,'select public.batch_limits(array[$1::uuid]) r',[item])).rows[0].r[item].blocked,5);
 await manage(held.id,'assign',1);
 const request=randomUUID();
 await manage(expired,'remove',4,request);await manage(expired,'remove',4,request);
 assert.equal((await one('select stock_on_hand n from public.catalog_items where id=$1',[item])).n,4);
 assert.equal((await report()).totals.Current,4);
 await assert.rejects(as(owner,'select * from private.lots'));
});
test('Owner reorder projections use saleable stock, open POs, actual receipts and net recent sales',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270016_reorder.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID(),supplier=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Reorder Shop','reorder@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 await as(owner,"select public.save_supplier($1,0,'Supplier','','','',false)",[supplier]);
 await as(owner,"select public.save_catalog_item_v2($1,0,'Tea','product',10000,false,true,2)",[item]);

 const report=async(days=30,filter='need',search='',user=owner)=>(await as(user,"select public.reorder_report($1,$2,$3,0) r",[days,search,filter])).rows[0].r;
 const initial=await report();
 assert.equal(initial.units,3);assert.equal(initial.missing,1);
 assert.equal((await report(14,'unknown')).count,1);
 assert.equal((await report(14,'out')).count,1);
 await assert.rejects(report(0));await assert.rejects(report(7,'need','',admin));
 assert.equal((await report(30,'all','Tea',sellerB)).rows.some(x=>x.id===item),false);
 const po=(await as(owner,"select public.create_purchase($1,'PO-A',$2::jsonb,$3) id",[supplier,JSON.stringify([{item_id:item,quantity:10,unit_cost_cents:2000}]),randomUUID()])).rows[0].id;
 const line=(await one('select id from public.purchase_lines where purchase_order_id=$1',[po])).id;

 const receive=(quantity,batch,expiry,req=randomUUID())=>as(owner,"select public.receive_purchase($1,$2::jsonb,'receipt',$3)",[po,JSON.stringify([{line_id:line,quantity,batch,expiry}]),req]);
 const sale=async quantity=>(await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,0,'bank_transfer',null,0,'{}') id",[randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity,unit_price_cents:10000}])])).rows[0].id;

 assert.equal((await report()).units,0);
 await receive(1,'Expired','2001-01-01');await receive(8,'Fresh','2099-01-01');
 const bill=await sale(6);
 const r=await report(30,'need','supPLier');
 assert.equal(r.units,3);assert.equal(r.estimate,6000);
 assert.equal(r.rows[0].supplier_id,supplier);
 assert.equal(r.rows[0].incoming,1);assert.equal(r.rows[0].available,2);assert.equal(r.rows[0].blocked,1);
 assert.equal((await report(7)).count,0);
 await as(owner,"select public.cancel_purchase($1,'closed',$2)",[po,randomUUID()]);
 assert.equal((await report()).units,4);
 await pg.query("update public.orders set fulfilment_status='delivered' where id=$1",[bill]);
 await as(owner,"select public.record_stock_return($1,$2,1,true,'Return',$3)",[bill,item,randomUUID()]);
 assert.equal((await report()).units,2);
 const other=await sale(2);
 await as(owner,"select public.adjust_order_finance($1,'cancel',0,'bank_transfer','cancel',$2)",[other,randomUUID()]);
 assert.equal((await report()).units,2);
 await as(owner,"select public.save_supplier($1,1,'Supplier','','','',true)",[supplier]);
 assert.equal((await report(30,'unknown')).count,1);
 assert.equal((await one('select count(*)::int n from public.purchase_orders where shop_id=$1',[sid])).n,1);
});
test('Owner daily overview reconciles local-day profit, cash flows and live stock alerts',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270017_daily_overview.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),item=randomUUID(),supplier=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Overview Shop','overview@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 await as(owner,"select public.save_supplier($1,0,'Supplier','','','',false)",[supplier]);
 await as(owner,"select public.save_catalog_item_v2($1,0,'Tea','product',10000,false,true,2)",[item]);


 const read=async(user=owner)=>(await as(user,'select public.daily_overview() r')).rows[0].r;
 await assert.rejects(read(admin));
 const staff=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[staff]);
 await one("select public.provision_cashier($1,$2,'Summary cashier','summary-cashier@example.test')",[owner,staff]);
 await assert.rejects(read(staff));
 const start=await read();
 assert.equal(start.profit,0);assert.equal(start.out,1);assert.equal(start.reorder,1);
 assert.equal(start.day,(await one("select (now() at time zone 'Asia/Colombo')::date::text d")).d);
 const po=(await as(owner,"select public.create_purchase($1,'PO-A',$2::jsonb,$3) id",[supplier,JSON.stringify([{item_id:item,quantity:10,unit_cost_cents:2000}]),randomUUID()])).rows[0].id;
 const line=(await one('select id from public.purchase_lines where purchase_order_id=$1',[po])).id;

 const receive=(quantity,batch,expiry,req=randomUUID())=>as(owner,"select public.receive_purchase($1,$2::jsonb,'receipt',$3)",[po,JSON.stringify([{line_id:line,quantity,batch,expiry}]),req]);
 const sale=async quantity=>(await as(owner,"select public.create_pos_order($1,null,'Buyer','','',$2::jsonb,0,'bank_transfer',null,0,'{}') id",[randomUUID(),JSON.stringify([{catalog_item_id:item,description:'Tea',quantity,unit_price_cents:10000}])])).rows[0].id;


 await receive(1,'Old','2001-01-01');await receive(9,'Fresh',start.day);
 const id=await sale(2);
 await as(owner,"select public.record_payment($1,$2,7000,'bank_transfer','paid')",[id,randomUUID()]);
 await as(owner,"select public.record_expense(1200,'bank_transfer','Rent','Space',$1)",[randomUUID()]);
 const r=await read();
 assert.equal(r.sales,20000);assert.equal(r.expenses,1200);assert.equal(r.profit,14800);
 assert.equal(r.payments,7000);assert.equal(r.outstanding,13000);assert.equal(r.orders,1);
 assert.equal(r.supplier_due,20000);assert.equal(r.expired,1);assert.equal(r.expiring,7);assert.equal(r.out,0);
 await as(owner,"select public.adjust_order_finance($1,'cancel',0,'bank_transfer','cancel',$2)",[id,randomUUID()]);
 const c=await read();assert.equal(c.sales,0);assert.equal(c.profit,-1200);assert.equal(c.refund_due,7000);
 assert.equal(c.orders,0);assert.equal(c.expiring,9);
 const custom=(await as(owner,"select public.create_pos_order($1,null,'Guest','','',$2::jsonb,0,'cash',null,0,'{}') id",[randomUUID(),JSON.stringify(lines)])).rows[0].id;
 const pending=await read();assert.equal(pending.profit,null);assert.ok(pending.missing>0);
 await pg.query("update public.orders set created_at=((now() at time zone 'Asia/Colombo')::date::timestamp at time zone 'Asia/Colombo')-interval '1 second' where id=$1",[custom]);
 const past=await read();assert.equal(past.previous,500000);assert.equal(past.profit,-1200);
 await pg.query('update public.shops set suspended=true where id=$1',[sid]);await assert.rejects(read());
});

test('Export fields are readable under owner RLS and isolated by shop',async()=>{
 const {sections}=await import('../src/business-export.ts');
 for(const {columns,table} of sections){
 const sql='select '+columns.join(',')+' from public.'+table+' where shop_id=$1 order by id limit 500';
 const own=await as(sellerA,sql,[shopA]);
 if(table==='orders')assert.ok(own.rows.length);
 assert.equal((await as(sellerB,sql,[shopA])).rows.length,0,table);
 }
});

test('Owner tools default locked and only admins grant individual shop access',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270018_owner_tools.sql',import.meta.url),'utf8'));
 const owner=randomUUID();
 await pg.query('insert into auth.users(id) values($1)',[owner]);
 const sid=(await one("select public.provision_seller($1,$2,'Locked Shop','locked@example.test') id",[admin,owner])).id;
 for(const id of [shopA,sid])assert.deepEqual((await one('select enabled_tools from public.shops where id=$1',[id])).enabled_tools,[]);
 const change=(actor,tools)=>as(actor,'update public.shops set enabled_tools=$1 where id=$2 returning id',[tools,sid]);
 assert.equal((await change(owner,['daily'])).rows.length,0);
 const daily=async()=> (await as(owner,'select public.daily_overview() d')).rows[0].d;
 const reports=["select public.profit_report(current_date,current_date)","select public.credit_book('supplier')","select public.reorder_report()"];
 await assert.rejects(daily(),/locked/);
 await assert.rejects(as(owner,'select public.record_line_cost(null,null,null)'),/locked/);
 await assert.rejects(as(owner,'select private.reorder_report()'),/permission denied/);
 assert.equal((await change(admin,['daily'])).rows.length,1);
 const summary=await daily();
 for(const key of ['profit','supplier_due','reorder','outstanding'])assert.equal(key in summary,false);
 for(const q of reports)await assert.rejects(as(owner,q),/locked/);
 await change(admin,['profit','daily','credit','reorder','backup']);
 for(const q of reports)await as(owner,q);
 assert.equal((await daily()).profit,0);
 await assert.rejects(as(sellerA,reports[0]),/locked/);
 await assert.rejects(change(admin,['oops']));
 await change(admin,[]);
 await assert.rejects(daily(),/locked/);
});

test('Cashier limits apply to new staff, reactivation, checkout sessions and admin changes',async()=>{
 await pg.exec(await readFile(new URL('../supabase/migrations/202612270019_cashier_limits.sql',import.meta.url),'utf8'));
 const owner=randomUUID(),a=randomUUID(),b=randomUUID();
 for(const id of [owner,a,b])await pg.query('insert into auth.users(id) values($1)',[id]);
 const sid=(await one("select public.provision_seller($1,$2,'Seat Test','seat@example.test') id",[admin,owner])).id;
 await renew(admin,sid,randomUUID(),1,(await one('select monthly_fee_cents fee from public.shops where id=$1',[sid])).fee);
 const change=(actor,n)=>as(actor,'update public.shops set cashier_limit=$1 where id=$2 returning id',[n,sid]);
 const available=async()=> (await one('select public.cashier_seat_available($1) ok',[owner])).ok;
 const add=id=>one("select public.provision_cashier($1,$2,'Cashier','cash@example.test')",[owner,id]);
 const allow=(id,on)=>as(owner,'select public.set_cashier($1,$2,false,false,false)',[id,on]);
 const login=id=>as(id,'select public.cashier_context()');
 assert.equal((await change(owner,2)).rows.length,0);
 assert.equal(await available(),false);
 await assert.rejects(add(a),/locked/);
 await assert.rejects(change(admin,-1));
 await change(admin,1);
 assert.equal(await available(),true);
 await add(a);await login(a);
 await allow(a,true);
 assert.equal(await available(),false);
 await assert.rejects(add(b),/limit reached/);
 await allow(a,false);await add(b);
 await assert.rejects(allow(a,true),/limit reached/);
 await change(admin,2);await allow(a,true);
 await assert.rejects(change(admin,1),/excess/);
 await change(admin,0);
 await assert.rejects(login(a),/unavailable/);
 await assert.rejects(login(b),/unavailable/);
 await assert.rejects(allow(a,true),/locked/);
 assert.equal((await as(owner,'select * from public.cashiers')).rows.length,0);
 await change(admin,1);
 assert.equal((await as(owner,'select * from public.cashiers')).rows.length,2);
 await allow(b,true);await login(b);
});
