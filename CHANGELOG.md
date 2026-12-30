### VR - Hub Management v0.1.178

- O mișcare de patiserie respinsă putea opri sincronizarea altor produse. Acum mișcările independente continuă, iar cele refuzate sunt semnalate în Producție.
- Încercările repetate fără confirmare se opresc după cel mult cinci trimiteri. Operațiunile neconfirmate dinaintea actualizării rămân pentru verificare, fără retrimitere automată sau ajustarea stocurilor la actualizare.

### VR - Hub Management v0.1.177

- Când șoferul mărește suma încasată, Hub păstrează plata inițială și alocă doar diferența. Notele de credit și creditul deja aplicat rămân intacte.
- În Daily Cash, corecțiile arată suma anterioară și suma nouă. Corecțiile neaplicate sunt marcate separat și nu modifică totalul.

### VR - Hub Management v0.1.176

- În „Șoferi”, cererile de încasare arată responsabilul actual, istoricul trimiterii, cine a încasat banii și la ce oră.
- Cererile trimise cu „Acum” și rămase deschise se prelungesc o singură dată, pentru ziua următoare, dacă nu există o cerere concurentă sau un conflict.
- Plățile identificate pentru datorie actualizează soldul. Sumele înregistrate la livrare apar separat pentru verificare.

### VR - Hub Management v0.1.175

- Pe calculatorul principal, deschide fișa clientului și apasă „Transferă credit” lângă „Sold Credit / Avans”. Poți muta o parte sau tot creditul între The Goodness Baker Ltd și Vatra Românească Ltd, în ambele sensuri.
- Verifică soldurile ambelor firme înainte de confirmare. Creditul primit rămâne disponibil, iar facturile existente rămân neschimbate.
- În „Registru Credit” poți consulta istoricul transferurilor. Pentru o corecție, transferă înapoi suma disponibilă.

### VR - Hub Management v0.1.174

- Calculatorul principal actualizează automat produsele la pornire, la revenirea conexiunii și la fiecare 15 minute. Dacă nu există conexiune, ultima listă rămâne disponibilă.
- În „Înregistrează producție”, caută produsul după denumire sau variantă, cu sau fără diacritice. Variantele care folosesc același stoc apar împreună.
- Butonul „Actualizează produse” rămâne disponibil pentru sincronizare imediată.

### VR - Hub Management v0.1.173

- Istoricul producției și raportul zilnic includ și produsele dezactivate pentru comenzi. Acestea pot fi selectate la înregistrări și corecții.
- Produsele ascunse la comenzi rămân în catalogul intern pentru stocuri, rețete, vânzări și facturare. În Produse finite, apasă „Actualizează produse” pentru a readuce articolele ascunse anterior.
- Variantele cu același nume și identificatori diferiți rămân separate la facturare.

### VR - Hub Management v0.1.172

- În Șoferi → Active, anunțurile confirmate astăzi rămân vizibile sub cererile active până la miezul nopții, ora Londrei.
- Pentru fiecare șofer, lista afișează „Am înțeles” și ora confirmării. În Istoric poți consulta și data confirmării.
- Anunțurile confirmate nu se adaugă la numărul cererilor active.

### VR - Hub Management v0.1.171

- Facturile, soldurile și încasările se încarcă mai repede în fișa clientului din ambele registre.
- Registrul de casă și rapoartele de încasări citesc mai puține date din istoricul tranzacțiilor.
- Sincronizarea catalogului păstrează PDF-urile facturilor când ordinea produselor nu s-a schimbat.
- După restaurarea unei copii de siguranță, registrul separat verifică din nou mișcările de stoc din patiserie.
- Actualizarea de la 0.1.170 descarcă doar componentele schimbate, fără reinstalare.

### VR - Hub Management v0.1.170

- Fișa clientului se deschide mai repede în Facturare și în registrul separat. Istoricul încasărilor reutilizează datele încărcate în fișă.
- După salvarea unei încasări, aplicația recitește soldurile. Dacă citirea eșuează, poți reîncărca datele fără să repeți încasarea.
- În registrul separat, aplicația verifică identitatea clientului înainte de salvare și actualizează suma propusă după aplicarea unui credit.
- Actualizarea de la 0.1.169 descarcă doar componentele schimbate, fără reinstalare și fără modificări ale structurii bazei de date.

### VR - Hub Management v0.1.169

- Facturare și Daily Cash se pregătesc în fundal pentru o primă deschidere mai rapidă. Listele de produse și angajați se citesc la deschiderea formularelor.
- Fișa clientului și istoricul încasărilor se încarcă mai repede. Plățile cu cardul sunt afișate corect, iar modificarea datei păstrează banca nespecificată.
- La emiterea unui Credit Note, aplicația semnalează dacă factura nu mai este eligibilă. Dacă generarea PDF-ului eșuează după emitere, documentul poate fi recuperat din listă.
- Daily Cash verifică produsele și angajații la redeschiderea bonului. Filtrul „Azi” folosește data locală și trece la ziua nouă după miezul nopții.
- Actualizarea de la 0.1.168 descarcă doar componentele schimbate, fără reinstalare și fără modificări ale structurii bazei de date.

### VR - Hub Management v0.1.168

- Facturile se încarcă cu mai puține citiri din baza de date. Lista își păstrează poziția după salvare, iar rezultatele vechi sunt blocate în timpul căutării.
- Sincronizarea financiară și cea a documentelor folosesc o verificare comună. La trecerea pe Viewer, comenzile Writer rămân dezactivate.
- Mișcările manuale de stoc și modificările de producție se salvează local înainte de transmitere. După o întrerupere, aplicația reia operațiunile neconfirmate cu același identificator. Verifică starea lor în Producție înainte de a le introduce din nou.
- Actualizarea de la 0.1.167 descarcă doar componentele schimbate. Nu necesită reinstalare și nu schimbă structura bazei de date.

### VR - Hub Management v0.1.167

- Am actualizat datele Browserslist și am eliminat 18 avertismente de lint.
- Actualizarea folosește componentele existente. Nu necesită reinstalarea aplicației și nu modifică structura bazei de date.

### VR - Hub Management v0.1.166

- Dashboardul și producția zilnică citesc doar datele necesare afișării. Listele și rapoartele evită încărcările repetate.
- Daily Cash actualizează soldul după salvare și păstrează o corectare în așteptare până la confirmare. Nu repeta operația dacă apare acest mesaj.
- Copiile automate Drive pot reutiliza o copie recentă, identică și verificată. Actualizările pe componente păstrează fișierele deja disponibile.
- Interfața încarcă resursele pentru documente la nevoie. Poți amâna repornirea și reveni din Setări.

### VR - Hub Management v0.1.165

- În Șoferi vezi cine are notificările active când alegi destinatarii și când confirmi trimiterea.
- Selecția multiplă include doar șoferii disponibili și magazinele alocate acestora. Reprogramarea verifică șoferul pentru data aleasă.

### VR - Hub Management v0.1.164

- VATRA ROMANEASCA LTD devine emitentul implicit pentru facturile noi ale tuturor clienților, inclusiv pentru cei cu alt emitent ales anterior.
- Creditul disponibil la Goodness se transferă o singură dată la Vatra pentru fiecare client. Sumele deja folosite rămân în istoricul lor.
- Dacă firma nu este activă sau datele sunt incomplete, setările de facturare indică ce trebuie verificat. Facturile emise, soldurile și numerotarea se păstrează.

### VR - Hub Management v0.1.163

- Modulul Șoferi folosește acum meniul lateral și stilul vizual din Daily Cash și Facturare.
- În ferestre înguste, detaliile apar sub listă. Suma rămasă de încasat rămâne vizibilă pe rândul magazinului.

### VR - Hub Management v0.1.162

- În Șoferi, la încasările parțiale vezi suma rămasă de încasat atât în listă, cât și în detaliile cererii.
- Cererile fără o sumă stabilită apar cu mențiunea „Fără sumă fixă”.

### VR - Hub Management v0.1.161

- Pe calculatorul principal, poți deschide noul modul Șoferi din Hub sau Daily Cash.
- Panoul pregătește cererile de încasare, sarcinile și anunțurile. Trimiterea devine disponibilă după activarea serviciului și configurarea telefoanelor compatibile. Această actualizare este doar pentru Windows.

### VR - Hub Management v0.1.160

- Daily Cash folosește data încasării și când șoferul a declarat inițial zero. La pornire, Writer-ul verifică și aceste încasări din 12 decembrie sincronizate pe 13 și corectează data după backup.

### VR - Hub Management v0.1.159

- Daily Cash înregistrează încasările șoferilor în ziua încasării, inclusiv când Writer-ul pornește după mai multe zile. Soldurile se reportează automat.

- La pornire, Writer-ul creează un backup și mută pe 12 decembrie încasările confirmate pentru acea zi și importate pe 13. Regenerați rapoartele afectate.

### VR - Hub Management v0.1.158

- Banca unui transfer poate fi corectată și când factura are o notă de credit sau credit aplicat. Soldul și alocările încasării se păstrează.

### VR - Hub Management v0.1.157

- Producția zilnică se deschide pe ieri. Biroul poate înregistra zile anterioare independent de tura patiserului.
- Variantele de producție sunt grupate în ordinea catalogului activ. Cornulețele și saleurile se declară în grame.
- În perioada de completare a producției, soldul reflectă mișcările fizice. Scăderea la comenzi este suspendată.

### VR - Hub Management v0.1.156

- Facturare → Exporturi → Clienți cu debit generează un sumar și detaliile facturilor din perioada selectată, cu soldul actual, pentru fiecare emitent din registrul normal.
- Această versiune instalează suportul pentru actualizări pe componente. Actualizările compatibile descarcă fișierele modificate și se activează la repornire.

## 0.1.155 — 2 decembrie 2026

