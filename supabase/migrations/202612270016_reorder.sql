begin;
-- A read-only suggestion. Existing create_purchase remains the only write path.
create function public.reorder_report(p_days int default 14,p_search text default '',p_filter text default 'need',p_page int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid; d date:=(now() at time zone 'Asia/Colombo')::date; result jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Owner required' using errcode='42501';end if;
 if p_days is null or p_days not in (7,14,30,60) or p_filter is null or p_filter not in ('need','out','unknown','all')
  or p_page is null or p_page<0 or p_search is null or length(p_search)>160 then raise exception 'Invalid reorder options';end if;
 with blocked as (
  select item_id,sum(qty) units from private.lots where shop_id=sid and (expires is null or expires<d) group by item_id
 ), incoming as (
  select l.item_id,sum(l.ordered-l.received) units from public.purchase_lines l join public.purchase_orders p
   on p.shop_id=l.shop_id and p.id=l.purchase_order_id
   where l.shop_id=sid and p.status in ('ordered','partial') group by l.item_id
 ), sales as (
  select m.item_id,m.order_id,-m.quantity_delta units from public.stock_movements m
   join public.orders o on o.shop_id=m.shop_id and o.id=m.order_id
   where m.shop_id=sid and m.movement_type='sale' and o.cancelled_at is null
    and m.created_at>=((d-29)::timestamp at time zone 'Asia/Colombo') and m.created_at<=now()
 ), demand as (
  select s.item_id,sum(s.units-coalesce(r.units,0)) units from sales s
   left join (select item_id,order_id,sum(quantity) units from public.stock_returns where shop_id=sid group by item_id,order_id) r
   using(item_id,order_id) group by s.item_id
 ), latest as (
  select distinct on(m.item_id) m.item_id,s.id supplier_id,s.name supplier,m.unit_cost_cents cost,m.created_at last_received
  from public.stock_movements m join public.purchase_orders p on p.id=m.purchase_order_id and p.shop_id=m.shop_id
  join public.suppliers s on s.id=p.supplier_id and s.shop_id=p.shop_id and not s.archived
  where m.shop_id=sid and m.movement_type='purchase' order by m.item_id,m.created_at desc,m.id
 ), stock as (
  select i.id,i.name,i.sku,i.barcode,i.category,i.low_stock_threshold threshold,i.stock_on_hand physical,
   coalesce(b.units,0) blocked,i.stock_on_hand-coalesce(b.units,0) available,
   coalesce(a.units,0) incoming,coalesce(v.units,0) sold,
   greatest(i.low_stock_threshold+1,ceil(coalesce(v.units,0)*p_days/30.0)) target,
   l.supplier_id,l.supplier,l.last_received,coalesce(l.cost,i.average_cost_cents) cost
  from public.catalog_items i left join blocked b on b.item_id=i.id left join incoming a on a.item_id=i.id
   left join demand v on v.item_id=i.id left join latest l on l.item_id=i.id
  where i.shop_id=sid and i.track_stock and not i.archived and i.kind='product'
 ), needs as (
  select *,greatest(0,target-available-incoming) qty from stock
 ), filtered as (
  select * from needs where strpos(lower(concat_ws(' ',name,sku,barcode,category,supplier)),lower(trim(p_search)))>0
   and case p_filter when 'need' then qty>0 when 'out' then available=0 and qty>0
    when 'unknown' then qty>0 and supplier_id is null else true end
 ), page as (
  select * from filtered order by (qty>0) desc,available=0 desc,qty desc,name,id limit 20 offset p_page::bigint*20
 )
 select jsonb_build_object('count',count(*),'units',coalesce(sum(qty),0),
 'estimate',coalesce(sum(qty*cost),0),'missing',count(*) filter(where qty>0 and cost is null),
 'rows',coalesce((select jsonb_agg(to_jsonb(t) order by (qty>0) desc,available=0 desc,qty desc,name,id) from page t),'[]'))
 into result from filtered;
 return result;
end $$;
revoke all on function public.reorder_report from public,anon,authenticated;
grant execute on function public.reorder_report to authenticated;
notify pgrst,'reload schema';
commit;
