/* VEKTRA-server – HTTP-server med innlogging, klasser, elever og loggbok.
   Kjører med Node.js 22.13 eller nyere, uten eksterne pakker.
   Innstillinger (miljøvariabler):
     VEKTRA_PORT  porten serveren lytter på (standard 3000, bare på localhost)
     VEKTRA_HOST  adressen den lytter på (standard 127.0.0.1 – Tailscale Funnel sender videre hit)
     VEKTRA_DATA  mappa for database, mediefiler og sikkerhetskopier (standard ./data) */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { apneDb, transaksjon } = require('./db');
const A = require('./auth');

const VERSJON = require('./package.json').version;
const MAKS_JSON = 256 * 1024;                     // største JSON-forespørsel
const MAKS_LOGG = 64 * 1024;                      // største logg (tekst)
const MEDIA = {                                   // tillatte filtyper og største størrelse
  'image/jpeg': { type: 'bilde', ext: 'jpg', maks: 15e6 },
  'image/png': { type: 'bilde', ext: 'png', maks: 15e6 },
  'image/webp': { type: 'bilde', ext: 'webp', maks: 15e6 },
  'video/mp4': { type: 'video', ext: 'mp4', maks: 600e6 },
  'video/webm': { type: 'video', ext: 'webm', maks: 600e6 },
  'video/quicktime': { type: 'video', ext: 'mov', maks: 600e6 }
};

/* Hva er nytt på GitHub (grenen v2) siden versjonen som kjører? Åpent repo, ingen innlogging. */
const GITHUB = 'https://api.github.com/repos/Thogrnd/VEKTRA';
const GREN = process.env.VEKTRA_GREN || 'v2';
async function hentFraGithub(sha) {
  const h = { 'User-Agent': 'VEKTRA-server', Accept: 'application/vnd.github+json' };
  const hent = async (url) => { const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('GitHub ' + r.status); return r.json(); };
  const commit = (c) => ({ sha: c.sha, melding: String(c.commit.message).split('\n')[0], dato: c.commit.committer?.date || c.commit.author?.date });
  if (sha) {
    const d = await hent(`${GITHUB}/compare/${sha}...${GREN}`);
    return { siste: d.commits.length ? commit(d.commits[d.commits.length - 1]) : null, nye: d.commits.map(commit).reverse(), antall: d.ahead_by };
  }
  const d = await hent(`${GITHUB}/commits/${GREN}`);
  return { siste: commit(d), nye: [], antall: null };
}

class Feil extends Error { constructor(kode, melding) { super(melding); this.kode = kode; } }
const feil = (kode, melding) => { throw new Feil(kode, melding); };