Înregistrează producția dintr-un singur formular pentru patiserie și produse cu rețetă. Adăugările și corecțiile de patiserie păstrează motivul și actualizează totalul zilnic.

## 0.1.154 — 2 decembrie 2026

Producția este afișată după data fabricației. Biroul poate corecta declarații cu motiv. Comenzile, vânzările și retururile actualizează stocul de patiserie, iar numărătorile fizice se compară cu situația calculată.

### VR - Hub Management v0.1.153

- Daily Cash transmite revizia încasării afișate la ștergerea unei încasări de șofer.
- Când o încasare s-a modificat între timp, ecranul reîncarcă datele pentru verificare și o nouă confirmare.

## 0.1.152 · 01.12.2026

În Producție zilnică, fiecare produs și variantă are un singur lot pentru data livrării. În detalii apar adăugările succesive ale patiserilor.

## 0.1.151 · 01.12.2026

În Producție zilnică apar loturile declarate de patiseri pentru ziua livrării, cu un singur total pe produs și variantă. Fiecare lot nou mărește totalul, iar corecțiile îl actualizează. Biroul poate verifica inventarul inițial al produselor finite, înregistra ieșiri și soluționa rebuturi.

### VR - Hub Management v0.1.150

- În Facturare → Exporturi poți salva raportul pentru contabilitate în Excel. Selectezi firma emitentă și intervalul după data emiterii.
- Sales Day Book include facturile și Credit Notes din registrul normal, cu brut, TVA și net. Credit Notes apar cu sume negative. Documentele anulate sunt excluse.

## 0.1.149 — 2026-11-18

### RO
- Viewerul deschide Registru separat cu PIN-ul curent al Writerului. Actualizează ambele calculatoare și deblochează o dată registrul pe Writer cu Google Drive conectat. Apoi Writerul poate fi închis.
- Schimbarea PIN-ului pe Writer actualizează și accesul Viewerelor. Viewerul păstrează accesul doar pentru consultare.

### EN
- Viewers can unlock the separate register with the current Writer PIN. Update both computers and unlock the register once on the Writer while connected to Google Drive. The Writer can then be closed.
- Writer PIN changes update Viewer access. Viewers retain their read-only permissions.

## 0.1.148 — 2026-11-16

### RO
- Verificările periodice nu mai pornesc încă o scanare completă dacă una este deja în curs.
- Verificarea PDF-urilor în Google Drive reutilizează căutările aceluiași folder în cadrul unei sincronizări, reducând cererile repetate. Fiecare document este verificat în continuare.

### EN
- Periodic checks no longer queue another full scan behind an active scan.
- Google Drive PDF verification reuses folder lookups within a synchronization run, reducing repeated requests while retaining individual document verification.

## 0.1.147 — 2026-11-16

### RO
- Compania tehnică „Magazine neasociate” fără istoric financiar nu mai produce o avertizare permanentă de sincronizare.
- Problemele de asociere afișează motivul și magazinele afectate; datele de corectat rămân vizibile.
- Reîncercări automate mai rapide pentru întreruperi temporare, cu respectarea limitelor serverului.
- Reîncercarea în timpul sincronizării este păstrată; confirmările existente nu sunt șterse.
- Verificările periodice nu mai marchează singure modificări financiare în așteptare.

### EN
- Empty unassigned technical companies no longer cause a permanent financial synchronization warning.
- Mapping problems show their reason and affected stores while preserving unresolved financial data.
- Faster progressive retries for temporary failures respect server rate limits.
- Retry requests during an active synchronization are retained and existing confirmations are preserved.
- Periodic checks no longer create financial-pending state by themselves.

## 0.1.145 — 2026-11-08

### RO
- Facturile se încarcă în pagini de 50; căutarea include întregul registru și păstrează filtrele.
- Încărcare mai rapidă a clienților, profilurilor și soldurilor financiare, fără schimbarea regulilor de calcul.
- Pornire mai ușoară: biblioteca Excel este încărcată numai la export.
- Căutările întârziate nu suprascriu rezultatele noi; erorile de încărcare pot fi reîncercate.

### EN
- Invoices load in pages of 50; search covers the full register with existing filters.
- Faster customer, profile and financial-balance reads with unchanged calculation rules.
- Reduced startup load: the Excel library loads only when exporting.
- Stale searches cannot overwrite newer results; failed list reads can be retried.

### VR - Hub Management v0.1.144

RO:
- Facturile pot fi transferate în registrul normal cu creditul aplicat și încasările existente păstrate, fără o încasare nouă obligatorie.
- Daily Cash permite selectarea șoferului și afișează încasările pe magazine și totalul după data încasării efective.
- Corectările și reîncercările nu dublează creditul sau totalul încasărilor.

EN:
- Invoices can move to the normal register while retaining applied credit and existing payments, without requiring a new payment.
- Daily Cash shows collections by store and the total for the selected driver, using the actual collection date.
- Corrections and retries do not duplicate credit or collection totals.

### VR - Hub Management v0.1.143

RO:
- Sincronizarea financiară nu mai retrimite automat versiunile deja confirmate și neschimbate.
- Confirmările se păstrează criptat pe calculator și după repornire. Datele neconfirmate rămân disponibile pentru reîncercare, fără schimbarea identificatorilor operațiunilor.
- Modificările sumelor, facturilor, documentelor și destinației sunt reverificate înaintea publicării. Republicarea manuală rămâne disponibilă.

EN:
- Financial synchronization no longer automatically resends unchanged versions already confirmed by the server.
- Confirmations are stored encrypted on the computer and survive restarts. Unconfirmed data remains retryable with the same operation identifiers.
- Changes to amounts, invoices, documents and destination are checked before publication. Manual republishing remains available.

### VR - Hub Management v0.1.142

RO:
- Butonul X păstrează Hub activ în zona de notificări Windows. De la pictogramă poți redeschide aplicația sau alege „Închide definitiv”.
- Writer preia încasările la pornire și reconectare și când primește notificări, fără verificarea periodică a cozii.
- Încasările neconfirmate rămân disponibile pentru recuperare; reîncercările păstrează protecția împotriva dublurilor.

EN:
- Closing the window keeps Hub running in the Windows notification area. Use the icon to reopen Hub or quit completely.
- Writer retrieves receipts on startup, reconnection and notifications, without periodic queue checks.
- Unconfirmed receipts remain recoverable, with duplicate protection preserved during retries.

### VR - Hub Management v0.1.141

- Corectează eroarea „CHECK constraint failed: available_amount >= 0” la aplicarea creditului și emiterea facturilor.
- Alocarea creditului și calculul soldului rămas folosesc pence întregi, inclusiv pentru diferențele de precizie rămase din versiunile anterioare.
- Fără migrare de schemă sau rescriere în masă a înregistrărilor financiare.

### VR - Hub Management v0.1.140

- O nouă pornire readuce în față fereastra existentă, inclusiv dacă este minimizată.
- Închiderea ferestrei principale pe Windows solicită închiderea aplicației și când mai există ferestre auxiliare.
- Resursele sunt eliberate la ieșirea confirmată; o eroare de curățare nu mai împiedică executarea celorlalți pași.
- Fără migrare de schemă sau modificare a înregistrărilor financiare.

### VR - Hub Management v0.1.139

- Verificările periodice nu mai întrerup o sincronizare financiară aflată în lucru. Modificările financiare noi păstrează protecția împotriva publicării unei versiuni depășite.
- La reluare, clienții rămași în urmă sunt procesați înaintea celor publicați recent, păstrând prioritatea operațiunilor financiare noi.
- Transferurile în registrul normal care încă așteaptă publicarea sunt prioritizate și după repornirea Hub-ului.
- Fără migrare de schemă sau modificare a încasărilor existente.

### VR - Hub Management v0.1.138

- Sincronizarea portalului pregătește PDF-ul facturii transferate în registrul normal înainte de a publica factura nouă și plata și de a elimina factura veche din contul clientului.
- Clientul pentru care s-a finalizat transferul primește prioritate la publicare. Erorile de încărcare păstrează operațiunea pentru reîncercare, fără repetarea încasării.
- Fără migrare de schemă sau modificare a încasărilor existente.

### VR - Hub Management v0.1.137

- În Registrul Separat, formularul „Încasează cu cardul și transferă” include alegerea obligatorie a băncii: Barclays, Virgin sau HSBC.
- Banca se salvează pe încasarea cu cardul din registrul normal și poate fi păstrată sau schimbată la editarea încasării.
- Transferurile deja începute în versiunea anterioară se reiau cu datele originale, fără atribuirea automată a unei bănci.
- Fără migrare de schemă sau modificare automată a încasărilor existente.

### VR - Hub Management v0.1.136

- Registrul Separat permite „Încasează cu cardul și transferă”: factura întreagă trece definitiv în registrul normal, inclusiv încasările anterioare, și primește următorul număr al aceluiași emitent.
- Plata nouă poate fi parțială; încasările existente își păstrează data și metoda, fără dublarea numerarului în Daily Cash.
- Confirmările repetate și întreruperile reiau aceeași operațiune. Facturile TEST, anulate sau cu Credit Notes/credite aplicate sunt blocate; Viewer nu poate transfera.
- Factura normală, PDF-ul, Statement-ul și portalul păstrează prezentarea obișnuită. Sursa rămâne în istoricul protejat, fără sold activ.
- Migrarea SQLite 29 creează jurnalul durabil după backup-ul verificat. După transferuri efectuate, revenirea la o versiune veche necesită reconcilierea bazei și a seifului; nu restaurați independent o copie veche.

### VR - Hub Management v0.1.135

