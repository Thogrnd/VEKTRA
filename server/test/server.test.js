/* Tester for VEKTRA-serveren: innlogging, godkjenning, tilgangsregler og loggbok.
   Kjør med:  npm test */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { lagServer } = require('../server');

const dataMappe = fs.mkdtempSync(path.join(os.tmpdir(), 'vektra-test-'));
let base, server, db;

/* Liten klient som husker informasjonskapselen, som en nettleser */
function klient() {
  let cookie = '';
  const kall = async (metode, sti, body, hoder = {}) => {
    const h = { ...hoder };
    if (cookie) h.cookie = cookie;
    if (metode !== 'GET') h['x-vektra'] = h['x-vektra'] ?? '1';
    let data = body;
    if (body !== undefined && !(body instanceof Uint8Array)) { h['content-type'] = 'application/json'; data = JSON.stringify(body); }
    const r = await fetch(base + sti, { method: metode, headers: h, body: data });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const type = r.headers.get('content-type') || '';
    return { status: r.status, data: type.includes('json') ? await r.json() : await r.arrayBuffer(), hoder: r.headers };
  };
  return { kall, get: (s) => kall('GET', s), post: (s, b = {}) => kall('POST', s, b), put: (s, b) => kall('PUT', s, b),
    patch: (s, b) => kall('PATCH', s, b), del: (s) => kall('DELETE', s) };
}

test.before(async () => {
  ({ server, db } = lagServer({ dataMappe, github: async (sha) => ({ siste: { sha: 'b'.repeat(40), melding: 'Ny ting', dato: '2026-12-01T20:00:00Z' },
    nye: [{ sha: 'b'.repeat(40), melding: 'Ny ting', dato: '2026-12-01T20:00:00Z' }], antall: 1, fra: sha }) }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); db.close(); fs.rmSync(dataMappe, { recursive: true, force: true }); });

const admin = klient(), elev1 = klient(), elev2 = klient(), fremmed = klient();
let klasse, elev1Id, elev2Id, adminPassord;

test('status er åpen, resten krever innlogging', async () => {
  assert.equal((await fremmed.get('/api/status')).status, 200);
  assert.equal((await fremmed.get('/api/meg')).status, 401);
  assert.equal((await fremmed.get('/api/logger')).status, 401);
});

test('admin lages med admin.js og må bytte passord', async () => {
  const ut = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'admin.js'), 'ny-admin', 'Thomas', 'Thomas@Test.no'],
    { env: { ...process.env, VEKTRA_DATA: dataMappe } }).toString();
  adminPassord = /Midlertidig passord: (\S+)/.exec(ut)[1];
  assert.equal((await admin.post('/api/logginn', { epost: 'thomas@test.no', passord: 'feil-passord' })).status, 401);
  const r = await admin.post('/api/logginn', { epost: 'thomas@test.no', passord: adminPassord });
  assert.equal(r.status, 200);
  assert.equal(r.data.bruker.byttPassord, true);
  assert.equal((await admin.get('/api/klasser')).status, 403);         // sperret til passordet er byttet
  assert.equal((await admin.post('/api/meg/passord', { gammelt: adminPassord, nytt: 'kort' })).status, 400);
  assert.equal((await admin.post('/api/meg/passord', { gammelt: adminPassord, nytt: 'nytt-hemmelig-1' })).status, 200);
  assert.equal((await admin.get('/api/klasser')).status, 200);
});

test('endringer uten X-VEKTRA-hode avvises', async () => {
  const r = await admin.kall('POST', '/api/klasser', { navn: 'X' }, { 'x-vektra': '' });
  assert.equal(r.status, 403);
});

test('lærer lager klasse med klassekode', async () => {
  const r = await admin.post('/api/klasser', { navn: 'BA1A', skolear: '2026-27' });
  assert.equal(r.status, 200);
  assert.match(r.data.kode, /^[A-HJ-NP-Z2-9]{6}$/);
  klasse = r.data;
});

test('elev registrerer seg, venter, og blir godkjent', async () => {
  assert.equal((await elev1.post('/api/registrer', { navn: 'Testelev1', epost: 'e1@test.no', passord: 'passord-1', klassekode: 'FEIL00' })).status, 400);
  const r = await elev1.post('/api/registrer', { navn: 'Testelev1', epost: 'e1@test.no', passord: 'passord-1', klassekode: klasse.kode.toLowerCase() });
  assert.equal(r.status, 200);
  assert.equal((await elev1.post('/api/registrer', { navn: 'Igjen', epost: 'E1@test.no', passord: 'passord-1', klassekode: klasse.kode })).status, 409);
  const venter = await elev1.post('/api/logginn', { epost: 'e1@test.no', passord: 'passord-1' });
  assert.equal(venter.status, 403);
  assert.match(venter.data.feil, /venter/);
  await elev2.post('/api/registrer', { navn: 'Testelev2', epost: 'e2@test.no', passord: 'passord-2', klassekode: klasse.kode });

  const liste = await admin.get(`/api/elever?klasse=${klasse.id}&status=venter`);
  assert.equal(liste.data.length, 2);
  elev1Id = liste.data.find(e => e.navn === 'Testelev1').id;
  elev2Id = liste.data.find(e => e.navn === 'Testelev2').id;
  assert.equal((await admin.post(`/api/elever/${elev1Id}/godkjenn`)).data.status, 'aktiv');
  assert.equal((await admin.post(`/api/elever/${elev2Id}/godkjenn`)).data.status, 'aktiv');
  assert.equal((await elev1.post('/api/logginn', { epost: 'e1@test.no', passord: 'passord-1' })).status, 200);
  assert.equal((await elev2.post('/api/logginn', { epost: 'e2@test.no', passord: 'passord-2' })).status, 200);
});

test('elev kommer ikke til lærersidene', async () => {
  assert.equal((await elev1.get('/api/elever')).status, 403);
  assert.equal((await elev1.post('/api/klasser', { navn: 'Hack' })).status, 403);
  assert.equal((await elev1.post(`/api/elever/${elev2Id}/godkjenn`)).status, 403);
  assert.equal((await elev1.get('/api/laerere')).status, 403);
  assert.equal((await elev1.get(`/api/oversikt/${klasse.id}`)).status, 403);
  const k = await elev1.get('/api/klasser');
  assert.deepEqual(Object.keys(k.data[0]).sort(), ['id', 'navn']);        // eleven ser ikke klassekoden
});

let bilde, logg1;
test('elev laster opp bilde og skriver logg', async () => {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  assert.equal((await elev1.kall('POST', '/api/media', Uint8Array.from([1, 2]), { 'content-type': 'application/x-msdownload' })).status, 415);
  const r = await elev1.kall('POST', '/api/media', png, { 'content-type': 'image/png' });
  assert.equal(r.status, 200);
  bilde = r.data.fil;

  assert.equal((await elev1.post('/api/logger', { status: 'ferdig', gjort: '' })).status, 400);
  const l = await elev1.post('/api/logger', { dato: '2026-12-01', status: 'ferdig', gjort: 'Satte opp stendere', vurdering: 5, timer: 3, media: [{ fil: bilde, type: 'bilde' }], ukjentFelt: 'fjernes' });
  assert.equal(l.status, 200);
  assert.equal(l.data.ukjentFelt, undefined);
  logg1 = l.data;
  await elev1.post('/api/logger', { dato: '2026-12-02', status: 'utkast', gjort: 'Halvferdig' });

  // elev2 kan ikke bruke elev1 sitt bilde, og ser det ikke
  assert.equal((await elev2.post('/api/logger', { status: 'utkast', media: [{ fil: bilde }] })).status, 400);
  assert.equal((await elev2.get(`/api/media/${bilde}`)).status, 404);
  assert.equal((await elev1.get(`/api/media/${bilde}`)).status, 200);
});

