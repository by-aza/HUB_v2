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
