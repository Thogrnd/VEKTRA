/* VEKTRA-server – database (SQLite via Node sin innebygde node:sqlite, ingen eksterne pakker) */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SKJEMA_VERSJON = 14;

function apneDb(dataMappe) {
  fs.mkdirSync(dataMappe, { recursive: true });
  const db = new DatabaseSync(path.join(dataMappe, 'vektra.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (nokkel TEXT PRIMARY KEY, verdi TEXT);

    -- klasser med klassekode som elevene bruker når de registrerer seg
    CREATE TABLE IF NOT EXISTS klasser (
      id TEXT PRIMARY KEY,
      navn TEXT NOT NULL,
      skolear TEXT NOT NULL DEFAULT '',
      kode TEXT UNIQUE,
      kode_aktiv INTEGER NOT NULL DEFAULT 1,
      opprettet TEXT NOT NULL
    );

    -- alle brukere: admin, laerer, elev
    -- status: venter (elev som ikke er godkjent ennå), aktiv, stengt
    CREATE TABLE IF NOT EXISTS brukere (
      id TEXT PRIMARY KEY,
      rolle TEXT NOT NULL CHECK (rolle IN ('admin','laerer','elev')),
      navn TEXT NOT NULL,
      epost TEXT NOT NULL UNIQUE COLLATE NOCASE,
      passord TEXT NOT NULL,
      klasse_id TEXT REFERENCES klasser(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'aktiv' CHECK (status IN ('venter','aktiv','stengt')),
      bytt_passord INTEGER NOT NULL DEFAULT 0,
      opprettet TEXT NOT NULL,
      godkjent_av TEXT,
      godkjent TEXT
    );

    CREATE TABLE IF NOT EXISTS okter (
      token_hash TEXT PRIMARY KEY,
      bruker_id TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      opprettet TEXT NOT NULL,
      utloper TEXT NOT NULL
    );

    -- loggbok: selve loggen lagres som JSON (samme felt som i PC-programmet),
    -- mens feltene serveren trenger for tilgang og oversikt ligger i egne kolonner
    CREATE TABLE IF NOT EXISTS logger (
      id TEXT PRIMARY KEY,
      elev_id TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      klasse_id TEXT,
      dato TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'utkast' CHECK (status IN ('utkast','ferdig')),
      data TEXT NOT NULL,
      levert TEXT,
      tilbakemelding TEXT,
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS logger_elev ON logger(elev_id);
    CREATE INDEX IF NOT EXISTS logger_klasse ON logger(klasse_id);

    -- opplastede bilder og videoer
    CREATE TABLE IF NOT EXISTS media (
      fil TEXT PRIMARY KEY,
      eier_id TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      opprettet TEXT NOT NULL
    );
  `);
  // --- versjon 2: utstillinger og lov til å bruke bilder/video ---
  const kolonner = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map(k => k.name);
  if (!kolonner('media').includes('utstilling')) {
    db.exec(`ALTER TABLE media ADD COLUMN utstilling INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE media ADD COLUMN utstilling_av TEXT;
      ALTER TABLE media ADD COLUMN utstilling_tid TEXT;`);
  }
  if (!kolonner('brukere').includes('utst_standard')) db.exec('ALTER TABLE brukere ADD COLUMN utst_standard INTEGER NOT NULL DEFAULT 0;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS utstillinger (
      id TEXT PRIMARY KEY,
      tittel TEXT NOT NULL,
      data TEXT NOT NULL,
      av TEXT,
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS utstilling_innhold (
      utstilling_id TEXT NOT NULL REFERENCES utstillinger(id) ON DELETE CASCADE,
      fil TEXT NOT NULL REFERENCES media(fil) ON DELETE CASCADE,
      rekkefolge INTEGER NOT NULL,
      tekst TEXT NOT NULL DEFAULT '',
      fag TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (utstilling_id, fil)
    );
  `);
  db.prepare('INSERT OR IGNORE INTO meta (nokkel, verdi) VALUES (?, ?)').run('testmodus_samtykke', '1');

  // --- versjon 3: klassekart og makkerpar (bare for lærere) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS rom (
      id TEXT PRIMARY KEY,
      navn TEXT NOT NULL,
      data TEXT NOT NULL,            -- {rader, kolonner, gang: ["i-j"], par: ["i-j"], farger: {"i-j": 0-7}}
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oppsett (
      id TEXT PRIMARY KEY,
      klasse_id TEXT NOT NULL REFERENCES klasser(id) ON DELETE CASCADE,
      rom_id TEXT NOT NULL REFERENCES rom(id) ON DELETE CASCADE,
      navn TEXT NOT NULL,
      plasser TEXT NOT NULL DEFAULT '{}',   -- {"i-j": elevId}
      laste TEXT NOT NULL DEFAULT '[]',     -- ["i-j"] faste plasser
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oppsett_klasse ON oppsett(klasse_id, rom_id);
    CREATE TABLE IF NOT EXISTS regler (
      id TEXT PRIMARY KEY,
      klasse_id TEXT NOT NULL REFERENCES klasser(id) ON DELETE CASCADE,
      a TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      b TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      opprettet TEXT NOT NULL
    );
  `);
  // --- versjon 4: elevbilder (bare lærere ser dem; lagres med hvem som bekreftet samtykke og når) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS elevbilder (
      elev_id TEXT PRIMARY KEY REFERENCES brukere(id) ON DELETE CASCADE,
      fil TEXT NOT NULL,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      samtykke_av TEXT NOT NULL,
      samtykke_tid TEXT NOT NULL
    );
  `);
  // --- versjon 5: hvilke klasser hver lærer har tilgang til (admin ser alltid alle) ---
  const fantesFor = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'laerer_klasser'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS laerer_klasser (
      laerer_id TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      klasse_id TEXT NOT NULL REFERENCES klasser(id) ON DELETE CASCADE,
      PRIMARY KEY (laerer_id, klasse_id)
    );
  `);
  // lærere som fantes før dette ble innført, beholder tilgang til alle klasser (ingen blir stengt ute)
  if (!fantesFor) db.exec("INSERT OR IGNORE INTO laerer_klasser (laerer_id, klasse_id) SELECT b.id, k.id FROM brukere b, klasser k WHERE b.rolle = 'laerer'");
  // --- versjon 6: tidligere elever (kontoen er slettet, men noe av innholdet er tatt vare på) ---
  if (!kolonner('brukere').includes('arkivert')) db.exec('ALTER TABLE brukere ADD COLUMN arkivert INTEGER NOT NULL DEFAULT 0; ALTER TABLE brukere ADD COLUMN arkivert_tid TEXT;');
  // --- versjon 7: grupper og klasser ---
  // Tabellen «klasser» har både grupper (type 'gruppe': dem dere jobber i, med kode for registrering)
  // og klasser (type 'klasse': stamklassen, brukes bare i klassekart). Hver elev har én gruppe (klasse_id)
  // og én klasse (stamklasse_id). Det som fantes fra før, blir grupper.
  if (!kolonner('klasser').includes('type')) db.exec("ALTER TABLE klasser ADD COLUMN type TEXT NOT NULL DEFAULT 'gruppe';");
  if (!kolonner('brukere').includes('stamklasse_id')) db.exec('ALTER TABLE brukere ADD COLUMN stamklasse_id TEXT REFERENCES klasser(id) ON DELETE SET NULL;');
  // --- versjon 8: Prosjektledelse. Et prosjekt hører til én gruppe; alle elever i gruppa ser det.
  // Flyttes en elev til en annen gruppe, følger tilgangen med (den sjekkes mot elevens gruppe hver gang).
  db.exec(`
    CREATE TABLE IF NOT EXISTS prosjekter (
      id TEXT PRIMARY KEY,
      gruppe_id TEXT NOT NULL REFERENCES klasser(id),
      navn TEXT NOT NULL,
      beskrivelse TEXT NOT NULL DEFAULT '',
      ansvarlig TEXT,
      start TEXT NOT NULL DEFAULT '',
      frist TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Planlagt',
      av TEXT,
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS prosjekter_gruppe ON prosjekter(gruppe_id);
    CREATE TABLE IF NOT EXISTS oppgaver (
      id TEXT PRIMARY KEY,
      prosjekt_id TEXT NOT NULL REFERENCES prosjekter(id) ON DELETE CASCADE,
      tittel TEXT NOT NULL,
      beskrivelse TEXT NOT NULL DEFAULT '',
      ansvarlig TEXT,
      start TEXT NOT NULL DEFAULT '',
      frist TEXT NOT NULL DEFAULT '',
      kolonne TEXT NOT NULL DEFAULT 'gjore' CHECK (kolonne IN ('gjore','pagar','ferdig')),
      fremdrift INTEGER NOT NULL DEFAULT 0,
      av TEXT,
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oppgaver_prosjekt ON oppgaver(prosjekt_id);
  `);
  // --- versjon 9: risikovurderinger (under Prosjektledelse). Hører til gruppa til den som laget den.
  // De som er med (risiko_med), ser og fyller ut den samme vurderingen – bare så lenge de er i den gruppa.
  db.exec(`
    CREATE TABLE IF NOT EXISTS risiko (
      id TEXT PRIMARY KEY,
      gruppe_id TEXT NOT NULL REFERENCES klasser(id),
      eier_id TEXT,
      prosjekt_id TEXT,
      tittel TEXT NOT NULL DEFAULT '',
      dato TEXT NOT NULL DEFAULT '',
      sone TEXT NOT NULL DEFAULT 'rabygg',
      rader TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Utkast' CHECK (status IN ('Utkast','Levert','Godkjent','Må forbedres')),
      kommentar TEXT NOT NULL DEFAULT '',
      vurdert_av TEXT,
      vurdert_tid TEXT,
      levert TEXT,
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS risiko_gruppe ON risiko(gruppe_id);
    CREATE TABLE IF NOT EXISTS risiko_med (
      risiko_id TEXT NOT NULL REFERENCES risiko(id) ON DELETE CASCADE,
      elev_id TEXT NOT NULL REFERENCES brukere(id) ON DELETE CASCADE,
      PRIMARY KEY (risiko_id, elev_id)
    );
  `);
  if (!kolonner('oppgaver').includes('risiko_id')) db.exec('ALTER TABLE oppgaver ADD COLUMN risiko_id TEXT;');
  // --- versjon 10: risikovurderinger læreren lager, er for hele gruppa (alle elevene i gruppa ser og fyller ut)
  if (!kolonner('risiko').includes('hele_gruppa')) {
    db.exec('ALTER TABLE risiko ADD COLUMN hele_gruppa INTEGER NOT NULL DEFAULT 0;');
    db.exec("UPDATE risiko SET hele_gruppa = 1 WHERE eier_id IN (SELECT id FROM brukere WHERE rolle IN ('laerer','admin'))");
  }
  // --- versjon 11: avvik (under Prosjektledelse). Hører til gruppa til den som meldte; hele gruppa ser dem.
  db.exec(`
    CREATE TABLE IF NOT EXISTS avvik (
      id TEXT PRIMARY KEY,
      gruppe_id TEXT NOT NULL REFERENCES klasser(id),
      kode TEXT NOT NULL,
      tittel TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'HMS-avvik',
      sted TEXT NOT NULL DEFAULT '',
      alvor TEXT NOT NULL DEFAULT 'Middels',
      dato TEXT NOT NULL DEFAULT '',
      tid TEXT NOT NULL DEFAULT '',
      meldt_av TEXT,
      beskrivelse TEXT NOT NULL DEFAULT '',
      merkelapper TEXT NOT NULL DEFAULT '[]',
      forslag TEXT NOT NULL DEFAULT '',
      ansvarlig TEXT,
      frist TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Åpen' CHECK (status IN ('Åpen','Under arbeid','Lukket')),
      utfort TEXT NOT NULL DEFAULT '',
      lukket TEXT NOT NULL DEFAULT '',
      opprettet TEXT NOT NULL,
      endret TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS avvik_gruppe ON avvik(gruppe_id);
    CREATE TABLE IF NOT EXISTS avvik_bilder (
      fil TEXT PRIMARY KEY,
      avvik_id TEXT NOT NULL REFERENCES avvik(id) ON DELETE CASCADE,
      navn TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      av TEXT,
      opprettet TEXT NOT NULL
    );
  `);
  // --- versjon 12: HMS-sjekkliste. Hver gruppe har sin egen liste med punkter, og kontrollene hører til gruppa.
  db.exec(`
    CREATE TABLE IF NOT EXISTS hms_punkter (
      id TEXT PRIMARY KEY,
      gruppe_id TEXT NOT NULL REFERENCES klasser(id) ON DELETE CASCADE,
      tekst TEXT NOT NULL,
      rekkefolge INTEGER NOT NULL DEFAULT 0,
      opprettet TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS hms_punkter_gruppe ON hms_punkter(gruppe_id);
    CREATE TABLE IF NOT EXISTS hms_kontroller (
      id TEXT PRIMARY KEY,
      gruppe_id TEXT NOT NULL REFERENCES klasser(id),
      dato TEXT NOT NULL,
      sted TEXT NOT NULL DEFAULT '',
      ok INTEGER NOT NULL,
      totalt INTEGER NOT NULL,
      mangler TEXT NOT NULL DEFAULT '[]',
      kommentar TEXT NOT NULL DEFAULT '',
      av TEXT,
      opprettet TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS hms_kontroller_gruppe ON hms_kontroller(gruppe_id);
  `);
  if (!kolonner('avvik').includes('kontroll_id')) db.exec('ALTER TABLE avvik ADD COLUMN kontroll_id TEXT;');
  // --- versjon 13: lærerne bestemmer rekkefølgen på prosjektene. Startverdi = slik lista var sortert (aktive først, så frist).
  if (!kolonner('prosjekter').includes('rekkefolge')) {
    db.exec('ALTER TABLE prosjekter ADD COLUMN rekkefolge INTEGER NOT NULL DEFAULT 0;');
    const alle = db.prepare("SELECT id FROM prosjekter ORDER BY (status = 'Ferdig'), COALESCE(NULLIF(frist, ''), '9'), navn COLLATE NOCASE").all();
    const sett = db.prepare('UPDATE prosjekter SET rekkefolge = ? WHERE id = ?');
    alle.forEach((p, i) => sett.run(i + 1, p.id));
  }
  // --- versjon 14: standardrekkefølge per gruppe etter navn (tall stigende, så a–å)
  if (Number(db.prepare("SELECT verdi FROM meta WHERE nokkel = 'skjema'").get()?.verdi || 0) < 14) {
    const sort = new Intl.Collator('nb', { numeric: true, sensitivity: 'base' });
    const sett = db.prepare('UPDATE prosjekter SET rekkefolge = ? WHERE id = ?');
    for (const { gruppe_id } of db.prepare('SELECT DISTINCT gruppe_id FROM prosjekter').all())
      db.prepare('SELECT id, navn FROM prosjekter WHERE gruppe_id = ?').all(gruppe_id).sort((a, b) => sort.compare(a.navn, b.navn)).forEach((p, i) => sett.run(i + 1, p.id));
  }
  db.prepare('INSERT INTO meta (nokkel, verdi) VALUES (?, ?) ON CONFLICT(nokkel) DO UPDATE SET verdi = excluded.verdi').run('skjema', String(SKJEMA_VERSJON));
  return db;
}

/* Liten hjelper for transaksjoner */
function transaksjon(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { apneDb, transaksjon, SKJEMA_VERSJON };
