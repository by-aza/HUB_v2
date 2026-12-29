# Dependențe și integrări

## HUB Web Push

### Abonamente și service worker

Preferințele din clopoțelul Solicitări Dezmembrări se aplică pe dispozitiv.
[Clientul Push](../js/hub-push.js) folosește un context securizat, solicită
permisiunea browserului la acțiunea utilizatorului și abonează dispozitivul
prin Push API cu cheia publică VAPID. Funcția Edge
[`hub-push-subscriptions`](../supabase/functions/hub-push-subscriptions/index.ts)
validează JWT-ul și originea exactă. Pentru citire și activare verifică și
accesul la modul. Dezactivarea șterge abonamentul propriu de pe server și îl
dezabonează din browser, inclusiv după retragerea accesului la modul.
La logout manual sau prin timeout, o pagină Solicitări care primește
schimbarea sesiunii încearcă să dezaboneze local abonamentul cunoscut.
Logout-ul din altă pagină poate lăsa abonamentul activ dacă Solicitări este
închisă sau dezabonarea eșuează. În acest caz, la dispatch activ pot apărea
notificări generice după logout. Dezactivarea din clopoțel este operația
care șterge rândul de pe server. Pagina Solicitări nu încarcă propriul
script de timeout de inactivitate.

[`/sw.js`](../sw.js) este înregistrat cu scope `/` și gestionează Push.
Afișează mesaje generice, fără date de vehicul, piese sau observații.
Opțiunea de persistență se transmite ca `requireInteraction` către browser.
La eșecul afișării cu pictogramă, workerul încearcă fără pictogramă.
La click, focalizează o filă care afișează deja dosarul sau deschide
pagina Solicitări cu `?request=<id>` pe aceeași origine. Dacă sesiunea
lipsește, pagina redirecționează la login cu destinația în `returnTo`.
După autentificare, loginul păstrează ID-ul și revine la dosar dacă
profilul permite accesul și solicitarea este vizibilă prin RLS.
Workerul gestionează notificările, fără cache offline.

