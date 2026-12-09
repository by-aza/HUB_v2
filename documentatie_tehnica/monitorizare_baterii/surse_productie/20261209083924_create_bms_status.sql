create table public.bms_status (
 id smallint primary key check (id in (1,2)),
 soc numeric check (soc between 0 and 100),
 voltage numeric, current numeric, power numeric, temperature numeric,
 remaining_capacity numeric, cell_delta numeric,
 online boolean not null default false,
 updated_at timestamptz
);
alter table public.bms_status enable row level security;
revoke all on public.bms_status from public, anon, authenticated;
grant select on public.bms_status to authenticated;
grant select, insert, update on public.bms_status to service_role;
create policy bms_status_read on public.bms_status for select to authenticated using (true);
insert into public.bms_status (id) values (1),(2);