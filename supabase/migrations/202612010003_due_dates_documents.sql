begin;
alter table public.orders add column due_date date check(due_date between date '2000-01-01' and date '2100-12-31'), add column creation_due_date date;
create index orders_due on public.orders(shop_id,due_date) where fulfilment_status <> 'delivered';
create table public.order_due_events (
 id uuid primary key default gen_random_uuid(), shop_id uuid not null, order_id uuid not null,
 request_id uuid not null, previous_date date, new_date date,
 actor_id uuid not null references public.profiles(id), created_at timestamptz not null default now(),
 foreign key(shop_id,order_id) references public.orders(shop_id,id), unique(shop_id,request_id)
);
alter table public.order_due_events enable row level security;
create policy due_events_read on public.order_due_events for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.order_due_events from anon,authenticated;
grant select on public.order_due_events to authenticated;

create function public.create_order_v3(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; old public.orders; oid uuid;
begin
 sid:=private.writable_shop();
 select * into old from public.orders where shop_id=sid and request_id=p_request_id;
 if old.id is not null and old.creation_due_date is distinct from p_due_date then raise exception 'Order request already used with another due date'; end if;
 oid:=public.create_order_v2(p_request_id,p_customer_id,p_customer_name,p_customer_phone,p_note,p_lines,p_advance_cents,p_method);
 if old.id is null then update public.orders set due_date=p_due_date,creation_due_date=p_due_date where id=oid; end if;
 return oid;
end;
$$;
create function public.set_order_due_date(p_order_id uuid,p_expected_date date,p_due_date date,p_request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid; o public.orders; event public.order_due_events;
begin
 sid:=private.writable_shop();
 select * into event from public.order_due_events where shop_id=sid and request_id=p_request_id;
 if event.id is not null then
   if event.order_id is distinct from p_order_id or event.previous_date is distinct from p_expected_date or event.new_date is distinct from p_due_date then raise exception 'Due date request already used'; end if;
   return;
 end if;
 select * into o from public.orders where id=p_order_id and shop_id=sid for update;
 if o.id is null then raise exception 'Order not found' using errcode='42501'; end if;
 if o.due_date is distinct from p_expected_date then raise exception 'Due date changed. Refresh before editing.'; end if;
 if o.fulfilment_status='delivered' then raise exception 'Delivered orders cannot be rescheduled'; end if;
 update public.orders set due_date=p_due_date where id=o.id;
 insert into public.order_due_events(shop_id,order_id,request_id,previous_date,new_date,actor_id) values(sid,o.id,p_request_id,o.due_date,p_due_date,auth.uid());
end;
$$;
create function public.seller_summary_v3() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; sid uuid; today date := (now() at time zone 'Asia/Colombo')::date;
begin
 result:=public.seller_summary();
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 return result || (select jsonb_build_object('today_date',today,'due_today',count(*) filter(where due_date=today),'overdue',count(*) filter(where due_date<today)) from public.orders where shop_id=sid and fulfilment_status<>'delivered');
end;
$$;
-- One statement/snapshot for order, items and receipt totals. RLS-equivalent ownership
-- checks allow expired accounts to export and deny suspended/other shops.
create function public.order_document(p_order_id uuid,p_payment_id uuid default null) returns jsonb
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
 'order',jsonb_build_object('id',o.id,'customer_name',o.customer_name,'customer_phone',o.customer_phone,'customer_address',o.customer_address,'created_at',o.created_at,'due_date',o.due_date,'total_cents',o.total_cents,'paid_cents',o.paid_cents),
 'lines',(select coalesce(jsonb_agg(jsonb_build_object('description',description,'quantity',quantity,'unit_price_cents',unit_price_cents) order by id),'[]'::jsonb) from public.order_lines where order_id=o.id),
 'receipt',case when receipt.id is null then null else jsonb_build_object('id',receipt.id,'amount_cents',receipt.amount_cents,'method',receipt.method,'reference',receipt.reference,'created_at',receipt.created_at) end);
end;
$$;
revoke all on function public.create_order_v3(uuid,uuid,text,text,text,jsonb,bigint,text,date),public.set_order_due_date(uuid,date,date,uuid),public.seller_summary_v3(),public.order_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.create_order_v3(uuid,uuid,text,text,text,jsonb,bigint,text,date),public.set_order_due_date(uuid,date,date,uuid),public.seller_summary_v3(),public.order_document(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
