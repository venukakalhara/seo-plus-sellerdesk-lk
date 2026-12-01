begin;
alter table public.catalog_items add column track_stock boolean not null default false,
 add column stock_on_hand integer not null default 0 check(stock_on_hand between 0 and 100000000),
 add column low_stock_threshold integer not null default 5 check(low_stock_threshold between 0 and 100000000),
 add column low_stock boolean generated always as (track_stock and stock_on_hand<=low_stock_threshold) stored,
 add constraint stock_products_only check(not track_stock or kind='product');
create table public.stock_movements (
 id uuid primary key default gen_random_uuid(),shop_id uuid not null,item_id uuid not null,
 request_id uuid not null,order_id uuid,quantity_delta integer not null check(quantity_delta<>0),
 balance_after integer not null check(balance_after>=0),reason text not null check(length(trim(reason)) between 1 and 300),
 movement_type text not null check(movement_type in ('adjustment','sale')),
 actor_id uuid not null references public.profiles(id),created_at timestamptz not null default now(),
 foreign key(shop_id,item_id) references public.catalog_items(shop_id,id),
 foreign key(shop_id,order_id) references public.orders(shop_id,id),unique(shop_id,request_id,item_id)
);
create index stock_movements_item on public.stock_movements(shop_id,item_id,created_at desc);
create unique index one_sale_movement on public.stock_movements(order_id,item_id) where movement_type='sale';
alter table public.stock_movements enable row level security;
create policy stock_read on public.stock_movements for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.stock_movements from anon,authenticated;
grant select on public.stock_movements to authenticated;

