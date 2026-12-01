/* VEKTRA-server – database (SQLite via Node sin innebygde node:sqlite, ingen eksterne pakker) */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SKJEMA_VERSJON = 1;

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
  db.prepare('INSERT OR IGNORE INTO meta (nokkel, verdi) VALUES (?, ?)').run('skjema', String(SKJEMA_VERSJON));
  return db;
}

/* Liten hjelper for transaksjoner */
function transaksjon(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { apneDb, transaksjon, SKJEMA_VERSJON };
