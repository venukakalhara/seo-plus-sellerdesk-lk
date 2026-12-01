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
