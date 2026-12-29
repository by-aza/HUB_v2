# 25. Monitorizare baterii service

Integrare implementată la 09.12.2026 pentru cele două baterii care alimentează
împreună halele de service și birourile. Documentul urmărește traseul
`JK BMS → BLE → ESP32 → HTTPS → Supabase → Dashboard HUB` și procedura de recuperare.

## 1. Hardware și culegerea datelor

Configurația instalației, conform informațiilor furnizate la 09.12.2026,
folosește un ESP32 generic, cu ESPHome pe framework-ul ESP-IDF și numele
`hub-energy-01`. Cele două BMS-uri JK folosesc protocolul `JK02_32S`.

| ID în Supabase | Nume în HUB | Adresă MAC BLE |
|---|---|---|
| 1 | `15sep2026` | `C8:47:8C:EA:F2:A4` |
| 2 | `csn1` | `C8:47:8C:EA:F3:75` |

Rețeaua Wi-Fi de la birou, la care se conectează ESP32 în locația curentă,
este `CSN_Birou_2G` (2,4 GHz). Parola nu se documentează aici; se păstrează
în `secrets.yaml`, în spațiul securizat de backup.

ESP32 citește BMS-urile prin BLE la 5 secunde și transmite prin HTTPS câte un
mesaj cu ambele baterii la 120 de secunde. Home Assistant este o integrare
opțională și independentă. Traseul HUB folosește accesul direct la Supabase
și nu are o dependență de HOMELAB sau Tailscale. Funcționarea cu Tailscale
deconectat este consemnată ca **test raportat de utilizator**. Jurnalul
testului și configurația firmware care ar confirma independent traseul de
pe dispozitiv rămân **NEEDS_REVIEW**.

## 2. Stocare și transport

