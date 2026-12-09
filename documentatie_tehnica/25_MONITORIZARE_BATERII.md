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
