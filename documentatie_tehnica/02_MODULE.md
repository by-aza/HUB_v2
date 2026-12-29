# Modulele HUB AUTO v2

## Domeniu și verificare locală — 03.11.2026

Inventarul a fost reconciliat cu sursele repository-ului principal. El descrie
implementarea statică și operațiile apelate de frontend; nu certifică autorizarea
efectivă, salvarea live sau comportamentul în browser. Acestea rămân **NEEDS_REVIEW**.
Confirmările de test LAB/producție datate din corp sunt dovezi istorice distincte.

## 1. Convenții

În acest document:

- **S** = citire (`SELECT`);
- **I** = creare (`INSERT`);
- **U** = actualizare (`UPDATE`/`UPSERT`);
- **D** = ștergere (`DELETE`);
- accesul menționat pentru checkout-ul curent este logica frontend inspectată static; catalogul DB istoric și limitele actuale sunt în `03_SUPABASE.md` și `04_ROLURI_SI_ACCES.md`.

## 2. Nucleu și autentificare

| Modul | Fișier principal | Rol | Date confirmate |
|---|---|---|---|
| Login | `modules/admin/login.html` | autentificare prin email sau poreclă; redirecționare pe rol | `auth_profiles` S; Supabase Auth sign-in; `audit_logs` I prin helper |
| Resetare parolă | `modules/admin/resetare-parola.html` | finalizează sesiunea de recovery Supabase | Supabase Auth U parolă |
| Dashboard HUB | `index.html` | navigare, alerte live (Centru de Alerte, Detailing, Constatări), monitorizare baterii, căutare globală | S din `auth_profiles`, `admin_announcements`, `bms_status`, `contracte`, `dezmembrari_items`, `dezmembrari_solicitari`, `detailing`, `constatari`; `devize` prin head count pentru verificarea conexiunii; citiri suplimentare la căutare prin helperul comun din `modules/manager/manager.js`, inclusiv `stoc_view_curent` |
| Timeout sesiune | `js/session-timeout.js` | logout după 30 minute pentru non-Admin | `auth_profiles` S; Supabase Auth sign-out |
| Audit comun | `js/audit.js` | expune `addAuditLog` | `audit_logs` I |

În checkout-ul local din 07.12.2026, tema de Crăciun se încarcă exclusiv în
[pagina de login](../modules/admin/login.html). Peisajul este SVG inline.
Comutatorul salvează preferința în `localStorage` sub cheia
`hub.login.christmasTheme`. În lipsa unei preferințe, tema pornește în
decembrie, după data dispozitivului. Dezactivarea restabilește stilul de bază,
iar `prefers-reduced-motion` păstrează scena statică.

Modalul „Actualizări Sistem” citește intrările manuale din `SYSTEM_UPDATES`
în [index.html](../index.html). Intrarea 7, „Modul nou — Solicitări Dezmembrări”,
este datată 07.12.2026. Intrarea anterioară și indicatorul de noutăți sunt păstrate.

Dashboardul nu este un backend intermediar: el interoghează direct Supabase.
Centrul de Alerte, Detailing și Constatări rămân live, cu citirile și actualizarea
periodică/Realtime existente. Cardurile inferioare din Birou & Financiar și
Service & Logistică conțin numai icon, titlu și descriere statică pentru navigare.
Au fost eliminate valorile live și interogările/abonările folosite exclusiv pentru
aceste carduri; citirile comune cu alertele și căutarea globală sunt păstrate.
Căutarea poate citi în continuare devize, avansuri, plăți, AWB și flotă, conform
permisiunilor; eliminarea contoarelor nu elimină aceste dependențe.

Din 09.12.2026, în checkout-ul local, „Baterii service” înlocuiește
alerta Generator din Centru de Alerte Directe. Cardul deschide dialogul
cu telemetrie și citește `bms_status` prin polling după autentificare.
Detaliile UI, hardware și limitele verificării sunt în
[Monitorizare baterii service](25_MONITORIZARE_BATERII.md).

Butonul „AI Chat” din header a fost eliminat. Data/ora, notificările, utilizatorul,
statusul online, grila și responsive-ul existente sunt păstrate. Noul card
„Clienți & Notificări” are descrierea „Clienți, mașini și termene”, ruta
`modules/devize/clienti-notificari.html` și permisiunea existentă `clienti_notificari`.
Modificarea descrie indexul local, fără a confirma versiunea publicată sau accesul
cu o sesiune Supabase reală (**NEEDS_REVIEW**).

## 3. Birou și devize