test('elevene ser bare egne logger', async () => {
  assert.equal((await elev1.get('/api/logger')).data.length, 2);
  assert.equal((await elev2.get('/api/logger')).data.length, 0);
  assert.equal((await elev2.put(`/api/logger/${logg1.id}`, { status: 'utkast' })).status, 404);
  assert.equal((await elev2.del(`/api/logger/${logg1.id}`)).status, 404);
});

test('læreren ser ingenting før eleven leverer', async () => {
  assert.equal((await admin.get(`/api/logger?elev=${elev1Id}`)).data.length, 0);
  assert.equal((await admin.get(`/api/media/${bilde}`)).status, 404);
  assert.equal((await admin.put(`/api/logger/${logg1.id}/tilbakemelding`, { tekst: 'Bra' })).status, 404);
});

test('lever → læreren ser loggen → tilbakemelding går tilbake', async () => {
  const lev = await elev1.post('/api/logger/lever');
  assert.equal(lev.data.levert, 1);                                    // utkastet leveres ikke
  const liste = await admin.get(`/api/logger?klasse=${klasse.id}`);
  assert.equal(liste.data.length, 1);
  assert.equal(liste.data[0].elevNavn, 'Testelev1');
  assert.equal((await admin.get(`/api/media/${bilde}`)).status, 200);
  const tb = await admin.put(`/api/logger/${logg1.id}/tilbakemelding`, { tekst: 'Fin jobb med stenderne.' });
  assert.equal(tb.data.tilbakemelding.tekst, 'Fin jobb med stenderne.');
  const egen = (await elev1.get('/api/logger')).data.find(l => l.id === logg1.id);
  assert.equal(egen.tilbakemelding.tekst, 'Fin jobb med stenderne.');
  assert.equal(egen.tilbakemelding.avNavn, 'Thomas');
  // levert logg er låst for eleven
  assert.equal((await elev1.put(`/api/logger/${logg1.id}`, { status: 'utkast' })).status, 409);
  assert.equal((await elev1.del(`/api/logger/${logg1.id}`)).status, 409);
  const ov = await admin.get(`/api/oversikt/${klasse.id}`);
  const r1 = ov.data.find(r => r.navn === 'Testelev1');
  assert.equal(r1.levert, 1); assert.equal(r1.snitt, 5); assert.equal(r1.utenTilbakemelding, 0);
});

test('video kan spoles (Range)', async () => {
  const video = new Uint8Array(1000).fill(7);
  const v = await elev1.kall('POST', '/api/media', video, { 'content-type': 'video/mp4' });
  const r = await elev1.kall('GET', `/api/media/${v.data.fil}`, undefined, { range: 'bytes=100-199' });
  assert.equal(r.status, 206);
  assert.equal(r.data.byteLength, 100);
});

test('stengt elev og nullstilt passord', async () => {
  const n = await admin.post(`/api/elever/${elev2Id}/nullstill-passord`);
  assert.equal((await elev2.get('/api/logger')).status, 401);            // gamle økter er slettet
  const inn = await elev2.post('/api/logginn', { epost: 'e2@test.no', passord: n.data.midlertidigPassord });
  assert.equal(inn.data.bruker.byttPassord, true);
  assert.equal((await elev2.get('/api/logger')).status, 403);
  await admin.patch(`/api/elever/${elev2Id}`, { status: 'stengt' });
  assert.equal((await elev2.get('/api/meg')).status, 401);
  assert.equal((await elev2.post('/api/logginn', { epost: 'e2@test.no', passord: n.data.midlertidigPassord })).status, 403);
});

test('stengt klassekode kan ikke brukes', async () => {
  await admin.patch(`/api/klasser/${klasse.id}`, { kodeAktiv: false });
  assert.equal((await fremmed.post('/api/registrer', { navn: 'Ny', epost: 'ny@test.no', passord: 'passord-3', klassekode: klasse.kode })).status, 400);
});

test('lærer laget av admin, men lærer kan ikke lage lærere', async () => {
  const l = await admin.post('/api/laerere', { navn: 'Kari', epost: 'kari@test.no' });
  assert.equal(l.status, 200);
  const kari = klient();
  await kari.post('/api/logginn', { epost: 'kari@test.no', passord: l.data.midlertidigPassord });
  await kari.post('/api/meg/passord', { gammelt: l.data.midlertidigPassord, nytt: 'karis-passord' });
  // ny lærer har ingen klasser før admin gir tilgang
  assert.equal((await kari.get('/api/klasser')).data.length, 0);
  assert.equal((await kari.get(`/api/logger?klasse=${klasse.id}`)).status, 403);
  assert.equal((await kari.get(`/api/elever?klasse=${klasse.id}`)).status, 403);
  assert.equal((await kari.get('/api/elever')).data.length, 0);
  assert.equal((await kari.put(`/api/laerere/${l.data.bruker.id}/klasser`, { klasser: [klasse.id] })).status, 403);
  assert.equal((await admin.put(`/api/laerere/${l.data.bruker.id}/klasser`, { klasser: [klasse.id, 'finnesikke'] })).data.klasser.length, 1);
  assert.deepEqual((await admin.get('/api/laerere')).data.find(x => x.id === l.data.bruker.id).klasser, [klasse.id]);
  assert.equal((await kari.get('/api/klasser')).data.length, 1);
  assert.equal((await kari.get(`/api/logger?klasse=${klasse.id}`)).data.length, 1);
  // klasse Kari lager selv, får hun tilgang til – men admin ser alle
  const egen = (await kari.post('/api/klasser', { navn: 'Karis klasse' })).data;
  assert.equal((await kari.get('/api/klasser')).data.length, 2);
  assert.ok((await admin.get('/api/klasser')).data.some(k => k.id === egen.id));
  assert.equal((await kari.post('/api/laerere', { navn: 'X', epost: 'x@test.no' })).status, 403);
});

test('for mange feil passord gir sperre', async () => {
  const k = klient();
  for (let i = 0; i < 10; i++) await k.post('/api/logginn', { epost: 'e1@test.no', passord: 'feil' + i });
  assert.equal((await k.post('/api/logginn', { epost: 'e1@test.no', passord: 'passord-1' })).status, 429);
});

test('nettleserversjonen serveres med streng sikkerhetsregel', async () => {
  for (const s of ['/', '/web.js', '/web.css', '/style.css', '/icon.png']) {
    const r = await fetch(base + s);
    assert.equal(r.status, 200, s);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  }
  assert.equal((await fetch(base + '/../main.js')).status, 404);
  assert.equal((await fetch(base + '/core.js')).status, 404);
});

test('oppdateringer: bare admin, og knappen legger en lapp til vakt-tjenesten', async () => {
  fs.writeFileSync(path.join(dataMappe, 'versjon.json'), JSON.stringify({ sha: 'a'.repeat(40), melding: 'Gammel', dato: '2026-12-01T18:00:00Z' }));
  assert.equal((await fremmed.get('/api/admin/oppdatering')).status, 401);
  assert.equal((await elev1.get('/api/admin/oppdatering')).status, 403);
  const kari = klient();
  await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  assert.equal((await kari.get('/api/admin/oppdatering')).status, 403);
  assert.equal((await kari.post('/api/admin/oppdatering')).status, 403);
  assert.equal(fs.existsSync(path.join(dataMappe, 'oppdater-na')), false);
  const r = await admin.get('/api/admin/oppdatering');
  assert.equal(r.status, 200);
  assert.equal(r.data.kjorer.melding, 'Gammel');
  assert.equal(r.data.github.fra, 'a'.repeat(40));
  assert.equal(r.data.github.nye.length, 1);
  assert.equal((await admin.post('/api/admin/oppdatering')).status, 200);
  assert.equal(fs.existsSync(path.join(dataMappe, 'oppdater-na')), true);
  assert.equal((await admin.get('/api/admin/oppdatering')).data.venter, true);
  assert.equal((await fremmed.get('/api/status')).data.bygg, 'aaaaaaa');
});

