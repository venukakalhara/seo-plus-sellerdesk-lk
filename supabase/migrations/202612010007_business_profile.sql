begin;
create table public.business_profiles (
 shop_id uuid primary key references public.shops(id),
 business_type text not null check(length(trim(business_type)) between 1 and 80),
 contact_name text not null check(length(trim(contact_name)) between 1 and 160),
 phone text not null check(length(trim(phone)) between 7 and 30 and phone ~ '^[+0-9 ()-]+$'),
 whatsapp text not null default '' check(whatsapp='' or (length(whatsapp) between 7 and 30 and whatsapp ~ '^[+0-9 ()-]+$')),
 business_email text not null default '' check(length(business_email)<=254 and (business_email='' or business_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
 address text not null check(length(trim(address)) between 1 and 1000),
 registration_number text not null default '' check(length(registration_number)<=100),
 receipt_message text not null default '' check(length(receipt_message)<=500),
 return_policy text not null default '' check(length(return_policy)<=2000),
 logo_path text check(logo_path is null or logo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$'),
 version integer not null default 1,completed_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table public.business_profiles enable row level security;
create policy business_profiles_read on public.business_profiles for select to authenticated using(private.can_read_shop(shop_id));
revoke all on public.business_profiles from public,anon,authenticated;
grant select on public.business_profiles to authenticated;
-- Store immutable, randomly named PNG objects in a private bucket.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('business-logos','business-logos',false,2097152,array['image/png']);
create function private.owns_logo(object_name text,writing boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.shops where owner_id=auth.uid() and not suspended and id::text=split_part(object_name,'/',1)
 and object_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$'
 and (not writing or paid_until>now()));
$$;
revoke all on function private.owns_logo(text,boolean) from public,anon,authenticated;
grant execute on function private.owns_logo(text,boolean) to authenticated;
create policy business_logo_read on storage.objects for select to authenticated using(bucket_id='business-logos' and private.owns_logo(name,false));
create policy business_logo_insert on storage.objects for insert to authenticated with check(bucket_id='business-logos' and private.owns_logo(name,true));
-- No UPDATE or DELETE policy: retries cannot overwrite a logo or race a profile save.
-- Replaced objects stay private for later administrator retention cleanup through Storage API.
create function public.save_business_profile(p_version integer,p_profile jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid;old public.business_profiles;body jsonb;result jsonb;logo text;new_version integer;
begin
 sid:=private.writable_shop();body:=jsonb_build_object('version',p_version,'profile',p_profile);
 result:=private.pos_retry(sid,p_request_id,'business.profile',body);if result is not null then return result;end if;
 if p_profile is null or jsonb_typeof(p_profile)<>'object' then raise exception 'Invalid business profile';end if;
 select * into old from public.business_profiles where shop_id=sid for update;
 if coalesce(old.version,0) is distinct from p_version then raise exception 'Business profile changed. Reload before editing';end if;
 logo:=nullif(p_profile->>'logo_path','');
 if logo is not null then
  if not private.owns_logo(logo,true) or not exists(select 1 from storage.objects where bucket_id='business-logos' and name=logo) then raise exception 'Upload a logo for your own shop first';end if;
 end if;
 update public.shops set name=trim(p_profile->>'name') where id=sid;
 insert into public.business_profiles(shop_id,business_type,contact_name,phone,whatsapp,business_email,address,registration_number,receipt_message,return_policy,logo_path)
 values(sid,trim(p_profile->>'business_type'),trim(p_profile->>'contact_name'),trim(p_profile->>'phone'),trim(coalesce(p_profile->>'whatsapp','')),trim(coalesce(p_profile->>'business_email','')),trim(p_profile->>'address'),trim(coalesce(p_profile->>'registration_number','')),trim(coalesce(p_profile->>'receipt_message','')),trim(coalesce(p_profile->>'return_policy','')),logo)
 on conflict(shop_id) do update set business_type=excluded.business_type,contact_name=excluded.contact_name,phone=excluded.phone,whatsapp=excluded.whatsapp,business_email=excluded.business_email,address=excluded.address,registration_number=excluded.registration_number,receipt_message=excluded.receipt_message,return_policy=excluded.return_policy,logo_path=excluded.logo_path,version=business_profiles.version+1,updated_at=now()
 returning version into new_version;
 result:=jsonb_build_object('version',new_version);perform private.pos_log(sid,p_request_id,'business.profile',body,result);return result;
end;$$;
revoke all on function public.save_business_profile(integer,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.save_business_profile(integer,jsonb,uuid) to authenticated;

create or replace function public.order_document(p_order_id uuid,p_payment_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.orders; shop public.shops; receipt public.payments;
begin
 select * into o from public.orders where id=p_order_id and private.can_read_shop(shop_id);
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
