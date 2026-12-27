begin;
create table private.reward_settings(
 shop_id uuid primary key references public.shops(id),
 enabled boolean not null default false, rate integer not null default 100 check(rate between 1 and 1000000)
);
create table private.reward_bills(
 shop_id uuid not null, customer_id uuid not null, order_id uuid primary key,
 rate integer not null check(rate between 1 and 1000000),
 spent integer not null default 0 check(spent>=0),
 foreign key(shop_id,customer_id) references public.customers(shop_id,id),
 foreign key(shop_id,order_id) references public.orders(shop_id,id)
);
create index reward_accounts on private.reward_bills(shop_id,customer_id);
alter table private.reward_settings enable row level security;
alter table private.reward_bills enable row level security;
revoke all on private.reward_settings,private.reward_bills from public,anon,authenticated;

-- Freeze eligibility and the earning rate at sale time. No backfill.
create function private.enrol_reward_bill() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into private.reward_bills(shop_id,customer_id,order_id,rate)
 select new.shop_id,new.customer_id,new.id,s.rate from private.reward_settings s where s.shop_id=new.shop_id and s.enabled;
 return new;
end $$;
revoke all on function private.enrol_reward_bill from public,anon,authenticated;
create trigger enrol_reward_bill after insert on public.orders for each row when(new.customer_id is not null) execute function private.enrol_reward_bill();

-- Source balances include later payments and credits. A full reversal restores the original redemption.
create view private.reward_entries as
 select b.shop_id,b.customer_id,b.order_id,b.rate,b.spent,o.created_at,
 case when o.cancelled_at is not null then 0 else
 greatest(0,least(o.total_cents-o.credit_cents,o.paid_cents-o.refunded_cents))/(100::bigint*b.rate) end earned,
 case when o.cancelled_at is not null or o.total_cents=o.credit_cents then b.spent else 0 end restored
 from private.reward_bills b join public.orders o on o.id=b.order_id and o.shop_id=b.shop_id;
revoke all on private.reward_entries from public,anon,authenticated;

create function public.configure_rewards(p_enabled boolean,p_rate integer) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 sid:=private.writable_shop();
 if not exists(select 1 from public.shops where id=sid and owner_id=auth.uid()) then raise exception 'Owner required';end if;
 if p_enabled is null or p_rate is null or p_rate not between 1 and 1000000 then raise exception 'Invalid reward settings';end if;
 insert into private.reward_settings(shop_id,enabled,rate) values(sid,p_enabled,p_rate)
 on conflict(shop_id) do update set enabled=excluded.enabled,rate=excluded.rate;
end $$;

create function public.reward_summary(p_customer uuid default null,p_page integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare sid uuid; enabled_now boolean; current_rate integer; result jsonb;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended;
 if sid is null then raise exception 'Owner required' using errcode='42501';end if;
 if p_customer is not null and not exists(select 1 from public.customers where shop_id=sid and id=p_customer) then raise exception 'Unknown customer';end if;
 select enabled,rate into enabled_now,current_rate from private.reward_settings where shop_id=sid;
 with entries as (select order_id,created_at,earned,spent,restored,rate from private.reward_entries
 where shop_id=sid and customer_id=p_customer)
 select jsonb_build_object('enabled',coalesce(enabled_now,false),'rate',coalesce(current_rate,100),
 'balance',coalesce(sum(earned-spent+restored),0),'count',count(*),
 'history',coalesce((select jsonb_agg(to_jsonb(t) order by created_at desc,order_id) from
 (select * from entries order by created_at desc,order_id limit 20 offset greatest(0,p_page)::bigint*20) t),'[]'))
 into result from entries;
 return result;
end $$;

create function public.reward_sale(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,
 p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date,p_discount_cents bigint,
 p_details jsonb,p_points integer) returns uuid language plpgsql security definer set search_path='' as $$
declare sid uuid;oid uuid;balance numeric;previous integer;
begin
 -- Lock the same shop row as checkout, finance, and settings before reading the available balance.
 sid:=private.writable_shop();
 if not exists(select 1 from public.shops where id=sid and owner_id=auth.uid()) then raise exception 'Owner required';end if;
 if p_customer_id is null or p_points is null or p_points<=0 or p_discount_cents is null or p_discount_cents<0 then raise exception 'Invalid redemption';end if;
 select b.spent into previous from public.orders o left join private.reward_bills b on b.order_id=o.id
 where o.shop_id=sid and o.request_id=p_request_id;
 if found then
   if previous is distinct from p_points then raise exception 'Request already used';end if;
 else
   if not exists(select 1 from private.reward_settings where shop_id=sid and enabled) then raise exception 'Loyalty is disabled';end if;
   select coalesce(sum(earned-spent+restored),0) into balance from private.reward_entries where shop_id=sid and customer_id=p_customer_id;
   if p_points>balance then raise exception 'Not enough points. Refresh the customer balance.';end if;
 end if;
 oid:=private.pos_order(p_request_id,p_customer_id,p_customer_name,p_customer_phone,p_note,p_lines,p_advance_cents,p_method,p_due_date,
 p_discount_cents+100::bigint*p_points,p_details||jsonb_build_object('rewardPoints',p_points::text));
 update private.reward_bills set spent=p_points where shop_id=sid and order_id=oid and customer_id=p_customer_id;
 if not found then raise exception 'Reward account unavailable';end if;
 return oid;
end $$;
revoke all on function public.reward_sale,public.reward_summary,public.configure_rewards from public,anon,authenticated;
grant execute on function public.reward_sale,public.reward_summary,public.configure_rewards to authenticated;
notify pgrst,'reload schema';
commit;
