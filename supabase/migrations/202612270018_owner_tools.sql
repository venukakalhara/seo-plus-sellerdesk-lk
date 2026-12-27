begin;

alter table public.shops add column enabled_tools text[] not null default '{}'
 check (enabled_tools <@ array['profit','credit','reorder','backup','daily']::text[] and cardinality(enabled_tools)<=5);
-- The existing admin-only configure_pos UPDATE policy also governs this grant.
grant update(enabled_tools) on public.shops to authenticated;

create function private.require_owner_tool(tool text) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.shops where owner_id=auth.uid() and not suspended and tool=any(enabled_tools))
 then raise exception 'Owner tool locked' using errcode='42501'; end if;
end $$;
revoke all on function private.require_owner_tool from public,anon,authenticated;

alter function public.profit_report set schema private;
revoke all on function private.profit_report from public,anon,authenticated;
create function public.profit_report(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_owner_tool('profit');
 return private.profit_report(p_from,p_to);
end $$;
revoke all on function public.profit_report from public,anon,authenticated;
grant execute on function public.profit_report to authenticated;

alter function public.record_line_cost set schema private;
revoke all on function private.record_line_cost from public,anon,authenticated;
create function public.record_line_cost(p_line uuid,p_unit bigint,p_previous bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.require_owner_tool('profit');
 perform private.record_line_cost(p_line,p_unit,p_previous);
end $$;
revoke all on function public.record_line_cost from public,anon,authenticated;
grant execute on function public.record_line_cost to authenticated;

alter function public.credit_book set schema private;
revoke all on function private.credit_book from public,anon,authenticated;
create function public.credit_book(p_kind text,p_key text default null,p_search text default '',p_filter text default 'open',p_page integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_owner_tool('credit');
 return private.credit_book(p_kind,p_key,p_search,p_filter,p_page);
end $$;
revoke all on function public.credit_book from public,anon,authenticated;
grant execute on function public.credit_book to authenticated;

alter function public.reorder_report set schema private;
revoke all on function private.reorder_report from public,anon,authenticated;
create function public.reorder_report(p_days int default 14,p_search text default '',p_filter text default 'need',p_page int default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_owner_tool('reorder');
 return private.reorder_report(p_days,p_search,p_filter,p_page);
end $$;
revoke all on function public.reorder_report from public,anon,authenticated;
grant execute on function public.reorder_report to authenticated;

create or replace function public.daily_overview() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 tools text[]; sid uuid; d date := (now() at time zone 'Asia/Colombo')::date;
 financial jsonb; previous_day jsonb; activity jsonb; suppliers jsonb;
 stock jsonb; replenishment jsonb; result jsonb; missing int;
begin
 select id,enabled_tools into sid,tools from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Shop owner access required' using errcode='42501';end if;
 if not ('daily'=any(tools)) then raise exception 'Owner tool locked' using errcode='42501';end if;
 financial:=case when 'profit'=any(tools) then private.profit_report(d,d) else public.business_report(d,d) end;
 previous_day:=public.business_report(d-1,d-1);
 activity:=financial->'profit_days'->0;
 missing:=coalesce((activity->>'missing')::int,0);
 if 'credit'=any(tools) then suppliers:=private.credit_book('supplier'); end if;
 stock:=public.batch_report('All','',0)->'totals';
 if 'reorder'=any(tools) then replenishment:=private.reorder_report(14,'','need',0); end if;
 result:=jsonb_build_object(
  'day',d,'generated',now(),
  'sales',(financial->>'sales')::numeric-(financial->>'credits')::numeric,
  'previous',(previous_day->>'sales')::numeric-(previous_day->>'credits')::numeric,
  'payments',financial->'payments','refunds',financial->'refunds','expenses',financial->'expenses',
  'supplier_paid',financial->'supplier_payments',
  'profit',case when 'profit'=any(tools) and missing=0 then coalesce((activity->>'sales')::numeric,0)
    -coalesce((activity->>'cost')::numeric,0)-(financial->>'expenses')::numeric end,
  'missing',missing,
  'outstanding',financial->'outstanding_now','refund_due',financial->'refunds_due_now',
  'supplier_due',suppliers->'due','supplier_refund',suppliers->'refund',
  'expired',coalesce(stock->'Expired','0'::jsonb),'held',coalesce(stock->'Held','0'::jsonb),
  'expiring',coalesce(stock->'Due soon','0'::jsonb),
  'reorder',replenishment->'count','units',replenishment->'units',
  'out', case when 'reorder'=any(tools) then (select count(*) from public.catalog_items i where i.shop_id=sid and i.track_stock and not i.archived and not exists(
   select 1 from public.purchase_lines l join public.purchase_orders p on p.id=l.purchase_order_id and p.shop_id=l.shop_id
   where l.shop_id=sid and l.item_id=i.id and p.status in ('ordered','partial') and l.ordered>l.received)
   and i.stock_on_hand<=coalesce((select sum(qty) from private.lots l where l.shop_id=sid and l.item_id=i.id
    and (l.expires is null or l.expires<d)),0)) end,
  'overdue',(select count(*) from public.orders where shop_id=sid and cancelled_at is null and fulfilment_status<>'delivered' and due_date<d),
  'due_today',(select count(*) from public.orders where shop_id=sid and cancelled_at is null and fulfilment_status<>'delivered' and due_date=d),
  'orders',(select count(*) from public.orders where shop_id=sid and cancelled_at is null
   and created_at>= (d::timestamp at time zone 'Asia/Colombo') and created_at<((d+1)::timestamp at time zone 'Asia/Colombo'))
 );
 if not ('credit'=any(tools)) then result:=result-'outstanding'-'refund_due'-'supplier_due'-'supplier_refund';end if;
 if not ('profit'=any(tools)) then result:=result-'profit'-'missing';end if;
 if not ('reorder'=any(tools)) then result:=result-'out'-'reorder'-'units';end if;
 return result;
end $$;
revoke all on function public.daily_overview from public,anon,authenticated;
grant execute on function public.daily_overview to authenticated;
notify pgrst,'reload schema';
commit;
