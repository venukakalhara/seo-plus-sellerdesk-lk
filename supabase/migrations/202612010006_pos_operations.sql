begin;
alter table public.orders add column discount_cents bigint not null default 0 check(discount_cents>=0),
 add column credit_cents bigint not null default 0 check(credit_cents between 0 and total_cents),
 add column refunded_cents bigint not null default 0 check(refunded_cents between 0 and paid_cents),
 add column cancelled_at timestamptz;
create table public.pos_actions(id uuid primary key default gen_random_uuid(),shop_id uuid not null references public.shops(id),request_id uuid not null,action text not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now(),unique(shop_id,request_id));
create table public.order_credits(id uuid primary key default gen_random_uuid(),shop_id uuid not null,order_id uuid not null,amount_cents bigint not null check(amount_cents>0),reason text not null check(length(trim(reason)) between 1 and 300),created_at timestamptz not null default now(),foreign key(shop_id,order_id) references public.orders(shop_id,id));
create table public.customer_refunds(id uuid primary key default gen_random_uuid(),shop_id uuid not null,order_id uuid not null,amount_cents bigint not null check(amount_cents>0),method text not null check(method in ('cash','bank_transfer')),reason text not null check(length(trim(reason)) between 1 and 300),created_at timestamptz not null default now(),foreign key(shop_id,order_id) references public.orders(shop_id,id));
create table public.expenses(id uuid primary key default gen_random_uuid(),shop_id uuid not null references public.shops(id),amount_cents bigint not null check(amount_cents between 1 and 10000000000),method text not null check(method in ('cash','bank_transfer')),category text not null check(length(trim(category)) between 1 and 80),reason text not null check(length(trim(reason)) between 1 and 300),voided_at timestamptz,void_reason text,created_at timestamptz not null default now(),unique(shop_id,id));
create table public.cash_shifts(id uuid primary key default gen_random_uuid(),shop_id uuid not null references public.shops(id),opening_cents bigint not null check(opening_cents between 0 and 10000000000),counted_cents bigint check(counted_cents between 0 and 10000000000),expected_cents bigint,opened_at timestamptz not null default now(),closed_at timestamptz,note text not null default '',unique(shop_id,id));
create unique index one_open_shift on public.cash_shifts(shop_id) where closed_at is null;
create table public.cash_movements(id uuid primary key default gen_random_uuid(),shop_id uuid not null,shift_id uuid not null,amount_cents bigint not null check(amount_cents<>0),kind text not null,reason text not null,source_id uuid,created_at timestamptz not null default now(),foreign key(shop_id,shift_id) references public.cash_shifts(shop_id,id));
create table public.supplier_returns(id uuid primary key default gen_random_uuid(),shop_id uuid not null,purchase_order_id uuid not null,line_id uuid not null references public.purchase_lines(id),quantity integer not null check(quantity>0),amount_cents bigint not null check(amount_cents>=0),reason text not null check(length(trim(reason)) between 1 and 300),created_at timestamptz not null default now(),foreign key(shop_id,purchase_order_id) references public.purchase_orders(shop_id,id));
create table public.supplier_payments(id uuid primary key default gen_random_uuid(),shop_id uuid not null,purchase_order_id uuid not null,amount_cents bigint not null check(amount_cents between 1 and 10000000000),direction text not null check(direction in ('payment','refund')),method text not null check(method in ('cash','bank_transfer')),reason text not null check(length(trim(reason)) between 1 and 300),created_at timestamptz not null default now(),foreign key(shop_id,purchase_order_id) references public.purchase_orders(shop_id,id));
alter table public.stock_movements drop constraint stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check check(movement_type in ('adjustment','sale','purchase','return','count','cancellation','supplier_return'));

