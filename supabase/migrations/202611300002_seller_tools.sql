begin;

create table public.customers (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  name text not null check(length(trim(name)) between 1 and 160),
  phone text not null default '' check(length(phone)<=40),
  address text not null default '' check(length(address)<=1000),
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique(shop_id,id)
);
create table public.catalog_items (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  name text not null check(length(trim(name)) between 1 and 200),
  kind text not null check(kind in ('product','service')),
  price_cents bigint not null check(price_cents between 1 and 10000000000),
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique(shop_id,id)
);
alter table public.orders add column customer_id uuid,
  add column customer_address text not null default '',
  add column fulfilment_status text not null default 'new' check(fulfilment_status in ('new','preparing','ready','delivered')),
  add column stage2_payload jsonb,
  add foreign key(shop_id,customer_id) references public.customers(shop_id,id);
alter table public.order_lines add column catalog_item_id uuid,
  add foreign key(shop_id,catalog_item_id) references public.catalog_items(shop_id,id);
create table public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  order_id uuid not null,
  request_id uuid not null,
  previous_status text not null,
  new_status text not null,
  actor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key(shop_id,order_id) references public.orders(shop_id,id),
  unique(shop_id,request_id)
);
create index customers_shop_name on public.customers(shop_id,name,id);
create index catalog_shop_name on public.catalog_items(shop_id,name,id);
create index orders_customer on public.orders(shop_id,customer_id,created_at desc);
create index orders_fulfilment on public.orders(shop_id,fulfilment_status,created_at desc);
create index status_events_order on public.order_status_events(shop_id,order_id,created_at);
alter table public.customers enable row level security;
alter table public.catalog_items enable row level security;
alter table public.order_status_events enable row level security;
create policy customers_read on public.customers for select to authenticated using(private.can_read_shop(shop_id));
create policy catalog_read on public.catalog_items for select to authenticated using(private.can_read_shop(shop_id));
create policy status_read on public.order_status_events for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.customers,public.catalog_items,public.order_status_events from anon,authenticated;
grant select on public.customers,public.catalog_items,public.order_status_events to authenticated;

