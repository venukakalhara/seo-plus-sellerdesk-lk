begin;
alter table public.catalog_items add column sku text not null default '' check(length(sku)<=80),
 add column barcode text not null default '' check(length(barcode)<=100),
 add column category text not null default '' check(length(category)<=80),
 add column average_cost_cents bigint check(average_cost_cents between 0 and 10000000000);
create unique index catalogue_unique_sku on public.catalog_items(shop_id,lower(sku)) where sku<>'';
create unique index catalogue_unique_barcode on public.catalog_items(shop_id,barcode) where barcode<>'';
create table public.suppliers (
 id uuid primary key,shop_id uuid not null references public.shops(id),name text not null check(length(trim(name)) between 1 and 160),
 phone text not null default '' check(length(phone)<=40),email text not null default '' check(length(email)<=254),
 address text not null default '' check(length(address)<=1000),archived boolean not null default false,version integer not null default 1,
 created_at timestamptz not null default now(),unique(shop_id,id)
);
create table public.purchase_orders (
 id uuid primary key default gen_random_uuid(),shop_id uuid not null references public.shops(id),supplier_id uuid not null,
 supplier_name text not null,reference text not null check(length(trim(reference)) between 1 and 160),
 request_id uuid not null,request_payload jsonb not null,status text not null default 'ordered' check(status in ('ordered','partial','received','cancelled')),
 created_at timestamptz not null default now(),created_by uuid not null references public.profiles(id),
 unique(shop_id,id),unique(shop_id,request_id),foreign key(shop_id,supplier_id) references public.suppliers(shop_id,id)
);
create table public.purchase_lines (
 id uuid primary key default gen_random_uuid(),shop_id uuid not null,purchase_order_id uuid not null,item_id uuid not null,item_name text not null,
 ordered integer not null check(ordered between 1 and 1000000),received integer not null default 0 check(received between 0 and ordered),
 unit_cost_cents bigint not null check(unit_cost_cents between 0 and 10000000000),
 foreign key(shop_id,purchase_order_id) references public.purchase_orders(shop_id,id),foreign key(shop_id,item_id) references public.catalog_items(shop_id,id),
 unique(purchase_order_id,item_id),unique(shop_id,id)
);
create table public.inventory_actions (
 id uuid primary key default gen_random_uuid(),shop_id uuid not null references public.shops(id),request_id uuid not null,
 action text not null,payload jsonb not null,result jsonb not null,actor_id uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),unique(shop_id,request_id)
);
create table public.stock_returns (
 id uuid primary key default gen_random_uuid(),shop_id uuid not null,order_id uuid not null,item_id uuid not null,
 quantity integer not null check(quantity>0),restockable boolean not null,reason text not null check(length(trim(reason)) between 1 and 300),
 request_id uuid not null,created_at timestamptz not null default now(),created_by uuid not null references public.profiles(id),
 foreign key(shop_id,order_id) references public.orders(shop_id,id),foreign key(shop_id,item_id) references public.catalog_items(shop_id,id),
 unique(shop_id,request_id)
);
alter table public.stock_movements drop constraint stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check check(movement_type in ('adjustment','sale','purchase','return','count')),
 add column unit_cost_cents bigint check(unit_cost_cents between 0 and 10000000000),add column purchase_order_id uuid,
 add foreign key(shop_id,purchase_order_id) references public.purchase_orders(shop_id,id);
create index suppliers_shop on public.suppliers(shop_id,name,id);
create index purchases_shop on public.purchase_orders(shop_id,created_at desc,id);
create index purchase_lines_order on public.purchase_lines(purchase_order_id);
create index returns_order on public.stock_returns(shop_id,order_id,item_id);
create index actions_shop on public.inventory_actions(shop_id,created_at desc,id);
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_lines enable row level security;
alter table public.inventory_actions enable row level security;
alter table public.stock_returns enable row level security;
create policy suppliers_read on public.suppliers for select to authenticated using(private.can_read_shop(shop_id));
create policy purchases_read on public.purchase_orders for select to authenticated using(private.can_read_shop(shop_id));
create policy purchase_lines_read on public.purchase_lines for select to authenticated using(private.can_read_shop(shop_id));
create policy inventory_actions_read on public.inventory_actions for select to authenticated using(private.can_read_shop(shop_id));
create policy stock_returns_read on public.stock_returns for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.suppliers,public.purchase_orders,public.purchase_lines,public.inventory_actions,public.stock_returns from anon,authenticated;
grant select on public.suppliers,public.purchase_orders,public.purchase_lines,public.inventory_actions,public.stock_returns to authenticated;

