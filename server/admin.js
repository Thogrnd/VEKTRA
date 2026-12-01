/* VEKTRA-server – kommandoer for administrator, kjøres på serveren over SSH.
   Bruk:
     node admin.js ny-admin "Navn" epost@skole.no     lag administrator (skriver ut et midlertidig passord)
     node admin.js nullstill epost@skole.no           nytt midlertidig passord for en bruker
     node admin.js liste                              vis alle brukere og klasser */
'use strict';
const path = require('node:path');
const { apneDb } = require('./db');
const A = require('./auth');

const db = apneDb(path.resolve(process.env.VEKTRA_DATA || path.join(__dirname, 'data')));
const [kommando, ...arg] = process.argv.slice(2);

function nyAdmin(navn, epost) {
  if (!navn || !epost) return bruk();
  epost = epost.trim().toLowerCase();
  if (db.prepare('SELECT 1 FROM brukere WHERE epost = ?').get(epost)) { console.error('Det finnes allerede en bruker med denne e-postadressen.'); process.exit(1); }
  const passord = A.midlertidigPassord();
  db.prepare("INSERT INTO brukere (id, rolle, navn, epost, passord, status, bytt_passord, opprettet) VALUES (?, 'admin', ?, ?, ?, 'aktiv', 1, ?)")
    .run(A.nyId(), navn.trim(), epost, A.hashPassord(passord), A.naa());
  console.log(`Administrator laget: ${navn} <${epost}>\nMidlertidig passord: ${passord}\nDu må velge et nytt passord første gang du logger inn.`);
}

function nullstill(epost) {
  if (!epost) return bruk();
  const b = db.prepare('SELECT * FROM brukere WHERE epost = ?').get(epost.trim().toLowerCase());
  if (!b) { console.error('Fant ingen bruker med den e-postadressen.'); process.exit(1); }
  const passord = A.midlertidigPassord();
  db.prepare('UPDATE brukere SET passord = ?, bytt_passord = 1 WHERE id = ?').run(A.hashPassord(passord), b.id);
  A.slettAlleOkter(db, b.id);
  console.log(`Nytt midlertidig passord for ${b.navn}: ${passord}`);
}

function liste() {
  console.log('KLASSER');
  for (const k of db.prepare('SELECT * FROM klasser ORDER BY navn').all()) console.log(`  ${k.navn.padEnd(12)} kode ${k.kode} ${k.kode_aktiv ? '' : '(stengt)'}`);
  console.log('BRUKERE');
  for (const b of db.prepare('SELECT b.*, k.navn AS klasse FROM brukere b LEFT JOIN klasser k ON k.id = b.klasse_id ORDER BY rolle, b.navn').all())
    console.log(`  ${b.rolle.padEnd(7)} ${b.navn.padEnd(20)} ${b.epost.padEnd(32)} ${b.status.padEnd(7)} ${b.klasse || ''}`);
}

function bruk() {
  console.log('Bruk:\n  node admin.js ny-admin "Navn" epost@skole.no\n  node admin.js nullstill epost@skole.no\n  node admin.js liste');
  process.exit(1);
}

if (kommando === 'ny-admin') nyAdmin(arg[0], arg[1]);
else if (kommando === 'nullstill') nullstill(arg[0]);
else if (kommando === 'liste') liste();
else bruk();
db.close();
