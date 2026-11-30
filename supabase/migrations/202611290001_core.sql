-- Stage 1: invite-only shops, subscription access and an atomic order/payment ledger.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id),
  role text not null check (role in ('admin','seller'))
);
create table public.platform_settings (
  id boolean primary key default true check (id),
  monthly_fee_cents bigint not null default 150000 check (monthly_fee_cents > 0 and monthly_fee_cents <= 10000000000),
  payment_instructions text not null default 'Contact SEO PLUS for bank transfer details. Include your shop reference with your payment.'
);
insert into public.platform_settings (id) values (true);
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id),
  name text not null check (length(trim(name)) between 1 and 120),
  email text not null,
  reference text not null unique default ('SD-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
  suspended boolean not null default false,
  paid_until timestamptz,
  monthly_fee_cents bigint not null check (monthly_fee_cents > 0 and monthly_fee_cents <= 10000000000),
  created_at timestamptz not null default now()
);
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  request_id uuid not null,
  request_payload jsonb not null,
  customer_name text not null check (length(trim(customer_name)) between 1 and 160),
  customer_phone text not null default '' check (length(customer_phone) <= 40),
  note text not null default '' check (length(note) <= 2000),
  total_cents bigint not null check (total_cents > 0 and total_cents <= 10000000000),
  paid_cents bigint not null default 0 check (paid_cents >= 0 and paid_cents <= total_cents),
  created_at timestamptz not null default now(),
  unique (shop_id, request_id),
  unique (shop_id, id)
);
create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  order_id uuid not null,
  description text not null check (length(trim(description)) between 1 and 200),
  quantity integer not null check (quantity between 1 and 100000),
  unit_price_cents bigint not null check (unit_price_cents > 0 and unit_price_cents <= 10000000000),
  foreign key (shop_id,order_id) references public.orders(shop_id,id)
);
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  order_id uuid not null,
  request_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 10000000000),
  method text not null check (method in ('cash','bank_transfer')),
  reference text not null default '' check (length(reference) <= 200),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (shop_id,order_id) references public.orders(shop_id,id),
  unique (shop_id,request_id)
);
create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  request_id uuid not null unique,
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 10000000000),
  months integer not null check (months between 1 and 24),
  reference text not null check (length(trim(reference)) between 1 and 200),
  paid_until timestamptz not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id),
  shop_id uuid references public.shops(id),
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index orders_shop_created on public.orders(shop_id,created_at desc);
create index payments_shop_created on public.payments(shop_id,created_at desc);
create index order_lines_order on public.order_lines(order_id);
create index subscription_payments_shop on public.subscription_payments(shop_id,created_at desc);

create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
create function private.can_read_shop(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.shops where id = target and owner_id = auth.uid() and not suspended);
$$;
create function private.require_admin() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
end;
$$;
create function private.writable_shop() returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.shops;
begin
  -- Serialize writes with subscription changes, not just with other order writes.
  select * into s from public.shops where owner_id = auth.uid() for update;
  if s.id is null or s.suspended or s.paid_until is null or s.paid_until <= now() then
    raise exception 'Your subscription is inactive. Contact SEO PLUS to renew.' using errcode='42501';
  end if;
  return s.id;
end;
$$;

alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.platform_settings enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.payments enable row level security;
alter table public.subscription_payments enable row level security;
alter table public.audit_log enable row level security;
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or private.is_admin());
create policy shops_read on public.shops for select to authenticated using (owner_id = auth.uid() or private.is_admin());
create policy settings_read on public.platform_settings for select to authenticated using (true);
create policy orders_read on public.orders for select to authenticated using (private.can_read_shop(shop_id));
create policy lines_read on public.order_lines for select to authenticated using (private.can_read_shop(shop_id));
create policy payments_read on public.payments for select to authenticated using (private.can_read_shop(shop_id));
create policy subscriptions_read on public.subscription_payments for select to authenticated using (private.is_admin() or private.can_read_shop(shop_id));
create policy audit_read on public.audit_log for select to authenticated using (private.is_admin());
-- No direct client mutations, including by an admin: validated functions are the only write paths.
revoke all on public.profiles,public.shops,public.platform_settings,public.orders,public.order_lines,public.payments,public.subscription_payments,public.audit_log from anon, authenticated;
grant select on public.profiles,public.shops,public.platform_settings,public.orders,public.order_lines,public.payments,public.subscription_payments,public.audit_log to authenticated;
grant select on public.profiles,public.shops to service_role;