- Registrul Separat include Statement de cont în profilul fiecărui client, cu emitent, perioadă și alegerea tuturor magazinelor sau a unui magazin facturat.
- PDF-ul include sold inițial, facturi, Credit Notes, încasări și sold final. Raportul pe magazin include creditele aplicate; avansurile nealocate rămân la nivelul companiei.
- Deschidere, imprimare și pregătire pentru trimitere prin Windows Share, inclusiv în Viewer, cu documente temporare protejate de sesiunea registrului.
- Titlurile, textele și sumele din coloanele Statement-urilor sunt centrate, atât în registrul normal, cât și în Registrul Separat.
- Fără migrare de bază de date sau modificare a înregistrărilor financiare existente.

### VR - Hub Management v0.1.134

- În profilul clientului, fila „Facturi Restante” afișează „creditat £…” sub valoarea facturii, la fel ca fila „Toate Facturile”, pentru toate societățile emitente.
- Clarificare vizuală: calculele, soldurile, plățile și Credit Notes existente rămân neschimbate. Fără migrare sau schimbări de API.

### VR - Hub Management v0.1.133

- În Registrul Separat, Clienți și entități afișează întâi clienții atribuiți, în ordinea descrescătoare a restului de plată. La sold egal și pentru clienții neatribuiți, ordinea este alfabetică.
- Fiecare client atribuit afișează restul de plată cumulat pentru magazinele și emitenții săi. Facturile anulate sunt excluse, iar creditele deja aplicate nu sunt scăzute din nou.
- Lista se actualizează după schimbarea atribuirii și la revenirea din profil; căutarea este păstrată. Erorile de citire a soldurilor oferă reîncercare.
- Aceeași ordonare este disponibilă în Viewer, cu acces doar pentru citire. Fără migrare sau modificare a datelor financiare existente.

### VR - Hub Management v0.1.132

- Writer verifică încasările noi la 5 secunde și golește coada în loturi consecutive la deschidere, reconectare și revenire din repaus. Hub-ul închis păstrează încasările în coada serverului.
- O indisponibilitate temporară se reîncearcă durabil pentru încasarea afectată; celelalte magazine pot continua. Publicarea soldurilor nu blochează preluarea următorului lot.
- Posibilele încasări deja introduse manual cer verificare înainte de import. Operatorul poate confirma o plată distinctă sau indica încasarea existentă din Daily Cash, fără a crea numerar sau credit suplimentar. Corectările încasărilor rezolvate manual revin la verificare.
- Actualizarea creează un backup SQLite verificat înaintea migrării. Registrul separat rămâne criptat, confirmările urmează salvările durabile, iar Viewer nu poate sincroniza sau decide încasări.
- Contractul server v3 păstrează compatibilitatea v1/v2 și filtrarea declarațiilor inițiale „Nu”. Nu recalculează încasările deja procesate.

### VR - Hub Management v0.1.131

- „Sincronizează acum” arată progresul în Daily Cash. După o reîncercare reușită, mesajul vechi de eroare se elimină imediat.
- Publicarea soldului unei companii pregătește și verifică PDF-urile acelei companii înaintea confirmării, fără să aștepte documentele întregului registru. Încasările și corectările primesc prioritate după salvarea criptată în Drive.
- O modificare financiară nouă întrerupe publicarea veche între companii, după confirmarea completă a companiei curente. Reîncercările păstrează reviziile și protecția împotriva dublării; Viewer nu publică.
- Include toate modificările v0.1.130. Fără migrare sau recalculare automată a încasărilor existente.

### VR - Hub Management v0.1.130

- Încasările șoferilor recunosc compania asociată prin contul clientului, la fel ca lista magazinelor. Nu se schimbă legăturile din platformă și nu se folosesc potriviri după nume.
- Declarațiile inițiale „Nu” nu mai intră în coada financiară sau în lista operațională Hub. Posibilitatea de a adăuga încasarea în cele 30 de minute rămâne disponibilă; anulările unei încasări se procesează în continuare.
- Încasările blocate din cauza unei companii necitite se reiau automat numai după verificarea ID-urilor și emitentului, cu audit și protecție împotriva dublării. Un magazin blocat nu oprește încasările celorlalte.
- Corectările, reîncercările și reluarea după întrerupere păstrează registrul, emitentul, reviziile și zilele istorice. Registrul separat funcționează în fundal și rămâne criptat; Viewer nu publică.
- Include toate modificările v0.1.129, inclusiv publicarea imediată a încasărilor operatorului. Contractul serverului rămâne compatibil cu versiunile anterioare; nu este necesară o actualizare Android.

### VR - Hub Management v0.1.129

- Încasarea introdusă de operator din Facturi sau Clienți pornește direct trimiterea soldului către platformă, imediat după salvarea locală. Compania încasată are prioritate față de lotul de fundal și nu așteaptă reîncercarea programată.
- Dacă există o publicare în curs, trimiterea încasării urmează imediat după confirmarea tranzacției curente. O livrare veche este confirmată înaintea versiunii noi; reîncercările nu dublează încasarea.
- În registrul separat, publicarea pornește direct după confirmarea salvării criptate în Drive. Conexiunea indisponibilă păstrează datele și reîncercările automate; Viewer nu publică.
- Include toate modificările v0.1.128. Fără migrare sau modificare a încasărilor existente.

### VR - Hub Management v0.1.128

- Panoul documentelor afișează verificarea facturării în curs ca stare de așteptare, fără eroarea tehnică `system:documentSyncStatus` la pornire sau după sincronizarea asocierilor.
- Numărul și lista documentelor se afișează numai după verificarea vizibilității. Writer reîncearcă automat; Viewer așteaptă baza verificată de Writer. Registrul separat rămâne protejat.
- Include toate modificările v0.1.127, fără migrare sau modificare a încasărilor, soldurilor și documentelor existente.

### VR - Hub Management v0.1.127

- Încasările șoferilor sunt procesate în registrul corect, normal sau separat. Sincronizarea rulează pe Writer inclusiv când modulul separat este blocat; datele sale financiare rămân criptate.
- Declarațiile de £0 se confirmă și pentru magazine fără companie asociată, fără plăți sau mișcări de numerar. O corectare la o sumă pozitivă necesită asocierea explicită a companiei și emitentului.
- Declarațiile respinse cu mesajul despre facturarea normală sunt recuperate automat, cu audit. Reîncercările și întreruperile nu dublează plata sau numerarul; conflictele financiare reale rămân pentru verificare.
- Corectările păstrează registrul și emitentul inițial. Încasările în așteptare sunt vizibile în Daily Cash, iar zilele istorice rămân intacte.
- Migrarea 27 păstrează încasările existente și creează un backup verificat înaintea actualizării bazei. Include toate modificările v0.1.126.

### VR - Hub Management v0.1.126

- Writer preia automat declarațiile de încasare din aplicația șoferilor, la pornire și la fiecare 30 de secunde. Hub-ul poate fi închis în timpul livrărilor; declarațiile rămân pe server până la import.
- O încasare apare în Daily Cash → Încasări șoferi și crește casa. Aceeași tranzacție achită facturile restante ale companiei și emitentului, de la cea mai veche; surplusul devine credit. Biroul nu o introduce din nou.
- Corectările refac împreună casa, facturile și creditul, cu istoric. Asocierile lipsă, intervențiile concurente și creditul deja utilizat apar pentru verificare. Viewer poate doar consulta.
- Încasările întârziate și diferențele intră în ziua curentă. O zi curentă închisă se redeschide cu audit și raportul trebuie regenerat; zilele istorice rămân intacte.
- Migrarea locală 26 păstrează operațiile existente. Include toate corecțiile și documentele v0.1.125.

### VR - Hub Management v0.1.125

- Câmpul „Payment due” este complet vizibil când factura afișează „Account balance”. Caseta soldului și separatorul se poziționează sub scadență, fără suprapunere.
- Corecția se aplică PDF-urilor generate sau regenerate după actualizare. Sumele, scadențele și PDF-urile deja salvate nu sunt modificate automat.
- Include toate modificările v0.1.124, fără migrare de bază de date.

### VR - Hub Management v0.1.124

- Facturile punctuale/manuale sunt scadente în ziua emiterii; facturile săptămânale păstrează termenul de joi calculat din perioada facturată.
- Migrarea locală 25 actualizează scadențele manuale și pregătește o nouă revizie de sincronizare, fără modificarea sumelor sau a PDF-urilor istorice. Publicările deja pregătite rămân intacte.

- Interfața Hub este în română, inclusiv mesajele sincronizării financiare, reîncercarea, avertizarea la închidere și scadențele afișate în listele facturilor.
- Facturile PDF rămân în engleză. Nu se modifică documentele, calculele financiare, datele sau protocolul de sincronizare.

### VR - Hub Management v0.1.123

- Termene de plată: facturile săptămânale ajung la scadență joia de după perioada facturată; cele manuale, la patru zile calendaristice după data facturii.
- Publică scadențele și soldurile prin protocolul financiar existent, cu revizii atomice și reîncercări. Încasările și corectările declanșează imediat publicarea.
- Afișează distinct modificările financiare sincronizate sau în așteptare; avertizează înainte de închiderea Writer-ului cu modificări nepublicate.
- Facturile PDF noi includ scadența. Documentele istorice nu sunt regenerate automat. Migrarea locală 24 păstrează sumele și livrările deja pregătite.
- Blocarea comenzilor rămâne dezactivată în platformă până la reconcilierea scadențelor și stabilirea zilei de luni pentru lansare. Soldurile confirmate nu expiră dacă PC-ul este închis.

### VR - Hub Management v0.1.122

- Repară asocierea magazinelor create prin fluxul rapid al platformei, inclusiv când compania confirmată nu a fost importată încă în Hub.
- Compania nouă și mutarea asocierii sunt salvate în aceeași tranzacție, după confirmare și backup verificat. Numerele, produsele și sumele facturilor sunt păstrate; conflictele de plăți sau credite opresc repararea.
- Platforma creează acum legătura de companie și pentru clienții rapizi. După actualizarea Writer-ului, sincronizează Clienți și Entități și confirmă repararea afișată.
- Include integral v0.1.121. Fără migrare nouă a bazei locale.

