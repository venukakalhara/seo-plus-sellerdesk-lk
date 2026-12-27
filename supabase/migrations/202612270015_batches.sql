begin;
create table private.lots(
 id uuid primary key default gen_random_uuid(),shop_id uuid not null,item_id uuid not null,
 code text not null check(length(trim(code)) between 1 and 64),expires date,
 qty integer not null check(qty>=0),po uuid references public.purchase_orders(id),
 created_at timestamptz not null default now(),
 foreign key(shop_id,item_id) references public.catalog_items(shop_id,id)
);
create index lots_item on private.lots(shop_id,item_id,expires);
create table private.lot_moves(
 lot uuid references private.lots(id),movement uuid references public.stock_movements(id),
 delta integer not null,primary key(lot,movement)
);
create index lot_moves_by_movement on private.lot_moves(movement);
alter table private.lots enable row level security;
alter table private.lot_moves enable row level security;
revoke all on private.lots,private.lot_moves from public,anon,authenticated;

-- The original receipt RPC logs its validated payload once, within the same transaction.
create function private.receive_lots() returns trigger language plpgsql security definer set search_path='' as $$
declare line jsonb; code text; expiry date; m public.stock_movements; lid uuid;
begin
 for line in select * from jsonb_array_elements(new.payload->'lines') loop
  code:=nullif(trim(line->>'batch'),'');expiry:=nullif(line->>'expiry','')::date;
  if code is null and expiry is null then continue;end if;
  if code is null or expiry is null or not isfinite(expiry) then raise exception 'Enter both batch number and expiry date';end if;
  select s.* into strict m from public.stock_movements s join public.purchase_lines l on l.item_id=s.item_id and l.purchase_order_id=s.purchase_order_id
   where l.id=(line->>'line_id')::uuid and s.shop_id=new.shop_id and s.request_id=new.request_id and s.movement_type='purchase';
  insert into private.lots(shop_id,item_id,code,expires,qty,po) values(new.shop_id,m.item_id,code,expiry,m.quantity_delta,m.purchase_order_id) returning id into lid;
  insert into private.lot_moves values(lid,m.id,m.quantity_delta);
 end loop;
 return new;
end $$;
create trigger receive_lots after insert on public.inventory_actions for each row when(new.action='purchase.receive') execute function private.receive_lots();

create function private.allocate_lots() returns trigger language plpgsql security definer set search_path='' as $$
declare r record; need integer:=abs(new.quantity_delta); free integer; take integer; lid uuid;
 today_lk date:=(now() at time zone 'Asia/Colombo')::date;
begin
 if new.quantity_delta<0 then
  select new.balance_after+need-coalesce(sum(qty),0) into free from private.lots where shop_id=new.shop_id and item_id=new.item_id;
  if new.movement_type in ('sale','supplier_return') then
   for r in select * from private.lots where shop_id=new.shop_id and item_id=new.item_id and qty>0 and
    ((new.movement_type='sale' and expires>=today_lk) or (new.movement_type='supplier_return' and po=new.purchase_order_id))
    order by expires,created_at,id for update loop
    take:=least(need,r.qty);
    update private.lots set qty=qty-take where id=r.id;
    insert into private.lot_moves values(r.id,new.id,-take);
    need:=need-take;exit when need=0;
   end loop;
  end if;
  if need>free then
   if new.movement_type='sale' then raise exception 'Insufficient saleable stock. Check expired or held batches.';end if;
   raise exception 'Stock belongs to another batch. Review Batches before removing units.';
  end if;
 elsif new.movement_type in ('return','cancellation') then
  -- Mixed returns cannot be attributed by item alone. Hold until the label is checked.
  if new.movement_type='return' and exists(
    select 1 from public.stock_movements s join private.lot_moves x on x.movement=s.id
    where s.shop_id=new.shop_id and s.item_id=new.item_id and s.order_id=new.order_id and s.movement_type='sale'
    and x.delta<>s.quantity_delta) then
   insert into private.lots(shop_id,item_id,code,qty) values(new.shop_id,new.item_id,'Check returned label',need) returning id into lid;
   insert into private.lot_moves values(lid,new.id,need);
  else
   for r in select x.lot,-x.delta as sold from public.stock_movements s join private.lot_moves x on x.movement=s.id
    where s.shop_id=new.shop_id and s.item_id=new.item_id and s.order_id=new.order_id and s.movement_type='sale' loop
    take:=least(need,r.sold);
    update private.lots set qty=qty+take where id=r.lot;
    insert into private.lot_moves values(r.lot,new.id,take);
    need:=need-take;exit when need=0;
   end loop;
  end if;
 end if;
 return new;
end $$;
create trigger allocate_lots after insert on public.stock_movements for each row execute function private.allocate_lots();

