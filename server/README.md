# VEKTRA-server (VEKTRA 2.0)

Felles lagring, innlogging og loggbok for VEKTRA. Kjører på Node.js 22.13 eller nyere, med SQLite innebygd i Node. Ingen eksterne pakker og ingen Docker.

## Status (2.0.0-alfa.1)
- Innlogging med e-post og passord. Passordene krypteres med scrypt, og økten varer i 30 dager.
- **Grupper og klasser** (fra 2.0.0-alfa.14): grupper er det dere jobber i (loggbok, utstilling, lærertilgang) og har gruppekode (6 tegn) som kan byttes og stenges. Klasser (stamklasser, f.eks. 1BAA) brukes bare i klassekart og makkerpar. Hver elev har én gruppe og én klasse, og begge kan byttes rett i elevraden under Klasser og elever.
- Eleven registrerer seg med fornavn, e-post, passord og gruppekode, og velger klassen sin fra en liste. Kontoen **venter** til en lærer godkjenner den.
- Læreren kan godkjenne, avvise, stenge og flytte elever, og nullstille passord (midlertidig passord som eleven må bytte).
- Administratoren lager lærerkontoer.
- Loggbok: eleven skriver logger med bilder og video. **Lever** gjør ferdige logger synlige for læreren, og tilbakemeldingen vises for eleven. En levert logg er låst.
- Tilgangen sjekkes på serveren. Eleven ser bare sine egne logger og filer, og læreren ser bare det som er levert.
- Sikkerhetskopi av databasen hver natt (de siste 14 beholdes), og grense på antall innloggingsforsøk.
- **Nettleserversjon** (`web/`) i samme stil som VEKTRA, og den virker på PC, Mac, Chromebook, nettbrett og mobil:
  - Elev: registrering, Min loggbok (bilder, video, egenvurdering 1–6, kompetansemål), Lever og Min konto
  - Lærer: Lærerens oversikt med tilbakemelding, Klasser og elever (godkjenning og klassekoder) og Lærere (admin)

- **Utstilling** (Lærer → Utstilling): bilder og videoer fra leverte logger, uten navn, samlet til en presentasjon i fullskjerm (forside, bilder, video, sluttside, automatisk avspilling). Bare det eleven har krysset av for («Kan brukes i utstilling»), vises. Testmodus under Admin → Innstillinger lar administratoren gi lov på vegne av elever, og det lagres hvem som gjorde det.
- **Klassekart** (Lærer → Klassekart, bare lærere): rom med pulter, ganger, dobbeltpulter og 8 farger (felles for alle lærere), flere oppsett per klasse og rom, dra/klikk elever, tilfeldig plassering med faste plasser, fravær og regler, vis på tavla (også snudd), utskrift på A4. Fanen **Makkerpar**: grupper på 2–5 med regler om hvem som ikke skal være sammen.
- **Elevbilder**: læreren laster opp under Klasser og elever og bekrefter at eleven har sagt ja (lagres hvem og når). Bildet beskjæres til kvadrat i nettleseren. Bare lærere ser det (klassekart, makkerpar, elevlister, Lærerens oversikt, utskrift); eleven ser sitt eget under Min konto og kan fjerne det selv. Aldri med i utstillinger.
- **Lærer per klasse** (Admin → Lærere → «Klasser»): administratoren velger hvilke klasser hver lærer har tilgang til. Admin ser alltid alle. Serveren sjekker tilgangen i alle ruter (elever, logger, oversikt, bilder, klassekart, regler, utstillingsutvalg). Lærere som fantes før dette, beholdt alle klasser.
- **Sletting (bare admin)**: «Slett …» ved hver elev – velg logger (med bilder/video), elevbilde og/eller kontoen. Slettes kontoen mens noe beholdes, blir eleven «tidligere elev» (kan ikke logge inn, e-posten frigjøres, innholdet står med navnet til admin sletter det). I elevens loggbok kan admin slette enkeltlogger og enkeltbilder/-videoer.

**Ikke laget ennå:** Server-valget i PC-programmet, installasjon på vektraserver og felles moduler (oppgavetavle, prosjekter, HMS). Modulene flyttes over én og én.

### Prosjektledelse (fra 2.0.0-alfa.17)
Prosjekter og Oppgavetavle (Tavle, Gantt og Liste, med utskrift av tavla, lista og tidsplanen), som «Ledelse av prosjekter» i 1.22.
Et prosjekt hører til én gruppe. Alle elevene i gruppa ser prosjektet og kan lage, flytte og endre oppgaver; bare lærere med tilgang til gruppa lager, endrer og sletter selve prosjektet. Tilgangen sjekkes mot elevens gruppe hver gang, så den følger eleven når hun flyttes til en annen gruppe. Da blir «Ansvarlig» stående tom der eleven var ansvarlig i den gamle gruppa (også når en elev eller lærer slettes, eller læreren mister tilgangen til gruppa). En gruppe med prosjekter kan ikke slettes.

### Risikovurderinger (fra 2.0.0-alfa.19)
Under Prosjektledelse, med samme skjema som HMS › Risikovurderinger i 1.22 (farer, S × K før og etter tiltak, faresoner, matrise, «Alle risikoer», utskrift).
Vurderingen hører til gruppa til den som laget den. En vurdering læreren lager, er for hele gruppa (alle elevene ser og fyller den ut). En elev legger til medelever fra samme gruppe; alle som er med, ser og fyller ut den samme vurderingen og kan levere den. Etter levering er den låst til læreren setter «Godkjent» eller «Må forbedres» med kommentar. Flyttes en elev til en annen gruppe, er hun ikke lenger med. Oppgaver kan kobles til en vurdering og viser da 🛡 risiko før → etter på oppgavetavla.