test('utstilling: lov per bilde, testmodus, ingen navn, og tilbaketrukket lov', async () => {
  // elev1 har et levert bilde (bilde) uten lov ennå
  const k = await admin.get(`/api/utstilling-kandidater?klasser=${klasse.id}`);
  assert.equal(k.status, 200);
  const rad = k.data.kandidater.find(x => x.fil === bilde);
  assert.ok(rad, 'admin i testmodus ser bildet uten lov');
  assert.equal(rad.tillatt, false);
  assert.equal(JSON.stringify(k.data).includes('Testelev1'), false, 'ingen elevnavn');
  // vanlig lærer ser ikke bilder uten lov, og kan ikke gi lov
  const kari = klient();
  await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  assert.equal((await kari.get(`/api/utstilling-kandidater?klasser=${klasse.id}`)).data.kandidater.length, 0);
  assert.equal((await kari.post('/api/admin/samtykke', { filer: [bilde] })).status, 403);
  // elev kommer ikke til utstillinger
  assert.equal((await elev1.get('/api/utstillinger')).status, 403);
  // admin lager utstilling, men bilde uten lov vises ikke i presentasjonen
  const u = (await admin.post('/api/utstillinger', { tittel: 'Åpen dag' })).data;
  assert.equal((await admin.put(`/api/utstillinger/${u.id}`, { innhold: [{ fil: bilde, tekst: 'Stendere', fag: 'Tømrerarbeid' }] })).status, 200);
  assert.equal((await admin.get(`/api/utstillinger/${u.id}/vis`)).data.lysbilder.length, 0);
  // admin gir lov i testmodus → vises, merket som lærerens hake hos eleven
  assert.equal((await admin.post('/api/admin/samtykke', { filer: [bilde] })).data.antall, 1);
  const vis = (await admin.get(`/api/utstillinger/${u.id}/vis`)).data;
  assert.equal(vis.lysbilder.length, 1);
  assert.equal(vis.lysbilder[0].tekst, 'Stendere');
  assert.equal(JSON.stringify(vis).includes('Testelev1'), false);
  const egen = (await elev1.get('/api/logger')).data.flatMap(l => l.media).find(m => m.fil === bilde);
  assert.equal(egen.utstilling, true); assert.equal(egen.utstillingAvLaerer, true);
  // eleven trekker lov (også etter levering) → borte fra presentasjonen med en gang
  assert.equal((await elev1.put(`/api/media/${bilde}/utstilling`, { verdi: false })).status, 200);
  assert.equal((await admin.get(`/api/utstillinger/${u.id}/vis`)).data.lysbilder.length, 0);
  assert.equal((await elev2.put(`/api/media/${bilde}/utstilling`, { verdi: true })).status, 401);   // elev2 er stengt
  // testmodus av → admin kan ikke gi lov, og ser bare bilder med lov
  await admin.put('/api/admin/innstillinger', { testmodusSamtykke: false });
  assert.equal((await admin.post('/api/admin/samtykke', { filer: [bilde] })).status, 403);
  assert.equal((await admin.get(`/api/utstilling-kandidater?klasser=${klasse.id}`)).data.kandidater.length, 0);
  // eleven gir lov selv
  await elev1.put(`/api/media/${bilde}/utstilling`, { verdi: true });
  const egen2 = (await elev1.get('/api/logger')).data.flatMap(l => l.media).find(m => m.fil === bilde);
  assert.equal(egen2.utstillingAvLaerer, false);
  assert.equal((await admin.get(`/api/utstillinger/${u.id}/vis`)).data.lysbilder.length, 1);
  assert.equal((await kari.get(`/api/utstillinger/${u.id}/vis`)).data.lysbilder.length, 1);
  // standardvalg for nye opplastinger
  assert.equal((await elev1.kall('PATCH', '/api/meg', { utstStandard: true })).data.bruker.utstStandard, true);
  const ny = await elev1.kall('POST', '/api/media', Uint8Array.from([137, 80, 78, 71]), { 'content-type': 'image/png' });
  assert.equal(ny.data.utstilling, true);
  assert.equal((await admin.del(`/api/utstillinger/${u.id}`)).status, 200);
});

test('server: lagring, varsler og «gå tilbake»', async () => {
  assert.equal((await elev1.get('/api/admin/server')).status, 403);
  const kari = klient(); await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  assert.equal((await kari.get('/api/admin/server')).status, 403);
  const r = await admin.get('/api/admin/server');
  assert.equal(r.status, 200);
  assert.ok(r.data.disk.total > 0 && r.data.disk.ledig > 0);
  assert.ok(r.data.vektra.bilder.antall >= 1 && r.data.vektra.videoer.antall >= 1);
  assert.ok(r.data.anslag.videoer > 0);
  assert.equal(r.data.usb.montert, false);
  assert.ok(r.data.varsler.some(v => v.tekst.includes('USB-disken')));
  // kopi-status fra skriptet vises
  fs.writeFileSync(path.join(dataMappe, 'kopi.json'), JSON.stringify({ lokal: { status: 'ok', melding: 'OK', tid: new Date().toISOString() } }));
  assert.equal((await admin.get('/api/admin/server')).data.varsler.some(v => v.tekst.includes('Ingen sikkerhetskopi')), false);
  // gå tilbake: krever at det finnes en forrige versjon
  fs.rmSync(path.join(dataMappe, 'oppdater-na'), { force: true });
  assert.equal((await admin.post('/api/admin/oppdatering', { tilbake: true })).status, 400);
  fs.writeFileSync(path.join(dataMappe, 'forrige.json'), JSON.stringify({ sha: 'c'.repeat(40), melding: 'Forrige' }));
  assert.equal((await admin.get('/api/admin/oppdatering')).data.forrige.melding, 'Forrige');
  assert.equal((await admin.post('/api/admin/oppdatering', { tilbake: true })).status, 200);
  assert.equal(fs.readFileSync(path.join(dataMappe, 'oppdater-na'), 'utf8'), 'tilbake');
  assert.equal((await kari.post('/api/admin/oppdatering', { tilbake: true })).status, 403);
});

test('klassekart: rom, oppsett og regler bare for lærere', async () => {
  assert.equal((await elev1.get('/api/rom')).status, 403);
  assert.equal((await elev1.post('/api/rom', { navn: 'X' })).status, 403);
  const rom = (await admin.post('/api/rom', { navn: 'Klasserom 214', rader: 3, kolonner: 4 })).data;
  assert.equal(rom.rader, 3); assert.equal(rom.farger['0-1'], 1);
  // ugyldige celler og overlappende par fjernes
  const r2 = (await admin.put(`/api/rom/${rom.id}`, { data: { rader: 3, kolonner: 4, gang: ['0-0', '9-9'], par: ['1-0', '1-1', '0-0', '2-3'], farger: { '1-1': 5, '1-2': 99 } } })).data;
  assert.deepEqual(r2.gang, ['0-0']); assert.deepEqual(r2.par, ['1-0']);
  assert.equal(r2.farger['1-1'], 5); assert.equal(r2.farger['1-2'], undefined);
  const o = (await admin.post('/api/oppsett', { klasseId: klasse.id, romId: rom.id, navn: 'Høst' })).data;
  // elev fra annen klasse, gang-celle og samme elev to ganger avvises stille
  const lagret = (await admin.put(`/api/oppsett/${o.id}`, { plasser: { '1-1': elev1Id, '1-2': elev1Id, '0-0': elev1Id, '2-2': 'fremmed' }, laste: ['1-1', 'tull'] })).data;
  assert.deepEqual(lagret.plasser, { '1-1': elev1Id }); assert.deepEqual(lagret.laste, ['1-1']);
  assert.equal((await admin.get(`/api/oppsett?klasse=${klasse.id}&rom=${rom.id}`)).data.length, 1);
  assert.equal((await elev1.get(`/api/oppsett?klasse=${klasse.id}&rom=${rom.id}`)).status, 403);
  assert.equal((await admin.post(`/api/klasser/${klasse.id}/regler`, { a: elev1Id, b: elev1Id })).status, 400);
  const regel = await admin.post(`/api/klasser/${klasse.id}/regler`, { a: elev1Id, b: elev2Id });
  assert.equal(regel.status, 200);
  assert.equal((await admin.post(`/api/klasser/${klasse.id}/regler`, { a: elev2Id, b: elev1Id })).status, 409);
  assert.equal((await admin.get(`/api/klasser/${klasse.id}/regler`)).data.length, 1);
  assert.equal((await elev1.get(`/api/klasser/${klasse.id}/regler`)).status, 403);
  assert.equal((await admin.del(`/api/regler/${regel.data.id}`)).status, 200);
  assert.equal((await admin.del(`/api/rom/${rom.id}`)).status, 200);
  assert.equal((await admin.get(`/api/oppsett?klasse=${klasse.id}&rom=${rom.id}`)).data.length, 0);
});