create function public.save_supplier(p_id uuid,p_version integer,p_name text,p_phone text,p_email text,p_address text,p_archived boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; old public.suppliers;
begin
 sid:=private.writable_shop();select * into old from public.suppliers where id=p_id;
 if old.id is not null then
   if old.shop_id<>sid then raise exception 'Supplier not found' using errcode='42501';end if;
   if row(old.name,old.phone,old.email,old.address,old.archived) is not distinct from row(trim(p_name),trim(p_phone),trim(p_email),trim(p_address),p_archived) then return p_id;end if;
   if old.version is distinct from p_version then raise exception 'Supplier changed. Reopen before editing.';end if;
   update public.suppliers set name=trim(p_name),phone=trim(p_phone),email=trim(p_email),address=trim(p_address),archived=p_archived,version=version+1 where id=p_id;
 else
   if p_version is distinct from 0 then raise exception 'Supplier not found';end if;
   insert into public.suppliers(id,shop_id,name,phone,email,address,archived) values(p_id,sid,trim(p_name),trim(p_phone),trim(p_email),trim(p_address),p_archived);
 end if;return p_id;
end;$$;

create function public.save_item_details(p_item_id uuid,p_version integer,p_sku text,p_barcode text,p_category text,p_cost_cents bigint,p_request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid; item public.catalog_items; prior public.inventory_actions; payload jsonb;
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('item',p_item_id,'version',p_version,'sku',trim(p_sku),'barcode',trim(p_barcode),'category',trim(p_category),'cost',p_cost_cents);
 select * into prior from public.inventory_actions where shop_id=sid and request_id=p_request_id;
 if prior.id is not null then if prior.action<>'item.details' or prior.payload<>payload then raise exception 'Request already used';end if;return;end if;
 select * into item from public.catalog_items where id=p_item_id and shop_id=sid for update;
 if item.id is null then raise exception 'Item not found' using errcode='42501';end if;
 if item.version is distinct from p_version then raise exception 'Item changed. Reopen before editing.';end if;
 update public.catalog_items set sku=trim(p_sku),barcode=trim(p_barcode),category=trim(p_category),average_cost_cents=p_cost_cents,version=version+1 where id=item.id;
 insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request_id,'item.details',payload,jsonb_build_object('previous_cost',item.average_cost_cents,'previous_sku',item.sku,'previous_barcode',item.barcode,'previous_category',item.category),auth.uid());
end;$$;

-- Central retry guard: private functions are not callable by client roles.
create function private.inventory_retry(sid uuid,rid uuid,kind text,body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare old public.inventory_actions;
begin
 select * into old from public.inventory_actions where shop_id=sid and request_id=rid;
 if old.id is null then return null;end if;
 if old.action is distinct from kind or old.payload is distinct from body then raise exception 'Request already used with different values';end if;
 return old.result;
end;$$;
revoke all on function private.inventory_retry(uuid,uuid,text,jsonb) from public,anon,authenticated;

create function public.adjust_stock_v2(p_item_id uuid,p_mode text,p_quantity integer,p_expected integer,p_cost_cents bigint,p_reason text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid; item public.catalog_items; delta bigint; balance bigint; cost bigint; payload jsonb; result jsonb;
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('item',p_item_id,'mode',p_mode,'quantity',p_quantity,'expected',p_expected,'cost',p_cost_cents,'reason',trim(p_reason));
 result:=private.inventory_retry(sid,p_request_id,'stock.adjust',payload);if result is not null then return result;end if;
 select * into item from public.catalog_items where id=p_item_id and shop_id=sid for update;
 if item.id is null or not item.track_stock or item.archived then raise exception 'Tracked product unavailable' using errcode='42501';end if;
 if p_mode is null or p_mode not in ('add','remove','count') or p_quantity is null or p_quantity<0 or p_quantity>100000000 or (p_mode<>'count' and p_quantity=0) or p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Invalid quantity or reason';end if;
 if p_cost_cents is not null and p_cost_cents not between 0 and 10000000000 then raise exception 'Invalid unit cost';end if;
 if p_mode='count' and p_expected is distinct from item.stock_on_hand then raise exception 'Stock changed while counting. Refresh and recount available units.';end if;
 delta:=case p_mode when 'count' then p_quantity-item.stock_on_hand when 'remove' then -p_quantity else p_quantity end;
 balance:=item.stock_on_hand::bigint+delta;if balance not between 0 and 100000000 then raise exception 'Stock would be below zero or above the limit';end if;
 cost:=item.average_cost_cents;
 if delta>0 and p_mode='add' then
   if item.stock_on_hand=0 then cost:=p_cost_cents;
   elsif item.average_cost_cents is null or p_cost_cents is null then cost:=null;
   else cost:=round((item.stock_on_hand::numeric*item.average_cost_cents+delta::numeric*p_cost_cents)/balance);end if;
 end if;
 update public.catalog_items set stock_on_hand=balance,average_cost_cents=cost,version=version+1 where id=item.id;
 if delta<>0 then
 insert into public.stock_movements(shop_id,item_id,request_id,quantity_delta,balance_after,reason,movement_type,unit_cost_cents,actor_id)
 values(sid,item.id,p_request_id,delta,balance,trim(p_reason),case when p_mode='count' then 'count' else 'adjustment' end,case when p_mode='add' then p_cost_cents else item.average_cost_cents end,auth.uid());end if;
 result:=jsonb_build_object('balance',balance,'delta',delta);
 insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request_id,'stock.adjust',payload,result,auth.uid());return result;
end;$$;

create function public.create_purchase(p_supplier_id uuid,p_reference text,p_lines jsonb,p_request_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid; supplier public.suppliers; item public.catalog_items; line jsonb; oid uuid; payload jsonb; prior public.purchase_orders; total numeric:=0;
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('supplier',p_supplier_id,'reference',trim(p_reference),'lines',p_lines);
 select * into prior from public.purchase_orders where shop_id=sid and request_id=p_request_id;
 if prior.id is not null then if prior.request_payload<>payload then raise exception 'Purchase request already used';end if;return prior.id;end if;
 select * into supplier from public.suppliers where id=p_supplier_id and shop_id=sid and not archived;if supplier.id is null then raise exception 'Supplier unavailable' using errcode='42501';end if;
 if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception 'Invalid purchase items';end if;
 if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Add 1 to 100 purchase items';end if;
 insert into public.purchase_orders(shop_id,supplier_id,supplier_name,reference,request_id,request_payload,created_by) values(sid,supplier.id,supplier.name,trim(p_reference),p_request_id,payload,auth.uid()) returning id into oid;
 for line in select * from jsonb_array_elements(p_lines) loop
   if coalesce(line->>'quantity','')!~'^[0-9]+$' or coalesce(line->>'unit_cost_cents','')!~'^[0-9]+$' then raise exception 'Use whole quantities and valid costs';end if;
   select * into item from public.catalog_items where id=(line->>'item_id')::uuid and shop_id=sid and track_stock and not archived;if item.id is null then raise exception 'Tracked product unavailable' using errcode='42501';end if;
   insert into public.purchase_lines(shop_id,purchase_order_id,item_id,item_name,ordered,unit_cost_cents) values(sid,oid,item.id,item.name,(line->>'quantity')::integer,(line->>'unit_cost_cents')::bigint);
   total:=total+(line->>'quantity')::numeric*(line->>'unit_cost_cents')::numeric;
 end loop;
 if total>1000000000000 then raise exception 'Purchase value exceeds limit';end if;return oid;
end;$$;

create function public.receive_purchase(p_purchase_id uuid,p_lines jsonb,p_reference text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid; po public.purchase_orders; pl public.purchase_lines; item public.catalog_items; line jsonb; qty integer; balance bigint; cost bigint; payload jsonb; result jsonb; seen uuid[]:='{}';
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('purchase',p_purchase_id,'lines',p_lines,'reference',trim(p_reference));result:=private.inventory_retry(sid,p_request_id,'purchase.receive',payload);if result is not null then return result;end if;
 select * into po from public.purchase_orders where id=p_purchase_id and shop_id=sid for update;if po.id is null then raise exception 'Purchase not found' using errcode='42501';end if;
 if po.status not in ('ordered','partial') then raise exception 'Purchase is closed';end if;
 if p_reference is null or length(trim(p_reference)) not between 1 and 160 then raise exception 'Enter a delivery reference';end if;
 if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception 'Invalid receipt items';end if;
 if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Select items received';end if;
 for line in select * from jsonb_array_elements(p_lines) loop
   if coalesce(line->>'quantity','')!~'^[0-9]+$' then raise exception 'Use whole quantities';end if;qty:=(line->>'quantity')::integer;
   select * into pl from public.purchase_lines where id=(line->>'line_id')::uuid and purchase_order_id=po.id and shop_id=sid for update;
   if pl.id is null or pl.id=any(seen) or qty<=0 or qty>pl.ordered-pl.received then raise exception 'Invalid or duplicate receipt quantity';end if;seen:=array_append(seen,pl.id);
   select * into item from public.catalog_items where id=pl.item_id and shop_id=sid for update;if item.archived then raise exception 'Restore archived product before receiving';end if;
   balance:=item.stock_on_hand::bigint+qty;if balance>100000000 then raise exception 'Stock exceeds limit';end if;
   cost:=case when item.stock_on_hand=0 then pl.unit_cost_cents when item.average_cost_cents is null then null else round((item.stock_on_hand::numeric*item.average_cost_cents+qty::numeric*pl.unit_cost_cents)/balance) end;
   update public.catalog_items set stock_on_hand=balance,average_cost_cents=cost,version=version+1 where id=item.id;
   update public.purchase_lines set received=received+qty where id=pl.id;
   insert into public.stock_movements(shop_id,item_id,request_id,quantity_delta,balance_after,reason,movement_type,unit_cost_cents,purchase_order_id,actor_id) values(sid,item.id,p_request_id,qty,balance,trim(p_reference),'purchase',pl.unit_cost_cents,po.id,auth.uid());
 end loop;
 update public.purchase_orders set status=case when exists(select 1 from public.purchase_lines where purchase_order_id=po.id and received<ordered) then 'partial' else 'received' end where id=po.id;
 result:=jsonb_build_object('purchase_id',po.id);insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request_id,'purchase.receive',payload,result,auth.uid());return result;
end;$$;

create function public.cancel_purchase(p_purchase_id uuid,p_reason text,p_request_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare sid uuid; po public.purchase_orders; payload jsonb;
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('purchase',p_purchase_id,'reason',trim(p_reason));if private.inventory_retry(sid,p_request_id,'purchase.cancel',payload) is not null then return;end if;
 if p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Enter a cancellation reason';end if;
 select * into po from public.purchase_orders where id=p_purchase_id and shop_id=sid for update;if po.id is null then raise exception 'Purchase not found' using errcode='42501';end if;
 if po.status not in ('ordered','partial') then raise exception 'Purchase is closed';end if;
 update public.purchase_orders set status='cancelled' where id=po.id;
 insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request_id,'purchase.cancel',payload,jsonb_build_object('previous_status',po.status),auth.uid());
end;$$;

create function public.record_stock_return(p_order_id uuid,p_item_id uuid,p_quantity integer,p_restockable boolean,p_reason text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid; o public.orders; sale public.stock_movements; item public.catalog_items; already bigint; balance bigint; cost bigint; payload jsonb; result jsonb;
begin
 sid:=private.writable_shop();payload:=jsonb_build_object('order',p_order_id,'item',p_item_id,'quantity',p_quantity,'restockable',p_restockable,'reason',trim(p_reason));result:=private.inventory_retry(sid,p_request_id,'stock.return',payload);if result is not null then return result;end if;
 select * into o from public.orders where id=p_order_id and shop_id=sid;if o.id is null then raise exception 'Order not found' using errcode='42501';end if;
 if o.fulfilment_status<>'delivered' then raise exception 'Only delivered orders can be physically returned';end if;
 select * into sale from public.stock_movements where order_id=o.id and item_id=p_item_id and shop_id=sid and movement_type='sale';if sale.id is null then raise exception 'No stock sale exists for this item';end if;
 select coalesce(sum(quantity),0) into already from public.stock_returns where shop_id=sid and order_id=o.id and item_id=p_item_id;
 if p_quantity is null or p_quantity<=0 or p_quantity>-sale.quantity_delta-already or p_restockable is null or p_reason is null or length(trim(p_reason)) not between 1 and 300 then raise exception 'Invalid return quantity or reason';end if;
 select * into item from public.catalog_items where id=p_item_id and shop_id=sid for update;balance:=item.stock_on_hand;
 if p_restockable then
   if item.archived then raise exception 'Restore archived product before restocking';end if;
   balance:=balance+p_quantity;if balance>100000000 then raise exception 'Stock exceeds limit';end if;
   cost:=case when item.stock_on_hand=0 then sale.unit_cost_cents when item.average_cost_cents is null or sale.unit_cost_cents is null then null else round((item.stock_on_hand::numeric*item.average_cost_cents+p_quantity::numeric*sale.unit_cost_cents)/balance) end;
   update public.catalog_items set stock_on_hand=balance,average_cost_cents=cost,version=version+1 where id=item.id;
   insert into public.stock_movements(shop_id,item_id,request_id,order_id,quantity_delta,balance_after,reason,movement_type,unit_cost_cents,actor_id) values(sid,item.id,p_request_id,o.id,p_quantity,balance,trim(p_reason),'return',sale.unit_cost_cents,auth.uid());
 end if;
 insert into public.stock_returns(shop_id,order_id,item_id,quantity,restockable,reason,request_id,created_by) values(sid,o.id,item.id,p_quantity,p_restockable,trim(p_reason),p_request_id,auth.uid());
 result:=jsonb_build_object('balance',balance);insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request_id,'stock.return',payload,result,auth.uid());return result;
end;$$;

-- Capture sale cost at deduction time. Also invalidate stale metadata edits.
create function private.capture_stock_cost() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.movement_type='sale' then
   select average_cost_cents into new.unit_cost_cents from public.catalog_items where id=new.item_id and shop_id=new.shop_id;
   update public.catalog_items set version=version+1 where id=new.item_id;
 end if;return new;
end;$$;
revoke all on function private.capture_stock_cost() from public,anon,authenticated;
create trigger stock_sale_cost before insert on public.stock_movements for each row execute function private.capture_stock_cost();

create or replace function public.inventory_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;if sid is null then raise exception 'Shop access unavailable' using errcode='42501';end if;
 return (select jsonb_build_object('products',count(*),'units',coalesce(sum(stock_on_hand),0),'low_stock',count(*) filter(where low_stock),'out_of_stock',count(*) filter(where stock_on_hand=0),'known_value_cents',coalesce(sum(stock_on_hand::numeric*average_cost_cents),0),'unknown_cost_products',count(*) filter(where stock_on_hand>0 and average_cost_cents is null)) from public.catalog_items where shop_id=sid and track_stock and not archived);
end;$$;
revoke execute on function public.adjust_stock(uuid,integer,text,uuid) from public,anon,authenticated;
revoke all on function public.save_supplier(uuid,integer,text,text,text,text,boolean),public.save_item_details(uuid,integer,text,text,text,bigint,uuid),public.adjust_stock_v2(uuid,text,integer,integer,bigint,text,uuid),public.create_purchase(uuid,text,jsonb,uuid),public.receive_purchase(uuid,jsonb,text,uuid),public.cancel_purchase(uuid,text,uuid),public.record_stock_return(uuid,uuid,integer,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.save_supplier(uuid,integer,text,text,text,text,boolean),public.save_item_details(uuid,integer,text,text,text,bigint,uuid),public.adjust_stock_v2(uuid,text,integer,integer,bigint,text,uuid),public.create_purchase(uuid,text,jsonb,uuid),public.receive_purchase(uuid,jsonb,text,uuid),public.cancel_purchase(uuid,text,uuid),public.record_stock_return(uuid,uuid,integer,boolean,text,uuid) to authenticated;
create function public.inventory_export(p_search text,p_filter text,p_archived boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare sid uuid; records jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Shop access unavailable' using errcode='42501';end if;
 if p_filter is null or p_filter not in ('all','low','out') then raise exception 'Invalid filter';end if;
 select jsonb_agg(to_jsonb(t) order by t.name,t.id) into records from (
 select id,name,sku,barcode,category,stock_on_hand,low_stock_threshold,average_cost_cents,archived from public.catalog_items
 where shop_id=sid and track_stock and archived=p_archived
 and (coalesce(p_search,'')='' or strpos(lower(name||' '||sku||' '||barcode||' '||category),lower(p_search))>0)
 and (p_filter='all' or p_filter='low' and low_stock or p_filter='out' and stock_on_hand=0)
 order by name,id limit 10001) t;
 if jsonb_array_length(records)>10000 then raise exception 'Over 10,000 products. Narrow your search before exporting.';end if;
 return jsonb_build_object('as_of',now(),'rows',coalesce(records,'[]'::jsonb));
end;$$;
revoke all on function public.inventory_export(text,text,boolean) from public,anon,authenticated;
grant execute on function public.inventory_export(text,text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