create function public.manage_batch(p_item uuid,p_lot uuid,p_action text,p_qty integer,p_code text,p_expiry date,p_reason text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;item public.catalog_items;l private.lots;body jsonb;result jsonb;lid uuid;free integer;rid uuid:=gen_random_uuid();
begin
 sid:=private.writable_shop();
 if not exists(select 1 from public.shops where id=sid and owner_id=auth.uid()) then raise exception 'Owner required';end if;
 body:=jsonb_build_array(p_item,p_lot,p_action,p_qty,p_code,p_expiry,p_reason);
 result:=private.inventory_retry(sid,p_request,'batch.manage',body);if result is not null then return result;end if;
 select * into item from public.catalog_items where shop_id=sid and id=p_item and track_stock and not archived for update;
 if item.id is null or p_qty is null or p_qty<=0 or p_reason is null or length(trim(p_reason)) not between 1 and 180 then raise exception 'Check product, quantity and reason';end if;
 if p_lot is not null then
  select * into l from private.lots where id=p_lot and shop_id=sid and item_id=p_item for update;
  if l.id is null or p_qty>l.qty then raise exception 'Check available batch quantity';end if;
  update private.lots set qty=qty-p_qty where id=l.id;
 else
  select item.stock_on_hand-coalesce(sum(qty),0) into free from private.lots where shop_id=sid and item_id=p_item;
  if p_qty>free then raise exception 'Not enough unassigned stock';end if;
 end if;
 if p_action='assign' then
  if p_code is null or length(trim(p_code)) not between 1 and 64 or p_expiry is null or not isfinite(p_expiry) then raise exception 'Check batch number and expiry';end if;
  insert into private.lots(shop_id,item_id,code,expires,qty,po) values(sid,p_item,trim(p_code),p_expiry,p_qty,l.po) returning id into lid;
 elsif p_action='remove' and l.id is not null then
  perform public.adjust_stock_v2(p_item,'remove',p_qty,item.stock_on_hand,null,'Batch '||l.code||' - '||trim(p_reason),rid);
  insert into private.lot_moves select l.id,m.id,-p_qty from public.stock_movements m where m.shop_id=sid and m.request_id=rid;
  lid:=l.id;
 else raise exception 'Unknown batch action';end if;
 result:=jsonb_build_object('id',lid);
 insert into public.inventory_actions(shop_id,request_id,action,payload,result,actor_id) values(sid,p_request,'batch.manage',body,result,auth.uid());
 return result;
end $$;
create function public.batch_report(p_filter text,p_search text,p_page int) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare sid uuid;day_lk date:=(now() at time zone 'Asia/Colombo')::date;result jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Owner required';end if;
 with stock as (
  select i.id item,i.name,i.sku,i.barcode,i.stock_on_hand from public.catalog_items i where i.shop_id=sid and i.track_stock and not i.archived
 ), rows as (
  select s.*,l.id,l.code,l.expires,l.qty,p.reference,
   case when l.expires is null then 'Held' when l.expires<day_lk then 'Expired' when l.expires<=day_lk+30 then 'Due soon' else 'Current' end status
   from stock s join private.lots l on l.shop_id=sid and l.item_id=s.item left join public.purchase_orders p on p.id=l.po and p.shop_id=sid where l.qty>0
  union all
  select s.*,null,null,null,s.stock_on_hand-coalesce((select sum(l.qty) from private.lots l where l.item_id=s.item and l.shop_id=sid),0),null,'Unassigned' from stock s
 ), active as (select * from rows where qty>0),
 filtered as (select * from active where (p_filter='All' or status=p_filter) and
 strpos(lower(concat_ws(' ',name,sku,barcode,code,reference)),lower(trim(p_search)))>0)
 select jsonb_build_object('today',day_lk,'count',(select count(*) from filtered),
 'totals',coalesce((select jsonb_object_agg(status,n) from (select status,sum(qty) n from active group by status) u),'{}'),
 'rows',coalesce((select jsonb_agg(to_jsonb(t) order by status='Held' desc,expires,name,item,id) from
 (select * from filtered order by status='Held' desc,expires,name,item,id limit 20 offset greatest(p_page,0)::bigint*20)t),'[]')) into result;
 return result;
end $$;

create function public.batch_limits(p_items uuid[]) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;result jsonb;d date:=(now() at time zone 'Asia/Colombo')::date;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then sid:=(private.current_cashier()).shop_id;end if;
 if sid is null or cardinality(p_items)>100 then raise exception 'Invalid stock request';end if;
 select coalesce(jsonb_object_agg(item_id,to_jsonb(t)),'{}') into result from
 (select item_id,sum(qty) filter(where expires is null or expires<d) blocked,
 (array_agg(code order by expires,created_at,id) filter(where expires>=d))[1] first_batch,
 jsonb_agg(jsonb_build_object('code',code,'expires',expires,'qty',qty) order by expires,created_at,id) filter(where expires>=d) picks,
 min(expires) filter(where expires>=d) expiry from private.lots
 where shop_id=sid and item_id=any(p_items) and qty>0 group by item_id)t;
 return result;
end $$;
revoke all on function private.receive_lots,private.allocate_lots,public.manage_batch,public.batch_report,public.batch_limits from public,anon,authenticated;
grant execute on function public.manage_batch,public.batch_report,public.batch_limits to authenticated;
notify pgrst,'reload schema';
commit;