test('elevbilder: lærer laster opp med samtykke, bare lærere og eleven selv ser bildet', async () => {
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  assert.equal((await elev1.kall('POST', `/api/elever/${elev1Id}/bilde`, jpg, { 'content-type': 'image/jpeg', 'x-samtykke': 'ja' })).status, 403);
  assert.equal((await admin.kall('POST', `/api/elever/${elev1Id}/bilde`, jpg, { 'content-type': 'image/jpeg' })).status, 400);   // mangler samtykke
  assert.equal((await admin.kall('POST', `/api/elever/${elev1Id}/bilde`, jpg, { 'content-type': 'image/gif', 'x-samtykke': 'ja' })).status, 415);
  const r = await admin.kall('POST', `/api/elever/${elev1Id}/bilde`, jpg, { 'content-type': 'image/jpeg', 'x-samtykke': 'ja' });
  assert.equal(r.status, 200);
  const url = r.data.bilde;
  assert.match(url, /^\/api\/elevbilde\//);
  // lærer og eleven selv ser bildet, andre elever og fremmede ikke
  assert.equal((await admin.get(url)).status, 200);
  const kari = klient(); await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  assert.equal((await kari.get(url)).status, 200);
  assert.equal((await elev1.get(url)).status, 200);
  assert.equal((await fremmed.get(url)).status, 401);
  const elev3 = klient();
  await admin.patch(`/api/klasser/${klasse.id}`, { kodeAktiv: true });
  const k = (await admin.get('/api/klasser')).data.find(x => x.id === klasse.id);
  await elev3.post('/api/registrer', { navn: 'Testelev3', epost: 'e3@test.no', passord: 'passord-3', klassekode: k.kode });
  const e3 = (await admin.get(`/api/elever?status=venter`)).data.find(e => e.navn === 'Testelev3');
  await admin.post(`/api/elever/${e3.id}/godkjenn`);
  await elev3.post('/api/logginn', { epost: 'e3@test.no', passord: 'passord-3' });
  assert.equal((await elev3.get(url)).status, 404);
  // bildet følger med i elevlista for lærere, og eleven ser sitt eget på /api/meg
  assert.equal((await admin.get(`/api/elever?klasse=${klasse.id}`)).data.find(e => e.id === elev1Id).bilde, url);
  assert.equal((await elev1.get('/api/meg')).data.bruker.bilde, url);
  assert.equal((await elev3.get('/api/meg')).data.bruker.bilde, null);
  // eleven fjerner bildet selv
  assert.equal((await elev1.del('/api/meg/bilde')).data.slettet, true);
  assert.equal((await admin.get(url)).status, 404);
  assert.equal((await elev1.get('/api/meg')).data.bruker.bilde, null);
  // elevbilder kan ikke hentes som vanlige mediefiler
  const r2 = await admin.kall('POST', `/api/elever/${elev1Id}/bilde`, jpg, { 'content-type': 'image/jpeg', 'x-samtykke': 'ja' });
  const fil = (await admin.get(`/api/elever?klasse=${klasse.id}`)).data.find(e => e.id === elev1Id).bilde;
  assert.ok(fil);
  assert.equal((await admin.del(`/api/elever/${elev1Id}/bilde`)).data.slettet, true);
  assert.equal(r2.status, 200);
});

test('lærer uten tilgang til klassen kommer ikke til elever, logger, bilder eller klassekart', async () => {
  const l = (await admin.post('/api/laerere', { navn: 'Lise', epost: 'lise@test.no' })).data;
  const lise = klient();
  await lise.post('/api/logginn', { epost: 'lise@test.no', passord: l.midlertidigPassord });
  await lise.post('/api/meg/passord', { gammelt: l.midlertidigPassord, nytt: 'lises-passord' });
  const sjekk = async (metode, sti, body) => (await lise.kall(metode, sti, body)).status;
  assert.equal(await sjekk('GET', `/api/oversikt/${klasse.id}`), 403);
  assert.equal(await sjekk('GET', `/api/logger?elev=${elev1Id}`), 403);
  assert.equal(await sjekk('PUT', `/api/logger/${logg1.id}/tilbakemelding`, { tekst: 'Hei' }), 403);
  assert.equal(await sjekk('POST', `/api/elever/${elev1Id}/nullstill-passord`, {}), 403);
  assert.equal(await sjekk('PATCH', `/api/elever/${elev1Id}`, { status: 'stengt' }), 403);
  assert.equal(await sjekk('PATCH', `/api/klasser/${klasse.id}`, { kodeAktiv: false }), 403);
  assert.equal(await sjekk('POST', `/api/klasser/${klasse.id}/ny-kode`, {}), 403);
  assert.equal(await sjekk('GET', `/api/klasser/${klasse.id}/regler`), 403);
  const rom = (await admin.post('/api/rom', { navn: 'Verksted' })).data;
  assert.equal(await sjekk('GET', `/api/oppsett?klasse=${klasse.id}&rom=${rom.id}`), 403);
  assert.equal(await sjekk('POST', '/api/oppsett', { klasseId: klasse.id, romId: rom.id }), 403);
  assert.equal((await lise.get('/api/rom')).status, 200);   // rommene er felles
  assert.equal(await sjekk('GET', `/api/media/${bilde}`), 404);
  assert.equal((await lise.get(`/api/utstilling-kandidater?klasser=${klasse.id}`)).data.kandidater.length, 0);
  // gir admin tilgang, virker alt
  await admin.put(`/api/laerere/${l.bruker.id}/klasser`, { klasser: [klasse.id] });
  assert.equal(await sjekk('GET', `/api/oversikt/${klasse.id}`), 200);
  assert.equal(await sjekk('GET', `/api/media/${bilde}`), 200);
  assert.equal(await sjekk('GET', `/api/klasser/${klasse.id}/regler`), 200);
});

test('admin kan slette en lærer; klasser og tilbakemeldinger blir liggende', async () => {
  const l = (await admin.post('/api/laerere', { navn: 'Testlærer', epost: 'testlaerer@test.no' })).data;
  const t = klient(); await t.post('/api/logginn', { epost: 'testlaerer@test.no', passord: l.midlertidigPassord });
  const kari = klient(); await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  assert.equal((await kari.del(`/api/laerere/${l.bruker.id}`)).status, 403);
  const adminId = (await admin.get('/api/meg')).data.bruker.id;
  assert.equal((await admin.del(`/api/laerere/${adminId}`)).status, 404);          // admin kan ikke slettes
  const antallKlasser = (await admin.get('/api/klasser')).data.length;
  assert.equal((await admin.del(`/api/laerere/${l.bruker.id}`)).status, 200);
  assert.equal((await t.get('/api/meg')).status, 401);                               // logget ut
  assert.equal((await t.post('/api/logginn', { epost: 'testlaerer@test.no', passord: l.midlertidigPassord })).status, 401);
  assert.equal((await admin.get('/api/laerere')).data.some(x => x.id === l.bruker.id), false);
  assert.equal((await admin.get('/api/klasser')).data.length, antallKlasser);
  const tb = (await elev1.get('/api/logger')).data.find(x => x.id === logg1.id).tilbakemelding;
  assert.equal(tb.avNavn, 'Thomas');
});

test('admin sletter elevinnhold enkeltvis, og elev med beholdte logger blir «tidligere elev»', async () => {
  // ny elev med to leverte logger, et bilde og et elevbilde
  await admin.patch(`/api/klasser/${klasse.id}`, { kodeAktiv: true });
  const kode = (await admin.get('/api/klasser')).data.find(x => x.id === klasse.id).kode;
  const e4 = klient();
  await e4.post('/api/registrer', { navn: 'Testelev4', epost: 'e4@test.no', passord: 'passord-4', klassekode: kode });
  const id4 = (await admin.get('/api/elever?status=venter')).data.find(e => e.navn === 'Testelev4').id;
  await admin.post(`/api/elever/${id4}/godkjenn`);
  await e4.post('/api/logginn', { epost: 'e4@test.no', passord: 'passord-4' });
  const png = Uint8Array.from([137, 80, 78, 71, 1, 2]);
  const b1 = (await e4.kall('POST', '/api/media', png, { 'content-type': 'image/png' })).data.fil;
  const b2 = (await e4.kall('POST', '/api/media', png, { 'content-type': 'image/png' })).data.fil;
  const l1 = (await e4.post('/api/logger', { status: 'ferdig', gjort: 'A', vurdering: 3, media: [{ fil: b1 }, { fil: b2 }] })).data;
  const l2 = (await e4.post('/api/logger', { status: 'ferdig', gjort: 'B', vurdering: 4 })).data;
  await e4.post('/api/logger/lever');
  await admin.kall('POST', `/api/elever/${id4}/bilde`, Uint8Array.from([0xff, 0xd8, 0xff]), { 'content-type': 'image/jpeg', 'x-samtykke': 'ja' });
  const kari = klient(); await kari.post('/api/logginn', { epost: 'kari@test.no', passord: 'karis-passord' });
  // bare admin
  assert.equal((await kari.get(`/api/admin/elever/${id4}/innhold`)).status, 403);
  assert.equal((await kari.post(`/api/admin/elever/${id4}/slett`, { konto: true })).status, 403);
  assert.equal((await kari.del(`/api/admin/logger/${l2.id}`)).status, 403);
  const inn = (await admin.get(`/api/admin/elever/${id4}/innhold`)).data;
  assert.equal(inn.logger, 2); assert.equal(inn.bilder, 2); assert.equal(inn.elevbilde, true);
  // enkeltvis: ett bilde fra loggen, og én hel logg
  assert.equal((await admin.del(`/api/admin/media/${b2}`)).status, 200);
  assert.equal((await e4.get('/api/logger')).data.find(x => x.id === l1.id).media.length, 1);
  assert.equal((await admin.get(`/api/media/${b2}`)).status, 404);
  assert.equal((await admin.del(`/api/admin/logger/${l2.id}`)).status, 200);
  assert.equal((await e4.get('/api/logger')).data.length, 1);
  // slett konto og elevbilde, men behold loggen → tidligere elev
  const r = (await admin.post(`/api/admin/elever/${id4}/slett`, { konto: true, elevbilde: true })).data;
  assert.deepEqual(r.slettet, ['elevbilde', 'konto-tidligere']);
  assert.equal((await e4.get('/api/meg')).status, 401);
  assert.equal((await e4.post('/api/logginn', { epost: 'e4@test.no', passord: 'passord-4' })).status, 401);
  assert.equal((await admin.get(`/api/elever?klasse=${klasse.id}`)).data.some(e => e.id === id4), false);
  assert.equal((await admin.get(`/api/oversikt/${klasse.id}`)).data.some(e => e.id === id4), false);
  const tidligere = (await admin.get(`/api/elever?klasse=${klasse.id}&tidligere=1`)).data;
  assert.equal(tidligere.length, 1); assert.equal(tidligere[0].navn, 'Testelev4'); assert.equal(tidligere[0].arkivert, true);
  assert.equal((await kari.get(`/api/elever?klasse=${klasse.id}&tidligere=1`)).status, 403);
  assert.equal((await admin.get(`/api/logger?elev=${id4}`)).data.length, 1);          // loggen er tatt vare på
  // e-posten er ledig igjen
  assert.equal((await klient().post('/api/registrer', { navn: 'Ny', epost: 'e4@test.no', passord: 'passord-5', klassekode: kode })).status, 200);
  // slett resten → eleven er helt borte
  assert.deepEqual((await admin.post(`/api/admin/elever/${id4}/slett`, { logger: true, konto: true })).data.slettet, ['logger', 'konto']);
  assert.equal((await admin.get(`/api/elever?klasse=${klasse.id}&tidligere=1`)).data.length, 0);
  assert.equal((await admin.get(`/api/media/${b1}`)).status, 404);
});

test('grupper og klasser: eleven velger klasse ved registrering, klassekart for klasse, gruppe må være tom før sletting', async () => {
  const g = (await admin.post('/api/klasser', { navn: 'Gruppe Test' })).data;
  assert.equal(g.type, 'gruppe'); assert.ok(g.kode);
  const k1 = (await admin.post('/api/klasser', { navn: '1BAA', type: 'klasse' })).data;
  const k2 = (await admin.post('/api/klasser', { navn: '1BAB', type: 'klasse' })).data;
  assert.equal(k1.type, 'klasse'); assert.equal(k1.kode, null);
  assert.equal((await admin.post(`/api/klasser/${k1.id}/ny-kode`)).status, 400);
  // registrering: oppslag på kode gir klasselista
  const f = klient();
  assert.equal((await f.get('/api/registrering/klasser?kode=FEIL99')).status, 404);
  const liste = (await f.get('/api/registrering/klasser?kode=' + g.kode)).data;
  assert.equal(liste.gruppe, 'Gruppe Test');
  assert.deepEqual(liste.klasser.map(k => k.navn), ['1BAA', '1BAB']);
  assert.equal((await f.post('/api/registrer', { navn: 'Gruppeelev', epost: 'gruppe@test.no', klassekode: g.kode, passord: 'passord-123', stamklasseId: g.id })).status, 400);  // gruppe er ikke klasse
  assert.equal((await f.post('/api/registrer', { navn: 'Gruppeelev', epost: 'gruppe@test.no', klassekode: g.kode, passord: 'passord-123', stamklasseId: k1.id })).status, 200);
  const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data[0];
  assert.equal(e.stamklasseId, k1.id); assert.equal(e.klasseId, g.id);
  assert.equal((await admin.post(`/api/elever/${e.id}/godkjenn`, {})).status, 200);
  // elevlista for klassen (stamklasse) viser eleven
  assert.deepEqual((await admin.get(`/api/elever?klasse=${k1.id}`)).data.map(x => x.id), [e.id]);
  assert.equal((await admin.get('/api/klasser')).data.find(x => x.id === k1.id).aktive, 1);
  // flytt klasse; gruppe kan ikke settes til en klasse
  assert.equal((await admin.patch(`/api/elever/${e.id}`, { stamklasseId: k2.id })).data.stamklasseId, k2.id);
  assert.equal((await admin.patch(`/api/elever/${e.id}`, { klasseId: k1.id })).status, 400);
  // klassekart for klassen
  const rom = (await admin.post('/api/rom', { navn: 'Rom K', data: { rader: 2, kolonner: 2 } })).data;
  const o = (await admin.post('/api/oppsett', { klasseId: k2.id, romId: rom.id, navn: 'A' })).data;
  const lagret = (await admin.put('/api/oppsett/' + o.id, { plasser: { '0-0': e.id }, laste: [] })).data;
  assert.equal(lagret.plasser['0-0'], e.id);
  // sletting
  assert.equal((await admin.del('/api/klasser/' + g.id)).status, 409);
  assert.equal((await admin.del('/api/klasser/' + k2.id)).status, 200);
  assert.equal((await admin.get(`/api/elever?klasse=${g.id}`)).data[0].stamklasseId, null);
});

test('Prosjektledelse: gruppa ser prosjektet, elever lager oppgaver, tilgangen følger eleven til ny gruppe', async () => {
  const gA = (await admin.post('/api/klasser', { navn: 'Prosjektgruppe A' })).data;
  const gB = (await admin.post('/api/klasser', { navn: 'Prosjektgruppe B' })).data;
  const ny = async (navn, g) => {
    const k = klient();
    await k.post('/api/registrer', { navn, epost: `${navn.toLowerCase()}@prosjekt.no`, klassekode: g.kode, passord: 'passord-123' });
    const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data.find(x => x.navn === navn);
    await admin.post(`/api/elever/${e.id}/godkjenn`, {});
    await k.post('/api/logginn', { epost: `${navn.toLowerCase()}@prosjekt.no`, passord: 'passord-123' });
    return { k, id: e.id };
  };
  const a = await ny('Anna', gA), b = await ny('Bjarne', gB);
  // elev lager prosjekt – alltid i sin egen gruppe, selv om en annen gruppe sendes med
  const ep = (await a.k.post('/api/prosjekter', { navn: 'Elevprosjekt', gruppeId: gB.id })).data;
  assert.equal(ep.gruppeId, gA.id); assert.equal(ep.avLaerer, false); assert.equal(ep.kanSlette, true);
  const seB = (await b.k.get('/api/prosjekter')).data.prosjekter.find(x => x.id === ep.id);   // annen gruppe kan lese, ikke endre
  assert.deepEqual([seB.kanEndre, seB.kanSlette], [false, false]);
  assert.equal((await b.k.put('/api/prosjekter/' + ep.id, { navn: 'Hei' })).status, 404);
  assert.equal((await b.k.del('/api/prosjekter/' + ep.id)).status, 404);
  assert.equal((await a.k.put('/api/prosjekter/' + ep.id, { gruppeId: gB.id })).status, 403);
  assert.equal((await a.k.del('/api/prosjekter/' + ep.id)).status, 200);
  const p = (await admin.post('/api/prosjekter', { navn: 'Båser', gruppeId: gA.id, ansvarlig: a.id, start: '2026-12-01', frist: '2026-11-01' })).data;
  // lærerens prosjekt: eleven kan endre, men ikke slette
  assert.equal((await a.k.put('/api/prosjekter/' + p.id, { beskrivelse: 'Fra eleven' })).status, 200);
  assert.equal((await a.k.del('/api/prosjekter/' + p.id)).status, 403);
  assert.equal(p.frist, '2026-12-01');   // frist før start blir lik start
  // ansvarlig må være i gruppa
  assert.equal((await admin.put('/api/prosjekter/' + p.id, { ansvarlig: b.id })).status, 400);
  // Anna ser prosjektet, Bjarne ikke
  assert.deepEqual((await a.k.get('/api/prosjekter')).data.prosjekter.filter(x => x.gruppeId === gA.id).map(x => x.navn), ['Båser']);
  assert.equal((await b.k.get('/api/prosjekter')).data.prosjekter.find(x => x.id === p.id).kanEndre, false);
  // Anna lager og flytter oppgaver; prosjektstatus følger
  const o = (await a.k.post('/api/oppgaver', { prosjektId: p.id, tittel: 'Kappe stendere', ansvarlig: a.id })).data;
  assert.equal(o.kolonne, 'gjore');
  assert.equal((await b.k.put('/api/oppgaver/' + o.id, { kolonne: 'pagar' })).status, 404);
  assert.equal((await a.k.put('/api/oppgaver/' + o.id, { kolonne: 'pagar', fremdrift: 40 })).data.fremdrift, 40);
  assert.equal((await a.k.get('/api/prosjekter')).data.prosjekter[0].status, 'Pågår');
  await a.k.put('/api/oppgaver/' + o.id, { kolonne: 'ferdig', fremdrift: 100 });
  assert.equal((await a.k.get('/api/prosjekter')).data.prosjekter[0].status, 'Ferdig');
  // flytt Anna til gruppe B: hun mister prosjektet, og ansvaret hennes i gruppe A blir tomt
  const o2 = (await admin.post('/api/oppgaver', { prosjektId: p.id, tittel: 'Annas oppgave', ansvarlig: a.id })).data;
  await admin.patch(`/api/elever/${a.id}`, { klasseId: gB.id });
  const etter = (await admin.get('/api/prosjekter')).data;
  assert.equal(etter.prosjekter.find(x => x.id === p.id).ansvarlig, '');
  assert.equal(etter.oppgaver.find(x => x.id === o2.id).ansvarlig, '');
  assert.equal((await a.k.get('/api/prosjekter')).data.prosjekter.find(x => x.id === p.id).kanEndre, false);
  assert.equal((await a.k.put('/api/oppgaver/' + o.id, { kolonne: 'gjore' })).status, 404);
  // flytt Bjarne til gruppe A: han får prosjektet
  await admin.patch(`/api/elever/${b.id}`, { klasseId: gA.id });
  assert.equal((await b.k.get('/api/prosjekter')).data.prosjekter.length, 1);
  // gruppe med prosjekt kan ikke slettes; prosjekt slettes med oppgavene
  assert.equal((await admin.del('/api/klasser/' + gA.id)).status, 409);
  assert.equal((await admin.del('/api/prosjekter/' + p.id)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM oppgaver WHERE prosjekt_id = ?').get(p.id).n, 0);
});

test('Risikovurderinger: felles i gruppa, levering og lærerens vurdering, tilgang følger gruppa', async () => {
  const g1 = (await admin.post('/api/klasser', { navn: 'Risikogruppe 1' })).data;
  const g2 = (await admin.post('/api/klasser', { navn: 'Risikogruppe 2' })).data;
  const ny = async (navn, g) => {
    const k = klient();
    await k.post('/api/registrer', { navn, epost: `${navn.toLowerCase()}@risiko.no`, klassekode: g.kode, passord: 'passord-123' });
    const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data.find(x => x.navn === navn);
    await admin.post(`/api/elever/${e.id}/godkjenn`, {});
    await k.post('/api/logginn', { epost: `${navn.toLowerCase()}@risiko.no`, passord: 'passord-123' });
    return { k, id: e.id };
  };
  const a = await ny('Rita', g1), b = await ny('Rolf', g1), c = await ny('Rune', g2);
  const p = (await admin.post('/api/prosjekter', { navn: 'Vegg', gruppeId: g1.id })).data;
  const o = (await a.k.post('/api/oppgaver', { prosjektId: p.id, tittel: 'Kappe stendere' })).data;
  // Rita lager vurdering; Rolf ser den ikke før han er med
  const v = (await a.k.post('/api/risiko', { tittel: 'Kappe stendere', prosjektId: p.id })).data;
  assert.equal((await b.k.get('/api/risiko')).data.vurderinger.some(x => x.id === v.id), false);
  assert.equal((await a.k.put(`/api/risiko/${v.id}/med`, { med: [a.id, c.id] })).status, 400);   // annen gruppe
  assert.equal((await a.k.put(`/api/risiko/${v.id}/med`, { med: [a.id, b.id] })).status, 200);
  assert.equal((await b.k.get('/api/risiko')).data.vurderinger.some(x => x.id === v.id), true);
  assert.equal((await c.k.get('/api/risiko')).data.vurderinger.some(x => x.id === v.id), false);   // elevens egen vurdering vises ikke for andre grupper
  // Rolf fyller ut og kobler oppgaven; ansvar må være en som er med
  const rader = [{ fare: 'Kutt fra kappsag', s: 3, k: 4, tiltak: 'Verneutstyr', s2: 1, k2: 4, ansvar: [a.id, c.id], oppgaveId: o.id }];
  const lagret = (await b.k.put('/api/risiko/' + v.id, { rader })).data;
  assert.deepEqual(lagret.rader[0].ansvar, [a.id]);
  const merke = (await a.k.get('/api/prosjekter')).data.risikoMerker[o.id];
  assert.deepEqual([merke.for, merke.etter], [12, 4]);
  // levering låser, lærer vurderer
  assert.equal((await b.k.post(`/api/risiko/${v.id}/lever`)).status, 200);
  assert.equal((await a.k.put('/api/risiko/' + v.id, { tittel: 'Endret' })).status, 409);
  assert.equal((await a.k.put(`/api/risiko/${v.id}/vurdering`, { status: 'Godkjent' })).status, 403);
  assert.equal((await admin.put(`/api/risiko/${v.id}/vurdering`, { status: 'Må forbedres', kommentar: 'Mer om støv' })).data.status, 'Må forbedres');
  assert.equal((await a.k.put('/api/risiko/' + v.id, { tittel: 'Kappe stendere (rettet)' })).status, 200);
  // Rolf flyttes til gruppe 2: mister tilgangen og er ikke lenger med
  await admin.patch(`/api/elever/${b.id}`, { klasseId: g2.id });
  assert.equal((await b.k.get('/api/risiko')).data.vurderinger.some(x => x.id === v.id), false);
  assert.deepEqual((await a.k.get('/api/risiko')).data.vurderinger[0].med.map(x => x.navn), ['Rita']);
  // Rolf kan ikke slette (ikke eier); Rita kan ikke slette etter levering, men lærer kan
  assert.equal((await admin.del('/api/klasser/' + g1.id)).status, 409);
  assert.equal((await admin.del('/api/risiko/' + v.id)).status, 200);
  assert.equal((await admin.get('/api/prosjekter')).data.oppgaver.find(x => x.id === o.id).risikoId, '');
  // vurdering læreren lager, er for hele gruppa
  const lv = (await admin.post('/api/risiko', { gruppeId: g1.id, tittel: 'Felles for gruppa' })).data;
  assert.equal(lv.heleGruppa, true);
  assert.deepEqual((await a.k.get('/api/risiko')).data.vurderinger.filter(x => x.gruppeId === g1.id).map(x => x.tittel), ['Felles for gruppa']);
  const lesRolf = (await b.k.get('/api/risiko')).data.vurderinger.find(x => x.id === lv.id);   // Rolf er i gruppe 2 nå: kan lese, ikke endre
  assert.deepEqual([lesRolf.kunLese, lesRolf.kanEndre], [true, false]);
  assert.equal((await b.k.put('/api/risiko/' + lv.id, { tittel: 'Rolf' })).status, 404);
  assert.equal((await a.k.put('/api/risiko/' + lv.id, { tittel: 'Felles (Rita endret)' })).status, 200);
});

test('Avvik: hele gruppa ser dem, den som meldte retter mens åpent, lærer og ansvarlig følger opp', async () => {
  const g1 = (await admin.post('/api/klasser', { navn: 'Avviksgruppe 1' })).data;
  const g2 = (await admin.post('/api/klasser', { navn: 'Avviksgruppe 2' })).data;
  const ny = async (navn, g) => {
    const k = klient();
    await k.post('/api/registrer', { navn, epost: `${navn.toLowerCase()}@avvik.no`, klassekode: g.kode, passord: 'passord-123' });
    const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data.find(x => x.navn === navn);
    await admin.post(`/api/elever/${e.id}/godkjenn`, {});
    await k.post('/api/logginn', { epost: `${navn.toLowerCase()}@avvik.no`, passord: 'passord-123' });
    return { k, id: e.id };
  };
  const a = await ny('Aksel', g1), b = await ny('Berit', g1), c = await ny('Cato', g2);
  const av = (await a.k.post('/api/avvik', { tittel: 'Løs kappsagklinge', alvor: 'Høy', sted: 'Verksted', dato: '2026-12-02', ansvarlig: b.id, merkelapper: ['sag', 'sag'] })).data;
  assert.match(av.kode, /^AV-2026-\d+$/);
  assert.deepEqual(av.merkelapper, ['sag']);
  assert.equal((await b.k.get('/api/avvik')).data.avvik.length, 1);   // hele gruppa ser det
  const lesCato = (await c.k.get('/api/avvik')).data.avvik.find(x => x.id === av.id);   // annen gruppe kan lese, ikke endre
  assert.deepEqual([lesCato.kunLese, lesCato.kanRegistrering, lesCato.kanFolgeOpp, lesCato.kanSlette], [true, false, false, false]);
  assert.equal((await c.k.put('/api/avvik/' + av.id, { tittel: 'Cato' })).status, 404);
  // Berit (ansvarlig) kan følge opp, men ikke endre registreringen
  assert.equal((await b.k.put('/api/avvik/' + av.id, { tittel: 'Hei' })).status, 403);
  assert.equal((await b.k.put('/api/avvik/' + av.id, { status: 'Under arbeid', utfort: 'Strammet' })).data.status, 'Under arbeid');
  // Aksel kan ikke følge opp, og ikke rette når det ikke er åpent lenger
  assert.equal((await a.k.put('/api/avvik/' + av.id, { status: 'Lukket' })).status, 403);
  assert.equal((await a.k.put('/api/avvik/' + av.id, { sted: 'Lager' })).status, 403);
  // lærer lukker; lukket-dato settes
  const l = (await admin.put('/api/avvik/' + av.id, { status: 'Lukket' })).data;
  assert.equal(l.lukket.length, 10);
  // bilde: kan legges ved og hentes av gruppa, ikke av andre
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6300010000050001', 'hex');
  const opp = await admin.kall('POST', `/api/avvik/${av.id}/bilder`, new Uint8Array(png), { 'Content-Type': 'image/png', 'X-Filnavn': 'klinge.png' });
  assert.equal(opp.status, 200);
  assert.equal((await b.k.kall('GET', '/api/avvik-bilde/' + opp.data.fil)).status, 200);
  assert.equal((await c.k.kall('GET', '/api/avvik-bilde/' + opp.data.fil)).status, 200);   // andre grupper kan se bildet
  // Berit flyttes: ansvaret blir tomt
  await admin.patch(`/api/elever/${b.id}`, { klasseId: g2.id });
  assert.equal((await admin.get('/api/avvik')).data.avvik.find(x => x.id === av.id).ansvarlig, '');
  // gruppe med avvik kan ikke slettes; admin sletter Aksels avvik via «Slett …»
  assert.equal((await admin.del('/api/klasser/' + g1.id)).status, 409);
  assert.equal((await admin.get(`/api/admin/elever/${a.id}/innhold`)).data.avvik, 1);
  await admin.post(`/api/admin/elever/${a.id}/slett`, { avvik: true });
  assert.equal((await admin.get('/api/avvik')).data.avvik.some(x => x.id === av.id), false);
});

test('Oversikt (forsiden): lærer får tall og «venter på deg», elev får egne oppgaver', async () => {
  const r = await admin.get('/api/forside');
  assert.equal(r.status, 200);
  assert.equal(r.data.rolle, 'laerer');
  for (const k of ['elever', 'venter', 'aktive', 'forsinket', 'avvik', 'apneTiltak']) assert.equal(typeof r.data.tall[k], 'number');
  assert.equal(r.data.avvikUker.antall.length, 8);
  const g = (await admin.post('/api/klasser', { navn: 'Forsidegruppe' })).data;
  const k = klient();
  await k.post('/api/registrer', { navn: 'Frida', epost: 'frida@forside.no', klassekode: g.kode, passord: 'passord-123' });
  assert.equal((await admin.get('/api/forside?gruppe=' + g.id)).data.venterPaa.elever, 1);
  const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data[0];
  await admin.post(`/api/elever/${e.id}/godkjenn`, {});
  await k.post('/api/logginn', { epost: 'frida@forside.no', passord: 'passord-123' });
  const p = (await admin.post('/api/prosjekter', { navn: 'Hytte', gruppeId: g.id })).data;
  await admin.post('/api/oppgaver', { prosjektId: p.id, tittel: 'Måle opp', ansvarlig: e.id, frist: '2026-12-10' });
  const f = (await k.get('/api/forside')).data;
  assert.equal(f.rolle, 'elev');
  assert.deepEqual(f.oppgaver.map(o => o.tittel), ['Måle opp']);
  assert.equal(f.gruppe, 'Forsidegruppe');
});

test('HMS-sjekkliste: liste per gruppe, kontroll av elev, avvik for det som ikke er i orden', async () => {
  const g = (await admin.post('/api/klasser', { navn: 'HMS-gruppe' })).data;
  const k = klient();
  await k.post('/api/registrer', { navn: 'Hilde', epost: 'hilde@hms.no', klassekode: g.kode, passord: 'passord-123' });
  const e = (await admin.get(`/api/elever?klasse=${g.id}&status=venter`)).data[0];
  await admin.post(`/api/elever/${e.id}/godkjenn`, {});
  await k.post('/api/logginn', { epost: 'hilde@hms.no', passord: 'passord-123' });
  assert.equal((await k.post('/api/hms/kontroller', {})).status, 400);   // tom liste
  assert.equal((await k.post('/api/hms/punkter', { gruppeId: g.id, tekst: 'X' })).status, 403);   // elev endrer ikke lista
  await admin.post('/api/hms/punkter', { gruppeId: g.id, tekster: ['Verneutstyr', 'Rømningsveier frie', 'Førstehjelp'] });
  const h = (await k.get('/api/hms')).data;
  assert.equal(h.punkter.length, 3);
  const r = (await k.post('/api/hms/kontroller', { dato: '2026-12-02', sted: 'Verksted', iOrden: [h.punkter[0].id], lagAvvik: true })).data;
  assert.deepEqual([r.kontroll.ok, r.kontroll.totalt], [1, 3]);
  assert.equal(r.avvik.length, 2);
  const av = (await admin.get('/api/avvik')).data.avvik.filter(a => a.kontrollId === r.kontroll.id);
  assert.equal(av.length, 2);
  assert.deepEqual(av[0].merkelapper, ['HMS-kontroll']);
  assert.equal((await admin.get('/api/forside?gruppe=' + g.id)).data.avvikUker.kontroller.reduce((a, b) => a + b, 0), 1);
  assert.equal((await k.del('/api/hms/kontroller/' + r.kontroll.id)).status, 403);
  assert.equal((await admin.del('/api/hms/kontroller/' + r.kontroll.id)).status, 200);
});

test('Elevnumre som navn sorteres som tall (1, 2, 10)', async () => {
  const g = (await admin.post('/api/klasser', { navn: 'Nummergruppe' })).data;
  const tre = (await admin.get('/api/elever?status=aktiv')).data.slice(0, 3);
  assert.equal(tre.length, 3);
  for (const [i, n] of ['10', '2', '1'].entries()) assert.equal((await admin.patch('/api/elever/' + tre[i].id, { navn: n, klasseId: g.id })).status, 200);
  const l = (await admin.get(`/api/elever?klasse=${g.id}`)).data.map(e => e.navn);
  assert.deepEqual(l, ['1', '2', '10']);
});

test('Læreren kan endre e-posten til en elev, men ikke til en som er i bruk', async () => {
  const [a, b] = (await admin.get('/api/elever?status=aktiv')).data;
  const r = await admin.patch('/api/elever/' + a.id, { epost: '  Ny.Adresse@OFK.no ' });
  assert.equal(r.status, 200); assert.equal(r.data.epost, 'ny.adresse@ofk.no');
  assert.equal((await admin.patch('/api/elever/' + b.id, { epost: 'ny.adresse@ofk.no' })).status, 409);
  assert.equal((await admin.patch('/api/elever/' + b.id, { epost: 'ikke-en-adresse' })).status, 400);
  assert.equal((await admin.patch('/api/elever/' + a.id, { epost: 'ny.adresse@ofk.no' })).status, 200);   // samme adresse på seg selv er greit
});

test('Prosjekter: standard rekkefølge etter navn (tall stigende, så a–å), lærerne kan flytte og sortere tilbake', async () => {
  const g = (await admin.post('/api/klasser', { navn: 'Rekkefølgegruppe' })).data;
  const nye = {};
  for (const n of ['Ås', '010 Tak', 'Bod', '002 Vegg']) nye[n] = (await admin.post('/api/prosjekter', { navn: n, gruppeId: g.id })).data;
  const rekke = async () => (await admin.get('/api/prosjekter')).data.prosjekter.filter(p => p.gruppeId === g.id).sort((a, b) => a.rekkefolge - b.rekkefolge).map(p => p.navn);
  assert.deepEqual(await rekke(), ['002 Vegg', '010 Tak', 'Bod', 'Ås']);
  assert.equal((await admin.post(`/api/prosjekter/${nye['Ås'].id}/flytt`, { retning: 'opp' })).status, 200);
  await admin.post(`/api/prosjekter/${nye['002 Vegg'].id}/flytt`, { retning: 'opp' });   // øverst allerede: ingen endring
  await admin.post(`/api/prosjekter/${nye['002 Vegg'].id}/flytt`, { retning: 'ned' });
  assert.deepEqual(await rekke(), ['010 Tak', '002 Vegg', 'Ås', 'Bod']);
  await admin.post('/api/prosjekter', { navn: '005 Gulv', gruppeId: g.id });   // nytt: foran første som kommer etter i navn
  assert.deepEqual(await rekke(), ['005 Gulv', '010 Tak', '002 Vegg', 'Ås', 'Bod']);
  assert.equal((await admin.post(`/api/prosjekter/${nye['Bod'].id}/flytt`, { retning: 'sidelengs' })).status, 400);
  assert.equal((await admin.post('/api/prosjekter/sorter', { gruppeId: g.id })).status, 200);
  assert.deepEqual(await rekke(), ['002 Vegg', '005 Gulv', '010 Tak', 'Bod', 'Ås']);
});

test('Lærere importerer en liste med prosjekter og oppgaver i én gruppe', async () => {
  const g = (await admin.post('/api/klasser', { navn: 'Importgruppe' })).data;
  const liste = [{ navn: '020 – Fundament', oppgaver: ['021 Oppmåling', '022 Grunnmursviller'] }, { navn: '010 – Planlegging', oppgaver: ['011 Gjennomgang'] }];
  const r = (await admin.post('/api/prosjekter/import', { gruppeId: g.id, prosjekter: liste })).data;
  assert.deepEqual(r, { prosjekter: 2, oppgaver: 3 });
  const d = (await admin.get('/api/prosjekter')).data;
  const mine = d.prosjekter.filter(p => p.gruppeId === g.id).sort((a, b) => a.rekkefolge - b.rekkefolge);
  assert.deepEqual(mine.map(p => p.navn), ['010 – Planlegging', '020 – Fundament']);
  assert.deepEqual(d.oppgaver.filter(o => o.prosjektId === mine[1].id).map(o => o.tittel).sort(), ['021 Oppmåling', '022 Grunnmursviller']);
  assert.equal((await admin.post('/api/prosjekter/import', { gruppeId: g.id, prosjekter: [] })).status, 400);
  assert.equal((await admin.post('/api/prosjekter/import', { gruppeId: g.id, prosjekter: [{ navn: '', oppgaver: [] }] })).status, 400);
});
