# Integrarea Supabase

<a id="setari-consum-ai"></a>

## Setări și consum AI — 30.12.2026

**Stare:** migrarea `supabase/migrations/20261229120000_ai_settings_usage.sql`
este **aplicată** în baza comună Preview/Production (`xyovkxmtbvgcwavuyxxu`),
conform confirmării utilizatorului. Catalogul live nu a fost recitit la această
actualizare. Rollback-ul din `supabase/rollback/` șterge definitiv istoricul de
consum și tarifele; necesită export și aprobare separată.

| Tabel public | Rol |
|---|---|
| `ai_feature_settings` | Un rând pe funcție (`invoice_extraction`): activare, furnizor (numai `gemini`), model, instrucțiuni, revizie. |
| `ai_model_prices` | Tarife USD / 1M tokeni, doar adăugare; ultimul rând pe model este curent. |
| `ai_usage` | Un rând per cerere: utilizator, moment, funcție, furnizor, model, mediu, status, cod de eroare, tokeni, tarifele copiate și costul. `NULL` înseamnă necunoscut. |
| `ai_usage_imported` | Totaluri istorice externe, unice pe sursă, dată, mediu, furnizor și model. |

Nu se stochează imagini, date de factură, chei sau tokenuri de autorizare.
Tariful copiat în fiecare rând păstrează costul istoric după schimbarea tarifului.

| RPC | Executant | Rol |
|---|---|---|
| `ai_usage_start`, `ai_usage_finish` | `service_role` | Deschide și închide o singură dată înregistrarea. |
| `ai_admin_overview` | `authenticated`, verificare Admin | Setări, tarife, totaluri pe mediu, import și ultimele 100 de cereri. |
| `ai_admin_save_settings`, `ai_admin_add_price` | `authenticated`, verificare Admin | Salvare cu revizie (`PT409` la conflict) și tarif nou. |

Toate tabelele au RLS activ, fără politici și fără granturi directe pentru
`anon`, `authenticated` sau `service_role`; accesul este numai prin aceste
funcții `SECURITY DEFINER`.

**Istoric importat din Google AI Studio:** 29.12.2026, `preview`, `gemini` /
`gemini-3.1-flash-lite`, 7 cereri, 8117 tokeni de intrare, 2069 de ieșire, cost
estimat 0,00513275 USD (0,25 / 1,50 USD per 1M). Statusul și tokenii de gândire
nu sunt specificați de sursă. Nu există rânduri individuale corespondente.

**Confirmat live în Preview de utilizator:** totalul importat de 7 cereri,
raportul și configurația Admin, plus o cerere înregistrată automat pentru
utilizatorul `aza`: 1443 tokeni de intrare, 517 de ieșire, 0 de gândire, cost
estimat 0,00113625 USD.

**Backup validat înaintea migrării:**
`BACKUP_HUB_SUPABASE/xyovkxmtbvgcwavuyxxu/20261229T221437Z` (director extern,
ora UTC): `production.dump` 2.590.946 octeți și `roles.sql` 5.799 octeți, fără
parole; SHA-256 în `manifest.json`. Arhiva a fost listată (1764 intrări) și
decodată integral; numărul de rânduri din cele 56 de tabele `public` (14.012)
a coincis cu producția, fără tabele `ai_*`. **Restaurarea reală nu a fost
demonstrată.** Fișierele Storage nu sunt incluse.

## Diagnostic HUB v1 — 17.12.2026