function lagServer({ dataMappe, github = hentFraGithub }) {
  const db = apneDb(dataMappe);
  const mediaMappe = path.join(dataMappe, 'media');
  fs.mkdirSync(mediaMappe, { recursive: true });
  const loggInnGrense = new A.Grense(10, 15);      // 10 forsøk per 15 min per IP + e-post
  const registrerGrense = new A.Grense(20, 60);    // 20 registreringer per time per IP
  const kodeGrense = new A.Grense(60, 15);         // oppslag på gruppekode ved registrering

  /* ---------- hjelpere ---------- */
  const klientIp = (req) => {
    const fra = req.socket.remoteAddress || '';
    const lokal = fra === '127.0.0.1' || fra === '::1' || fra === '::ffff:127.0.0.1';
    const ff = req.headers['x-forwarded-for'];
    return lokal && ff ? String(ff).split(',')[0].trim() : fra;
  };
  const erHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;
  const lesCookie = (req, navn) => {
    for (const del of String(req.headers.cookie || '').split(';')) {
      const [k, ...v] = del.trim().split('=');
      if (k === navn) return decodeURIComponent(v.join('='));
    }
    return null;
  };
  const settCookie = (req, res, verdi, utloper) => {
    const deler = [`vektra=${encodeURIComponent(verdi)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
    if (erHttps(req)) deler.push('Secure');
    deler.push(utloper ? `Expires=${new Date(utloper).toUTCString()}` : 'Max-Age=0');
    res.setHeader('Set-Cookie', deler.join('; '));
  };
  // svar fra API-et komprimeres (gzip) når de er større enn 1 kB og nettleseren tåler det
  const send = (res, kode, data) => {
    const tekst = Buffer.from(JSON.stringify(data));
    const hode = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Accept-Encoding' };
    if (res.vektraGzip && tekst.length > 1024) {
      res.writeHead(kode, { ...hode, 'Content-Encoding': 'gzip' });
      return res.end(zlib.gzipSync(tekst, { level: 6 }));
    }
    res.writeHead(kode, hode);
    res.end(tekst);
  };
  const lesJson = (req) => new Promise((ok, nei) => {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return nei(new Feil(415, 'Forventet JSON.'));
    let str = 0; const biter = [];
    req.on('data', b => { str += b.length; if (str > MAKS_JSON) { nei(new Feil(413, 'For stor forespørsel.')); req.destroy(); } else biter.push(b); });
    req.on('end', () => { try { ok(biter.length ? JSON.parse(Buffer.concat(biter).toString('utf8')) : {}); } catch { nei(new Feil(400, 'Ugyldig JSON.')); } });
    req.on('error', nei);
  });
  const tekst = (v, maks = 200) => typeof v === 'string' ? v.trim().slice(0, maks) : '';
  const epostOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;
  const erLaerer = (b) => b && (b.rolle === 'laerer' || b.rolle === 'admin');
  const krevLaerer = (b) => { if (!erLaerer(b)) feil(403, 'Bare for lærere.'); };
  const krevAdmin = (b) => { if (!b || b.rolle !== 'admin') feil(403, 'Bare for administrator.'); };
  const krevElev = (b) => { if (!b || b.rolle !== 'elev') feil(403, 'Bare for elever.'); };

  // elevbilde: bare lærere (og eleven selv) får adressen; ?v= gjør at nettleseren henter nytt bilde når det byttes
  const bildeUrl = (id) => { const r = db.prepare('SELECT samtykke_tid FROM elevbilder WHERE elev_id = ?').get(id); return r ? `/api/elevbilde/${id}?v=${encodeURIComponent(r.samtykke_tid)}` : null; };
  const brukerUt = (b) => ({ id: b.id, rolle: b.rolle, navn: b.navn, epost: b.epost, klasseId: b.klasse_id || null, stamklasseId: b.stamklasse_id || null,
    status: b.status, byttPassord: !!b.bytt_passord, opprettet: b.opprettet, utstStandard: !!b.utst_standard, arkivert: !!b.arkivert, bilde: b.rolle === 'elev' ? bildeUrl(b.id) : null });
  const klasseUt = (k) => ({ id: k.id, type: k.type || 'gruppe', navn: k.navn, skolear: k.skolear, kode: k.type === 'klasse' ? null : k.kode, kodeAktiv: k.type !== 'klasse' && !!k.kode_aktiv, opprettet: k.opprettet });
  // stamklasse (type 'klasse') – brukes bare i klassekart. null/'' = ingen klasse
  const finnStamklasse = (id) => !id ? null : (db.prepare("SELECT id FROM klasser WHERE id = ? AND type = 'klasse'").get(id) || feil(400, 'Fant ikke klassen.')).id;
  const finnGruppe = (id) => (db.prepare("SELECT id FROM klasser WHERE id = ? AND type = 'gruppe'").get(id) || feil(400, 'Fant ikke gruppa.')).id;
  const loggUt = (l, medElev) => {
    const ut = { ...JSON.parse(l.data), id: l.id, dato: l.dato, status: l.status, levert: l.levert, opprettet: l.opprettet, endret: l.endret,
      tilbakemelding: l.tilbakemelding ? JSON.parse(l.tilbakemelding) : null, elev: l.elev_id, klasseId: l.klasse_id };
    if (medElev) ut.elevNavn = l.elev_navn;
    // lov til utstilling hører til selve bildet/videoen (kan endres også etter at loggen er levert)
    ut.media = (ut.media || []).map(m => {
      const r = db.prepare('SELECT utstilling, utstilling_av, eier_id FROM media WHERE fil = ?').get(m.fil);
      return { ...m, utstilling: !!r?.utstilling, utstillingAvLaerer: !!(r?.utstilling && r.utstilling_av && r.utstilling_av !== r.eier_id) };
    });
    return ut;
  };
  const testmodus = () => db.prepare("SELECT verdi FROM meta WHERE nokkel = 'testmodus_samtykke'").get()?.verdi === '1';

  /* Rens en logg fra klienten: bare kjente felt, riktige typer */
  function rensLogg(inn, elevId) {
    const dato = /^\d{4}-\d{2}-\d{2}$/.test(inn.dato) ? inn.dato : new Date().toISOString().slice(0, 10);
    const status = inn.status === 'ferdig' ? 'ferdig' : 'utkast';
    const liste = (v) => Array.isArray(v) ? v.slice(0, 50).map(x => typeof x === 'string' ? x.slice(0, 200) : (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : null)).filter(x => x !== null) : [];
    const media = Array.isArray(inn.media) ? inn.media.slice(0, 20).map(m => ({ fil: tekst(m?.fil, 80), type: m?.type === 'video' ? 'video' : 'bilde', navn: tekst(m?.navn, 200) })) : [];
    for (const m of media) {
      const r = db.prepare('SELECT eier_id FROM media WHERE fil = ?').get(m.fil);
      if (!r || r.eier_id !== elevId) feil(400, 'Loggen viser til et bilde eller en video som ikke finnes.');
    }
    const vurdering = Number.isInteger(inn.vurdering) && inn.vurdering >= 1 && inn.vurdering <= 6 ? inn.vurdering : null;
    const timer = inn.timer === '' || inn.timer == null ? '' : Math.max(0, Math.min(24, Number(inn.timer) || 0));
    const data = { dato, timer, okt: tekst(inn.okt), prosjektId: tekst(inn.prosjektId, 40), oppgaveId: tekst(inn.oppgaveId, 40),
      gjort: tekst(inn.gjort, 5000), bra: tekst(inn.bra, 5000), vanskelig: tekst(inn.vanskelig, 5000), neste: tekst(inn.neste, 5000),
      kompmal: tekst(inn.kompmal, 200), vurdering, media, verktoy: liste(inn.verktoy), materialer: liste(inn.materialer), verneutstyr: liste(inn.verneutstyr) };
    if (status === 'ferdig') {
      if (!data.gjort) feil(400, '«Hva gjorde jeg i dag?» må fylles ut.');
      if (!data.vurdering) feil(400, 'Velg hvordan du synes det gikk (1–6).');
    }
    const json = JSON.stringify(data);
    if (Buffer.byteLength(json) > MAKS_LOGG) feil(413, 'Loggen er for lang.');
    return { dato, status, json };
  }

  /* ---------- ruter ---------- */
  const ruter = [];
  const rute = (metode, monster, fn, { apen = false } = {}) => {
    const navn = []; const re = new RegExp('^' + monster.replace(/:(\w+)/g, (_, n) => { navn.push(n); return '([^/]+)'; }) + '$');
    ruter.push({ metode, re, navn, fn, apen });
  };

  /* --- åpne ruter --- */
  rute('GET', '/api/status', () => ({ ok: true, navn: 'VEKTRA-server', versjon: VERSJON, bygg: (lesJsonFil('versjon.json')?.sha || '').slice(0, 7) }), { apen: true });

  /* --- oppdateringer (admin) --- */
  // Serveren oppdaterer seg ikke selv: den legger en lapp (oppdater-na) i datamappa,
  // og vakt-tjenesten vektra-oppdater.path kjører vektra-oppdater som root.
  function lesJsonFil(navn) { try { return JSON.parse(fs.readFileSync(path.join(dataMappe, navn), 'utf8')); } catch { return null; } }
  let githubMellomlager = { tid: 0, sha: '', svar: null };
  rute('GET', '/api/admin/oppdatering', async ({ meg }) => {
    krevAdmin(meg);
    const kjorer = lesJsonFil('versjon.json');
    const status = lesJsonFil('oppdatering.json');
    let github = null, githubFeil = '';
    const naa = Date.now();
    if (githubMellomlager.svar && githubMellomlager.sha === (kjorer?.sha || '') && naa - githubMellomlager.tid < 60000) github = githubMellomlager.svar;
    else {
      try { github = await hentGithub(kjorer?.sha); githubMellomlager = { tid: naa, sha: kjorer?.sha || '', svar: github }; }
      catch (e) { githubFeil = 'Fikk ikke sjekket GitHub akkurat nå. Prøv igjen om litt.'; }
    }
    return { versjon: VERSJON, kjorer, status, forrige: lesJsonFil('forrige.json'), venter: fs.existsSync(path.join(dataMappe, 'oppdater-na')), github, githubFeil };
  });
  rute('POST', '/api/admin/oppdatering', async ({ req, meg }) => {
    krevAdmin(meg);
    const b = await lesJson(req).catch(() => ({}));
    const status = lesJsonFil('oppdatering.json');
    if (status?.status === 'oppdaterer' && Date.now() - new Date(status.tid) < 120000) feil(409, 'En oppdatering pågår allerede.');
    if (b.tilbake && !lesJsonFil('forrige.json')?.sha) feil(400, 'Det finnes ingen tidligere versjon å gå tilbake til.');
    fs.writeFileSync(path.join(dataMappe, 'oppdater-na'), b.tilbake ? 'tilbake' : 'oppdater');
    return { ok: true, melding: b.tilbake ? 'Går tilbake til forrige versjon. VEKTRA starter på nytt om noen sekunder.' : 'Oppdateringen er startet. VEKTRA starter på nytt om noen sekunder.' };
  });

  /* --- server: lagring og sikkerhetskopier (admin) --- */
  const USB = process.env.VEKTRA_KOPI_USB || '/mnt/vektra-kopi';
  const diskInfo = (sti) => { try { const f = fs.statfsSync(sti); return { total: f.blocks * f.bsize, ledig: f.bavail * f.bsize }; } catch { return null; } };
  const erMontert = (sti) => { try { return fs.statSync(sti).dev !== fs.statSync(path.dirname(sti)).dev; } catch { return false; } };
  const filStr = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  function serverStatus() {
    const disk = diskInfo(dataMappe);
    const usbMontert = erMontert(USB) || process.env.VEKTRA_TEST_USB === '1';
    const usb = usbMontert ? diskInfo(USB) : null;
    const media = Object.fromEntries(db.prepare('SELECT type, COUNT(*) AS antall, COALESCE(SUM(bytes), 0) AS bytes FROM media GROUP BY type').all().map(r => [r.type, { antall: r.antall, bytes: r.bytes }]));
    const bilde = media.bilde || { antall: 0, bytes: 0 }, video = media.video || { antall: 0, bytes: 0 };
    const dbBytes = filStr(path.join(dataMappe, 'vektra.db')) + filStr(path.join(dataMappe, 'vektra.db-wal'));
    let kopiBytes = 0; try { for (const f of fs.readdirSync(path.join(dataMappe, 'sikkerhetskopi'))) kopiBytes += filStr(path.join(dataMappe, 'sikkerhetskopi', f)); } catch {}
    const snittVideo = video.antall ? video.bytes / video.antall : 200e6, snittBilde = bilde.antall ? bilde.bytes / bilde.antall : 4e6;
    const kopi = lesJsonFil('kopi.json') || {};
    const varsler = [];
    if (disk && disk.ledig / disk.total < 0.1) varsler.push({ niva: 'hoy', tekst: 'Det er under 10 % ledig plass på serverdisken.' });
    else if (disk && disk.ledig / disk.total < 0.2) varsler.push({ niva: 'gul', tekst: 'Det er under 20 % ledig plass på serverdisken.' });
    const gammel = (t) => !t || Date.now() - new Date(t).getTime() > 48 * 3600e3;
    if (!kopi.lokal) varsler.push({ niva: 'gul', tekst: 'Ingen sikkerhetskopi er tatt ennå. Den første tas i natt kl. 02.' });
    else if (kopi.lokal.status !== 'ok') varsler.push({ niva: 'hoy', tekst: kopi.lokal.melding });
    else if (gammel(kopi.lokal.tid)) varsler.push({ niva: 'hoy', tekst: 'Siste sikkerhetskopi på serverdisken er over to døgn gammel.' });
    if (!usbMontert) varsler.push({ niva: 'hoy', tekst: 'USB-disken for sikkerhetskopi er ikke koblet til.' });
    else if (kopi.usb?.status === 'feil') varsler.push({ niva: 'hoy', tekst: kopi.usb.melding });
    else if (kopi.usb && gammel(kopi.usb.tid)) varsler.push({ niva: 'hoy', tekst: 'Siste sikkerhetskopi på USB-disken er over to døgn gammel.' });
    if (usb && usb.ledig / usb.total < 0.1) varsler.push({ niva: 'hoy', tekst: 'USB-disken er nesten full.' });
    return { disk, usb: { montert: usbMontert, ...usb }, vektra: { database: dbBytes, bilder: bilde, videoer: video, nattkopier: kopiBytes },
      anslag: disk ? { videoer: Math.floor(disk.ledig / snittVideo), bilder: Math.floor(disk.ledig / snittBilde), snittVideo, snittBilde, maltVideo: video.antall > 0 } : null,
      kopi, varsler };
  }
  rute('GET', '/api/admin/server', ({ meg }) => { krevAdmin(meg); return serverStatus(); });
  async function hentGithub(sha) { return github(sha); }

  rute('GET', '/api/admin/innstillinger', ({ meg }) => { krevAdmin(meg); return { testmodusSamtykke: testmodus() }; });
  rute('PUT', '/api/admin/innstillinger', async ({ req, meg }) => {
    krevAdmin(meg);
    const b = await lesJson(req);
    if (b.testmodusSamtykke !== undefined) db.prepare("UPDATE meta SET verdi = ? WHERE nokkel = 'testmodus_samtykke'").run(b.testmodusSamtykke ? '1' : '0');
    return { testmodusSamtykke: testmodus() };
  });
  // Testmodus: administratoren kan krysse av for eleven. Lagres med hvem som gjorde det.
  rute('POST', '/api/admin/samtykke', async ({ req, meg }) => {
    krevAdmin(meg);
    if (!testmodus()) feil(403, 'Testmodus er slått av. Bare eleven kan gi lov.');
    const b = await lesJson(req);
    const filer = Array.isArray(b.filer) ? b.filer.slice(0, 500).map(f => tekst(f, 80)) : [];
    const upd = db.prepare("UPDATE media SET utstilling = 1, utstilling_av = ?, utstilling_tid = ? WHERE fil = ? AND utstilling = 0 AND eier_id IN (SELECT id FROM brukere WHERE rolle = 'elev')");
    const n = transaksjon(db, () => filer.reduce((sum, f) => sum + upd.run(meg.id, A.naa(), f).changes, 0));
    return { ok: true, antall: n };
  });

  /* --- klassekart og makkerpar (lærer) --- */
  // Rommene er felles for alle lærere. Oppsett (hvem sitter hvor) hører til én klasse i ett rom.
  const celleOk = (c, r) => { const m = /^(\d{1,2})-(\d{1,2})$/.exec(c); return !!m && +m[1] < r.rader && +m[2] < r.kolonner; };
  function rensRom(d) {
    d = d && typeof d === 'object' ? d : {};
    const r = { rader: Math.max(1, Math.min(15, parseInt(d.rader) || 5)), kolonner: Math.max(1, Math.min(15, parseInt(d.kolonner) || 6)) };
    r.gang = [...new Set((Array.isArray(d.gang) ? d.gang : []).filter(c => typeof c === 'string' && celleOk(c, r)))];
    const brukt = new Set();
    r.par = [...new Set((Array.isArray(d.par) ? d.par : []).filter(c => {
      if (typeof c !== 'string' || !celleOk(c, r)) return false;
      const [i, j] = c.split('-').map(Number); const h = `${i}-${j + 1}`;
      if (!celleOk(h, r) || r.gang.includes(c) || r.gang.includes(h) || brukt.has(c) || brukt.has(h)) return false;
      brukt.add(c); brukt.add(h); return true;
    }))];
    r.farger = {};
    if (d.farger && typeof d.farger === 'object') for (const [c, f] of Object.entries(d.farger)) if (celleOk(c, r) && Number.isInteger(f) && f >= 0 && f <= 7) r.farger[c] = f;
    return r;
  }
  const romUt = (r) => ({ id: r.id, navn: r.navn, ...rensRom(JSON.parse(r.data)), endret: r.endret });
  const hentRom = (id) => db.prepare('SELECT * FROM rom WHERE id = ?').get(id) || feil(404, 'Fant ikke rommet.');
  const oppsettUt = (o) => ({ id: o.id, klasseId: o.klasse_id, romId: o.rom_id, navn: o.navn, plasser: JSON.parse(o.plasser), laste: JSON.parse(o.laste), endret: o.endret });
  const hentOppsett = (id) => db.prepare('SELECT * FROM oppsett WHERE id = ?').get(id) || feil(404, 'Fant ikke oppsettet.');
  // klassekart kan lages både for en gruppe og for en klasse
  const elevIKlasse = (id, klasse) => !!db.prepare("SELECT 1 FROM brukere WHERE id = ? AND rolle = 'elev' AND (klasse_id = ?2 OR stamklasse_id = ?2) AND arkivert = 0").get(id, klasse);

  rute('GET', '/api/rom', ({ meg }) => { krevLaerer(meg); return db.prepare('SELECT * FROM rom ORDER BY navn COLLATE NOCASE').all().map(romUt); });
  rute('POST', '/api/rom', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const navn = tekst(b.navn, 60) || feil(400, 'Gi rommet et navn.');
    const r = rensRom({ rader: b.rader || 5, kolonner: b.kolonner || 6 });
    for (let i = 0; i < r.rader; i++) for (let j = 0; j < r.kolonner; j++) if (j % 2 === 1) r.farger[`${i}-${j}`] = 1;
    const id = A.nyId(), t = A.naa();
    db.prepare('INSERT INTO rom (id, navn, data, opprettet, endret) VALUES (?, ?, ?, ?, ?)').run(id, navn, JSON.stringify(r), t, t);
    return romUt(hentRom(id));
  });
  rute('PUT', '/api/rom/:id', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const r = hentRom(p.id);
    const b = await lesJson(req);
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || feil(400, 'Gi rommet et navn.') : r.navn;
    const data = rensRom(b.data !== undefined ? b.data : JSON.parse(r.data));
    db.prepare('UPDATE rom SET navn = ?, data = ?, endret = ? WHERE id = ?').run(navn, JSON.stringify(data), A.naa(), r.id);
    return romUt(hentRom(r.id));
  });
  rute('DELETE', '/api/rom/:id', ({ meg, p }) => { krevLaerer(meg); db.prepare('DELETE FROM rom WHERE id = ?').run(hentRom(p.id).id); return { ok: true }; });

  rute('GET', '/api/oppsett', ({ meg, url }) => {
    krevLaerer(meg);
    const klasse = url.searchParams.get('klasse'), rom = url.searchParams.get('rom');
    if (!klasse || !rom) feil(400, 'Velg klasse og rom.');
    krevKlasse(meg, klasse);
    return db.prepare('SELECT * FROM oppsett WHERE klasse_id = ? AND rom_id = ? ORDER BY endret DESC').all(klasse, rom).map(oppsettUt);
  });
  rute('POST', '/api/oppsett', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    db.prepare('SELECT 1 FROM klasser WHERE id = ?').get(b.klasseId) || feil(400, 'Fant ikke klassen.');
    krevKlasse(meg, b.klasseId);
    hentRom(b.romId);
    const id = A.nyId();
    db.prepare("INSERT INTO oppsett (id, klasse_id, rom_id, navn, plasser, laste, endret) VALUES (?, ?, ?, ?, '{}', '[]', ?)").run(id, b.klasseId, b.romId, tekst(b.navn, 60) || 'Oppsett', A.naa());
    return oppsettUt(hentOppsett(id));
  });
  rute('PUT', '/api/oppsett/:id', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const o = hentOppsett(p.id); krevKlasse(meg, o.klasse_id);
    const r = rensRom(JSON.parse(hentRom(o.rom_id).data));
    const b = await lesJson(req);
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || feil(400, 'Gi oppsettet et navn.') : o.navn;
    let plasser = JSON.parse(o.plasser), laste = JSON.parse(o.laste);
    if (b.plasser !== undefined) {
      plasser = {}; const sett = new Set();
      for (const [c, e] of Object.entries(b.plasser || {})) {
        if (!celleOk(c, r) || r.gang.includes(c) || typeof e !== 'string' || sett.has(e)) continue;
        if (!elevIKlasse(e, o.klasse_id)) continue;
        plasser[c] = e; sett.add(e);
      }
    }
    if (b.laste !== undefined) laste = [...new Set((Array.isArray(b.laste) ? b.laste : []).filter(c => typeof c === 'string' && celleOk(c, r)))];
    db.prepare('UPDATE oppsett SET navn = ?, plasser = ?, laste = ?, endret = ? WHERE id = ?').run(navn, JSON.stringify(plasser), JSON.stringify(laste), A.naa(), o.id);
    return oppsettUt(hentOppsett(o.id));
  });
  rute('DELETE', '/api/oppsett/:id', ({ meg, p }) => { const o = hentOppsett(p.id); krevKlasse(meg, o.klasse_id); db.prepare('DELETE FROM oppsett WHERE id = ?').run(o.id); return { ok: true }; });

  rute('GET', '/api/klasser/:id/regler', ({ meg, p }) => {
    krevKlasse(meg, p.id);
    return db.prepare('SELECT id, a, b FROM regler WHERE klasse_id = ? ORDER BY opprettet').all(p.id).map(r => ({ id: r.id, a: r.a, b: r.b }));
  });
  rute('POST', '/api/klasser/:id/regler', async ({ req, meg, p }) => {
    krevKlasse(meg, p.id);
    const b = await lesJson(req);
    if (!b.a || !b.b || b.a === b.b) feil(400, 'Velg to forskjellige elever.');
    if (!elevIKlasse(b.a, p.id) || !elevIKlasse(b.b, p.id)) feil(400, 'Begge elevene må være i klassen.');
    if (db.prepare('SELECT 1 FROM regler WHERE klasse_id = ? AND ((a = ? AND b = ?) OR (a = ? AND b = ?))').get(p.id, b.a, b.b, b.b, b.a)) feil(409, 'Denne regelen finnes allerede.');
    const id = A.nyId();
    db.prepare('INSERT INTO regler (id, klasse_id, a, b, opprettet) VALUES (?, ?, ?, ?, ?)').run(id, p.id, b.a, b.b, A.naa());
    return { id, a: b.a, b: b.b };
  });
  rute('DELETE', '/api/regler/:id', ({ meg, p }) => {
    const r = db.prepare('SELECT klasse_id FROM regler WHERE id = ?').get(p.id) || feil(404, 'Fant ikke regelen.');
    krevKlasse(meg, r.klasse_id); db.prepare('DELETE FROM regler WHERE id = ?').run(p.id); return { ok: true };
  });

  /* --- utstillinger (lærer) --- */
  // Ingen elevnavn går ut herfra – bare bildet/videoen, teksten og datoen.
  const STD_UTSTILLING = () => ({
    hjorne: { linje1: 'Vg1 bygg- og anleggsteknikk', linje2: 'Malakoff videregående skole' },
    forside: { liten: 'Se hva vi får til', overskrift: 'Fra tegning', overskrift2: 'til ferdig bygg', tekst: 'Arbeid fra elevene i Vg1 bygg- og anleggsteknikk.',
      tall: [{ tall: '', tekst: 'bilder og videoer', auto: 'antall' }, { tall: '', tekst: '' }, { tall: '', tekst: '' }] },
    slutt: { liten: 'Vil du være med?', overskrift: 'Bygg- og anleggsteknikk', tekst: 'Malakoff videregående skole · Søk Vg1 innen 1. mars', lenke: 'vilbli.no' },
    sekunder: 8, gjenta: true, lyd: false, klasser: [], fra: '', til: ''
  });
  const rensTekst = (o, maks = 200) => typeof o === 'string' ? o.slice(0, maks) : '';
  function rensUtstillingData(d) {
    const s = STD_UTSTILLING(); d = d && typeof d === 'object' ? d : {};
    const del = (nav, felt, maks) => Object.fromEntries(felt.map(f => [f, d[nav]?.[f] !== undefined ? rensTekst(d[nav][f], maks) : s[nav][f]]));
    return {
      hjorne: del('hjorne', ['linje1', 'linje2'], 80),
      forside: { ...del('forside', ['liten', 'overskrift', 'overskrift2', 'tekst'], 300),
        tall: (Array.isArray(d.forside?.tall) ? d.forside.tall : s.forside.tall).slice(0, 3).map(t => ({ tall: rensTekst(t?.tall, 12), tekst: rensTekst(t?.tekst, 40), auto: t?.auto === 'antall' ? 'antall' : undefined })) },
      slutt: del('slutt', ['liten', 'overskrift', 'tekst', 'lenke'], 300),
      sekunder: Math.max(3, Math.min(60, Number(d.sekunder) || s.sekunder)),
      gjenta: d.gjenta !== undefined ? !!d.gjenta : s.gjenta,
      lyd: !!d.lyd,
      klasser: Array.isArray(d.klasser) ? d.klasser.slice(0, 20).map(k => rensTekst(k, 40)) : [],
      fra: /^\d{4}-\d{2}-\d{2}$/.test(d.fra) ? d.fra : '', til: /^\d{4}-\d{2}-\d{2}$/.test(d.til) ? d.til : ''
    };
  }
  const utstillingUt = (u) => ({ id: u.id, tittel: u.tittel, data: rensUtstillingData(JSON.parse(u.data)), opprettet: u.opprettet, endret: u.endret });
  const hentUtstilling = (id) => db.prepare('SELECT * FROM utstillinger WHERE id = ?').get(id) || feil(404, 'Fant ikke utstillingen.');
  // alle bilder/videoer fra leverte logger, én rad per fil (første logg den står i)
  const MEDIA_FRA_LOGGER = `SELECT json_extract(j.value, '$.fil') AS fil, json_extract(j.value, '$.navn') AS tekst, MIN(l.dato) AS dato, md.type,
      md.utstilling, md.utstilling_av, md.eier_id, b.klasse_id
    FROM logger l JOIN brukere b ON b.id = l.elev_id, json_each(l.data, '$.media') j
    JOIN media md ON md.fil = json_extract(j.value, '$.fil')
    WHERE l.levert IS NOT NULL`;
  const kandidatUt = (r) => ({ fil: r.fil, type: r.type, tekst: r.tekst || '', dato: r.dato, tillatt: !!r.utstilling, avLaerer: !!(r.utstilling && r.utstilling_av !== r.eier_id) });

  rute('GET', '/api/utstillinger', ({ meg }) => {
    krevLaerer(meg);
    return db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM utstilling_innhold i JOIN media m ON m.fil = i.fil WHERE i.utstilling_id = u.id AND m.utstilling = 1) AS antall
      FROM utstillinger u ORDER BY u.endret DESC`).all().map(u => ({ ...utstillingUt(u), antall: u.antall }));
  });
  rute('POST', '/api/utstillinger', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const tittel = tekst(b.tittel, 100) || feil(400, 'Gi utstillingen et navn.');
    const id = A.nyId(), t = A.naa();
    db.prepare('INSERT INTO utstillinger (id, tittel, data, av, opprettet, endret) VALUES (?, ?, ?, ?, ?, ?)').run(id, tittel, JSON.stringify(STD_UTSTILLING()), meg.id, t, t);
    return utstillingUt(hentUtstilling(id));
  });
  rute('GET', '/api/utstillinger/:id', ({ meg, p }) => {
    krevLaerer(meg);
    const u = hentUtstilling(p.id);
    const innhold = db.prepare(`SELECT i.fil, i.tekst, i.fag, i.rekkefolge, m.type, m.utstilling, m.utstilling_av, m.eier_id,
        (SELECT MIN(l.dato) FROM logger l, json_each(l.data, '$.media') j WHERE json_extract(j.value, '$.fil') = i.fil) AS dato
      FROM utstilling_innhold i JOIN media m ON m.fil = i.fil WHERE i.utstilling_id = ? ORDER BY i.rekkefolge`).all(u.id)
      .map(r => ({ fil: r.fil, type: r.type, tekst: r.tekst, fag: r.fag, dato: r.dato, tillatt: !!r.utstilling, avLaerer: !!(r.utstilling && r.utstilling_av !== r.eier_id) }));
    return { ...utstillingUt(u), innhold };
  });
  rute('PUT', '/api/utstillinger/:id', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const u = hentUtstilling(p.id);
    const b = await lesJson(req);
    const tittel = b.tittel !== undefined ? tekst(b.tittel, 100) || feil(400, 'Gi utstillingen et navn.') : u.tittel;
    const data = rensUtstillingData(b.data !== undefined ? b.data : JSON.parse(u.data));
    transaksjon(db, () => {
      db.prepare('UPDATE utstillinger SET tittel = ?, data = ?, endret = ? WHERE id = ?').run(tittel, JSON.stringify(data), A.naa(), u.id);
      if (Array.isArray(b.innhold)) {
        const fraFor = new Set(db.prepare('SELECT fil FROM utstilling_innhold WHERE utstilling_id = ?').all(u.id).map(r => r.fil));
        const eierKlasse = db.prepare('SELECT b.klasse_id FROM media m JOIN brukere b ON b.id = m.eier_id WHERE m.fil = ?');
        for (const x of b.innhold) { const f = tekst(x?.fil, 80); if (!fraFor.has(f) && !harKlasse(meg, eierKlasse.get(f)?.klasse_id)) feil(403, 'Du kan bare legge til bilder fra dine egne klasser.'); }
        db.prepare('DELETE FROM utstilling_innhold WHERE utstilling_id = ?').run(u.id);
        const finnes = db.prepare(`SELECT 1 FROM media m WHERE m.fil = ? AND m.eier_id IN (SELECT id FROM brukere WHERE rolle = 'elev')
          AND EXISTS (SELECT 1 FROM logger l, json_each(l.data, '$.media') j WHERE l.levert IS NOT NULL AND json_extract(j.value, '$.fil') = m.fil)`);
        const inn = db.prepare('INSERT OR IGNORE INTO utstilling_innhold (utstilling_id, fil, rekkefolge, tekst, fag) VALUES (?, ?, ?, ?, ?)');
        b.innhold.slice(0, 300).forEach((x, i) => {
          const fil = tekst(x?.fil, 80);
          if (!finnes.get(fil)) feil(400, 'Et bilde eller en video i utstillingen finnes ikke lenger i en levert logg.');
          inn.run(u.id, fil, i, tekst(x?.tekst, 200), tekst(x?.fag, 60));
        });
      }
    });
    return { ok: true };
  });
  rute('DELETE', '/api/utstillinger/:id', ({ meg, p }) => {
    krevLaerer(meg);
    db.prepare('DELETE FROM utstillinger WHERE id = ?').run(hentUtstilling(p.id).id);
    return { ok: true };
  });
  // Bilder og videoer å velge fra. Admin i testmodus ser også de eleven ikke har gitt lov til.
  rute('GET', '/api/utstilling-kandidater', ({ meg, url }) => {
    krevLaerer(meg);
    const klasser = (url.searchParams.get('klasser') || '').split(',').filter(Boolean).slice(0, 20).filter(k => harKlasse(meg, k));
    if (!klasser.length) return { kandidater: [], kanGiLov: meg.rolle === 'admin' && testmodus() };
    const fra = url.searchParams.get('fra') || '0000-00-00', til = url.searchParams.get('til') || '9999-99-99';
    const visAlle = meg.rolle === 'admin' && testmodus();
    const rader = db.prepare(`${MEDIA_FRA_LOGGER} AND b.klasse_id IN (${klasser.map(() => '?').join(',')}) AND l.dato BETWEEN ? AND ?
      ${visAlle ? '' : 'AND md.utstilling = 1'} GROUP BY md.fil ORDER BY dato DESC`).all(...klasser, fra, til);
    return { kandidater: rader.map(kandidatUt), kanGiLov: visAlle };
  });
  // Til selve presentasjonen: bare det eleven (fortsatt) har gitt lov til
  rute('GET', '/api/utstillinger/:id/vis', ({ meg, p }) => {
    krevLaerer(meg);
    const u = hentUtstilling(p.id);
    const lysbilder = db.prepare(`SELECT i.fil, i.tekst, i.fag, m.type,
        (SELECT MIN(l.dato) FROM logger l, json_each(l.data, '$.media') j WHERE json_extract(j.value, '$.fil') = i.fil) AS dato
      FROM utstilling_innhold i JOIN media m ON m.fil = i.fil WHERE i.utstilling_id = ? AND m.utstilling = 1 ORDER BY i.rekkefolge`).all(u.id)
      .map(r => ({ fil: r.fil, type: r.type, tekst: r.tekst, fag: r.fag, dato: r.dato }));
    return { tittel: u.tittel, data: rensUtstillingData(JSON.parse(u.data)), lysbilder };
  });

  // Registrering: eleven skriver gruppekoden, og får da velge klassen sin fra lista
  rute('GET', '/api/registrering/klasser', ({ req, url }) => {
    const ip = klientIp(req);
    if (kodeGrense.sperret(ip)) feil(429, 'For mange forsøk. Prøv igjen senere.');
    kodeGrense.registrer(ip);
    const kode = tekst(url.searchParams.get('kode') || '', 20).toUpperCase().replace(/\s/g, '');
    const g = db.prepare("SELECT navn FROM klasser WHERE kode = ? AND kode_aktiv = 1 AND type = 'gruppe'").get(kode);
    if (!g) feil(404, 'Finner ikke koden. Sjekk at du har skrevet den riktig.');
    return { gruppe: g.navn, klasser: db.prepare("SELECT id, navn FROM klasser WHERE type = 'klasse' ORDER BY navn COLLATE NOCASE").all().map(k => ({ id: k.id, navn: k.navn })) };
  }, { apen: true });

  rute('POST', '/api/registrer', async ({ req }) => {
    const ip = klientIp(req);
    if (registrerGrense.sperret(ip)) feil(429, 'For mange registreringer. Prøv igjen senere.');
    const b = await lesJson(req);
    const navn = tekst(b.navn, 60), epost = tekst(b.epost, 200).toLowerCase(), kode = tekst(b.klassekode, 20).toUpperCase().replace(/\s/g, '');
    if (!navn) feil(400, 'Skriv fornavnet ditt.');
    if (!epostOk(epost)) feil(400, 'Skriv en gyldig e-postadresse.');
    const pf = A.passordFeil(b.passord); if (pf) feil(400, pf);
    registrerGrense.registrer(ip);
    const klasse = db.prepare("SELECT * FROM klasser WHERE kode = ? AND kode_aktiv = 1 AND type = 'gruppe'").get(kode);
    if (!klasse) feil(400, 'Gruppekoden er feil eller ikke i bruk lenger. Spør læreren din.');
    const stamklasse = finnStamklasse(tekst(b.stamklasseId, 40));
    if (db.prepare('SELECT 1 FROM brukere WHERE epost = ?').get(epost)) feil(409, 'Det finnes allerede en konto med denne e-postadressen.');
    db.prepare(`INSERT INTO brukere (id, rolle, navn, epost, passord, klasse_id, stamklasse_id, status, opprettet) VALUES (?, 'elev', ?, ?, ?, ?, ?, 'venter', ?)`)
      .run(A.nyId(), navn, epost, A.hashPassord(b.passord), klasse.id, stamklasse, A.naa());
    return { ok: true, melding: `Kontoen er laget for ${klasse.navn}. Læreren må godkjenne den før du kan logge inn.` };
  }, { apen: true });

  rute('POST', '/api/logginn', async ({ req, res }) => {
    const b = await lesJson(req);
    const epost = tekst(b.epost, 200).toLowerCase();
    const nokkel = `${klientIp(req)}|${epost}`;
    if (loggInnGrense.sperret(nokkel)) feil(429, 'For mange forsøk. Vent et kvarter og prøv igjen.');
    const bruker = db.prepare('SELECT * FROM brukere WHERE epost = ?').get(epost);
    const riktig = A.sjekkPassord(String(b.passord || ''), bruker ? bruker.passord : A.DUMMY);
    if (!bruker || !riktig) { loggInnGrense.registrer(nokkel); feil(401, 'Feil e-post eller passord.'); }
    if (bruker.status === 'venter') feil(403, 'Kontoen venter på godkjenning fra læreren.');
    if (bruker.status === 'stengt') feil(403, 'Kontoen er stengt. Snakk med læreren.');
    loggInnGrense.nullstill(nokkel);
    const okt = A.lagOkt(db, bruker.id);
    settCookie(req, res, okt.token, okt.utloper);
    return { ok: true, bruker: brukerUt(bruker) };
  }, { apen: true });

  rute('POST', '/api/loggut', ({ req, res }) => {
    A.slettOkt(db, lesCookie(req, 'vektra'));
    settCookie(req, res, '', null);
    return { ok: true };
  }, { apen: true });

  /* --- egen konto --- */
  rute('GET', '/api/meg', ({ meg }) => {
    const b = db.prepare('SELECT * FROM brukere WHERE id = ?').get(meg.id);
    const k = b.klasse_id ? db.prepare('SELECT id, navn FROM klasser WHERE id = ?').get(b.klasse_id) : null;
    const sk = b.stamklasse_id ? db.prepare('SELECT id, navn FROM klasser WHERE id = ?').get(b.stamklasse_id) : null;
    return { bruker: brukerUt(b), klasse: k, stamklasse: sk };
  });

  rute('PATCH', '/api/meg', async ({ req, meg }) => {
    const b = await lesJson(req);
    if (b.utstStandard !== undefined) db.prepare('UPDATE brukere SET utst_standard = ? WHERE id = ?').run(b.utstStandard ? 1 : 0, meg.id);
    return { bruker: brukerUt(db.prepare('SELECT * FROM brukere WHERE id = ?').get(meg.id)) };
  });

  rute('POST', '/api/meg/passord', async ({ req, res, meg }) => {
    const b = await lesJson(req);
    const rad = db.prepare('SELECT passord FROM brukere WHERE id = ?').get(meg.id);
    if (!A.sjekkPassord(String(b.gammelt || ''), rad.passord)) feil(400, 'Det nåværende passordet er feil.');
    const pf = A.passordFeil(b.nytt); if (pf) feil(400, pf);
    if (b.nytt === b.gammelt) feil(400, 'Velg et nytt passord som er forskjellig fra det gamle.');
    db.prepare('UPDATE brukere SET passord = ?, bytt_passord = 0 WHERE id = ?').run(A.hashPassord(b.nytt), meg.id);
    A.slettAlleOkter(db, meg.id);                       // logg ut overalt, og inn på nytt her
    const okt = A.lagOkt(db, meg.id);
    settCookie(req, res, okt.token, okt.utloper);
    return { ok: true };
  });

  /* --- tilgang: hvilke klasser en lærer ser (admin ser alle) --- */
  const harKlasse = (meg, k) => meg.rolle === 'admin' || (!!k && !!db.prepare('SELECT 1 FROM laerer_klasser WHERE laerer_id = ? AND klasse_id = ?').get(meg.id, k));
  const krevKlasse = (meg, k) => { krevLaerer(meg); if (!harKlasse(meg, k)) feil(403, 'Du har ikke tilgang til denne klassen.'); };
  const mineKlasser = (meg) => meg.rolle === 'admin' ? null : db.prepare('SELECT klasse_id FROM laerer_klasser WHERE laerer_id = ?').all(meg.id).map(r => r.klasse_id);
  const krevElevTilgang = (meg, e) => krevKlasse(meg, e.klasse_id);

  /* --- klasser (lærer) --- */
  rute('GET', '/api/klasser', ({ meg }) => {
    if (erLaerer(meg)) {
      return db.prepare(`SELECT k.*,
        (SELECT COUNT(*) FROM brukere b WHERE (CASE k.type WHEN 'klasse' THEN b.stamklasse_id ELSE b.klasse_id END) = k.id AND b.status = 'aktiv' AND b.arkivert = 0) AS aktive,
        (SELECT COUNT(*) FROM brukere b WHERE (CASE k.type WHEN 'klasse' THEN b.stamklasse_id ELSE b.klasse_id END) = k.id AND b.status = 'venter') AS venter
        FROM klasser k ORDER BY k.navn COLLATE NOCASE`).all()
        .filter(k => harKlasse(meg, k.id)).map(k => ({ ...klasseUt(k), aktive: k.aktive, venter: k.venter }));
    }
    const k = meg.klasse_id ? db.prepare('SELECT id, navn FROM klasser WHERE id = ?').get(meg.klasse_id) : null;
    return k ? [{ id: k.id, navn: k.navn }] : [];
  });

  rute('POST', '/api/klasser', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const type = b.type === 'klasse' ? 'klasse' : 'gruppe';
    const navn = tekst(b.navn, 60); if (!navn) feil(400, type === 'klasse' ? 'Klassen må ha et navn.' : 'Gruppa må ha et navn.');
    let kode = null;
    if (type === 'gruppe') do kode = A.nyKlassekode(); while (db.prepare('SELECT 1 FROM klasser WHERE kode = ?').get(kode));
    const id = A.nyId();
    db.prepare('INSERT INTO klasser (id, type, navn, skolear, kode, kode_aktiv, opprettet) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, type, navn, tekst(b.skolear, 20), kode, kode ? 1 : 0, A.naa());
    if (meg.rolle === 'laerer') db.prepare('INSERT OR IGNORE INTO laerer_klasser (laerer_id, klasse_id) VALUES (?, ?)').run(meg.id, id);   // den som lager klassen, får tilgang
    return klasseUt(db.prepare('SELECT * FROM klasser WHERE id = ?').get(id));
  });

  rute('PATCH', '/api/klasser/:id', async ({ req, meg, p }) => {
    krevKlasse(meg, p.id);
    const k = db.prepare('SELECT * FROM klasser WHERE id = ?').get(p.id) || feil(404, 'Fant ikke klassen.');
    const b = await lesJson(req);
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || feil(400, 'Klassen må ha et navn.') : k.navn;
    const skolear = b.skolear !== undefined ? tekst(b.skolear, 20) : k.skolear;
    const aktiv = b.kodeAktiv !== undefined && k.type !== 'klasse' ? (b.kodeAktiv ? 1 : 0) : k.kode_aktiv;
    db.prepare('UPDATE klasser SET navn = ?, skolear = ?, kode_aktiv = ? WHERE id = ?').run(navn, skolear, aktiv, k.id);
    return klasseUt(db.prepare('SELECT * FROM klasser WHERE id = ?').get(k.id));
  });

  rute('POST', '/api/klasser/:id/ny-kode', ({ meg, p }) => {
    krevKlasse(meg, p.id);
    const k = db.prepare('SELECT type FROM klasser WHERE id = ?').get(p.id) || feil(404, 'Fant ikke klassen.');
    if (k.type === 'klasse') feil(400, 'Klasser har ingen kode. Elevene registrerer seg med gruppekoden.');
    let kode; do kode = A.nyKlassekode(); while (db.prepare('SELECT 1 FROM klasser WHERE kode = ?').get(kode));
    db.prepare('UPDATE klasser SET kode = ?, kode_aktiv = 1 WHERE id = ?').run(kode, p.id);
    return klasseUt(db.prepare('SELECT * FROM klasser WHERE id = ?').get(p.id));
  });

  // Slett gruppe eller klasse (bare admin). En gruppe må være tom først; i en klasse blir elevene bare stående uten klasse.
  rute('DELETE', '/api/klasser/:id', ({ meg, p }) => {
    krevAdmin(meg);
    const k = db.prepare('SELECT * FROM klasser WHERE id = ?').get(p.id) || feil(404, 'Fant ikke klassen.');
    if (k.type !== 'klasse' && db.prepare('SELECT 1 FROM brukere WHERE klasse_id = ?').get(k.id)) feil(409, 'Gruppa har elever (også tidligere elever eller elever som venter). Flytt eller slett dem først.');
    if (db.prepare('SELECT 1 FROM prosjekter WHERE gruppe_id = ?').get(k.id)) feil(409, 'Gruppa har prosjekter. Slett prosjektene eller flytt dem til en annen gruppe først.');
    if (db.prepare('SELECT 1 FROM risiko WHERE gruppe_id = ?').get(k.id)) feil(409, 'Gruppa har risikovurderinger. Slett dem først.');
    if (db.prepare('SELECT 1 FROM avvik WHERE gruppe_id = ?').get(k.id)) feil(409, 'Gruppa har avvik. Slett dem først.');
    if (db.prepare('SELECT 1 FROM hms_kontroller WHERE gruppe_id = ?').get(k.id)) feil(409, 'Gruppa har HMS-kontroller. Slett dem først.');
    db.prepare('DELETE FROM klasser WHERE id = ?').run(k.id);   // klassekart, regler og lærertilgang slettes automatisk
    return { ok: true };
  });

  /* --- Prosjektledelse: prosjekter og oppgaver (oppgavetavle og Gantt) --- */
  // Et prosjekt hører til én gruppe. Elevene i gruppa ser alt i prosjektet og kan lage og endre oppgaver.
  // Bare lærere med tilgang til gruppa lager, endrer og sletter selve prosjektet.
  const P_STATUS = ['Planlagt', 'Pågår', 'På vent', 'Ferdig'];
  const KOLONNER = ['gjore', 'pagar', 'ferdig'];
  const datoOk = (v) => { const t = tekst(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; };
  const serProsjekt = (meg, p) => p && (erLaerer(meg) ? harKlasse(meg, p.gruppe_id) : (meg.klasse_id === p.gruppe_id && !meg.arkivert));
  // Prosjektledelse: elever kan LESE alle gruppene (bare endre i sin egen); lærere ser gruppene de har tilgang til
  const erGruppe = (g) => !!g && !!db.prepare("SELECT 1 FROM klasser WHERE id = ? AND type = 'gruppe'").get(g);
  const lesGruppe = (meg, g) => erLaerer(meg) ? harKlasse(meg, g) : (!!meg.klasse_id && !meg.arkivert && erGruppe(g));
  const valgGrupper = (meg) => db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe' ORDER BY navn COLLATE NOCASE").all()
    .filter(k => erLaerer(meg) ? harKlasse(meg, k.id) : (!!meg.klasse_id && !meg.arkivert));
  const gruppeValg = (meg) => ({ valgGrupper: valgGrupper(meg), minGruppe: erLaerer(meg) ? '' : (meg.arkivert ? '' : meg.klasse_id || '') });
  const hentProsjekt = (meg, id) => { const p = db.prepare('SELECT * FROM prosjekter WHERE id = ?').get(id); if (!serProsjekt(meg, p)) feil(404, 'Fant ikke prosjektet.'); return p; };
  // hvem kan være ansvarlig: elevene i gruppa og lærerne som har tilgang til gruppa (admin alltid)
  const personerFor = (gruppe) => [
    ...db.prepare("SELECT id, navn, 'elev' AS rolle FROM brukere WHERE rolle = 'elev' AND klasse_id = ? AND status = 'aktiv' AND arkivert = 0 ORDER BY CASE WHEN navn GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(navn AS INTEGER), navn COLLATE NOCASE").all(gruppe),
    ...db.prepare(`SELECT id, navn, rolle FROM brukere WHERE status = 'aktiv' AND (rolle = 'admin' OR (rolle = 'laerer' AND id IN (SELECT laerer_id FROM laerer_klasser WHERE klasse_id = ?))) ORDER BY navn COLLATE NOCASE`).all(gruppe)
  ].map(x => ({ id: x.id, navn: x.navn, rolle: x.rolle }));
  const ansvarligOk = (gruppe, id) => { const v = tekst(id, 40); if (!v) return null; if (!personerFor(gruppe).some(x => x.id === v)) feil(400, 'Den ansvarlige må være elev i gruppa eller lærer.'); return v; };
  // Rekkefølge per gruppe (1, 2, 3 …). Standard er etter navn: tall stigende (000, 001 …), så a–å. Lærerne kan flytte med piler.
  const navnSort = new Intl.Collator('nb', { numeric: true, sensitivity: 'base' });
  const nummerer = (ider) => { const sett = db.prepare('UPDATE prosjekter SET rekkefolge = ? WHERE id = ?'); ider.forEach((id, i) => sett.run(i + 1, id)); };
  const gruppeRekke = (gruppe) => db.prepare('SELECT id, navn FROM prosjekter WHERE gruppe_id = ? ORDER BY rekkefolge').all(gruppe);
  const sorterGruppeEtterNavn = (gruppe) => nummerer(gruppeRekke(gruppe).sort((a, b) => navnSort.compare(a.navn, b.navn)).map(x => x.id));
  // legg et (nytt eller flyttet) prosjekt inn foran det første i gruppa som kommer etter det i navnerekkefølgen
  const plasserEtterNavn = (id) => {
    const p = db.prepare('SELECT id, navn, gruppe_id FROM prosjekter WHERE id = ?').get(id);
    const andre = gruppeRekke(p.gruppe_id).filter(x => x.id !== id);
    let i = andre.findIndex(x => navnSort.compare(x.navn, p.navn) > 0); if (i < 0) i = andre.length;
    nummerer([...andre.slice(0, i).map(x => x.id), id, ...andre.slice(i).map(x => x.id)]);
  };
  // Elever lager, endrer og sletter prosjekter i sin egen gruppe. Lærerens prosjekter kan de endre, men ikke slette.
  const lagetAvLaerer = (p) => { const r = p.av && db.prepare('SELECT rolle FROM brukere WHERE id = ?').get(p.av)?.rolle; return r === 'laerer' || r === 'admin'; };
  const kanSletteProsjekt = (meg, p) => erLaerer(meg) || !lagetAvLaerer(p);
  const prosjektUt = (p, meg) => ({ id: p.id, gruppeId: p.gruppe_id, navn: p.navn, beskrivelse: p.beskrivelse, ansvarlig: p.ansvarlig || '', start: p.start, frist: p.frist, status: p.status, opprettet: p.opprettet, endret: p.endret, rekkefolge: p.rekkefolge,
    av: p.av || '', avNavn: p.av ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(p.av)?.navn || '') : '', avLaerer: lagetAvLaerer(p),
    kanEndre: meg ? !!serProsjekt(meg, p) : false, kanSlette: meg ? !!serProsjekt(meg, p) && kanSletteProsjekt(meg, p) : false });
  const oppgaveUt = (o) => ({ id: o.id, prosjektId: o.prosjekt_id, tittel: o.tittel, beskrivelse: o.beskrivelse, ansvarlig: o.ansvarlig || '', start: o.start, frist: o.frist, kolonne: o.kolonne, fremdrift: o.fremdrift, risikoId: o.risiko_id || '', endret: o.endret });
  // Prosjektet går til «Pågår» når en oppgave startes, og til «Ferdig» når alle er ferdige (som i 1.22)
  function oppdaterProsjektStatus(pid) {
    const p = db.prepare('SELECT status FROM prosjekter WHERE id = ?').get(pid);
    if (!p || p.status === 'På vent') return;
    const o = db.prepare('SELECT kolonne FROM oppgaver WHERE prosjekt_id = ?').all(pid);
    if (!o.length) return;
    let ny = p.status;
    if (o.every(x => x.kolonne === 'ferdig')) ny = 'Ferdig';
    else if (o.some(x => x.kolonne !== 'gjore')) ny = 'Pågår';
    else if (p.status === 'Ferdig') ny = 'Pågår';
    if (ny !== p.status) db.prepare('UPDATE prosjekter SET status = ? WHERE id = ?').run(ny, pid);
  }
  // Når noen ikke lenger hører til gruppa (elev flyttet, slettet, eller lærer uten tilgang), blir «Ansvarlig»
  // stående tom i prosjektene og oppgavene der, til noen andre velges. gruppe = null: i alle grupper.
  function fjernAnsvar(brukerId, gruppe = null) {
    if (gruppe) {
      db.prepare('UPDATE prosjekter SET ansvarlig = NULL WHERE ansvarlig = ? AND gruppe_id = ?').run(brukerId, gruppe);
      db.prepare('UPDATE oppgaver SET ansvarlig = NULL WHERE ansvarlig = ? AND prosjekt_id IN (SELECT id FROM prosjekter WHERE gruppe_id = ?)').run(brukerId, gruppe);
      db.prepare('UPDATE avvik SET ansvarlig = NULL WHERE ansvarlig = ? AND gruppe_id = ?').run(brukerId, gruppe);
    } else {
      db.prepare('UPDATE prosjekter SET ansvarlig = NULL WHERE ansvarlig = ?').run(brukerId);
      db.prepare('UPDATE oppgaver SET ansvarlig = NULL WHERE ansvarlig = ?').run(brukerId);
      db.prepare('UPDATE avvik SET ansvarlig = NULL WHERE ansvarlig = ?').run(brukerId);
    }
  }
  rute('GET', '/api/prosjekter', ({ meg }) => {
    let liste = db.prepare('SELECT * FROM prosjekter ORDER BY rekkefolge, navn COLLATE NOCASE').all().filter(p => serProsjekt(meg, p) || lesGruppe(meg, p.gruppe_id));
    const valg = gruppeValg(meg);
    const ider = liste.map(p => p.id);
    const oppgaver = ider.length ? db.prepare(`SELECT * FROM oppgaver WHERE prosjekt_id IN (${ider.map(() => '?').join(',')}) ORDER BY opprettet`).all(...ider) : [];
    const grupper = [...new Set(liste.map(p => p.gruppe_id))];
    // grupper man kan lage prosjekter i: lærerens grupper, eller elevens egen gruppe
    const mineGrupper = erLaerer(meg) ? db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe' ORDER BY navn COLLATE NOCASE").all().filter(k => harKlasse(meg, k.id))
      : (meg.klasse_id && !meg.arkivert ? db.prepare('SELECT id, navn FROM klasser WHERE id = ?').all(meg.klasse_id) : []);
    const personer = {};
    for (const g of new Set([...grupper, ...mineGrupper.map(k => k.id)])) personer[g] = personerFor(g);
    const gruppeNavn = Object.fromEntries(db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe'").all().filter(k => grupper.includes(k.id) || mineGrupper.some(m => m.id === k.id) || valg.valgGrupper.some(m => m.id === k.id)).map(k => [k.id, k.navn]));
    // risiko for oppgavene (🛡 før → etter) og vurderingene man kan koble oppgaver til
    const merker = {};
    for (const o of oppgaver.filter(x => x.risiko_id)) {
      const rv = db.prepare('SELECT * FROM risiko WHERE id = ?').get(o.risiko_id);
      if (!rv) continue;
      const rader = JSON.parse(rv.rader).filter(x => x.oppgaveId === o.id);
      const forV = rader.length ? Math.max(...rader.map(x => (+x.s || 0) * (+x.k || 0))) : null;
      const etterL = rader.map(x => (+x.s2 && +x.k2) ? x.s2 * x.k2 : null);
      merker[o.id] = { risikoId: rv.id, rader: rader.length, for: forV, etter: rader.length && etterL.every(x => x !== null) ? Math.max(...etterL) : null, kanApne: lesRisiko(meg, rv) };
    }
    const vurderinger = db.prepare('SELECT id, tittel, gruppe_id, prosjekt_id FROM risiko ORDER BY dato DESC').all()
      .filter(rv => serRisiko(meg, db.prepare('SELECT * FROM risiko WHERE id = ?').get(rv.id))).map(rv => ({ id: rv.id, tittel: rv.tittel, gruppeId: rv.gruppe_id, prosjektId: rv.prosjekt_id || '' }));
    return { prosjekter: liste.map(p => prosjektUt(p, meg)), oppgaver: oppgaver.map(oppgaveUt), personer, grupper: gruppeNavn, kanLage: mineGrupper.length > 0, erLaerer: erLaerer(meg), mineGrupper, ...valg, risikoMerker: merker, vurderinger };
  });
  const lesProsjekt = (b, gammel) => {
    const navn = b.navn !== undefined ? tekst(b.navn, 100) : gammel?.navn;
    if (!navn) feil(400, 'Prosjektet må ha et navn.');
    const status = b.status !== undefined ? (P_STATUS.includes(b.status) ? b.status : feil(400, 'Ugyldig status.')) : (gammel?.status || 'Planlagt');
    let start = b.start !== undefined ? datoOk(b.start) : (gammel?.start || ''), frist = b.frist !== undefined ? datoOk(b.frist) : (gammel?.frist || '');
    if (start && frist && frist < start) frist = start;
    return { navn, status, start, frist, beskrivelse: b.beskrivelse !== undefined ? tekst(b.beskrivelse, 4000) : (gammel?.beskrivelse || '') };
  };
  const elevGruppe = (meg) => { if (!meg.klasse_id || meg.arkivert) feil(403, 'Du er ikke med i noen gruppe.'); return meg.klasse_id; };
  rute('POST', '/api/prosjekter', async ({ req, meg }) => {
    const b = await lesJson(req);
    let gruppe;
    if (erLaerer(meg)) { gruppe = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, gruppe); }
    else gruppe = elevGruppe(meg);   // elever lager bare prosjekter i sin egen gruppe
    const v = lesProsjekt(b), id = A.nyId(), t = A.naa();
    db.prepare('INSERT INTO prosjekter (id, gruppe_id, navn, beskrivelse, ansvarlig, start, frist, status, av, opprettet, endret) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, gruppe, v.navn, v.beskrivelse, ansvarligOk(gruppe, b.ansvarlig), v.start, v.frist, v.status, meg.id, t, t);
    plasserEtterNavn(id);
    return prosjektUt(db.prepare('SELECT * FROM prosjekter WHERE id = ?').get(id), meg);
  });
  rute('PUT', '/api/prosjekter/:id', async ({ req, meg, p }) => {
    const g = hentProsjekt(meg, p.id), b = await lesJson(req);
    let gruppe = g.gruppe_id;
    if (erLaerer(meg)) { if (b.gruppeId !== undefined) gruppe = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, gruppe); }
    else if (b.gruppeId !== undefined && b.gruppeId !== g.gruppe_id) feil(403, 'Prosjektet kan ikke flyttes til en annen gruppe.');
    const v = lesProsjekt(b, g);
    const ansvarlig = b.ansvarlig !== undefined ? ansvarligOk(gruppe, b.ansvarlig) : g.ansvarlig;
    db.prepare('UPDATE prosjekter SET gruppe_id = ?, navn = ?, beskrivelse = ?, ansvarlig = ?, start = ?, frist = ?, status = ?, endret = ? WHERE id = ?')
      .run(gruppe, v.navn, v.beskrivelse, ansvarlig, v.start, v.frist, v.status, A.naa(), g.id);
    if (gruppe !== g.gruppe_id) { plasserEtterNavn(g.id); nummerer(gruppeRekke(g.gruppe_id).map(x => x.id)); }
    return prosjektUt(db.prepare('SELECT * FROM prosjekter WHERE id = ?').get(g.id), meg);
  });
  // Lærerne flytter et prosjekt ett hakk opp eller ned blant prosjektene i samme gruppe
  rute('POST', '/api/prosjekter/:id/flytt', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const g = hentProsjekt(meg, p.id), b = await lesJson(req);
    const retning = b.retning === 'opp' ? -1 : b.retning === 'ned' ? 1 : feil(400, 'Ugyldig retning.');
    const ider = gruppeRekke(g.gruppe_id).map(x => x.id);
    const i = ider.indexOf(g.id), j = i + retning;
    if (j < 0 || j >= ider.length) return { ok: true };
    [ider[i], ider[j]] = [ider[j], ider[i]];
    transaksjon(db, () => nummerer(ider));
    return { ok: true };
  });
  // Import av en ferdig liste: { gruppeId, prosjekter: [{ navn, oppgaver: [tittel, …] }] }. Lista leses i nettleseren.
  rute('POST', '/api/prosjekter/import', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const gruppe = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, gruppe);
    const liste = Array.isArray(b.prosjekter) ? b.prosjekter : [];
    if (!liste.length) feil(400, 'Fant ingen prosjekter i lista.');
    if (liste.length > 50) feil(400, 'Høyst 50 prosjekter per import.');
    const rens = liste.map(x => ({ navn: tekst(x?.navn, 100), oppgaver: (Array.isArray(x?.oppgaver) ? x.oppgaver : []).map(o => tekst(o, 200)).filter(Boolean) }));
    if (rens.some(x => !x.navn)) feil(400, 'Alle prosjektene må ha et navn.');
    if (rens.some(x => x.oppgaver.length > 200)) feil(400, 'Høyst 200 oppgaver per prosjekt.');
    let n = 0;
    transaksjon(db, () => {
      for (const x of rens) {
        const id = A.nyId(), t = A.naa();
        db.prepare("INSERT INTO prosjekter (id, gruppe_id, navn, beskrivelse, ansvarlig, start, frist, status, av, opprettet, endret) VALUES (?, ?, ?, '', NULL, '', '', 'Planlagt', ?, ?, ?)")
          .run(id, gruppe, x.navn, meg.id, t, t);
        plasserEtterNavn(id);
        const inn = db.prepare("INSERT INTO oppgaver (id, prosjekt_id, tittel, beskrivelse, ansvarlig, start, frist, kolonne, fremdrift, risiko_id, av, opprettet, endret) VALUES (?, ?, ?, '', NULL, '', '', 'gjore', 0, NULL, ?, ?, ?)");
        for (const o of x.oppgaver) { inn.run(A.nyId(), id, o, meg.id, t, t); n++; }
        oppdaterProsjektStatus(id);
      }
    });
    return { prosjekter: rens.length, oppgaver: n };
  });
  // «Sorter etter navn»: setter gruppa (eller alle lærerens grupper) tilbake til standardrekkefølgen
  rute('POST', '/api/prosjekter/sorter', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const grupper = b.gruppeId ? [finnGruppe(tekst(b.gruppeId, 40))] : valgGrupper(meg).map(g => g.id);
    grupper.forEach(g => krevKlasse(meg, g));
    transaksjon(db, () => grupper.forEach(sorterGruppeEtterNavn));
    return { ok: true };
  });
  rute('DELETE', '/api/prosjekter/:id', ({ meg, p }) => {
    const g = hentProsjekt(meg, p.id);
    if (!kanSletteProsjekt(meg, g)) feil(403, 'Prosjekter læreren har laget, kan bare lærerne slette.');
    db.prepare('UPDATE risiko SET prosjekt_id = NULL WHERE prosjekt_id = ?').run(g.id);
    db.prepare('DELETE FROM prosjekter WHERE id = ?').run(g.id);   // oppgavene slettes automatisk
    return { ok: true };
  });
  const lesOppgave = (b, gammel, gruppe) => {
    const tittel = b.tittel !== undefined ? tekst(b.tittel, 200) : gammel?.tittel;
    if (!tittel) feil(400, 'Oppgaven må ha et navn.');
    const kolonne = b.kolonne !== undefined ? (KOLONNER.includes(b.kolonne) ? b.kolonne : feil(400, 'Ugyldig status.')) : (gammel?.kolonne || 'gjore');
    let fremdrift = b.fremdrift !== undefined ? Math.round(Math.max(0, Math.min(100, Number(b.fremdrift) || 0)) / 10) * 10 : (gammel?.fremdrift ?? 0);
    let start = b.start !== undefined ? datoOk(b.start) : (gammel?.start || ''), frist = b.frist !== undefined ? datoOk(b.frist) : (gammel?.frist || '');
    if (start && frist && frist < start) frist = start;
    const ansvarlig = b.ansvarlig !== undefined ? ansvarligOk(gruppe, b.ansvarlig) : (gammel?.ansvarlig || null);
    return { tittel, kolonne, fremdrift, start, frist, ansvarlig, beskrivelse: b.beskrivelse !== undefined ? tekst(b.beskrivelse, 4000) : (gammel?.beskrivelse || '') };
  };
  rute('POST', '/api/oppgaver', async ({ req, meg }) => {
    const b = await lesJson(req);
    const pr = hentProsjekt(meg, tekst(b.prosjektId, 40));
    const v = lesOppgave(b, null, pr.gruppe_id), id = A.nyId(), t = A.naa();
    const risikoId = b.risikoId ? kobleRisikoId(meg, tekst(b.risikoId, 40), pr) : null;
    db.prepare('INSERT INTO oppgaver (id, prosjekt_id, tittel, beskrivelse, ansvarlig, start, frist, kolonne, fremdrift, risiko_id, av, opprettet, endret) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, pr.id, v.tittel, v.beskrivelse, v.ansvarlig, v.start, v.frist, v.kolonne, v.fremdrift, risikoId, meg.id, t, t);
    if (risikoId) radForOppgave(risikoId, id, v.tittel);
    oppdaterProsjektStatus(pr.id);
    return oppgaveUt(db.prepare('SELECT * FROM oppgaver WHERE id = ?').get(id));
  });
  const hentOppgave = (meg, id) => { const o = db.prepare('SELECT * FROM oppgaver WHERE id = ?').get(id) || feil(404, 'Fant ikke oppgaven.'); hentProsjekt(meg, o.prosjekt_id); return o; };
  rute('PUT', '/api/oppgaver/:id', async ({ req, meg, p }) => {
    const o = hentOppgave(meg, p.id), b = await lesJson(req);
    const pr = b.prosjektId !== undefined ? hentProsjekt(meg, tekst(b.prosjektId, 40)) : hentProsjekt(meg, o.prosjekt_id);
    const v = lesOppgave(b, o, pr.gruppe_id);
    const risikoId = b.risikoId !== undefined ? (b.risikoId ? kobleRisikoId(meg, tekst(b.risikoId, 40), pr) : null) : o.risiko_id;
    db.prepare('UPDATE oppgaver SET prosjekt_id = ?, tittel = ?, beskrivelse = ?, ansvarlig = ?, start = ?, frist = ?, kolonne = ?, fremdrift = ?, risiko_id = ?, endret = ? WHERE id = ?')
      .run(pr.id, v.tittel, v.beskrivelse, v.ansvarlig, v.start, v.frist, v.kolonne, v.fremdrift, risikoId, A.naa(), o.id);
    if (risikoId && risikoId !== o.risiko_id) radForOppgave(risikoId, o.id, v.tittel);
    oppdaterProsjektStatus(pr.id); if (pr.id !== o.prosjekt_id) oppdaterProsjektStatus(o.prosjekt_id);
    return oppgaveUt(db.prepare('SELECT * FROM oppgaver WHERE id = ?').get(o.id));
  });
  rute('DELETE', '/api/oppgaver/:id', ({ meg, p }) => {
    const o = hentOppgave(meg, p.id);
    db.prepare('DELETE FROM oppgaver WHERE id = ?').run(o.id);
    oppdaterProsjektStatus(o.prosjekt_id);
    return { ok: true };
  });

  /* --- Risikovurderinger (under Prosjektledelse) --- */
  // Vurderingen hører til gruppa til den som laget den. Elever ser den bare hvis de er med (risiko_med)
  // OG fortsatt er i den gruppa. Lærere ser vurderingene i gruppene de har tilgang til.
  const R_STATUS = ['Utkast', 'Levert', 'Godkjent', 'Må forbedres'];
  const SONER = ['rabygg', 'teknisk', 'vatrom', 'vindu'];
  const erMed = (rid, eid) => !!db.prepare('SELECT 1 FROM risiko_med WHERE risiko_id = ? AND elev_id = ?').get(rid, eid);
  function serRisiko(meg, rv) {
    if (!rv) return false;
    if (erLaerer(meg)) return harKlasse(meg, rv.gruppe_id);
    return meg.klasse_id === rv.gruppe_id && (!!rv.hele_gruppa || erMed(rv.id, meg.id));
  }
  // lese: de som kan jobbe i den, og elever i andre grupper når vurderingen er for hele gruppa
  const lesRisiko = (meg, rv) => serRisiko(meg, rv) || (!!rv && !erLaerer(meg) && !!rv.hele_gruppa && lesGruppe(meg, rv.gruppe_id));
  const hentRisiko = (meg, id) => { const rv = db.prepare('SELECT * FROM risiko WHERE id = ?').get(id); if (!serRisiko(meg, rv)) feil(404, 'Fant ikke risikovurderingen. Bare de som er med på den, kan åpne den.'); return rv; };
  const medListe = (rid) => db.prepare("SELECT b.id, b.navn FROM risiko_med m JOIN brukere b ON b.id = m.elev_id WHERE m.risiko_id = ? ORDER BY CASE WHEN b.navn GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(b.navn AS INTEGER), b.navn COLLATE NOCASE").all(rid);
  const risikoUt = (rv, meg) => {
    const med = medListe(rv.id);
    return { id: rv.id, gruppeId: rv.gruppe_id, eierId: rv.eier_id || '', eierNavn: rv.eier_id ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(rv.eier_id)?.navn || '') : '',
      prosjektId: rv.prosjekt_id || '', tittel: rv.tittel, dato: rv.dato, sone: rv.sone, rader: JSON.parse(rv.rader), status: rv.status, kommentar: rv.kommentar,
      vurdertAv: rv.vurdert_av ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(rv.vurdert_av)?.navn || '') : '', vurdertTid: rv.vurdert_tid, levert: rv.levert,
      endret: rv.endret, med, heleGruppa: !!rv.hele_gruppa, kunLese: !serRisiko(meg, rv), kanEndre: serRisiko(meg, rv) && kanEndreRisiko(meg, rv) };
  };
  // elever kan endre så lenge den ikke er levert eller godkjent; lærere kan alltid
  const kanEndreRisiko = (meg, rv) => erLaerer(meg) || ['Utkast', 'Må forbedres'].includes(rv.status);
  const tall15 = (v, tom = false) => { const n = Math.round(Number(v)); return n >= 1 && n <= 5 ? n : (tom ? '' : 2); };
  function rensRader(rader, gyldigeAnsvar) {
    if (!Array.isArray(rader)) feil(400, 'Ugyldige rader.');
    return rader.slice(0, 200).map(x => ({
      id: tekst(x?.id, 40) || A.nyId(), operasjon: tekst(x?.operasjon, 300), fare: tekst(x?.fare, 1000),
      s: tall15(x?.s), k: tall15(x?.k), tiltak: tekst(x?.tiltak, 1000), s2: tall15(x?.s2, true), k2: tall15(x?.k2, true),
      ansvar: (Array.isArray(x?.ansvar) ? x.ansvar : []).filter(a => typeof a === 'string' && gyldigeAnsvar.has(a)).slice(0, 20),
      utfort: !!x?.utfort, sone: SONER.includes(x?.sone) ? x.sone : '', oppgaveId: tekst(x?.oppgaveId, 40)
    }));
  }
  // de som kan være ansvarlige for et tiltak: de som er med, og lærerne i gruppa
  const ansvarFor = (rv) => new Set(rv.hele_gruppa ? personerFor(rv.gruppe_id).map(x => x.id)
    : [...medListe(rv.id).map(x => x.id), ...personerFor(rv.gruppe_id).filter(x => x.rolle !== 'elev').map(x => x.id)]);
  function prosjektForRisiko(meg, gruppe, id) {
    if (!id) return null;
    const p = db.prepare('SELECT * FROM prosjekter WHERE id = ?').get(id);
    if (!p || p.gruppe_id !== gruppe || !serProsjekt(meg, p)) feil(400, 'Prosjektet må høre til samme gruppe som vurderingen.');
    return p.id;
  }
  // kobler en oppgave til en vurdering (samme gruppe, og man må kunne se vurderingen)
  function kobleRisikoId(meg, rid, pr) {
    const rv = hentRisiko(meg, rid);
    if (rv.gruppe_id !== pr.gruppe_id) feil(400, 'Risikovurderingen må høre til samme gruppe som prosjektet.');
    return rv.id;
  }
  // lager en rad for oppgaven i vurderingen hvis den ikke har noen (som i 1.22)
  function radForOppgave(rid, oppgaveId, tittel) {
    const rv = db.prepare('SELECT rader, prosjekt_id, sone FROM risiko WHERE id = ?').get(rid); if (!rv) return;
    const rader = JSON.parse(rv.rader);
    if (rader.some(x => x.oppgaveId === oppgaveId)) return;
    const tom = rader.find(x => !x.oppgaveId && !x.fare.trim() && !x.operasjon.trim());
    if (tom) { tom.oppgaveId = oppgaveId; tom.operasjon = tittel; }
    else rader.push({ id: A.nyId(), operasjon: tittel, fare: '', s: 2, k: 2, tiltak: '', s2: '', k2: '', ansvar: [], utfort: false, sone: '', oppgaveId });
    const pid = rv.prosjekt_id || db.prepare('SELECT prosjekt_id FROM oppgaver WHERE id = ?').get(oppgaveId)?.prosjekt_id || null;
    db.prepare('UPDATE risiko SET rader = ?, prosjekt_id = ?, endret = ? WHERE id = ?').run(JSON.stringify(rader), pid, A.naa(), rid);
  }
  // eleven er flyttet fra gruppa: hun er ikke lenger med på vurderingene der, og er ikke ansvarlig for tiltak der
  function forlatRisiko(elevId, gruppe) {
    for (const rv of db.prepare('SELECT id, rader FROM risiko WHERE gruppe_id = ?').all(gruppe)) {
      const rader = JSON.parse(rv.rader).map(x => ({ ...x, ansvar: (x.ansvar || []).filter(a => a !== elevId) }));
      db.prepare('UPDATE risiko SET rader = ? WHERE id = ?').run(JSON.stringify(rader), rv.id);
      db.prepare('DELETE FROM risiko_med WHERE risiko_id = ? AND elev_id = ?').run(rv.id, elevId);
    }
  }

  rute('GET', '/api/risiko', ({ meg, url }) => {
    const gruppe = url.searchParams.get('gruppe');
    let liste = db.prepare('SELECT * FROM risiko ORDER BY dato DESC, opprettet DESC').all().filter(rv => lesRisiko(meg, rv));
    if (gruppe && erLaerer(meg)) liste = liste.filter(rv => rv.gruppe_id === gruppe);
    const prosjekter = db.prepare('SELECT id, navn, gruppe_id FROM prosjekter ORDER BY navn COLLATE NOCASE').all().filter(p => serProsjekt(meg, db.prepare('SELECT * FROM prosjekter WHERE id = ?').get(p.id)) || lesGruppe(meg, p.gruppe_id));
    const ider = prosjekter.map(p => p.id);
    const oppgaver = ider.length ? db.prepare(`SELECT id, prosjekt_id, tittel, ansvarlig, start, frist FROM oppgaver WHERE prosjekt_id IN (${ider.map(() => '?').join(',')})`).all(...ider) : [];
    const grupper = [...new Set([...liste.map(rv => rv.gruppe_id), ...(erLaerer(meg) ? [] : [meg.klasse_id].filter(Boolean))])];
    const personer = Object.fromEntries(grupper.map(g => [g, personerFor(g)]));
    const mineGrupper = erLaerer(meg) ? db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe' ORDER BY navn COLLATE NOCASE").all().filter(k => harKlasse(meg, k.id)) : [];
    return { vurderinger: liste.map(rv => risikoUt(rv, meg)), prosjekter: prosjekter.map(p => ({ id: p.id, navn: p.navn, gruppeId: p.gruppe_id })),
      oppgaver: oppgaver.map(o => ({ id: o.id, prosjektId: o.prosjekt_id, tittel: o.tittel, ansvarlig: o.ansvarlig || '', start: o.start, frist: o.frist })), personer, mineGrupper, ...gruppeValg(meg) };
  });
  rute('POST', '/api/risiko', async ({ req, meg }) => {
    const b = await lesJson(req);
    let gruppe;
    if (erLaerer(meg)) { gruppe = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, gruppe); }
    else { if (!meg.klasse_id) feil(400, 'Du er ikke med i noen gruppe.'); gruppe = meg.klasse_id; }
    const id = A.nyId(), t = A.naa();
    const prosjekt = prosjektForRisiko(meg, gruppe, tekst(b.prosjektId, 40));
    const rader = [{ id: A.nyId(), operasjon: '', fare: '', s: 2, k: 2, tiltak: '', s2: '', k2: '', ansvar: [], utfort: false, sone: '', oppgaveId: '' }];
    // lærerens vurderinger er for hele gruppa; elevens er for dem hun legger til
    db.prepare('INSERT INTO risiko (id, gruppe_id, eier_id, prosjekt_id, tittel, dato, sone, rader, hele_gruppa, opprettet, endret) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, gruppe, meg.id, prosjekt, tekst(b.tittel, 200), datoOk(b.dato) || A.naa().slice(0, 10), 'rabygg', JSON.stringify(rader), erLaerer(meg) ? 1 : 0, t, t);
    if (!erLaerer(meg)) db.prepare('INSERT INTO risiko_med (risiko_id, elev_id) VALUES (?, ?)').run(id, meg.id);
    return risikoUt(db.prepare('SELECT * FROM risiko WHERE id = ?').get(id), meg);
  });
  rute('PUT', '/api/risiko/:id', async ({ req, meg, p }) => {
    const rv = hentRisiko(meg, p.id), b = await lesJson(req);
    if (!kanEndreRisiko(meg, rv)) feil(409, rv.status === 'Godkjent' ? 'Vurderingen er godkjent og kan ikke endres.' : 'Vurderingen er levert. Den kan endres igjen hvis læreren setter «Må forbedres».');
    const tittel = b.tittel !== undefined ? tekst(b.tittel, 200) : rv.tittel;
    const dato = b.dato !== undefined ? (datoOk(b.dato) || rv.dato) : rv.dato;
    const sone = b.sone !== undefined ? (SONER.includes(b.sone) ? b.sone : rv.sone) : rv.sone;
    const prosjekt = b.prosjektId !== undefined ? prosjektForRisiko(meg, rv.gruppe_id, tekst(b.prosjektId, 40)) : rv.prosjekt_id;
    const rader = b.rader !== undefined ? JSON.stringify(rensRader(b.rader, ansvarFor(rv))) : rv.rader;
    db.prepare('UPDATE risiko SET tittel = ?, dato = ?, sone = ?, prosjekt_id = ?, rader = ?, endret = ? WHERE id = ?').run(tittel, dato, sone, prosjekt, rader, A.naa(), rv.id);
    // oppgaver som har fått en rad i vurderingen, kobles til den
    for (const x of JSON.parse(rader).filter(x => x.oppgaveId)) db.prepare("UPDATE oppgaver SET risiko_id = ? WHERE id = ? AND (risiko_id IS NULL OR risiko_id = '') AND prosjekt_id IN (SELECT id FROM prosjekter WHERE gruppe_id = ?)").run(rv.id, x.oppgaveId, rv.gruppe_id);
    return risikoUt(db.prepare('SELECT * FROM risiko WHERE id = ?').get(rv.id), meg);
  });
  // legg til / fjern medelever (bare elever i samme gruppe)
  rute('PUT', '/api/risiko/:id/med', async ({ req, meg, p }) => {
    const rv = hentRisiko(meg, p.id), b = await lesJson(req);
    if (rv.hele_gruppa) feil(400, 'Denne vurderingen er for hele gruppa. Alle elevene i gruppa er med.');
    if (!kanEndreRisiko(meg, rv)) feil(409, 'Vurderingen er levert og kan ikke endres nå.');
    const ider = [...new Set((Array.isArray(b.med) ? b.med : []).filter(x => typeof x === 'string'))];
    for (const e of ider) if (!db.prepare("SELECT 1 FROM brukere WHERE id = ? AND rolle = 'elev' AND klasse_id = ? AND status = 'aktiv' AND arkivert = 0").get(e, rv.gruppe_id)) feil(400, 'Medelever må være elever i samme gruppe.');
    if (!erLaerer(meg) && !ider.includes(meg.id)) feil(400, 'Du kan ikke ta deg selv ut av vurderingen.');
    transaksjon(db, () => {
      const for_ = medListe(rv.id).map(x => x.id);
      db.prepare('DELETE FROM risiko_med WHERE risiko_id = ?').run(rv.id);
      ider.forEach(e => db.prepare('INSERT INTO risiko_med (risiko_id, elev_id) VALUES (?, ?)').run(rv.id, e));
      // de som er tatt ut, er ikke lenger ansvarlige for tiltak
      const ute = for_.filter(x => !ider.includes(x));
      if (ute.length) {
        const rader = JSON.parse(rv.rader).map(x => ({ ...x, ansvar: (x.ansvar || []).filter(a => !ute.includes(a)) }));
        db.prepare('UPDATE risiko SET rader = ?, endret = ? WHERE id = ?').run(JSON.stringify(rader), A.naa(), rv.id);
      }
    });
    return risikoUt(db.prepare('SELECT * FROM risiko WHERE id = ?').get(rv.id), meg);
  });
  rute('POST', '/api/risiko/:id/lever', ({ meg, p }) => {
    const rv = hentRisiko(meg, p.id);
    if (!['Utkast', 'Må forbedres'].includes(rv.status)) feil(409, 'Vurderingen er allerede levert.');
    const rader = JSON.parse(rv.rader), v = (x) => (+x.s || 0) * (+x.k || 0), e = (x) => (+x.s2 && +x.k2) ? x.s2 * x.k2 : null;
    const mangler = [];
    if (!rv.tittel.trim()) mangler.push('arbeidsoppdrag');
    if (!rader.some(x => x.fare.trim())) mangler.push('minst én fare');
    if (rader.some(x => v(x) >= 10 && !x.tiltak.trim())) mangler.push('tiltak for alle farer med risiko 10 eller mer');
    if (rader.some(x => x.tiltak.trim() && e(x) === null)) mangler.push('S og K etter tiltak på alle farer med tiltak');
    if (mangler.length) feil(400, 'Før du leverer, mangler: ' + mangler.join(', ') + '.');
    db.prepare("UPDATE risiko SET status = 'Levert', levert = ?, endret = ? WHERE id = ?").run(A.naa(), A.naa(), rv.id);
    return risikoUt(db.prepare('SELECT * FROM risiko WHERE id = ?').get(rv.id), meg);
  });
  rute('PUT', '/api/risiko/:id/vurdering', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const rv = hentRisiko(meg, p.id), b = await lesJson(req);
    const status = R_STATUS.includes(b.status) ? b.status : feil(400, 'Ugyldig status.');
    db.prepare('UPDATE risiko SET status = ?, kommentar = ?, vurdert_av = ?, vurdert_tid = ?, endret = ? WHERE id = ?').run(status, tekst(b.kommentar, 2000), meg.id, A.naa(), A.naa(), rv.id);
    return risikoUt(db.prepare('SELECT * FROM risiko WHERE id = ?').get(rv.id), meg);
  });
  rute('DELETE', '/api/risiko/:id', ({ meg, p }) => {
    const rv = hentRisiko(meg, p.id);
    if (!erLaerer(meg) && (rv.eier_id !== meg.id || rv.status !== 'Utkast')) feil(403, 'Bare den som laget vurderingen kan slette den, og bare før den er levert.');
    db.prepare("UPDATE oppgaver SET risiko_id = NULL WHERE risiko_id = ?").run(rv.id);
    db.prepare('DELETE FROM risiko WHERE id = ?').run(rv.id);
    return { ok: true };
  });

  /* --- Avvik (under Prosjektledelse) --- */
  // Avviket hører til gruppa til den som meldte det. Hele gruppa og lærerne med tilgang ser det.
  // Den som meldte, kan rette registreringen mens avviket er åpent. Lærerne og den ansvarlige følger opp.
  const A_TYPER = ['HMS-avvik', 'Nestenulykke', 'Personskade', 'Materiell skade', 'Orden og renhold', 'Kvalitetsavvik'];
  const A_ALVOR = ['Lav', 'Middels', 'Høy'];
  const A_STATUS = ['Åpen', 'Under arbeid', 'Lukket'];
  const serAvvik = (meg, a) => a && (erLaerer(meg) ? harKlasse(meg, a.gruppe_id) : meg.klasse_id === a.gruppe_id);
  const hentAvvik = (meg, id) => { const a = db.prepare('SELECT * FROM avvik WHERE id = ?').get(id); if (!serAvvik(meg, a)) feil(404, 'Fant ikke avviket.'); return a; };
  const kanLeseAvvik = (meg, a) => serAvvik(meg, a) || (!!a && lesGruppe(meg, a.gruppe_id));
  const kanRegistrering = (meg, a) => serAvvik(meg, a) && (erLaerer(meg) || (a.meldt_av === meg.id && a.status === 'Åpen'));
  const kanFolgeOpp = (meg, a) => serAvvik(meg, a) && (erLaerer(meg) || (!!a.ansvarlig && a.ansvarlig === meg.id));
  const navnPaa = (id) => id ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(id)?.navn || '') : '';
  const avvikUt = (a, meg) => ({ id: a.id, gruppeId: a.gruppe_id, kode: a.kode, tittel: a.tittel, type: a.type, sted: a.sted, alvor: a.alvor, dato: a.dato, tid: a.tid,
    meldtAv: a.meldt_av || '', meldtAvNavn: navnPaa(a.meldt_av), beskrivelse: a.beskrivelse, merkelapper: JSON.parse(a.merkelapper), forslag: a.forslag,
    ansvarlig: a.ansvarlig || '', frist: a.frist, status: a.status, utfort: a.utfort, lukket: a.lukket, endret: a.endret, kontrollId: a.kontroll_id || '',
    bilder: db.prepare('SELECT fil, navn FROM avvik_bilder WHERE avvik_id = ? ORDER BY opprettet').all(a.id),
    kunLese: !serAvvik(meg, a), kanRegistrering: kanRegistrering(meg, a), kanFolgeOpp: kanFolgeOpp(meg, a), kanSlette: !!serAvvik(meg, a) && (erLaerer(meg) || (a.meldt_av === meg.id && a.status === 'Åpen')) });
  function nesteAvvikKode(dato) {
    const aar = (dato || A.naa()).slice(0, 4);
    const max = db.prepare('SELECT kode FROM avvik WHERE kode LIKE ?').all(`AV-${aar}-%`).reduce((m, x) => Math.max(m, +x.kode.split('-')[2] || 0), 0);
    return `AV-${aar}-${max + 1}`;
  }
  const lappRens = (l) => [...new Set((Array.isArray(l) ? l : []).map(x => tekst(x, 40)).filter(Boolean))].slice(0, 20);
  function slettAvvikFiler(avvikId) {
    for (const b of db.prepare('SELECT fil FROM avvik_bilder WHERE avvik_id = ?').all(avvikId)) fs.rm(path.join(mediaMappe, path.basename(b.fil)), { force: true }, () => {});
  }
  rute('GET', '/api/avvik', ({ meg }) => {
    const liste = db.prepare('SELECT * FROM avvik ORDER BY dato DESC, opprettet DESC').all().filter(a => kanLeseAvvik(meg, a));
    const mineGrupper = erLaerer(meg) ? db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe' ORDER BY navn COLLATE NOCASE").all().filter(k => harKlasse(meg, k.id))
      : (meg.klasse_id ? db.prepare('SELECT id, navn FROM klasser WHERE id = ?').all(meg.klasse_id) : []);
    const personer = Object.fromEntries([...new Set([...mineGrupper.map(g => g.id), ...liste.map(a => a.gruppe_id)])].map(g => [g, personerFor(g)]));
    return { avvik: liste.map(a => avvikUt(a, meg)), mineGrupper, personer, ...gruppeValg(meg),
      steder: [...new Set(liste.map(a => a.sted).filter(Boolean))].sort(), merkelapper: [...new Set(liste.flatMap(a => JSON.parse(a.merkelapper)))].sort() };
  });
  function lesAvvik(b, a, gruppe) {
    const ut = {};
    if (b.tittel !== undefined) { ut.tittel = tekst(b.tittel, 200); if (!ut.tittel) feil(400, '«Tittel» må fylles ut.'); }
    if (b.type !== undefined) ut.type = A_TYPER.includes(b.type) ? b.type : 'HMS-avvik';
    if (b.sted !== undefined) ut.sted = tekst(b.sted, 100);
    if (b.alvor !== undefined) ut.alvor = A_ALVOR.includes(b.alvor) ? b.alvor : 'Middels';
    if (b.dato !== undefined) ut.dato = datoOk(b.dato) || a?.dato || A.naa().slice(0, 10);
    if (b.tid !== undefined) ut.tid = /^\d{2}:\d{2}$/.test(String(b.tid)) ? b.tid : '';
    if (b.beskrivelse !== undefined) ut.beskrivelse = tekst(b.beskrivelse, 4000);
    if (b.merkelapper !== undefined) ut.merkelapper = JSON.stringify(lappRens(b.merkelapper));
    if (b.forslag !== undefined) ut.forslag = tekst(b.forslag, 4000);
    if (b.ansvarlig !== undefined) ut.ansvarlig = ansvarligOk(gruppe, b.ansvarlig);
    if (b.frist !== undefined) ut.frist = datoOk(b.frist);
    return ut;
  }
  rute('POST', '/api/avvik', async ({ req, meg }) => {
    const b = await lesJson(req);
    let gruppe;
    if (erLaerer(meg)) { gruppe = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, gruppe); }
    else { if (!meg.klasse_id) feil(400, 'Du er ikke med i noen gruppe.'); gruppe = meg.klasse_id; }
    const v = lesAvvik({ tittel: '', ...b }, null, gruppe);
    const id = A.nyId(), t = A.naa(), dato = v.dato || t.slice(0, 10);
    db.prepare(`INSERT INTO avvik (id, gruppe_id, kode, tittel, type, sted, alvor, dato, tid, meldt_av, beskrivelse, merkelapper, forslag, ansvarlig, frist, opprettet, endret)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, gruppe, nesteAvvikKode(dato), v.tittel, v.type || 'HMS-avvik', v.sted || '', v.alvor || 'Middels', dato, v.tid || '', meg.id, v.beskrivelse || '', v.merkelapper || '[]', v.forslag || '', v.ansvarlig ?? null, v.frist || '', t, t);
    return avvikUt(db.prepare('SELECT * FROM avvik WHERE id = ?').get(id), meg);
  });
  rute('PUT', '/api/avvik/:id', async ({ req, meg, p }) => {
    const a = hentAvvik(meg, p.id), b = await lesJson(req);
    const reg = ['tittel', 'type', 'sted', 'alvor', 'dato', 'tid', 'beskrivelse', 'merkelapper', 'forslag', 'ansvarlig', 'frist'].filter(k => b[k] !== undefined);
    const opp = ['status', 'utfort'].filter(k => b[k] !== undefined);
    if (reg.length && !kanRegistrering(meg, a)) feil(403, a.meldt_av === meg.id ? 'Avviket følges opp nå. Bare læreren kan endre registreringen.' : 'Bare den som meldte avviket og lærerne kan endre registreringen.');
    if (opp.length && !kanFolgeOpp(meg, a)) feil(403, 'Bare lærerne og den som er ansvarlig for tiltaket, kan følge opp avviket.');
    const v = lesAvvik(b, a, a.gruppe_id);
    if (b.status !== undefined) {
      v.status = A_STATUS.includes(b.status) ? b.status : feil(400, 'Ugyldig status.');
      v.lukket = v.status === 'Lukket' ? (a.status === 'Lukket' ? a.lukket : A.naa().slice(0, 10)) : '';
    }
    if (b.utfort !== undefined) v.utfort = tekst(b.utfort, 4000);
    const felt = Object.keys(v);
    if (felt.length) db.prepare(`UPDATE avvik SET ${felt.map(f => f + ' = ?').join(', ')}, endret = ? WHERE id = ?`).run(...felt.map(f => v[f]), A.naa(), a.id);
    return avvikUt(db.prepare('SELECT * FROM avvik WHERE id = ?').get(a.id), meg);
  });
  rute('DELETE', '/api/avvik/:id', ({ meg, p }) => {
    const a = hentAvvik(meg, p.id);
    if (!erLaerer(meg) && !(a.meldt_av === meg.id && a.status === 'Åpen')) feil(403, 'Bare den som meldte avviket kan slette det, og bare mens det er åpent.');
    slettAvvikFiler(a.id);
    db.prepare('DELETE FROM avvik WHERE id = ?').run(a.id);
    return { ok: true };
  });
  // bilder til avviket (vedlegg)
  rute('POST', '/api/avvik/:id/bilder', ({ req, meg, p }) => new Promise((ok, nei) => {
    let a;
    try { a = hentAvvik(meg, p.id); if (!kanRegistrering(meg, a) && !kanFolgeOpp(meg, a)) throw new Feil(403, 'Du kan ikke legge til bilder på dette avviket.'); } catch (e) { req.resume(); return nei(e); }
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const regel = MEDIA[mime];
    if (!regel || regel.type !== 'bilde') { req.resume(); return nei(new Feil(415, 'Bare bilder (JPG, PNG eller WEBP) kan legges ved.')); }
    if (Number(req.headers['content-length'] || 0) > regel.maks) { req.resume(); return nei(new Feil(413, 'Bildet er for stort (maks 15 MB).')); }
    if (db.prepare('SELECT COUNT(*) AS n FROM avvik_bilder WHERE avvik_id = ?').get(a.id).n >= 20) { req.resume(); return nei(new Feil(400, 'Et avvik kan ha opptil 20 bilder.')); }
    const fil = `av-${crypto.randomBytes(12).toString('base64url')}.${regel.ext}`;
    const sti = path.join(mediaMappe, fil);
    const ut = fs.createWriteStream(sti, { flags: 'wx' });
    let str = 0, avbrutt = false;
    const avbryt = (f) => { if (avbrutt) return; avbrutt = true; ut.destroy(); fs.rm(sti, { force: true }, () => {}); req.resume(); nei(f); };
    req.on('data', d => { str += d.length; if (str > regel.maks) avbryt(new Feil(413, 'Bildet er for stort.')); });
    req.on('error', () => avbryt(new Feil(400, 'Opplastingen ble avbrutt.')));
    req.pipe(ut);
    ut.on('error', () => avbryt(new Feil(500, 'Kunne ikke lagre bildet.')));
    ut.on('finish', () => {
      if (avbrutt) return;
      if (!str) return avbryt(new Feil(400, 'Filen er tom.'));
      const navn = tekst(decodeURIComponent(String(req.headers['x-filnavn'] || '')), 120) || 'bilde';
      db.prepare('INSERT INTO avvik_bilder (fil, avvik_id, navn, mime, bytes, av, opprettet) VALUES (?, ?, ?, ?, ?, ?, ?)').run(fil, a.id, navn, mime, str, meg.id, A.naa());
      ok({ fil, navn });
    });
  }));
  rute('DELETE', '/api/avvik/:id/bilder/:fil', ({ meg, p }) => {
    const a = hentAvvik(meg, p.id);
    if (!kanRegistrering(meg, a) && !kanFolgeOpp(meg, a)) feil(403, 'Du kan ikke fjerne bilder fra dette avviket.');
    const b = db.prepare('SELECT fil FROM avvik_bilder WHERE fil = ? AND avvik_id = ?').get(p.fil, a.id) || feil(404, 'Fant ikke bildet.');
    db.prepare('DELETE FROM avvik_bilder WHERE fil = ?').run(b.fil);
    fs.rm(path.join(mediaMappe, path.basename(b.fil)), { force: true }, () => {});
    return { ok: true };
  });
  rute('GET', '/api/avvik-bilde/:fil', ({ meg, p, req, res }) => {
    const b = db.prepare('SELECT * FROM avvik_bilder WHERE fil = ?').get(p.fil) || feil(404, 'Fant ikke bildet.');
    if (!kanLeseAvvik(meg, db.prepare('SELECT * FROM avvik WHERE id = ?').get(b.avvik_id))) feil(404, 'Fant ikke bildet.');
    sendFil(req, res, path.join(mediaMappe, path.basename(b.fil)), b.mime, b.bytes);
    return null;
  });

  /* --- HMS-sjekkliste (under Prosjektledelse) --- */
  // Hver gruppe har sin egen liste med punkter (bare lærere endrer den). Elever og lærere gjør kontroller;
  // hele gruppa ser dem. Punkter som ikke er i orden, kan bli avvik med én gang.
  const HMS_STANDARD = ['Alle bruker riktig verneutstyr', 'Rømningsveier er frie og ryddige', 'Elektroverktøy og ledninger er kontrollert',
    'Førstehjelpsskrin og øyeskyll er på plass', 'Støvavsug og ventilasjon er i gang', 'Stiger og stillas er kontrollert'];
  const serGruppe = (meg, g) => erLaerer(meg) ? harKlasse(meg, g) : meg.klasse_id === g;
  const kontrollUt = (k, meg) => ({ id: k.id, gruppeId: k.gruppe_id, dato: k.dato, sted: k.sted, ok: k.ok, totalt: k.totalt, mangler: JSON.parse(k.mangler),
    kommentar: k.kommentar, av: k.av || '', avNavn: navnPaaBruker(k.av), avvik: db.prepare('SELECT id, kode FROM avvik WHERE kontroll_id = ?').all(k.id),
    kanSlette: erLaerer(meg) });
  const navnPaaBruker = (id) => id ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(id)?.navn || '') : '';
  rute('GET', '/api/hms', ({ meg }) => {
    const grupper = valgGrupper(meg);   // elever leser alle gruppene, men gjør kontroller bare i sin egen
    const G = grupper.map(g => g.id);
    const iG = G.length ? `gruppe_id IN (${G.map(() => '?').join(',')})` : '0';
    return { grupper, kanEndreListe: erLaerer(meg), minGruppe: gruppeValg(meg).minGruppe,
      punkter: db.prepare(`SELECT id, gruppe_id AS gruppeId, tekst, rekkefolge FROM hms_punkter WHERE ${iG} ORDER BY rekkefolge, opprettet`).all(...G),
      kontroller: db.prepare(`SELECT * FROM hms_kontroller WHERE ${iG} ORDER BY dato DESC, opprettet DESC`).all(...G).map(k => kontrollUt(k, meg)),
      steder: [...new Set(db.prepare(`SELECT sted FROM hms_kontroller WHERE ${iG} AND sted != ''`).all(...G).map(x => x.sted))].sort(),
      standard: HMS_STANDARD };
  });
  rute('POST', '/api/hms/punkter', async ({ req, meg }) => {
    krevLaerer(meg);
    const b = await lesJson(req);
    const g = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, g);
    const nye = (Array.isArray(b.tekster) ? b.tekster : [b.tekst]).map(x => tekst(x, 200)).filter(Boolean).slice(0, 50);
    if (!nye.length) feil(400, 'Skriv inn et punkt.');
    let n = db.prepare('SELECT COALESCE(MAX(rekkefolge), 0) AS n FROM hms_punkter WHERE gruppe_id = ?').get(g).n;
    transaksjon(db, () => nye.forEach(t => db.prepare('INSERT INTO hms_punkter (id, gruppe_id, tekst, rekkefolge, opprettet) VALUES (?, ?, ?, ?, ?)').run(A.nyId(), g, t, ++n, A.naa())));
    return { ok: true };
  });
  rute('PUT', '/api/hms/punkter/:id', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const pk = db.prepare('SELECT * FROM hms_punkter WHERE id = ?').get(p.id) || feil(404, 'Fant ikke punktet.'); krevKlasse(meg, pk.gruppe_id);
    const b = await lesJson(req);
    const t = b.tekst !== undefined ? tekst(b.tekst, 200) || feil(400, 'Punktet kan ikke være tomt.') : pk.tekst;
    const rk = b.rekkefolge !== undefined ? Math.round(Number(b.rekkefolge) || 0) : pk.rekkefolge;
    db.prepare('UPDATE hms_punkter SET tekst = ?, rekkefolge = ? WHERE id = ?').run(t, rk, pk.id);
    return { ok: true };
  });
  rute('DELETE', '/api/hms/punkter/:id', ({ meg, p }) => {
    krevLaerer(meg);
    const pk = db.prepare('SELECT * FROM hms_punkter WHERE id = ?').get(p.id) || feil(404, 'Fant ikke punktet.'); krevKlasse(meg, pk.gruppe_id);
    db.prepare('DELETE FROM hms_punkter WHERE id = ?').run(pk.id);
    return { ok: true };
  });
  // Lagre en kontroll. { gruppeId (lærer), dato, sted, iOrden: [punkt-id], kommentar, lagAvvik: bool }
  rute('POST', '/api/hms/kontroller', async ({ req, meg }) => {
    const b = await lesJson(req);
    let g;
    if (erLaerer(meg)) { g = finnGruppe(tekst(b.gruppeId, 40)); krevKlasse(meg, g); }
    else { if (!meg.klasse_id) feil(400, 'Du er ikke med i noen gruppe.'); g = meg.klasse_id; }
    const punkter = db.prepare('SELECT * FROM hms_punkter WHERE gruppe_id = ? ORDER BY rekkefolge, opprettet').all(g);
    if (!punkter.length) feil(400, 'Sjekklista for gruppa er tom. Læreren må legge inn punkter først.');
    const iOrden = new Set(Array.isArray(b.iOrden) ? b.iOrden : []);
    const mangler = punkter.filter(x => !iOrden.has(x.id)).map(x => x.tekst);
    const id = A.nyId(), t = A.naa(), dato = datoOk(b.dato) || t.slice(0, 10), sted = tekst(b.sted, 100);
    const laget = [];
    transaksjon(db, () => {
      db.prepare('INSERT INTO hms_kontroller (id, gruppe_id, dato, sted, ok, totalt, mangler, kommentar, av, opprettet) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, g, dato, sted, punkter.length - mangler.length, punkter.length, JSON.stringify(mangler), tekst(b.kommentar, 2000), meg.id, t);
      if (b.lagAvvik) for (const m of mangler) {
        const aid = A.nyId(), kode = nesteAvvikKode(dato);
        db.prepare(`INSERT INTO avvik (id, gruppe_id, kode, tittel, type, sted, alvor, dato, tid, meldt_av, beskrivelse, merkelapper, kontroll_id, opprettet, endret)
          VALUES (?, ?, ?, ?, 'HMS-avvik', ?, 'Middels', ?, '', ?, ?, ?, ?, ?, ?)`).run(aid, g, kode, 'Ikke i orden: ' + m, sted, dato, meg.id, 'Funnet ved HMS-kontroll.', JSON.stringify(['HMS-kontroll']), id, t, t);
        laget.push(kode);
      }
    });
    return { kontroll: kontrollUt(db.prepare('SELECT * FROM hms_kontroller WHERE id = ?').get(id), meg), avvik: laget };
  });
  rute('DELETE', '/api/hms/kontroller/:id', ({ meg, p }) => {
    krevLaerer(meg);
    const k = db.prepare('SELECT * FROM hms_kontroller WHERE id = ?').get(p.id);
    if (!k || !harKlasse(meg, k.gruppe_id)) feil(404, 'Fant ikke kontrollen.');
    db.prepare('UPDATE avvik SET kontroll_id = NULL WHERE kontroll_id = ?').run(k.id);   // avvikene blir liggende
    db.prepare('DELETE FROM hms_kontroller WHERE id = ?').run(k.id);
    return { ok: true };
  });

  /* --- Oversikt (forsiden): alt hentes i én forespørsel, så forsiden blir rask også via Funnel --- */
  const isoUke = (iso) => { const d = new Date(iso + 'T12:00:00Z'); const dag = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - dag); const aar = d.getUTCFullYear(); return aar + '-' + Math.ceil(((d - Date.UTC(aar, 0, 1)) / 86400000 + 1) / 7); };
  const iDag = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const dagerTil = (iso) => Math.round((new Date(iso + 'T12:00:00Z') - new Date(iDag() + 'T12:00:00Z')) / 86400000);
  rute('GET', '/api/forside', ({ meg, url }) => {
    const idag = iDag();
    const fristListe = (liste) => liste.filter(f => f.dato && dagerTil(f.dato) <= 21).sort((a, b) => a.dato.localeCompare(b.dato)).slice(0, 8);
    const radSone = (r, v) => r.sone || v.sone;
    if (!erLaerer(meg)) {
      const g = meg.klasse_id;
      const prosjekter = g ? db.prepare("SELECT * FROM prosjekter WHERE gruppe_id = ?").all(g) : [];
      const pNavn = Object.fromEntries(prosjekter.map(p => [p.id, p.navn]));
      const oppgaver = prosjekter.length ? db.prepare(`SELECT * FROM oppgaver WHERE ansvarlig = ? AND kolonne != 'ferdig' AND prosjekt_id IN (${prosjekter.map(() => '?').join(',')}) ORDER BY CASE WHEN frist = '' THEN 1 ELSE 0 END, frist`).all(meg.id, ...prosjekter.map(p => p.id)) : [];
      const vurderinger = db.prepare('SELECT * FROM risiko ORDER BY dato DESC').all().filter(rv => serRisiko(meg, rv));
      const avvik = g ? db.prepare("SELECT * FROM avvik WHERE gruppe_id = ? AND status != 'Lukket' ORDER BY dato DESC").all(g) : [];
      const logger = db.prepare('SELECT levert, tilbakemelding, dato FROM logger WHERE elev_id = ?').all(meg.id);
      const siste = logger.filter(l => l.tilbakemelding).map(l => ({ ...JSON.parse(l.tilbakemelding), loggDato: l.dato })).sort((a, b) => (b.dato || '').localeCompare(a.dato || ''))[0] || null;
      return { rolle: 'elev', gruppe: g ? db.prepare('SELECT navn FROM klasser WHERE id = ?').get(g)?.navn : '',
        oppgaver: oppgaver.map(o => ({ id: o.id, tittel: o.tittel, prosjekt: pNavn[o.prosjekt_id] || '', kolonne: o.kolonne, fremdrift: o.fremdrift, frist: o.frist })),
        vurderinger: vurderinger.slice(0, 6).map(rv => ({ id: rv.id, tittel: rv.tittel, status: rv.status, kommentar: rv.kommentar, maks: Math.max(0, ...JSON.parse(rv.rader).map(x => (+x.s || 0) * (+x.k || 0))) })),
        avvik: { apne: avvik.length, hoy: avvik.filter(a => a.alvor === 'Høy').length, mine: avvik.filter(a => a.ansvarlig === meg.id).map(a => ({ id: a.id, kode: a.kode, tittel: a.tittel, frist: a.frist, status: a.status })) },
        loggbok: { antall: logger.length, levert: logger.filter(l => l.levert).length, sisteTilbakemelding: siste } };
    }
    // lærer: gruppene hun har tilgang til, eller én valgt
    let grupper = db.prepare("SELECT id, navn FROM klasser WHERE type = 'gruppe' ORDER BY navn COLLATE NOCASE").all().filter(k => harKlasse(meg, k.id));
    const mineGrupper = grupper;
    const valgt = url.searchParams.get('gruppe');
    if (valgt && grupper.some(g => g.id === valgt)) grupper = grupper.filter(g => g.id === valgt);
    const G = grupper.map(g => g.id);
    const iG = (kol) => G.length ? `${kol} IN (${G.map(() => '?').join(',')})` : '0';
    const elever = db.prepare(`SELECT status FROM brukere WHERE rolle = 'elev' AND arkivert = 0 AND ${iG('klasse_id')}`).all(...G);
    const prosjekter = db.prepare(`SELECT * FROM prosjekter WHERE ${iG('gruppe_id')}`).all(...G);
    const aktive = prosjekter.filter(p => p.status !== 'Ferdig');
    const pIder = prosjekter.map(p => p.id);
    const oppgaver = pIder.length ? db.prepare(`SELECT * FROM oppgaver WHERE prosjekt_id IN (${pIder.map(() => '?').join(',')})`).all(...pIder) : [];
    const pNavn = Object.fromEntries(prosjekter.map(p => [p.id, p.navn]));
    const avvik = db.prepare(`SELECT * FROM avvik WHERE ${iG('gruppe_id')}`).all(...G);
    const apneAvvik = avvik.filter(a => a.status !== 'Lukket');
    const vurderinger = db.prepare(`SELECT * FROM risiko WHERE ${iG('gruppe_id')} ORDER BY dato DESC, opprettet DESC`).all(...G);
    const tiltak = vurderinger.flatMap(v => JSON.parse(v.rader).filter(r => (r.tiltak || '').trim()).map(r => ({ r, v })));
    const apneTiltak = tiltak.filter(x => !x.r.utfort);
    const perSone = {}; apneTiltak.forEach(x => { const sn = radSone(x.r, x.v); perSone[sn] = (perSone[sn] || 0) + 1; });
    const utenTb = db.prepare(`SELECT COUNT(*) AS n FROM logger l JOIN brukere b ON b.id = l.elev_id WHERE l.levert IS NOT NULL AND l.tilbakemelding IS NULL AND b.arkivert = 0 AND ${iG('b.klasse_id')}`).get(...G).n;
    // avvik per uke de siste 8 ukene
    const uker = []; for (let i = 7; i >= 0; i--) { const d = new Date(idag + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - i * 7); uker.push(isoUke(d.toISOString().slice(0, 10))); }
    const avvikUke = uker.map(u => avvik.filter(a => a.dato && isoUke(a.dato) === u).length);
    const kontroller = db.prepare(`SELECT dato FROM hms_kontroller WHERE ${iG('gruppe_id')}`).all(...G);
    const kontrollUke = uker.map(u => kontroller.filter(k => isoUke(k.dato) === u).length);
    const navn = (id) => id ? (db.prepare('SELECT navn FROM brukere WHERE id = ?').get(id)?.navn || '') : '';
    return { rolle: 'laerer', mineGrupper, valgt: valgt && grupper.length === 1 ? valgt : '',
      tall: { elever: elever.filter(e => e.status !== 'venter').length, venter: elever.filter(e => e.status === 'venter').length, grupper: grupper.length,
        aktive: aktive.length, forsinket: aktive.filter(p => p.frist && p.frist < idag).length,
        avvik: apneAvvik.length, avvikHoy: apneAvvik.filter(a => a.alvor === 'Høy').length,
        tiltak: tiltak.length, apneTiltak: apneTiltak.length },
      venterPaa: { elever: elever.filter(e => e.status === 'venter').length, logger: utenTb, risiko: vurderinger.filter(v => v.status === 'Levert').length,
        avvik: apneAvvik.filter(a => a.ansvarlig === meg.id).length },
      perSone,
      frister: fristListe([
        ...aktive.map(p => ({ dato: p.frist, t: p.navn, type: 'Prosjekt', side: 'prosjekter' })),
        ...oppgaver.filter(o => o.kolonne !== 'ferdig').map(o => ({ dato: o.frist, t: o.tittel + (pNavn[o.prosjekt_id] ? ' · ' + pNavn[o.prosjekt_id] : ''), type: 'Oppgave', side: 'oppgavetavle' })),
        ...apneAvvik.map(a => ({ dato: a.frist, t: 'Avvik: ' + a.tittel, type: 'Avvik', side: 'avvik' }))]),
      vurderinger: vurderinger.slice(0, 5).map(v => ({ id: v.id, tittel: v.tittel, status: v.status, sone: v.sone, hele: !!v.hele_gruppa,
        med: v.hele_gruppa ? 'Hele gruppa' : medListe(v.id).map(x => x.navn).join(', ') || navn(v.eier_id),
        maks: Math.max(0, ...JSON.parse(v.rader).map(x => (+x.s || 0) * (+x.k || 0))) })),
      avvikUker: { uker: uker.map(u => +u.split('-')[1]), antall: avvikUke, kontroller: kontrollUke } };
  });

  /* --- elever (lærer) --- */
  rute('GET', '/api/elever', ({ meg, url }) => {
    krevLaerer(meg);
    const klasse = url.searchParams.get('klasse'), status = url.searchParams.get('status');
    const tidligere = url.searchParams.get('tidligere');   // '1' = bare tidligere elever, 'med' = alle (bare admin)
    let sql = "SELECT * FROM brukere WHERE rolle = 'elev'"; const arg = [];
    if (tidligere && meg.rolle !== 'admin') feil(403, 'Bare for administrator.');
    sql += tidligere === '1' ? ' AND arkivert = 1' : tidligere === 'med' ? '' : ' AND arkivert = 0';
    if (klasse) {
      krevKlasse(meg, klasse);
      const erKlasse = db.prepare('SELECT type FROM klasser WHERE id = ?').get(klasse)?.type === 'klasse';
      sql += erKlasse ? ' AND stamklasse_id = ?' : ' AND klasse_id = ?'; arg.push(klasse);
    }
    else { const mine = mineKlasser(meg); if (mine) { sql += ` AND klasse_id IN (${mine.map(() => '?').join(',') || "''"})`; arg.push(...mine); } }
    if (status) { sql += ' AND status = ?'; arg.push(status); }
    return db.prepare(sql + " ORDER BY CASE WHEN navn GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(navn AS INTEGER), navn COLLATE NOCASE").all(...arg).map(brukerUt);
  });

  const hentElev = (id) => db.prepare("SELECT * FROM brukere WHERE id = ? AND rolle = 'elev'").get(id) || feil(404, 'Fant ikke eleven.');

  rute('POST', '/api/elever/:id/godkjenn', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const e = hentElev(p.id); krevElevTilgang(meg, e);
    const b = await lesJson(req);
    const klasseId = b.klasseId ? finnGruppe(b.klasseId) : e.klasse_id;
    krevKlasse(meg, klasseId);
    const stamklasse = b.stamklasseId !== undefined ? finnStamklasse(b.stamklasseId) : e.stamklasse_id;
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || e.navn : e.navn;
    db.prepare("UPDATE brukere SET status = 'aktiv', klasse_id = ?, stamklasse_id = ?, navn = ?, godkjent_av = ?, godkjent = ? WHERE id = ?").run(klasseId, stamklasse, navn, meg.id, A.naa(), e.id);
    return brukerUt(hentElev(e.id));
  });

  rute('POST', '/api/elever/:id/avvis', ({ meg, p }) => {
    krevLaerer(meg);
    const e = hentElev(p.id); krevElevTilgang(meg, e);
    if (e.status !== 'venter') feil(400, 'Bare kontoer som venter på godkjenning kan avvises. Bruk «Steng» for andre.');
    slettElevbilde(e.id);
    db.prepare('DELETE FROM brukere WHERE id = ?').run(e.id);
    return { ok: true };
  });

  rute('PATCH', '/api/elever/:id', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const e = hentElev(p.id); krevElevTilgang(meg, e);
    const b = await lesJson(req);
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || feil(400, 'Eleven må ha et navn.') : e.navn;
    let epost = e.epost;
    if (b.epost !== undefined) {
      epost = tekst(b.epost, 200).toLowerCase();
      if (!epostOk(epost)) feil(400, 'Skriv en gyldig e-postadresse.');
      if (db.prepare('SELECT 1 FROM brukere WHERE epost = ? AND id != ?').get(epost, e.id)) feil(409, 'Det finnes allerede en konto med denne e-postadressen.');
    }
    const klasseId = b.klasseId !== undefined ? finnGruppe(b.klasseId) : e.klasse_id;
    krevKlasse(meg, klasseId);
    const stamklasse = b.stamklasseId !== undefined ? finnStamklasse(b.stamklasseId) : e.stamklasse_id;
    let status = e.status;
    if (b.status !== undefined) {
      if (!['aktiv', 'stengt'].includes(b.status)) feil(400, 'Ugyldig status.');
      if (e.status === 'venter') feil(400, 'Godkjenn eller avvis kontoen først.');
      status = b.status;
    }
    db.prepare('UPDATE brukere SET navn = ?, epost = ?, klasse_id = ?, stamklasse_id = ?, status = ? WHERE id = ?').run(navn, epost, klasseId, stamklasse, status, e.id);
    if (e.klasse_id && e.klasse_id !== klasseId) { fjernAnsvar(e.id, e.klasse_id); forlatRisiko(e.id, e.klasse_id); }   // flyttet: ansvar og risikovurderinger i den gamle gruppa slippes
    if (status === 'stengt') A.slettAlleOkter(db, e.id);
    return brukerUt(hentElev(e.id));
  });

  rute('POST', '/api/elever/:id/nullstill-passord', ({ meg, p }) => {
    krevLaerer(meg);
    const e = hentElev(p.id); krevElevTilgang(meg, e);
    const nytt = A.midlertidigPassord();
    db.prepare('UPDATE brukere SET passord = ?, bytt_passord = 1 WHERE id = ?').run(A.hashPassord(nytt), e.id);
    A.slettAlleOkter(db, e.id);
    return { ok: true, midlertidigPassord: nytt, melding: 'Gi eleven dette passordet. Eleven må velge et nytt ved neste innlogging.' };
  });

  /* --- sletting av elever og elevinnhold (bare admin) --- */
  // Hva eleven har lagt inn – vises før admin velger hva som skal slettes.
  rute('GET', '/api/admin/elever/:id/innhold', ({ meg, p }) => {
    krevAdmin(meg);
    const e = hentElev(p.id);
    const media = db.prepare('SELECT type, COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM media WHERE eier_id = ? GROUP BY type').all(e.id);
    return {
      elev: brukerUt(e),
      logger: db.prepare('SELECT COUNT(*) AS n FROM logger WHERE elev_id = ?').get(e.id).n,
      leverte: db.prepare('SELECT COUNT(*) AS n FROM logger WHERE elev_id = ? AND levert IS NOT NULL').get(e.id).n,
      bilder: media.find(m => m.type === 'bilde')?.n || 0, videoer: media.find(m => m.type === 'video')?.n || 0,
      bytes: media.reduce((s, m) => s + m.b, 0),
      elevbilde: !!db.prepare('SELECT 1 FROM elevbilder WHERE elev_id = ?').get(e.id),
      risiko: db.prepare('SELECT COUNT(*) AS n FROM risiko WHERE eier_id = ?').get(e.id).n,
      avvik: db.prepare('SELECT COUNT(*) AS n FROM avvik WHERE meldt_av = ?').get(e.id).n,
      risikoFelles: db.prepare('SELECT COUNT(*) AS n FROM risiko WHERE eier_id = ? AND id IN (SELECT risiko_id FROM risiko_med WHERE elev_id != ?)').get(e.id, e.id).n
    };
  });
  function slettMediaFiler(filer) {
    for (const f of filer) { db.prepare('DELETE FROM media WHERE fil = ?').run(f); fs.rm(path.join(mediaMappe, path.basename(f)), { force: true }, () => {}); }
  }
  // Admin velger hva som slettes: { konto, logger, elevbilde }
  rute('POST', '/api/admin/elever/:id/slett', async ({ req, meg, p }) => {
    krevAdmin(meg);
    const e = hentElev(p.id);
    const b = await lesJson(req);
    const slettet = [];
    transaksjon(db, () => {
      if (b.logger) {
        const filer = db.prepare('SELECT fil FROM media WHERE eier_id = ?').all(e.id).map(r => r.fil);
        db.prepare('DELETE FROM logger WHERE elev_id = ?').run(e.id);
        slettMediaFiler(filer);                       // fjernes også fra utstillinger
        slettet.push('logger');
      }
      if (b.elevbilde && slettElevbilde(e.id)) slettet.push('elevbilde');
      if (b.avvik) {
        for (const a of db.prepare('SELECT id FROM avvik WHERE meldt_av = ?').all(e.id)) { slettAvvikFiler(a.id); db.prepare('DELETE FROM avvik WHERE id = ?').run(a.id); }
        slettet.push('avvik');
      }
      if (b.risiko) {
        // vurderinger eleven laget: slettes, men felles vurderinger beholdes for de andre som er med
        for (const rv of db.prepare('SELECT id FROM risiko WHERE eier_id = ?').all(e.id)) {
          const andre = db.prepare('SELECT COUNT(*) AS n FROM risiko_med WHERE risiko_id = ? AND elev_id != ?').get(rv.id, e.id).n;
          if (andre) db.prepare('UPDATE risiko SET eier_id = NULL WHERE id = ?').run(rv.id);
          else { db.prepare('UPDATE oppgaver SET risiko_id = NULL WHERE risiko_id = ?').run(rv.id); db.prepare('DELETE FROM risiko WHERE id = ?').run(rv.id); }
        }
        if (e.klasse_id) forlatRisiko(e.id, e.klasse_id);
        db.prepare('DELETE FROM risiko_med WHERE elev_id = ?').run(e.id);
        slettet.push('risiko');
      }
      if (b.konto) {
        const igjen = db.prepare('SELECT COUNT(*) AS n FROM logger WHERE elev_id = ?').get(e.id).n
          + db.prepare('SELECT COUNT(*) AS n FROM media WHERE eier_id = ?').get(e.id).n
          + db.prepare('SELECT COUNT(*) AS n FROM elevbilder WHERE elev_id = ?').get(e.id).n
          + db.prepare('SELECT COUNT(*) AS n FROM risiko WHERE eier_id = ?').get(e.id).n
          + db.prepare('SELECT COUNT(*) AS n FROM avvik WHERE meldt_av = ?').get(e.id).n;
        A.slettAlleOkter(db, e.id);
        if (e.klasse_id) forlatRisiko(e.id, e.klasse_id);
        db.prepare('DELETE FROM risiko_med WHERE elev_id = ?').run(e.id);
        db.prepare('DELETE FROM regler WHERE a = ? OR b = ?').run(e.id, e.id);
        fjernAnsvar(e.id);
        if (!igjen) { db.prepare('DELETE FROM brukere WHERE id = ?').run(e.id); slettet.push('konto'); }
        else {
          // kontoen slettes, men innholdet som er tatt vare på, står fortsatt med navnet
          db.prepare("UPDATE brukere SET arkivert = 1, arkivert_tid = ?, status = 'stengt', epost = ?, passord = ?, utst_standard = 0 WHERE id = ?")
            .run(A.naa(), `tidligere-${e.id}@vektra.lokal`, A.hashPassord(crypto.randomBytes(24).toString('hex')), e.id);
          slettet.push('konto-tidligere');
        }
      }
    });
    return { ok: true, slettet };
  });
  // Slett én logg (med bildene og videoene i den)
  rute('DELETE', '/api/admin/logger/:id', ({ meg, p }) => {
    krevAdmin(meg);
    const l = db.prepare('SELECT * FROM logger WHERE id = ?').get(p.id) || feil(404, 'Fant ikke loggen.');
    db.prepare('DELETE FROM logger WHERE id = ?').run(l.id);
    ryddMedia(JSON.parse(l.data).media, '{"media":[]}');
    return { ok: true };
  });
  // Slett ett bilde eller én video fra en logg
  rute('DELETE', '/api/admin/media/:fil', ({ meg, p }) => {
    krevAdmin(meg);
    const m = db.prepare('SELECT * FROM media WHERE fil = ?').get(p.fil) || feil(404, 'Fant ikke filen.');
    for (const l of db.prepare('SELECT id, data FROM logger WHERE elev_id = ?').all(m.eier_id)) {
      const d = JSON.parse(l.data);
      if ((d.media || []).some(x => x.fil === m.fil)) { d.media = d.media.filter(x => x.fil !== m.fil); db.prepare('UPDATE logger SET data = ? WHERE id = ?').run(JSON.stringify(d), l.id); }
    }
    slettMediaFiler([m.fil]);
    return { ok: true };
  });

  /* --- lærere (admin) --- */
  rute('GET', '/api/laerere', ({ meg }) => {
    krevAdmin(meg);
    return db.prepare("SELECT * FROM brukere WHERE rolle IN ('admin','laerer') ORDER BY CASE WHEN navn GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(navn AS INTEGER), navn COLLATE NOCASE").all()
      .map(b => ({ ...brukerUt(b), klasser: b.rolle === 'admin' ? null : db.prepare('SELECT klasse_id FROM laerer_klasser WHERE laerer_id = ?').all(b.id).map(r => r.klasse_id) }));
  });

  // Admin velger hvilke klasser en lærer har tilgang til
  rute('PUT', '/api/laerere/:id/klasser', async ({ req, meg, p }) => {
    krevAdmin(meg);
    const l = db.prepare("SELECT * FROM brukere WHERE id = ? AND rolle = 'laerer'").get(p.id) || feil(404, 'Fant ikke læreren.');
    const b = await lesJson(req);
    const klasser = [...new Set((Array.isArray(b.klasser) ? b.klasser : []).filter(k => typeof k === 'string' && db.prepare('SELECT 1 FROM klasser WHERE id = ?').get(k)))];
    transaksjon(db, () => {
      db.prepare('DELETE FROM laerer_klasser WHERE laerer_id = ?').run(l.id);
      const inn = db.prepare('INSERT INTO laerer_klasser (laerer_id, klasse_id) VALUES (?, ?)');
      klasser.forEach(k => inn.run(l.id, k));
      // grupper læreren ikke lenger har tilgang til: ansvaret der blir tomt
      for (const g of db.prepare('SELECT DISTINCT gruppe_id FROM prosjekter').all().map(x => x.gruppe_id)) if (!klasser.includes(g)) fjernAnsvar(l.id, g);
    });
    return { ok: true, klasser };
  });

  rute('POST', '/api/laerere', async ({ req, meg }) => {
    krevAdmin(meg);
    const b = await lesJson(req);
    const navn = tekst(b.navn, 60), epost = tekst(b.epost, 200).toLowerCase();
    if (!navn) feil(400, 'Skriv navnet til læreren.');
    if (!epostOk(epost)) feil(400, 'Skriv en gyldig e-postadresse.');
    if (db.prepare('SELECT 1 FROM brukere WHERE epost = ?').get(epost)) feil(409, 'Det finnes allerede en konto med denne e-postadressen.');
    const passord = A.midlertidigPassord();
    const id = A.nyId();
    db.prepare("INSERT INTO brukere (id, rolle, navn, epost, passord, status, bytt_passord, opprettet) VALUES (?, 'laerer', ?, ?, ?, 'aktiv', 1, ?)")
      .run(id, navn, epost, A.hashPassord(passord), A.naa());
    return { bruker: brukerUt(db.prepare('SELECT * FROM brukere WHERE id = ?').get(id)), midlertidigPassord: passord };
  });

  // Slett en lærerkonto. Klasser, elever, tilbakemeldinger og utstillinger blir liggende.
  rute('DELETE', '/api/laerere/:id', ({ meg, p }) => {
    krevAdmin(meg);
    const l = db.prepare("SELECT * FROM brukere WHERE id = ? AND rolle = 'laerer'").get(p.id) || feil(404, 'Fant ikke læreren.');
    A.slettAlleOkter(db, l.id);
    fjernAnsvar(l.id);
    db.prepare('DELETE FROM brukere WHERE id = ?').run(l.id);   // tilgang til klasser og økter slettes automatisk
    return { ok: true };
  });

  rute('PATCH', '/api/laerere/:id', async ({ req, meg, p }) => {
    krevAdmin(meg);
    const l = db.prepare("SELECT * FROM brukere WHERE id = ? AND rolle = 'laerer'").get(p.id) || feil(404, 'Fant ikke læreren.');
    const b = await lesJson(req);
    const navn = b.navn !== undefined ? tekst(b.navn, 60) || l.navn : l.navn;
    const status = b.status === 'stengt' || b.status === 'aktiv' ? b.status : l.status;
    db.prepare('UPDATE brukere SET navn = ?, status = ? WHERE id = ?').run(navn, status, l.id);
    if (status === 'stengt') A.slettAlleOkter(db, l.id);
    return brukerUt(db.prepare('SELECT * FROM brukere WHERE id = ?').get(l.id));
  });

  /* --- loggbok --- */
  // Elev: egne logger. Lærer: bare leverte logger, for én elev eller én klasse.
  rute('GET', '/api/logger', ({ meg, url }) => {
    if (meg.rolle === 'elev') {
      return db.prepare('SELECT * FROM logger WHERE elev_id = ? ORDER BY dato DESC, opprettet DESC').all(meg.id).map(l => loggUt(l));
    }
    krevLaerer(meg);
    const elev = url.searchParams.get('elev'), klasse = url.searchParams.get('klasse');
    if (!elev && !klasse) feil(400, 'Velg elev eller klasse.');
    let sql = `SELECT l.*, b.navn AS elev_navn FROM logger l JOIN brukere b ON b.id = l.elev_id WHERE l.levert IS NOT NULL`; const arg = [];
    if (elev) { krevElevTilgang(meg, hentElev(elev)); sql += ' AND l.elev_id = ?'; arg.push(elev); }
    if (klasse) { krevKlasse(meg, klasse); sql += ' AND b.klasse_id = ?'; arg.push(klasse); }
    return db.prepare(sql + ' ORDER BY l.dato DESC, l.opprettet DESC').all(...arg).map(l => loggUt(l, true));
  });

  // Lærerens oversikt: status per elev i en klasse
  rute('GET', '/api/oversikt/:klasse', ({ meg, p }) => {
    krevKlasse(meg, p.klasse);
    return db.prepare(`SELECT b.id, b.navn, b.status,
        COUNT(l.id) AS levert, MAX(l.dato) AS siste, ROUND(AVG(json_extract(l.data, '$.vurdering')), 1) AS snitt,
        SUM(CASE WHEN l.id IS NOT NULL AND l.tilbakemelding IS NULL THEN 1 ELSE 0 END) AS utenTilbakemelding
      FROM brukere b LEFT JOIN logger l ON l.elev_id = b.id AND l.levert IS NOT NULL
      WHERE b.rolle = 'elev' AND b.klasse_id = ? AND b.status != 'venter' AND b.arkivert = 0
      GROUP BY b.id ORDER BY CASE WHEN b.navn GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(b.navn AS INTEGER), b.navn COLLATE NOCASE`).all(p.klasse).map(r => ({ ...r, bilde: bildeUrl(r.id) }));
  });

  rute('POST', '/api/logger', async ({ req, meg }) => {
    krevElev(meg);
    const r = rensLogg(await lesJson(req), meg.id);
    const id = A.nyId(), t = A.naa();
    db.prepare('INSERT INTO logger (id, elev_id, klasse_id, dato, status, data, opprettet, endret) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, meg.id, meg.klasse_id, r.dato, r.status, r.json, t, t);
    return loggUt(db.prepare('SELECT * FROM logger WHERE id = ?').get(id));
  });

  const egenLogg = (meg, id) => {
    const l = db.prepare('SELECT * FROM logger WHERE id = ?').get(id);
    if (!l || l.elev_id !== meg.id) feil(404, 'Fant ikke loggen.');
    return l;
  };

  rute('PUT', '/api/logger/:id', async ({ req, meg, p }) => {
    krevElev(meg);
    const l = egenLogg(meg, p.id);
    if (l.levert) feil(409, 'Loggen er levert og kan ikke endres. Skriv en ny logg i stedet.');
    const r = rensLogg(await lesJson(req), meg.id);
    db.prepare('UPDATE logger SET dato = ?, status = ?, data = ?, endret = ? WHERE id = ?').run(r.dato, r.status, r.json, A.naa(), l.id);
    ryddMedia(JSON.parse(l.data).media, r.json);
    return loggUt(db.prepare('SELECT * FROM logger WHERE id = ?').get(l.id));
  });

  rute('DELETE', '/api/logger/:id', ({ meg, p }) => {
    krevElev(meg);
    const l = egenLogg(meg, p.id);
    if (l.levert) feil(409, 'Loggen er levert og kan ikke slettes.');
    db.prepare('DELETE FROM logger WHERE id = ?').run(l.id);
    ryddMedia(JSON.parse(l.data).media, '{"media":[]}');
    return { ok: true };
  });

  // Lever: alle ferdige logger som ikke er levert (eller bare de som er valgt)
  rute('POST', '/api/logger/lever', async ({ req, meg }) => {
    krevElev(meg);
    const b = await lesJson(req);
    const valgte = Array.isArray(b.ider) ? new Set(b.ider) : null;
    const t = A.naa();
    const n = transaksjon(db, () => {
      const kandidater = db.prepare("SELECT id FROM logger WHERE elev_id = ? AND status = 'ferdig' AND levert IS NULL").all(meg.id)
        .filter(l => !valgte || valgte.has(l.id));
      const upd = db.prepare('UPDATE logger SET levert = ? WHERE id = ?');
      kandidater.forEach(l => upd.run(t, l.id));
      return kandidater.length;
    });
    return { ok: true, levert: n, melding: n ? `${n} ${n === 1 ? 'logg er levert' : 'logger er levert'} til læreren.` : 'Ingen ferdige logger å levere.' };
  });

  rute('PUT', '/api/logger/:id/tilbakemelding', async ({ req, meg, p }) => {
    krevLaerer(meg);
    const l = db.prepare('SELECT * FROM logger WHERE id = ?').get(p.id);
    if (!l || !l.levert) feil(404, 'Fant ikke loggen.');
    krevElevTilgang(meg, hentElev(l.elev_id));
    const b = await lesJson(req);
    const t = tekst(b.tekst, 3000);
    const tb = t ? JSON.stringify({ tekst: t, av: meg.id, avNavn: meg.navn, dato: new Date().toISOString().slice(0, 10) }) : null;
    db.prepare('UPDATE logger SET tilbakemelding = ? WHERE id = ?').run(tb, l.id);
    return loggUt(db.prepare('SELECT l.*, b.navn AS elev_navn FROM logger l JOIN brukere b ON b.id = l.elev_id WHERE l.id = ?').get(l.id), true);
  });

  /* --- elevbilder --- */
  const BILDETYPER = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  function slettElevbilde(elevId) {
    const r = db.prepare('SELECT fil FROM elevbilder WHERE elev_id = ?').get(elevId);
    if (!r) return false;
    db.prepare('DELETE FROM elevbilder WHERE elev_id = ?').run(elevId);
    fs.rm(path.join(mediaMappe, path.basename(r.fil)), { force: true }, () => {});
    return true;
  }
  // Læreren laster opp bilde av eleven. Krever at læreren bekrefter samtykke (X-Samtykke: ja).
  rute('POST', '/api/elever/:id/bilde', ({ req, meg, p }) => new Promise((ok, nei) => {
    if (!erLaerer(meg)) return nei(new Feil(403, 'Bare for lærere.'));
    const e = db.prepare("SELECT id, klasse_id FROM brukere WHERE id = ? AND rolle = 'elev'").get(p.id);
    if (!e) return nei(new Feil(404, 'Fant ikke eleven.'));
    if (!harKlasse(meg, e.klasse_id)) return nei(new Feil(403, 'Du har ikke tilgang til denne klassen.'));
    if (req.headers['x-samtykke'] !== 'ja') return nei(new Feil(400, 'Bekreft at eleven har samtykket før du laster opp bildet.'));
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const ext = BILDETYPER[mime];
    if (!ext) return nei(new Feil(415, 'Bruk et bilde i JPG, PNG eller WEBP.'));
    const maks = 5e6;
    if (Number(req.headers['content-length'] || 0) > maks) return nei(new Feil(413, 'Bildet er for stort (maks 5 MB).'));
    const fil = `elev-${crypto.randomBytes(12).toString('base64url')}.${ext}`;
    const sti = path.join(mediaMappe, fil);
    const ut = fs.createWriteStream(sti, { flags: 'wx' });
    let str = 0, avbrutt = false;
    const avbryt = (f) => { if (avbrutt) return; avbrutt = true; ut.destroy(); fs.rm(sti, { force: true }, () => {}); req.resume(); nei(f); };
    req.on('data', b => { str += b.length; if (str > maks) avbryt(new Feil(413, 'Bildet er for stort (maks 5 MB).')); });
    req.on('error', () => avbryt(new Feil(400, 'Opplastingen ble avbrutt.')));
    req.pipe(ut);
    ut.on('error', () => avbryt(new Feil(500, 'Kunne ikke lagre bildet.')));
    ut.on('finish', () => {
      if (avbrutt) return;
      if (!str) return avbryt(new Feil(400, 'Bildet er tomt.'));
      slettElevbilde(e.id);
      db.prepare('INSERT INTO elevbilder (elev_id, fil, mime, bytes, samtykke_av, samtykke_tid) VALUES (?, ?, ?, ?, ?, ?)').run(e.id, fil, mime, str, meg.id, A.naa());
      ok({ ok: true, bilde: bildeUrl(e.id) });
    });
  }));
  rute('DELETE', '/api/elever/:id/bilde', ({ meg, p }) => { krevElevTilgang(meg, hentElev(p.id)); return { ok: true, slettet: slettElevbilde(p.id) }; });
  // Eleven kan selv fjerne bildet (trekke samtykket)
  rute('DELETE', '/api/meg/bilde', ({ meg }) => { krevElev(meg); return { ok: true, slettet: slettElevbilde(meg.id) }; });
  // Bare lærere og eleven selv får se bildet
  rute('GET', '/api/elevbilde/:id', ({ meg, p, req, res }) => {
    if (meg.id !== p.id) {
      const e = db.prepare("SELECT klasse_id, stamklasse_id FROM brukere WHERE id = ? AND rolle = 'elev'").get(p.id);
      if (!erLaerer(meg) || !e || !(harKlasse(meg, e.klasse_id) || (e.stamklasse_id && harKlasse(meg, e.stamklasse_id)))) feil(404, 'Fant ikke bildet.');
    }
    const r = db.prepare('SELECT * FROM elevbilder WHERE elev_id = ?').get(p.id) || feil(404, 'Fant ikke bildet.');
    sendFil(req, res, path.join(mediaMappe, path.basename(r.fil)), r.mime, r.bytes);
    return null;
  });

  /* --- media --- */
  function ryddMedia(gamle, nyJson) {
    const nye = new Set((JSON.parse(nyJson).media || []).map(m => m.fil));
    for (const m of gamle || []) if (!nye.has(m.fil)) {
      const brukt = db.prepare("SELECT 1 FROM logger, json_each(logger.data, '$.media') j WHERE json_extract(j.value, '$.fil') = ?").get(m.fil);
      if (!brukt) slettMedia(m.fil);
    }
  }
  function slettMedia(fil) {
    db.prepare('DELETE FROM media WHERE fil = ?').run(fil);
    fs.rm(path.join(mediaMappe, path.basename(fil)), { force: true }, () => {});
  }

  rute('POST', '/api/media', ({ req, meg }) => new Promise((ok, nei) => {
    if (meg.rolle !== 'elev') return nei(new Feil(403, 'Bare elever kan laste opp til loggboka.'));
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const regel = MEDIA[mime];
    if (!regel) return nei(new Feil(415, 'Filtypen er ikke støttet. Bruk JPG, PNG, WEBP, MP4, WEBM eller MOV.'));
    const lengde = Number(req.headers['content-length'] || 0);
    if (lengde > regel.maks) return nei(new Feil(413, regel.type === 'video' ? 'Videoen er for stor (maks 600 MB).' : 'Bildet er for stort (maks 15 MB).'));
    const fil = `${crypto.randomBytes(12).toString('base64url')}.${regel.ext}`;
    const sti = path.join(mediaMappe, fil);
    const ut = fs.createWriteStream(sti, { flags: 'wx' });
    let str = 0, avbrutt = false;
    const avbryt = (f) => { if (avbrutt) return; avbrutt = true; ut.destroy(); fs.rm(sti, { force: true }, () => {}); req.resume(); nei(f); };
    req.on('data', b => { str += b.length; if (str > regel.maks) avbryt(new Feil(413, 'Filen er for stor.')); });
    req.on('error', () => avbryt(new Feil(400, 'Opplastingen ble avbrutt.')));
    req.pipe(ut);
    ut.on('error', () => avbryt(new Feil(500, 'Kunne ikke lagre filen.')));
    ut.on('finish', () => {
      if (avbrutt) return;
      if (!str) return avbryt(new Feil(400, 'Filen er tom.'));
      const std = db.prepare('SELECT utst_standard FROM brukere WHERE id = ?').get(meg.id)?.utst_standard ? 1 : 0;
      db.prepare('INSERT INTO media (fil, eier_id, type, mime, bytes, opprettet, utstilling, utstilling_av, utstilling_tid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(fil, meg.id, regel.type, mime, str, A.naa(), std, std ? meg.id : null, std ? A.naa() : null);
      ok({ fil, type: regel.type, bytes: str, utstilling: !!std });
    });
  }));

  // Eleven gir (eller trekker) lov til at et bilde/en video kan brukes i utstilling – også etter levering
  rute('PUT', '/api/media/:fil/utstilling', async ({ req, meg, p }) => {
    krevElev(meg);
    const m = db.prepare('SELECT * FROM media WHERE fil = ?').get(p.fil);
    if (!m || m.eier_id !== meg.id) feil(404, 'Fant ikke filen.');
    const b = await lesJson(req);
    if (b.verdi) { if (!m.utstilling) db.prepare('UPDATE media SET utstilling = 1, utstilling_av = ?, utstilling_tid = ? WHERE fil = ?').run(meg.id, A.naa(), m.fil); }
    else db.prepare('UPDATE media SET utstilling = 0, utstilling_av = NULL, utstilling_tid = ? WHERE fil = ?').run(A.naa(), m.fil);
    return { ok: true, utstilling: !!b.verdi };
  });

  // Eleven ser egne filer. Læreren ser filer som hører til en levert logg.
  rute('GET', '/api/media/:fil', ({ meg, p, res, req }) => {
    const m = db.prepare('SELECT * FROM media WHERE fil = ?').get(p.fil) || feil(404, 'Fant ikke filen.');
    let lov = m.eier_id === meg.id;
    if (!lov && erLaerer(meg)) {
      const levert = !!db.prepare("SELECT 1 FROM logger, json_each(logger.data, '$.media') j WHERE logger.levert IS NOT NULL AND json_extract(j.value, '$.fil') = ?").get(m.fil);
      const eier = db.prepare('SELECT klasse_id FROM brukere WHERE id = ?').get(m.eier_id);
      lov = levert && (harKlasse(meg, eier?.klasse_id) || (m.utstilling === 1 && !!db.prepare('SELECT 1 FROM utstilling_innhold WHERE fil = ?').get(m.fil)));
    }
    if (!lov) feil(404, 'Fant ikke filen.');
    sendFil(req, res, path.join(mediaMappe, path.basename(m.fil)), m.mime, m.bytes);
    return null;
  });

  // Støtter «Range», slik at video kan spoles i nettleseren
  function sendFil(req, res, sti, mime, bytes) {
    const hode = { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (r) {
      let start = r[1] === '' ? bytes - Number(r[2]) : Number(r[1]);
      let slutt = r[1] === '' || r[2] === '' ? bytes - 1 : Math.min(Number(r[2]), bytes - 1);
      if (start < 0) start = 0;
      if (start > slutt || start >= bytes) { res.writeHead(416, { 'Content-Range': `bytes */${bytes}` }); return res.end(); }
      res.writeHead(206, { ...hode, 'Content-Range': `bytes ${start}-${slutt}/${bytes}`, 'Content-Length': slutt - start + 1 });
      return fs.createReadStream(sti, { start, end: slutt }).pipe(res);
    }
    res.writeHead(200, { ...hode, 'Content-Length': bytes });
    fs.createReadStream(sti).pipe(res);
  }

  /* ---------- nettleserversjonen: faste filer ---------- */
  // web/ ligger i server-mappa; style.css og icon.png deles med PC-programmet (src/)
  const SRC = path.join(__dirname, '..', 'src');
  const STATISK = {
    '/': [path.join(__dirname, 'web', 'index.html'), 'text/html; charset=utf-8'],
    '/web.js': [path.join(__dirname, 'web', 'web.js'), 'text/javascript; charset=utf-8'],
    '/web.css': [path.join(__dirname, 'web', 'web.css'), 'text/css; charset=utf-8'],
    '/utstilling.js': [path.join(__dirname, 'web', 'utstilling.js'), 'text/javascript; charset=utf-8'],
    '/klassekart.js': [path.join(__dirname, 'web', 'klassekart.js'), 'text/javascript; charset=utf-8'],
    '/prosjekter.js': [path.join(__dirname, 'web', 'prosjekter.js'), 'text/javascript; charset=utf-8'],
    '/risiko.js': [path.join(__dirname, 'web', 'risiko.js'), 'text/javascript; charset=utf-8'],
    '/avvik.js': [path.join(__dirname, 'web', 'avvik.js'), 'text/javascript; charset=utf-8'],
    '/forside.js': [path.join(__dirname, 'web', 'forside.js'), 'text/javascript; charset=utf-8'],
    '/hms.js': [path.join(__dirname, 'web', 'hms.js'), 'text/javascript; charset=utf-8'],
    '/style.css': [path.join(SRC, 'style.css'), 'text/css; charset=utf-8'],
    '/icon.png': [path.join(SRC, 'icon.png'), 'image/png']
  };
  // Filene leses inn og komprimeres én gang når serveren starter (de endres bare ved oppdatering, som starter serveren på nytt).
  // index.html får ?v=<sjekksum> på hver fil, så nettleseren kan huske filene til neste versjon.
  const FILER = {};
  const lagFil = (sti, innhold, type) => {
    const etag = '"' + crypto.createHash('sha1').update(innhold).digest('base64url').slice(0, 16) + '"';
    FILER[sti] = { innhold, type, etag, gzip: type.startsWith('image/') ? null : zlib.gzipSync(innhold, { level: 9 }) };
  };
  function lesFiler() {
    for (const [sti, [fil, type]] of Object.entries(STATISK)) if (sti !== '/') { try { lagFil(sti, fs.readFileSync(fil), type); } catch {} }
    try {
      let html = fs.readFileSync(STATISK['/'][0], 'utf8');
      html = html.replace(/(src|href)="([a-z]+\.(?:js|css|png))"/g, (m, attr, navn) => FILER['/' + navn] ? `${attr}="${navn}?v=${FILER['/' + navn].etag.slice(1, -1)}"` : m);
      lagFil('/', Buffer.from(html), STATISK['/'][1]);
    } catch {}
  }
  lesFiler();
  const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
  function sendStatisk(req, res, sti, url) {
    const f = FILER[sti];
    if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Fant ikke siden.'); }
    // med riktig ?v= kan nettleseren huske fila lenge; ellers spør den hver gang (og får 304 hvis den er uendret)
    const versjonert = sti !== '/' && url.searchParams.get('v') === f.etag.slice(1, -1);
    const hode = { 'Content-Type': f.type, 'Content-Security-Policy': CSP, 'ETag': f.etag, 'Vary': 'Accept-Encoding',
      'Cache-Control': versjonert ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, hode); return res.end(); }
    const gz = f.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const kropp = gz ? f.gzip : f.innhold;
    res.writeHead(200, { ...hode, ...(gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': kropp.length });
    res.end(req.method === 'HEAD' ? undefined : kropp);
  }

  /* ---------- forespørsler ---------- */
  async function haandter(req, res) {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const url = new URL(req.url, 'http://vektra');
    res.vektraGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    try {
      if (!url.pathname.startsWith('/api/')) return sendStatisk(req, res, url.pathname, url);
      const r = ruter.find(x => x.metode === req.method && x.re.test(url.pathname));
      if (!r) feil(404, 'Ukjent adresse.');
      // beskyttelse mot forespørsler fra andre nettsider: alt som endrer noe må ha X-VEKTRA-hodet
      if (req.method !== 'GET' && req.headers['x-vektra'] !== '1') feil(403, 'Mangler X-VEKTRA-hode.');
      const treff = r.re.exec(url.pathname);
      const p = Object.fromEntries(r.navn.map((n, i) => [n, decodeURIComponent(treff[i + 1])]));
      let meg = null;
      if (!r.apen) {
        meg = A.finnOkt(db, lesCookie(req, 'vektra'));
        if (!meg) feil(401, 'Du må logge inn.');
        const tillattVedBytte = ['/api/meg', '/api/meg/passord'];
        if (meg.bytt_passord && !tillattVedBytte.includes(url.pathname)) feil(403, 'Du må velge et nytt passord først.');
      }
      const svar = await r.fn({ req, res, url, p, meg });
      if (svar !== null && !res.headersSent) send(res, 200, svar);
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof Feil) return send(res, e.kode, { feil: e.message });
      console.error(new Date().toISOString(), req.method, url.pathname, e);
      send(res, 500, { feil: 'Noe gikk galt på serveren.' });
    }
  }

  /* ---------- sikkerhetskopi av databasen hver natt (de siste 14 beholdes) ---------- */
  function sikkerhetskopi() {
    const mappe = path.join(dataMappe, 'sikkerhetskopi');
    fs.mkdirSync(mappe, { recursive: true });
    const dag = new Date().toISOString().slice(0, 10);
    const fil = path.join(mappe, `vektra-${dag}.db`);
    if (!fs.existsSync(fil)) {
      try { db.exec(`VACUUM INTO '${fil.replace(/'/g, "''")}'`); } catch (e) { console.error('Sikkerhetskopi feilet:', e.message); }
    }
    fs.readdirSync(mappe).filter(f => /^vektra-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -14).forEach(f => fs.rmSync(path.join(mappe, f), { force: true }));
    A.ryddOkter(db);
  }

  const server = http.createServer((req, res) => { haandter(req, res); });
  server.requestTimeout = 15 * 60000;               // store videoer på treg linje
  return { server, db, sikkerhetskopi };
}

module.exports = { lagServer };

if (require.main === module) {
  const dataMappe = path.resolve(process.env.VEKTRA_DATA || path.join(__dirname, 'data'));
  const port = Number(process.env.VEKTRA_PORT || 3000);
  const host = process.env.VEKTRA_HOST || '127.0.0.1';
  const { server, db, sikkerhetskopi } = lagServer({ dataMappe });
  const antall = db.prepare("SELECT COUNT(*) AS n FROM brukere WHERE rolle = 'admin'").get().n;
  if (!antall) console.log('Ingen administrator ennå. Lag en med:  node admin.js ny-admin "Navn" epost@skole.no');
  sikkerhetskopi();
  setInterval(sikkerhetskopi, 3600000).unref();
  server.listen(port, host, () => console.log(`VEKTRA-server ${VERSJON} lytter på http://${host}:${port} (data: ${dataMappe})`));
  const stopp = () => { server.close(); db.close(); process.exit(0); };
  process.on('SIGTERM', stopp); process.on('SIGINT', stopp);
}