Prototipul [`/web-push-test/`](../web-push-test/index.html) folosește
propriul worker cu scope `/web-push-test/`, tabelul `web_push_test_subscriptions`
și funcția `web-push-test-send`. Abonamentele prototipului sunt independente de
cele HUB descrise în [catalogul Supabase](03_SUPABASE.md#date-și-rpc-pentru-hub-web-push).

### Expediere, moduri și izolare

Evenimentele eligibile din istoricul solicitărilor și reminderele sunt puse
în coadă de baza de date. `pg_net` apelează server–server funcția Edge
[`hub-push-dispatch`](../supabase/functions/hub-push-dispatch/index.ts) cu
un secret dedicat. Dispatcherul revendică loturi eligibile prin RPC,
transmite prin Web Push cu VAPID și elimină abonamentele expirate la
răspunsurile HTTP 404/410. Folosește urgența `high` și TTL de **300 de
secunde**. Acceptarea de către serviciul Push confirmă preluarea mesajului
pentru livrare, iar afișarea pe dispozitiv se validează separat.

Tabul „Notificări Push” din Admin controlează modul global și are comutatoare
pentru modul și fiecare eveniment. Setările sunt comune, cu verificare
server-side a rolului Admin.

| Mod | Destinatari |
|---|---|
| `OFF` | Expedierea este oprită. |
| `TEST` | Abonamentele eligibile ale administratorului activ selectat. |
| `LIVE` | Conturile active cu acces la modul și abonament activ în mediul eligibil, conform evenimentului. Actorul evenimentului este exclus. |

Preview și Production au liste disjuncte de origini HTTPS exacte și
comutatoare de dispatch server-side independente. Pentru evenimentele
imediate, mediul rezultă din originea acțiunii. Pentru remindere, rezultă
din originea salvată la crearea solicitării. Dispatcherul respinge
originile necunoscute sau ambigue și selectează abonamente numai din
mediul și lista de origini autorizate aferente. Modul `LIVE` este o setare de
destinatari și respectă comutatorul de dispatch al fiecărui mediu.
La verificarea din 06.12.2026, modul global era **`OFF`**. Citirea Supabase
Production din 07.12.2026 a confirmat modul global **`LIVE`**, modulul activ
și comutatorul de verificare activ. Starea comutatorului Edge de Production
și livrarea end-to-end rămân de confirmat pentru această configurare.

### Evenimente și remindere

| Eveniment | Destinatar în `LIVE` |
|---|---|
| `request-created` | Colegii eligibili, cu excluderea autorului solicitării. |
| `request-claimed` | Autorul solicitării. |
| `part-observation-changed` | Responsabilul solicitării. |
| `part-status-updated` | Responsabilul solicitării. |
| `search-completed` | Autorul solicitării, când căutarea trece în `checked`. |
| `request-unclaimed-reminder` | Colegii eligibili, cu excluderea autorului solicitării. |

O salvare care schimbă și statusul, și observația unei piese produce cel
mult o notificare. Statusul are prioritate când comutatorul său este activ.
Prima vizualizare, finalizarea și redeschiderea apar numai în cronologie.
O reverificare după redeschidere produce un nou eveniment `checked`, cu ID
propriu. Deduplicarea continuă pe eveniment, prag și endpoint, iar
destinatarul rămâne autorul eligibil al solicitării. Redeschiderea păstrează
responsabilul și nu repornește reminderele de nepreluare.

Jobul `hub-push-unclaimed-reminders` rulează la fiecare minut și caută
solicitările încă nepreluate, fără responsabil, la cele două praguri calculate
de la creare. Consideră doar pragurile scadente după intrarea în vigoare a
setărilor. Coada deduplică fiecare prag pentru aceeași solicitare, iar
dispatcherul verifică din nou eligibilitatea chiar înainte de expediere.
Pragurile operaționale de **15 și 30 de minute** au fost restabilite și
confirmate prin citire read-only în Supabase Production. Vezi
[validările și restanțele](08_RECOMANDARI.md#todo--validări-solicitări-dezmembrări-push-și-autentificare).

## Extragere facturi cu Gemini

Panoul EP trimite `POST /api/invoice-extract` către o funcție Node.js din același
proiect Vercel. Funcția din [api/invoice-extract.mjs](../api/invoice-extract.mjs)
primește o singură imagine JPEG/PNG în câmpul `image` din `multipart/form-data`.
Verifică tipul și semnătura binară, limita de 3,75 MB pentru fișier și de 4 MB
pentru întreaga cerere. Imaginea este procesată în memorie și transmisă inline
către Gemini `generateContent`. HUB nu scrie imaginea în Storage, pe disc sau în DB.

| Variabilă Vercel | Rol |
|---|---|
| `GEMINI_API_KEY` | Secret folosit numai pe server pentru autentificarea la Gemini. |
| `SUPABASE_URL` | URL-ul proiectului Supabase care emite sesiunea HUB. |
| `SUPABASE_ANON_KEY` | Cheia publică `anon` sau `publishable` a aceluiași proiect. |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret numai pe server, pentru setări și consum AI. Acceptă cheia `service_role` sau o cheie `sb_secret_…`. |

Cele patru variabile de mai sus sunt obligatorii; lipsa oricăreia produce 503.
`GEMINI_MODEL` este opțională (implicit `gemini-3.1-flash-lite`), iar modelul
salvat în Admin are prioritate. `VERCEL_ENV`, furnizată de Vercel, separă
consumul `production` / `preview`; orice altă valoare devine `development`.
Preview și Production folosesc **aceeași bază Supabase**. Migrarea
[`20261229120000_ai_settings_usage.sql`](03_SUPABASE.md#setari-consum-ai)
trebuie să existe înaintea funcției.

Browserul transmite tokenul sesiunii HUB ca `Authorization: Bearer …`. Funcția
verifică utilizatorul la Supabase `/auth/v1/user` și citește
`id, rol_id, permissions` din `auth_profiles` cu același token și cheia publică.
Accesul cere Admin (`rol_id = 1`) sau valoarea booleană
`permissions.evidenta_piese === true`. Cheia Gemini este trimisă doar către Google,
iar cheia server Supabase doar către proiectul Supabase; niciuna nu ajunge în browser.

**Setări și consum:** după validarea imaginii și înainte de apelul Gemini,
serverul apelează `ai_usage_start`, care verifică activarea, stabilește modelul
și instrucțiunile și deschide înregistrarea. Funcționalitate dezactivată: 403
`AI_DISABLED`; setări sau înregistrare indisponibile: 503. În ambele cazuri
Gemini nu este apelat. După răspuns, `ai_usage_finish` închide înregistrarea cu
succes sau cod de eroare. Dacă închiderea eșuează, factura citită se returnează,
iar rândul rămâne `pending`, cu consum necunoscut.

Tokenii provin din `usageMetadata`. Un câmp absent este 0 numai când totalul
raportat confirmă suma; altfel rămâne necunoscut. Costul este o estimare din
tarifele salvate (gândirea la tariful de ieșire); discounturile pentru cache nu
sunt aplicate și valoarea nu înlocuiește factura Google.

**Instrucțiuni:** regulile obligatorii de extragere și schema răspunsului rămân
în cod și sunt trimise primele. Textul opțional din Admin se adaugă după ele, ca
note care nu le înlocuiesc; validarea server-side a răspunsului nu se schimbă.

**Contract:** succesul returnează `{ invoice: { header, supplier, lines, printedTotals, uncertainFields } }`.
Antetul include numărul, data ISO și moneda. Furnizorul are denumire și CUI.
Fiecare poziție include descrierea, codul piesei, cantitatea, cota TVA și
`netUnitPriceAfterDiscount`, ca preț unitar fără TVA după discountul pe linie.
Instrucțiunile fixe cer citirea datelor tipărite, ignorarea adnotărilor și
`null` pentru valori absente ori ilizibile. Nu se repartizează reducerile
globale pe poziții. Totalurile net, TVA și brut se citesc de pe factură.
Valorile zecimale rămân șiruri pentru a păstra precizia. Funcția validează
formatul câmpurilor, cota TVA și lista câmpurilor incerte. Respinge
răspunsurile trunchiate sau incomplete, inclusiv când numărul pozițiilor
returnate diferă de numărul pozițiilor identificate.

**Remediere Preview:** eroarea Gemini HTTP 400 `INVALID_ARGUMENT` observată în
Preview a fost rezolvată prin eliminarea `maxItems` din `responseJsonSchema`.
Limita server-side `MAX_LINES = 100` rămâne activă. Proba locală cu răspunsuri
simulate a acceptat 100 de poziții și a respins 101.

**Diagnostic:** pentru un răspuns HTTP eșuat de la Gemini, jurnalul serverului
include statusul HTTP, codul Gemini și, când e recunoscut, motivul. Mesajul
sanitizat provine dintr-o listă de texte fixe. Logul exclude corpul brut al
răspunsului, cheile, tokenurile, imaginile și datele facturilor. Funcția
returnează către UI erori controlate pentru cotă, timeout și răspuns incomplet
sau invalid. [Fluxul operatorului, probele Preview și restanțele](02_MODULE.md#citire-facturi-cu-ai).
Probele locale: [endpoint](../tests/ai_invoice_usage.cjs) și
[migrare](../tests/ai_settings_db.cjs), fără apeluri live.

## Dependențe locale — reconciliere statică la 03.11.2026

Managerul și căutarea comună sunt încărcate din sursele `modules/manager/`, inclusiv
de `index.html`. Ciornele au helperul `js/local-deviz-drafts.js` și CSS-ul comun,
cu integrare în HUB/login/Manager/Deviz Final. Evidență Piese încarcă propriile
resurse și operează numai date DEMO în memorie; inventar în [02](02_MODULE.md).

**Artefacte LAB absente aici:** `js/auth-security.js`, `js/turnstile-config.js`,
`js/turnstile.js`, `supabase/auth-security-lab/` și `supabase/functions/hub-login/`.
Helper-ele `hubMergePermissionFlags`, `hubProfileLabels`, `hubAttachActorLabels`
și wrapper-ul `HubTurnstile` sunt dependențe consemnate pentru LAB în 21–22.10,
fără consumatori în sursele runtime curente inspectate. Nu se importă sau recreează
prin această reconciliere. `Pagini NOI HUB_v2/` este material extern istoric absent,
inclusiv subfolderul `Pagini NOI HUB_v2/CLIENTS & REMINDERS/`.

Catalogul RLS, Storage, cron/Edge și disponibilitatea serviciilor din secțiunile
datate următoare sunt dovezi istorice; starea live, autorizarea DB, browserul și
publicarea sunt **NEEDS_REVIEW**. Configurația Vercel locală arată doar antete cache HTML.

## Dependențe confirmate la închiderea activării — 21.10.2026

Politicile publice și ACL-urile auditate sunt aliniate între LAB/producție; 36 tabele au RLS activ. Graful istoric de mai jos rămâne util, dar stările „fără RLS” nu mai sunt actuale. Inventarul autoritativ este [22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md](22_STADIU_RLS_SI_DIRECTIE_SIMPLITATE.md).

1. Sursa bife/roluri este auth_profiles/auth_roles, cu scriere Admin-only; SELECT anonim rămâne compatibil cu loginul existent. Nu se reactivează AUTH avansat.
2. stoc_view_curent este VIEW invoker peste stoc_produse și stoc_miscari, fără RLS propriu.
3. Constatări → departamente / intervale / repartizări → service_personal și audit; C&N furnizează client_id/vehicle_id. Personalul arhivat poate fi necesar istoricului. Responsabilii editabili nu sunt operații de scriere în constatari_repartizari.
4. Deviz Final → evidente_avansuri → evidente_avansuri_plati; avans_id unic, FK RESTRICT, antetul/liniile și totalurile se scriu atomic. private.deviz_final_avans_review permite citirea numai a avans_id/status pentru RPC; resolverul și funcțiile existente nu au fost modificate.
5. Căutarea devizelor, C&N, Manager și Comenzi SH au citiri contextuale, fără a primi implicit scrierea financiară; vezi matricea 09.
6. cron producție → trimite-alerte → Google Apps Script: clientul Supabase backend identificat folosește service_role și nu preia sesiune HUB. RLS al config_alerte nu întrerupe această citire backend. Sursa Apps Script de pe alt cont rămâne inaccesibilă; nu s-a trimis email.
7. Storage Contracte este independent de tabel: bucket public/politici publice numai în producție, absent în LAB. Nu se presupune echivalență sau PASS funcțional Storage din PASS-ul tabelului.
8. Frontendul LAB mixt apelează helper-e pasive de bife/etichete chiar cu flag-ul AUTH avansat false. La sincronizare se reconciliază dependențele, fără ștergere arbitrară a helperului și fără activarea AUTH/Turnstile; inventar 23.

Nu se propune sau instalează nicio integrare nouă. Nu s-au schimbat Edge, cron, Apps Script, Storage, frontend sau configurații în această sarcină.

## Dependențe Dashboard HUB — actualizare locală 15.11.2026

Eliminarea citirilor exclusive pentru cardurile inferioare nu elimină
dependențele căutării comune sau ale alertelor live. Delimitarea actuală este
în [02, §2](02_MODULE.md#2-nucleu-și-autentificare); matricea din arhiva de mai jos
rămâne o descriere istorică.

## Diagnostic HUB — 17.12.2026

Raportarea tehnică folosește clientul comun `js/hub-diagnostic.js` (`window.HubDiag.report` și `markReady`) și RPC-ul
`hub_diag_report`; schema și regulile sunt în [03](03_SUPABASE.md#diagnostic-hub-v1--17122026).

| Consumator | Evenimente raportate |
|---|---|
| `modules/devize/deviz_final.html` | operația `salvare_deviz_final`: `EPQ01` cu identificatori și cantități (`low`); validări locale și erori de business (`low`); erori neașteptate (`medium`) și critice (`high`); încărcare lentă. Clientul este `sb`, expus ca `window.supabaseClient`. |
| `js/constatari_v2.js` | `initializare`, `incarcare_date`, `salvare_constatare`, `salvare_departament`, `creare_fisa`, `salvare_deviz_final`, `sincronizare_repartizari` (`medium`; duplicatele din devizul final sunt `low`) și `incarcare_initiala`. Clientul este `supabaseClient` din `config.js`; `hub-diagnostic.js` îl găsește și când nu e pe `window`. |
| `modules/admin/admin.html` | citește și afișează incidentele (nu raportează). |

- **Încărcare lentă:** se raportează numai peste 5 s (`low`), iar peste 15 s este `medium`. Timpul este `performance.now()` de la începutul navigării până când datele esențiale sunt utilizabile: devizul încărcat în Deviz Final (înaintea dialogului de ciorne) și prima listă reușită în Constatări. Reîmprospătările automate din Constatări nu se raportează ca încărcare inițială.
- **Non-blocant, best-effort:** apelul nu este `await`-uit, pornește cu `setTimeout(0)`, are timeout de 4 s și ignoră orice eroare. Fără sesiune, fără client sau fără rețea, raportul se pierde, iar pagina funcționează normal. Redirectul din inițializarea Constatări poate întrerupe raportul.
- **Confidențialitate:** se trimit numai codul și mesajul erorii și identificatorii tehnici permiși. Nu se trimit payload-ul devizului, datele clientului, plăcuța, VIN-ul, prețurile sau câmpurile formularelor. În Constatări, mesajul se trimite numai pentru erori cu cod Postgres/PostgREST.
- **Verificat în producție (utilizator):** Deviz Final cu `EPQ01`, înregistrat și afișat în Admin. **NEEDS_REVIEW:** raportarea din Constatări v2 și evenimentele de încărcare lentă.

## Monitorizare baterii service — 09.12.2026

Pentru traseul BLE–HTTPS–Supabase, rolul opțional al Home Assistant și
dovezile privind funcționarea independentă de HOMELAB și Tailscale, vezi
[Monitorizare baterii service](25_MONITORIZARE_BATERII.md#1-hardware-și-culegerea-datelor).

---

## Arhivă documentară — stări și planuri anterioare

Textul de mai jos este păstrat pentru istoricul tehnic. Formulările RLS OFF, NEAPLICAT, blocaj AUTH sau 17/19 tabele descriu data documentului vechi, nu starea din 21.10.2026. Secțiunea curentă de mai sus și documentul 22 au prioritate. SQL-ul istoric nu se execută prin prezența lui în documentație.

## 1. Dependențe interne

### 1.1 Graful de date principal

```text
Supabase Auth
  → auth_profiles → auth_roles
  → permissions JSON
       ├─ navigare Dashboard
       ├─ pagini/module
       ├─ politici RLS
       └─ Edge Function Dezmembrări

clienti
  → clienti_vehicule
      ├─ clienti_contacte
      ├─ clienti_vehicule_termene → clienti_notificari_istoric
      ├─ evidente_avansuri → evidente_avansuri_plati
      └─ constatari
          ├─ constatari_departamente
          ├─ constatari_repartizari → service_personal
          ├─ constatari_asteptare_piese
          └─ deviz_final_header → deviz_final_linii
                                  └─ comenzi_piese_sh (opțional)

stoc_produse → stoc_miscari → stoc_view_curent

dezmembrari_items → dezmembrari_photos → Edge → R2 / Google Drive / OCR
```

Modulele sunt relativ independente la nivel de HTML, dar schema creează dependențe puternice la nivel de date. O modificare de coloană/status în Supabase poate afecta mai multe pagini fără ca relația să fie vizibilă într-un import JavaScript.

### 1.2 Fișiere comune

| Fișier | Consumatori | Rol |
|---|---|---|
| `js/config.js` | o parte dintre pagini | URL și cheie publică Supabase, inițializare comună |
| `js/audit.js` | Admin și mai multe module operaționale | funcție globală de inserare audit |
| `js/session-timeout.js` | majoritatea paginilor vechi | timeout inactivitate și sincronizare între taburi |
| `css/style.css` | multe pagini | stil comun minimal, în special hover pentru carduri |
| `icons/*` | manifeste/pagini | branding și PWA |

Dependența de `config.js` nu este universală. Unele pagini repetă URL-ul și cheia și creează direct clientul, ceea ce poate produce configurații divergente.

## 2. Dependențe între module

| Modul sursă | Modul consumator | Tip de dependență | Sensibilitate |
|---|---|---|---|
| Profiluri/roluri | toate modulele | autentificare, nume, permisiuni | critică |
| Clienți/vehicule | Constatare, Avansuri, Notificări | ID-uri și date master | ridicată |
| Constatare | Deviz final, Manager, Dashboard | FK, status, RPC | ridicată |
| Service personal | Constatare, Admin | repartizare și echipe | medie |
| Comenzi SH | Deviz final, Dashboard, Admin | piesă folosită și status | ridicată |
| Avansuri/plăți | Clienți & Notificări, Manager, Dashboard | agregări financiare | ridicată |
| Produse/mișcări | Consumabile, Admin, Dashboard, Manager | view de stoc | ridicată |
| Flotă | Dashboard, Admin, Edge alerte | termene și destinatari | ridicată |
| Dezmembrări | Dashboard, Admin, Edge foto | item, fotografii, status | ridicată |
| Plăți manager | Plăți, Manager, Dashboard | status și agregări | ridicată |
| Audit | Admin | trasabilitate | medie; acoperire incompletă |

## 3. Biblioteci frontend externe

| Dependență | Utilizare | Pinning observat | Observație |
|---|---|---|---|
| Supabase JavaScript v2 | Auth, DB, RPC, Storage, Realtime | majoritar doar ramura v2 | încărcat din CDN |
| Tailwind Play CDN | stilizare majoritatea paginilor | nefixat | destinat prototipării; runtime în browser |
| Lucide | iconuri | nefixat în mai multe pagini | dependență de CDN |
| Grafice DOM/CSS | Manager Dashboard activ în LAB | `renderTrend()` în `manager.js` + `manager.css` | fără Chart.js; mențiunea anterioară 4.4.4 descria versiunea istorică |
| jsPDF | raport Consumabile | 2.5.1 | versiune fixată |
| jsPDF AutoTable | tabel PDF | 3.5.31 | versiune fixată |
| PapaParse | CSV Piese stoc | 5.3.2 | versiune fixată |
| Flatpickr | programări Detailing | nefixat | include localizare română |
| Google Fonts | fonturi | URL extern | disponibilitatea afectează doar prezentarea |

Nu există lockfile sau pipeline local care să reproducă exact toate resursele nefixate.

## 4. Supabase

### 4.1 API direct din browser

Frontendul folosește:

- Auth pentru sesiune, login, recovery și logout;
- PostgREST pentru CRUD;
- RPC pentru generarea atomică a devizului final;
- Storage pentru documentele contractelor;
- Realtime în codul unor pagini;
- Functions pentru Dezmembrări.

Cheia `anon` este publică prin design. Securitatea trebuie să provină din RLS, granturi și funcții, nu din ascunderea configurației.

### 4.2 Schema ca interfață comună

Nu există DTO-uri sau tipuri generate. Numele coloanelor și valorile statusurilor sunt repetate în SQL, JavaScript și HTML. Aceasta este principala dependență implicită a proiectului.

## 5. Integrarea Dezmembrări

```text
Browser
  → Supabase Auth JWT
  → Edge: dezmembrari-photo-upload
      ├─ auth_profiles / RLS
      ├─ Cloudflare R2 privat (AWS SDK S3)
      ├─ Google Drive privat/fallback
      ├─ OCR.Space
      └─ dezmembrari_photos
```

Dependențe confirmate:

- AWS SDK S3 versiunea `3.1098.0` în Edge;
- secrete pentru R2, Google Drive și OCR în mediul funcției;
- URL-uri semnate pentru obiecte private;
- allowlist CORS pentru producție și medii locale;
- `pieseauto.ro` ca destinație/link extern pentru publicare sau referință.

Eșecul oricărui serviciu extern poate lăsa itemul fără fotografie sau metadatele într-o stare intermediară; codul include unele mecanisme de cleanup, dar nu a fost executat un test de recuperare.

## 6. Alerte flotă

```text
Supabase Cron
  → trimite-alerte (fără JWT)
      → config_alerte
      → flota_auto
      → Google Apps Script
          → email
```

Integrarea depinde de endpointul Apps Script hard-coded în funcția distribuită și de accesul service role. Sursa funcției nu este prezentă local, deci repo-ul nu este suficient pentru reproducerea ei.

## 7. Contracte și Storage

Browserul încarcă direct în bucket-ul `documente_contracte`, care este public și are politici publice CRUD. URL-urile sunt persistate în `contracte.poze`/câmpul JSONB echivalent. Nu există o funcție backend intermediară care să valideze tipul sau proprietarul obiectului.

## 8. Google Sheets și WhatsApp

`piese_stoc.html`:

1. descarcă un CSV public din Google Sheets;
2. îl parsează cu PapaParse;
3. păstrează un cache în `localStorage`;
4. oferă linkuri `wa.me` pentru contact.

Acest modul nu este sincronizat cu `stoc_produse`/`stoc_miscari`; cele două surse reprezintă inventare diferite.

## 9. Publicare Vercel

Inventarul istoric descrie frontendul static publicat pe `hub-v2-phi.vercel.app`
și funcțiile backend Supabase Edge. Repository-ul include acum și funcția Node.js
de [extragere facturi cu Gemini](#extragere-facturi-cu-gemini), confirmată în
Preview. Schimbarea structurii directoarelor poate rupe linkurile relative
dintre pagini.

## 10. PWA

Inventarul istoric a identificat `manifest.json`, `manifest-dz.json` și iconurile.
Workerul adăugat ulterior este documentat în [HUB Web Push](#hub-web-push).
Pentru instalare și offline:

- aplicația poate furniza metadate pentru instalare;
- nu este confirmat caching offline sau interceptarea cererilor;
- Dezmembrări are manifest separat, dar funcționarea offline pentru fotografii nu este implementată/dovedită.

## 11. Folderul de referință `Pagini NOI HUB_v2/`

### 11.1 Clienți & Notificări

Conține documentație, imagini și un prototip React/Next separat. Prototipul folosește date mock/in-memory și nu este importat în HUB v2. Baza curentă și modulul vanilla au implementat o parte importantă din modelul planificat, dar eticheta DEMO și câteva acțiuni locale arată că tranziția nu este închisă.

### 11.2 Comenzi Piese SH

Documentația de referință descrie pilotul, statusurile și controlul RLS. Implementarea curentă corespunde în mare, dar a evoluat: există audit și operații administrative de ștergere. Documentul este util pentru intenție, nu pentru starea exactă.

### 11.3 Piese Mari / Dezmembrări

Materialul DOCX și imaginile descriu o etapă mai veche. Codul curent include deja R2, OCR, manifest și integrare în dashboard, deși documentul le poate prezenta ca viitoare. Codul și Supabase au fost tratate ca surse autoritative.

## 12. Dependențe neconfirmate sau fragile

- versiunea exactă rezolvată pentru CDN-urile nefixate;
- disponibilitatea și rate limits pentru OCR.Space, Drive, R2 și Apps Script;
- contractul de coloane al foii Google publice;
- fusul orar al cronului;
- tabelele intenționate pentru publicația Realtime;
- rotația secretelor și procedura de recuperare;
- concordanța tuturor statusurilor textuale între pagini și DB.

## Actualizare 15.10.2026 — dependența avansurilor

În checkout-ul principal, Deviz final consumă `evidente_avansuri` + agregatul plăților prin `list_deviz_final_importable_avansuri`; `save_deviz_final` recitește sumele plătite și scrie antetul + toate liniile într-o tranzacție. `private.resolve_deviz_final_vehicle` leagă numărul normalizat/VIN de registrul vehiculelor. Indexul unic pe `deviz_final_linii.avans_id` impune un singur deviz per avans. Noile dependențe sunt prezente în Supabase, iar frontendul LAB le apelează acum.
