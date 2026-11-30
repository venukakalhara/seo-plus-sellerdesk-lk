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
