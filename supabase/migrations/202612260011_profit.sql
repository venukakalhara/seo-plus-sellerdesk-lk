begin;
-- Explicit historical costs only. Never substitute today's catalogue price or overwrite the stock ledger.
create table private.sale_costs(
 line_id uuid primary key references public.order_lines(id),
 unit_cents bigint not null check(unit_cents between 0 and 10000000000),
 updated_by uuid not null references public.profiles(id), updated_at timestamptz not null default now()
);
alter table private.sale_costs enable row level security;
revoke all on private.sale_costs from public,anon,authenticated;

create function public.record_line_cost(p_line uuid,p_unit bigint,p_previous bigint) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid; prev bigint;
begin
 sid:=private.writable_shop();
 if not exists(select from public.order_lines l where l.shop_id=sid and l.id=p_line
   and not exists(select from public.stock_movements m where m.shop_id=sid and m.order_id=l.order_id
   and m.item_id=l.catalog_item_id and m.movement_type='sale' and m.unit_cost_cents is not null))
 then raise exception 'Only missing original costs can be supplied';end if;
 select unit_cents into prev from private.sale_costs where line_id=p_line;
 if prev is distinct from p_previous then raise exception 'Cost changed. Refresh the report first.';end if;
 insert into private.sale_costs(line_id,unit_cents,updated_by) values(p_line,p_unit,auth.uid())
 on conflict(line_id) do update set unit_cents=excluded.unit_cents,updated_by=excluded.updated_by,updated_at=now();
 insert into public.audit_log(actor_id,shop_id,action,detail)
 values(auth.uid(),sid,'profit.line_cost',jsonb_build_object('line',p_line,'previous',prev,'unit',p_unit));
end $$;

