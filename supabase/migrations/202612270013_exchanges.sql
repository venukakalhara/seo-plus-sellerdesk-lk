begin;
-- Only this workflow supplies a matching exchange id on both non-cash entries.
alter table public.payments add column exchange_id uuid unique,
 drop constraint payments_method_check,
 add constraint payments_method_check check (
 (method in ('cash','bank_transfer') and exchange_id is null) or (method='exchange' and exchange_id is not null));
alter table public.customer_refunds add column exchange_id uuid unique,
 drop constraint customer_refunds_method_check,
 add constraint customer_refunds_method_check check (
 (method in ('cash','bank_transfer') and exchange_id is null) or (method='exchange' and exchange_id is not null));
create function public.settle_return(p_order uuid,p_item uuid,p_qty integer,p_restock boolean,
 p_reason text,p_credit bigint,p_replace uuid,p_units integer,p_price bigint,p_method text,
 p_expected_net bigint,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 sid uuid; o public.orders; product public.catalog_items; body jsonb; result jsonb;
 gross numeric; prior numeric; value numeric; units numeric; returned numeric; cap bigint;
 available bigint; transferred bigint; replacement uuid; xid uuid:=gen_random_uuid(); cost bigint:=0;
 label text; reason text:=trim(p_reason);
begin
 sid:=private.writable_shop();
 if not exists(select 1 from public.shops where id=sid and owner_id=auth.uid()) then raise exception 'Owner required';end if;
 body:=jsonb_build_array(p_order,p_item,p_qty,p_restock,reason,p_credit,p_replace,p_units,p_price,p_method,p_expected_net);
 result:=private.pos_retry(sid,p_request,'settle.return',body);
 if result is not null then return result;end if;
 select * into o from public.orders where shop_id=sid and id=p_order for update;
 if o.id is null or o.cancelled_at is not null or o.fulfilment_status<>'delivered' then raise exception 'Choose a delivered sale';end if;
 if reason is null or length(reason) not between 1 and 180 or p_qty is null or p_qty<1 or p_method is null or p_method not in ('cash','bank_transfer') then raise exception 'Invalid return details';end if;
 if p_expected_net is distinct from o.total_cents-o.credit_cents-o.paid_cents+o.refunded_cents then raise exception 'Bill balance changed. Reopen the bill.';end if;
 -- Cumulative rounding distributes the bill discount without losing cents on partial returns.
 select sum(quantity::numeric*unit_price_cents),
 coalesce(sum(quantity::numeric*unit_price_cents) filter(where catalog_item_id<p_item),0),
 sum(quantity::numeric*unit_price_cents) filter(where catalog_item_id=p_item),
 sum(quantity) filter(where catalog_item_id=p_item)
 into gross,prior,value,units from public.order_lines where shop_id=sid and order_id=o.id;
 select coalesce(sum(quantity),0) into returned from public.stock_returns where shop_id=sid and order_id=o.id and item_id=p_item;
 if units is null or returned+p_qty>units then raise exception 'Check the remaining return quantity';end if;
 cap:=round(((prior*units+value*(returned+p_qty))*o.total_cents)/(gross*units))
     -round(((prior*units+value*returned)*o.total_cents)/(gross*units));
 if p_credit is null or p_credit<1 or p_credit>least(cap,o.total_cents-o.credit_cents) then raise exception 'Credit exceeds remaining discounted value';end if;
 perform public.record_stock_return(o.id,p_item,p_qty,p_restock,reason,gen_random_uuid());
 available:=greatest(0,p_credit-greatest(0,p_expected_net));
 label:='Return';
 if p_replace is not null then
  select * into product from public.catalog_items where shop_id=sid and id=p_replace and not archived and track_stock for update;
  if product.id is null or p_units is null or p_units not between 1 and 100000 or p_price is distinct from product.price_cents then raise exception 'Choose an active tracked replacement at its current price';end if;
  cost:=product.price_cents*p_units;
  replacement:=public.create_order_v5(gen_random_uuid(),o.customer_id,o.customer_name,o.customer_phone,
   'Exchange for #'||upper(left(o.id::text,8))||' - '||reason,
   jsonb_build_array(jsonb_build_object('catalog_item_id',product.id,'description',product.name,'quantity',p_units,'unit_price_cents',product.price_cents)),
   0,p_method,null,0);
  perform public.advance_order_status(replacement,'new','preparing',gen_random_uuid());
  perform public.advance_order_status(replacement,'preparing','ready',gen_random_uuid());
  perform public.advance_order_status(replacement,'ready','delivered',gen_random_uuid());
  label:='Exchange to #'||upper(left(replacement::text,8));
 end if;
 perform public.adjust_order_finance(o.id,'credit',p_credit,p_method,label||' - '||reason,gen_random_uuid());
 transferred:=least(cost,available);
 if transferred>0 then
  insert into public.customer_refunds(shop_id,order_id,amount_cents,method,reason,exchange_id)
   values(sid,o.id,transferred,'exchange',label,xid);
  update public.orders set refunded_cents=refunded_cents+transferred where id=o.id;
  insert into public.payments(shop_id,order_id,request_id,amount_cents,method,reference,created_by,exchange_id)
   values(sid,replacement,gen_random_uuid(),transferred,'exchange','Credit from #'||upper(left(o.id::text,8)),auth.uid(),xid);
  update public.orders set paid_cents=paid_cents+transferred where id=replacement;
 end if;
 if available>cost then
  perform public.adjust_order_finance(o.id,'refund',available-cost,p_method,label||' - '||reason,gen_random_uuid());
 elsif cost>available then
  perform public.record_payment(replacement,gen_random_uuid(),cost-available,p_method,'Exchange difference');
 end if;
 result:=jsonb_build_object('replacement',replacement,'transferred',transferred,'difference',cost-available);
 perform private.pos_log(sid,p_request,'settle.return',body,result);
 return result;
end $$;
revoke all on function public.settle_return from public,anon,authenticated;
grant execute on function public.settle_return to authenticated;
-- Internal exchanges are neither cash receipts nor cash refunds.
create or replace function public.business_report(p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid;first_time timestamptz;last_time timestamptz;result jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;if sid is null then raise exception 'Shop access unavailable';end if;
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>365 then raise exception 'Choose a date range of up to 366 days';end if;
 first_time:=p_from::timestamp at time zone 'Asia/Colombo';last_time:=(p_to+1)::timestamp at time zone 'Asia/Colombo';
 select jsonb_build_object('sales',coalesce(sum(total_cents),0),'discounts',coalesce(sum(discount_cents),0),'orders',count(*)) into result from public.orders where shop_id=sid and created_at>=first_time and created_at<last_time;
 return result||jsonb_build_object(
 'credits',(select coalesce(sum(amount_cents),0) from public.order_credits where shop_id=sid and created_at>=first_time and created_at<last_time),
 'payments',(select coalesce(sum(amount_cents),0) from public.payments where shop_id=sid and exchange_id is null and created_at>=first_time and created_at<last_time),
 'refunds',(select coalesce(sum(amount_cents),0) from public.customer_refunds where shop_id=sid and exchange_id is null and created_at>=first_time and created_at<last_time),
 'expenses',(select coalesce(sum(amount_cents) filter(where created_at>=first_time and created_at<last_time),0)-coalesce(sum(amount_cents) filter(where voided_at>=first_time and voided_at<last_time),0) from public.expenses where shop_id=sid),
 'supplier_payments',(select coalesce(sum(case when direction='payment' then amount_cents else -amount_cents end),0) from public.supplier_payments where shop_id=sid and created_at>=first_time and created_at<last_time),
 'outstanding_now',(select coalesce(sum(greatest(total_cents-credit_cents-paid_cents,0)),0) from public.orders where shop_id=sid),
 'refunds_due_now',(select coalesce(sum(greatest(paid_cents-total_cents+credit_cents-refunded_cents,0)),0) from public.orders where shop_id=sid),
 'daily',(select coalesce(jsonb_agg(to_jsonb(t) order by day),'[]') from (select (created_at at time zone 'Asia/Colombo')::date as day,count(*) as orders,sum(total_cents) as sales_cents,sum(discount_cents) as discount_cents from public.orders where shop_id=sid and created_at>=first_time and created_at<last_time group by 1) t));
end;$$;
notify pgrst,'reload schema';
commit;