[Contractul Supabase](03_SUPABASE.md#monitorizare-baterii-service--09122026)
descrie schema, RLS, autentificarea dispozitivului și sursele originale
arhivate. Supabase stochează numai ultima stare a fiecărui ID, iar HUB citește
această stare direct prin clientul autentificat.

Un apel la 120 de secunde, cu ambele baterii în același mesaj, înseamnă
`30 × 24 × 60 × 60 ÷ 120 = 21.600` invocări ale funcției în 30 de zile de
funcționare continuă. Estimarea exclude întreruperile, reîncercările și
apelurile manuale. Citirile browserului interoghează tabelul.

## 3. Dashboard HUB

Cardul **Baterii service** din [index.html](../index.html) înlocuiește
alerta Generator din „Centru de Alerte Directe”. Modulul Generator rămâne
accesibil din navigare. Cardul are două rânduri cu numele bateriei, pictograma
orizontală cu SOC în interior și indicatorul de curent. Întregul card
deschide dialogul `#batteryDetails`.

| SOC valid | Pictogramă |
|---|---|
| Peste 50% | Turcoaz |
| Peste 20%, până la 50% inclusiv | Galben |
| Peste 10%, până la 20% inclusiv | Roșu |
| Cel mult 10% | Roșu, cu pulsație discretă doar dacă preferința de mișcare o permite |

Culoarea se aplică umplerii, conturului și bornei. Textul procentului păstrează
culoarea deschisă. Pictograma devine gri, fără pulsație, când bateria este
offline, rândul lipsește, datele sunt expirate sau SOC lipsește.

| Curent disponibil | Indicator | Stare |
|---|---|---|
| Peste `+0,5 A` | Săgeată verde în sus | În încărcare |
| Sub `−0,5 A` | Săgeată roșie în jos | În descărcare |
| Între `−0,5 A` și `+0,5 A`, inclusiv | Liniuță gri | În repaus |

Săgețile urmează curentul, independent de SOC. Curentul lipsă are o liniuță
și eticheta „Stare indisponibilă”. Pentru un rând indisponibil, cardul
afișează `×` cu eticheta „Indisponibil”.

Dialogul afișează separat numele, SOC, starea, tensiunea (V), curentul (A),
puterea (W), temperatura (°C), capacitatea rămasă (Ah), diferența tensiunilor
celulelor (mV, convertită din V), conexiunea și ultima actualizare în format
românesc, în fusul orar al browserului. Puterea netă totală este suma algebrică
a celor două puteri împărțită la 1.000 și apare doar când ambele baterii sunt
online, recente și au valori numerice valide pentru putere. Valorile lipsă
sau indisponibile apar ca liniuță, iar zero rămâne o valoare validă. Câmpul
„Conexiune” arată indicatorul `online` primit de la server. Un rând poate
arăta „Online” la conexiune, cu starea „Date expirate” și telemetria ascunsă.

Cardul folosește grila existentă de alerte, cu una, două sau patru coloane,
în funcție de lățime. Pictogramele au 22 px înălțime și se dimensionează
după coloana disponibilă, cu o limită de lățime de 128 px. Dialogul
afișează telemetria în două coloane de la 640 px și pe o singură coloană
sub acest prag. Corpul dialogului se derulează, iar închiderea funcționează
prin buton, Escape sau clic pe fundal.

### Actualizarea datelor

- După încărcarea sesiunii și profilului, `startBatteryMonitoring` citește
  ambele ID-uri într-o singură cerere. Citirea se repetă la 120 de secunde
  cât pagina este vizibilă, imediat la revenirea în filă și la deschiderea
  dialogului. O cerere deja în curs rămâne singura citire activă.
- Un rând devine expirat când `updated_at` este mai vechi de 5 minute.
  Starea vizuală expiră și între două cereri, dacă fila este vizibilă.
  La o eroare de citire, dialogul afișează un mesaj și ultima stare primită
  rămâne supusă aceluiași prag de prospețime.
- Monitorizarea folosește polling, fără Supabase Realtime sau istoric
  local. Ieșirea din cont golește starea din memorie și oprește intervalul.

## 4. Întreținere și recuperare

### Înlocuirea ESP32

1. Recuperează din backup configurația ESPHome instalată pentru
   `hub-energy-01`, versiunile ESPHome și ale componentelor, precum și
   profilul exact al plăcii. Păstrează numele, protocolul BLE, asocierea
   MAC–ID, cele două intervale și destinația Supabase.
2. Încarcă secretele din depozitul de credențiale pe stația de build,
   în afara Git. Compilează cu ESP-IDF pentru placa de înlocuire și
   instalează firmware-ul inițial prin USB. Dacă există o imagine de
   recuperare verificată și compatibilă cu placa, folosește metoda de
   instalare corespunzătoare acelui artefact. [Ghidul ESPHome de instalare](https://esphome.io/install/getting-started/)
3. Alimentează placa de la o sursă stabilă, conform specificațiilor
   plăcii, și amplaseaz-o în raza BLE a ambelor BMS-uri. Rețeaua Wi-Fi
   trebuie să fie compatibilă cu placa și să permită rezolvarea DNS și
   ieșirea HTTPS către proiectul Supabase. Verifică asocierea Wi-Fi,
   citirea ambelor BMS-uri și validarea TLS din jurnalul ESPHome.
   [Wi-Fi în ESPHome](https://esphome.io/components/wifi/) · [HTTPS în ESPHome](https://esphome.io/components/http_request/)
4. Confirmă că ambele ID-uri primesc un `updated_at` nou la același ciclu,
   apoi verifică starea în HUB cu un cont autorizat. Repetă verificarea
   timp de cel puțin două cicluri de transmisie. Folosește o singură
   placă activă pentru aceste două ID-uri pe durata verificării.

### Secrete necesare

| Loc | Ce se recuperează |
|---|---|
| Build ESPHome | Parametrii Wi-Fi și credențiala dispozitivului care ajunge în headerul `x-bms-token`. Numele exacte ale cheilor din `secrets.yaml` depind de configurația originală. |
| Supabase Edge Function | Secretul `BMS_DEVICE_TOKEN` corespunzător dispozitivului, plus variabilele de server folosite de funcție, descrise în contractul Supabase. |
| Funcții ESPHome opționale | Parola OTA sau cheia de criptare a API-ului nativ, dacă recuperarea configurației confirmă că sunt folosite. |

Păstrează `secrets.yaml` și copiile de firmware care includ credențiale
în spațiul securizat de backup. În Git se păstrează numai numele
secretelor și configurațiile fără valori reale.
[Practici de securitate ESPHome](https://esphome.io/guides/security_best_practices/)

### Diagnostic

| Simptom | Verificare |
|---|---|
| Un singur BMS este offline, iar ambele timestampuri continuă să avanseze | Verifică alimentarea BMS-ului, raza BLE, adresa MAC și protocolul configurat. |
| Ambele timestampuri au rămas fixe, chiar dacă ultimul `online` este `true` | Verifică alimentarea ESP32, pornirea firmware-ului, Wi-Fi, DNS, ruta de ieșire HTTPS și validarea TLS. Compară jurnalul dispozitivului cu logurile Edge Function. |
| HTTPS returnează `401` | Verifică prezența headerului `x-bms-token` și corespondența cu secretul de server. Consultă logurile cu valorile sensibile mascate. |
| HTTPS returnează `400`, `405` sau `413` | Compară metoda, structura JSON, cele două ID-uri, tipurile și dimensiunea corpului cu contractul Supabase. |
| HTTPS returnează `502` sau `503` | Consultă codul și mesajul din logurile funcției. Verifică configurarea secretului, a variabilelor server și disponibilitatea scrierii prin Data API. |
| Tabelul se actualizează, dar cardul nu | Verifică sesiunea HUB, răspunsul de citire Data API și versiunea publicată a paginii. Mesajul din dialog și vechimea ultimei actualizări ajută la delimitarea problemei. |

## 5. Dovezi și limite

- **Producție, verificat doar în citire la 09.12.2026.** Schema, RLS,
  migrația și codul funcției provin din proiectul `HUB_Service_Auto`.
  La 11:04:20 UTC, ambele rânduri aveau `online=true` și ultimul
  `updated_at` era 11:02:48 UTC. La 11:07:39 UTC, ambele rânduri erau
  în continuare online și timestampul avansase la 11:06:48 UTC.
- **Frontend local.** Codul este în `feature-responsive`. Verificările
  Chromium cu date simulate au acoperit desktop și mobil, dialogul,
  expirarea, lipsa datelor, intervalele și cererile suprapuse, pragurile
  SOC și preferința de mișcare redusă.
- **NEEDS_REVIEW.** Firmware-ul/YAML instalat, versiunea și revizia
  componentei BLE, profilul exact al plăcii, configurația TLS, locul
  backupului recuperabil și jurnalul probei cu Tailscale deconectat nu
  au fost disponibile pentru inspecție. Citirea Data API cu o sesiune
  HUB reală și versiunea frontend publicată rămân de confirmat.

## 6. Alerte Telegram

Funcția programează alertarea după scrierea ambelor rânduri de
telemetrie. Pentru un upsert reușit, dispozitivul primește imediat
`200 {"ok":true}`. Handlerul păstrează autentificarea și validarea existente.
Alertarea folosește exclusiv citiri validate și online. O baterie offline
își păstrează starea alertelor până la următoarea citire online validă.
[Funcția `bms-update`](../supabase/functions/bms-update/index.ts) ·
[Schema și RPC-urile](03_SUPABASE.md#starea-alertelor-telegram)

| SOC strict sub | Severitate în Telegram |
|---|---|
| 50% | Avertizare |
| 20% | Alertă severă |
| 10% | Alertă critică |

Fiecare mesaj include numele bateriei, severitatea și SOC-ul la declanșare.
Fiecare prag se livrează o singură dată pe baterie în același ciclu, în
condiții de confirmare normală. O coborâre directă sub mai multe praguri
declanșează câte un mesaj pentru fiecare prag încă nelivrat. SOC peste 55%
rearmează toate pragurile bateriei și anulează alertele în așteptare din
ciclul anterior. La exact 55% starea se păstrează.

O livrare eșuată se reîncearcă la următoarea citire validă și online a
bateriei, cât timp ciclul rămâne activ. Mesajul păstrează SOC-ul inițial.
Funcția folosește secretele existente `TELEGRAM_BOT_TOKEN` și
`TELEGRAM_CHAT_ID`, transmise numai din runtime-ul Edge. Logurile includ
tipul erorii și, când sunt disponibile, ID-ul bateriei și pragul.

### Verificare și limite

**Producție, 10.12.2026.** `bms-update` v4 a fost publicată cu
`verify_jwt=false` la 18:15:29 UTC. Au fost observate două transmisii
reale, la 18:15:54 și 18:17:54 UTC, ambele cu HTTP 200. Pentru
ambele baterii, `bms_status.updated_at` și timestampul procesat de
RPC-ul de alertare au avansat la fiecare transmisie. Logurile Edge și
runtime verificate în această fereastră nu conțineau erori sau avertismente.
Ambele baterii erau peste 55%, astfel încât citirile nu au declanșat
livrări Telegram. Testul Telegram din Linux Mint a fost raportat de
utilizator.

Testul local a folosit handlerul candidat, SQL-ul real în PostgreSQL
încorporat și răspunsuri Telegram simulate. Au fost verificate limitele
exacte, trecerea directă sub mai multe praguri, independența bateriilor,
ignorarea citirilor offline sau invalide, rearmarea și deduplicarea cu două
cereri suprapuse cât prima livrare era în curs. Testul a verificat eșecul
HTTP, răspunsul Telegram `ok: false`, excepția de transport, configurația
lipsă, expirarea revendicării, refuzul confirmării cu un ID vechi și
persistența telemetriei pe durata eșecurilor. Granturile și răspunsurile
HTTP ale handlerului au fost verificate local.

**NEEDS_REVIEW.** Concurența între sesiuni PostgreSQL și livrarea Telegram
din Edge rămân de verificat. Testul local a simulat cereri Edge suprapuse
printr-o singură conexiune la baza încorporată.

Telegram `sendMessage` nu oferă o cheie de idempotență. Dacă Telegram
acceptă mesajul și confirmarea se pierde, o reîncercare poate repeta
mesajul. Același risc există dacă funcția se oprește după trimitere și
înaintea confirmării în bază. Dacă procesarea se oprește înainte să
înregistreze pragul, următoarea citire validă reevaluează SOC-ul disponibil.
[Telegram Bot API](https://core.telegram.org/bots/api#sendmessage) ·
[Sarcini de fundal în Supabase Edge](https://supabase.com/docs/guides/functions/background-tasks)

### Activare și revenire după aprobare

Aplică migrația înaintea publicării funcției, apoi publică numai
`bms-update` cu `verify_jwt=false`. Pentru revenire, folosește sursa
arhivată, verificată identică cu producția v3, și aceeași configurare
gateway. Funcția restaurată continuă upsert-ul în `bms_status`.
Tabelul poate rămâne instalat. La o eventuală reluare, starea alertelor
reflectă ultimul ciclu procesat înainte de rollback.
[Sursa verificată pentru rollback](03_SUPABASE.md#bază-verificată-pentru-rollback--10122026)

## 7. Diagnostic ESP32

Starea dispozitivului ESP32 (nu a bateriilor) apare într-un rând compact, în
dialogul „Baterii service”, deasupra celor două carduri. **Stare: aplicat în
producție la 18.12.2026** (tabel `esp32_status`; `bms-update` v9,
`verify_jwt=false`).

**Transport.** Aceeași cerere autentificată de 120 s. Obiectul de la bateria
cu `id` 1 poate conține `"esp": {"temperature", "rssi", "uptime", "ip"}`
(`uptime` în secunde; orice câmp poate fi `null`). Firmware-ul vechi, fără
`esp`, rămâne compatibil: nu se scrie nimic în tabelul ESP32. `esp` de la
bateria 2 se ignoră.

**Validare** (în [bms-update](../supabase/functions/bms-update/index.ts),
independentă de telemetria bateriilor): temperatură numerică în −40…150 °C,
RSSI întreg în −127…0 dBm, uptime numeric (sau șir numeric) în
0…315.360.000 s, rotunjit în jos (firmware-ul real trimite valori
fracționare), IP în format IPv4. Un câmp invalid devine `NULL`; un `esp` care nu este obiect se ignoră.
Scrierea este asincronă (`EdgeRuntime.waitUntil`), cu timeout de 5 s; un eșec
se înregistrează doar în log și nu modifică răspunsul `200`, telemetria,
alertele SOC sau cele pentru generator. Schema: vezi
[03_SUPABASE.md](03_SUPABASE.md#diagnostic-esp32--18122026).

**Interfață.** ESP32 este *Online* dacă `updated_at` (ceasul serverului) are
cel mult 5 minute, altfel *Offline* cu valorile ascunse (liniuță); *Fără date*
când nu există rând, *Indisponibil* la eroare de citire fără rând anterior.
Starea este independentă de `bms_status`. Datele se citesc la deschiderea
dialogului și la 120 s cât dialogul este deschis și fila vizibilă (la revenirea
în filă imediat), cu o singură cerere în curs. Cererile se opresc la
închiderea dialogului, ascunderea filei și deconectare. Cardurile bateriilor
nu sunt modificate.

### Migrare, publicare și revenire (necesită aprobare)

1. **Migrare:** [`20261218184022_esp32_status.sql`](../supabase/migrations/20261218184022_esp32_status.sql)
   (aditivă; creează doar `public.esp32_status`).
2. **Publicare:** `bms-update` din repo, cu `verify_jwt=false`, **după** migrare.
   Dacă se publică funcția înaintea migrației, scrierea ESP32 eșuează în log,
   fără efect asupra restului.
3. **Verificare:** două cicluri de 120 s cu `bms_status.updated_at` avansând și
   `esp32_status` actualizat; dialogul HUB arată rândul; logurile Edge fără
   erori noi.
4. **Revenire:** republică [`bms-update` v7](monitorizare_baterii/surse_productie/bms-update-v7/index.ts)
   (același `verify_jwt=false`), apoi rulează
   [rollback-ul](../supabase/rollback/20261218184022_esp32_status.rollback.sql)
   (`drop table public.esp32_status`). Frontendul vechi/nou tolerează lipsa
   tabelului (rândul arată „Indisponibil”). Telemetria și alertele nu depind
   de tabel.

**Producție, 18.12.2026 (ESP32 acasă, ambele BMS offline).** Migrația și v8 aplicate,
apoi v9 după ce uptime-ul real a fost respins ca `NULL` de validarea strictă
inițială. Două transmisii reale consecutive după v9: 18:49:32 UTC
(RSSI −70, 64,4 °C, uptime 1743 s) și 18:51:33 UTC (RSSI −68, 64,4 °C, uptime
1863 s, IP 192.168.1.152); uptime +120 s, `updated_at` de server identic cu
`bms_status`, un singur rând în `esp32_status`. Toate răspunsurile HTTP 200,
fără erori în logurile funcției sau Postgres. Nu s-au trimis citiri simulate
sau alerte Telegram. Afișarea în HUB cu o sesiune reală: **NEEDS_REVIEW**.

**Verificări locale:** `tests/bms_esp32_status.cjs` (migrare PGlite, granturi,
handler cu `fetch` simulat) și `tests/bms_esp32_ui.cjs` (Chrome, Supabase
simulat). Nu dovedesc starea live Supabase sau o sesiune HUB reală.

## 8. System Log

La 29.12.2026, firmware-ul de pe `hub-energy-01` și backendul Supabase
au trecut verificarea în producție. Interfața System Log din
[index.html](../index.html) rămâne locală până la aprobarea publicării.

În dialogul **Baterii service**, butonul **System Log** înlocuiește
detaliile cu două jurnale derulabile separat. Sub 640 px, selectorul
afișează pe rând câte o baterie. **Înapoi** restabilește detaliile.
Jurnalul se citește la intrare, la fiecare 120 s cât e vizibil și când
utilizatorul revine în filă. Interfața afișează codul și descrierea JK,
timpul BMS în formatul original `172D02H08M14S`, tipul evenimentului și
numărul de apariții distincte ale codului în jurnalul reținut. Fiecare
eveniment își păstrează rândul. Ultima sincronizare folosește ceasul bazei.
După 5 minute fără un import reușit, jurnalul apare ca expirat. Starea
offline vine din telemetria BMS, iar lipsa unui răspuns, jurnalul gol și
eroarea de citire au stări separate.

### Pregătirea ESPHome

[Patch-ul JK](../firmware/hub-energy-01/jk-bms-logbook.patch) se aplică
peste revizia upstream testată
[`aeb83c249c54bd10434fc01a78d9753d385c9d04`](https://github.com/syssi/esphome-jk-bms/tree/aeb83c249c54bd10434fc01a78d9753d385c9d04).
[Decodorul upstream](https://github.com/syssi/esphome-jk-bms/blob/aeb83c249c54bd10434fc01a78d9753d385c9d04/components/jk_bms_ble/jk_bms_ble.cpp)
verifică suma cadrului și decodifică răspunsul `0x05` la comanda de
citire `0xA1`. Patch-ul preia perechile timp/cod direct din instanța
`JkBmsBle` și verifică MAC-ul înainte de solicitare. Păstrează cel mult 50
de intrări per cadru, ignoră pozițiile zero-zero și acceptă un eveniment
`Boot` la secunda zero. Contorul raportat poate depăși intrările disponibile.
Componenta folosește aceeași comandă de citire ca butoanele
`bms1_logbook` și `bms2_logbook`, care rămân disponibile. Solicitarea
automată așteaptă cel mult 8 s pentru fiecare baterie, în ordine, și
sare peste o instanță deconectată sau cu o comandă în curs.
[Licența componentei](../firmware/hub-energy-01/LICENSE.syssi)

### Instalare în ESPHome Device Builder

Hardware confirmat de utilizator pentru `hub-energy-01` este
ESP32-D0WD-V3 revizia 3.1, flash 4 MB, placă generică ESP32 și
ESPHome 2026.12.2 cu ESP-IDF. Imaginea OTA locală de referință
`hub-energy-01-firmware.ota.bin` are 1.404.960 octeți și antet ESP32,
4 MB, DIO la 40 MHz, revizii acceptate 0.0–3.99. Configurația YAML
și tabela de partiții a dispozitivului se verifică separat.

1. Salvează o copie privată a configurației originale
   `/config/esphome/hub-energy-01.yaml`, a fișierelor incluse și a
   imaginii de recuperare. În Device Builder folosește **Edit** pe
   dispozitivul existent. Dacă Editorul folosește alt nume de fișier,
   păstrează acel fișier original.
2. Extrage [`hub-energy-01-device-builder.zip`](../firmware/hub-energy-01/hub-energy-01-device-builder.zip)
   direct în directorul `/config/esphome/` din Device Builder. Arhiva
   adaugă numai directorul `hub-energy-01-system-log/`. Directorul
   `/config/esphome/` este cel care conține YAML-ul existent, indiferent
   de calea sub care îl afișează editorul de fișiere. Verifică
   `sha256sum -c SHA256SUMS` din subdirectorul extras.
   [Directorul de configurare în Device Builder](https://esphome.io/install/getting-started/)
3. Integrează fragmentul de mai jos în cheile de nivel superior deja
   existente. Din configurația butonului `bms1_logbook` preia valoarea
   exactă a `jk_bms_ble_id` pentru `hub_log_bms1`. Repetă pentru
   `bms2_logbook` și `hub_log_bms2`. Verifică asocierea cu MAC-urile
   din secțiunea 1. Pentru URL folosește valoarea sau substituția din
   cererea de telemetrie existentă. Pentru token preia aceeași referință
   `!secret` din headerul `x-bms-token`. Numele din exemplu sunt câmpuri
   de completat. `secrets.yaml` rămâne în directorul original.
4. În `external_components`, înlocuiește intrarea veche dacă furnizează
   numai `jk_bms_ble`. Dacă sursa furnizează și alte componente, păstrează
   configurația lor. Poți elimina `jk_bms_ble` din lista explicită a sursei
   vechi. Când sursa veche folosește `all`, pune intrarea locală la finalul
   listei, unde ESPHome 2026.12.2 îi acordă prioritate. Sursa locală încarcă
   strict componenta `jk_bms_ble`, cu revizia fixată în director și în
   manifest. Nu adăuga opțiunea `time_id` la instanțele BMS. Dacă opțiunea
   există deja, compară comportamentul sursei instalate cu cel al sursei
   propuse înainte de aprobare, deoarece upstream poate scrie ceasul BMS.
   [Surse locale pentru componente externe](https://esphome.io/components/external_components/)

După extragere, directorul pachetului trebuie să fie lângă YAML-ul existent.

```text
/config/esphome/
├── hub-energy-01.yaml
└── hub-energy-01-system-log/
    ├── system-log.yaml
    ├── SHA256SUMS
    ├── UPSTREAM_REVISION
    └── syssi-jk-bms-aeb83c249c54bd10434fc01a78d9753d385c9d04/
        ├── LICENSE
        └── components/
            └── jk_bms_ble/
```

```yaml
packages:
  hub_system_log: !include hub-energy-01-system-log/system-log.yaml

substitutions:
  hub_log_bms1: ID_EXISTENT_DIN_BMS1_LOGBOOK
  hub_log_bms2: ID_EXISTENT_DIN_BMS2_LOGBOOK
  hub_log_url: https://PROJECT_REF.supabase.co/functions/v1/bms-update
  hub_log_token: !secret NUME_SECRET_EXISTENT

external_components:
  - source:
      type: local
      path: hub-energy-01-system-log/syssi-jk-bms-aeb83c249c54bd10434fc01a78d9753d385c9d04/components
    components: [jk_bms_ble]
```

Păstrează blocurile `esp32`, `wifi`, `api`, `ota`, BLE, senzorii,
diagnosticul ESP32, `http_request` și acțiunile de telemetrie existente.
Profilul de referință pentru build este `board: esp32dev` cu ESP-IDF,
`flash_size: 4MB`, `flash_mode: dio` și `flash_frequency: 40MHz`. Pentru
YAML-ul real, verifică valorile efective fără să înlocuiești profilul
funcțional. Pachetul refolosește clientul HTTPS existent și adaugă
o cerere de jurnal cu timeout de 10 s, la interval de 120 s. Dacă
configurația reală declară mai mulți clienți `http_request`, setează
`http_request_id` în acțiunea `http_request.post` din `system-log.yaml`
la ID-ul clientului utilizat pentru telemetrie. Verifică TLS și că URL-ul
răspunde direct. Contractul de import este în
[03 Supabase](03_SUPABASE.md#system-log).

În Device Builder, rulează **⋮ → Validate**, apoi compilează configurația
fuzionată cu `esphome compile /config/esphome/hub-energy-01.yaml` din
mediul ESPHome 2026.12.2. Comanda compilează local, fără încărcare pe
dispozitiv. Verifică dimensiunea imaginii `firmware.ota.bin` în raport cu
slotul OTA al configurației instalate, în special dacă YAML-ul folosește
`partitions` sau un fișier CSV propriu. Păstrează imaginea generată în
spațiu privat, fiindcă include configurația de conectare.
[Comanda ESPHome compile](https://esphome.io/guides/cli/#compile-command)

Arhiva de surse se poate reconstrui cu
[`build-device-builder-bundle.py`](../firmware/hub-energy-01/build-device-builder-bundle.py)
și o clonă locală syssi care conține commitul fixat. Scriptul extrage
fișierele din commit, verifică patch-ul, îl aplică în director temporar și
generează manifestul. Arhiva distribuie doar sursele pachetului,
licența și fișierele de verificare a integrității.

### Activare după aprobare

Migrația, publicarea funcției, instalarea OTA și verificarea backendului
au fost efectuate în producție la 29.12.2026. Publicarea dashboardului și
verificarea cu o sesiune HUB reală sunt următoarea etapă.

1. Salvează și verifică posibilitatea de restaurare a configurației și
   imaginii ESPHome, a sursei Edge v9 și a frontendului publicat. Obține
   și compară YAML-ul, revizia BLE și profilul real de placă, apoi compilează
   configurația fuzionată cu ESPHome 2026.12.2 înainte de flash.
2. Aplică individual migrația [System Log](../supabase/migrations/20261229091105_bms_system_log.sql)
   și confirmă existența jobului `hub-bms-log-retention` și granturile RPC.
   Istoricul migrărilor cu alte funcții din producție diferă de checkout.
3. Publică numai [`bms-update`](../supabase/functions/bms-update/index.ts)
   cu `verify_jwt=false` și păstrează credențialele existente. Confirmă
   două cicluri de telemetrie cu firmware-ul vechi înainte de flash.
4. Instalează firmware-ul aprobat și observă cel puțin două cicluri.
   Verifică avansul `updated_at` pentru ambele baterii și ESP32,
   atribuirile potrivite, avansul `last_synced_at` fără reimport și logurile
   funcției. Confirmă din citiri normale fluxul existent de alerte, fără a
   forța pragurile sau protecțiile BMS. Publică dashboardul aprobat și
   verifică jurnalul dintr-o sesiune HUB reală pe desktop și pe mobil.

### Revenire după aprobare

Restaurează firmware-ul și configurația validate anterior, precum și
frontendul publicat anterior. Republică sursa Edge v9 din
`git show ce08733:supabase/functions/bms-update/index.ts`, cu
`verify_jwt=false`. Sursa a fost comparată cu producția în citire la
29.12.2026 și era identică. Confirmă din nou două cicluri de telemetrie.
Poți păstra tabelele și jobul de curățare instalate pentru a conserva
deduplicarea. Eliminarea completă, inclusiv a amprentelor, folosește
[rollback-ul SQL](../supabase/rollback/20261229091105_bms_system_log.rollback.sql)
doar după backup verificat, inventar și aprobare separată. Restaurarea
registrului de amprente este necesară pentru a preveni reimportul
istoricului la o eventuală reactivare.

### Verificare și limite

- **Timeout HTTPS rezolvat la 29.12.2026.** La 11:32:42 UTC ESPHome a
  raportat `ESP_ERR_TIMEOUT` la POST-ul de jurnal cu limita de 4 s.
  În acea fereastră, telemetria obișnuită a primit HTTP 200, iar logurile
  Supabase nu au înregistrat o cerere de jurnal sau un apel de import.
  Timeoutul acțiunii `http_request.post` din pachetul System Log a fost
  crescut la 10 s, valoarea folosită de telemetrie. După OTA-ul raportat
  de utilizator, jurnalul a fost recepționat în producție.
- **Producție după OTA — PASS.** La 11:46:08 UTC, `bms-update` v10 a
  importat câte 50 de evenimente distincte pentru `15sep2026` și `csn1`.
  La 11:48:08 UTC, `last_synced_at` a avansat pentru ambele baterii,
  cu aceleași 100 de ID-uri și aceleași timestampuri de primă observare.
  Telemetria completă pentru ambele BMS-uri online și diagnosticul ESP32
  s-au actualizat la 11:47:38 și 11:49:38 UTC. Toate cele patru POST-uri
  au răspuns HTTP 200. În fereastra verificată, logurile v10 nu au
  înregistrat avertismente sau erori. Verificarea a folosit doar citiri.
- **Build de compatibilitate pentru 4 MB.** Arhiva a fost extrasă și
  verificată prin manifest. Sursele JK folosite de build coincid cu
  fișierele din arhivă. ESPHome 2026.12.2 și ESP-IDF 6.1.1 au compilat
  profilul `esp32dev` cu Wi-Fi, API criptat, OTA, două BMS-uri JK02_32S,
  senzori de baterie, diagnostic ESP32 și HTTPS de probă. Imaginea OTA
  are **1.328.944 octeți**, adică **72,4%** dintr-un slot de **1.835.008
  octeți**, cu **506.064 octeți** disponibili. Tabela de probă are două
  astfel de sloturi. `esptool image-info` a validat imaginea și a confirmat
  ESP32, flash 4 MB, DIO la 40 MHz și reviziile acceptate 0.0–3.99,
  inclusiv 3.1. Pentru imaginea finală, compilarea și verificarea slotului
  se repetă cu YAML-ul original și partițiile existente.
- **Firmware candidat.** Compilat cu ESPHome 2026.12.2 și ESP-IDF 6.1.1 pe o
  configurație de probă `esp32dev`, cu două instanțe JK02_32S, butoanele de
  citire, Wi-Fi și HTTPS. Testul C++ a folosit decodorul patch-uit, cadrul
  capturat upstream și cadre de test cu valorile raportate de utilizator,
  37 și 50 de intrări, contoare 7418 și 103, inversare de MAC, timeout și
  cadre goale sau incomplete.
- **Bază și frontend local.** Teste în PostgreSQL încorporat cu jobul
  `pg_cron` simulat și comanda de curățare executată, Edge cu transport
  simulat și Chrome cu date simulate. Acoperă importuri repetate,
  expirare, timestampuri resetate, loturi invalide, citiri lipsă,
  paginare, layout și regresiile de telemetrie și alerte Telegram
  pentru SOC și generator.
- **Limite de protocol.** Un cadru oferă cel mult 50 de poziții, iar
  istoricul complet al BMS poate fi mai lung. Protocolul inspectat nu
  oferă un ID de eveniment stabil sau un ID de cerere. Un răspuns
  manual întârziat al aceleiași instanțe poate fi acceptat în fereastra
  unei citiri automate. Evenimentele cu timp și cod identice pe același
  BMS sunt tratate ca unul singur, inclusiv după resetarea timpului.
  După înlocuirea fizică a unui BMS, reverifică asocierea MAC–ID și
  decide explicit dacă păstrezi identitatea logică anterioară.
- **NEEDS_REVIEW.** Verificarea interfeței publicate, pe desktop și pe mobil,
  cu o sesiune HUB reală. Verificarea producției a acoperit traseul de la
  ESP32 până la Supabase. Testele browserului au folosit date simulate.