create function public.create_order(p_request_id uuid, p_customer_name text, p_customer_phone text, p_note text, p_lines jsonb, p_advance_cents bigint default 0, p_method text default 'cash') returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid; oid uuid; total bigint; line jsonb; payload jsonb; existing public.orders;
begin
  sid := private.writable_shop();
  payload := jsonb_build_object('customer',p_customer_name,'phone',p_customer_phone,'note',p_note,'lines',p_lines,'advance',p_advance_cents,'method',p_method);
  select * into existing from public.orders where shop_id=sid and request_id=p_request_id;
  if existing.id is not null then
    if existing.request_payload <> payload then raise exception 'This request already saved an order. Refresh your order list before making changes.'; end if;
    return existing.id;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Add between 1 and 100 order items'; end if;
  total := 0;
  for line in select * from jsonb_array_elements(p_lines) loop
    if coalesce(line->>'quantity','') !~ '^[0-9]+$' or coalesce(line->>'unit_price_cents','') !~ '^[0-9]+$'
       or (line->>'quantity')::bigint not between 1 and 100000 or (line->>'unit_price_cents')::bigint not between 1 and 10000000000
       or length(trim(coalesce(line->>'description',''))) not between 1 and 200 then raise exception 'Invalid order item'; end if;
    total := total + (line->>'quantity')::bigint * (line->>'unit_price_cents')::bigint;
  end loop;
  if total > 10000000000 or p_advance_cents is null or p_advance_cents < 0 or p_advance_cents > total or p_method not in ('cash','bank_transfer') then raise exception 'Invalid order total or advance payment'; end if;
  insert into public.orders(shop_id,request_id,request_payload,customer_name,customer_phone,note,total_cents,paid_cents)
    values(sid,p_request_id,payload,trim(p_customer_name),trim(p_customer_phone),p_note,total,p_advance_cents) returning id into oid;
  insert into public.order_lines(shop_id,order_id,description,quantity,unit_price_cents)
    select sid,oid,trim(x->>'description'),(x->>'quantity')::integer,(x->>'unit_price_cents')::bigint from jsonb_array_elements(p_lines) x;
  if p_advance_cents > 0 then
    insert into public.payments(shop_id,order_id,request_id,amount_cents,method,reference,created_by)
    values(sid,oid,p_request_id,p_advance_cents,p_method,'Advance payment',auth.uid());
  end if;
  return oid;