create function public.save_catalog_item_v2(p_id uuid,p_version integer,p_name text,p_kind text,p_price_cents bigint,p_archived boolean,p_track_stock boolean,p_low_stock_threshold integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; old public.catalog_items;
begin
 sid:=private.writable_shop();
 if p_track_stock is null or p_low_stock_threshold is null or p_low_stock_threshold not between 0 and 100000000 or (p_track_stock and p_kind<>'product') then raise exception 'Invalid inventory settings'; end if;
 select * into old from public.catalog_items where id=p_id;
 if old.id is not null then
   if old.shop_id<>sid then raise exception 'Item not found' using errcode='42501'; end if;
   if row(old.name,old.kind,old.price_cents,old.archived,old.track_stock,old.low_stock_threshold) is not distinct from row(trim(p_name),p_kind,p_price_cents,p_archived,p_track_stock,p_low_stock_threshold) then return p_id; end if;
   if old.version is distinct from p_version then raise exception 'Item changed. Close and reopen before editing.'; end if;
   if old.track_stock and not p_track_stock then raise exception 'Stock tracking cannot be disabled once enabled. Archive the product instead.'; end if;
   update public.catalog_items set name=trim(p_name),kind=p_kind,price_cents=p_price_cents,archived=p_archived,track_stock=p_track_stock,low_stock_threshold=p_low_stock_threshold,version=version+1 where id=p_id;
 else
   if p_version is distinct from 0 then raise exception 'Item not found'; end if;
   insert into public.catalog_items(id,shop_id,name,kind,price_cents,archived,track_stock,low_stock_threshold) values(p_id,sid,trim(p_name),p_kind,p_price_cents,p_archived,p_track_stock,p_low_stock_threshold);
 end if;
 return p_id;
end;
$$;
create function public.adjust_stock(p_item_id uuid,p_quantity_delta integer,p_reason text,p_request_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare sid uuid; item public.catalog_items; old public.stock_movements; balance bigint;
begin
 sid:=private.writable_shop();
 select * into old from public.stock_movements where shop_id=sid and request_id=p_request_id and item_id=p_item_id;
 if old.id is not null then
   if old.movement_type<>'adjustment' or old.quantity_delta is distinct from p_quantity_delta or old.reason is distinct from trim(p_reason) then raise exception 'Stock request already used'; end if;
   return old.balance_after;
 end if;
 select * into item from public.catalog_items where id=p_item_id and shop_id=sid for update;
 if item.id is null or not item.track_stock or item.archived then raise exception 'Tracked product is unavailable' using errcode='42501'; end if;
 if p_quantity_delta is null or p_quantity_delta=0 or p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Enter a non-zero quantity and a reason'; end if;
 balance:=item.stock_on_hand::bigint+p_quantity_delta::bigint;
 if balance not between 0 and 100000000 then raise exception 'Adjustment would put stock below zero or above the limit'; end if;
 update public.catalog_items set stock_on_hand=balance where id=item.id;
 insert into public.stock_movements(shop_id,item_id,request_id,quantity_delta,balance_after,reason,movement_type,actor_id) values(sid,item.id,p_request_id,p_quantity_delta,balance,trim(p_reason),'adjustment',auth.uid());
 return balance;
end;
$$;
create function public.create_order_v4(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; existing_id uuid; oid uuid; needed record; item public.catalog_items;
begin
 -- Every sale, adjustment and subscription update uses the same shop-row lock.
 -- This serializes competing sales, including two sales for the final unit.
 sid:=private.writable_shop();
 select id into existing_id from public.orders where shop_id=sid and request_id=p_request_id;
 oid:=public.create_order_v3(p_request_id,p_customer_id,p_customer_name,p_customer_phone,p_note,p_lines,p_advance_cents,p_method,p_due_date);
 if existing_id is not null then return oid; end if;
 for needed in select catalog_item_id,sum(quantity)::bigint as quantity from public.order_lines where order_id=oid and catalog_item_id is not null group by catalog_item_id order by catalog_item_id loop
   select * into item from public.catalog_items where id=needed.catalog_item_id and shop_id=sid for update;
   if item.track_stock then
     if needed.quantity>item.stock_on_hand then raise exception 'Insufficient stock for %: % available, % requested',item.name,item.stock_on_hand,needed.quantity; end if;
     update public.catalog_items set stock_on_hand=stock_on_hand-needed.quantity where id=item.id;
     insert into public.stock_movements(shop_id,item_id,request_id,order_id,quantity_delta,balance_after,reason,movement_type,actor_id)
     values(sid,item.id,p_request_id,oid,-needed.quantity,item.stock_on_hand-needed.quantity,'Order saved','sale',auth.uid());
   end if;
 end loop;
 return oid;
end;
$$;
create function public.inventory_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Shop access unavailable' using errcode='42501'; end if;
 return (select jsonb_build_object('products',count(*),'units',coalesce(sum(stock_on_hand),0),'low_stock',count(*) filter(where low_stock),'out_of_stock',count(*) filter(where stock_on_hand=0)) from public.catalog_items where shop_id=sid and track_stock and not archived);
end;
$$;
-- Disable legacy browser write paths so stock cannot be bypassed by calling an older RPC.
revoke execute on function public.create_order(uuid,text,text,text,jsonb,bigint,text),public.create_order_v2(uuid,uuid,text,text,text,jsonb,bigint,text),public.create_order_v3(uuid,uuid,text,text,text,jsonb,bigint,text,date),public.save_catalog_item(uuid,integer,text,text,bigint,boolean) from authenticated,anon,public;
revoke all on function public.save_catalog_item_v2(uuid,integer,text,text,bigint,boolean,boolean,integer),public.adjust_stock(uuid,integer,text,uuid),public.create_order_v4(uuid,uuid,text,text,text,jsonb,bigint,text,date),public.inventory_summary() from public,anon,authenticated;
grant execute on function public.save_catalog_item_v2(uuid,integer,text,text,bigint,boolean,boolean,integer),public.adjust_stock(uuid,integer,text,uuid),public.create_order_v4(uuid,uuid,text,text,text,jsonb,bigint,text,date),public.inventory_summary() to authenticated;
notify pgrst,'reload schema';
commit;
