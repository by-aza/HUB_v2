begin;

-- Abonamente separate de datele HUB, deținute de utilizatorul Supabase Auth.
create table public.web_push_test_subscriptions (
  endpoint text primary key check (length(endpoint) between 1 and 2048),
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$')
);

create index web_push_test_subscriptions_user_id_idx
  on public.web_push_test_subscriptions (user_id);

alter table public.web_push_test_subscriptions enable row level security;
revoke all on public.web_push_test_subscriptions from public, anon, authenticated;
grant select, insert, delete on public.web_push_test_subscriptions to authenticated;
grant update (p256dh, auth) on public.web_push_test_subscriptions to authenticated;

create policy "Read own test subscriptions"
  on public.web_push_test_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Insert own test subscriptions"
  on public.web_push_test_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "Update own test subscriptions"
  on public.web_push_test_subscriptions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Delete own test subscriptions"
  on public.web_push_test_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

-- Limită atomică pe utilizator, comună tuturor instanțelor Edge.
create table public.web_push_test_send_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_sent_at timestamptz not null
);

alter table public.web_push_test_send_limits enable row level security;
revoke all on public.web_push_test_send_limits from public, anon, authenticated;
grant select, insert, update on public.web_push_test_send_limits to service_role;

create function public.web_push_test_claim_send(p_user_id uuid)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.web_push_test_send_limits as limits (user_id, last_sent_at)
    values (p_user_id, statement_timestamp())
    on conflict (user_id) do update
      set last_sent_at = excluded.last_sent_at
      where limits.last_sent_at <= excluded.last_sent_at - interval '30 seconds'
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.web_push_test_claim_send(uuid) from public, anon, authenticated;
grant execute on function public.web_push_test_claim_send(uuid) to service_role;

commit;