### Avvik (fra 2.0.0-alfa.21)
Under Prosjektledelse, med samme skjema og liste som Arbeidsmiljø › Avvik i 1.22 (tittel, type, sted, alvorlighetsgrad, inntraff, beskrivelse, merkelapper, forslag til tiltak, ansvarlig, frist, oppfølging, bilder som vedlegg, ID AV-ÅÅÅÅ-n, utskrift).
Avviket hører til gruppa til den som meldte det, og hele gruppa ser det. Den som meldte, retter registreringen mens det er åpent. Lærerne og den som er ansvarlig for tiltaket, følger opp (status og utført tiltak). Bildene lagres som filer på serveren.

### HMS-sjekkliste (fra 2.0.0-beta.4)
Under Prosjektledelse, som Arbeidsmiljø › HMS-sjekkliste i 1.22. Hver gruppe har sin egen sjekkliste, og bare lærerne endrer punktene (standardlista fra 1.22 eller kopi fra en annen gruppe kan legges inn med ett klikk).
Elever og lærere gjør kontroller (dato, sted, hva som er i orden, kommentar), og hele gruppa ser dem. Punkter som ikke er i orden, kan meldes som avvik med én gang (type HMS-avvik, merket «HMS-kontroll»). Tom sjekkliste og kontrollene kan skrives ut. Forsiden viser HMS-kontroller per uke sammen med avvikene.

### Oversikt (forsiden, fra 2.0.0-beta.3)
Første side etter innlogging, øverst i menyen. Lærere ser nøkkeltall, «Venter på deg» (elever som venter, leverte logger uten tilbakemelding, leverte risikovurderinger, avvik der læreren er ansvarlig), åpne risikotiltak per sone, kommende frister, siste risikovurderinger og avvik siste 8 uker, med gruppevelger. Elever ser egne oppgaver, egne risikovurderinger, gruppas avvik og loggboka. Alt hentes i én forespørsel (`GET /api/forside`).

### Utseende som VEKTRA 1.22
Nettversjonen har samme ramme som PC-programmet: meny med moduler, søkefelt (Ctrl+K) for sider, elever, grupper og klasser, dato med ukenummer og sti over sidetittelen. Tilbake-knappen i nettleseren og på musa går til forrige side.

## Installere på vektraserver
```
curl -fsSL https://raw.githubusercontent.com/Thogrnd/VEKTRA/v2/server/installer.sh -o installer.sh
sudo bash installer.sh
sudo vektra-admin ny-admin "Ditt navn" din@epost.no
```
Senere oppdateringer: **Admin → Oppdateringer → Oppdater nå** i nettleseren, eller `sudo vektra-oppdater` på serveren.
Knappen legger lappen `oppdater-na` i datamappa; vakt-tjenesten `vektra-oppdater.path` kjører da `vektra-oppdater` (filene ligger i `drift/`). VEKTRA-tjenesten selv får ingen administratorrettigheter. Loggen: `journalctl -u vektra -n 50`.
Koden ligger i `/opt/vektra` og dataene i `/var/lib/vektra`.

**Sikkerhetskopi:** `vektra-kopi.timer` tar kopi hver natt kl. 02 av database, bilder og video til `/var/lib/vektra-kopi` (7 dager) og til USB-disken på `/mnt/vektra-kopi` (90 dager). Uendrede filer deles mellom kopiene (harde lenker). Databasen kopieres også før hver oppdatering. USB-disken gjøres klar med `sudo vektra-usb` (formaterer – godtar bare USB-disker, aldri systemdisken, og krever at du skriver SLETT). Status vises under **Admin → Server**.

**Gå tilbake:** Admin → Oppdateringer → «Gå tilbake til forrige versjon», eller `sudo vektra-oppdater tilbake`.

## Kjøre lokalt
```
cd server
npm start
npm test
```

## Første gang
```
node admin.js ny-admin "Thomas Grøndahl" thomasg@ofk.no
```
Kommandoen skriver ut et midlertidig passord. Du må velge et nytt passord første gang du logger inn.

## Innstillinger
| Variabel | Standard | Forklaring |
|---|---|---|
| `VEKTRA_PORT` | 3000 | Porten serveren lytter på |
| `VEKTRA_HOST` | 127.0.0.1 | Bare lokalt. Tailscale Funnel sender videre hit |
| `VEKTRA_DATA` | `./data` | Database, mediefiler og sikkerhetskopier |

## API (kort)
Alle forespørsler som endrer noe må ha hodet `X-VEKTRA: 1`.

| | |
|---|---|
| `GET /api/registrering/klasser?kode=` | Gruppenavn og klasseliste for gruppekoden (åpen, begrenset) |
| `POST /api/registrer` | Elev registrerer seg med gruppekode og velger klasse (`stamklasseId`) |
| `POST /api/logginn`, `POST /api/loggut`, `GET /api/meg`, `POST /api/meg/passord` | Innlogging og egen konto |
| `GET/POST /api/klasser`, `PATCH /api/klasser/:id`, `POST /api/klasser/:id/ny-kode` | Klasser (lærer) |
| `GET /api/elever`, `POST /api/elever/:id/godkjenn`, `…/avvis`, `…/nullstill-passord`, `PATCH /api/elever/:id` | Elever (lærer) |
| `GET/POST /api/laerere`, `PATCH /api/laerere/:id` | Lærere (admin) |
| `GET/POST /api/logger`, `PUT/DELETE /api/logger/:id`, `POST /api/logger/lever` | Loggbok |
| `PUT /api/logger/:id/tilbakemelding`, `GET /api/oversikt/:klasse` | Tilbakemelding og Lærerens oversikt |
| `POST /api/media`, `GET /api/media/:fil` | Bilder (maks 15 MB) og video (maks 600 MB, 2 minutter) |