create function public.save_customer(p_id uuid,p_version integer,p_name text,p_phone text,p_address text,p_archived boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; old public.customers;
begin
  sid:=private.writable_shop();
  select * into old from public.customers where id=p_id;
  if old.id is not null then
    if old.shop_id<>sid then raise exception 'Customer not found' using errcode='42501'; end if;
    if row(old.name,old.phone,old.address,old.archived) is not distinct from row(trim(p_name),trim(p_phone),trim(p_address),p_archived) then return p_id; end if;
    if p_version is distinct from old.version then raise exception 'Customer changed. Close and reopen before editing.'; end if;
    update public.customers set name=trim(p_name),phone=trim(p_phone),address=trim(p_address),archived=p_archived,version=version+1 where id=p_id;
  else
    if p_version is distinct from 0 then raise exception 'Customer not found'; end if;
    insert into public.customers(id,shop_id,name,phone,address,archived) values(p_id,sid,trim(p_name),trim(p_phone),trim(p_address),p_archived);
  end if;
  return p_id;
end;
$$;
create function public.save_catalog_item(p_id uuid,p_version integer,p_name text,p_kind text,p_price_cents bigint,p_archived boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; old public.catalog_items;
begin
  sid:=private.writable_shop();
  select * into old from public.catalog_items where id=p_id;
  if old.id is not null then
    if old.shop_id<>sid then raise exception 'Item not found' using errcode='42501'; end if;
    if row(old.name,old.kind,old.price_cents,old.archived) is not distinct from row(trim(p_name),p_kind,p_price_cents,p_archived) then return p_id; end if;
    if p_version is distinct from old.version then raise exception 'Item changed. Close and reopen before editing.'; end if;
    update public.catalog_items set name=trim(p_name),kind=p_kind,price_cents=p_price_cents,archived=p_archived,version=version+1 where id=p_id;
  else
    if p_version is distinct from 0 then raise exception 'Item not found'; end if;
    insert into public.catalog_items(id,shop_id,name,kind,price_cents,archived) values(p_id,sid,trim(p_name),p_kind,p_price_cents,p_archived);
  end if;
  return p_id;
end;
$$;

create function public.create_order_v2(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; oid uuid; old public.orders; c public.customers; item public.catalog_items; line jsonb; total bigint:=0; payload jsonb;
begin
  sid:=private.writable_shop();
  payload:=jsonb_build_object('customer_id',p_customer_id,'name',p_customer_name,'phone',p_customer_phone,'note',p_note,'lines',p_lines,'advance',p_advance_cents,'method',p_method);
  select * into old from public.orders where shop_id=sid and request_id=p_request_id;
  if old.id is not null then
    if old.stage2_payload is distinct from payload then raise exception 'This request already saved another order. Refresh the list.'; end if;
    return old.id;
  end if;
  if p_customer_id is not null then
    select * into c from public.customers where id=p_customer_id and shop_id=sid and not archived;
    if c.id is null then raise exception 'Customer is unavailable' using errcode='42501'; end if;
    p_customer_name:=c.name; p_customer_phone:=c.phone;
  end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception 'Order items must be an array'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Add between 1 and 100 items'; end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    if coalesce(line->>'quantity','') !~ '^[0-9]+$' or coalesce(line->>'unit_price_cents','') !~ '^[0-9]+$'
      or (line->>'quantity')::bigint not between 1 and 100000 or (line->>'unit_price_cents')::bigint not between 1 and 10000000000
      or length(trim(coalesce(line->>'description',''))) not between 1 and 200 then raise exception 'Invalid order item'; end if;
    if nullif(line->>'catalog_item_id','') is not null then
      select * into item from public.catalog_items where id=(line->>'catalog_item_id')::uuid and shop_id=sid and not archived;
      if item.id is null then raise exception 'Catalogue item is unavailable' using errcode='42501'; end if;
    end if;
    total:=total+(line->>'quantity')::bigint*(line->>'unit_price_cents')::bigint;
  end loop;
  if total>10000000000 or p_advance_cents is null or p_advance_cents<0 or p_advance_cents>total or p_method is null or p_method not in ('cash','bank_transfer') then raise exception 'Invalid total or advance'; end if;
  insert into public.orders(shop_id,request_id,request_payload,stage2_payload,customer_id,customer_name,customer_phone,customer_address,note,total_cents,paid_cents)
    values(sid,p_request_id,payload,payload,p_customer_id,trim(p_customer_name),trim(p_customer_phone),coalesce(c.address,''),p_note,total,p_advance_cents) returning id into oid;
  insert into public.order_lines(shop_id,order_id,catalog_item_id,description,quantity,unit_price_cents)
    select sid,oid,nullif(x->>'catalog_item_id','')::uuid,trim(x->>'description'),(x->>'quantity')::integer,(x->>'unit_price_cents')::bigint from jsonb_array_elements(p_lines) x;
  if p_advance_cents>0 then
    insert into public.payments(shop_id,order_id,request_id,amount_cents,method,reference,created_by) values(sid,oid,p_request_id,p_advance_cents,p_method,'Advance payment',auth.uid());
  end if;
  return oid;
end;
$$;

create function public.advance_order_status(p_order_id uuid,p_expected_status text,p_status text,p_request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare sid uuid; o public.orders; prior public.order_status_events; next_status text;
begin
  sid:=private.writable_shop();
  select * into prior from public.order_status_events where shop_id=sid and request_id=p_request_id;
  if prior.id is not null then
    if prior.order_id is distinct from p_order_id or prior.previous_status is distinct from p_expected_status or prior.new_status is distinct from p_status then raise exception 'Status request already used'; end if;
    return prior.new_status;
  end if;
  select * into o from public.orders where id=p_order_id and shop_id=sid for update;
  if o.id is null then raise exception 'Order not found' using errcode='42501'; end if;
  if o.fulfilment_status is distinct from p_expected_status then raise exception 'Order status changed. Refresh and try again.'; end if;
  next_status:=case o.fulfilment_status when 'new' then 'preparing' when 'preparing' then 'ready' when 'ready' then 'delivered' end;
  if next_status is null or p_status is distinct from next_status then raise exception 'Invalid status transition'; end if;
  update public.orders set fulfilment_status=p_status where id=o.id;
  insert into public.order_status_events(shop_id,order_id,request_id,previous_status,new_status,actor_id) values(sid,o.id,p_request_id,o.fulfilment_status,p_status,auth.uid());
  return p_status;
end;
$$;
revoke all on function public.save_customer(uuid,integer,text,text,text,boolean),public.save_catalog_item(uuid,integer,text,text,bigint,boolean),public.create_order_v2(uuid,uuid,text,text,text,jsonb,bigint,text),public.advance_order_status(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.save_customer(uuid,integer,text,text,text,boolean),public.save_catalog_item(uuid,integer,text,text,bigint,boolean),public.create_order_v2(uuid,uuid,text,text,text,jsonb,bigint,text),public.advance_order_status(uuid,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