end;
$$;
create function public.record_payment(p_order_id uuid,p_request_id uuid,p_amount_cents bigint,p_method text,p_reference text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid; o public.orders; existing public.payments; pid uuid;
begin
  sid := private.writable_shop();
  select * into existing from public.payments where shop_id=sid and request_id=p_request_id;
  if existing.id is not null then
    if existing.order_id <> p_order_id or existing.amount_cents <> p_amount_cents or existing.method <> p_method or existing.reference <> p_reference then raise exception 'This payment request was already used for another payment'; end if;
    return existing.id;
  end if;
  select * into o from public.orders where id=p_order_id and shop_id=sid for update;
  if o.id is null then raise exception 'Order not found' using errcode='42501'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > o.total_cents-o.paid_cents then raise exception 'Payment must be positive and cannot exceed the outstanding balance'; end if;
  insert into public.payments(shop_id,order_id,request_id,amount_cents,method,reference,created_by)
    values(sid,o.id,p_request_id,p_amount_cents,p_method,trim(p_reference),auth.uid()) returning id into pid;
  update public.orders set paid_cents=paid_cents+p_amount_cents where id=o.id;
  return pid;
end;
$$;
create function public.renew_shop(p_shop_id uuid,p_request_id uuid,p_months integer,p_amount_cents bigint,p_reference text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare s public.shops; existing public.subscription_payments; expiry timestamptz;
begin
  perform private.require_admin();
  select * into s from public.shops where id=p_shop_id for update;
  if s.id is null then raise exception 'Shop not found'; end if;
  select * into existing from public.subscription_payments where request_id=p_request_id;
  if existing.id is not null then
    if existing.shop_id <> p_shop_id or existing.months <> p_months or existing.amount_cents <> p_amount_cents or existing.reference <> p_reference then raise exception 'Renewal request already used'; end if;
    return existing.paid_until;
  end if;
  if p_months is null or p_months not between 1 and 24 or p_amount_cents is null or p_amount_cents <> s.monthly_fee_cents*p_months then raise exception 'Payment must match the shop monthly fee × months'; end if;
  -- A subscription month is explicitly 30 days; early renewal retains all remaining time.
  expiry := greatest(coalesce(s.paid_until,now()),now()) + make_interval(days => 30*p_months);
  insert into public.subscription_payments(shop_id,request_id,amount_cents,months,reference,paid_until,created_by)
    values(s.id,p_request_id,p_amount_cents,p_months,trim(p_reference),expiry,auth.uid());
  update public.shops set paid_until=expiry where id=s.id;
  insert into public.audit_log(actor_id,shop_id,action,detail) values(auth.uid(),s.id,'subscription.renewed',jsonb_build_object('previous_expiry',s.paid_until,'paid_until',expiry,'amount_cents',p_amount_cents,'reference',p_reference));
  return expiry;
end;
$$;
create function public.set_shop_suspended(p_shop_id uuid,p_suspended boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.shops set suspended=p_suspended where id=p_shop_id;
  if not found then raise exception 'Shop not found'; end if;
  insert into public.audit_log(actor_id,shop_id,action,detail) values(auth.uid(),p_shop_id,'shop.access_changed',jsonb_build_object('suspended',p_suspended));
end;
$$;
create function public.update_platform_settings(p_fee_cents bigint,p_instructions text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_instructions is null or length(trim(p_instructions)) not between 1 and 2000 then raise exception 'Enter payment instructions (maximum 2,000 characters)'; end if;
  update public.platform_settings set monthly_fee_cents=p_fee_cents,payment_instructions=trim(p_instructions) where id;
  insert into public.audit_log(actor_id,action,detail) values(auth.uid(),'settings.updated',jsonb_build_object('fee_cents',p_fee_cents));
end;
$$;
-- Called only by the invitation Edge Function after it validates the caller with Auth.
create function public.provision_seller(p_actor_id uuid,p_owner_id uuid,p_name text,p_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not exists(select 1 from public.profiles where id=p_actor_id and role='admin') then raise exception 'Admin access required' using errcode='42501'; end if;
  insert into public.profiles(id,role) values(p_owner_id,'seller');
  insert into public.shops(owner_id,name,email,monthly_fee_cents)
    select p_owner_id,trim(p_name),p_email,monthly_fee_cents from public.platform_settings where id returning id into sid;
  insert into public.audit_log(actor_id,shop_id,action) values(p_actor_id,sid,'seller.invited');
  return sid;
end;
$$;
create function public.seller_summary() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare sid uuid; result jsonb;
begin
  select id into sid from public.shops where owner_id=auth.uid() and not suspended;
  if sid is null then raise exception 'Shop access unavailable' using errcode='42501'; end if;
  select jsonb_build_object(
    'sales_cents',coalesce(sum(total_cents),0),
    'outstanding_cents',coalesce(sum(total_cents-paid_cents),0),
    'order_count',count(*),
    'today_orders',count(*) filter(where (created_at at time zone 'Asia/Colombo')::date=(now() at time zone 'Asia/Colombo')::date),
    'received_cents',(select coalesce(sum(amount_cents),0) from public.payments where shop_id=sid)
  ) into result from public.orders where shop_id=sid;
  return result;
end;
$$;
create function public.admin_summary() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return (select jsonb_build_object('shops',count(*),'active',count(*) filter(where not suspended and paid_until>now()),'expired',count(*) filter(where not suspended and (paid_until is null or paid_until<=now())), 'upcoming',count(*) filter(where not suspended and paid_until>now() and paid_until<=now()+interval '7 days'), 'received_cents',(select coalesce(sum(amount_cents),0) from public.subscription_payments)) from public.shops);
end;
$$;
revoke all on all functions in schema private from public,anon,authenticated;
grant execute on function private.is_admin(),private.can_read_shop(uuid) to authenticated;
revoke all on function public.create_order(uuid,text,text,text,jsonb,bigint,text), public.record_payment(uuid,uuid,bigint,text,text), public.renew_shop(uuid,uuid,integer,bigint,text), public.set_shop_suspended(uuid,boolean), public.update_platform_settings(bigint,text), public.provision_seller(uuid,uuid,text,text),public.seller_summary(),public.admin_summary() from public,anon,authenticated;
grant execute on function public.create_order(uuid,text,text,text,jsonb,bigint,text),public.record_payment(uuid,uuid,bigint,text,text),public.renew_shop(uuid,uuid,integer,bigint,text),public.set_shop_suspended(uuid,boolean),public.update_platform_settings(bigint,text),public.seller_summary(),public.admin_summary() to authenticated;
grant execute on function public.provision_seller(uuid,uuid,text,text) to service_role;