### VR - Hub Management v0.1.121

- Sincronizarea clienților și entităților folosește ID-ul explicit al companiei când obiectul asociat lipsește din răspunsul magazinului. Un magazin cu același nume ca societatea este identificat separat, după ID.
- Asocierile lipsă sau contradictorii opresc sincronizarea fără modificarea datelor locale. Asocierea nu este dedusă doar din nume.
- Păstrează protecțiile pentru istoricul facturat: confirmare și backup verificat înainte de repararea asocierilor. Fără migrare nouă de bază de date.
- După actualizarea Writer-ului, rulează sincronizarea din Clienți și Entități. Dacă platforma nu furnizează nicio asociere, aceasta trebuie corectată în platformă.

### VR - Hub Management v0.1.120

- În lista Facturi din registrul normal, Writer are un buton cu icon pentru înregistrarea rapidă a plății. Factura și suma restantă sunt completate automat; se pot alege metoda, banca și data încasării. Facturile anulate sau achitate nu afișează acțiunea.
- Încasarea actualizează soldurile prin fluxul existent: factura selectată este achitată prima, surplusul merge la alte facturi restante ale aceleiași companii și aceluiași emitent, apoi rămâne credit disponibil.
- Facturile live din registrul separat primesc o copie PDF verificată pentru descărcare în contul clientului, după sincronizarea Writer-ului. Accesul rămâne limitat la compania clientului; documentele anulate și cele de test nu sunt publicate.
- Include toate modificările v0.1.119, fără migrare nouă de bază de date. Actualizează mai întâi Writer-ul și deblochează registrul separat pentru sincronizarea PDF-urilor. Datele existente și salvările criptate în așteptare trebuie păstrate.

### VR - Hub Management v0.1.119

- Facturile și soldurile companiilor din registrul separat apar în „Invoices & Balance” din contul clientului după sincronizarea Writer-ului. Fiecare client primește exclusiv facturile companiei și magazinelor asociate contului său.
- Registrul separat rămâne sursa autoritară pentru facturi, încasări, Credit Notes și credit. Platforma primește numai datele financiare necesare afișării; nu modifică registrul separat și nu primește pozițiile facturilor sau alte detalii protejate.
- Publicarea este disponibilă numai pe Writer și numai în modul live. Modul de test nu publică nimic, iar o întrerupere a platformei nu blochează salvarea criptată în Drive; aceeași versiune este reîncercată idempotent.
- PDF-urile registrului separat și permisiunile folderelor Drive nu sunt schimbate. În această versiune, pagina clientului afișează numărul, data, totalul, plățile, creditul și restul de plată, fără descărcarea PDF-ului protejat.
- Nu există migrare de bază de date sau modificare a valorilor financiare existente. Actualizează Writer-ul, deschide registrul separat și apoi reîncarcă pagina clientului după sincronizare.

### VR - Hub Management v0.1.118

- Writer poate șterge încasările introduse greșit din Istoric Plăți și din profilul clientului. Ștergerea recalculează atomic soldul facturii și al clientului, păstrează auditul și refuză creditele deja consumate ori datele modificate între timp.
- Facturile pentru clienți ocazionali pot fi emise fără VAT sau cu VAT 20% inclus în preț. De exemplu, un preț introdus de £100 rămâne total £100 și este defalcat pe document în £83.33 net și £16.67 VAT.
- Opțiunea VAT este disponibilă numai pentru o societate emitentă înregistrată în scopuri de VAT și cu număr VAT configurat. Factura, editarea, Credit Note-ul, regenerarea PDF și sincronizarea Drive folosesc aceeași defalcare verificată.
- Migrarea aditivă 23 păstrează facturile existente și adaugă metadatele VAT numai documentelor noi care folosesc opțiunea. Actualizează mai întâi Writer-ul, verifică o factură ocazională și ștergerea controlată a unei încasări, apoi actualizează Viewer-ele.

### VR - Hub Management v0.1.117

- Factura manuală poate fi emisă și pentru un client ocazional, cu date introduse direct și bunuri sau servicii care nu există în catalog. Operatorul alege societatea emitentă, cantitatea și prețul fiecărei poziții.
- Clientul ocazional și pozițiile sale sunt păstrate în istoricul facturii, dar nu intră în listele clienților permanenți, catalog, stoc sau sincronizarea VR Baker. PDF-ul urmează fluxul existent de salvare locală și încărcare în Drive.
- Migrarea aditivă 22 păstrează clienții existenți și are snapshot înainte de aplicare. Emiterea facturii și crearea datelor clientului se fac atomic; Writer-ul rămâne singurul dispozitiv care poate emite.
- Include toate corecțiile v0.1.116. Actualizează mai întâi Writer-ul și verifică o factură ocazională în registru și Drive înainte de actualizarea Viewer-elor.

### VR - Hub Management v0.1.116

- Corectarea sumei unei încasări nu mai este limitată la valoarea facturii inițiale. Surplusul achită celelalte facturi restante ale aceleiași companii și aceluiași emitent, apoi rămâne credit disponibil. Alocările apar separat în istoric.
- Editorul cere suma corectă, nu diferența. Soldurile și istoricul se actualizează atomic, iar reîncercarea aceleiași salvări nu dublează încasările. Editările concurente sau bazate pe date vechi sunt refuzate.
- Se păstrează verificările pentru Credit Notes, credit aplicat, încasări existente și accesul exclusiv Writer. Nu sunt modificate automat încasările deja introduse.
- Include toate modificările v0.1.115, fără migrare nouă sau schimbări în platformă. Actualizează Writer-ul înainte de corectarea încasării. Nu șterge profilul aplicației sau salvările criptate în așteptare.

### VR - Hub Management v0.1.115

- Registrul separat salvează temporar și criptat pe Writer operațiunile obișnuite, apoi încarcă registrul și PDF-urile în fundal. Poți continua lucrul în timpul încărcării; copiile temporare sunt șterse după confirmare.
- Sincronizarea afișează starea și permite reîncercarea. Întreruperile păstrează operațiunile acceptate, iar reluarea nu consumă alte numere de factură. Operațiunile noi necesită conexiune; la eroare sau conflict sunt oprite. După repornire, reluarea se face la deblocarea registrului.
- Printarea, trimiterea și exportul așteaptă sincronizarea. Setările sensibile, atribuirile și operațiunile cu retur de stoc păstrează confirmarea completă. Datele financiare protejate nu sunt adăugate în baza normală sau în stocarea browserului.
- Companiile atribuite registrului separat sunt excluse din facturarea normală, rapoarte și statistici fără ștergerea istoricului. Un marcaj minim de vizibilitate se sincronizează în baza normală și funcționează pe Viewer și offline, după primirea replicii actualizate.
- Câmpurile de preț păstrează punctul zecimal în timpul editării. Catalogul și producția includ eticheta variantei produsului. Profilul companiei permite selectarea magazinului pentru afișarea facturilor acestuia.
- Include toate modificările v0.1.114. Actualizează întâi Writer-ul, verifică facturarea și sincronizează baza în Drive, apoi actualizează și sincronizează Viewer-ele. Nu reveni la un build vechi și nu șterge profilul aplicației cât există salvări criptate în așteptare.

### VR - Hub Management v0.1.114

- Dashboardul registrului separat permite filtrarea după luna curentă, o săptămână aleasă (luni–duminică) sau tot istoricul, cu același design ca dashboardul principal. Implicit este selectată luna curentă.
- Numărul și valoarea facturilor, Credit Notes și încasările urmăresc perioada selectată. Creditul disponibil și restul de plată rămân solduri actuale pentru tot istoricul, etichetate explicit; totalurile pe emitent respectă aceleași reguli.
- Selecția se păstrează la revenirea pe dashboard numai în memoria sesiunii și se șterge la blocarea registrului. Răspunsurile întârziate sau erorile nu afișează totaluri pentru o altă perioadă.
- Include toate modificările v0.1.113. Filtrarea este doar de consultare, fără modificarea datelor financiare, scrieri în Drive, migrare sau schimbări în platformă.

### VR - Hub Management v0.1.113

- Writer poate genera o cheie nouă de recuperare din Registru separat → Setări, după confirmarea PIN-ului actual. Cheia permite activarea unui Viewer nou, cu PIN propriu.
- Cheia este afișată o singură dată, după verificarea salvării în Drive, și dispare la părăsirea paginii, blocarea registrului sau după două minute. Nu este păstrată în clar în fișiere, loguri ori memoria de navigare.
- Facturile, plățile, numerotarea, PIN-ul Writer și accesul Viewer-elor deja activate rămân neschimbate. Operația include un backup criptat, protecție împotriva cererilor simultane și reluare sigură după întreruperi.
- Include toate modificările v0.1.112, fără migrare de bază de date sau schimbări în platformă. Actualizarea nu generează automat o cheie și nu revocă accesul calculatoarelor deja autorizate.

### VR - Hub Management v0.1.112

- Revenirea în Clienți & Entități și Facturi păstrează poziția listei, căutarea, filtrele și fila profilului, în registrul normal și în registrul separat.
- Restaurarea poziției așteaptă încărcarea datelor; reîncărcarea după salvare păstrează lista vizibilă. Închiderea editorului și a dialogului de schimbare a emitentului restabilește focusul fără deplasarea paginii.
- Preferințele de navigare există numai în memoria sesiunii. Registrul separat le șterge la blocare, atât pentru Writer, cât și pentru Viewer; drepturile de acces rămân neschimbate.
- Include toate modificările v0.1.111, fără migrare sau modificare a datelor financiare, fără schimbări în platformă ori în sincronizarea Drive.

### VR - Hub Management v0.1.111

