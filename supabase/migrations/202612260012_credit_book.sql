begin;
-- Only the authenticated shop owner can see the book. Receivables and refunds
-- stay separate even when a counterparty has documents on both sides.
create function public.credit_book(p_kind text,p_key text default null,p_search text default '',p_filter text default 'open',p_page integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid; shop text; result jsonb;
begin
 select id,name into sid,shop from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Shop owner access required' using errcode='42501';end if;
 if p_kind not in ('customer','supplier') or p_filter not in ('open','all','due','refund','settled') or p_page<0 then
   raise exception 'Invalid book filter';
 end if;
 with purchases as (
   select p.id,p.supplier_id,p.reference,p.created_at,
    coalesce((select sum(l.received::numeric*l.unit_cost_cents) from public.purchase_lines l where l.shop_id=sid and l.purchase_order_id=p.id),0) as billed,
    coalesce((select sum(r.amount_cents) from public.supplier_returns r where r.shop_id=sid and r.purchase_order_id=p.id),0) as credits,
    coalesce((select sum(case when m.direction='payment' then m.amount_cents else -m.amount_cents end) from public.supplier_payments m where m.shop_id=sid and m.purchase_order_id=p.id),0) as paid
   from public.purchase_orders p where p_kind='supplier' and p.shop_id=sid and (p_key is null or p.supplier_id::text=p_key)
 ), docs as (
   select case when c.id is null then 'bill-'||o.id else c.id::text end as account,
    coalesce(c.name,o.customer_name) as name,coalesce(c.phone,o.customer_phone) as phone,
    o.id,'#'||upper(left(o.id::text,8)) as ref,o.created_at,o.total_cents as billed,o.credit_cents as credits,
    o.paid_cents-o.refunded_cents as paid,o.total_cents-o.credit_cents-o.paid_cents+o.refunded_cents as balance
   from public.orders o left join public.customers c on c.id=o.customer_id and c.shop_id=sid
   where p_kind='customer' and o.shop_id=sid and (p_key is null or c.id::text=p_key or 'bill-'||o.id=p_key)
   union all
   select s.id::text,s.name,s.phone,p.id,p.reference,p.created_at,p.billed,p.credits,p.paid,p.billed-p.credits-p.paid
   from purchases p join public.suppliers s on s.id=p.supplier_id and s.shop_id=sid where p.billed>0
 ), accounts as (
   select account,name,phone,count(*) as documents,max(created_at) as latest,
    sum(greatest(balance,0)) as due,sum(greatest(-balance,0)) as refund,
    bool_or(strpos(lower(name||' '||phone||' '||ref),lower(trim(p_search)))>0) as matched
   from docs group by account,name,phone
 ), filtered as (
   select * from accounts where p_key is null and matched and case p_filter
    when 'open' then due+refund>0 when 'due' then due>0 when 'refund' then refund>0
    when 'settled' then due+refund=0 else true end
 ), selected as (select * from docs where account=p_key),
 entries as (
   select d.id as doc,d.ref,d.created_at,'Sale' as event,d.billed as delta,'' as method,d.id as event_id,0 as seq
   from selected d where p_kind='customer'
   union all select d.id,d.ref,m.created_at,'Payment',-m.amount_cents,m.method,m.id,1 from selected d
    join public.payments m on d.id=m.order_id and m.shop_id=sid where p_kind='customer'
   union all select d.id,d.ref,m.created_at,'Credit',-m.amount_cents,'',m.id,2 from selected d
    join public.order_credits m on d.id=m.order_id and m.shop_id=sid where p_kind='customer'
   union all select d.id,d.ref,m.created_at,'Refund',m.amount_cents,m.method,m.id,3 from selected d
    join public.customer_refunds m on d.id=m.order_id and m.shop_id=sid where p_kind='customer'
   union all select d.id,d.ref,m.created_at,'Goods received',m.quantity_delta::numeric*m.unit_cost_cents,'',m.id,0 from selected d
    join public.stock_movements m on d.id=m.purchase_order_id and m.shop_id=sid and m.movement_type='purchase' where p_kind='supplier'
   union all select d.id,d.ref,m.created_at,'Goods returned',-m.amount_cents,'',m.id,2 from selected d
    join public.supplier_returns m on d.id=m.purchase_order_id and m.shop_id=sid where p_kind='supplier'
   union all select d.id,d.ref,m.created_at,case when m.direction='payment' then 'Payment' else 'Refund' end,
    case when m.direction='payment' then -m.amount_cents else m.amount_cents end,m.method,m.id,3 from selected d
    join public.supplier_payments m on d.id=m.purchase_order_id and m.shop_id=sid where p_kind='supplier'
 ), history as (
  select *,sum(delta) over(order by created_at,seq,event_id) as running from entries
 )
 select jsonb_build_object('shop',shop,'generated',now(),
  'due',coalesce((select sum(due) from accounts),0),'refund',coalesce((select sum(refund) from accounts),0),
  'count',(select count(*) from filtered),
  'accounts',coalesce((select jsonb_agg(to_jsonb(f) order by due+refund desc,latest desc,account) from
    (select * from filtered order by due+refund desc,latest desc,account limit 20 offset p_page::bigint*20) f),'[]'),
  'documents',coalesce((select jsonb_agg(to_jsonb(d) order by d.balance<>0 desc,d.created_at,d.id) from selected d),'[]'),
  'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at,h.seq,h.event_id) from history h),'[]')
 ) into result;
 if p_key is not null and jsonb_array_length(result->'documents')=0 then raise exception 'Account unavailable';end if;
 return result;
end $$;
revoke all on function public.credit_book from public,anon,authenticated;
grant execute on function public.credit_book to authenticated;
notify pgrst,'reload schema';
commit;
