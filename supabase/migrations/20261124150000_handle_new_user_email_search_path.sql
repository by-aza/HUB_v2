-- DOCUMENTAT DUPĂ APLICARE MANUALĂ (24.11.2026), NEAPLICAT DIN REPOSITORY.
-- Reflectă definiția live verificată a public.handle_new_user() și backfill-ul de email.
-- Nu modifică granturile EXECUTE, RLS, roluri sau autentificarea.

-- 1) Funcția trigger: completează auth_profiles.email din NEW.email, search_path fixat gol,
--    rolul implicit rămâne 3 (în catalogul curent: Birou). CREATE OR REPLACE păstrează ACL-ul existent.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
    insert into public.auth_profiles (
        id,
        email,
        nume,
        prenume,
        telefon,
        rol_id
    )
    values (
        new.id,
        new.email,
        '',
        '',
        '',
        3
    );

    return new;
end;
$function$;

-- 2) Backfill idempotent: completează numai emailurile lipsă/goale din auth.users (nu suprascrie valori existente).
update public.auth_profiles p
set email = u.email
from auth.users u
where u.id = p.id
  and (p.email is null or btrim(p.email) = '')
  and u.email is not null;

-- Triggerul on_auth_user_created (AFTER INSERT ON auth.users) există deja și nu este recreat aici.
