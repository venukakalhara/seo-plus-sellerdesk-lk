begin;
alter table public.profiles drop constraint profiles_role_check,
 add constraint profiles_role_check check(role in ('admin','seller','cashier'));
create table public.cashiers(
 id uuid primary key references public.profiles(id), shop_id uuid not null references public.shops(id),
 name text not null check(length(trim(name)) between 1 and 60), email text not null,
 active boolean not null default true, discounts boolean not null default false,
 credit boolean not null default false, custom_items boolean not null default false,
 created_at timestamptz not null default now(), unique(shop_id,id)
);
alter table public.orders add column cashier_id uuid,
 add foreign key(shop_id,cashier_id) references public.cashiers(shop_id,id);
create index cashier_orders on public.orders(cashier_id,created_at desc) where cashier_id is not null;
alter table public.cashiers enable row level security;
revoke all on public.cashiers from public,anon,authenticated;
grant select on public.cashiers to authenticated;
create policy staff_list on public.cashiers for select to authenticated using(private.can_read_shop(shop_id));

create function public.provision_cashier(p_owner uuid,p_user uuid,p_name text,p_email text) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 select id into sid from public.shops where owner_id=p_owner and not suspended and paid_until>now() for update;
 if sid is null or p_user is null or p_owner=p_user then raise exception 'Active shop owner required';end if;
 insert into public.profiles(id,role) values(p_user,'cashier');
 insert into public.cashiers(id,shop_id,name,email) values(p_user,sid,trim(p_name),lower(trim(p_email)));
 insert into public.audit_log(actor_id,shop_id,action,detail) values(p_owner,sid,'cashier.add',jsonb_build_object('id',p_user));
end $$;
revoke all on function public.provision_cashier from public,anon,authenticated;
grant execute on function public.provision_cashier to service_role;

create function public.set_cashier(p_id uuid,p_active boolean,p_discounts boolean,p_credit boolean,p_custom boolean)
returns void language plpgsql security definer set search_path='' as $$
declare sid uuid; c public.cashiers;
begin
 select id into sid from public.shops where owner_id=auth.uid() and not suspended and (not p_active or paid_until>now()) for update;
 update public.cashiers set active=p_active,discounts=p_discounts,credit=p_credit,custom_items=p_custom
 where shop_id=sid and id=p_id returning * into c;
 if not found then raise exception 'Staff access unavailable';end if;
 insert into public.audit_log(actor_id,shop_id,action,detail) values(auth.uid(),sid,'cashier.permissions',to_jsonb(c)-'email'-'name');
end $$;

create function private.current_cashier() returns public.cashiers
language sql stable security definer set search_path='' as $$
 select c.* from public.cashiers c join public.shops s on c.shop_id=s.id
 where c.id=auth.uid() and c.active and not s.suspended and s.paid_until>now()
$$;
create function public.cashier_context() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c public.cashiers:=private.current_cashier();
begin
 if c.id is null then raise exception 'Checkout unavailable. Ask the shop owner to check access.';end if;
 return (select jsonb_build_object('name',s.name,'pos_type',s.pos_type,'pos_features',s.pos_features,
 'cashier',c.name,'discounts',c.discounts,'credit',c.credit,'custom_items',c.custom_items,
 'shift',exists(select from public.cash_shifts where shop_id=s.id and closed_at is null))
 from public.shops s where s.id=c.shop_id);
end $$;

create function public.cashier_catalog(p_term text,p_page int,p_scan boolean)
returns table(id uuid,name text,barcode text,sku text,category text,price_cents bigint,track_stock boolean,stock_on_hand bigint)
language sql stable security definer set search_path='' as $$
 select i.id,i.name,i.barcode,i.sku,i.category,i.price_cents,i.track_stock,i.stock_on_hand::bigint
 from public.catalog_items i where i.shop_id=(select (private.current_cashier()).shop_id) and not i.archived
 and case when p_scan then i.barcode=p_term and p_term<>'' else
 strpos(lower(i.name||' '||i.sku||' '||i.barcode||' '||i.category),lower(p_term))>0 end
 order by i.name,i.id limit 21 offset greatest(0,p_page)::bigint*20
$$;

-- Scope the shared order pipeline to one validated cashier sale, restoring owner-only access before returning.
create or replace function private.writable_shop() returns uuid language plpgsql security definer set search_path='' as $$
declare s public.shops;
begin
 if current_setting('sellerdesk.cashier_sale',true)=auth.uid()::text then
  select * into s from public.shops where id=(private.current_cashier()).shop_id for update;
 else
  select * into s from public.shops where owner_id=auth.uid() for update;
 end if;
 if s.id is null or s.suspended or s.paid_until is null or s.paid_until<=now() then
  raise exception 'Your subscription is inactive. Contact SEO PLUS to renew.' using errcode='42501';
 end if;
 return s.id;