- Sincronizarea facturării include comenzile livrate, indiferent dacă livrarea este confirmată de șofer sau de admin, în ambele registre. Comenzile deschise și blocate rămân eligibile; cele anulate sunt excluse.
- Cantitățile livrate au prioritate față de cele comandate; zero livrat nu este facturat. Dacă livrarea nu este completată, se păstrează cantitatea comandată. Prețurile originale ale comenzilor sunt păstrate.
- Hubul verifică explicit suportul platformei pentru comenzile livrate și oprește importul dacă API-ul este vechi, evitând rezultate incomplete. Platforma păstrează compatibilitatea cu versiunile vechi de hub.
- Facturile deja emise nu sunt rescrise automat. Modificările sursei rămân supuse verificării manuale, cu păstrarea protecției împotriva facturării duplicate.
- Include toate modificările v0.1.110, fără migrare de bază de date sau seif și fără modificarea datelor de livrare ori a aplicației șoferilor.

### VR - Hub Management v0.1.110

- Creditul disponibil se aplică automat la emiterea facturilor noi, manuale sau importate, în ambele registre. Se folosesc numai fondurile aceleiași companii și aceluiași emitent; registrele și datele test/live rămân separate. Valoarea facturii și încasările nu se modifică, iar surplusul rămâne disponibil.
- Aplicarea creditului se salvează atomic cu factura, cu istoric și protecție la reîncercare. Facturile existente nu sunt modificate automat. Anularea unei facturi din registrul separat cu credit aplicat necesită mai întâi reversarea creditului.
- Viewer poate consulta registrul separat după activarea cu cheia de recuperare și un PIN local. Poate vedea clienți, facturi, plăți și Credit Notes și poate deschide, imprima sau trimite documente. Modificările rămân exclusiv pe Writer.
- Viewer citește seiful verificat din Drive fără încărcări sau modificări; datele decriptate rămân în memorie. Credencialele protejate de sistem și PDF-urile temporare pentru acțiunile native sunt tratate separat.
- Include toate modificările v0.1.109, fără migrare de bază de date/seif și fără modificări în platforma clienților.

### VR - Hub Management v0.1.109

- Facturile folosesc mai eficient spațiul paginii, păstrând fontul și denumirile bilingve. Totalul este rezervat numai după ultimele produse; în exemplul verificat încap 22 de produse și totalul pe prima pagină, în loc de 17 produse.
- OUTSTANDING INVOICES afișează Company: compania clientului și, dedesubt, Store: magazinul. Emitentul nu mai este repetat în acest antet; calculul soldului rămâne limitat la magazin și emitent.
- Istoricul plăților din registrul separat afișează compania, factura și magazinul aferent. Avansurile și încasările reversate sunt identificate distinct.
- Numele clientului deschide profilul financiar din registrul separat, cu solduri, facturi și editor, încasări, Credit Notes, surse și aplicări de credit, magazine și filtrare după emitent.
- Păstrează izolarea registrului separat și toate modificările v0.1.108. Fără migrare de date sau modificări în platforma clienților. PDF-urile existente primesc noul format la regenerare.

### VR - Hub Management v0.1.108

- Registrul separat folosește editorul comun pentru data facturii, cantități, prețuri și adăugarea produselor. Păstrează numerotarea, comenzile sursă și încasările; verifică versiunea la salvare și permite reîncercarea fără reemitere.
- Lista facturilor are căutare, filtre și acțiuni cu iconuri pentru deschidere, WhatsApp, print, editare, emitent, plată și Credit Note. Facturarea manuală și navigarea sunt aliniate cu designul hubului.
- Setările juridice, bancare, logo-ul și designul PDF sunt comune cu facturarea normală; seriile și datele financiare ale registrului separat rămân independente. Salvarea setărilor comune nu modifică numerotarea.
- Facturile din ambele registre afișează balanța magazinului sus în dreapta. OUTSTANDING INVOICES continuă imediat după factură când există spațiu, cu antete și valori centrate și paginare pentru liste lungi.
- Soldul registrului separat include doar același magazin și emitent, separă test/live și scade plățile și creditele active. PDF-ul se regenerează din datele autoritative înainte de deschidere/trimitere/print.
- Include corecțiile v0.1.107, fără migrare nouă de bază de date sau modificări în platforma clienților. Nu rescrie automat PDF-urile deja descărcate/exportate.

### VR - Hub Management v0.1.107

- Schimbarea societății emitente este disponibilă pe Writer în ambele registre: originalul rămâne anulat în istoric, iar înlocuitoarea primește un număr din seria emitentului ales. Plățile și creditele blochează operațiunea; comenzile originale rămân legate și nu se facturează din nou.
- Editorul facturii păstrează catalogul și permite căutarea/adăugarea produselor dacă verificarea tarifelor VR Baker eșuează. Prețurile verificate se completează automat; cele neverificate trebuie introduse manual. Reîncărcarea tarifelor nu șterge modificările din editor.
- Textele generate în Credit Notes, Daily Cash și exporturile PDF de inventar/producție sunt în engleză. Denumirile și notele introduse de operator rămân neschimbate; PDF-urile existente primesc noul format la regenerare.
- Registrul separat folosește câmpuri, iconuri și tabele aliniate cu designul hubului, cu formulare adaptabile și indicator de salvare în Drive. Apăsările repetate în timpul salvării sunt blocate.
- Salvarea registrului separat elimină căutări Drive redundante, păstrând verificările de versiune și conținut. Nu adaugă bază de date sau cache pe disc; datele rămân în cloud, cu sesiune temporară în memorie.
- Include toate corecțiile v0.1.106. Nu introduce migrare de bază de date sau modificări în platforma clienților.

### VR - Hub Management v0.1.106

- Lista clienților din registrul separat afișează numele fiecărui magazin, împreună cu numărul de magazine al companiei.
- Bara de căutare filtrează după companie și magazine, fără diferențe între litere mari/mici sau diacritice. Afișarea păstrează toate magazinele companiei găsite.
- Filtrarea rămâne locală în pagina protejată, fără salvarea căutării, modificarea atribuirilor sau migrare de bază de date. Include toate corecțiile v0.1.105.

### VR - Hub Management v0.1.105

- Facturare manuală: compania se alege direct din rezultatele căutării după companie sau magazin, fără selector separat sau client preselectat automat. Selectorul produsului și butonul icon „+” încap în card inclusiv la ferestre mai înguste.
- Soldul și lista facturilor neachitate din PDF sunt limitate la magazinul facturat și același emitent, nu la toate magazinele companiei. Factura curentă apare o singură dată dacă este neachitată. PDF-urile existente reflectă corecția la regenerare; Statement-ul și totalurile companiei rămân neschimbate.
- „Istoric Plăți” înlocuiește „Plăți” și apare între „Facturi” și „Factură manuală”. Designul filtrelor, totalurilor și tabelului este aliniat cu restul facturării.
- Dashboardul pornește cu luna curentă. Modul săptămânal are calendar pentru săptămâni luni–duminică și navigare între intervale; cardul Credit Notes are icon în stilul celorlalte carduri. Restul de plată rămâne soldul actual din tot istoricul.
- Păstrează modificările din v0.1.104, fără migrare nouă sau modificarea contului clientului.

### VR - Hub Management v0.1.104

- Statement PDF în profilul companiei pe Writer, filtrat după emitent și perioadă, cu deschidere, print și trimitere. Nu adaugă Statement în contul clientului.
- Facturile regenerate includ lista facturilor neachitate și soldul total pentru aceeași companie și același emitent, inclusiv factura curentă dacă are rest de plată.
- Dashboard săptămânal luni–duminică și secțiune Plăți cu perioadă și căutare după client, magazin sau factură.
- Data încasării poate fi corectată; HSBC este disponibil ca bancă de plată. Încasările din alte surse permit introducerea manuală a sursei, fără șofer fictiv.
- Căutare extinsă după companie/magazin și în catalogul editorului. Pozițiile importate pot fi eliminate explicit după setarea cantității la zero, păstrând legăturile comenzilor și istoricul editării.
- Păstrează integral corecțiile v0.1.103, fără migrare nouă a bazei de date sau modificări ale contului clientului. Publicare autorizată pentru verificarea pe Windows; fluxurile native de print/WhatsApp și upgrade-ul pe calculatorul Writer necesită testare după instalare.

### VR - Hub Management v0.1.103

- Facturile din Drive folosesc un singur PDF, `Invoice_<număr>.pdf`, atât în folderul clientului, cât și în platformă. Fișierele vechi sunt redenumite/actualizate păstrând ID-ul; copiile confirmate sunt mutate recuperabil în coș doar după confirmarea publicării. Asocierile ambigue sau schimbate opresc unificarea.
- Salvarea unei facturi fără modificări păstrează pozițiile și revizia documentului. Reîncercarea unui PDF cu aceleași date nu creează fișiere sau versiuni Drive suplimentare.
- Migrarea 20 păstrează separat identitatea fișierului Drive, inclusiv când o editare invalidează temporar PDF-ul publicabil. Backupul verificat precede migrarea; nu se face rescriere automată a tuturor facturilor istorice.
- Facturile și Credit Notes au o listă persistentă de încărcări în Drive, separată de backupul bazei de date. Writer-ul reia documentele neconfirmate după repornire/reconectare; erorile de permisiuni, duplicatele și încercările epuizate sunt afișate cu posibilitate de reluare explicită.
- Hubul afișează „Salvat local — PDF-uri neconfirmate în Drive”, numărul documentelor și explicația blocajului. Regenerarea pentru deschidere/print/WhatsApp păstrează documentul în așteptare pe Writer, fără încărcări din Viewer.
- Încărcările păstrează fișierul existent și linkul inclusiv pentru Credit Notes din structura veche. PDF-urile au conținut determinist la reîncercare. Crearea folderelor concurente este serializată.
- Migrarea 19 creează un backup verificat înainte de adăugarea listei de sincronizare și preia facturile fără confirmare Drive și Credit Notes în așteptare/eroare. Nu schimbă numere, produse, sume, plăți sau documente din registrul separat.

