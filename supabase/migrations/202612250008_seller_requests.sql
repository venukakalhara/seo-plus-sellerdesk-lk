begin;
create table public.seller_requests (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(name) between 1 and 120 and name !~ '[[:cntrl:]]'),
 email text not null check (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 created_at timestamptz not null default now(),
 status text not null default 'pending' check (status in ('pending','dismissed','invited'))
);
create unique index seller_pending_email on public.seller_requests(email) where status='pending';
create index seller_requests_date on public.seller_requests(created_at desc);
alter table public.seller_requests enable row level security;
revoke all on public.seller_requests from public, anon, authenticated;
grant insert(name,email) on public.seller_requests to anon,authenticated;
grant select,update(status) on public.seller_requests to authenticated;
create policy submit_request on public.seller_requests for insert to anon,authenticated with check (status='pending');
create policy review_requests on public.seller_requests for select to authenticated using ((select private.is_admin()));
create policy dismiss_request on public.seller_requests for update to authenticated using (status='pending' and (select private.is_admin())) with check (status='dismissed' and (select private.is_admin()));

create function private.queue_seller() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.name:=btrim(new.name);
 new.email:=lower(btrim(new.email));
 perform pg_advisory_xact_lock(6122508);
 if exists(select from public.shops where lower(email)=new.email)
 or exists(select from public.seller_requests where email=new.email and (status='pending' or created_at>now()-interval '10 minutes')) then return null; end if;
 if (select count(*) from public.seller_requests where created_at>now()-interval '1 minute')>=30 then raise exception 'Please retry later'; end if;
 return new;
end $$;
create trigger queue_seller before insert on public.seller_requests for each row execute function private.queue_seller();

create function private.finish_seller_request() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(6122508);
 update public.seller_requests set status='invited' where email=lower(new.email) and status='pending';
 return new;
end $$;
create trigger finish_seller_request after insert on public.shops for each row execute function private.finish_seller_request();
revoke execute on function private.queue_seller(), private.finish_seller_request() from public, anon, authenticated;
commit;