**Navigare și carduri BIROU — actualizare locală 15.11.2026.** În sidebar și în cardurile de navigare din
[index.html](../index.html), ordinea este: Deviz Estimativ → Evidență Avansuri →
Cereri de plată → Registru Telefoane → Deviz Final → Căutare Deviz → Evidență Facturi & Piese → Contracte →
Comenzi Piese SH → Clienți & Notificări (urmate în carduri de Manager Dashboard).
Vizibilitatea păstrează regulile de acces existente.
Culorile iconițelor și tooltip-ul sidebar-ului sunt descrise în
[regulile vizuale de navigare](DESIGN_SYSTEM_HUB.md#sidebar-hub--actualizare-locală-04112026).
Ordinea și cardurile sunt confirmate în sursa locală; versiunea publicată rămâne **NEEDS_REVIEW**.

### 3.1 Deviz estimativ

- fișier: `modules/devize/deviz.html`;
- permisiune UI: `deviz_estimativ`, cu fallback istoric `devize`;
- funcții: creare/editare deviz estimativ, piese în JSON, totaluri și tipărire;
- date: `auth_profiles` S; `devize` S/I/U;
- dependențe: audit, pagina `deviz-print.html`, `localStorage` pentru print.

### 3.2 Căutare devize

- fișier: `modules/devize/cautare_devize.html`;
- permisiune UI: `cautare_deviz`, fallback `devize`;
- date: `devize` S și `deviz_final_header` S;
- rol: căutare transversală în cele două generații de deviz.

### 3.3 Deviz final

- fișier: `modules/devize/deviz_final.html`;
- diagnostic: `saveDevizFinal()` raportează eșecurile de salvare către Diagnostic HUB, iar mesajul de eroare din antet este afișat mărit (vezi [06](06_DEPENDENTE_SI_INTEGRARI.md#diagnostic-hub--17122026));
- permisiune UI: `deviz_final`, fallback `devize`;
- citiri: `deviz_final_header`, `deviz_final_linii`, `constatari`, `devize`, `comenzi_piese_sh`, `auth_profiles` și fallback contextual `clienti_vehicule` → `clienti`;
- salvare obișnuită: RPC-ul atomic `save_deviz_final` validează și scrie antetul împreună cu toate liniile într-o singură tranzacție; pagina nu salvează documentul prin inserări/actualizări/ștergeri independente în aceste două tabele;
- funcții: creare manuală/import, linii ordonate pe secțiuni, reduceri, totaluri, legare la constatare și la o comandă de piesă folosită;
- dependențe: fluxul Constatare și modulul Comenzi piese SH.

**Corecție locală verificată în Chrome cu SDK/date simulate — 06.11.2026:**
la Enter/blur/Tab pe număr, completarea păstrează ordinea istoricului
`deviz_final_header` → `constatari` → `devize`, apoi caută în `clienti_vehicule`
modelul/VIN-ul lipsă și în `clienti` numele clientului legat. Completează numai
câmpurile goale, fără alegere arbitrară între vehicule duplicate; valorile manuale,
motorul istoric și legăturile `vehicle_id`/avans rămân păstrate. Citirile suplimentare
folosesc sesiunea existentă și RLS: Admin sau `clienti_notificari`; lipsa accesului
nu blochează istoricul și introducerea manuală. RLS/permisiunile nu au fost modificate.
Suita comună și limitele acceptanței sunt în
[stadiul EP](evidenta_piese/PLAN_EVIDENTA_PIESE.md#corecții-ux-locale--06112026).
Aceste corecții nu au fost publicate în această intervenție.

Conversia directă din Constatare se face prin RPC-ul atomic `create_deviz_final_from_constatare`, nu prin inserări independente din browser.

**Ciorne locale — prezente static în checkout-ul principal la 03.11.2026; origine LAB la 17.10.2026:** `modules/devize/deviz_final.html` folosește `js/local-deviz-drafts.js` și `css/local-deviz-drafts.css` pentru recuperare automată pe același dispozitiv/origin/profil de browser. Copiile JSON sunt separate pe proiect, utilizator autentificat și identitate de document, cu revizii/copie de tab distincte. Se păstrează inputurile, rândurile incomplete/ordonate, reducerile, legăturile SH și avansurile. Persistența locală nu reprezintă salvare în Supabase și nu elimină avertizarea pentru modificări nesalvate.

HUB, login pentru rolurile cu altă landing și pagina Manager oferă dialogul unic de recuperare plus intrarea temporară „Ciorne locale”, după profil și permisiunea Deviz final. Logout-ul de inactivitate cere flush înainte de sign-out; limita de 30 minute și regulile de autentificare/acces rămân cele existente. Recuperarea nu apelează RPC-uri de salvare și nu schimbă listele de devize salvate sau printul. Pentru documente salvate se verifică baza; conflictele cer inspecție și confirmare manuală, iar documentele șterse/inaccesibile păstrează ciorna fără recreare automată. Detalii, chei, lista fișierelor, testele și limitele sunt în `20_DEVIZ_FINAL_CIORNE_LOCALE_2026-10-17.md`.

### 3.4 Avansuri

- fișier: `modules/devize/avans.html`;
- permisiune UI: `avansuri`, fallback `devize`;
- date: `clienti_vehicule` S, `auth_profiles` S, `evidente_avansuri` S/I/U/D, `evidente_avansuri_plati` S/I/U/D;
- funcții: evidență avans per mașină, plăți multiple și arhivare/observații.

### 3.5 Plăți Manager

- fișier: `modules/devize/plati.html`;
- permisiune UI: `plati`; Managerul primește acces implicit în dashboard;
- date: `auth_profiles` S; `plati_manager` S/I/D;
- Managerul permite copierea IBAN-ului și actualizează cererea originală la `status='platit'`, cu `data_platii` și `platit_de`; nu execută transfer bancar. Statusul este comun cu pagina utilizatorului, vizibil acolo la următoarea citire/reîncărcare.

### 3.6 Contracte

- fișier: `modules/devize/contracte.html`;
- permisiune UI: `contracte`, fallback `devize`;
- date: `contracte` S/I/U;
- fișiere: încarcă fotografii/documente în bucket-ul public `documente_contracte`, apoi salvează URL-urile în JSON;
- particularitate: compresia imaginii are loc în browser înainte de upload.

### 3.7 Comenzi piese SH

- fișiere: `modules/devize/comenzi_piese_sh.html`, `js/comenzi_piese_sh.js`, `css/comenzi_piese_sh.css`;
- permisiune UI: `comenzi_piese_sh`;
- date: `auth_profiles` S, `comenzi_piese_sh` S/I/U, `deviz_final_linii` S;
- funcții: comandă, tranziții de status, curier/AWB, arhivare/restaurare și reordonare;
- statusuri confirmate: comandată, în tranzit, sosită, montată, incompatibilă, returnată, listată, anulată;
- ștergerea nu este oferită utilizatorului obișnuit; Admin o poate executa din modulul administrativ.

### 3.8 Clienți & Notificări

- documentație detaliată: [24_CLIENTI_NOTIFICARI.md](24_CLIENTI_NOTIFICARI.md);
- fișiere: `modules/devize/clienti-notificari.html`, `js/clienti-notificari.js`, `css/clienti-notificari.css`;
- stare: funcțional pe date reale Supabase (clienți, vehicule, termene, avansuri, istoric service, configurare și șabloane notificări); păstrează blocuri de cod demo/mock inactive în JS și controale ascunse în HTML;
- date principale:
  - `auth_profiles` S;
  - `clienti` S/I/U;
  - `clienti_vehicule` S/I/U;
  - `clienti_contacte` S/I/U;
  - `clienti_vehicule_termene` S/I/U;
  - `clienti_notificari_istoric` S/I/U;
  - `clienti_notificari_config` S/U;
  - `clienti_notificari_sabloane` S/U;
  - `evidente_avansuri` S/I/U/D (D exclusiv rollback compensator la crearea plății inițiale);
  - `evidente_avansuri_plati` S/I;
  - `constatari`, `constatari_departamente`, `devize`, `deviz_final_header`, `comenzi_piese_sh`, `ep_alocari`, `ep_factura_linii`, `ep_facturi` S;
- permisiuni de date: `clienti_notificari` și `clienti_notificari_config` în RLS;
- limită activă: programările sunt salvate în `clienti_notificari_istoric` cu statusul `programata`, dar expedierea automată (dispatch) nu este implementată în aplicație.

## 4. Service și formulare

### 4.1 Constatare v2

- fișiere: `modules/formulare/constatari_v2.html`, `js/constatari_v2.js`, `css/constatari_v2.css`;
- diagnostic: eșecurile de inițializare, încărcare și salvare, plus încărcarea inițială lentă, sunt raportate către Diagnostic HUB ([06](06_DEPENDENTE_SI_INTEGRARI.md#diagnostic-hub--17122026));
- permisiune UI: `constatari`;
- date:
  - `auth_profiles` S;
  - `audit_logs` S/I;
  - `clienti`, `clienti_contacte`, `clienti_vehicule` S/I;
  - `evidente_avansuri` S/U;
  - `constatari` S/I/U (include coloana `constatare_finala` și utilizarea `observatii` pentru recomandări client);
  - `constatari_departamente` S/I/U;
  - `constatari_asteptare_piese` S/I/U;
  - `constatari_repartizari` S/I/U;
  - `service_personal` S;
  - `deviz_final_header` S;
- RPC: `create_deviz_final_from_constatare`;
- funcții: căutare/creare client și vehicul, constatare pe departamente, repartizare, stare, așteptare piese, previzualizare și generare deviz final;
- repartizări structurate și sincronizare:
  - selectorii de responsabili din formular sincronizează automat tabela `constatari_repartizari` pe toate departamentele la crearea și salvarea fișei;
  - persoanele eliminate din selector sunt marcate inactive (`activ = false`, `retras_la = nowIso`), fără apel `DELETE`;
  - dacă o persoană eliminată este adăugată din nou, repartizarea anterioară este reactivată (`activ = true`, `retras_la = null`, `repartizat_la = nowIso`);
  - textul concatenat `constatari.responsabili` este menținut în paralel pentru compatibilitate retroactivă și afișare;
- flux birou constatare finală (verificat manual în browser live):
  - constatările mecanicului rămân în `constatari_departamente.constatari` (departamentul Mecanică);
  - biroul le importă manual prin buton dedicat, le reformulează și le salvează în `constatari.constatare_finala`;
  - modificările ulterioare făcute de mecanic în departament nu suprascriu textul final al biroului;
  - `constatari.observatii` este utilizat ca „Recomandări pentru client”;
- tipărire fișă tehnică (`modules/formulare/constatare-print.html` prin `localStorage`, verificat manual în browser live):
  - utilizează același fișier șablon cu două moduri de tipărire:
    - `mode=intrare` (implicit): formularul RAR de intrare, unde secțiunile de completat ale mecanicului („Defecțiuni constatate în timpul reparației” și „Recomandări pentru client”) rămân goale (grid gol pentru completare olografă);
    - `mode=electronic`: formularul electronic populează secțiunile cu constatarea finală redactată (`constatare_finala`) și recomandările pentru client (`observatii`);
  - limite format electronic:
    - maximum 14 linii nevide per secțiune (validat cu alertă și blocare tipărire la depășire);
    - grilă 7×2: câte 7 linii pe coloană (liniile 1–7 pe coloana stângă, liniile 8–14 pe coloana dreaptă);
    - transformarea în majuscule (`toLocaleUpperCase('ro-RO')`) are loc exclusiv la randarea pentru tipar, fără a modifica textul salvat în baza de date.

### 4.2 Detailing

- fișier: `modules/formulare/detailing.html`;
- permisiune UI: `detailing`, cu fallback istoric `constatari`;
- date: `auth_profiles` S; `detailing` S/I/U/D/UPSERT;
- funcții: programare, pachet, estimare, stare, start/final și observații.

### 4.3 Evidență AWB

- fișier: `modules/formulare/evidenta-awb.html`;
- permisiune UI: `awb`, fallback `magazie`;
- date: `auth_profiles` S; `evidenta_awb` S/I/U;
- funcții: colet, curier, client, piesă, preț, status, retur, arhivare;
- include cod pentru actualizare Realtime.

### 4.4 Telefoane clienți

- fișier: `modules/formulare/telefoane-clienti.html`;
- permisiune UI: `telefoane`, fallback `devize`;
- date: `telefoane_clienti` S/I/U/D;
- funcție: registru simplu de nume, telefon și notițe;
- include cod pentru Realtime.

### 4.5 Generator

- fișier: `modules/formulare/generator.html`;
- permisiune UI: `generator`, fallback `magazie`;
- date: `generator_logs` S/I/U;
- funcții: pornire/oprire sesiune, combustibil, durată și observații;
- include cod pentru Realtime.

### 4.6 Atelier Rapid

- fișiere: `modules/formulare/atelier_rapid.html`, `js/atelier_rapid.js`, `css/atelier_rapid.css`;
- permisiune UI: `atelier_rapid`;
- acces direct: utilizatorii care dețin exclusiv permisiunea `atelier_rapid` (fără alte module operaționale active și fără rol Admin) sunt redirecționați automat din dashboard direct către Atelier Rapid la autentificare; parametrul URL `?hub=1` permite deschiderea dashboardului normal;
- date:
  - `auth_profiles` S (profil propriu, verificat pentru permisiunea `atelier_rapid`);
  - `service_personal` S (rândurile active legate de `user_id = auth.uid()`);
  - `constatari_repartizari` S (repartizările active `activ = true`, `retras_la IS NULL`);
  - `constatari` S (mașini deschise `status NOT IN ('Finalizat', 'Arhivat')` unde utilizatorul are repartizare activă);
  - `constatari_departamente` S/I/U (citire pentru toate secțiile mașinii; INSERT/UPDATE strict pe departamentul propriu repartizat activ);
  - **Fără permisiune DELETE:** modulul nu conține nicio operație de ștergere;
- flux și interfață mobilă:
  - vehiculele sunt încărcate pe baza repartizărilor structurate active din `constatari_repartizari`;
  - **suport multi-departament:** un cont HUB poate fi asociat la multiple rânduri/departamente în `service_personal` (ex. Mecanică și Electrică); pe ecranul principal al mașinii apare **un singur card per vehicul**, semnalizând numărul de secții („N secții”) sau departamentul unic; în ecranul de detaliu este afișat un selector segmentat pentru comutarea între departamentele proprii;
  - câmpurile formularului și statusul sunt complet independente per departament;
  - **maparea exactă a câmpurilor în `constatari_departamente`:**
    - „Defecțiuni constatate” → `constatari`;
    - „Piese necesare” → `piese_materiale`;
    - „Ce am făcut / Observație pentru colegi” → `lucrari_efectuate`;
    - „Status departament” → `status` (`De făcut`, `În lucru`, `Așteptare piese`, `Finalizat`);
    - `updated_at` (timestamp actualizare), `actualizat_de` (`auth.uid()`);
  - **comportament status `Finalizat` per departament și triggerul `finalizat_la`:**
    - triggerul bazei `trg_atelier_dept_write_guard` gestionează automat timestamp-ul `finalizat_la`: la trecerea în `Finalizat` setează `now()`, la re-salvare în status `Finalizat` păstrează valoarea existentă, iar la schimbarea în alt status resetează la `NULL`; valoarea trimisă de client pentru `finalizat_la` este ignorată;
  - **control status vehicul și mașini închise:**
    - statusul global al mașinii (`constatari.status`) rămâne controlat exclusiv de birou;
    - mașinile cu status general închis (`Finalizat` sau `Arhivat` în `constatari`) sunt ascunse din listă și protejate la scriere (verificare preflight și respingere la nivel de RLS/trigger);
  - **sesiune și timeout:**
    - pagina nu încarcă scriptul de timeout de inactivitate (`session-timeout.js` nu este prezent), prevenind deconectarea mecanicilor în timpul lucrului;
    - ascultătorul de eveniment Supabase `SIGNED_OUT` (`onAuthStateChange`) redirecționează imediat utilizatorul către pagina de login la revocarea sesiunii sau la logout explicit.

## 5. Flotă

### 5.1 Lista mașini

- fișier: `modules/flota/lista_masini.html`;
- permisiune UI: `lista_masini`, fallback `flota`;
- date: `auth_profiles` S; `flota_auto` S/I/U;
- funcții: număr, VIN, marcă, șofer și termene RCA/ITP/rovinietă;
- dependență: funcția Edge de alerte citește aceleași date.

## 6. Stocuri și magazie

### 6.1 Consumabile

- fișier: `modules/stocuri/consumabile.html`;
- permisiune UI: `consumabile`, fallback `magazie`;
- date: `auth_profiles` S; `stoc_produse` S/I; `stoc_miscari` S/I; `stoc_view_curent` S;
- funcții: produse, intrări/ieșiri/ajustări, prag minim, export PDF;
- modificările destructive/corrections suplimentare există în Admin.

### 6.2 Piese în stoc din Google Sheets

- fișier: `modules/stocuri/piese_stoc.html`;
- permisiune UI: `piese_stoc`, fallback `magazie`;
- sursă: CSV public Google Sheets, parsare PapaParse și cache în `localStorage`;
- nu folosește Supabase;
- funcții: căutare/listare și inițiere conversație WhatsApp.

### 6.3 Evidență Facturi & Piese — frontend transferat, backend instalat

**Istoric HUB — candidat local verificat la 12.11.2026, `feature-responsive`.**
`buildPartHistory()` din `js/evidenta_piese.js` afișează autorul rezolvat din
UUID-ul salvat și exclusiv porecla HUB (`auth_profiles.porecla`),
prin adaptorul `js/evidenta_piese_api.js`. Porecla este cea disponibilă în profil
la citire; utilizatorul conectat nu este substitut pentru autorul unei acțiuni vechi.
Lipsa poreclei, o poreclă goală/numai cu spații, lipsa profilului sau refuzul citirii
păstrează registrul disponibil, cu „Autor necunoscut”, fără înlocuire cu numele
complet. Citirea cere numai `id,porecla`; poreclele sunt escapate HTML.

Orele provin din timestamp-urile înregistrate și se afișează în fusul local al
browserului, cu secunde. Evenimentele certe sunt ordonate descrescător; datele
lipsă/invalide apar la sfârșit cu „Data necunoscută”. Referințele legacy nu
primesc data facturii sau o oră inventată. Cantitatea disponibilă rămâne în
detalii, fără un eveniment artificial datat azi.

Înregistrarea facturii este numită explicit astfel: nu certifică momentul
creării unei linii. „Alocare înregistrată” include și sursele arhivate la zero;
mașina și cantitatea curentă rămân în detaliile alocării, fără a fi prezentate
drept conținutul acțiunii inițiale după corectări. Retururile și magazia afișează
autorul și momentul înregistrării; anularea folosește propriul autor și moment.
Datele comerciale ale returului și trimiterii rămân separate.

Autorul importului DF necesită
[migrarea aplicată în producție și proveniența DB](03_SUPABASE.md#ep-istoric-hub--12112026-aplicat-în-producție).
Frontendul funcționează și cu loader-ul anterior, afișând autor necunoscut la DF.
Pagina EP actualizează versiunile celor două scripturi pentru invalidarea cache-ului.

**Probe locale:** [ep_history_ui.cjs](../tests/ep_history_ui.cjs), **28 PASS** în
Chrome headless cu Auth/Supabase simulate, inclusiv operator EP, autori distincți,
profil/poreclă indisponibilă, citire refuzată, timestamp absent/invalid, fusuri orare diferite,
istoric retur și magazie. Regresii Chrome: **64 PASS** EP/DF, **23 PASS** eliberări,
**25 PASS** facturi și **79 PASS** factură/preț DF. Reluare cu Node ≥20,
Playwright în `NODE_PATH`, Chrome (`CHROME_BIN` opțional). Nicio salvare de test
nu accesează producția. **NEEDS_REVIEW:** acceptanță cu sesiuni reale și starea
publicării frontendului. Notele datate de mai jos păstrează stadiile anterioare.

**Validare timpurie a facturilor duplicate — verificată local la 12.11.2026.**
În formularul de factură nouă/editare, `findDuplicateInvoice()` reutilizează
`invoiceNumberKey()` / `normalizeInvoiceNumber()`: același furnizor și același
număr după eliminarea spațiilor marginale, comprimarea spațiilor și conversia
în majuscule; factura editată este exclusă. Verificarea folosește registrul deja
încărcat, la ieșirea din câmpul număr (Tab/click) și la schimbarea furnizorului.
Afișează inline „Această factură există deja la furnizorul selectat.” și marchează
câmpul invalid; corectarea furnizorului/numărului elimină imediat avertizarea.
Datele introduse și validarea de la salvare sunt păstrate; verificarea timpurie
nu afișează „Factura nu a fost salvată” și nu face interogări sau scrieri noi.
Probe: [ep_invoice_duplicate_ui.cjs](../tests/ep_invoice_duplicate_ui.cjs),
**56 PASS** în Chrome local cu transport simulat: creare/editare, normalizare,
schimbări de furnizor, corectare, resetarea formularului și salvare.

- La transferul surselor LAB v2.3 pe `feature-responsive`, din 05.11.2026,
  backendul EP era instalat și verificat read-only, iar publicarea frontendului
  era restantă.
- Runtime: pagina/CSS/JS EP, `js/evidenta_piese_api.js`, `js/ep_df_import.js` și
  deltele punctuale HUB/Admin/DF/print; destinația folosește configurația sa existentă.
- În sidebar și carduri: **BIROU, imediat după Căutare Deviz**, accent turcoaz al iconului, fără badge NEW; descrierea cardului este „Facturi, alocări și retururi”, fără mărirea cardului sau a grilei,
  fără intrare în SERVICE sau duplicare; linkul `.ep-back-hub` este păstrat.
- Admin are acces automat; ceilalți necesită JSON boolean `evidenta_piese: true`.
  Bifa este adăugată prin mecanismul existent Admin; autentificarea nu este schimbată.
- Candidatul include registre persistente, alocări parțiale, retururi/trimitere în
  magazie, implicit Admin și import real în DF cu snapshot istoric/idempotency;
  contractele instalate corespund adaptorilor, conform [verificării DB](03_SUPABASE.md#ep-productie-verificat-20261105).
- **Candidat local 06.11:** resetare atribuire, anulare trimitere, eliminare de linii
  după eliberare și ștergere explicită a facturilor nefolosite, cu audit și
  protecțiile DF/retur păstrate. Necesită
  migrarea nouă, încă neaplicată; [reguli, teste și limite](evidenta_piese/PLAN_EVIDENTA_PIESE.md#resetare-atribuire-și-anulare-magazie--candidat-local-06112026).
- Probe locale statice/Chrome cu transport simulat și PostgreSQL izolat, distincte
  de verificarea read-only a producției la 05.11; acceptanța
  live rămâne **NEEDS_REVIEW**. [Stadiu și limite](evidenta_piese/PLAN_EVIDENTA_PIESE.md),
  [manifestul exact de transfer](../HANDOFF_CODEX.md).

#### Citire facturi cu AI

În modalul **Factură nouă**, butonul **✨ Citește cu AI** acceptă o imagine
JPEG sau PNG de maximum 3,75 MB prin selector, drag-and-drop sau lipire.
**Citește și completează** cere extragerea din [funcția Vercel pentru
Gemini](06_DEPENDENTE_SI_INTEGRARI.md#extragere-facturi-cu-gemini), apoi
precompletează formularul existent. Un formular cu date introduse se
înlocuiește doar după confirmare.

- **Atribuiri:** operatorul adaugă mașini și liste de poziții, de exemplu `1, 3, 5`.
  HUB normalizează și validează înmatriculările și respinge pozițiile invalide,
  duplicate sau în afara listei extrase. Atribuirile explicite au prioritate.
  Celelalte poziții preiau înmatricularea implicită dacă este completată.
  Cu implicitul gol, acestea rămân neatribuite.
- **Verificare:** o potrivire unică în registru după CUI sau nume permite
  selectarea automată a furnizorului. Operatorul selectează furnizorul când
  potrivirea e incertă. Pozițiile păstrează ordinea tipărită. Valorile lipsă sau
  incerte sunt semnalate, iar o cotă TVA necitită trebuie completată explicit.
  Pentru facturi în RON cu linii complet calculabile, HUB compară la ban totalurile
  de achiziție net, TVA și brut cu totalurile tipărite citite cu încredere.
  O diferență afișează un avertisment. Totalurile HUB se calculează din linii.
- **Salvare:** precompletarea reactivează verificarea duplicatului după furnizor și
  număr. Operatorul verifică rezultatul și apasă **Salvează factura**, care rulează
  validările existente și apelează `ep_save_invoice`. Extragerea și precompletarea
  nu salvează factura.

Surse UI: [modal](../modules/stocuri/evidenta_piese.html),
[logică EP](../js/evidenta_piese.js) și [stiluri EP](../css/evidenta_piese.css).

**Confirmat live în Vercel Preview de utilizator:** extragerea unei facturi
INTERCARS cu 5 poziții, prețuri unitare nete corecte după discounturi, atribuiri
către mai multe mașini și poziții rămase neatribuite. Au fost confirmate
avertismentul de factură duplicată, avertismentul pentru o diferență față de
totalurile tipărite de 0,01 RON și absența salvării automate.

**Confirmat de utilizator în Preview după integrarea Setărilor AI (30.12.2026):**
extragere reușită cu atribuiri pe mașini, înregistrarea automată a consumului și
afișarea raportului și a configurației în [Admin → Setări AI](#setari-ai).

**Acceptanță restantă:** testarea facturilor altor furnizori și acceptanța în
producție. OpenRouter este o extindere viitoare: nu există adaptor și nu poate
fi selectat.

### 6.4 Comenzi piese — placeholder

`modules/stocuri/comenzi_piese.html` conține doar o interfață incompletă și marcaj HTML problematic. Nu a fost identificat un flux de date activ. Modulul funcțional pentru comenzi este `comenzi_piese_sh`.

## 7. Dezmembrări

### 7.1 Interfață desktop

- fișiere: `modules/stocuri/dezmembrari.html`, `js/dezmembrari.js`, `css/dezmembrari.css`;
- permisiune UI: `dezmembrari_manage`;
- date: `dezmembrari_items` S/I/U; `dezmembrari_photos` S/I/U/D; `auth_profiles` S;
- funcții: vehicule, motoare, cutii, piese, preț, locație, fotografii, stări, publicare și operații de management;
- pe ecran mic pagina redirecționează către captura mobilă.

### 7.2 Captură mobilă

- fișiere: `modules/stocuri/dezmembrari_capture.html`, `js/dezmembrari_capture.js`, `css/dezmembrari_capture.css`;
- permisiune de date: `dezmembrari_capture` sau `dezmembrari_manage`/Admin;
- date: `auth_profiles` S, `dezmembrari_items` I și cleanup D condiționat, `dezmembrari_photos` S/UPSERT;
- Edge: upload, URL semnat, OCR și operații asupra fotografiilor.

Fotografiile sunt proiectate ca private în Google Drive/Cloudflare R2 și sunt referite prin metadate în Supabase.

### 7.3 Solicitări Dezmembrări

Registrul operațional are propria pagină,
[solicitari_dezmembrari.html](../modules/stocuri/solicitari_dezmembrari.html),
cu [JS](../js/solicitari_dezmembrari.js) și [CSS](../css/solicitari_dezmembrari.css)
dedicate. Din Centrul de Alerte al HUB se intră prin cardul cu contoarele
„Nepreluate” și „În căutare”. În checkout-ul local din 07.12.2026, registrul
afișează implicit solicitările active. Indicatorii filtrează după status,
iar arhiva are căutare separată. Pe ecrane late se afișează lista și dosarul
în proporție de aproximativ 35/65. Sub 1100 px, lista și dosarul se afișează
pe rând. Dosarul prezintă distinct observațiile generale, linkurile HTTP(S)
din observații, progresul verificării pieselor și cronologia restrânsă
implicit. Preferințele Push rămân disponibile pe dispozitiv.
Registrul are propriul model de date, separat de inventarul de la §7.1–7.2.
Consultă [fluxul](05_FLUXURI_PRINCIPALE.md#solicitări-dezmembrări),
[accesul](04_ROLURI_SI_ACCES.md#acces-la-solicitări-dezmembrări) și
[stadiul validării](08_RECOMANDARI.md#todo--validări-solicitări-dezmembrări-push-și-autentificare).

## 8. Administrare

### 8.1 Panou Admin principal

`modules/admin/admin.html` este o pagină foarte mare cu taburi pentru:

- megafon/anunțuri (`admin_megafon`);
- alerte și flotă (`admin_alerte`);
- devize (`admin_devize`);
- consumabile (`admin_consumabile`);
- echipe/service (`admin_echipe`); include gestionarea personalului pe departamente și asocierea conturilor HUB:
  - selector opțional de cont HUB pentru fiecare rând de personal;
  - crearea unei persoane noi setează întotdeauna `user_id = NULL` (nu se mai leagă automat de administratorul logat);
  - același cont HUB poate fi asociat la multiple departamente doar pentru aceeași persoană (același nume normalizat);
  - partajarea unui cont între persoane diferite este blocată în UI cu mesaj de eroare;
  - tabela `service_personal` nu are permisiune DELETE acordată;
- dezmembrări (`dezmembrari_manage`);
- audit (`admin_audit`);
- utilizatori și permisiuni (`admin_useri`);
- Notificări Push, tab rezervat Adminului (`rol_id = 1`). Vezi [setările de expediere](06_DEPENDENTE_SI_INTEGRARI.md#hub-web-push).
- [Setări AI](#setari-ai) (`tab-ai`, secțiunea `sectiune-ai`): exclusiv Admin (`rol_id = 1`), fără bifă în Gestionare Useri;
- Diagnostic HUB (`tab-diagnostic`, secțiunea `sectiune-diagnostic`, după Audit Log): exclusiv Admin (`rol_id = 1`), fără bifă în Gestionare Useri. Citește `hub_diagnostic`; arată trei carduri cu incidentele distincte din ultimele 24 h (SCĂZUTĂ / MEDIE / MARE), filtre (perioadă, utilizator, modul, severitate, căutare), cel mult 200 de rânduri și detalii expandabile. Se reîmprospătează la 15 s numai cât tabul și pagina sunt vizibile; opțiunile de utilizator se iau din `auth_profiles`. Contractul de date este în [03](03_SUPABASE.md#diagnostic-hub-v1--17122026);
- TODO; vizibil și accesibil exclusiv Adminului (`rol_id = 1`), fără permisiune separată în `auth_profiles.permissions` și fără bifă TODO în Gestionare Useri. Utilizatorii non-Admin nu văd tabul și nu îl pot deschide direct; tentativa de acces direct îi redirecționează către primul tab Admin permis. Regula de acces frontend este detaliată în [04, §6](04_ROLURI_SI_ACCES.md#6-acces-în-admin).

Setări AI accesează datele numai prin RPC. Date accesate: `service_personal` S/I/U, `auth_profiles` S/U, `devize` S/U/D, `deviz_final_header` și `deviz_final_linii` S/D, `dezmembrari_items` S, `todo_tasks` CRUD, `audit_logs` S, `hub_diagnostic` S, `stoc_produse` S/U, `stoc_miscari` S/D, `admin_announcements` CRUD, `comenzi_piese_sh` S/U/D, `config_alerte` S/U și `flota_auto` S/U.

<a id="setari-ai"></a>

#### Setări AI

Interfața folosește [logica dedicată](../js/admin_ai.js) și numai RPC-urile
`ai_admin_*` din [contractul de date](03_SUPABASE.md#setari-consum-ai).

- **Consum:** cost estimat în USD, cereri și tokeni de intrare, ieșire și
  gândire pentru ziua curentă, luna curentă și total; totaluri zilnice (ultimele
  62 de zile) și lunare. Preview, Production și Development se văd separat.
  Consumul necunoscut se afișează distinct de zero.
- **Istoric:** ultimele 100 de cereri din toate mediile, cu data, utilizatorul
  (porecla, apoi emailul), funcția, modelul, mediul, statusul, tokenii și costul.
- **Configurare:** activarea citirii facturilor, furnizorul (Gemini), modelul,
  instrucțiunile suplimentare (gol implicit, maximum 2000 de caractere) și
  tarifele pe model. **Setările sunt comune pentru Preview și Production.**
  Un tarif nou se aplică numai cererilor viitoare. Model gol înseamnă modelul
  implicit al serverului.
- **Istoric importat:** totalul din 29.12.2026 este marcat ca import din Google
  AI Studio, intră în totaluri și nu apare ca cereri sau utilizatori individuali.

### 8.2 Panou control alternativ

`modules/admin/panou_control.html` este o interfață separată/mai veche pentru administrarea utilizatorilor. În checkout-ul curent, verificarea frontend acceptă `rol_id = 1` **sau** `permissions.panou_control === true`. În `admin.html`, verificarea pentru lista utilizatorilor acceptă Admin **sau** `permissions.admin_useri === true`, iar tabul este mapat la `admin_useri`. Regula de business rămâne Admin-only; autorizarea DB nu este dovedită de aceste condiții. Constatarea Admin-only în codul LAB din 22.10 rămâne istoric distinct, vezi [04](04_ROLURI_SI_ACCES.md).

Admin poate edita profilurile existente, rolurile și permisiunile prin operațiile implementate. În ambele interfețe, butoanele de **creare și ștergere utilizatori sunt placeholder-uri**, cu mesaj „Funcționalitate viitoare”; nu creează și nu șterg conturi. Procedura de creare a conturilor nu este documentată aici și nu se deduce din aceste butoane. Coexistența interfețelor cere păstrarea regulilor coerente.

## 9. Manager Dashboard

- fișiere active: `modules/manager/manager.html`, `modules/manager/manager.css`, `modules/manager/manager.js`; integrarea din `index.html` deschide această pagină;
- acces: rol Admin, rol Manager sau permisiunea `manager_dashboard`;
- date citite: `deviz_final_header`, `evidente_avansuri_plati`, `evidenta_awb`, `stoc_view_curent`, `detailing`, `constatari`, `constatari_asteptare_piese`, `generator_logs`, `plati_manager`, `comenzi_piese_sh`, `dezmembrari_items`;
- date scrise: statusul și metadatele plăților din `plati_manager`;
- funcții: indicatori și grafic pe șase luni, tab operațional, cereri de plată integrate, copiere IBAN și marcarea plătit pe cererea originală;
- valoare devize: `SUM(Number(total_manopera || 0) + Number(total_piese || 0))` din `deviz_final_header`, după `data_deviz`; nu folosește `total_general` și nu reprezintă încasări, venit contabil sau profit;
- avansuri: `SUM(suma)` din `evidente_avansuri_plati`, după `data_platii`, indicator separat, fără adunare peste devize;
- căutare: motorul comun `HubGlobalSearch` din Manager JS, reutilizat de HUB în modul `data-hub-search-only`, cu surse și permisiuni pe categorii;
- Dezmembrări: count exact pentru De completat (`draft`), evidențiat, și Gata de publicare (`ready`); numai Admin/gestiune completă, cu navigare la modul;
- Necesită atenție: fișe în așteptare/urgente, stoc invalid sau la/sub prag, piese SH nepotrivite, plăți neefectuate; lipsa surselor este marcată, fără valori fictive;
- stare locală: Managerul integrat și motorul comun de căutare sunt prezente în sursele curente; graficele folosesc DOM/CSS prin `renderTrend`, fără Chart.js, iar lipsa datelor are stări explicite. Browserul și publicarea rămân NEEDS_REVIEW;
- istoric LAB: înlocuirea vechiului Manager și testarea manuală pe mai mulți utilizatori raportată pozitiv la 16.10.2026 rămân dovezi ale acelui mediu. Detalii în documentele 18 și 19.

## 10. Dependențe funcționale între module

| Sursă | Consumator | Legătură confirmată |
|---|---|---|
| Clienți/vehicule | Constatare, Avansuri, Notificări | ID client/vehicul și număr de înmatriculare |
| Constatare | Deviz final, Dashboard | FK și RPC atomic către Deviz final; contoare live în zona superioară a dashboardului |
| Comenzi piese SH | Deviz final | linie de deviz poate referi comanda folosită |
| Avansuri | Clienți & Notificări, Manager | vehicul și plăți |
| Produse + mișcări | Consumabile, Dashboard (alertă stoc), Manager | view-ul `stoc_view_curent` |
| Flotă | Dashboard (căutare), Edge alerte | căutare după vehicul; date expirare și șofer pentru alertele Edge |
| Fotografii dezmembrări | Edge Function | metadate DB + obiecte private externe |
| Toate modulele majore | Dashboard/Admin audit | căutare globală, alerte pentru modulele din zona superioară și jurnalizare, unde helperul este inclus |

Nu există o dependență de cod între proiectul React de referință și aplicația principală.

## Actualizare 15.10.2026 — Deviz final și Avansuri

În checkout-ul principal, Deviz final are bifa **Include avans** și butonul **Importă Avans**. Avansul ales este păstrat ca linie `sectiune = 'avans'`, cu `avans_id` și sumă pozitivă; piesele rămân separate. Căutarea este prin RPC, iar salvarea obișnuită folosește RPC-ul atomic `save_deviz_final`. Printul afișează secțiunea AVANS și cele trei totaluri numai când există avans. Conversia din Constatare folosește în continuare RPC-ul ei.

Înregistrările din `evidente_avansuri` pot avea mai multe plăți. Un avans nou primește eligibilitate la INSERT prin trigger; un avans istoric cere reconciliere, iar plățile noi nu rescriu singure devizul salvat. Marcajul `✓ Inclus în DF-XXX` în Clienți & Notificări nu există în codul verificat. Paginile Deviz final/print din LAB conțin fluxul nou. Descrierea istorică prin acces direct S/I/U/D a fost reconciliată în §3.3: salvarea obișnuită folosește RPC-ul atomic, iar conversia din Constatare are RPC-ul separat.

## 11. Demonstrație independentă — fără integrare în HUB

[Registru lucrări demonstrativ](test_ai/registru-lucrari.html) se află în `documentatie_tehnica/test_ai/`, nu în `modules/`. Este o pagină independentă cu opt lucrări fictive locale, filtre, KPI și detalii în memorie. Nu folosește Supabase, nu persistă modificări și nu este integrată în navigația HUB. Nu reprezintă un modul activ, o funcție livrată sau un model de autorizare; nu se confundă cu pagina Clienți & Notificări, care are operații reale.