**Stare:** migrarea `supabase/migrations/20261217130000_hub_diagnostic.sql` este aplicată în producție,
conform confirmării utilizatorului. Interfața Admin și raportarea din Deviz Final sunt confirmate
în producție printr-un incident `EPQ01` înregistrat și afișat în Admin. Recitirea catalogului live
nu a făcut parte din această actualizare documentară. Utilizare în aplicație: [Admin](02_MODULE.md#81-panou-admin-principal),
[acces](04_ROLURI_SI_ACCES.md), [integrare](06_DEPENDENTE_SI_INTEGRARI.md#diagnostic-hub--17122026).

### Tabelul `public.hub_diagnostic`

Un rând este un incident distinct într-o fereastră de 10 minute.

| Coloană | Rol |
|---|---|
| `id`, `created_at` | identificator și prima apariție (nu se modifică la deduplicare) |
| `last_seen_at` | ultima apariție; folosită de filtrele și cardurile din Admin |
| `expires_at` | `created_at + 30 zile` |
| `user_id`, `user_name` | utilizatorul autentificat; numele (`porecla`, altfel `email`) este rezolvat în DB |
| `modul`, `operatie`, `rezumat` | contextul incidentului (max. 60 / 120 / 300 caractere) |
| `severitate` | `low`, `medium` sau `high` (`CHECK`) |
| `detalii` | JSON curățat, numai chei permise |
| `fingerprint`, `bucket`, `aparitii` | deduplicare și contor de apariții |

`UNIQUE(fingerprint, bucket)` este baza deduplicării. Indexurile acoperă `last_seen_at`, `expires_at` și limita pe utilizator.

### RLS și RPC

- RLS este activ. `authenticated` are numai `SELECT`; nu există INSERT, UPDATE sau DELETE direct, iar `anon` și `service_role` nu au acces.
- Politica `hub_diagnostic_admin_select` citește rândurile cu `expires_at > now()` numai pentru profilul cu `auth_profiles.rol_id = 1`.
- Scrierea se face numai prin `public.hub_diag_report(p_modul, p_operatie, p_severitate, p_rezumat, p_detalii)`:
  `SECURITY DEFINER`, `search_path=''`, `EXECUTE` numai pentru `authenticated`.
  - Autorul vine din `auth.uid()`; clientul nu poate trimite `user_id` sau `user_name`.
  - Fără sesiune sau cu sesiune anonimă, apelul nu face nimic și nu dă eroare. O severitate invalidă dă `22023`.
  - Textele se trunchiază, iar tokenurile JWT și adresele de email se maschează.
  - `detalii` păstrează numai: `code`, `message`, `hint`, `status`, `durata_ms`, `prag_ms`, `requested`, `available`,
    `id`, `deviz_id`, `ep_import_id`, `ep_alocare_id`, `part_name`, `invoice_number`, ca text, număr sau boolean.
    Limitele sunt 64 de caractere pentru identificatori, 120 pentru `part_name`, 60 pentru `invoice_number` și 300 pentru restul.
  - Plafon anti-flood: cel mult 30 de rânduri noi pe minut și utilizator; peste plafon, evenimentul este ignorat.
- Funcțiile ajutătoare sunt în schema privată `hub_diag_internal`, fără acces pentru roluri API.

### Severitate

| Valoare DB | Etichetă în Admin | Utilizare |
|---|---|---|
| `low` | SCĂZUTĂ | erori de business așteptate (`EPQ01`, `23505`, `42501`, `22023`, `P0001`), validări locale, duplicate rezolvate, încărcare lentă 5–15 s |
| `medium` | MEDIE | eșecuri neașteptate de salvare sau încărcare, inclusiv fără cod, încărcare lentă ≥ 15 s |
| `high` | MARE | erori critice, clasele SQLSTATE `XX`, `53`, `58` |

Regulile de clasificare sunt în cod (`reportSaveDiagnostic` din `deviz_final.html`, `reportConstatariDiagnostic` din `constatari_v2.js`), nu în DB.

### Deduplicare

- Amprenta serverului este `md5` din utilizator, modul, operație, rezumat cu numerele mascate (`#`) și identificatorii din `detalii`
  (`id`, `deviz_id`, `ep_import_id`, `ep_alocare_id`, `part_name`, `invoice_number`). Cantități diferite pentru aceeași piesă
  se unesc; documente sau piese diferite rămân separate.
- `bucket` este o fereastră fixă de 10 minute (`date_bin`). La conflict, `ON CONFLICT (fingerprint, bucket) DO UPDATE` crește
  `aparitii`, actualizează `last_seen_at`, `rezumat` și `detalii` cu ultimele valori și păstrează severitatea cea mai mare;
  `created_at` rămâne cel inițial. Un incident care trece peste limita ferestrei produce două rânduri.
- Clientul adaugă o deduplicare locală de 60 s și cel mult 20 de evenimente trimise pe încărcare de pagină.

### Retenție

Fiecare rând expiră la 30 de zile: RLS ascunde rândurile expirate, iar migrarea programează jobul `pg_cron`
`hub-diagnostic-retention` (zilnic, `17 3 * * *`, `DELETE ... WHERE expires_at < now()`). Dacă `pg_cron` lipsește, migrarea
dă doar `NOTICE`. **NEEDS_REVIEW:** existența și rularea efectivă a jobului în producție nu au fost verificate live.

### Limite verificate

- Local: 28 de verificări SQL pe PostgreSQL (PGlite) cu stub-uri `auth`, fără `pg_cron`; teste UI în Chrome cu Supabase simulat.
- Producție, confirmat de utilizator: un incident `EPQ01` din Deviz Final a fost înregistrat și afișat în Admin.
- **NEEDS_REVIEW:** raportarea din Constatări v2 și evenimentele de încărcare lentă nu au fost confirmate în producție.


## Monitorizare baterii service — 09.12.2026

Contract verificat doar în citire în producție, în proiectul
`HUB_Service_Auto` (`xyovkxmtbvgcwavuyxxu`). Pentru dispozitiv, interfață
și recuperare, vezi [Monitorizare baterii service](25_MONITORIZARE_BATERII.md).

### Tabelul `public.bms_status`

| Coloană | Tip | Acceptă `NULL` | Implicit | Semnificație |
|---|---|---|---|---|
| `id` | `smallint` | Nu | — | ID logic, `1` sau `2` |
| `soc` | `numeric` | Da | — | Starea de încărcare (%) |
| `voltage` | `numeric` | Da | — | Tensiune (V) |
| `current` | `numeric` | Da | — | Curent semnat (A) |
| `power` | `numeric` | Da | — | Putere semnată (W) |
| `temperature` | `numeric` | Da | — | Temperatură (°C) |
| `remaining_capacity` | `numeric` | Da | — | Capacitate rămasă (Ah) |
| `cell_delta` | `numeric` | Da | — | Diferența tensiunilor celulelor (V) |
| `online` | `boolean` | Nu | `false` | Stare raportată de dispozitiv |
| `updated_at` | `timestamptz` | Da | — | Momentul atribuit de funcție la recepție |

Catalogul confirmă cheia primară `bms_status_pkey` pe `id`, constrângerea
`bms_status_id_check` pentru `id IN (1, 2)` și
`bms_status_soc_check` pentru `soc BETWEEN 0 AND 100`. Migrația
inițializează două rânduri permanente, cu ID-urile 1 și 2. Cele două
rânduri sunt actualizate prin upsert pe `id`, fără acumulare de istoric.

### RLS și granturi

- RLS este activ, fără `FORCE ROW LEVEL SECURITY`. Singura politică
  observată este `bms_status_read`, permisivă, `FOR SELECT TO authenticated
  USING (true)`. Rolul `authenticated` are numai grantul `SELECT` pe tabel.
  Catalogul nu arată granturi pentru `PUBLIC` sau `anon`.
- Migrația acordă explicit rolului `service_role` drepturile `SELECT`,
  `INSERT` și `UPDATE`. Catalogul live arată și `DELETE`, `TRUNCATE`,
  `REFERENCES` și `TRIGGER` pentru acest rol. Fluxul Edge folosește
  upsert. Diferența de granturi este o observație de catalog.
- Autorizarea citirii prin API cu o sesiune reală HUB rămâne
  **NEEDS_REVIEW**. Codul frontend folosește clientul de sesiune existent.

### Edge Function `bms-update`

La verificarea din 09.12.2026, funcția era `ACTIVE`, versiunea 2, cu
`verify_jwt=false` în metadatele de producție. Autentifică dispozitivul la fiecare `POST`
`/functions/v1/bms-update` cu headerul `x-bms-token`. Funcția cere ca
secretul de server `BMS_DEVICE_TOKEN` să aibă cel puțin 32 de caractere
și compară digesturile SHA-256 ale tokenurilor. Accesul de scriere la Data
API folosește variabilele de server `SUPABASE_URL` și
`SUPABASE_SERVICE_ROLE_KEY`.

Corpul este un tablou JSON cu exact două obiecte și ID-urile numerice
`1` și `2`. Fiecare obiect include `online` boolean. Pentru o baterie
online, funcția cere valori numerice finite pentru toate cele șapte
câmpuri de telemetrie și SOC în intervalul 0–100. Pentru o baterie offline
scrie `NULL` în câmpurile de telemetrie. Ambele rânduri primesc același
`updated_at` din ceasul funcției. Scrierea se face într-o singură cerere
PostgREST cu `on_conflict=id`, `resolution=merge-duplicates` și
`return=minimal`.

| Cod din handler | Condiție |
|---|---|
| `200` | Upsert reușit |
| `400` | JSON sau date invalide. Handlerul prinde și excepțiile din blocul de procesare și răspunde cu `invalid request`. |
| `401` | Tokenul din header lipsește sau nu corespunde |
| `405` | Metodă diferită de `POST` |
| `413` | Corpul citit ca text depășește limita `raw.length` de 4.096 |
| `502` | Data API a răspuns cu un status de eroare la upsert |
| `503` | Secretul dispozitivului lipsește, e prea scurt sau lipsesc variabilele Supabase de server |

### Surse de producție arhivate local

- [Migrația `20261209083924_create_bms_status.sql`](monitorizare_baterii/surse_productie/20261209083924_create_bms_status.sql)
  provine din instrucțiunea stocată în registrul `supabase_migrations.schema_migrations`.
- [`bms-update/index.ts`, versiunea 2](monitorizare_baterii/surse_productie/bms-update/index.ts)
  provine din exportul funcției active prin integrarea Supabase. Configurația
  gateway `verify_jwt=false` este confirmată separat de metadatele funcției.

Copiile păstrează textul exportat. Directorul de arhivă se află în
documentație, în afara directoarelor folosite de CLI pentru aplicarea
migrațiilor și publicarea funcțiilor.

### Bază verificată pentru rollback — 10.12.2026

Exportul read-only al funcției active din `HUB_Service_Auto` a arătat
versiunea **3**, cu `verify_jwt=false`. Fișierul exportat este identic
octet cu octet cu copia de mai sus, arhivată inițial ca versiunea 2.
SHA-256 al fișierului sursă este
`4485d9367f84827d24f3a020408ff9f3d890b2cb6cf16d1d5a35cb55737e2b6a`.
Înainte de migrare, catalogul read-only a confirmat prezența
`public.bms_status` și absența schemei și RPC-urilor de alertare.

### Starea alertelor Telegram

Migrația este înregistrată în producție ca `20261210181428`. Catalogul
live a confirmat cheia primară, constrângerile, cele șase rânduri
inițiale, RLS și granturile celor două RPC-uri.

[Migrația de alertare](../supabase/migrations/20261210181428_bms_telegram_alerts.sql)
definește `bms_alert_internal.alert_state`, cu șase rânduri și cheie primară
`(battery_id, threshold)`. Tabelul păstrează ultimul timestamp procesat,
SOC-ul care a declanșat o alertă în așteptare, confirmarea livrării și
identificatorul revendicării temporare cu expirare la 60 de secunde.
Schema și tabelul sunt inaccesibile rolurilor din Data API prin granturi
directe. Tabelul are RLS activ.

- `public.bms_claim_alerts(integer, numeric, timestamptz)` blochează
  rândurile bateriei cu `FOR UPDATE` în aceeași ordine, ignoră timestampurile
  mai vechi decât ultimul procesat și returnează numai pragurile revendicate
  de apelul curent.
- `public.bms_finish_alert(integer, integer, uuid, boolean)` confirmă sau
  eliberează revendicarea numai dacă identificatorul corespunde. Eșecul
  păstrează SOC-ul în așteptare.
- Ambele RPC-uri rulează cu `SECURITY DEFINER` și `search_path` gol.
  Dintre rolurile Data API, numai `service_role` are dreptul de execuție.

Pentru comportament, verificările de producție și pașii de revenire, vezi
[alertele Telegram](25_MONITORIZARE_BATERII.md#6-alerte-telegram).

### Diagnostic ESP32 — 18.12.2026

Aplicat în producție la 18.12.2026 (migrația
[`20261218184022_esp32_status.sql`](../supabase/migrations/20261218184022_esp32_status.sql);
versiunea înregistrată în producție este `20261218184022`, numele `esp32_status`). Comportament: [25_MONITORIZARE_BATERII.md](25_MONITORIZARE_BATERII.md#7-diagnostic-esp32).

`public.esp32_status` păstrează un singur rând (`id = 1`), fără istoric:
`temperature` (numeric, °C), `rssi` (smallint, dBm), `uptime_seconds`
(bigint), `ip` (text), `updated_at` (`timestamptz NOT NULL DEFAULT now()`,
setat de funcție). Toate valorile de diagnostic acceptă `NULL`. RLS activ;
politica `esp32_status_read` permite `SELECT` rolului `authenticated`, ca la
`bms_status`; `service_role` are `SELECT/INSERT/UPDATE`; `anon` nu are acces.

**Drift producție ↔ sursă locală, constatat read-only la 18.12.2026.**
`bms-update` v7 din producție conține alerte pentru generator și mai multe
chat-uri Telegram, absente din sursa locală anterioară. Copia v7 este arhivată
în [`bms-update-v7`](monitorizare_baterii/surse_productie/bms-update-v7/index.ts)
(text exportat din platformă; SHA-256 al pachetului platformei
`c1aaabead06ad92122a49701d6a03ad574ababb30ed21bda86237b6d09a9058b`, neegal
cu al fișierului sursă). Sursa locală `supabase/functions/bms-update` este
acum v7 + diagnostic ESP32. Migrațiile `20261211070347_bms_monitor_read` și
`20261211121733_bms_generator_daily_alerts` există în producție
(`public.bms_monitor_read()`, `bms_claim_generator`, `bms_finish_generator`,
`bms_alert_internal.generator_daily`) dar **nu au fișier în repo**:
**NEEDS_REVIEW**. `bms_monitor_read()` este `SECURITY DEFINER` cu `EXECUTE`
pentru `anon` și nu este folosită de frontendul local — de verificat dacă
expunerea anonimă este intenționată.

### System Log

La inspecția read-only din 29.12.2026, `bms-update` v9 avea
`verify_jwt=false` și sursa identică cu fișierul local de la `ce08733`
(SHA-256 al sursei `13c7cef6a756b25022d37270b7af64b0ffd5080d668809e4b7bd38c4efd8d6cb`).
Producția avea `pg_cron` 1.6.4 și politicile SELECT pentru sesiunile
`authenticated` pe `bms_status` și `esp32_status`.

Tot la 29.12.2026, a fost aplicată [migrația System Log](../supabase/migrations/20261229091105_bms_system_log.sql).
Supabase a înregistrat conținutul fișierului `20261229091105_bms_system_log.sql`
sub numele `bms_system_log`, cu versiunea `20261229102055` în istoricul de
producție. Tratează migrația ca deja aplicată la pregătirea unui transfer
ulterior. Au fost verificate tabelele, politicile RLS, granturile RPC și
starea activă a jobului `hub-bms-log-retention`. A fost publicată numai
funcția `bms-update` v10, cu `verify_jwt=false`. Sursa publicată a
coincis cu cea locală. Două transmisii cu firmware-ul anterior au
returnat HTTP 200, iar telemetria, diagnosticul ESP32, starea alertelor
SOC și citirea RPC pentru monitorul Windows au funcționat în acea
fereastră.

- `public.bms_log_events` reține BMS-ul, timpul original în secunde,
  codul brut și `first_observed_at` din ceasul PostgreSQL. Fereastra
  este de 168 de ore de la prima observare, indiferent cât timp a trecut
  pe ceasul BMS. RLS exclude imediat datele expirate. Jobul
  `hub-bms-log-retention` șterge rândurile eligibile la minutul 17 al
  fiecărei ore.
- `public.bms_log_sync` păstrează ultimul contor raportat și
  `last_synced_at` per BMS, după un import valid, inclusiv când jurnalul
  este gol sau conține doar duplicate.
- `bms_log_internal.seen` păstrează durabil o amprentă SHA-256 per
  BMS și pereche timp–cod, fără descriere, timestamp de observare sau
  metadate de sincronizare. Registrul crește cu numărul de perechi noi
  și previne reapariția lor după ce cron șterge rândurile de eveniment.
  Nu se folosește poziția în cadru sau o ordine presupusă a timpului
  BMS. Citirile cu timestampuri mai mici după o resetare pot introduce
  perechi noi. Perechile identice rămân ambigue și sunt deduplicate.
- `public.bms_import_logbook(integer, bigint, jsonb)` validează și
  importă atomic un lot, cu acces `service_role`. Sincronizarea pe BMS
  se serializează prin upsert pe rândul bateriei, iar cheia unică a
  amprentelor protejează împotriva importurilor repetate.
- `public.bms_read_logbook(integer, integer)` întoarce
  `last_synced_at`, `events` și `has_more`. Fiecare pagină are până la
  100 de evenimente în ordinea inversă a importului. `occurrences`
  numără aparițiile distincte ale codului în întreaga fereastră.
  RPC-ul rulează cu drepturile apelantului. Jurnalul se citește cu
  sesiunea `authenticated` existentă. Rolul `anon` nu are granturi
  pe tabele sau RPC-uri.

Același `POST /functions/v1/bms-update` și același header
`x-bms-token` acceptă o cerere separată de jurnal, cu limita de 4.096
de caractere a handlerului. Formatul este
`{"logbooks":[{"id":1,"reported_count":7418,"entries":[[14868494,100]]}]}`.
Pot fi prezente unul sau ambele ID-uri, fiecare o singură dată. Un cadru
are maximum 50 de perechi `[secunde_BMS, cod]`. O baterie fără răspuns
lipsește din corp. Un jurnal confirmat gol trimite
`"reported_count":0,"entries":[]`. Răspunsul conține ID-urile confirmate
în `synced` și are HTTP 200 când au reușit toate loturile sau 502 la
eșecul unui lot de import. Forma originală de telemetrie, diagnosticul și
alertele continuă pe ramura existentă. Remedierea timeoutului ESP32,
rezultatele celor două cicluri de producție după OTA și procedura de
revenire sunt în [Monitorizare baterii service](25_MONITORIZARE_BATERII.md#8-system-log).

## Solicitări Dezmembrări

[Migrarea registrului](../supabase/migrations/20261204213328_dezmembrari_solicitari.sql)
definește următoarele obiecte în `public`.

| Tabel | Date și relații |
|---|---|
| `dezmembrari_solicitari` | Datele vehiculului, observații, status, autor, responsabil, primul coleg care a văzut solicitarea și marcajele temporale ale etapelor. Actorii au FK către `auth_profiles`. |
| `dezmembrari_solicitari_piese` | FK `solicitare_id`, denumire, poziție unică în solicitare, status, observații și autorul/data ultimei actualizări. |
| `dezmembrari_solicitari_istoric` | FK către solicitare și actor, acțiune, dată și detalii JSON. Pentru `part_updated`, FK-ul compus validează că piesa aparține solicitării. |

RLS este activat în migrare pe toate cele trei tabele. Clienții autentificați
au doar `SELECT` direct, filtrat prin
`private.has_hub_permission('dezmembrari_solicitari')`.
RPC-urile publice `SECURITY INVOKER` sunt acordate rolului `authenticated`
și apelează `private.dezmembrari_solicitari_write` (`SECURITY DEFINER`),
care verifică `auth.uid()` și permisiunea. Scrierea și istoricul sunt atomice.
La actualizare, blocarea rândului solicitării serializează operațiile concurente.
Actorul și timpul sunt stabilite pe server.

| RPC | Operație |
|---|---|
| `dezmembrari_solicitari_create` | Inserează dosarul și piesele ordonate și consemnează `created`. |
| `dezmembrari_solicitari_open` | Consemnează `first_viewed` o singură dată pe dosar. |
| `dezmembrari_solicitari_claim` | Alocă un singur responsabil și consemnează `claimed`. |
| `dezmembrari_solicitari_update_part` | Actualizează statusul și/sau observația unei piese din dosar și consemnează modificarea în `part_updated`. |
| `dezmembrari_solicitari_check` | Încheie căutarea și consemnează `checked`. |
| `dezmembrari_solicitari_close` | Finalizează dosarul verificat și consemnează `closed`. |
| `dezmembrari_solicitari_reopen` | Readuce dosarul finalizat în `searching`, golește `checked_at` și `closed_at`, păstrează valorile anterioare în detaliile evenimentului `reopened` și consemnează actorul și momentul. |

**07.12.2026, Supabase Production.** Migrarea
[`20261207191419_dezmembrari_solicitari_office_workflow.sql`](../supabase/migrations/20261207191419_dezmembrari_solicitari_office_workflow.sql)
este înregistrată sub versiunea `20261207191419`. Verificarea read-only a
confirmat echivalența SQL-ului înregistrat cu fișierul local, prezența RPC-ului
de redeschidere și existența celor 4 solicitări, 4 piese și 25 de evenimente
raportate după aplicare. Migrarea extinde lista de acțiuni din cronologie și
actualizează [autorizarea RPC](04_ROLURI_SI_ACCES.md#acces-la-solicitări-dezmembrări).
Condiția de status pentru redeschidere se verifică după blocarea rândului.

Migrarea adaugă cele trei tabele în publicația `supabase_realtime`.
Pagina ascultă `postgres_changes` pentru toate trei și recitește lista și
cronologia selectată sub RLS. La reconectare recitește din nou, iar la eroare
oferă și reîncărcare manuală. Dashboardul urmărește tabela de solicitări și
recitește contoarele de stare. Vezi [stadiul validării](08_RECOMANDARI.md#todo--validări-solicitări-dezmembrări-push-și-autentificare).

## Date și RPC pentru HUB Web Push

Contractul rezultă din [migrarea inițială](../supabase/migrations/20261205085448_hub_web_push.sql)
și [extinderea pentru evenimente și remindere](../supabase/migrations/20261205102632_hub_web_push_request_events.sql).

| Obiect | Rol |
|---|---|
| `public.hub_push_subscriptions` | Endpoint unic, utilizator Auth, origine, mediu, chei de abonament și preferințe. RLS activ, operații directe rezervate rolului de serviciu. |
| `hub_push_internal.hub_push_dispatch_settings` | Setări globale într-un singur rând, cu revizie și moment de aplicare. |
| `hub_push_internal.hub_push_queued_events` | Eveniment din istoric, prag, tip, origine și revizia setărilor. |
| `hub_push_internal.hub_push_deliveries` | Revendicări de expediere, unice pe eveniment, prag și hash-ul endpointului. |
| `hub_push_internal.hub_push_request_origins` | Originea creării și ID-ul evenimentului `created` pentru fiecare dosar eligibil pentru remindere. |

`hub_push_save_subscription` scrie abonamentul fără a transfera endpointul
între conturi sau origini. `hub_push_claim_created` și `hub_push_claim_event`
revendică loturi eligibile pentru dispatcher, iar
`hub_push_reminder_sendable` reverifică reminderul înainte de expediere.
Aceste RPC-uri sunt rezervate rolului de serviciu.
`hub_push_admin_event_settings` validează rolul Admin în baza de date și
verifică revizia la salvare. `hub_push_admin_settings` păstrează contractul
anterior pentru setările de bază.

Verificarea pre-merge read-only în Supabase Production a găsit în
registrul de migrări cele patru versiuni pentru prototipul Push,
Solicitări Dezmembrări, HUB Push și extinderea cu evenimente și remindere.
A confirmat publicarea celor trei tabele în `supabase_realtime` și existența
jobului activ `hub-push-unclaimed-reminders`. Pentru rutarea mesajelor și izolarea mediilor, vezi
[HUB Web Push](06_DEPENDENTE_SI_INTEGRARI.md#hub-web-push).

## Constatări, Repartizări, Atelier Rapid și Echipe — 24.11.2026, APLICAT ÎN PRODUCȚIE ȘI VERIFICAT LIVE

**Statut producție: APPLIED și VERIFICAT LIVE** pe proiectul Supabase de producție `xyovkxmtbvgcwavuyxxu`.
Pachetul de migrări pentru modulul Constatări, repartizările structurate, pagina mobilă Atelier Rapid și asocierea conturilor în Admin → Echipe & Departamente este aplicat și verificat funcțional în producție cu utilizatori reali autentificați:
- `CSN TEST` (`test_mecanic@csngarage.ro`) citește și actualizează mașina repartizată în Mecanică;
- Schimbările de status la nivel de departament persistă în baza de date;
- Timestamp-ul `finalizat_la` este setat automat de trigger la trecerea în `Finalizat` și este curățat (`NULL`) la redeschidere;
- Protecția mașinilor închise/globale (status `Finalizat` sau `Arhivat` în `constatari`) rămâne activă și blochează modificările;
- `Brinzeiu Cosmin` (`cosminjst19@gmail.com`) este asociat la două departamente (Vopsitorie și Tinichigerie/Pregatire);
- Același vehicul apare o singură dată în lista Atelier Rapid, cu două secțiuni de departament accesibile prin selectorul segmentat;
- Datele salvate pentru Vopsitorie și Pregătire sunt complet independente și apar în taburile corespunzătoare din Constatări.

Această actualizare documentară nu a executat SQL și nu a aplicat migrări pe Supabase în timpul sarcinii curente.

### 1. Fișiere de migrare aplicate

- [`20261124120000_add_constatare_finala.sql`](../supabase/migrations/20261124120000_add_constatare_finala.sql):
  - Adaugă coloana `public.constatari.constatare_finala` (`text`), destinată constatării finale redactate de birou pentru fișa tehnică;
  - Acordă `GRANT SELECT (constatare_finala), UPDATE (constatare_finala) ON TABLE public.constatari TO authenticated`.
- [`20261124122744_constatari_repartizari_write_access.sql`](../supabase/migrations/20261124122744_constatari_repartizari_write_access.sql):
  - Acordă `GRANT INSERT (constatare_id, service_personal_id, activ, repartizat_la, repartizat_de)` și `UPDATE (activ, retras_la, repartizat_la, repartizat_de) ON TABLE public.constatari_repartizari TO authenticated`;
  - Politici RLS noi `hub_const_4_insert` și `hub_const_4_update`: permit inserarea și actualizarea repartizărilor utilizatorilor cu rol Admin (`rol_id = 1`) sau permisiunea `constatari`;
  - **Fără DELETE:** repartizările retrase se marchează logic prin `activ = false` și `retras_la = now()`, fără ștergere fizică din tabelă.
- [`20261124122932_fix_service_personal_user_links.sql`](../supabase/migrations/20261124122932_fix_service_personal_user_links.sql):
  - Resetare tranzacțională a legăturilor eronate: setează `service_personal.user_id = NULL` pe toate rândurile, apoi asociază punctual doar conturile reale de test confirmate (id 20 „CSN TEST” / Mecanica la `test_mecanic@csngarage.ro` și id 12 „Brinzeiu Cosmin” / Vopsitorie la `cosminjst19@gmail.com`).
- [`20261124124129_grant_constatare_finala_insert.sql`](../supabase/migrations/20261124124129_grant_constatare_finala_insert.sql):
  - Acordă `GRANT INSERT (constatare_finala) ON TABLE public.constatari TO authenticated`, necesar la crearea unei fișe noi cu text final direct din formular.
- [`20261124130932_atelier_rapid_read_policies.sql`](../supabase/migrations/20261124130932_atelier_rapid_read_policies.sql):
  - Politici RLS de citire dedicate pentru utilizatorii cu permisiunea `atelier_rapid`:
    - `hub_atelier_read` pe `public.service_personal`: rândurile active legate de utilizatorul logat (`user_id = auth.uid()` și `activ = true`);
    - `hub_atelier_read` pe `public.constatari_repartizari`: repartizările active (`activ = true`, `retras_la IS NULL`) ale utilizatorului;
    - `hub_atelier_read` pe `public.constatari`: mașinile legate printr-o repartizare activă proprie;
    - `hub_atelier_read` pe `public.constatari_departamente`: departamentele mașinilor repartizate activ utilizatorului.
- [`20261124132400_atelier_rapid_write_policies.sql`](../supabase/migrations/20261124132400_atelier_rapid_write_policies.sql):
  - Acordă `GRANT INSERT (constatare_id, departament, constatari, piese_materiale, lucrari_efectuate, status, updated_at, actualizat_de)` și `UPDATE (constatari, piese_materiale, lucrari_efectuate, status, updated_at, actualizat_de) ON TABLE public.constatari_departamente TO authenticated`;
  - **Fără drept DELETE:** niciun utilizator nu primește DELETE pe departamente;
  - Politici RLS `hub_atelier_insert` și `hub_atelier_update`: permit scrierea numai dacă apelantul are permisiunea `atelier_rapid`, mașina nu este închisă (`status NOT IN ('Finalizat', 'Arhivat')`), și utilizatorul are o repartizare activă exact pe acel departament al acelei constatări;
  - Trigger și funcție de gardă `atelier_dept_write_guard()` pe `public.constatari_departamente` (trigger `trg_atelier_dept_write_guard` BEFORE INSERT OR UPDATE):
    - pentru scriitori non-Admin / fără permisiunea `constatari`:
      - impune `actualizat_de = auth.uid()`;
      - interzice setarea sau modificarea câmpului `elemente_lucrate`;
      - interzice modificarea `constatare_id` și `departament` la UPDATE;
      - gestionează exclusiv coloana `finalizat_la`: la trecerea în status `Finalizat` setează `now()`, dacă rândul era deja Finalizat păstrează vechiul `finalizat_la`, iar dacă statusul devine diferit de Finalizat resetează la `NULL` (valoarea din payload-ul clientului este ignorată).
- [`20261124142737_service_personal_user_link_admin.sql`](../supabase/migrations/20261124142737_service_personal_user_link_admin.sql):
  - Acordă `GRANT UPDATE (user_id) ON TABLE public.service_personal TO authenticated` (sub politica existentă `hub_personal_update`, care cere Admin sau `admin_echipe`);
  - Înlocuiește politica de inserare: `hub_personal_insert_unlinked` permite INSERT numai pentru Admin / `admin_echipe` și forțează `user_id IS NULL` la creare (persoanele se creează fără cont asociat);
  - **Fără DELETE și fără UNIQUE pe user_id:** tabela nu primește DELETE, iar `user_id` nu are constrângere UNIQUE în DB (același cont poate fi asociat la multiple departamente ale aceluiași angajat; unicitatea pe persoană este validată de interfața Admin).

- [`20261124150000_handle_new_user_email_search_path.sql`](../supabase/migrations/20261124150000_handle_new_user_email_search_path.sql) (documentat după aplicare manuală pe producție, 24.11.2026; neaplicat din repository):
  - `handle_new_user()` (`SECURITY DEFINER`, `SET search_path TO ''`) inserează în `auth_profiles` `id`, `email = NEW.email`, `nume/prenume/telefon = ''` și `rol_id = 3`;
  - backfill idempotent al emailurilor lipsă din `auth.users`; nu modifică granturile `EXECUTE`, RLS sau roluri.

### 2. Politici RLS și restricții pe operații
- **Atelier Rapid:** SELECT (`hub_atelier_read`), INSERT (`hub_atelier_insert`) și UPDATE (`hub_atelier_update`) sunt strict izolate pe mașinile deschise și repartizate activ; nu se acordă DELETE;
- **Asociere conturi personal:** legarea conturilor este permisă doar prin UPDATE de către administratori; inserarea forțează `user_id = NULL` prin `hub_personal_insert_unlinked`;
- **Nicio permisiune DELETE:** niciuna dintre migrările aplicate nu acordă DELETE pentru `authenticated` pe `constatari`, `constatari_repartizari`, `constatari_departamente` sau `service_personal`.

- **Relație birou / mecanic:** constatările mecanicului rămân în `constatari_departamente.constatari`; biroul le importă manual la cerere, le reformulează și le salvează în `constatari.constatare_finala`. Modificările ulterioare făcute de mecanic nu suprascriu textul final al biroului.
- **Recomandări:** coloana `constatari.observatii` este utilizată drept „Recomandări pentru client”.
- **Verificare:** modificarea de schemă, granturile și fluxul au fost verificate manual în browser live. Detaliile de modul și modurile de tipărire sunt în [02_MODULE.md](02_MODULE.md#41-constatare-v2) și [05_FLUXURI_PRINCIPALE.md](05_FLUXURI_PRINCIPALE.md#3-client-și-vehicul--constatare).

## EP: asociere DF fără import — 17.11.2026, APLICAT ÎN PRODUCȚIE

**Statut producție: APPLIED.** Migrarea
[`20261117085755_ep_associate_df_without_import.sql`](../supabase/migrations/20261117085755_ep_associate_df_without_import.sql)
este aplicată cu succes în HUB `xyovkxmtbvgcwavuyxxu`, conform confirmării
utilizatorului. Nu se reaplică. Gărzile MD5 din fișier descriu contractele
inspectate read-only înainte de aplicare. Această actualizare documentară
nu execută SQL și nu face o nouă verificare a producției.

**Date și trasabilitate:** `public.ep_asocieri_df` păstrează `id` UUID,
`alocare_id` → `ep_alocari.id`, `df_id` → `deviz_final_header.id_deviz_final`,
`cantitate` întreagă pozitivă și `nr_inmatriculare_original`.
`UNIQUE(df_id, alocare_id)` interzice o a doua asociere a aceleiași surse la
același DF; părți din cantitate pot merge la DF-uri diferite. FK-urile folosesc
RESTRICT. `created_by` referă `auth_profiles.id` și vine din utilizatorul HUB
verificat server-side; `created_at` este timestamp server (`clock_timestamp()`).
`load_registry` livrează separat `associations`; frontendul rezolvă porecla
autorului salvat și afișează timestamp-ul în ora locală, fără a folosi sesiunea
curentă drept autor al unei operații vechi.

**RPC-uri publice:**

- `ep_list_association_dfs(p_allocation_ids uuid[])`: citire a DF-urilor
  compatibile cu toate alocările cerute și cu disponibil pozitiv. Identitatea
  refolosește resolverul DF; alocările fără `vehicle_id` folosesc fallback-ul
  existent prin număr normalizat. Lista nu rezervă cantități.
- `ep_associate_df(p_request uuid, p jsonb)`: payload cu `df_id`,
  `expected_df_revision` și `items[{id, alocare_id, cantitate, expected_revision}]`.
  Ultima revizie este cea a facturii sursă. Salvează lotul atomic prin
  `begin_request`/`finish_request`, cu auditul actorului și stările before/after.
  Retry-ul păstrează același UUID și payload. Nu apelează salvarea financiară DF.

Ambele RPC-uri cer `require_access()` + `require_df()` (permisiunile EP și DF
sau Admin), cu wrapper public invoker și implementare privată definer.
Tabela are RLS pentru citirea EP; clientului nu i se acordă DML direct.

**Disponibil per alocare:** cantitate alocată − retururi − transferuri active
în magazie − importuri DF − asocieri DF. Transferurile anulate nu se scad.
`capacity` este sursa comună pentru eligibilitatea importului, returului,
magaziei și asocierii. Scrierea revalidează mașina, istoricul protejat,
reviziile, sursele duplicate și cantitatea sub blocarea comună EP/DF
`pg_advisory_xact_lock(19520,7001)`, apoi apelează `validate_line`.
Cantitatea asociată nu mai poate fi importată, returnată sau trimisă în magazie;
restul liber rămâne utilizabil. `save_allocations`/`release_quantity` protejează
sursa asociată împotriva corectării/resetării, iar triggerul
`ep_associated_df_identity` păstrează identitatea mașinii DF.

**Probe și limite:** [ep_df_association_contract.py](../tests/ep_df_association_contract.py)
are 44 verificări anterioare de contract static și expresii SELECT pe PostgreSQL
temporar cu date sintetice; nu instalează funcțiile și nu execută migrarea.
Regulile funcționale, probele Chrome și rezultatul real confirmat sunt în
[secțiunea EP](evidenta_piese/PLAN_EVIDENTA_PIESE.md#asociere-cu-df-fără-import--stare-la-17112026).
**NEEDS_REVIEW:** curse între sesiuni independente (asociere/import/retur/magazie),
replay după răspuns pierdut și autorizarea efectivă pentru combinațiile de roluri
cu sesiuni reale. Cazul real confirmat nu dovedește aceste scenarii; probele
locale nu au fost rerulate în această intervenție documentară.

## Bază VIN — eliminat la 12.11.2026

`public.baza_vin` și datele sale au fost șterse din Supabase producție
(`xyovkxmtbvgcwavuyxxu`) la **12.11.2026**, conform confirmării utilizatorului.
Tabela nu mai face parte din schema utilizată de aplicație; pagina și intrările
din Index/Admin au fost eliminate. Actualizarea este exclusiv documentară,
fără acces nou la Supabase sau execuție SQL.

[Scriptul de retragere](../supabase/migrations/20261112152345_remove_unused_baza_vin.sql)
este păstrat ca referință. Mențiunea „NEAPLICAT” din antetul său descrie momentul
pregătirii, nu starea actuală a tabelei; fișierul SQL nu a fost modificat aici.
**NEEDS_REVIEW:** înregistrarea acestei versiuni în istoricul migrărilor nu a fost
confirmată; ștergerea tabelei nu dovedește metoda folosită. Referințele din
cataloagele datate 12/21.10 de mai jos sunt exclusiv dovezi ale auditurilor anterioare.

## EP: istoric HUB — 12.11.2026, APLICAT ÎN PRODUCȚIE

**Verificat live, exclusiv read-only:** HUB `xyovkxmtbvgcwavuyxxu`, PostgreSQL
17.6. `ep_facturi`, `ep_alocari`, `ep_retururi` și `ep_transferuri_magazie` au
`created_by` și `created_at`; transferurile au și `anulat_de`/`anulat_at`.
`ep_factura_linii` nu are metadate proprii de creare. Loader-ul livrează deja
metadatele existente ale acestor înregistrări. `auth_profiles` conține
`nume`, `prenume`, `porecla`; rolul `authenticated` are SELECT, iar politica de
citire existentă permite rezolvarea profilurilor. Frontendul citește numai
profilurile referite, în loturi de maximum 100 UUID-uri, fără alte drepturi.

La preflight-ul anterior aplicării, importurile din `deviz_final_linii` aveau
`ep_snapshot.imported_at`, dar loader-ul nu livra autorul. Creatorul antetului DF nu dovedește
autorul unui import ulterior. `audit_logs` înregistrează `save_df`, cu UUID-ul
actorului și stările `before`/`after`. Accesul direct la audit rămâne restricționat;
frontendul nu îl interoghează și nu primește descrierile auditului.

[Migrarea aplicată](../supabase/migrations/20261112141250_ep_history_import_author.sql)
adaugă numai `imports[].created_by` în rezultatul `ep_private.load_registry()`:

- selectează unicul audit `save_df` din modulul EP, entitatea și DF-ul corect,
  care introduce `ep_import_id` în `after`, absent în `before`, cu același
  `ep_snapshot.imported_at`; resalvările nu înlocuiesc autorul inițial;
- audit absent, ambiguu, invalid sau fără UUID → `NULL`; fără completare din
  sesiunea curentă sau din creatorul antetului;
- păstrează poarta `require_access()`, wrapper-ul public invoker și implementarea
  privată definer, owner-ul `postgres`, ACL, `search_path`, cheile existente ale
  snapshot-ului și toate RPC-urile de scriere. Garda MD5 cere definiția inspectată
  a loader-ului (`5196ccef2adcdfeca8451f5e4ddce2b7`); un contract diferit cere review;
- fără DML, backfill, tabele/coloane noi, RLS sau granturi. Rollback-ul restaurează
  definiția anterioară a loader-ului din `03_IMPORT_DF_EP.sql`; frontendul tolerează
  lipsa câmpului nou.

**Stare producție:** versiunea `20261112141250` este aplicată cu succes în Supabase
producție, conform confirmării utilizatorului. Fișierul local a fost redenumit
pentru a corespunde versiunii aplicate; SQL-ul executabil este păstrat exact.
Această actualizare nu a executat SQL, nu a reaplicat migrarea și nu a accesat Supabase.

SELECT-ul de rezolvare, rulat anterior separat read-only în producție, găsește un autor
cu audit unic pentru **9 din 10 importuri active** la 12.11.2026; pentru celălalt
rezultatul este neutru. Această citire nu certifică afișarea în browser sau
aplicarea migrației. Catalogul actual conține și `release_quantity`,
`anulat_de`/`anulat_at`, spre deosebire de stadiul „neaplicat” consemnat la
06.11 mai jos; aceasta este o constatare nouă de catalog, nu o confirmare a
execuției unei versiuni de migrare sau a acceptanței funcționale.

**Probe locale:** [ep_history_db.py](../tests/ep_history_db.py), **9 PASS** pentru
SELECT-ul extras din migrare, pe PostgreSQL 16.2 cu audit sintetic. Acoperă
introducere, resalvare de alt actor, asociere greșită, JSON invalid, audit lipsă,
duplicat și UUID lipsă. Testul nu execută migrarea și nu instalează loader-ul
modificat. Regresii RPC existente: **79 PASS** eliberări/facturi și **51 PASS** DF.
Reluare: `python3 tests/ep_history_db.py`, cu `pgserver` și `psycopg2` disponibile.
Comportamentul UI și probele Chrome sunt în [02 — modul EP](02_MODULE.md#63-evidență-facturi--piese--frontend-transferat-backend-instalat).

**NEEDS_REVIEW:** verificarea funcțională a loader-ului cu sesiuni reale EP/DF și
starea publicării frontendului; acestea nu sunt certificate de confirmarea aplicării SQL.

## EP/DF: preț de vânzare editabil — 07.11.2026, APLICAT ÎN PRODUCȚIE

[Migrarea aplicată](../supabase/migrations/20261107145959_ep_df_editable_selling_price.sql)
modifică punctual `ep_private.save_df` și `ep_private.save_df_base`, fără DML,
backfill, coloane sau drepturi noi. Migrările aplicate anterior rămân nemodificate.

- `save_df` acceptă un `pret_unitar` finit și nenegativ pentru importul EP.
  Dacă lipsește într-un payload vechi, păstrează prețul DF existent sau prețul
  sursă la primul import. Snapshot-ul este construit din DB pentru import nou
  și preluat din linia salvată pentru editare; snapshot-ul clientului este ignorat.
- Prețul final rămâne în `deviz_final_linii.pret_unitar`; `ep_snapshot.unit_price`,
  `purchase_net`, `vat`, `multiplier` și identificatorii sursei rămân originale.
  Răspunsul și auditul before/after păstrează prețul final separat de snapshot.
- `save_df_base` păstrează calculul istoric EP (net și TVA rotunjite separat)
  când prețul este egal cu `ep_snapshot.unit_price` și snapshot-ul nu are
  `manual_df_price_preserved: true`. Prețurile legacy cu acest marcaj folosesc
  formula DF chiar dacă sunt egale cu `snapshot.unit_price`. Pentru un preț personalizat
  folosește calculul DF existent, `cantitate × pret_unitar`, cu discount selectiv;
  antetul păstrează precizia după discount, iar linia este rotunjită la doi zecimali.
- Owner-ul, ACL-urile, `search_path`, lock-ul comun EP/DF, reviziile, UUID-ul
  idempotent, verificările mașinii, sursei, cantității și drepturilor sunt păstrate.
  Schimbarea numai a prețului DF nu consumă cantitate suplimentară și nu schimbă
  revizia facturii. Înlocuirile cer exact o potrivire a fiecărui bloc de cod;
  un contract diferit oprește tranzacția pentru review.
- Migrarea nu recalculează niciun document salvat, inclusiv DF-244. Revenirea
  ulterioară la validarea veche ar respinge personalizările noi; nu se înlocuiesc
  prețurile salvate cu prețul sursă pentru a obține un rollback tehnic.

**Corecție legacy — 07.11.2026:** citirea read-only din producție confirmă
DF-244, linia **12170 / MP59079**: preț salvat **535**, discount **10%**, total
**481,50**; snapshot-ul are `unit_price=535` și `manual_df_price_preserved=true`,
iar sursa calculată este **477,968634**. Egalitatea prețurilor nu indică aici
un import obișnuit. Vechea ramură a candidatului ar fi produs **430,17** la
resalvare. Aceeași excludere legacy este folosită de helperul frontend `amount`.
Calea `loadDeviz` restaurează `row.pret_unitar`; `decorate` și `applySaved`
păstrează prioritatea prețului salvat față de snapshot.

**Verificat local:** [51 probe SQL](../tests/ep_df_price_db.py) pe PostgreSQL 16.2
cu Auth/mașină/surse sintetice și vectorii financiari citiți read-only:
DF-244 și cele cinci importuri DF-245 (**12186–12190**) sunt redeschise și
resalvate de două ori fără modificarea prețurilor, discounturilor, totalurilor,
snapshot-urilor sau ID-urilor importate. Antetele păstrează totalul pieselor
**1634**, respectiv **944,253**; restul pieselor este reprezentat printr-un
rând rezidual sintetic, nu prin copierea celorlalte linii de producție.
Proba fără garda legacy eșuează la 430,17, confirmând detectarea regresiei.
Sunt păstrate verificările de audit, permisiuni, retry și concurență.
Regresiile SQL existente: **79 PASS**.
Comportamentul frontend și probele Chrome sunt în
[stadiul EP](evidenta_piese/PLAN_EVIDENTA_PIESE.md#înmatriculare-implicită-preț-df-editabil-și-zero-clar--candidat-local-07112026).

**Stare producție:** versiunea `20261107145959` este deja aplicată în Supabase
producție, conform confirmării utilizatorului. Numele fișierului local a fost
aliniat la versiunea aplicată; această actualizare nu a executat SQL și nu a
reaplicat migrarea. Corecția legacy descrisă mai sus a folosit numai citiri.

**NEEDS_REVIEW:** acceptanța funcțională cu sesiuni reale și starea publicării
frontendului nu au fost reverificate în această actualizare documentară.

## Candidat local EP: eliberarea cantităților — 06.11.2026, NEAPLICAT

[Migrarea minimă](../supabase/migrations/20261106122125_ep_release_operations.sql)
este pregătită pentru review; **nu a fost aplicată în producție**. Schema și
funcțiile instalate au fost inspectate live numai prin SELECT-uri de catalog.
Cele șapte contracte consumate de migrare sunt protejate prin amprente MD5;
divergența față de catalogul inspectat oprește tranzacția înaintea DDL.

- `ep_alocari.cantitate` poate ajunge la zero numai cu istoric de eliberare;
  noul `cantitate_eliberata` numără bucățile eliberate. Rândul, ID-ul și sursa
  auto se păstrează până la eliminarea explicită a liniei/facturii, când istoricul
  se arhivează în audit. Scrierile normale cer în continuare cantități pozitive;
  alocările cu istoric de eliberare nu pot fi rescrise prin `save_allocations`.
- `ep_transferuri_magazie.anulat_at` și `anulat_de` marchează anularea fără a
  modifica sau șterge cantitatea originală, sursa, data ori notele trimiterii.
- Noul RPC `ep_release_quantity(p_request uuid,p jsonb)` acceptă `kind` =
  `allocation` sau `warehouse`, `id` și `expected_revision`. Wrapper public
  invoker, implementare privată definer cu `search_path` gol și verificarea EP
  existentă; EXECUTE numai pentru `authenticated`, fără DML direct nou sau politici
  RLS noi. Actorul se stabilește prin `auth.uid()`, nu din payload.
- `capacity` exclude transferurile anulate, păstrând retururile și consumul DF.
  Resetarea duce cantitatea activă a alocării la zero numai fără DF, retur ori
  transfer activ. La anularea unei trimiteri din alocare, cantitatea alocării
  se reduce exact cu cantitatea trimiterii: disponibilul nealocat crește cu
  aceeași valoare, iar restul liber/consumat din alocare rămâne acoperit.
- `validate_line` se execută înainte și după operație. `begin_request` impune
  READ COMMITTED și advisory lock-ul comun EP/DF `(19520,7001)`; revizia facturii
  se verifică sub blocaj și crește o singură dată. Auditul before/after și
  rezultatul idempotent se salvează în aceeași tranzacție.
- `save_invoice` numără numai alocările active la identificarea mașinii. La
  eliminarea unei linii, `line_delete_blockers` refuză DF salvat, retur, transfer
  activ, alocare activă și `blocaj_istoric`. `remove_unused_line` include linia,
  alocările resetate și trimiterile anulate în `before.removed_lines` din auditul
  salvării, apoi elimină strict istoricul inactiv și linia, în ordinea FK.
- Noul RPC `ep_delete_invoice(p_request uuid,p jsonb)` acceptă `id` și
  `expected_revision`, cu aceleași autorizare EP, wrapper invoker, implementare
  privată definer, lock comun, revizie și receipt idempotent. Verifică **toate**
  liniile înainte de prima ștergere; nu resetează alocări și nu anulează transferuri.
  Șterge liniile eligibile și antetul într-o tranzacție, păstrând în audit numai
  documentul vizat și istoricul eliminat. Eșecul FK sau al auditului revine integral.
  Helper-ele de eliminare nu sunt executabile de `authenticated`; nu se acordă
  DELETE direct și nu se modifică niciun FK în CASCADE/SET NULL.
- Contractele DF/avans și celelalte RPC-uri rămân neschimbate. `load_registry`
  transmite coloanele noi prin `to_jsonb`, fără un nou contract RPC de citire.

**Verificat local:** 79 verificări SQL pe PostgreSQL **16.2** temporar, inclusiv
eliminare de linii după reset/anulare, ștergere de factură, blocaje pe fiecare
dependență, rollback la FK/audit, conexiuni independente EP/DF, retry concurent,
permisiuni și reconciliere cantitativă. Auth/profilurile sunt sintetice. Testul este
[ep_release_db.py](../tests/ep_release_db.py); interfața și probele browser sunt în
[stadiul EP](evidenta_piese/PLAN_EVIDENTA_PIESE.md#resetare-atribuire-și-anulare-magazie--candidat-local-06112026).

**Înainte de producție:** review SQL, backup/recuperare verificată și aprobare
separată pentru aplicare; validare PostgreSQL 17/Supabase și acceptanță cu sesiuni
reale rămân **NEEDS_REVIEW**. Migrarea locală nu autorizează `db push` și nu repară
istoricul migrărilor instalate anterior. După operații reale, revenirea nu se face
prin DROP-ul coloanelor sau reintroducerea vechilor calcule: ar pierde sensul
istoricului și al disponibilului; este necesară o corecție compatibilă sau un
plan separat de restaurare. Ștergerea explicită este definitivă în registre;
auditul de trasabilitate nu înlocuiește backupul. Publicarea frontendului rămâne separată.

<a id="ep-productie-verificat-20261105"></a>
## EP instalat în producție — 05.11.2026, verificare finală read-only

**Confirmat live:** `HUB_Service_Auto` / `xyovkxmtbvgcwavuyxxu`, ACTIVE_HEALTHY,
PostgreSQL 17.6. Catalog citit la 19:32 UTC; probe SQL/HTTP ulterioare în aceeași
sesiune. Utilizatorul confirmă aplicarea celor trei consolidări. Verificarea nu a
rerulat migrări, nu a modificat date de business, roluri sau permisiuni.

### Contractul RPC instalat

Toate cele opt RPC-uri EP întorc `jsonb`; `authenticated` are EXECUTE, `anon` nu.
Wrapper-ele publice sunt invoker, cu `search_path` gol fixat și verificări server-side.

| RPC | Argumente instalate, identice cu apelurile frontendului transferat |
|---|---|
| `ep_save_supplier` | `p_request uuid, p jsonb` |
| `ep_save_invoice` | `p_request uuid, p jsonb` |
| `ep_save_allocations` | `p_request uuid, p jsonb` |
| `ep_register_movement` | `p_request uuid, p jsonb` |
| `ep_set_default` | `p_request uuid, p jsonb` |
| `ep_get_defaults` | fără argumente, STABLE |
| `ep_load_registry` | fără argumente, STABLE |
| `ep_list_df_parts` | `p_plate text, p_vin text DEFAULT '', p_vehicle bigint DEFAULT NULL, p_df bigint DEFAULT NULL`, STABLE |

Cele **36 de corpuri finale de funcții** din cele trei SQL-uri revizuite corespund
catalogului, după normalizarea comentariilor/whitespace. Cele 9 hash-uri runtime
și 3 hash-uri SQL sunt identice cu [manifestul transferului](evidenta_piese/TRANSFER_FEATURE_RESPONSIVE_20261105.json).
Adaptori: `js/evidenta_piese_api.js` și `js/ep_df_import.js`, cu proiectul destinației
și configurația existentă; fără copiere de configurație LAB. Suita statică: **64 PASS**.

### RLS, ACL și Data API

- Șapte tabele: `ep_furnizori`, `ep_furnizor_conturi`, `ep_facturi`,
  `ep_factura_linii`, `ep_alocari`, `ep_retururi`, `ep_transferuri_magazie`.
  Toate au RLS ON și câte o politică SELECT `ep_read`: Admin/1 sau JSON boolean
  `permissions.evidenta_piese=true`, fără acces implicit Manager/fallback.
- `authenticated` are numai SELECT direct pe aceste tabele; fără INSERT, UPDATE,
  DELETE sau TRUNCATE, inclusiv fără granturi de scriere pe coloane. `anon` nu are
  aceste drepturi. Scrierile EP trec prin RPC-urile controlate, neapelate în acest audit.
- `ep_linii_valori` și `ep_facturi_totaluri`: `security_invoker=true`.
  Cele 37 de politici preexistente comparate sunt neschimbate; total public **127 politici**.
- HTTP GET cu configurația publică existentă: tabel EP, cele trei RPC-uri de citire
  și antet DF refuză anon cu **401 / 42501**. `Accept-Profile: ep_private` pe ruta
  tabelului întoarce **406 / PGRST106**: schema privată nu este expusă prin Data API.
- În tranzacții READ ONLY, cu rol `authenticated` și `auth.uid()` setat pe profiluri
  existente: Admin citește defaults/registry/picker; profilul fără EP primește
  42501 la defaults/registry; profilul cu DF și fără EP primește 42501 la picker.
  Registry întoarce cheile/array-urile așteptate de adaptor. Acestea sunt probe SQL
  de autorizare, **nu autentificare HTTP cu sesiune reală sau teste de browser**.

### Deviz Final și Avansuri

`save_deviz_final(p_deviz_id bigint,p_header jsonb,p_lines jsonb) RETURNS jsonb`
păstrează contractul public; corpul instalat este wrapper-ul EP revizuit, cu traseul
legacy/manual păstrat. Coloanele `ep_alocare_id`, `ep_import_id`, `ep_snapshot`,
indexurile/constraint-urile și triggerele `ep_df_protect`, `ep_df_serialize`,
`ep_df_release` sunt prezente; constraint-urile verificate sunt validate, triggerele
sunt activate. Coloanele de sursă EP nu permit scriere directă authenticated.
Guard-ul `config_alerte.ep_guard_default_key` este activ.

`private.resolve_deviz_final_vehicle(text,text)` și
`list_deviz_final_importable_avansuri(bigint,text,text)` păstrează amprentele
pre-migrare (`8973b688c51212646e960cb6e8c7727f`, respectiv
`f9aa521b4979ce03691cfac688597ca6`). Citirea Avansurilor prin RPC reușește pentru
Admin pe un vehicul existent; SELECT-urile private `avans_id`/`status` sunt păstrate.

Numărări live: **225 antete DF, 2691 linii DF, 59 avansuri, 65 plăți, 8 profiluri**,
identice cu backupul pre-EP. Fără avansuri legate duplicat, fără surse EP incomplete
și fără referințe nenule către antete inexistente. Patru linii au antet NULL,
preexistente și în backup; nu sunt introduse de EP. Registrele EP și importurile
sunt goale. Niciun profil non-Admin nu are încă bifa EP; numai Admin are acces
implicit. Nu au fost acordate permisiuni în această verificare.

### Stare înainte de publicare și limite

**Nu s-a identificat blocaj de schemă, semnătură sau ACL pentru frontendul transferat.**
Istoricul remote are în continuare **8 înregistrări, fără EP**, deși catalogul
confirmă instalarea; nu deducem metoda aplicării și nu reparăm/rerulăm migrarea.
Sursele consolidate sunt dovada comparată, nu o comandă de reaplicare.

**NEEDS_REVIEW înainte de lansare:** browser cu autentificare reală pe candidatul
transferat, Admin/operator autorizat/refuz acces, reload și expirare sesiune,
creare/editare factură, alocări/retur/magazie, import/editare/resalvare DF,
linii manuale, avans/discount/totaluri, print și desktop/mobil. Scrierile,
concurența independentă și fluxul HTTP autentificat nu au fost testate în producție.
Orice test cu date reale necesită autorizare separată; auditul prezent nu o implică.

Backupul pre-EP existent este verificat ca arhivă, dar **restaurarea reală rămâne
NEDEMONSTRATĂ**, conform `RESTORE_VALIDATION_20261105.json` din directorul extern
`BACKUP_HUB_SUPABASE/xyovkxmtbvgcwavuyxxu/20261105T184644Z`; mediul PostgreSQL 17 /
Supabase izolat nu a fost disponibil. Această limită de recuperare rămâne deschisă.
Nu s-au executat commit, push, deploy sau modificări de cod în această verificare.

## Preflight EP producție — 05.11.2026, read-only

**ISTORIC, înainte de aplicarea EP. Starea instalată de mai sus are prioritate.**

Inspecție nouă prin integrarea Supabase: `HUB_Service_Auto` / `xyovkxmtbvgcwavuyxxu`,
`ACTIVE_HEALTHY`, PostgreSQL 17.6. Numai SELECT-uri de catalog, ACL și precondiții;
nu s-au modificat schema, politicile, istoricul migrărilor sau datele.

- Nu există obiecte `ep_*` în `public` ori obiecte în `ep_private`; backendul EP lipsește.
- `save_deviz_final(bigint,jsonb,jsonb)` are MD5 al `pg_get_functiondef`
  `eca2da13bc75babb0a49d6706c4331dd`, exact baseline-ul cerut de sursa SQL DF LAB.
  Resolverul `private.resolve_deviz_final_vehicle(text,text)` are MD5
  `8973b688c51212646e960cb6e8c7727f`; ambele verificări sunt în candidatul SQL.
- Admin/1 există; `authenticated` nu poate insera `audit_logs.id`. Sunt păstrate
  ACL/RLS/trigger-ele existente și granturile de coloană ale Avansurilor.
- Cheia `evidenta_piese.coeficient_df_default` lipsește: fallback 1,53 după migrare,
  fără copierea setării sau datelor LAB. Istoricul citit are 8 migrări, niciuna EP.
- Cele trei surse din [handoff](../HANDOFF_CODEX.md) sunt **PREGĂTITE, NEAPLICATE**:
  șapte tabele EP, două VIEW-uri invoker, RPC/guard/audit/revizii și extensiile DF.
  Nu sunt obiecte deja prezente în producție.

Replay local al pachetului și 37 regresii SQL: PASS în PGlite/PostgreSQL 18.6,
cu catalogul de producție reconstruit și Auth sintetic. Nu înlocuiește validarea
în PostgreSQL 17/Supabase izolat ori probele HTTP/concurență independentă.
Schemele Data API expuse nu sunt confirmate de setarea SQL (`pgrst.db_schemas`
este NULL); verifică explicit că `ep_private` rămâne neexpusă înainte de aplicare.
[Rezultate exacte](evidenta_piese/TRANSFER_FEATURE_RESPONSIVE_20261105.json).

## Producție verificată live — 03.11.2026

**Proveniență:** auditul de producție furnizat de utilizator, realizat read-only prin
integrarea Supabase conectată la 03.11.2026. Proiect: `HUB_Service_Auto`,
ref `xyovkxmtbvgcwavuyxxu`, stare `ACTIVE_HEALTHY`, PostgreSQL **17**.
Actualizarea documentară folosește această dovadă; nu a accesat Supabase.

Auditul nu a executat DDL, DML, migrări, schimbări de politici, Storage, Edge
Functions sau date. LAB `smrrvkyyywtferhlrjnn` era **INACTIVE** și nu a fost
auditat live; rezultatele și comparațiile LAB din **21.10.2026** rămân istorice.
Nu se afirmă identitate actuală între producție și LAB.

### Catalogul public și rolurile DB — producție, 03.11.2026

| Element verificat | Rezultat |
|---|---|
| Tabele publice | 36 |
| Tabele publice cu RLS activ | 36 |
| Tabele publice cu RLS dezactivat | 0 |
| Politici publice | 120 |
| VIEW-uri publice | 1 |
| Tabele publice cu FORCE RLS activ | 0 |
| Tabele cu GRANT TRUNCATE pentru anon | 16 |
| Tabele cu GRANT TRUNCATE pentru authenticated | 16 |

| Rol DB | BYPASSRLS |
|---|---|
| `anon` | false |
| `authenticated` | false |
| `service_role` | true |

Acestea sunt verificări de catalog și privilegii, fără executarea operației
TRUNCATE sau probe de acces funcțional cu utilizatori HUB. RLS ON și FORCE OFF
nu certifică autorizarea pe roluri de business.

### VIEW și registrul privat de Avansuri — producție, 03.11.2026

- `public.stoc_view_curent`: `security_invoker=true`; `authenticated` are SELECT,
  `anon` nu are SELECT. Constatarea veche de tip Security Definer este depășită.
- `private.deviz_final_avans_review`: RLS dezactivat; `anon` nu are SELECT.
  `authenticated` nu are SELECT de tabel, INSERT, UPDATE, DELETE sau TRUNCATE.
  Are **numai SELECT de coloană pe `avans_id` și `status`**; nu poate selecta
  `reviewed_at`. Excepția privată nu este un tabel public fără RLS.

### Storage Contracte — restanță activă, producție, 03.11.2026

Bucketul `documente_contracte` are `public=true`. Pe `storage.objects` există
patru politici pentru rolul `public`: SELECT, INSERT, UPDATE și DELETE, cu
condiția limitată la `bucket_id = 'documente_contracte'`. Aceste politici au
rămas neschimbate. Expunerea și drepturile largi ale fișierelor sunt un element
activ de securitate/fiabilitate; protecția tabelului Contracte nu certifică
protecția obiectelor Storage sau compatibilitatea funcțională a frontendului.

### Edge Functions, cron și Realtime — producție, 03.11.2026

- Două Edge Functions active: `trimite-alerte` și `dezmembrari-photo-upload`.
  Auditul furnizat nu certifică funcționarea lor end-to-end sau versiunea codului publicat.
- Extensii instalate confirmate: `pg_cron` și `pg_net`.
- Un job cron activ: `trimite-alerte-job`, schedule `0 8 * * *`, `active=true`.
  Fusul orar efectiv nu a fost verificat; expresia nu certifică ora 08:00 Europe/Bucharest.
- Publicația `supabase_realtime` nu conține tabele. Această constatare privește
  apartenența la publicație, nu numărul tabelelor interne din schema `realtime`
  sau existența codului client Realtime în frontend.

### Migrări și limite ale verificării

Istoricul remote de producție conține **8 înregistrări de migrare**. Absența unui
fișier local sau a unei înregistrări pentru o politică aplicată manual nu dovedește
absența politicii din catalog. Pachetele istorice/rollback rămân referințe în
[10_PLAN_RLS.md](10_PLAN_RLS.md), fără reexecutare.

**NEEDS_REVIEW:** comportamentul efectiv RLS, autorizarea pe roluri de business,
operațiile reale ale utilizatorilor, browserul și compatibilitatea frontendului
publicat; livrarea cron/Edge/email; fusul orar al cronului. Auditul nu a verificat
funcțional aceste aspecte. Politicile detaliate, ACL-urile și definițiile care
apar numai în istoricul de mai jos nu primesc implicit o validare nouă la 03.11.
Starea live LAB nu a fost auditată; comparația din 21.10 nu o înlocuiește.
Sinteza de preluare și limitele sunt în [22](22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md).

---

## Istoric LAB/producție — inventarul din 21.10.2026

Toate tabelele detaliate, comparațiile între medii și formulările „actual/live”
din această secțiune consemnează **21.10.2026**, fără reverificare integrală a
ACL-urilor, politicilor individuale sau funcțiilor în auditul furnizat la 03.11.
Pentru catalogul actual de producție prevalează secțiunea verificată de mai sus.

**La 21.10.2026: 36 tabele publice, 36 RLS ON, 0 OFF, un VIEW și 120 politici**, consemnate atunci ca identice în LAB și producție. Starea a fost citită read-only, după confirmarea utilizatorului că activarea planificată este finalizată. Nu s-au executat DDL/DML/migrări sau teste de scriere în această rundă.

Producție: HUB_Service_Auto / xyovkxmtbvgcwavuyxxu. LAB: HUB_AUTO_LAB / smrrvkyyywtferhlrjnn. Rolurile anon/authenticated nu au BYPASSRLS; service_role are BYPASSRLS. FORCE este OFF pe toate cele 36 tabele, ceea ce nu este lipsă de activare.

### Inventarul public complet

Stările de mai jos înseamnă **ACTIVE ÎN PRODUCȚIE / ACTIVE ÎN LAB**, fără extrapolare la validare funcțională exhaustivă. ACL-ul de tabel este doar o parte din privilegii: r=SELECT, a=INSERT, w=UPDATE, d=DELETE, D=TRUNCATE, x=REFERENCES, t=TRIGGER, m=MAINTAIN. Granturile de coloană se adaugă separat.

| Tabel public | Producție RLS (21.10) | LAB RLS (21.10) | Politici (21.10) | ACL authenticated de tabel (21.10) |
|---|---|---|---|---|
| `admin_announcements` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `audit_logs` | ACTIV | ACTIV | 2 | `r` |
| `auth_profiles` | ACTIV | ACTIV | 4 | `arwd` |
| `auth_roles` | ACTIV | ACTIV | 4 | `arwd` |
| `baza_vin` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `clienti` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_contacte` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_notificari_config` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_notificari_istoric` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_notificari_sabloane` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_vehicule` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `clienti_vehicule_termene` | ACTIV | ACTIV | 3 | `arwdDxtm` |
| `comenzi_piese_sh` | ACTIV | ACTIV | 4 | `arwd` |
| `config_alerte` | ACTIV | ACTIV | 2 | `r` |
| `constatari` | ACTIV | ACTIV | 3 | `r` |
| `constatari_asteptare_piese` | ACTIV | ACTIV | 3 | `r` |
| `constatari_departamente` | ACTIV | ACTIV | 3 | `r` |
| `constatari_repartizari` | ACTIV | ACTIV | 1 | `r` |
| `contracte` | ACTIV | ACTIV | 4 | `arwd` |
| `detailing` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `deviz_final_header` | ACTIV | ACTIV | 4 | `rd` |
| `deviz_final_linii` | ACTIV | ACTIV | 3 | `rd` |
| `devize` | ACTIV | ACTIV | 4 | `rd` |
| `dezmembrari_items` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `dezmembrari_photos` | ACTIV | ACTIV | 5 | `arwdDxtm` |
| `evidenta_awb` | ACTIV | ACTIV | 3 | `arw` |
| `evidente_avansuri` | ACTIV | ACTIV | 4 | `rd` |
| `evidente_avansuri_plati` | ACTIV | ACTIV | 4 | `rd` |
| `flota_auto` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `generator_logs` | ACTIV | ACTIV | 1 | `arwdDxtm` |
| `plati_manager` | ACTIV | ACTIV | 4 | `ard` |
| `service_personal` | ACTIV | ACTIV | 3 | `r` |
| `stoc_miscari` | ACTIV | ACTIV | 3 | `ard` |
| `stoc_produse` | ACTIV | ACTIV | 3 | `ar` |
| `telefoane_clienti` | ACTIV | ACTIV | 4 | `arwdDxtm` |
| `todo_tasks` | ACTIV | ACTIV | 4 | `arwdDxtm` |

### GRANT-urile de coloană pentru authenticated

Absența INSERT/UPDATE din ACL-ul de tabel nu înseamnă că operația este interzisă: poate fi acordată pe coloanele necesare. Nu se confundă GRANT-ul cu trecerea politicii RLS sau a triggerului.

| Obiect | INSERT pe coloane | UPDATE pe coloane | SELECT pe coloane |
|---|---|---|---|
| `private.deviz_final_avans_review` | — | — | avans_id, status |
| `public.audit_logs` | user_id, user_name, modul, actiune, entitate, entitate_id, descriere | — | — |
| `public.config_alerte` | — | valoare | — |
| `public.constatari` | nr_inmatriculare, model_masina, serie_vin, kilometraj, defectiuni_client, defectiuni_mecanic, observatii, status, este_urgent, client, telefon, km_iesire, nr_fisa, responsabili, client_id, vehicle_id, constatare_finala | nr_inmatriculare, model_masina, serie_vin, kilometraj, defectiuni_client, defectiuni_mecanic, observatii, constatare_finala, status, este_urgent, client, telefon, km_iesire, data_finalizarii, responsabili, client_id, vehicle_id | constatare_finala |
| `public.constatari_asteptare_piese` | constatare_id, inceput, sfarsit | sfarsit | — |
| `public.constatari_departamente` | constatare_id, departament, constatari, lucrari_efectuate, status, updated_at, finalizat_la, actualizat_de, piese_materiale, elemente_lucrate | constatare_id, departament, constatari, lucrari_efectuate, status, updated_at, finalizat_la, actualizat_de, piese_materiale, elemente_lucrate | — |
| `public.constatari_repartizari` | constatare_id, service_personal_id, activ, repartizat_la, repartizat_de | activ, retras_la, repartizat_la, repartizat_de | — |
| `public.deviz_final_header` | id_deviz_estimativ, data_deviz, client, auto, nr_inmatriculare, serie_vin, serie_motor, km, termen_executie, discount_global_piese, total_manopera, total_piese, total_general, created_by, constatare_id, vehicle_id, total_avans | id_deviz_estimativ, data_deviz, client, auto, nr_inmatriculare, serie_vin, serie_motor, km, termen_executie, discount_global_piese, total_manopera, total_piese, total_general, vehicle_id, total_avans | — |
| `public.deviz_final_linii` | id_deviz_final, sectiune, nr_crt, denumire, detalii, um, cantitate, pret_unitar, discount, total, comanda_piesa_sh_id, avans_id | — | — |
| `public.devize` | id_deviz, data_deviz, autovehicul, vin, nr_inmatriculare, piese, discount_global, total_general, created_by | id_deviz, data_deviz, autovehicul, vin, nr_inmatriculare, piese, discount_global, total_general, created_by | — |
| `public.evidente_avansuri` | data_crearii, model_masina, nr_inmatriculare, detalii_avans, este_arhivat, observatii, vehicle_id | data_crearii, model_masina, nr_inmatriculare, este_arhivat, observatii, vehicle_id | — |
| `public.evidente_avansuri_plati` | avans_id, suma, metoda_plata, observatii, data_platii | suma, metoda_plata, data_platii | — |
| `public.plati_manager` | — | status, data_platii, platit_de | — |
| `public.service_personal` | nume, departament, activ, ordine, user_id | nume, activ, ordine, updated_at, user_id | — |
| `public.stoc_produse` | — | denumire, prag_minim, activ | — |

### VIEW și excepția privată

- public.stoc_view_curent: VIEW cu security_invoker=true, SELECT pentru authenticated; fără acces anon. Agregă stoc_produse + stoc_miscari, iar RLS-ul surselor se aplică apelantului. RLS propriu nu se activează pe VIEW.
- private.deviz_final_avans_review: tabel RLS OFF, drepturi de tabel numai postgres. authenticated are USAGE private și SELECT(avans_id,status), fără scriere/TRUNCATE sau SELECT de tabel; anon nu are USAGE private. Este registrul intern de eligibilitate folosit de RPC, nu o omisiune din cele 36 publice.
- La 21.10.2026, cele două scheme aveau aceleași ACL-uri, tabele, politici, coloane și secvențe în ambele medii. Definițiile SQL ale funcțiilor sunt identice; o reprezentare ACL implicită/explicită la triggerul Comenzi SH nu schimbă EXECUTE efectiv.

### Inventarul schemelor din afara aplicației publice

Valorile sunt tabele / RLS ON / RLS OFF / VIEW-uri. Nu se includ obiectele pg_catalog/information_schema. Schemele gestionate de platformă și extensii nu sunt loturi de tabele HUB de „activat toate”.

| Schemă | Producție (21.10.2026) | LAB (21.10.2026) |
|---|---|---|
| auth | 27 / 16 / 11 / 0 | 27 / 16 / 11 / 0 |
| cron | 2 / 2 / 0 / 0 | absent |
| extensions | 0 / 0 / 0 / 2 | 0 / 0 / 0 / 2 |
| net | 2 / 0 / 2 / 0 | absent |
| private | 1 / 0 / 1 / 0 | 1 / 0 / 1 / 0 |
| public | 36 / 36 / 0 / 1 | 36 / 36 / 0 / 1 |
| realtime | 10 / 1 / 9 / 0 | 9 / 1 / 8 / 0 |
| storage | 8 / 8 / 0 / 0 | 8 / 8 / 0 / 0 |
| supabase_migrations | 1 / 0 / 1 / 0 | 1 / 0 / 1 / 0 |
| vault | 1 / 0 / 1 / 1 | 1 / 0 / 1 / 1 |

### Storage și diferențe importante

Producție: bucket documente_contracte, public=true; patru politici pe storage.objects cu rol public, SELECT/INSERT/UPDATE/DELETE, condiție doar bucket_id. LAB: niciun bucket și nicio politică Storage. RLS ON pe storage.objects nu restrânge singur aceste politici permisive; aceasta este **RESTANȚĂ separată**, fără modificări aici.

Producția are cron/net și un obiect realtime intern suplimentar; aceste componente lipsesc sau diferă în LAB. Nu se presupune echivalență de automatizări/Storage din echivalența RLS publică.

### Restanțe de acces, deși RLS este activ

16 tabele au TRUNCATE efectiv pentru anon și authenticated, identic între medii; generator_logs are politica ALL true pentru public; todo_tasks are CRUD true pentru authenticated. Detaliile și lista sunt în [stadiul central](22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md). Niciuna nu se prezintă ca tabel public cu RLS OFF sau ca excepție de business aprobată.

### Migrații și proveniență

Istoric remote: producție 8 înregistrări de migrare, LAB 18. Politicile aplicate manual nu sunt deduse din istoric; catalogul confirmă starea reală. Nu se folosește db push pentru a uniformiza numărul. Locațiile SQL/rollback sunt în [10_PLAN_RLS.md](10_PLAN_RLS.md).

Învechite ca stare curentă: cifrele 17 tabele ON / 19 OFF și 59 politici, citirile „financiar RLS OFF” și „Contracte NEAPLICAT” de mai jos sunt fotografii istorice datate. Nu se mai folosesc pentru decizia actuală.

---

## Arhivă documentară — stări și planuri anterioare

Textul de mai jos este păstrat pentru istoricul tehnic. Formulările RLS OFF, NEAPLICAT, blocaj AUTH sau 17/19 tabele descriu data documentului vechi, nu starea producției verificată la 03.11.2026. Secțiunea de producție din 03.11 și documentul 22 au prioritate; comparația LAB din 21.10 rămâne istorică. SQL-ul istoric nu se execută prin prezența lui în documentație.

## Context istoric și detalii de implementare

Secțiunile de mai jos păstrează auditul și actualizările datate. Inventarele, numerele și formulările „actual/live” rămase în acest context nu sunt o nouă verificare a LAB sau a producției; producția verificată la 03.11.2026 este descrisă la început, iar comparația LAB din 21.10 este numai istorică.

## 1. Identificarea proiectului și metoda de verificare

| Element | Valoare confirmată |
|---|---|
| Project ref | `xyovkxmtbvgcwavuyxxu` |
| Nume | `HUB_Service_Auto` |
| Regiune | `eu-central-1` |
| Stare la verificare | `ACTIVE_HEALTHY` |
| PostgreSQL | 17.6.1 |
| Schema folosită de frontend | în principal `public` |

Inspecția a fost strict read-only. Nu au fost rulate migrări, comenzi DDL/DML, modificări RLS, schimbări de Storage sau redistribuiri Edge.

Inventar istoric din 12 octombrie 2026, depășit pentru totalurile RLS/politici și starea VIEW-ului; nu este catalogul actual:

- 36 tabele în schema `public`;
- 1 view public;
- 4 funcții publice și 2 funcții în schema `private`;
- 59 politici RLS publice;
- 39 chei străine;
- 17 tabele cu RLS activ;
- 19 tabele cu RLS dezactivat;
- 2 funcții Edge active;
- 1 bucket Storage relevant.

## 2. Catalogul istoric al tabelelor publice — auditul inițial din 12.10.2026

### 2.1 Identitate, acces și audit

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `auth_roles` | catalog roluri: `id`, `numire_rol` unic | dezactivat |
| `auth_profiles` | extensie `auth.users`: nume, prenume, telefon, `rol_id`, poreclă, email, `permissions` JSONB | dezactivat |
| `audit_logs` | utilizator, modul, acțiune, entitate, descriere, IP, user agent, timestamp | dezactivat |

### 2.2 Registru clienți și notificări

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `clienti` | cod client, tip, nume, status profil/activitate, sursă, observații, consimțăminte și preferințe de canal | activ |
| `clienti_vehicule` | client, număr, VIN, marcă/model, an, combustibil, km, status | activ |
| `clienti_contacte` | client, vehicul opțional, tip, valoare, etichetă, contact principal | activ |
| `clienti_vehicule_termene` | vehicul, tip termen, denumire, dată, activ | activ |
| `clienti_notificari_istoric` | client/vehicul/termen, prag, canal, status, programare/trimitere, mesaj/eroare | activ |
| `clienti_notificari_config` | configurare globală: praguri, oră de rulare, canale | activ |
| `clienti_notificari_sabloane` | tip, nume, text, variabile obligatorii | activ |

Tipurile confirmate pentru termene includ `ITP`, `RCA`, revizie, ulei și termen personalizat. Pragurile folosite de modul includ 30, 15, 5 și 0 zile.

### 2.3 Service, constatări și personal

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `constatari` | client/vehicul, număr/VIN/km, defecte, piese, observații (recomandări client), constatare_finala (text birou), stare, urgență, responsabili, ora finală | dezactivat |
| `constatari_departamente` | constatare, departament, constatări, lucrări, materiale, elemente, status, utilizator/timestamps | dezactivat |
| `constatari_asteptare_piese` | intervale start/final pentru o constatare | dezactivat |
| `constatari_repartizari` | constatare, membru service, activ, alocat/retras și actor | dezactivat |
| `service_personal` | nume, departament, activ, ordine, utilizator asociat | dezactivat |

Statusurile departamentale confirmate sunt `De făcut`, `În lucru`, `Așteptare piese` și `Finalizat`. Departamentele întâlnite în schema Comenzi piese SH sunt Mecanica, Electrica, Vopsitorie, Detailing și Tinichigerie-Pregătire.

### 2.4 Devize, contracte, avansuri și plăți

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `devize` | ID text, dată, mașină, VIN, număr, piese JSONB, discount, total, creator | dezactivat |
| `deviz_final_header` | client/mașină/VIN/km, constatare, deviz estimativ, reduceri, totaluri, creator | dezactivat |
| `deviz_final_linii` | antet, secțiune, ordine, denumire, detalii, UM, cantitate, preț, discount, total, comandă SH folosită | dezactivat |
| `evidente_avansuri` | vehicul, date auto, detalii, arhivare și observații | dezactivat |
| `evidente_avansuri_plati` | avans, sumă, metodă, observații, dată plată | dezactivat |
| `contracte` | client, VIN, mașină, număr, dosar, dată, status, fotografii JSONB și note | dezactivat |
| `plati_manager` | beneficiar, IBAN, sumă, motiv, status, date/actori creare și plată | dezactivat |

### 2.5 Piese, stoc și logistică

| Tabel/view | Rol și coloane relevante | RLS |
|---|---|---|
| `comenzi_piese_sh` | piesă, cod, mașină, departament, furnizor, achiziție/prețuri, status, curier/AWB, arhivare și actori | activ |
| `stoc_produse` | cod, denumire, UM, stoc minim, activ | dezactivat |
| `stoc_miscari` | produs, tip, cantitate, dată, destinație, număr auto, observații | dezactivat |
| `stoc_view_curent` | agregă intrări/ieșiri și stocul curent per produs | view; vezi secțiunea 5 |
| `evidenta_awb` | curier, AWB, client, localitate, piesă, preț, telefon, status, retur, arhivare | dezactivat |

Tipurile de mișcare confirmate sunt `in`, `out` și `adjustment`. Statusurile comenzilor SH sunt documentate în `02_MODULE.md`.

### 2.6 Dezmembrări

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `dezmembrari_items` | tip, status, VIN, marcă/model/an, motor/cutie, piesă, preț, locație, note, URL pieseauto, sursă și actori | activ |
| `dezmembrari_photos` | item, identificatori/URL Drive și R2, MIME, dimensiune, rezoluție, ordine, fotografie principală, actor | activ |

Tipurile confirmate sunt `car`, `engine`, `gearbox`, `part`; statusurile sunt `draft`, `ready`, `published`, `sold`, `archived`.

### 2.7 Operațional

| Tabel | Rol și coloane relevante | RLS |
|---|---|---|
| `flota_auto` | număr, VIN, marcă, termene RCA/ITP/rovinietă, documente, note, email șofer | activ |
| `baza_vin` | identificator și VIN | activ |
| `detailing` | client/mașină, pachet, estimare, programare, status, note și interval execuție | activ |
| `telefoane_clienti` | client, telefon, notițe | activ |
| `generator_logs` | dată, pornire/oprire, combustibil, total sesiune, observații | activ, dar politica este publică |
| `todo_tasks` | titlu, categorie, descriere, prioritate, status, completare, note | activ |
| `admin_announcements` | mesaj și activ | activ |
| `config_alerte` | cheie și valoare | dezactivat |

## 3. Relații relevante

### 3.1 Identitate

- `auth_profiles.id` → `auth.users.id`;
- `auth_profiles.rol_id` → `auth_roles.id`;
- mai multe coloane de tip actor/creator din module → `auth_profiles.id`;
- `audit_logs.user_id` → `auth.users.id`.

### 3.2 Clienți și service

- `clienti_vehicule.client_id` → `clienti.id`;
- `clienti_contacte.client_id` → `clienti.id`;
- contactele pot fi legate și de un vehicul; există o relație compusă pentru coerența client/vehicul;
- `clienti_vehicule_termene.vehicle_id` → `clienti_vehicule.id`;
- istoricul notificărilor referă clientul, vehiculul și termenul;
- `constatari.client_id` și `vehicle_id` → registrul central;
- departamentele, repartizările și intervalele de așteptare → `constatari.id`;
- repartizările → `service_personal.id`.

### 3.3 Financiar și devize

- `evidente_avansuri.vehicle_id` → `clienti_vehicule.id`;
- `evidente_avansuri_plati.avans_id` → `evidente_avansuri.id`;
- `deviz_final_header.constatare_id` → `constatari.id`, cu setare `NULL` la ștergerea sursei;
- liniile devizului → antet, cu ștergere în cascadă;
- o linie poate referi `comenzi_piese_sh.id`, cu setare `NULL` dacă acea comandă este ștearsă.

### 3.4 Stoc și dezmembrări

- `stoc_miscari.produs_id` → `stoc_produse.id`, cu ștergere în cascadă;
- `dezmembrari_photos.item_id` → `dezmembrari_items.id`, cu ștergere în cascadă;
- `dezmembrari_items.source_item_id` este o autorelație;
- actorii din Dezmembrări și Comenzi piese SH referă profiluri.

## 4. RLS și politici

### 4.1 Tabele cu RLS activ și reguli observate

| Domeniu | Reguli principale confirmate |
|---|---|
| `admin_announcements` | CRUD doar pentru rolul Admin |
| `clienti`, `clienti_contacte`, `clienti_vehicule` | S/I/U prin `private.has_hub_permission('clienti_notificari')`; fără politică D |
| config/sabloane notificări | control prin `clienti_notificari_config`; fără ștergere |
| istoric/termene notificări | control prin `clienti_notificari`; fără ștergere |
| `comenzi_piese_sh` | S/I/U pentru Admin sau permisiune; creatorul la insert trebuie să fie utilizatorul curent; D numai Admin |
| `detailing` | Admin sau permisiunea `detailing`, CRUD |
| `flota_auto` | Admin sau permisiunea aferentă, CRUD |
| `telefoane_clienti` | Admin sau permisiunea aferentă, CRUD |
| `dezmembrari_items/photos` | captură: creare/citire proprie; management: acces mai larg; reguli separate pentru fotografii |
| `generator_logs` | politică `ALL` cu expresie adevărată pentru public; RLS nu restrânge efectiv accesul |
| `todo_tasks` | starea tehnică actuală: toți utilizatorii autentificați au CRUD; regula de business confirmată: modul personal, exclusiv Admin |

Pe `dezmembrari_photos` există mai multe politici permisive pentru `INSERT`. Acestea se combină prin OR, ceea ce trebuie avut în vedere la auditarea intenției.

### 4.2 Istoric depășit — tabelele cu RLS dezactivat la auditul inițial

> **Istoric — auditul inițial, depășit la 21.10.2026.** Lista de mai jos nu mai este inventar curent: la 03.11.2026 producția are 36/36 tabele publice cu RLS ON; paritatea cu LAB era consemnată numai la 21.10.2026. Starea documentată și riscurile rămase sunt în [22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md](22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md); nu se reia activarea pornind de la această listă.

Lista confirmată este:

`audit_logs`, `auth_profiles`, `auth_roles`, `config_alerte`, `constatari`, `constatari_asteptare_piese`, `constatari_departamente`, `constatari_repartizari`, `contracte`, `deviz_final_header`, `deviz_final_linii`, `devize`, `evidenta_awb`, `evidente_avansuri`, `evidente_avansuri_plati`, `plati_manager`, `service_personal`, `stoc_miscari`, `stoc_produse`.

Granturile standard pentru rolurile API `anon` și/sau `authenticated` există pe multe dintre aceste tabele. În acest context, ascunderea butoanelor sau verificarea permisiunii în JavaScript nu protejează direct rândurile. Accesul efectiv trebuie reevaluat tabel cu tabel înainte de activarea RLS, pentru a evita întreruperea aplicației.

## 5. View, funcții și trigger-e

### 5.1 View

**Observație istorică depășită, auditul inițial din 12.10.2026:** `stoc_view_curent` era descris ca agregând produse și mișcări prin `LEFT JOIN`, iar advisorul îl semnalase ca `security_definer_view`. Acest avertisment vechi nu descrie starea prezentă. **Producție verificată live la 03.11.2026:** `security_invoker=true`, SELECT pentru `authenticated`, fără SELECT pentru `anon`. Auditul furnizat nu a modificat definiția.

### 5.2 Funcții publice

| Funcție | Securitate | Scop |
|---|---|---|
| `can_capture_dezmembrari()` | `SECURITY DEFINER` | Admin sau permisiune `dezmembrari_manage`/`dezmembrari_capture` |
| `can_manage_dezmembrari()` | `SECURITY DEFINER` | Admin sau permisiune `dezmembrari_manage` |
| `create_deviz_final_from_constatare(bigint,jsonb,jsonb)` | invoker | validează autentificarea, permisiunea, payload-ul și unicitatea; inserează atomic antetul și liniile |
| `handle_new_user()` | `SECURITY DEFINER` | trigger de creare profil după un utilizator nou Auth |

`handle_new_user()` inserează `email = NEW.email` și `rol_id = 3`, cu `search_path` fixat la gol (verificat live 24.11.2026). Rolul 3 este `Birou` în catalogul curent; vechiul comentariu „Mecanic” nu mai există în definiția live (funcția nu are comentariu). Rolul implicit rămâne decizie de business neschimbată.

### 5.3 Funcții private

| Funcție | Scop |
|---|---|
| `private.has_hub_permission(text)` | verifică `auth.uid()`, Admin sau cheia JSON de permisiune |
| `private.comenzi_piese_sh_set_update_meta()` | păstrează metadatele de creare și completează update/arhivare |

### 5.4 Trigger-e

- `auth.users` după inserare → `handle_new_user()`;
- `comenzi_piese_sh` înainte de update → funcția de metadate private.

`search_path` al `handle_new_user()` este fixat (nu mai este mutabil). Drepturile `EXECUTE` pentru unele funcții `SECURITY DEFINER` sunt acordate prea larg (inclusiv `anon`/`authenticated`), ceea ce necesită revizuire.

## 6. Storage

Bucket-ul `documente_contracte` este public. Politicile de pe `storage.objects` permit `SELECT`, `INSERT`, `UPDATE` și `DELETE` rolului `public` pentru acest bucket. Nu sunt configurate limite de dimensiune sau tip MIME la nivelul bucket-ului.

Consecință: URL-urile publice folosite de Contracte sunt compatibile cu implementarea actuală, dar nivelul de expunere și drepturile de scriere/ștergere sunt mai largi decât controlul UI al modulului.

Fotografiile Dezmembrări nu folosesc acest bucket; ele sunt gestionate ca obiecte private în servicii externe, prin Edge Function.

## 7. Edge Functions și cron

### 7.1 `dezmembrari-photo-upload`

- stare: activă, versiunea observată 20;
- `verify_jwt = true`;
- există sursă locală;
- validează utilizatorul și permisiunile din profil;
- are allowlist CORS pentru producție și medii locale;
- generează upload/URL-uri semnate, citește/șterge obiecte și poate face ștergere permanentă pentru Admin;
- suportă Cloudflare R2 privat și fallback/compatibilitate Google Drive;
- folosește OCR.Space pentru recunoaștere;
- metadatele sunt sincronizate în `dezmembrari_photos`.

Secretele sunt folosite din mediul Edge; valorile lor nu au fost citite și nu sunt documentate aici.

### 7.2 `trimite-alerte`

- stare: activă, versiunea observată 23;
- `verify_jwt = false`;
- sursa locală nu există în `HUB_v2-LAB`;
- folosește service role pentru `config_alerte` și `flota_auto`;
- verifică pragurile 30, 10, 3 și 0 zile;
- trimite către un endpoint Google Apps Script și poate include adresa generală și emailul șoferului.

Jobul cron `trimite-alerte-job` este activ cu expresia `0 8 * * *`. Fusul orar efectiv al execuției nu a fost confirmat, deci nu se afirmă că ora este 08:00 Europe/Bucharest.

Lipsa verificării JWT și folosirea service role în interiorul funcției fac endpointul o zonă sensibilă. Din codul distribuit nu a fost observată o verificare alternativă a unui secret de apel.

## 8. Realtime la auditul inițial

Cod client Realtime există în dashboard, AWB, Generator, Telefoane și Flotă. La verificare, interogarea publicației `supabase_realtime` nu a întors tabele. Prin urmare:

- abonamentele puteau fi inactive la data auditului;
- pollingul la 60 de secunde din dashboard asigură totuși reîmprospătare periodică;
- paginile fără fallback nu trebuie presupuse ca actualizate live.

Pentru tabelele adăugate ulterior, vezi [Solicitări Dezmembrări](#solicitări-dezmembrări).

## 9. Migrații și diferența local–remote

La inventarul din 12.10.2026, repo-ul avea o singură migrare locală: `20260918132916_add_constatare_deviz_final_rpc.sql`, iar istoricul remote avea opt. La 15.10.2026, LAB conține în plus două fișiere de migrare pentru Avansuri, încă neversionate în această copie; schema live are obiectele noi. Diferența dintre schema administrată remote și sursa LAB versionată rămâne confirmată.

Această documentație descrie schema remote curentă, nu doar migrarea prezentă în repo.

## 10. Rezultatele advisorilor Supabase

### Securitate

- **istoric depășit (12.10.2026):** avertismentul Security Definer pentru `stoc_view_curent`; producția verificată la 03.11.2026 are `security_invoker=true`;
- **istoric depășit (24.11.2026):** `handle_new_user` cu `search_path` mutabil; acum fixat la gol;
- **istoric depășit (12.10.2026):** 19 tabele publice fără RLS; la 03.11.2026 producția are 0 tabele publice cu RLS dezactivat;
- extensia `pg_net` instalată în schema `public`;
- funcții `SECURITY DEFINER` executabile de roluri largi;
- protecția Auth împotriva parolelor compromise este dezactivată.

### Performanță

- 22 chei străine fără index dedicat;
- politici RLS care apelează repetat `auth.uid()` fără forma optimizată `SELECT auth.uid()`;
- 15 indecși raportați ca nefolosiți — acest semnal nu justifică ștergerea fără măsurare;
- politici permisive multiple pe `dezmembrari_photos`.

Acestea sunt observații, nu modificări aplicate. Ordinea recomandată de tratare este în `08_RECOMANDARI.md`.

Clarificările de business pentru viitoarea securizare sunt: managementul utilizatorilor, rolurilor și permisiunilor este exclusiv Admin; `todo_tasks` este exclusiv Admin; Mecanic, Electrician și Tinichigiu nu folosesc momentan HUB AUTO și nu necesită politici dedicate; RLS se implementează incremental, tabel cu tabel, cu test și rollback independent.

## 11. Necunoscute explicite

- nu este confirmat dacă toate granturile largi au fost deliberate sau sunt moștenire istorică;
- nu este confirmat fusul orar al cronului;
- nu este confirmată utilizarea efectivă/volumul fiecărui index;
- nu sunt confirmate rotația și starea secretelor externe;
- nu este disponibilă local sursa funcției `trimite-alerte`;
- nu au fost testate mutații reale sau accesul cu conturi de rol diferit, deoarece etapa a fost read-only.

## 12. Actualizare READ-ONLY 15.10.2026 — avansuri în Deviz final

În proiectul conectat au fost verificate `deviz_final_header.vehicle_id bigint NULL`, `total_avans numeric NOT NULL DEFAULT 0`, `deviz_final_linii.avans_id bigint NULL`, tabelul `private.deviz_final_avans_review` și funcțiile `public.save_deviz_final`, `public.list_deviz_final_importable_avansuri`, `private.resolve_deviz_final_vehicle`, `private.mark_new_deviz_final_advance_available`. `create_deviz_final_from_constatare` există în continuare. Fișierele noi sunt `20261014194825_add_deviz_final_avans_atomic_save.sql` și `20261015000000_list_deviz_final_importable_avansuri.sql`; în LAB sunt neversionate, iar secțiunea 9 descrie situația anterioară.

- `vehicle_id` are FK spre `clienti_vehicule(id)` cu `ON DELETE RESTRICT` și index `deviz_final_header_vehicle_id_idx`.
- `total_avans` are CHECK nenegativ/finit. `avans_id` are FK spre `evidente_avansuri(id)` cu `ON DELETE RESTRICT`, index unic parțial `deviz_final_linii_avans_id_uidx` și CHECK `deviz_final_linii_avans_shape_chk`: legătura necesită antet, secțiune nenulă `avans` și total pozitiv/finit; liniile obișnuite pot păstra secțiune istorică NULL fără `avans_id`.
- `evidente_avansuri_plati(avans_id)` are index. Tabelul privat are PK/FK `avans_id` cu `ON DELETE CASCADE`, status limitat la `confirmed_used`/`confirmed_available`, `reviewed_at DEFAULT now()`; lipsa rândului înseamnă nerevizuit. Triggerul `evidente_avansuri_new_deviz_final_review` marchează doar INSERT-urile noi drept disponibile.
- RPC-urile publice noi sunt `SECURITY INVOKER` și verifică autentificarea + permisiunea `deviz_final`; helperul de vehicul este `SECURITY DEFINER`, cu `search_path` gol și rezultat minim (ID). Funcția trigger este tot `SECURITY DEFINER`, fără EXECUTE direct acordat utilizatorilor aplicației.
- **Istoric 15.10.2026, depășit:** RLS era OFF pe `deviz_final_header`, `deviz_final_linii`, `evidente_avansuri`, `evidente_avansuri_plati` și `constatari`, ON pe `clienti_vehicule`. Producția verificată la 03.11 are RLS ON pe toate cele 36 tabele publice. Granturile istorice largi NU au fost remediate de migrare; apelurile directe pot ocoli controlul din RPC.

Verificarea live a DF-199/200/201 a găsit avansurile 43/55/56 legate, câte o linie `avans`, fără piese negative în aceste trei devize. AV-55 are încă `data_platii` în 14.10.2026. Inventarul global al acelei etape era datat 12.10.2026 și nu fusese recalculat integral atunci; catalogul actual de producție este cel verificat la 03.11.2026, de la începutul documentului.
