begin;
alter table public.shops add column cashier_limit integer not null default 0 check(cashier_limit>=0);
-- Admin-only UPDATE policy configure_pos already protects shops.
grant update(cashier_limit) on public.shops to authenticated;
create index active_staff_by_shop on public.cashiers(shop_id) where active;

update public.cashiers set active=false where active;

create function public.cashier_seat_available(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.shops s where owner_id=p_owner and not suspended and paid_until>now()
   and cashier_limit>(select count(*) from public.cashiers c where c.shop_id=s.id and c.active))
$$;
revoke all on function public.cashier_seat_available from public,anon,authenticated;
grant execute on function public.cashier_seat_available to service_role;

-- Both provisioning and permission changes already lock the shop first.
-- Repeat the check here under that same lock even if two invitations overlap.
create function private.enforce_cashier_limit() returns trigger
language plpgsql security definer set search_path='' as $$
declare seats integer;
begin
 select cashier_limit into strict seats from public.shops where id=new.shop_id for update;
 if seats=0 then raise exception 'Employee management is locked'; end if;
 if new.active and seats<=(select count(*) from public.cashiers where shop_id=new.shop_id and active and id<>new.id)
 then raise exception 'Cashier limit reached. Disable a cashier or request more seats.';end if;
 return new;
end $$;
revoke all on function private.enforce_cashier_limit from public,anon,authenticated;
create trigger enforce_seats before insert or update on public.cashiers for each row execute function private.enforce_cashier_limit();

create function private.apply_cashier_limit() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.cashier_limit=0 then
  update public.cashiers set active=false where shop_id=old.id and active;
 elsif new.cashier_limit<(select count(*) from public.cashiers where shop_id=old.id and active) then
  raise exception 'Disable excess cashiers before lowering the limit or lock Employees first.';
 end if;
 insert into public.audit_log(actor_id,shop_id,action,detail) values(auth.uid(),old.id,'cashier.limit',jsonb_build_object('previous',old.cashier_limit,'limit',new.cashier_limit));
 return new;
end $$;
revoke all on function private.apply_cashier_limit from public,anon,authenticated;
create trigger change_seats before update of cashier_limit on public.shops for each row
 when (old.cashier_limit is distinct from new.cashier_limit) execute function private.apply_cashier_limit();

create or replace function private.current_cashier() returns public.cashiers
language sql stable security definer set search_path='' as $$
 select c.* from public.cashiers c join public.shops s on c.shop_id=s.id
 where c.id=auth.uid() and c.active and not s.suspended and s.paid_until>now() and s.cashier_limit>0
$$;
drop policy staff_list on public.cashiers;
create policy staff_list on public.cashiers for select to authenticated using(
 exists(select 1 from public.shops s where s.id=shop_id and s.owner_id=auth.uid() and not s.suspended and s.cashier_limit>0)
);
notify pgrst,'reload schema';
commit;