create function private.pos_retry(sid uuid,rid uuid,kind text,body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare old public.pos_actions;
begin
 if rid is null then raise exception 'Request identifier required';end if;
 select * into old from public.pos_actions where shop_id=sid and request_id=rid;
 if old.id is null then return null;end if;
 if old.action is distinct from kind or old.payload is distinct from body then raise exception 'Request already used with different values';end if;return old.result;
end;$$;
create function private.pos_log(sid uuid,rid uuid,kind text,body jsonb,result jsonb) returns void language sql security definer set search_path='' as $$
 insert into public.pos_actions(shop_id,request_id,action,payload,result) values(sid,rid,kind,body,result);
$$;
create function private.cash_entry(sid uuid,amount bigint,kind text,reason text,source uuid) returns void language plpgsql security definer set search_path='' as $$
declare shift uuid;
begin
 select id into shift from public.cash_shifts where shop_id=sid and closed_at is null;
 if shift is null then raise exception 'Open a cash drawer shift before recording cash transactions';end if;
 insert into public.cash_movements(shop_id,shift_id,amount_cents,kind,reason,source_id) values(sid,shift,amount,kind,reason,source);
end;$$;
create function private.payment_cash_entry() returns trigger language plpgsql security definer set search_path='' as $$
begin if new.method='cash' then perform private.cash_entry(new.shop_id,new.amount_cents,'customer_payment',coalesce(nullif(new.reference,''),'Customer payment'),new.id);end if;return new;end;$$;
create trigger payment_cash after insert on public.payments for each row execute function private.payment_cash_entry();

create function public.manage_cash(p_action text,p_amount_cents bigint,p_reason text,p_shift_id uuid,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;s public.cash_shifts;expected bigint;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('action',p_action,'amount',p_amount_cents,'reason',trim(p_reason),'shift',p_shift_id);result:=private.pos_retry(sid,p_request_id,'cash',body);if result is not null then return result;end if;
 if p_amount_cents is null or p_amount_cents not between 0 and 10000000000 or p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Invalid amount or reason';end if;
 select * into s from public.cash_shifts where shop_id=sid and closed_at is null for update;
 if p_action='open' then
  if s.id is not null then raise exception 'A cash shift is already open';end if;
  insert into public.cash_shifts(shop_id,opening_cents,note) values(sid,p_amount_cents,trim(p_reason)) returning id into s.id;
 elsif p_action in ('close','in','out') then
  if s.id is null or s.id is distinct from p_shift_id then raise exception 'Cash shift changed. Refresh before continuing';end if;
  if p_action='close' then
   select s.opening_cents+coalesce(sum(amount_cents),0) into expected from public.cash_movements where shift_id=s.id;
   update public.cash_shifts set counted_cents=p_amount_cents,expected_cents=expected,closed_at=now(),note=note||E'\nClose: '||trim(p_reason) where id=s.id;
  else
   if p_amount_cents=0 then raise exception 'Enter a positive amount';end if;
   perform private.cash_entry(sid,case when p_action='in' then p_amount_cents else -p_amount_cents end,'manual_'||p_action,trim(p_reason),null);
  end if;
 else raise exception 'Invalid cash action';end if;
 result:=jsonb_build_object('id',s.id);perform private.pos_log(sid,p_request_id,'cash',body,result);return result;
end;$$;

alter function public.record_payment(uuid,uuid,bigint,text,text) rename to record_payment_legacy;
revoke all on function public.record_payment_legacy(uuid,uuid,bigint,text,text) from public,anon,authenticated;
create function public.record_payment(p_order_id uuid,p_request_id uuid,p_amount_cents bigint,p_method text,p_reference text default '') returns uuid language plpgsql security definer set search_path='' as $$
declare sid uuid;o public.orders;
begin
 sid:=private.writable_shop();
 if exists(select 1 from public.payments where shop_id=sid and request_id=p_request_id) then return public.record_payment_legacy(p_order_id,p_request_id,p_amount_cents,p_method,p_reference);end if;
 select * into o from public.orders where id=p_order_id and shop_id=sid;
 if o.id is null then raise exception 'Order not found';end if;
 if o.cancelled_at is not null or p_amount_cents>o.total_cents-o.credit_cents-o.paid_cents then raise exception 'Payment exceeds current outstanding balance';end if;
 return public.record_payment_legacy(p_order_id,p_request_id,p_amount_cents,p_method,p_reference);
end;$$;
create function public.create_order_v5(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date,p_discount_cents bigint) returns uuid language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;oid uuid;gross bigint;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('customer_id',p_customer_id,'name',p_customer_name,'phone',p_customer_phone,'note',p_note,'lines',p_lines,'advance',p_advance_cents,'method',p_method,'due',p_due_date,'discount',p_discount_cents);
 result:=private.pos_retry(sid,p_request_id,'sale',body);if result is not null then return (result->>'id')::uuid;end if;
 if exists(select 1 from public.orders where shop_id=sid and request_id=p_request_id) then raise exception 'Order request already used';end if;
 oid:=public.create_order_v4(p_request_id,p_customer_id,p_customer_name,p_customer_phone,p_note,p_lines,0,p_method,p_due_date);
 select total_cents into gross from public.orders where id=oid;
 if p_discount_cents is null or p_discount_cents<0 or p_discount_cents>=gross or p_advance_cents is null or p_advance_cents<0 or p_advance_cents>gross-p_discount_cents then raise exception 'Invalid discount or advance';end if;
 update public.orders set discount_cents=p_discount_cents,total_cents=gross-p_discount_cents where id=oid;
 if p_advance_cents>0 then perform public.record_payment(oid,p_request_id,p_advance_cents,p_method,'Advance payment');end if;
 perform private.pos_log(sid,p_request_id,'sale',body,jsonb_build_object('id',oid));return oid;
end;$$;
revoke all on function public.create_order_v4(uuid,uuid,text,text,text,jsonb,bigint,text,date) from public,anon,authenticated;

create function public.adjust_order_finance(p_order_id uuid,p_action text,p_amount_cents bigint,p_method text,p_reason text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;o public.orders;m record;i public.catalog_items;amount bigint;entry uuid;balance bigint;cost bigint;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('order',p_order_id,'action',p_action,'amount',p_amount_cents,'method',p_method,'reason',trim(p_reason));result:=private.pos_retry(sid,p_request_id,'order.finance',body);if result is not null then return result;end if;
 select * into o from public.orders where id=p_order_id and shop_id=sid for update;if o.id is null then raise exception 'Order not found';end if;
 if p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Enter a reason';end if;
 amount:=p_amount_cents;
 if p_action='cancel' then
  if o.cancelled_at is not null or o.fulfilment_status='delivered' then raise exception 'Only undelivered active orders can be cancelled';end if;
  for m in select * from public.stock_movements where shop_id=sid and order_id=o.id and movement_type='sale' order by item_id loop
   select * into i from public.catalog_items where id=m.item_id for update;
   balance:=i.stock_on_hand::bigint-m.quantity_delta;if balance>100000000 then raise exception 'Stock limit exceeded';end if;
   cost:=case when i.stock_on_hand=0 then m.unit_cost_cents when i.average_cost_cents is null or m.unit_cost_cents is null then null else round((i.stock_on_hand::numeric*i.average_cost_cents-m.quantity_delta::numeric*m.unit_cost_cents)/balance) end;
   update public.catalog_items set stock_on_hand=balance,average_cost_cents=cost,version=version+1 where id=i.id;
   insert into public.stock_movements(shop_id,item_id,request_id,order_id,quantity_delta,balance_after,reason,movement_type,unit_cost_cents,actor_id) values(sid,i.id,p_request_id,o.id,-m.quantity_delta,balance,trim(p_reason),'cancellation',m.unit_cost_cents,auth.uid());
  end loop;
  update public.orders set cancelled_at=now() where id=o.id;amount:=o.total_cents-o.credit_cents;
 end if;
 if p_action in ('cancel','credit') then
  if p_action='credit' and (o.cancelled_at is not null or amount is null or amount<=0 or amount>o.total_cents-o.credit_cents) then raise exception 'Credit exceeds remaining order value';end if;
  if amount>0 then
   insert into public.order_credits(shop_id,order_id,amount_cents,reason) values(sid,o.id,amount,trim(p_reason));
   update public.orders set credit_cents=credit_cents+amount where id=o.id;
  end if;
 elsif p_action='refund' then
  if amount is null or amount<=0 or amount>o.paid_cents-(o.total_cents-o.credit_cents)-o.refunded_cents then raise exception 'Refund exceeds money owed to customer. Record a credit first';end if;
  insert into public.customer_refunds(shop_id,order_id,amount_cents,method,reason) values(sid,o.id,amount,p_method,trim(p_reason)) returning id into entry;
  if p_method='cash' then perform private.cash_entry(sid,-amount,'customer_refund',trim(p_reason),entry);end if;
  update public.orders set refunded_cents=refunded_cents+amount where id=o.id;
 else raise exception 'Invalid action';end if;
 result:=jsonb_build_object('id',o.id);perform private.pos_log(sid,p_request_id,'order.finance',body,result);return result;
end;$$;
create function private.guard_cancelled_order() returns trigger language plpgsql set search_path='' as $$
begin
 if old.cancelled_at is not null and (new.fulfilment_status is distinct from old.fulfilment_status or new.due_date is distinct from old.due_date) then raise exception 'Cancelled order cannot be progressed or rescheduled';end if;return new;
end;$$;
create trigger guard_cancelled before update on public.orders for each row execute function private.guard_cancelled_order();

create function public.record_expense(p_amount_cents bigint,p_method text,p_category text,p_reason text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;eid uuid;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('amount',p_amount_cents,'method',p_method,'category',trim(p_category),'reason',trim(p_reason));result:=private.pos_retry(sid,p_request_id,'expense',body);if result is not null then return result;end if;
 insert into public.expenses(shop_id,amount_cents,method,category,reason) values(sid,p_amount_cents,p_method,trim(p_category),trim(p_reason)) returning id into eid;
 if p_method='cash' then perform private.cash_entry(sid,-p_amount_cents,'expense',trim(p_reason),eid);end if;
 result:=jsonb_build_object('id',eid);perform private.pos_log(sid,p_request_id,'expense',body,result);return result;
end;$$;
create function public.reverse_expense(p_id uuid,p_reason text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;e public.expenses;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('expense',p_id,'reason',trim(p_reason));result:=private.pos_retry(sid,p_request_id,'expense.reverse',body);if result is not null then return result;end if;
 select * into e from public.expenses where id=p_id and shop_id=sid for update;
 if e.id is null or e.voided_at is not null then raise exception 'Expense unavailable or already reversed';end if;
 if p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Enter reversal reason';end if;
 update public.expenses set voided_at=now(),void_reason=trim(p_reason) where id=e.id;
 if e.method='cash' then perform private.cash_entry(sid,e.amount_cents,'expense_reversal',trim(p_reason),e.id);end if;
 result:=jsonb_build_object('id',e.id);perform private.pos_log(sid,p_request_id,'expense.reverse',body,result);return result;
end;$$;

create function public.supplier_account(p_purchase_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;received numeric;returned numeric;paid numeric;
begin
 select shop_id into sid from public.purchase_orders where id=p_purchase_id and private.can_read_shop(shop_id);if sid is null then raise exception 'Purchase not found';end if;
 select coalesce(sum(pl.received::numeric*pl.unit_cost_cents),0) into received from public.purchase_lines pl where pl.purchase_order_id=p_purchase_id;
 select coalesce(sum(amount_cents),0) into returned from public.supplier_returns where purchase_order_id=p_purchase_id;
 select coalesce(sum(case when direction='payment' then amount_cents else -amount_cents end),0) into paid from public.supplier_payments where purchase_order_id=p_purchase_id;
 return jsonb_build_object('received',received,'returned',returned,'paid',paid,'balance',received-returned-paid);
end;$$;
create function public.pay_supplier(p_purchase_id uuid,p_direction text,p_amount_cents bigint,p_method text,p_reason text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;account jsonb;amount bigint;entry uuid;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('purchase',p_purchase_id,'direction',p_direction,'amount',p_amount_cents,'method',p_method,'reason',trim(p_reason));result:=private.pos_retry(sid,p_request_id,'supplier.payment',body);if result is not null then return result;end if;
 account:=public.supplier_account(p_purchase_id);amount:=(account->>'balance')::bigint;
 if p_amount_cents is null or p_amount_cents<=0 or p_direction is null or p_direction not in ('payment','refund') or (p_direction='payment' and p_amount_cents>amount) or (p_direction='refund' and p_amount_cents> -amount) then raise exception 'Amount exceeds supplier balance';end if;
 insert into public.supplier_payments(shop_id,purchase_order_id,amount_cents,direction,method,reason) values(sid,p_purchase_id,p_amount_cents,p_direction,p_method,trim(p_reason)) returning id into entry;
 if p_method='cash' then perform private.cash_entry(sid,case when p_direction='payment' then -p_amount_cents else p_amount_cents end,'supplier_'||p_direction,trim(p_reason),entry);end if;
 result:=jsonb_build_object('id',entry);perform private.pos_log(sid,p_request_id,'supplier.payment',body,result);return result;
end;$$;
create function public.return_to_supplier(p_line_id uuid,p_quantity integer,p_reason text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;body jsonb;result jsonb;l public.purchase_lines;i public.catalog_items;returned bigint;entry uuid;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('line',p_line_id,'quantity',p_quantity,'reason',trim(p_reason));result:=private.pos_retry(sid,p_request_id,'supplier.return',body);if result is not null then return result;end if;
 select * into l from public.purchase_lines where id=p_line_id and shop_id=sid;if l.id is null then raise exception 'Purchase item not found';end if;
 select coalesce(sum(quantity),0) into returned from public.supplier_returns where line_id=l.id;
 select * into i from public.catalog_items where id=l.item_id and shop_id=sid for update;
 if p_quantity is null or p_quantity<=0 or p_quantity>l.received-returned or p_quantity>i.stock_on_hand then raise exception 'Return exceeds received or available units';end if;
 insert into public.supplier_returns(shop_id,purchase_order_id,line_id,quantity,amount_cents,reason) values(sid,l.purchase_order_id,l.id,p_quantity,p_quantity::bigint*l.unit_cost_cents,trim(p_reason)) returning id into entry;
 update public.catalog_items set stock_on_hand=stock_on_hand-p_quantity,version=version+1 where id=i.id;
 insert into public.stock_movements(shop_id,item_id,request_id,quantity_delta,balance_after,reason,movement_type,unit_cost_cents,purchase_order_id,actor_id) values(sid,i.id,p_request_id,-p_quantity,i.stock_on_hand-p_quantity,trim(p_reason),'supplier_return',i.average_cost_cents,l.purchase_order_id,auth.uid());
 result:=jsonb_build_object('id',entry);perform private.pos_log(sid,p_request_id,'supplier.return',body,result);return result;
end;$$;
create function public.cash_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;s public.cash_shifts;expected bigint;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;if sid is null then raise exception 'Shop access unavailable';end if;
 select * into s from public.cash_shifts where shop_id=sid and closed_at is null;
 select s.opening_cents+coalesce(sum(amount_cents),0) into expected from public.cash_movements where shift_id=s.id;
 return jsonb_build_object('shift',case when s.id is null then null else to_jsonb(s) end,'expected',expected,
 'history',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select * from public.cash_shifts where shop_id=sid order by opened_at desc limit 20) t),
 'movements',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select * from public.cash_movements where shift_id=s.id order by created_at desc,id limit 100) t));
end;$$;
create function public.business_report(p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;first_time timestamptz;last_time timestamptz;result jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;if sid is null then raise exception 'Shop access unavailable';end if;
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>365 then raise exception 'Choose a date range of up to 366 days';end if;
 first_time:=p_from::timestamp at time zone 'Asia/Colombo';last_time:=(p_to+1)::timestamp at time zone 'Asia/Colombo';
 select jsonb_build_object('sales',coalesce(sum(total_cents),0),'discounts',coalesce(sum(discount_cents),0),'orders',count(*)) into result from public.orders where shop_id=sid and created_at>=first_time and created_at<last_time;
 return result||jsonb_build_object(
 'credits',(select coalesce(sum(amount_cents),0) from public.order_credits where shop_id=sid and created_at>=first_time and created_at<last_time),
 'payments',(select coalesce(sum(amount_cents),0) from public.payments where shop_id=sid and created_at>=first_time and created_at<last_time),
 'refunds',(select coalesce(sum(amount_cents),0) from public.customer_refunds where shop_id=sid and created_at>=first_time and created_at<last_time),
 'expenses',(select coalesce(sum(amount_cents) filter(where created_at>=first_time and created_at<last_time),0)-coalesce(sum(amount_cents) filter(where voided_at>=first_time and voided_at<last_time),0) from public.expenses where shop_id=sid),
 'supplier_payments',(select coalesce(sum(case when direction='payment' then amount_cents else -amount_cents end),0) from public.supplier_payments where shop_id=sid and created_at>=first_time and created_at<last_time),
 'outstanding_now',(select coalesce(sum(greatest(total_cents-credit_cents-paid_cents,0)),0) from public.orders where shop_id=sid),
 'refunds_due_now',(select coalesce(sum(greatest(paid_cents-total_cents+credit_cents-refunded_cents,0)),0) from public.orders where shop_id=sid),
 'daily',(select coalesce(jsonb_agg(to_jsonb(t) order by day),'[]') from (select (created_at at time zone 'Asia/Colombo')::date as day,count(*) as orders,sum(total_cents) as sales_cents,sum(discount_cents) as discount_cents from public.orders where shop_id=sid and created_at>=first_time and created_at<last_time group by 1) t));
end;$$;
create or replace function public.seller_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;if sid is null then raise exception 'Shop access unavailable';end if;
 return (select jsonb_build_object('sales_cents',coalesce(sum(total_cents-credit_cents),0),'outstanding_cents',coalesce(sum(greatest(total_cents-credit_cents-paid_cents,0)),0),'order_count',count(*),'today_orders',count(*) filter(where cancelled_at is null and (created_at at time zone 'Asia/Colombo')::date=(now() at time zone 'Asia/Colombo')::date),'received_cents',coalesce(sum(paid_cents-refunded_cents),0)) from public.orders where shop_id=sid);
end;$$;
create or replace function public.seller_summary_v3() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;today date:=(now() at time zone 'Asia/Colombo')::date;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 return public.seller_summary()||(select jsonb_build_object('today_date',today,'due_today',count(*) filter(where due_date=today),'overdue',count(*) filter(where due_date<today)) from public.orders where shop_id=sid and cancelled_at is null and fulfilment_status<>'delivered');
end;$$;

create or replace function public.order_document(p_order_id uuid,p_payment_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.orders; shop public.shops; receipt public.payments;
begin
 select * into o from public.orders where id=p_order_id and private.can_read_shop(shop_id);
 if o.id is null then raise exception 'Order not found' using errcode='42501'; end if;
 select * into shop from public.shops where id=o.shop_id;
 if p_payment_id is not null then
   select * into receipt from public.payments where id=p_payment_id and order_id=o.id and shop_id=o.shop_id;
   if receipt.id is null then raise exception 'Payment not found' using errcode='42501'; end if;
 end if;
 return jsonb_build_object(
 'shop_name',shop.name,'shop_reference',shop.reference,'generated_at',now(),
 'order',jsonb_build_object('id',o.id,'customer_name',o.customer_name,'customer_phone',o.customer_phone,'customer_address',o.customer_address,'created_at',o.created_at,'due_date',o.due_date,'total_cents',o.total_cents,'paid_cents',o.paid_cents,'discount_cents',o.discount_cents,'credit_cents',o.credit_cents,'refunded_cents',o.refunded_cents,'cancelled_at',o.cancelled_at),
 'lines',(select coalesce(jsonb_agg(jsonb_build_object('description',description,'quantity',quantity,'unit_price_cents',unit_price_cents) order by id),'[]'::jsonb) from public.order_lines where order_id=o.id),
 'receipt',case when receipt.id is null then null else jsonb_build_object('id',receipt.id,'amount_cents',receipt.amount_cents,'method',receipt.method,'reference',receipt.reference,'created_at',receipt.created_at) end);
end;
$$;
alter table public.pos_actions enable row level security;
create policy pos_actions_read on public.pos_actions for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.pos_actions from public,anon,authenticated;
grant select on public.pos_actions to authenticated;
create index pos_actions_shop on public.pos_actions(shop_id);
alter table public.order_credits enable row level security;
create policy order_credits_read on public.order_credits for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.order_credits from public,anon,authenticated;
grant select on public.order_credits to authenticated;
create index order_credits_shop on public.order_credits(shop_id);
alter table public.customer_refunds enable row level security;
create policy customer_refunds_read on public.customer_refunds for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.customer_refunds from public,anon,authenticated;
grant select on public.customer_refunds to authenticated;
create index customer_refunds_shop on public.customer_refunds(shop_id);
alter table public.expenses enable row level security;
create policy expenses_read on public.expenses for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.expenses from public,anon,authenticated;
grant select on public.expenses to authenticated;
create index expenses_shop on public.expenses(shop_id);
alter table public.cash_shifts enable row level security;
create policy cash_shifts_read on public.cash_shifts for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.cash_shifts from public,anon,authenticated;
grant select on public.cash_shifts to authenticated;
create index cash_shifts_shop on public.cash_shifts(shop_id);
alter table public.cash_movements enable row level security;
create policy cash_movements_read on public.cash_movements for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.cash_movements from public,anon,authenticated;
grant select on public.cash_movements to authenticated;
create index cash_movements_shop on public.cash_movements(shop_id);
alter table public.supplier_returns enable row level security;
create policy supplier_returns_read on public.supplier_returns for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.supplier_returns from public,anon,authenticated;
grant select on public.supplier_returns to authenticated;
create index supplier_returns_shop on public.supplier_returns(shop_id);
alter table public.supplier_payments enable row level security;
create policy supplier_payments_read on public.supplier_payments for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.supplier_payments from public,anon,authenticated;
grant select on public.supplier_payments to authenticated;
create index supplier_payments_shop on public.supplier_payments(shop_id);
revoke all on function private.pos_retry(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function private.pos_log(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function private.cash_entry(uuid,bigint,text,text,uuid) from public,anon,authenticated;
revoke all on function private.payment_cash_entry() from public,anon,authenticated;
revoke all on function public.manage_cash(text,bigint,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.manage_cash(text,bigint,text,uuid,uuid) to authenticated;
revoke all on function public.record_payment(uuid,uuid,bigint,text,text) from public,anon,authenticated;
grant execute on function public.record_payment(uuid,uuid,bigint,text,text) to authenticated;
revoke all on function public.create_order_v5(uuid,uuid,text,text,text,jsonb,bigint,text,date,bigint) from public,anon,authenticated;
grant execute on function public.create_order_v5(uuid,uuid,text,text,text,jsonb,bigint,text,date,bigint) to authenticated;
revoke all on function public.adjust_order_finance(uuid,text,bigint,text,text,uuid) from public,anon,authenticated;
grant execute on function public.adjust_order_finance(uuid,text,bigint,text,text,uuid) to authenticated;
revoke all on function private.guard_cancelled_order() from public,anon,authenticated;
revoke all on function public.record_expense(bigint,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.record_expense(bigint,text,text,text,uuid) to authenticated;
revoke all on function public.reverse_expense(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.reverse_expense(uuid,text,uuid) to authenticated;
revoke all on function public.supplier_account(uuid) from public,anon,authenticated;
grant execute on function public.supplier_account(uuid) to authenticated;
revoke all on function public.pay_supplier(uuid,text,bigint,text,text,uuid) from public,anon,authenticated;
grant execute on function public.pay_supplier(uuid,text,bigint,text,text,uuid) to authenticated;
revoke all on function public.return_to_supplier(uuid,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.return_to_supplier(uuid,integer,text,uuid) to authenticated;
revoke all on function public.cash_summary() from public,anon,authenticated;
grant execute on function public.cash_summary() to authenticated;
revoke all on function public.business_report(date,date) from public,anon,authenticated;
grant execute on function public.business_report(date,date) to authenticated;
revoke all on function public.seller_summary() from public,anon,authenticated;
grant execute on function public.seller_summary() to authenticated;
revoke all on function public.seller_summary_v3() from public,anon,authenticated;
grant execute on function public.seller_summary_v3() to authenticated;
revoke all on function public.order_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.order_document(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