### VR - Hub Management v0.1.102

- Trimiterea din registrul normal pregătește o copie locală verificată a PDF-ului, cu numele și extensia păstrate. Transferul Windows folosește această copie, fără acces de scriere la factura originală, și păstrează sursa disponibilă după predarea către WhatsApp. Copia este eliminată la închidere, blocare sau expirare; resturile unei opriri neașteptate sunt curățate la următoarea pornire. Confirmarea pregătirii nu este prezentată drept confirmare a livrării către destinatar.
- Printarea deschide mai întâi previzualizarea PDF-ului în hub, cu navigare între pagini și anulare fără imprimare. Alegerea imprimantei rămâne în dialogul Windows existent; acesta nu este folosit pentru previzualizare. Paginile sunt randate individual, fără încărcarea întregii facturi în memorie ca imagini.
- Trimiterea facturilor și Credit Notes din registrul separat folosește aceeași componentă nativă ca facturile obișnuite, cu PDF validat și proces păstrat pentru citirea atașamentului. Metoda veche PowerShell nu mai este folosită pentru aceste documente; blocarea registrului oprește transferurile sale, fără a închide dialogurile altor facturi.
- Câmpurile de cantitate și preț din Credit Notes permit ștergerea completă și rescrierea valorii; registrul separat nu mai reintroduce automat valoarea inițială. Valorile incomplete sunt semnalate la emitere, fără blocarea tastării.
- Alertele și confirmările rendererului sunt afișate în hub, fără ferestrele native Chromium care pot afecta focusul pe Windows. Confirmările financiare și distructive rămân explicite, cu anulare implicită; mesajele registrului separat dispar la blocarea acestuia.
- Butonul „Sincronizează Comenzi” oferă repararea confirmată și cu backup a asocierilor istorice, apoi reîncarcă aceeași săptămână. Nu mai necesită mutarea în pagina „Clienți & Entități” pentru acest pas; emiterea facturilor rămâne separată și protejată împotriva duplicatelor.

### VR - Hub Management v0.1.101

- Repară eroarea „db is not defined” la asocierea PDF-urilor existente și încărcarea facturilor în Drive.
- Sincronizarea completă poate repara asocierile istorice cu o companie verificată și poate prelua unirile de magazine aprobate în platformă. Writer-ul cere confirmare și creează un backup verificat înainte de modificare.
- Facturile, produsele, sumele și comenzile originale sunt păstrate. Legătura importului se mută pe magazinul păstrat, fără facturare dublă; conflictele de perioadă, plăți sau credite opresc repararea.
- Înregistrările virtuale vechi, fără istoric financiar și deja înlocuite printr-o asociere exactă, nu mai aglomerează lista companiilor și coada de publicare. Datele istorice nu sunt șterse.
- Include toate modificările din v0.1.100. După actualizare, rulează sincronizarea din „Clienți & Entități”, verifică lista și confirmă repararea, apoi reîncearcă asocierea PDF-urilor și publicarea facturilor.

### VR - Hub Management v0.1.100

- Editarea facturii actualizează PDF-ul de lucru existent în Drive și îl mută din structura veche în folderul clientului, păstrând ID-ul și linkul. Copiile tehnice ale platformei rămân separate; duplicatele ambigue nu sunt suprascrise automat.
- Sincronizarea completă verifică numărul de companii și magazine înainte de reconciliere. Magazinele inactive și clienții fără acces propriu își păstrează asocierile și facturarea comenzilor introduse de admin, agent sau standing orders.
- Entitățile care nu mai apar în VR Baker sunt marcate separat, fără ștergerea istoricului. Publicarea companiilor dispărute este oprită; numele duplicate sunt semnalate fără unire automată.
- Rezultatul și erorile sincronizării sunt afișate în interfață. Panoul de publicare se actualizează automat, iar ID-urile PostgreSQL istorice valide nu mai sunt respinse de validatorul facturării.
- Migrarea locală 18 păstrează datele și creează o copie verificată înainte de upgrade. Necesită API-ul compatibil cu exportul complet; nu activează accesul clienților și nu înlocuiește verificarea facturilor/PDF-urilor rămase.

### VR - Hub Management v0.1.99

- Include integral corecțiile din v0.1.98 și modificările din ramura de publicare a facturilor clienților, fără revenire la o versiune mai veche.
- Pregătește sincronizarea privată a facturilor și soldurilor din Writer către platformă, cu o coadă persistentă, revizii și reîncercări idempotente. Activarea sincronizării și accesul clienților rămân controlate separat, după verificare și reconciliere.
- PDF-urile încărcate în Drive sunt legate de ID-ul și revizia facturii; copiile existente pot fi asociate prin verificarea conținutului, fără suprascriere sau ștergere automată.
- Migrarea bazei de date la versiunea 17 creează o copie verificată înainte de upgrade, inclusiv pentru bazele aflate deja la versiunea 16.

### VR - Hub Management v0.1.98

- Editorul facturii permite adăugarea produselor din catalog inclusiv pe facturile importate. Cantitatea și prețul unitar pot fi ajustate manual, iar numărul facturii, încasările și comenzile originale sunt păstrate.
- Produsele adăugate preiau tariful clientului din VR Baker, inclusiv reducerile pe produs, categorie sau client; în lipsa reducerilor se aplică prețul standard. Dacă tarifele nu pot fi verificate online, adăugarea este blocată cu explicație, fără a împiedica editarea pozițiilor existente.
- Iconul „Deschide factura” este disponibil din nou alături de WhatsApp și printare. Erorile deschiderii PDF-ului sunt afișate corect.
- Componenta Windows de printare și partajare nu mai este lansată cu fereastra ascunsă. Printarea are limite de așteptare și mesaje explicite pentru blocaje; anularea rămâne distinctă de eroare, iar după o trimitere neconfirmată operatorul este avertizat să verifice coada imprimantei înainte de reîncercare.

### VR - Hub Management v0.1.97

- Corectarea manuală a cantităților și prețurilor funcționează și pentru facturile importate; totalurile și statusul plății se recalculează, păstrând încasările, identitatea emitentului și legăturile cu importul original. Modificările sunt auditate.
- Același editor este disponibil prin iconul de editare din Facturi Emise și din profilul clientului, în filele Facturi Restante și Toate Facturile. Editarea rămâne disponibilă numai pe Writer, fără a permite modificarea facturilor anulate sau cu credite asociate.
- Salvarea locală este confirmată separat de actualizarea PDF-ului și de încărcarea Google Drive; erorile sau întârzierile cloud nu mai sunt prezentate ca eșec al salvării facturii.
- PDF-ul folosit la regenerare, trimitere și printare este construit din factura salvată, inclusiv după corectarea manuală a unei comenzi importate.
- Trimiterea facturilor folosește o componentă Windows nativă cu DataTransferManager și PDF atașat, în locul comenzii Explorer. Printarea folosește dialogul Windows și randarea PDF nativă, fără previzualizarea PDF incompatibilă din Electron.
- Componenta Windows x64 include propriul runtime .NET și este verificată înainte de împachetare. Necesită Windows 10 build 19041 sau mai nou / Windows 11; WhatsApp Desktop trebuie să fie disponibil ca destinație Windows Share.

### VR - Hub Management v0.1.96

- Facturile active pot fi trimise rapid prin Windows Share cu PDF-ul deja atașat; operatorul alege WhatsApp și apoi contactul, fără Explorer, WhatsApp Web sau alerte blocante.
- Lista facturilor, profilul clientului și pagina de generare afișează aceleași iconuri compacte pentru WhatsApp și printare, cu tooltipuri, accesibilitate din tastatură și stare de încărcare.
- Printarea deschide direct dialogul Windows, iar anularea lui nu este raportată ca eroare.
- Writer și Viewer pot trimite sau printa numai PDF-ul rezolvat autoritar după ID-ul unei facturi active; căile arbitrare și facturile anulate sunt refuzate în procesul principal.

### VR - Hub Management v0.1.95

- Previzualizarea comenzilor afișează numere consecutive pentru fiecare factură pregătită, cu secvențe independente pentru `THE GOODNESS BAKER LTD` și `VATRA ROMANEASCA LTD`; contoarele reale continuă să avanseze numai la emitere.
- Facturile și Credit Notes noi sau regenerate sunt organizate local și în Google Drive în foldere distincte pentru fiecare client, păstrând compatibilitatea de citire cu locațiile vechi.
- Regenerarea unei facturi înlocuiește copia verificată din folderul clientului, iar ștergerea definitivă din Modul test elimină și PDF-urile asociate din Google Drive și de pe calculator.
- Data unei facturi importate din VR Baker poate fi corectată manual fără modificarea pozițiilor, cantităților sau prețurilor provenite din comandă.
- Câmpurile PIN ale registrului separat acceptă din nou introducerea normală de la tastatură pe Windows și păstrează mascarea celor șase cifre.

### VR - Hub Management v0.1.94

- Repară reconectarea Google Drive din v0.1.93: buildul Windows include din nou perechea completă de credentiale a clientului OAuth Desktop la schimbul codului de autorizare, păstrând portul local dinamic, PKCE și validarea stării.
- Workflow-ul de release refuză publicarea dacă lipsește oricare dintre valorile OAuth necesare, prevenind generarea unui installer care nu se poate conecta la Google Drive.
- Mesajul pentru o configurație OAuth incompletă nu mai identifică eronat clientul existent drept aplicație Web.

### VR - Hub Management v0.1.93

- Reconectarea Google Drive folosește un port local liber ales automat, eliminând conflictele produse de portul fix la autentificarea OAuth pe Windows.
- Tokenul este salvat numai după ce aplicația verifică efectiv accesul la Google Drive; erorile de autorizare, rețea și configurare sunt afișate explicit operatorului.
- Verificarea opțională a emailului contului nu mai poate marca drept defectă o conexiune Drive funcțională.
- Setările afișează numai folderul principal `My Drive / VR - Management`, fără numele sau calea fișierului bazei de date și a facturilor.
- Registrul separat refuză configurarea înainte ca accesul Google Drive al Writer-ului să fie verificat.

