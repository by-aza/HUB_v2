begin;

-- Ultima stare ESP32 (un singur rând, fără istoric). Timestampul este generat de server.
create table public.esp32_status (
  id smallint primary key check (id = 1),
  temperature numeric check (temperature between -40 and 150), -- °C intern
  rssi smallint check (rssi between -127 and 0),               -- dBm Wi-Fi
  uptime_seconds bigint check (uptime_seconds >= 0),           -- secunde
  ip text check (ip ~ '^\d{1,3}(\.\d{1,3}){3}$'),
  updated_at timestamptz not null default now()
);

alter table public.esp32_status enable row level security;
revoke all on public.esp32_status from public, anon, authenticated;
grant select on public.esp32_status to authenticated;
grant select, insert, update on public.esp32_status to service_role;

-- Aceeași permisiune de citire ca public.bms_status (utilizatori autentificați).
create policy esp32_status_read on public.esp32_status
  for select to authenticated using (true);

commit;
