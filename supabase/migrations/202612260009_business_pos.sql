begin;
alter table public.seller_requests add column pos_type text not null default 'General' check(length(btrim(pos_type)) between 1 and 80 and pos_type !~ '[[:cntrl:]]');
grant insert(pos_type) on public.seller_requests to anon,authenticated;
alter table public.shops add column pos_type text not null default 'General' check(length(btrim(pos_type)) between 1 and 80 and pos_type !~ '[[:cntrl:]]'),
 add column pos_features text[] check(cardinality(pos_features)<=20);
grant update(pos_type,pos_features) on public.shops to authenticated;
create policy configure_pos on public.shops for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create function private.initial_pos() returns trigger language plpgsql security definer set search_path='' as $$
begin
 select coalesce((select pos_type from public.seller_requests where email=lower(new.email) and status='pending'),'General') into new.pos_type;
 return new;
end $$;
revoke all on function private.initial_pos() from public,anon,authenticated;
create trigger initial_pos before insert on public.shops for each row execute function private.initial_pos();

alter table public.orders add column pos_details jsonb not null default '{}';
create function private.pos_order(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date,p_discount_cents bigint,p_details jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare sid uuid; oid uuid; previous jsonb;
begin
 sid:=private.writable_shop();
 if p_details is null or jsonb_typeof(p_details)<>'object' or length(p_details::text)>6000 then raise exception 'Invalid order details'; end if;
 if exists(select from jsonb_each(p_details) where jsonb_typeof(value)<>'string' or length(value::text)>502 or length(key)>40) then raise exception 'Invalid order fields'; end if;
 select pos_details into previous from public.orders where shop_id=sid and request_id=p_request_id;
 if found and previous<>p_details then raise exception 'Order already saved with different details'; end if;
 if previous is null and p_details ?| array['room','arrival','departure'] then
  if not (p_details ?& array['room','arrival','departure']) or btrim(p_details->>'room')='' or (p_details->>'arrival')::date >= (p_details->>'departure')::date then raise exception 'Enter room and valid stay dates'; end if;
  if exists(select from public.orders where shop_id=sid and cancelled_at is null and lower(btrim(pos_details->>'room'))=lower(btrim(p_details->>'room')) and (pos_details->>'arrival')::date < (p_details->>'departure')::date and (pos_details->>'departure')::date > (p_details->>'arrival')::date) then raise exception 'Room already booked for these dates'; end if;
 end if;
 oid:=public.create_order_v5(p_request_id,p_customer_id,p_customer_name,p_customer_phone,p_note,p_lines,p_advance_cents,p_method,p_due_date,p_discount_cents);
 if previous is null then update public.orders set pos_details=p_details where id=oid and shop_id=sid; end if;
 return oid;
end $$;
create function public.create_pos_order(p_request_id uuid,p_customer_id uuid,p_customer_name text,p_customer_phone text,p_note text,p_lines jsonb,p_advance_cents bigint,p_method text,p_due_date date,p_discount_cents bigint,p_details jsonb)
returns uuid language sql security invoker set search_path='' as $$
 select private.pos_order($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11);
$$;
revoke all on function private.pos_order, public.create_pos_order from public,anon,authenticated;
grant execute on function private.pos_order, public.create_pos_order to authenticated;
commit;