### VR - Hub Management v0.1.92

- Adaugă registrul oficial separat, disponibil numai pe Writer prin gestul ascuns și un PIN de 6 cifre, cu blocare temporară după încercări greșite, expirarea sesiunii și cheie de recuperare.
- Starea autoritară este criptată AES-256-GCM în `My Drive / VR - Management / Duplicat`; facturarea normală verifică manifestul opac din Drive și exclude automat companiile și comenzile atribuite registrului separat.
- Registrul folosește seriile independente `TGBL`, `VRL`, `CN-TGBL` și `CN-VRL` și permite facturi individuale, manuale, pe zonă sau pentru toate magazinele eligibile.
- Include anulare și reemitere auditabilă, Credit Notes integrale sau parțiale, încasări separate pe emitent, credit FIFO, reversări și retur generic în stoc.
- PDF-urile protejate pot fi deschise sau partajate temporar prin Windows Share, iar exportul lunar creează un registru Excel și copii ale documentelor pentru contabilitate în folderul `Duplicat`.
- Modul test marchează documentele `TEST – NOT A TAX INVOICE`, creează backupuri criptate înaintea ștergerilor și blochează trecerea live până la eliminarea documentelor și a datelor financiare de test și revenirea contoarelor la valorile inițiale.
- Viewer-ele nu primesc niciun API al registrului, iar fișierele temporare sunt curățate la blocare, expirare, închidere și următoarea pornire.
- În Modul test normal, facturile deja anulate pot fi șterse definitiv împreună cu dependențele lor financiare pentru pregătirea bazei live.

### VR - Hub Management v0.1.91

- Societatea emitentă se configurează acum direct în profilul fiecărui client din `Clienți & Entități`, cu alegeri distincte pentru emitentul implicit, `VATRA ROMANEASCA LTD` și `THE GOODNESS BAKER LTD`.
- Alegerea se aplică tuturor magazinelor clientului și numai facturilor viitoare; istoricul, plățile și creditele existente rămân legate de emitentul original.
- Migrarea SQLite v16 păstrează atribuirile Vatra existente ca explicite și tratează clienții Goodness existenți drept utilizatori ai emitentului implicit.
- Replica Writer este publicată exclusiv în folderul existent `My Drive / VR - Management / Baza de date`, iar facturile în `My Drive / VR - Management / Facturi`.
- Fiecare upload al bazei și al PDF-urilor este confirmat prin folder părinte, nume, dimensiune și checksum MD5; o conexiune OAuth existentă nu mai este raportată fals drept sincronizare funcțională.
- Reconectarea Writer-ului publică imediat un snapshot verificat, sincronizarea automată raportează eșecurile în interfață, iar o bază locală goală nu poate suprascrie nici copia nouă, nici backupul istoric.
- Ecranele de facturare nu mai pretind că PDF-ul se află în Google Drive atunci când încărcarea sau verificarea lui a eșuat.

### VR - Hub Management v0.1.90

- Facturile săptămânale pot fi filtrate și generate atomic pentru o singură zonă de livrare, inclusiv grupa controlată `FĂRĂ ZONĂ ALOCATĂ`.
- Zonele active, culoarea, șoferul și ordinea magazinelor sunt preluate read-only prin același export VR Baker, fără o sincronizare desktop separată.
- Emiterea pe zonă revalidează sursa în backend, omite facturile deja generate și păstrează emitentul, seria și contorul propriu fiecărei societăți.
- În Modul test, ștergerea unei facturi elimină tranzacțional și încasările, Credit Notes, aplicările de credit și legăturile de reemitere asociate, după crearea obligatorie a unui backup verificat.
- Efectele Credit Notes asupra stocului și soldurilor sunt inversate înaintea ștergerii, iar contoarele sunt retrase numai când numărul șters este ultimul număr sigur.
- Simulatorul recompilă automat `better-sqlite3` pentru ABI-ul Electron înainte de pornire și îl readuce la ABI-ul Node înaintea testelor, evitând eroarea `NODE_MODULE_VERSION`.

### VR - Hub Management v0.1.89

- Bazele existente pot trece corect de la schema v14 la v15: indicii pentru ordinea produselor sunt creați numai după adăugarea coloanelor necesare, eliminând pornirea fără fereastră din v0.1.88.
- Erorile fatale de inițializare sunt acum raportate operatorului printr-un dialog explicit, în loc ca aplicația să rămână fără fereastră și fără explicație.
- Pornirea Writer-ului nu mai afișează eroarea de reconciliere Daily Cash atunci când reconcilierea unică a fost deja aplicată sau ziua curentă a fost închisă manual.
- Verificarea markerului de reconciliere are loc înaintea citirii zilei și a backupului, evitând operații inutile la fiecare repornire sau actualizare.

### VR - Hub Management v0.1.88

- Ordinea produselor din `Product Order` (`display_order`) este sincronizată read-only din VR Baker Platform și folosită consecvent în cataloagele Hub Manager, selectoarele operaționale, vânzarea directă, facturi și Credit Notes.
- Liniile facturilor păstrează ordinea produsului în SQLite; resincronizarea catalogului poate reordona prezentarea documentelor existente fără a modifica denumiri, cantități, prețuri sau totaluri.
- Produsele fără o ordine configurată sunt afișate după produsele ordonate, cu fallback stabil alfabetic; materiile prime locale nu sunt afectate.
- Confirmarea ștergerii în Modul test acceptă numărul istoric afișat pentru facturile migrate înaintea introducerii seriilor, păstrând referința canonică în audit.
- Writer-ul poate emite facturi manuale dintr-o pagină dedicată, alegând compania, magazinul, data și produse existente din catalogul local.
- Emitentul, seria, numărul și denumirile bilingve ale produselor sunt rezolvate autoritar în backend; facturile manuale nu creează legături false cu comenzile VR Baker.
- Prețul standard este completat automat, cantitatea și prețul pot fi ajustate pentru document, iar PDF-ul este generat din factura recitită din SQLite.
- Viewer-ele pot vedea facturile replicate, dar nu pot emite facturi manuale.

### VR - Hub Management v0.1.87

- Facturile folosesc coloane compacte și centrate, cu mai mult spațiu pentru denumirile bilingve ale produselor și fără ruperea aceluiași produs între pagini.
- Data documentelor este afișată `DD-MM-YYYY`, referința facturii este evidențiată cu bold, iar numerotarea paginilor este calculată corect ca `Page X of Y`.
- Footerul facturilor și Credit Notes include creditul sistemului de facturare și site-ul `www.razvancristofor.ro`; totalurile sunt păstrate împreună cu ultimele poziții.
- Postcode-ul magazinului este importat read-only din VR Baker Platform, păstrat prin migrarea SQLite v14 și afișat separat de adresa companiei-client, fără dublare.
- Credit Notes folosesc aceleași reguli de dată, paginare, footer, culori și rânduri indivizibile, fără chenare negre.
- Modul de testare permite ștergerea definitivă numai a facturilor fără dependențe financiare, iar încasările pot fi corectate auditabil fără a afecta alte societăți emitente.
- Produsele sincronizate și documentele de facturare afișează numai numele în engleză și română, fără `variant label`.

### VR - Hub Management v0.1.86

- Writer-ul poate emite Credit Notes integrale sau parțiale pentru una sau mai multe facturi ale aceleiași companii și aceluiași emitent, inclusiv pentru facturi plătite.
- `THE GOODNESS BAKER LTD` și `VATRA ROMANEASCA LTD` au serii și contoare Credit Note independente, confirmate explicit înaintea primei emiteri și protejate împotriva reducerii sau reutilizării numerelor.
- Soldurile facturilor separă valoarea brută, suma creditată, valoarea netă, numerarul încasat, creditul aplicat și restul real; surplusurile devin credit disponibil izolat per companie și emitent.
- Creditul poate fi aplicat manual în ordine FIFO și reversat auditabil numai în cadrul aceluiași client și emitent.
- Returul în stoc este opțional și permis numai pentru produse mapate neechivoc; anularea internă inversează aplicările și mișcările de stoc fără a șterge documentul sau numărul.
- PDF-urile Credit Note folosesc snapshoturile juridice persistate, afișează tratamentul VAT corect pentru fiecare emitent și sunt salvate local și în Google Drive.
- Viewer-ele pot consulta documentele replicate, dar nu pot emite, anula, aplica credit sau modifica numerotarea.
- Migrarea SQLite v13 este atomică, idempotentă și creează un snapshot local verificat înainte de modificarea soldurilor financiare.

### VR - Hub Management v0.1.85

- Facturarea acceptă două societăți emitente: `THE GOODNESS BAKER LTD` ca emitent implicit VAT și `VATRA ROMANEASCA LTD` ca emitent alternativ non-VAT.
- Fiecare emitent are date juridice și bancare, culoare, serie și contor propriu; atribuirea se face o singură dată la nivelul companiei-client și se aplică automat tuturor magazinelor sale.
- Generarea individuală și loturile săptămânale mixte rezolvă emitentul exclusiv în backend, păstrează snapshotul juridic pe factură și anulează întregul lot dacă o configurare sau numerotare este invalidă.
- PDF-urile sunt separate pe emitent, iar facturile Vatra nu afișează și nu colectează VAT. Previzualizarea, lista facturilor, clienții și dashboardul permit filtrarea după emitent.
- Plățile, avansurile și creditele sunt izolate per companie și emitent, fără mutarea istoricului când atribuirea clientului se schimbă.
- Ștergerea definitivă a facturilor și PDF-urilor a fost eliminată. Facturile fără plăți pot fi anulate cu motiv și, pentru importurile săptămânale, reemise auditabil cu un număr nou.
- Migrarea SQLite este atomică și idempotentă: păstrează facturile și creditele existente la Goodness, detectează sigur numerele istorice și nu modifică VR Baker Platform, care rămâne read-only.

