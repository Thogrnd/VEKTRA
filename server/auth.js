/* VEKTRA-server – passord, økter og grense for innloggingsforsøk */
'use strict';
const crypto = require('node:crypto');

const OKT_DAGER = 30;                       // hvor lenge man er innlogget
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const nyId = () => crypto.randomBytes(9).toString('base64url');
const naa = () => new Date().toISOString();
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

/* ---------- passord (scrypt, innebygd i Node) ---------- */
function hashPassord(passord) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(passord, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
function sjekkPassord(passord, lagret) {
  try {
    const [type, N, r, p, salt, h] = String(lagret).split('$');
    if (type !== 'scrypt') return false;
    const fasit = Buffer.from(h, 'base64');
    const ny = crypto.scryptSync(passord, Buffer.from(salt, 'base64'), fasit.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(ny, fasit);
  } catch { return false; }
}
// brukes når passordet er feil eller brukeren ikke finnes, så svartiden ikke avslører noe
const DUMMY = hashPassord(crypto.randomBytes(12).toString('hex'));

function passordFeil(passord) {
  if (typeof passord !== 'string' || passord.length < 8) return 'Passordet må ha minst 8 tegn.';
  if (passord.length > 200) return 'Passordet er for langt.';
  return null;
}

/* Midlertidig passord som læreren kan lese opp eller skrive på tavla (uten forvekslingstegn) */
function midlertidigPassord() {
  const tegn = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.randomBytes(10)) s += tegn[b % tegn.length];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/* Klassekode: 6 tegn, store bokstaver og tall uten O/0/I/1 */
function nyKlassekode() {
  const tegn = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.randomBytes(6)) s += tegn[b % tegn.length];
  return s;
}

/* ---------- økter ---------- */
function lagOkt(db, brukerId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const utloper = new Date(Date.now() + OKT_DAGER * 86400000).toISOString();
  db.prepare('INSERT INTO okter (token_hash, bruker_id, opprettet, utloper) VALUES (?, ?, ?, ?)').run(sha(token), brukerId, naa(), utloper);
  return { token, utloper };
}
function finnOkt(db, token) {
  if (!token) return null;
  const rad = db.prepare(`SELECT b.id, b.rolle, b.navn, b.epost, b.klasse_id, b.status, b.bytt_passord, o.utloper
    FROM okter o JOIN brukere b ON b.id = o.bruker_id WHERE o.token_hash = ?`).get(sha(token));
  if (!rad) return null;
  if (rad.utloper < naa() || rad.status !== 'aktiv') { slettOkt(db, token); return null; }
  return rad;
}
function slettOkt(db, token) { if (token) db.prepare('DELETE FROM okter WHERE token_hash = ?').run(sha(token)); }
function slettAlleOkter(db, brukerId) { db.prepare('DELETE FROM okter WHERE bruker_id = ?').run(brukerId); }
function ryddOkter(db) { db.prepare('DELETE FROM okter WHERE utloper < ?').run(naa()); }

/* ---------- grense for forsøk (i minnet) ---------- */
class Grense {
  constructor(maks, minutter) { this.maks = maks; this.ms = minutter * 60000; this.liste = new Map(); }
  sperret(nokkel) {
    const t = Date.now();
    const f = (this.liste.get(nokkel) || []).filter(x => t - x < this.ms);
    this.liste.set(nokkel, f);
    return f.length >= this.maks;
  }
  registrer(nokkel) { const f = this.liste.get(nokkel) || []; f.push(Date.now()); this.liste.set(nokkel, f); }
  nullstill(nokkel) { this.liste.delete(nokkel); }
}

module.exports = { nyId, naa, hashPassord, sjekkPassord, DUMMY, passordFeil, midlertidigPassord, nyKlassekode,
  lagOkt, finnOkt, slettOkt, slettAlleOkter, ryddOkter, Grense, OKT_DAGER };
