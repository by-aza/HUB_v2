-- Revenire: elimină tabelul de diagnostic ESP32 (nu afectează bms_status sau alertele).
-- Publică mai întâi bms-update v7 (sursa arhivată), apoi rulează acest script.
begin;
drop table if exists public.esp32_status;
commit;