### VR - Hub Management v0.1.84

- Sincronizarea comenzilor acceptă toate identificatoarele UUID canonice stocate valid de PostgreSQL, inclusiv identificatoarele istorice fără marcajele RFC restrictive.
- Importul săptămânal continuă să respingă identificatori malformați și păstrează filtrarea comenzilor `open` și `locked`, fără acces de scriere în VR Baker Platform.
- Validatorul Edge Function folosește aceeași regulă ca aplicația Windows, prevenind erori similare la filtrare și paginare.

### VR - Hub Management v0.1.83

- La prima pornire după update, exclusiv pe calculatorul Writer, Daily Cash este reconciliat o singură dată la soldul fizic de `£241.74`.
- Diferența este înregistrată tranzacțional ca ajustare protejată, fără rescrierea sau ștergerea încasărilor și plăților existente.
- Un marker persistent împiedică repetarea ajustării la repornire; Viewer-ele primesc rezultatul numai prin replica verificată din Google Drive.

### VR - Hub Management v0.1.82

- Materiile prime rămân gestionate manual în aplicația Windows și primesc denumiri bilingve: engleză sus, română dedesubt, cu suport complet pentru diacritice.
- O singură actualizare a catalogului VR Baker sincronizează tranzacțional produsele finite folosite în producție și facturare, fără interogări duplicate.
- Sincronizarea automată la simpla deschidere a paginii a fost eliminată; catalogul este interogat numai când operatorul Writer apasă butonul de actualizare.
- Facturarea săptămânală folosește direct snapshotul produselor din comenzi și păstrează pe factură denumirea în engleză, denumirea în română, varianta și unitatea.
- PDF-urile facturilor afișează denumirea în engleză cu majuscule și denumirea în română pe rândul următor, fără a modifica facturile istorice.
- Produsele manuale vechi și toate stocurile, rețetele și istoricul local sunt păstrate; baza VR Baker Platform rămâne exclusiv read-only.

### VR - Hub Management v0.1.81

- Produsele finite se sincronizează automat din catalogul VR Baker Platform la deschiderea paginii și pot fi reîmprospătate manual prin butonul `Actualizează produse`.
- Produsele manuale sunt asociate după nume când există în catalog, iar cele rămase sunt arhivate fără ștergerea istoricului, rețetelor sau stocului existent.
- Prețul standard din catalog este completat automat în Vânzare Directă și poate fi ajustat înainte de încasare.
- Vânzările directe pot duce stocul produselor finite sub zero; producția ulterioară corectează automat soldul.
- Viewer-ele folosesc exclusiv catalogul replicat prin SQLite și nu contactează VR Baker Platform.

### VR - Hub Management v0.1.80

- Butonul `Încasează (Cash)` din Vânzare Directă înregistrează bonul cu protecție la apăsări repetate și actualizează imediat datele afișate.
- Erorile reale de validare, zi închisă, produs inactiv sau stoc insuficient sunt afișate operatorului fără pierderea produselor introduse pe bon.
- Cantitatea, prețul unitar și totalul sunt validate înainte de înregistrarea tranzacției.

### VR - Hub Management v0.1.79

- Daily Cash generează un raport PDF autoritar, structurat și paginat, cu solduri, totaluri pe categorii și tranzacții detaliate în GBP.
- Butonul `Trimite pe WhatsApp` folosește Windows Share cu PDF-ul deja inclus; operatorul alege WhatsApp și apoi destinatarul, fără introducerea sau salvarea unui număr.
- Writer-ul poate închide manual ziua și poate redeschide numai ziua calendaristică actuală; zilele închise blochează modificările și păstrează jurnalul operațiunilor.
- Închiderea automată de la 00:00 preia corect soldul final inclusiv după o închidere manuală, iar Viewer-ele rămân fără drepturi de modificare sau partajare.

### VR - Hub Management v0.1.78

- Toate câmpurile numerice folosesc un singur control stabil pentru tastatură în Electron/Windows; câmpurile native `type=number` sunt interzise prin test automat.
- Încasările, plățile, vânzările directe, facturarea, producția, rețetele și stocurile acceptă introducerea directă, lipirea și separatorul zecimal cu punct sau virgulă.
- Evenimentele intermediare de tastatură nu mai blochează câmpul: valorile sunt normalizate sigur în loc să fie respinse integral.
- Câmpurile text primesc global focus, cursor vizibil și selecție normală în aplicația Windows.

### VR - Hub Management v0.1.77

- Toate câmpurile de sumă, cantitate, preț și stoc acceptă introducerea directă de la tastatură, inclusiv separatorul zecimal cu punct sau virgulă.
- Soldul Daily Cash poate fi inițializat o singură dată la `£578.25`, apoi este administrat automat din încasări și plăți, fără editare manuală.
- Inițializarea soldului este protejată împotriva modificării sau ștergerii ulterioare și rămâne disponibilă numai pe calculatorul Writer.
- Ștergerea tranzacțiilor din Daily Cash reîncarcă imediat soldul și istoricul, iar erorile pentru zile închise sau intrări inexistente sunt afișate operatorului.

### VR - Hub Management v0.1.76

- Încasările și celelalte operațiuni Daily Cash sunt filtrate după data locală reală la care au fost înregistrate, nu după data unei sesiuni vechi.
- Writer-ul închide automat casa la ora locală 00:00 și transferă soldul final ca sold de deschidere al zilei noi; la prima pornire repară tranzacțiile de astăzi atașate sesiunii vechi.
- Câmpurile numerice pot fi completate normal de la tastatură în întreaga aplicație.
- Vânzarea Directă acceptă cantități întregi precum 1, 2, 3 sau 10, iar prețul unitar păstrează două zecimale.
- Introducerea cantității în Producție poate fi ștearsă și rescrisă fără blocarea valorii.

### VR - Hub Management v0.1.75

- Câmpurile din Setări → Personal afișează explicit textul și cursorul pe Windows.
- Formularele pentru angajați și șoferi păstrează stabil valorile tastate înainte de salvare.

### VR - Hub Management v0.1.74

- Daily Cash poate fi reconciliat cu numerarul fizic existent la trecerea din alt program; diferența este înregistrată auditabil, fără rescrierea istoricului.
- Calculul soldului curent este normalizat la două zecimale și noua ajustare este disponibilă numai pe calculatorul Writer.
- Notificarea de actualizare este păstrată în procesul principal și reaplicată după încărcarea interfeței, inclusiv pentru verificarea manuală din Setări.
- Detaliile updaterului sunt limitate la câmpurile necesare, iar notele versiunii sunt afișate ca text, fără interpretare HTML.

### VR - Hub Management v0.1.73

- Daily Cash permite setarea unui sold de deschidere cu două zecimale înainte de prima tranzacție, inclusiv `£1,893.24`.
- Încasările de la șoferi pot fi modificate sau șterse cât timp ziua de casă este deschisă.
- Zilele închise rămân imuabile, iar calculatoarele Viewer nu pot executa noile operații de casă.

### VR - Hub Management v0.1.72

- Autentificarea Google Drive folosește PKCE și nu mai include un client secret în pachetul desktop.
- Redenumire completă a aplicației, installerului și identității Windows în `VR - Hub Management`.
- Migrare atomică și idempotentă a bazei SQLite, backupurilor, credentialelor și rolului Writer/Viewer din instalările vechi.
- Sincronizare Google Drive actualizată, cu migrare compatibilă și verificarea replicilor înainte de aplicare.
- Roluri Writer/Viewer întărite și operațiuni de backup/restore cu validare și recuperare locală.
- Integrare read-only securizată cu VR Baker Platform, fără expunerea credentialelor în interfața aplicației.
- Facturare săptămânală tranzacțională pentru comenzile `open` și `locked`, cu protecție împotriva duplicatelor și detectarea modificărilor sursei.
- Eliminarea vechiului flux desktop de autentificare email/parolă pentru importurile externe.
- Întărirea validării IPC, operațiunilor de stoc, producție, casă, facturare, fișierelor PDF și sincronizării cloud.

### 📦 v0.1.70 - Modificări & Imbunătățiri Sistem Facturare PDF & Filtre

- **Personalizare & Optimizare Facturi PDF:**
  - Font **Arial (Unicode)** nativ pentru afișarea 100% corectă a diacriticelor românești (`ș`, `ț`, `ă`, `î`, `â`), rezolvând literele lipsă în LibreOffice și spațiile mari în Adobe Reader.
  - Compactare tabel produse pentru încăperea a **peste 25-30 de produse pe o singură pagină A4**.
  - Adăugare coloană **VAT (0% Zero-Rated)** și defalcare Subtotal / VAT / Total Due în sumar.
  - Logo optimizat și aliniat pe linia titlului INVOICE pentru salvare de spațiu vertical.
  - Afișare numere de telefon la beneficiar (BILL TO) atât pentru compania clientă, cât și pentru magazinul de livrare.

- **Setări Extinse de Facturare:**
  - Câmp dedicat pentru **Adresa Emitentului** (afișată sub ISSUER / FROM).
  - Configurare **două conturi bancare** cu denumirea băncii (ex: Barclays, Revolut, Lloyds), Account Number și Sort Code.
  - Setări de **culoare și opacitate/transparență (0-30%)** pentru rândurile alternate din tabelul de produse cu previzualizare în timp real.

- **Filtru Săptămânal Comenzi:**
  - Selectare ordine comenzi de Luni până Duminică cu marcare vizuală cu verde pentru zilele de Luni și săptămâna activă.

- **Organizare Cloud Sync Google Drive:**
  - Structurare automată a fișierelor în folderul rădăcină `VR - Management`, cu subfolderele `Facturi` și `Baza de date`.