end $$;

create function public.cashier_sale(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date,p_discount_cents bigint,p_details jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.cashiers; line jsonb; oid uuid; sid uuid;
begin
 select shop_id into sid from public.cashiers where id=auth.uid();
 perform 1 from public.shops where id=sid for update;
 c:=private.current_cashier();
 if c.id is null or p_customer_id is not null then raise exception 'Cashier access unavailable';end if;
 if not c.discounts and p_discount_cents<>0 then raise exception 'Discount permission required';end if;
 if exists(select from public.orders where shop_id=sid and request_id=p_request_id and cashier_id is distinct from c.id) then raise exception 'Request already used';end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  if nullif(line->>'catalog_item_id','') is null then
   if not c.custom_items then raise exception 'Custom items are disabled';end if;
  elsif not exists(select from public.catalog_items i where i.shop_id=sid and i.id=(line->>'catalog_item_id')::uuid
   and not i.archived and i.name=line->>'description' and i.price_cents=(line->>'unit_price_cents')::bigint)
   then raise exception 'Product or price changed. Reload checkout.';end if;
 end loop;
 perform set_config('sellerdesk.cashier_sale',c.id::text,true);
 oid:=private.pos_order(p_request_id,null,p_customer_name,p_customer_phone,p_note,p_lines,p_advance_cents,p_method,p_due_date,p_discount_cents,
 p_details||jsonb_build_object('cashier',c.name));
 perform set_config('sellerdesk.cashier_sale','',true);
 if not c.credit and exists(select from public.orders where id=oid and paid_cents<total_cents) then raise exception 'Full payment required';end if;
 update public.orders set cashier_id=c.id where id=oid and cashier_id is null;
 return oid;
end $$;
create function private.cashier_logo(path text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.business_profiles b where b.shop_id=(private.current_cashier()).shop_id and b.logo_path=path)
$$;
create policy cashier_logo_read on storage.objects for select to authenticated using(bucket_id='business-logos' and private.cashier_logo(name));
create policy cashier_own_bills on public.orders for select to authenticated using(cashier_id=auth.uid() and shop_id=(select (private.current_cashier()).shop_id));
revoke all on function public.set_cashier,public.cashier_context,public.cashier_catalog,public.cashier_sale,private.current_cashier,private.cashier_logo from public,anon,authenticated;
grant execute on function public.set_cashier,public.cashier_context,public.cashier_catalog,public.cashier_sale,private.current_cashier,private.cashier_logo to authenticated;
create or replace function public.order_document(p_order_id uuid,p_payment_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.orders; shop public.shops; receipt public.payments;
begin
 select * into o from public.orders where id=p_order_id and (private.can_read_shop(shop_id) or (cashier_id=auth.uid() and shop_id=(private.current_cashier()).shop_id));
 if o.id is null then raise exception 'Order not found' using errcode='42501'; end if;
 select * into shop from public.shops where id=o.shop_id;
 if p_payment_id is not null then
   select * into receipt from public.payments where id=p_payment_id and order_id=o.id and shop_id=o.shop_id;
   if receipt.id is null then raise exception 'Payment not found' using errcode='42501'; end if;
 end if;
 return jsonb_build_object(
 'business',(select jsonb_build_object('phone',phone,'whatsapp',whatsapp,'business_email',business_email,'address',address,'registration_number',registration_number,'receipt_message',receipt_message,'return_policy',return_policy,'logo_path',logo_path) from public.business_profiles where shop_id=shop.id),'shop_name',shop.name,'shop_reference',shop.reference,'generated_at',now(),
 'order',jsonb_build_object('id',o.id,'customer_name',o.customer_name,'customer_phone',o.customer_phone,'customer_address',o.customer_address,'created_at',o.created_at,'due_date',o.due_date,'total_cents',o.total_cents,'paid_cents',o.paid_cents,'discount_cents',o.discount_cents,'credit_cents',o.credit_cents,'refunded_cents',o.refunded_cents,'cancelled_at',o.cancelled_at),
 'lines',(select coalesce(jsonb_agg(jsonb_build_object('description',description,'quantity',quantity,'unit_price_cents',unit_price_cents) order by id),'[]'::jsonb) from public.order_lines where order_id=o.id),
 'receipt',case when receipt.id is null then null else jsonb_build_object('id',receipt.id,'amount_cents',receipt.amount_cents,'method',receipt.method,'reference',receipt.reference,'created_at',receipt.created_at) end);
end;
$$;

notify pgrst,'reload schema';
commit;
