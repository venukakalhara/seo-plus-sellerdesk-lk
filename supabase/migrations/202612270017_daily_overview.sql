begin;
-- A single shop-local snapshot. Monetary amounts are in cents.
create function public.daily_overview() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 sid uuid; d date := (now() at time zone 'Asia/Colombo')::date;
 financial jsonb; previous_day jsonb; activity jsonb; suppliers jsonb;
 stock jsonb; replenishment jsonb; result jsonb; missing int;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Shop owner access required' using errcode='42501';end if;
 financial:=public.profit_report(d,d);
 previous_day:=public.business_report(d-1,d-1);
 activity:=financial->'profit_days'->0;
 missing:=coalesce((activity->>'missing')::int,0);
 suppliers:=public.credit_book('supplier');
 stock:=public.batch_report('All','',0)->'totals';
 replenishment:=public.reorder_report(14,'','need',0);
 result:=jsonb_build_object(
  'day',d,'generated',now(),
  'sales',(financial->>'sales')::numeric-(financial->>'credits')::numeric,
  'previous',(previous_day->>'sales')::numeric-(previous_day->>'credits')::numeric,
  'payments',financial->'payments','refunds',financial->'refunds','expenses',financial->'expenses',
  'supplier_paid',financial->'supplier_payments',
  'profit',case when missing=0 then coalesce((activity->>'sales')::numeric,0)
    -coalesce((activity->>'cost')::numeric,0)-(financial->>'expenses')::numeric end,
  'missing',missing,
  'outstanding',financial->'outstanding_now','refund_due',financial->'refunds_due_now',
  'supplier_due',suppliers->'due','supplier_refund',suppliers->'refund',
  'expired',coalesce(stock->'Expired','0'::jsonb),'held',coalesce(stock->'Held','0'::jsonb),
  'expiring',coalesce(stock->'Due soon','0'::jsonb),
  'reorder',replenishment->'count','units',replenishment->'units',
  'out', (select count(*) from public.catalog_items i where i.shop_id=sid and i.track_stock and not i.archived and not exists(
   select 1 from public.purchase_lines l join public.purchase_orders p on p.id=l.purchase_order_id and p.shop_id=l.shop_id
   where l.shop_id=sid and l.item_id=i.id and p.status in ('ordered','partial') and l.ordered>l.received)
   and i.stock_on_hand<=coalesce((select sum(qty) from private.lots l where l.shop_id=sid and l.item_id=i.id
    and (l.expires is null or l.expires<d)),0)),
  'overdue',(select count(*) from public.orders where shop_id=sid and cancelled_at is null and fulfilment_status<>'delivered' and due_date<d),
  'due_today',(select count(*) from public.orders where shop_id=sid and cancelled_at is null and fulfilment_status<>'delivered' and due_date=d),
  'orders',(select count(*) from public.orders where shop_id=sid and cancelled_at is null
   and created_at>= (d::timestamp at time zone 'Asia/Colombo') and created_at<((d+1)::timestamp at time zone 'Asia/Colombo'))
 );
 return result;
end $$;
revoke all on function public.daily_overview from public,anon,authenticated;
grant execute on function public.daily_overview to authenticated;
notify pgrst,'reload schema';
commit;