create function public.profit_report(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare sid uuid; start_at timestamptz; end_at timestamptz; summary jsonb;
begin
 -- The original report validates ownership, suspension and the 366-day limit.
 summary:=public.business_report(p_from,p_to);
 select id into strict sid from public.shops where owner_id=auth.uid() and not suspended;
 start_at:=p_from::timestamp at time zone 'Asia/Colombo';
 end_at:=(p_to+1)::timestamp at time zone 'Asia/Colombo';
 return summary || (
 with affected as (
  select id from public.orders where shop_id=sid and ((created_at>=start_at and created_at<end_at) or (cancelled_at>=start_at and cancelled_at<end_at))
  union select order_id from public.order_credits where shop_id=sid and created_at>=start_at and created_at<end_at
  union select order_id from public.stock_movements where shop_id=sid and movement_type='return' and created_at>=start_at and created_at<end_at
 ), lines as (
  select l.id,l.order_id,l.description,l.catalog_item_id,l.quantity,o.created_at,o.total_cents,
    o.total_cents+o.discount_cents as gross,l.quantity*l.unit_price_cents as value,
    sum(l.quantity*l.unit_price_cents) over(partition by o.id order by l.id) as cumul,
    sum(l.quantity) over(partition by o.id,l.catalog_item_id order by l.id)-l.quantity as prior_units,
    m.unit_cost_cents as captured,coalesce(m.unit_cost_cents,c.unit_cents) as cost
  from affected a join public.orders o on o.id=a.id and o.shop_id=sid
  join public.order_lines l on l.order_id=o.id and l.shop_id=sid
  left join public.stock_movements m on m.shop_id=sid and m.order_id=o.id and m.item_id=l.catalog_item_id and m.movement_type='sale'
  left join private.sale_costs c on c.line_id=l.id
 ), credits as (
  select c.order_id,c.created_at,c.amount_cents,sum(c.amount_cents) over(partition by c.order_id order by c.created_at,c.id) as running
  from public.order_credits c join affected a on a.id=c.order_id where c.shop_id=sid and c.created_at<end_at
 ), returns as (
  select m.order_id,m.item_id,m.created_at,m.quantity_delta,
   sum(m.quantity_delta) over(partition by m.order_id,m.item_id order by m.created_at,m.id) as running
  from public.stock_movements m join affected a on a.id=m.order_id join public.orders o on o.id=m.order_id
  where m.shop_id=sid and m.movement_type='return' and m.created_at<end_at and (o.cancelled_at is null or m.created_at<o.cancelled_at)
 ), events as (
  select id,created_at,quantity as qty,total_cents::numeric as after_value,0::numeric as before_value
  from lines where created_at>=start_at and created_at<end_at
  union all
  select l.id,c.created_at,0,l.total_cents-c.running,l.total_cents-c.running+c.amount_cents
  from lines l join credits c on c.order_id=l.order_id where c.created_at>=start_at
  union all
  select l.id,r.created_at,
   greatest(0,least(l.quantity,r.running-r.quantity_delta-l.prior_units))-greatest(0,least(l.quantity,r.running-l.prior_units)),0,0
  from lines l join returns r on r.order_id=l.order_id and r.item_id=l.catalog_item_id where r.created_at>=start_at
  union all
  select l.id,o.cancelled_at,-l.quantity+greatest(0,least(l.quantity,coalesce((select max(r.running) from returns r where r.order_id=o.id and r.item_id=l.catalog_item_id),0)-l.prior_units)),0,0
  from lines l join public.orders o on o.id=l.order_id where o.cancelled_at>=start_at and o.cancelled_at<end_at
 ), entries as (
  -- Allocate order discounts and credits proportionally. Cumulative rounding keeps the cents reconciled.
  select l.id,coalesce(l.catalog_item_id::text,l.description) as product,l.description,e.qty,
   (e.created_at at time zone 'Asia/Colombo')::date as day,
   round(e.after_value*l.cumul/l.gross)-round(e.after_value*(l.cumul-l.value)/l.gross)
   -round(e.before_value*l.cumul/l.gross)+round(e.before_value*(l.cumul-l.value)/l.gross) as revenue,
   e.qty::numeric*l.cost as cogs
  from events e join lines l on l.id=e.id
 ), activity as (
 select e.id,e.product,e.description,e.day,sum(e.qty) qty,sum(e.revenue) revenue,sum(e.cogs) cogs
 from entries e group by e.id,e.product,e.description,e.day
 ), spending as (
  select category,(created_at at time zone 'Asia/Colombo')::date as day,amount_cents as amount from public.expenses where shop_id=sid and created_at>=start_at and created_at<end_at
  union all select category,(voided_at at time zone 'Asia/Colombo')::date,-amount_cents from public.expenses where shop_id=sid and voided_at>=start_at and voided_at<end_at
 ), products as (
  select product,min(description) as name,sum(qty) as qty,sum(revenue) as sales,coalesce(sum(cogs),0) as cost,
    count(*) filter(where cogs is null and qty<>0) as missing
  from activity group by product
 ), days as (
  select day,sum(revenue) as sales,coalesce(sum(cogs),0) as cost,sum(expense) as expenses,
    count(*) filter(where cogs is null and qty<>0) as missing
  from (select day,revenue,cogs,qty,0 as expense from activity union all select day,0,0,0,amount from spending) t group by day
 ), editable as (
  select id,order_id,description,quantity,cost,created_at from lines where captured is null and exists
   (select from activity a where a.id=lines.id and a.qty<>0)
 )
 select jsonb_build_object(
 'products',coalesce((select jsonb_agg(to_jsonb(p) order by sales desc,name) from products p),'[]'),
 'profit_days',coalesce((select jsonb_agg(to_jsonb(d) order by day desc) from days d),'[]'),
 'cost_entries',coalesce((select jsonb_agg(to_jsonb(c) order by cost is not null,created_at desc,id) from editable c),'[]'),
 'spending',coalesce((select jsonb_agg(to_jsonb(t) order by amount desc) from (select category,sum(amount) as amount from spending group by category) t),'[]'))
 );
end $$;
revoke all on function public.record_line_cost,public.profit_report from public,anon,authenticated;
grant execute on function public.record_line_cost,public.profit_report to authenticated;
notify pgrst,'reload schema';
commit;
