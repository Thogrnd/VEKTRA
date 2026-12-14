/* VEKTRA i nettleseren (VEKTRA 2.0) – innlogging, klasser og elever, loggbok og Lærerens oversikt.
   Snakker med VEKTRA-serveren via /api. Andre moduler flyttes over senere. */
'use strict';

/* ============ Hjelpefunksjoner (som i core.js) ============ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const idag = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const visDato = (s) => { if (!s) return '–'; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}.${m}.${y}`; };
const DAGER = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
const dagNavn = (s) => { const d = new Date(s + 'T12:00'); return `${DAGER[d.getDay()][0].toUpperCase()}${DAGER[d.getDay()].slice(1)} ${visDato(s)}`; };
const initialer = (t) => String(t || '?').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase() || '?';
const st = (t, k) => `<span class="status st-${k}">${esc(t)}</span>`;
const tall = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
const storForbokstav = (t) => t ? t[0].toUpperCase() + t.slice(1) : t;

const LG_VURDERING = ['Jeg fikk det ikke til ennå', 'Jeg fikk til litt, med mye hjelp', 'Jeg fikk det til med noe hjelp',
  'Jeg fikk det til selv', 'Jeg fikk det til selv, og resultatet ble godt', 'Jeg mestrer det og kan hjelpe andre'];
const LG_VURD_KL = ['hoy', 'hoy', 'pa', 'gul', 'ok', 'ok'];
const LG_MAKS_VIDEO = 120;   // sekunder
/* Kompetansemål fra læreplanen BAT01-03 (udir.no/lk20/bat01-03), ordrett – samme liste som i PC-programmet */
const LG_KOMPMAL = {
  'Praktisk yrkesutøvelse': ['forstå og arbeide etter tegninger og beskrivelser', 'tegne skisser og konstruksjoner i målestokk',
    'velge og bruke maskiner og verktøy til ulike arbeidsoppdrag og følge anvisning for bruk og håndtering',
    'montere og bruke arbeidsplattformer opp til 5 meter og gjennomføre risikotiltak ved arbeid i høyden',
    'velge ut og bruke personlig verneutstyr og vurdere konsekvenser av feilbruk', 'velge og bruke materialer med hensyn til bærekraft og ulike byggetradisjoner',
    'oppbevare, beregne og behandle materialer på en miljøvennlig, faglig og økonomisk måte', 'bruke digitale ressurser til å beregne, måle opp og merke etter beskrivelse og tegning',
    'bruke enkel tredimensjonal modellering i arbeidsoppdrag', 'utforske og presentere kjennetegn ved kulturarv og byggeskikk', 'planlegge og bygge en konstruksjon',
    'beskrive hvilke krav og forventninger samfunnet stiller til en profesjonell yrkesutøver, og reflektere over egen praksis'],
  'Arbeidsmiljø og dokumentasjon': ['vurdere risiko og utføre forebyggende tiltak',
    'gjennomføre og dokumentere arbeid i samsvar med gjeldende bestemmelser for helse, miljø og sikkerhet, og rapportere om uønskede hendelser',
    'utføre livreddende førstehjelp', 'gjøre rede for varme arbeider som brannårsak, gjennomføre sikkerhetstiltak og hindre brann',
    'anvende sikkerhetsdatablad og følge anvisninger ved bruk av kjemikalier', 'beskrive og bruke arbeidsteknikker og arbeidsstillinger som forebygger helseskader',
    'gjøre rede for betydningen av orden på bygge- og anleggsplasser og følge rutiner for dette',
    'vurdere risiko og følge rutiner for å stroppe, anhuke og gi signal ved lasting og lossing', 'planlegge, gjennomføre, vurdere og dokumentere eget arbeid',
    'vedlikeholde maskiner og verktøy', 'kildesortere avfall etter gitte retningslinjer og reflektere over konsekvenser av feilhåndtering av avfall',
    'kommunisere og formidle budskap tilpasset ulike målgrupper', 'forstå og bruke fagterminologi i samhandling med ulike målgrupper',
    'vurdere hvordan miljø- og klimaendringer påvirker bygg- og anleggsbransjen',
    'gjøre rede for og vurdere hvordan partene i arbeidslivet samarbeider for å utvikle et bedre arbeidsliv']
};

/* ============ Kontakt med serveren ============ */
class ApiFeil extends Error { constructor(status, melding) { super(melding); this.status = status; } }
async function api(metode, sti, body) {
  const h = {};
  if (metode !== 'GET') h['X-VEKTRA'] = '1';
  if (body !== undefined) h['Content-Type'] = 'application/json';
  // Korte brudd i forbindelsen (f.eks. via Funnel) skal ikke merkes: forespørsler som trygt kan sendes på nytt
  // (alt unntatt POST, som kan lage noe to ganger) prøves igjen opptil 3 ganger. Henting som henger, avbrytes etter 20 s.
  const forsok = metode === 'POST' ? [0] : [0, 600, 1500, 3500];
  let r;
  for (let i = 0; i < forsok.length; i++) {
    if (forsok[i]) await new Promise(ok => setTimeout(ok, forsok[i]));
    const stopp = new AbortController();
    const tidsfrist = metode === 'GET' ? setTimeout(() => stopp.abort(), 20000) : null;
    try { r = await fetch('/api' + sti, { method: metode, headers: h, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: stopp.signal }); }
    catch { r = null; }
    finally { clearTimeout(tidsfrist); }
    // 502/503/504 betyr at serveren ikke svarte (f.eks. under en oppdatering): prøv igjen
    if (r && !(r.status >= 502 && r.status <= 504 && i < forsok.length - 1)) break;
  }
  if (!r) throw new ApiFeil(0, 'Får ikke kontakt med VEKTRA-serveren. Sjekk nettet og prøv igjen.');
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && meg && sti !== '/logginn') { meg = null; visInngang('logginn', 'Du er logget ut. Logg inn på nytt.'); }
    throw new ApiFeil(r.status, data.feil || 'Noe gikk galt.');
  }
  return data;
}
const hent = (s) => api('GET', s), post = (s, b = {}) => api('POST', s, b), put = (s, b) => api('PUT', s, b), patch = (s, b) => api('PATCH', s, b), slett = (s) => api('DELETE', s);

/* Last opp én fil med fremdrift */
/* Bilder fra mobilen (ofte 3–5 MB) gjøres mindre før de lastes opp: lengste side maks 2000 px, JPEG.
   Det holder godt også i utstillingen. Er bildet allerede lite, eller blir det ikke mindre, sendes originalen. */
async function forminskBilde(fil, maks = 2000) {
  if (!/^image\/(jpeg|png|webp)$/.test(fil.type) || typeof createImageBitmap !== 'function') return fil;
  try {
    const bm = await createImageBitmap(fil, { imageOrientation: 'from-image' });
    const skala = Math.min(1, maks / Math.max(bm.width, bm.height));
    if (skala === 1 && fil.size < 1.5e6) { bm.close?.(); return fil; }
    const c = document.createElement('canvas');
    c.width = Math.round(bm.width * skala); c.height = Math.round(bm.height * skala);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // gjennomsiktig PNG får hvit bakgrunn
    g.drawImage(bm, 0, 0, c.width, c.height); bm.close?.();
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob || blob.size >= fil.size) return fil;
    return new File([blob], fil.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return fil; }
}
function lastOpp(fil, fremdrift) {
  return new Promise((ok, nei) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/media');
    x.setRequestHeader('X-VEKTRA', '1');
    x.setRequestHeader('Content-Type', fil.type || 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) fremdrift(e.loaded / e.total); };
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status === 200 ? ok(d) : nei(new ApiFeil(x.status, d.feil || 'Opplastingen feilet.')); };
    x.onerror = () => nei(new ApiFeil(0, 'Opplastingen ble avbrutt. Sjekk nettet.'));
    x.send(fil);
  });
}
const mediaUrl = (fil) => '/api/media/' + encodeURIComponent(fil);

/* ============ Dialoger og meldinger ============ */
function modal(html, { bred = false } = {}) {
  const bak = document.createElement('div');
  bak.className = 'modalbak';
  bak.innerHTML = `<div class="modal ${bred ? 'bred' : ''}" role="dialog">${html}</div>`;
  document.body.appendChild(bak);
  const lukk = () => { bak.remove(); document.removeEventListener('keydown', escTast); };
  const escTast = e => { if (e.key === 'Escape') lukk(); };
  document.addEventListener('keydown', escTast);
  return { el: bak.firstElementChild, lukk };
}
function bekreft(tekst, { ja = 'Ja', nei = 'Avbryt', fare = false, tittel = 'Er du sikker?' } = {}) {
  return new Promise(res => {
    const m = modal(`<h2>${esc(tittel)}</h2><p>${tekst}</p><div class="knapper"><button class="btn sek" data-v="0">${esc(nei)}</button><button class="btn ${fare ? 'fare' : ''}" data-v="1">${esc(ja)}</button></div>`);
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { m.lukk(); res(b.dataset.v === '1'); } });
  });
}
function info(tittel, html, melding) {
  const m = modal(`<h2>${esc(tittel)}</h2>${html}
    ${melding ? `<div class="felt" style="margin-top:14px"><span>Melding du kan lime inn i Teams eller e-post</span><textarea readonly data-melding style="min-height:190px">${esc(melding)}</textarea></div>` : ''}
    <div class="knapper">${melding ? '<button class="btn sek" data-kopier>Kopier melding</button>' : ''}<button class="btn" data-ok>OK</button></div>`);
  $('[data-ok]', m.el).onclick = m.lukk;
  const k = $('[data-kopier]', m.el);
  if (k) k.onclick = () => kopier(melding, $('[data-melding]', m.el));
}
/* Kopier tekst til utklippstavla (med reserve hvis nettleseren ikke tillater det) */
async function kopier(tekst, felt) {
  try { await navigator.clipboard.writeText(tekst); toast('Meldingen er kopiert. Lim den inn med Ctrl+V.'); }
  catch { if (felt) { felt.focus(); felt.select(); } toast('Kunne ikke kopiere automatisk. Teksten er merket – trykk Ctrl+C.', true); }
}
const adresse = () => location.origin;
const fornavn = (navn) => String(navn || '').trim().split(/\s+/)[0];
let toastTimer;
function toast(t, feil = false) {
  $$('.toast').forEach(x => x.remove());
  const el = document.createElement('div'); el.className = 'toast' + (feil ? ' feil' : ''); el.textContent = t;
  document.body.appendChild(el);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.remove(), feil ? 6000 : 2600);
}
const sidehode = (tittel, tekst = '', verktoy = '') =>
  `<div class="sidehode"><div>${stiTekst() ? `<div class="sti">${esc(stiTekst())} ›</div>` : ''}<h1>${esc(tittel)}</h1>${tekst ? `<p>${tekst}</p>` : ''}</div>${verktoy ? `<div class="verktoy">${verktoy}</div>` : ''}</div>`;
const kort = (tittel, innhold, kl = 's12') => `<div class="kort ${kl}"><div class="kort-tittel" style="font-weight:700;margin-bottom:12px">${tittel}</div>${innhold}</div>`;
/* ---------- Prosjektledelse: felles gruppevalg (huskes mellom sidene) ----------
   grupper = [{id, navn}] man kan velge, minGruppe = elevens egen gruppe ('' for lærere). '' = alle grupper.
   Elever kan lese alle gruppene, men bare endre i sin egen. */
let plgValg = null;
function plgHent(grupper, minGruppe) {
  if (plgValg === null) { try { plgValg = localStorage.getItem('vektra.plgruppe'); } catch {} if (plgValg === null) plgValg = minGruppe || ''; }
  if (plgValg && !grupper.some(g => g.id === plgValg)) plgValg = minGruppe || '';
  return plgValg;
}
function plgSett(v) { plgValg = v; try { localStorage.setItem('vektra.plgruppe', v); } catch {} }
const plgVelger = (grupper, minGruppe) => grupper.length < 2 ? '' :
  `<select id="plg" class="klassevelger" title="Velg gruppe"><option value="">Alle grupper</option>${grupper.map(g => `<option value="${g.id}" ${g.id === plgHent(grupper, minGruppe) ? 'selected' : ''}>${esc(g.navn)}${g.id === minGruppe ? ' (min gruppe)' : ''}</option>`).join('')}</select>`;
function plgKobl(tegn) { const s = $('#plg'); if (s) s.onchange = () => { plgSett(s.value); tegn(); }; }
const plgFilter = (grupper, minGruppe) => { const v = plgHent(grupper, minGruppe); return x => !v || x === v; };
function plgBanner(grupper, minGruppe) {
  if (!minGruppe) return '';
  const v = plgHent(grupper, minGruppe);
  if (v === minGruppe) return '';
  return `<div class="plg-banner">🔒 ${v ? `Du ser på ${esc(grupper.find(g => g.id === v)?.navn || 'en annen gruppe')}. Du kan lese, men ikke endre.` : 'Du ser alle gruppene. Du kan bare endre i din egen gruppe. Det som har lås, hører til andre grupper.'}
    <button type="button" class="lenkeknapp" id="plg-min">Vis min gruppe</button></div>`;
}
function plgKoblBanner(tegn, minGruppe) { const b = $('#plg-min'); if (b) b.onclick = () => { plgSett(minGruppe); tegn(); }; }

/* Kjør en handling og vis feilen som melding hvis noe går galt */
async function prov(fn, feilEl) {
  try { return await fn(); }
  catch (e) { if (feilEl) feilEl.textContent = e.message; else toast(e.message, true); return undefined; }
}

/* ============ Tilstand ============ */
let meg = null;            // innlogget bruker
let minKlasse = null;      // elevens klasse
let aktiv = '';            // side som vises
let valgtKlasse = '';      // lærerens valgte gruppe (Elevmappe, utstilling)
let minStamklasse = null;  // elevens klasse (bare klassekart bruker klasser)
/* Grupper er det dere jobber i (loggbok, utstilling, tilgang). Klasser brukes bare i klassekart. */
const grupperAv = (l) => l.filter(k => k.type !== 'klasse');
const klasserAv = (l) => l.filter(k => k.type === 'klasse');
const erLaerer = () => meg && (meg.rolle === 'laerer' || meg.rolle === 'admin');

/* ============ Innlogging og registrering ============ */
function visInngang(hva = 'logginn', melding = '') {
  $('#app').classList.add('skjult');
  const el = $('#inngang'); el.classList.remove('skjult');
  const topp = `<div class="brand"><span class="logo">V</span><div><b>VEKTRA</b><small>Retning · Fremdrift · Kontroll</small></div></div>`;
  if (hva === 'logginn') {
    el.innerHTML = `<form class="w-boks" id="f">${topp}<h1>Logg inn</h1><p>Bruk e-posten og passordet du registrerte deg med.</p>
      ${melding ? `<div class="w-ok">${esc(melding)}</div>` : ''}
      <label class="felt"><span>E-post</span><input type="email" name="epost" autocomplete="username" required></label>
      <label class="felt"><span>Passord</span><input type="password" name="passord" autocomplete="current-password" required></label>
      <div class="laasfeil" id="feil"></div><button class="btn">Logg inn</button>
      <button type="button" class="w-lenke" id="tilreg">Ny elev? Registrer deg med gruppekoden</button></form>`;
    $('#tilreg').onclick = () => visInngang('registrer');
    $('#f').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const r = await prov(() => post('/logginn', { epost: f.epost.value, passord: f.passord.value }), $('#feil'));
      if (r) { await startApp(); }
    };
  } else {
    el.innerHTML = `<form class="w-boks" id="f">${topp}<h1>Registrer deg</h1><p>Gruppekoden får du av læreren. Når du har registrert deg, må læreren godkjenne kontoen før du kan logge inn.</p>
      <label class="felt"><span>Fornavn</span><input type="text" name="navn" autocomplete="given-name" maxlength="60" required></label>
      <label class="felt"><span>E-post</span><input type="email" name="epost" autocomplete="email" required></label>
      <label class="felt"><span>Gruppekode</span><input type="text" name="kode" autocomplete="off" maxlength="12" style="text-transform:uppercase;letter-spacing:2px" required></label>
      <div id="regklasse"></div>
      <label class="felt"><span>Velg passord (minst 8 tegn)</span><input type="password" name="p1" autocomplete="new-password" minlength="8" required></label>
      <label class="felt"><span>Skriv passordet en gang til</span><input type="password" name="p2" autocomplete="new-password" minlength="8" required></label>
      <div class="laasfeil" id="feil"></div><button class="btn">Registrer meg</button>
      <button type="button" class="w-lenke" id="tillogg">Har du allerede en konto? Logg inn</button></form>`;
    $('#tillogg').onclick = () => visInngang('logginn');
    // når koden er skrevet, hentes lista over klasser eleven kan velge
    let sisteKode = '', kodeTimer;
    $('#f').kode.oninput = (e) => {
      clearTimeout(kodeTimer);
      const kode = e.target.value.toUpperCase().replace(/\s/g, '');
      if (kode.length < 6) { sisteKode = ''; $('#regklasse').innerHTML = ''; return; }
      kodeTimer = setTimeout(async () => {
        if (kode === sisteKode) return; sisteKode = kode;
        try {
          const r = await hent('/registrering/klasser?kode=' + encodeURIComponent(kode));
          $('#regklasse').innerHTML = `<div class="smaa" style="margin:-6px 0 10px">Gruppe: <b>${esc(r.gruppe)}</b></div>` + (r.klasser.length
            ? `<label class="felt"><span>Klassen din</span><select name="stamklasse" required><option value="">– Velg klassen du går i –</option>${r.klasser.map(k => `<option value="${k.id}">${esc(k.navn)}</option>`).join('')}</select></label>` : '');
        } catch (x) { $('#regklasse').innerHTML = `<div class="laasfeil" style="margin:-6px 0 10px">${esc(x.message)}</div>`; }
      }, 300);
    };
    $('#f').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      if (f.p1.value !== f.p2.value) { $('#feil').textContent = 'Passordene er ikke like.'; return; }
      const r = await prov(() => post('/registrer', { navn: f.navn.value, epost: f.epost.value, klassekode: f.kode.value, passord: f.p1.value, stamklasseId: f.stamklasse?.value || '' }), $('#feil'));
      if (r) visInngang('logginn', r.melding);
    };
  }
  // flytt markøren til første felt – men bare hvis brukeren ikke allerede har begynt å skrive et annet sted
  setTimeout(() => { const a = document.activeElement; if (!a || a === document.body || !$('#inngang').contains(a)) $('#inngang input')?.focus(); }, 30);
}

function visByttPassord(tvunget) {
  const html = `<h2>${tvunget ? 'Velg et nytt passord' : 'Bytt passord'}</h2>
    ${tvunget ? '<p>Du har fått et midlertidig passord. Velg ditt eget passord før du fortsetter.</p>' : ''}
    <form id="bp"><label class="felt"><span>${tvunget ? 'Midlertidig passord' : 'Nåværende passord'}</span><input type="password" name="g" autocomplete="current-password" required></label>
    <label class="felt"><span>Nytt passord (minst 8 tegn)</span><input type="password" name="n1" autocomplete="new-password" minlength="8" required></label>
    <label class="felt"><span>Nytt passord en gang til</span><input type="password" name="n2" autocomplete="new-password" minlength="8" required></label>
    <div class="laasfeil" id="bpfeil"></div>
    <div class="knapper">${tvunget ? '<button type="button" class="btn sek" data-ut>Logg ut</button>' : '<button type="button" class="btn sek" data-avbryt>Avbryt</button>'}<button class="btn">Lagre passord</button></div></form>`;
  const m = modal(html);
  if (tvunget) $('[data-ut]', m.el).onclick = async () => { m.lukk(); await loggUt(); };
  else $('[data-avbryt]', m.el).onclick = m.lukk;
  $('#bp', m.el).onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (f.n1.value !== f.n2.value) { $('#bpfeil', m.el).textContent = 'De nye passordene er ikke like.'; return; }
    const r = await prov(() => post('/meg/passord', { gammelt: f.g.value, nytt: f.n1.value }), $('#bpfeil', m.el));
    if (r) { m.lukk(); toast('Passordet er byttet.'); if (tvunget) startApp(); }
  };
}

async function loggUt() {
  await prov(() => post('/loggut'));
  meg = null; sokData = null; menyTall = null; visInngang('logginn', 'Du er logget ut.');
}

/* ============ Oppstart og meny ============ */
async function startApp() {
  let r;
  try { r = await hent('/meg'); }
  catch (e) { if (e.status === 401) return visInngang('logginn'); return visInngang('logginn', e.message); }
  meg = r.bruker; minKlasse = r.klasse; minStamklasse = r.stamklasse || null;
  $('#inngang').classList.add('skjult'); $('#app').classList.remove('skjult');
  $('#profilnavn').textContent = meg.navn;
  $('#profilrolle').textContent = meg.rolle === 'elev' ? ['Elev', minKlasse?.navn, minStamklasse?.navn].filter(Boolean).join(' · ') : meg.rolle === 'admin' ? 'Lærer · administrator' : 'Lærer';
  $('#avatar').textContent = initialer(meg.navn);
  $('#dato').textContent = toppDato();
  $('#dato').classList.remove('skjul');
  hent('/status').then(s => { $('#ver').textContent = s.versjon; }).catch(() => {});
  if (meg.byttPassord) { $('#innhold').innerHTML = ''; $('#nav').innerHTML = ''; return visByttPassord(true); }
  aktiv = location.hash.slice(1) || 'hjem';
  if (!SIDER[aktiv] || !SIDER[aktiv].vis()) aktiv = 'hjem';
  await tegnMeny(); visSide();
}
/* «tirsdag 1. desember · uke 49», som i PC-programmet */
const MND = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
function ukenr(d) { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const dag = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dag); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7); }
function toppDato() { const d = new Date(); return `${DAGER[d.getDay()]} ${d.getDate()}. ${MND[d.getMonth()]} · uke ${ukenr(d)}`; }

const IKON = {
  hjem: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  bok: '<path d="M4 4h11a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 4v16"/>',
  oversikt: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  klasse: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 4 6"/>',
  laerer: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  admin: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  innst: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  konto: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  prosjekt: '<path d="M3 7h18v13H3z"/><path d="M8 7V4h8v3"/><path d="M3 12h18"/>',
  ut: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'
};
const SIDER = {
  loggbok: { navn: 'Min loggbok', vis: () => meg.rolle === 'elev', tegn: () => visMinLoggbok() },
  hjem: { navn: 'Oversikt', vis: () => true, tegn: () => visForside() },
  oversikt: { navn: 'Elevoversikt', vis: erLaerer, tegn: () => visOversikt() },
  klasser: { navn: 'Klasser og elever', vis: erLaerer, tegn: () => visKlasser() },
  klassekart: { navn: 'Klassekart', vis: erLaerer, tegn: () => visKlassekart() },
  utstilling: { navn: 'Utstilling', vis: erLaerer, tegn: () => visUtstillinger() },
  prosjekter: { navn: 'Prosjekter', vis: () => true, tegn: () => visProsjekter() },
  oppgavetavle: { navn: 'Oppgavetavle', vis: () => true, tegn: () => visOppgavetavle() },
  risiko: { navn: 'Risikovurderinger', vis: () => true, tegn: () => visRisikoSide() },
  avvik: { navn: 'Avvik', vis: () => true, tegn: () => visAvvik() },
  hms: { navn: 'HMS-sjekkliste', vis: () => true, tegn: () => visHms() },
  laerere: { navn: 'Lærere', vis: () => meg.rolle === 'admin', tegn: () => visLaerere() },
  server: { navn: 'Server', vis: () => meg.rolle === 'admin', tegn: () => visServer() },
  innstillinger: { navn: 'Innstillinger', vis: () => meg.rolle === 'admin', tegn: () => visInnstillinger() },
  oppdateringer: { navn: 'Oppdateringer', vis: () => meg.rolle === 'admin', tegn: () => visOppdateringer() },
  konto: { navn: 'Min konto', vis: () => true, tegn: () => visKonto() }
};
/* Moduler med undermenyer. Nye undermenyer legges til i «sider». Admin vises bare for administratoren. */
const MODULER = [
  { id: 'laerer', navn: 'Lærer', ikon: 'klasse', sider: ['klasser', 'klassekart', 'utstilling'] },
  { id: 'elevmappe', navn: 'Elevmappe', ikon: 'bok', sider: ['oversikt', 'loggbok'] },
  { id: 'prosjekt', navn: 'Prosjektledelse', ikon: 'prosjekt', sider: ['prosjekter', 'oppgavetavle', 'risiko', 'avvik', 'hms'] },
  { id: 'admin', navn: 'Admin', ikon: 'admin', sider: ['laerere', 'server', 'oppdateringer', 'innstillinger'] }
];
let lukkede = new Set();
try { lukkede = new Set(JSON.parse(localStorage.getItem('vektra.lukkede') || '[]')); } catch {}
/* Tallene i menyen (elever som venter, varsler for admin) hentes høyst hvert minutt, eller når noe er endret
   (oppfrisk = true). Da trenger ikke hvert klikk i menyen å spørre serveren. */
let menyTall = null;
async function hentMenyTall() {
  const [v, s] = await Promise.all([
    erLaerer() ? hent('/elever?status=venter').catch(() => null) : null,
    meg.rolle === 'admin' ? hent('/admin/server').catch(() => null) : null]);
  menyTall = { tid: Date.now(), venter: (v || []).length, varsler: s?.varsler?.filter(x => x.niva === 'hoy') || [] };
}
setInterval(() => { if (meg && document.visibilityState === 'visible') hentMenyTall().then(() => tegnMeny()); }, 60000);
async function tegnMeny(oppfrisk = false) {
  if (oppfrisk || !menyTall || Date.now() - menyTall.tid > 60000) await hentMenyTall();
  const { venter, varsler } = menyTall;
  if (varsler.length && !tegnMeny.varslet) { tegnMeny.varslet = true; toast(`Server: ${varsler[0].tekst}${varsler.length > 1 ? ` (+${varsler.length - 1} til)` : ''} Se Admin → Server.`, true); }
  const tall = (id) => id === 'laerer' && venter ? `<span class="tall" title="Elever som venter på godkjenning">${venter}</span>`
    : id === 'admin' && varsler.length ? `<span class="tall varsel" title="${esc(varsler.map(v => v.tekst).join(' '))}">!</span>` : '';
  const pil = '<svg class="pil" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
  const moduler = MODULER.map(m => ({ ...m, sider: m.sider.filter(id => SIDER[id].vis()) })).filter(m => m.sider.length);
  $('#nav').innerHTML = `<button class="mi ${aktiv === 'hjem' ? 'aktiv' : ''}" data-side="hjem"><svg viewBox="0 0 24 24">${IKON.hjem}</svg><span class="lbl">Oversikt</span></button>
    <div class="seksjon">Moduler</div>` +
    moduler.map(m => {
      const apen = !lukkede.has(m.id) || m.sider.includes(aktiv);
      return `<button class="mi modul ${apen ? 'apen' : ''}" data-modul="${m.id}"><svg viewBox="0 0 24 24">${IKON[m.ikon]}</svg><span class="lbl">${esc(m.navn)}</span>${tall(m.id)}${pil}</button>
        <div class="sub ${apen ? 'vis' : ''}">${m.sider.map(id => `<button class="si ${id === aktiv ? 'aktiv' : ''}" data-side="${id}">${esc(SIDER[id].navn)}</button>`).join('')}</div>`;
    }).join('') +
    `<div class="seksjon">Konto</div>
    <button class="mi ${aktiv === 'konto' ? 'aktiv' : ''}" data-side="konto"><svg viewBox="0 0 24 24">${IKON.konto}</svg><span class="lbl">Min konto</span></button>
    <button class="mi" id="loggut"><svg viewBox="0 0 24 24">${IKON.ut}</svg><span class="lbl">Logg ut</span></button>`;
  $$('#nav [data-side]').forEach(b => b.onclick = () => gaaTil(b.dataset.side));
  $$('#nav [data-modul]').forEach(b => b.onclick = () => {
    const id = b.dataset.modul;
    lukkede.has(id) ? lukkede.delete(id) : lukkede.add(id);
    try { localStorage.setItem('vektra.lukkede', JSON.stringify([...lukkede])); } catch {}
    b.classList.toggle('apen'); b.nextElementSibling.classList.toggle('vis');
  });
  $('#loggut').onclick = loggUt;
}
function visSide() { $('#innhold').innerHTML = '<div class="tom">Laster …</div>'; SIDER[aktiv].tegn(); window.scrollTo(0, 0); $('#innhold').scrollTop = 0; }
function gaaTil(id) { if (!SIDER[id] || !SIDER[id].vis()) return; aktiv = id; if (location.hash.slice(1) !== id) history.pushState(null, '', '#' + id); tegnMeny(); visSide(); }   // pushState: tilbake-knappen på musa virker
const modulFor = (id) => MODULER.find(m => m.sider.includes(id));
const stiTekst = () => modulFor(aktiv)?.navn || (aktiv === 'konto' ? 'Konto' : '');   // forsiden har ingen sti

/* ============ Søk i VEKTRA (sider, elever, grupper og klasser) ============ */
let sokData = null;
async function sokHent() {
  if (sokData) return sokData;
  const [elever, klasser] = erLaerer() ? await Promise.all([hent('/elever').catch(() => []), hent('/klasser').catch(() => [])]) : [[], []];
  sokData = { elever, klasser };
  setTimeout(() => { sokData = null; }, 60000);   // hent på nytt etter et minutt
  return sokData;
}
function sokTreff(q, d) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const t = [];
  Object.entries(SIDER).filter(([id, x]) => x.vis() && x.navn.toLowerCase().includes(q)).forEach(([id, x]) => t.push({ tekst: x.navn, hint: modulFor(id)?.navn || 'Konto', side: id }));
  d.klasser.filter(k => k.navn.toLowerCase().includes(q)).forEach(k => t.push({ tekst: k.navn, hint: k.type === 'klasse' ? 'Klasse' : 'Gruppe', koe: k.id }));
  d.elever.filter(e => e.navn.toLowerCase().includes(q) || e.epost.toLowerCase().includes(q)).forEach(e => t.push({ tekst: e.navn, hint: `Elev · ${d.klasser.find(k => k.id === e.klasseId)?.navn || ''}`, koe: e.klasseId, elev: e.id }));
  return t.slice(0, 10);
}
(() => {
  const felt = $('#sokfelt'), liste = $('#sokliste');
  let treff = [], valgt = 0;
  const lukk = () => { liste.classList.add('skjult'); };
  const velg = (x) => {
    if (!x) return; felt.value = ''; lukk(); felt.blur();
    if (x.side) return gaaTil(x.side);
    velgKoe(x.koe); koeMarker = x.elev || '';
    aktiv === 'klasser' ? visKlasser() : gaaTil('klasser');
  };
  const vis = () => {
    liste.innerHTML = treff.length ? treff.map((x, i) => `<button class="${i === valgt ? 'valgt' : ''}" data-i="${i}">${esc(x.tekst)}<small>${esc(x.hint)}</small></button>`).join('') : '<button disabled>Ingen treff</button>';
    liste.classList.remove('skjult');
    $$('[data-i]', liste).forEach(b => b.onmousedown = (e) => { e.preventDefault(); velg(treff[+b.dataset.i]); });
  };
  felt.oninput = async () => { if (!felt.value.trim()) return lukk(); const d = await sokHent(); treff = sokTreff(felt.value, d); valgt = 0; vis(); };
  felt.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { valgt = Math.min(treff.length - 1, valgt + 1); vis(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { valgt = Math.max(0, valgt - 1); vis(); e.preventDefault(); }
    else if (e.key === 'Enter') { velg(treff[valgt]); e.preventDefault(); }
    else if (e.key === 'Escape') { felt.value = ''; lukk(); }
  };
  felt.onblur = () => setTimeout(lukk, 150);
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && meg) { e.preventDefault(); felt.focus(); } });
})();
$('#skjulmeny').onclick = () => $('#side').classList.toggle('smal');

/* ============ Loggkort (felles for elev og lærer) ============ */
/* Avkrysning: lov til å bruke bildet/videoen i utstilling (uten navn). Kan endres også etter levering. */
const lovHtml = (m) => `<label class="w-lov"><input type="checkbox" data-lovfil="${esc(m.fil)}" ${m.utstilling ? 'checked' : ''}>
  <span>Kan brukes i utstilling (uten navn)${m.utstilling && m.utstillingAvLaerer ? '<br><i>Krysset av av læreren</i>' : ''}</span></label>`;
async function settLov(fil, verdi, boks) {
  const r = await prov(() => put(`/media/${encodeURIComponent(fil)}/utstilling`, { verdi }));
  if (!r) { if (boks) boks.checked = !verdi; return false; }
  toast(verdi ? 'Bildet kan brukes i utstilling. Navnet ditt vises ikke.' : 'Bildet brukes ikke i utstilling.');
  return true;
}
function kobleLov(rot = document, etter) {
  $$('[data-lovfil]', rot).forEach(b => b.onchange = async () => { if (await settLov(b.dataset.lovfil, b.checked, b) && etter) etter(b.dataset.lovfil, b.checked); });
}
function mediaHtml(l, { lov = false, slett = false } = {}) {
  if (!l.media?.length) return '';
  return `<div class="lg-galleri">${l.media.map(m => `<div class="lg-mediaboks"><div class="lg-media">${slett ? `<button class="lg-fjern" data-slettmedia="${esc(m.fil)}" title="Slett ${m.type === 'video' ? 'videoen' : 'bildet'} (admin)">×</button>` : ''}${m.type === 'video'
    ? `<video src="${mediaUrl(m.fil)}" controls preload="metadata" playsinline></video>`
    : `<a href="${mediaUrl(m.fil)}" target="_blank" rel="noopener"><img src="${mediaUrl(m.fil)}" alt="${esc(m.navn || 'Bilde')}" loading="lazy"></a>`}</div>
    ${m.navn ? `<div class="smaa" style="margin-top:4px">${esc(m.navn)}</div>` : ''}${lov ? lovHtml(m) : m.utstilling ? `<div style="margin-top:4px">${st('Kan brukes i utstilling', 'ny')}</div>` : ''}</div>`).join('')}</div>`;
}
function loggKort(l, { laerer = false, admin = false } = {}) {
  const status = l.status === 'utkast' ? st('Utkast', 'pa') : l.levert ? (l.tilbakemelding ? st('Tilbakemelding', 'ny') : st('Levert', 'ok')) : st('Ikke levert', 'gul');
  const vurd = l.vurdering ? `<div class="lg-vurdering status st-${LG_VURD_KL[l.vurdering - 1]}" title="${esc(LG_VURDERING[l.vurdering - 1])}"><b style="font-size:18px">${l.vurdering}</b><span class="smaa">/6</span></div>` : '';
  const refl = [['Bra', l.bra, 'lg-g'], ['Vanskelig', l.vanskelig, 'lg-o'], ['Gjøre annerledes', l.neste, 'lg-b']].filter(x => x[1])
    .map(([t, v, k]) => `<div class="lg-refl"><b class="${k}" style="flex:0 0 90px">${t}</b><div style="flex:1;min-width:0">${esc(v)}</div></div>`).join('');
  return `<div class="lg-kort ${l.status === 'utkast' ? 'utkast' : ''}" data-logg="${l.id}">
    <div class="lg-kortHode"><div><div class="lg-dato">${laerer ? `${esc(l.elevNavn)} · ` : ''}${dagNavn(l.dato)}</div>
      <div class="smaa">${[l.okt, l.timer !== '' && l.timer != null ? `${tall(+l.timer)} timer` : '', l.levert ? `levert ${visDato(l.levert)}` : ''].filter(Boolean).map(esc).join(' · ')}</div></div>
      <div class="lg-kortHoyre">${status}${vurd}${!laerer && !l.levert ? `<button class="btn sek liten" data-rediger="${l.id}">Rediger</button>` : ''}${admin ? `<button class="btn fare liten" data-slettlogg="${l.id}">Slett logg</button>` : ''}</div></div>
    ${l.gjort ? `<div class="lg-gjort">${esc(l.gjort)}</div>` : ''}
    ${mediaHtml(l, { lov: !laerer, slett: admin })}
    ${refl ? `<div style="margin-top:10px">${refl}</div>` : ''}
    ${l.kompmal ? `<div class="smaa" style="margin-top:8px">Kompetansemål: ${esc(storForbokstav(l.kompmal))}</div>` : ''}
    ${laerer ? `<div class="lg-tilbake rediger"><div class="smaa">Tilbakemelding til eleven${l.tilbakemelding?.dato ? ` · sist endret ${visDato(l.tilbakemelding.dato)}` : ''}</div>
        <textarea data-tilbake="${l.id}" placeholder="Skriv en kort tilbakemelding …">${esc(l.tilbakemelding?.tekst || '')}</textarea>
        <div class="w-knapper" style="margin-top:6px"><button class="btn liten" data-lagretilbake="${l.id}">Lagre tilbakemelding</button></div></div>`
      : l.tilbakemelding ? `<div class="lg-tilbake"><div class="smaa">Tilbakemelding fra ${esc(l.tilbakemelding.avNavn || 'læreren')} · ${visDato(l.tilbakemelding.dato)}</div>${esc(l.tilbakemelding.tekst)}</div>` : ''}
  </div>`;
}

/* ============ Elev: Min loggbok ============ */
async function visMinLoggbok() {
  const logger = await prov(() => hent('/logger'));
  if (!logger) return;
  const ferdige = logger.filter(l => l.status === 'ferdig');
  const ikkeLevert = ferdige.filter(l => !l.levert);
  const vurd = ferdige.filter(l => l.vurdering);
  const snitt = vurd.length ? vurd.reduce((s, l) => s + l.vurdering, 0) / vurd.length : 0;
  const timer = ferdige.reduce((s, l) => s + (+l.timer || 0), 0);
  const nyeTilbake = logger.filter(l => l.tilbakemelding).length;
  $('#innhold').innerHTML = sidehode('Min loggbok', 'Før logg etter hver økt. Det tar bare et par minutter. Trykk «Lever» når læreren skal se loggene.',
    `<button class="btn" id="nylogg">+ Ny logg</button><button class="btn sek" id="lever" ${ikkeLevert.length ? '' : 'disabled'}>Lever til læreren${ikkeLevert.length ? ` (${ikkeLevert.length})` : ''}</button>`) +
    `<div class="grid w-statkort" style="margin-bottom:20px">
      <div class="kort s3"><div class="smaa">Logger</div><div class="stor">${ferdige.length}</div><div class="smaa">${logger.length - ferdige.length} utkast</div></div>
      <div class="kort s3 lilla"><div class="smaa">Snitt egenvurdering</div><div class="stor">${snitt ? tall(snitt) : '–'}<span class="smaa"> / 6</span></div></div>
      <div class="kort s3 oransje"><div class="smaa">Timer</div><div class="stor">${tall(timer)}</div></div>
      <div class="kort s3"><div class="smaa">Med tilbakemelding</div><div class="stor">${nyeTilbake}</div><div class="smaa">av ${ferdige.filter(l => l.levert).length} leverte</div></div>
    </div>` +
    (logger.length ? logger.map(l => loggKort(l)).join('') : `<div class="tom">Du har ingen logger ennå. Trykk «+ Ny logg» for å skrive den første.</div>`);
  $('#nylogg').onclick = async () => { if (await loggSkjema()) visMinLoggbok(); };
  $('#lever').onclick = async () => {
    if (!await bekreft(`${ikkeLevert.length === 1 ? '1 logg' : ikkeLevert.length + ' logger'} sendes til læreren. Etter at de er levert, kan de ikke endres.`, { ja: 'Lever', tittel: 'Lever til læreren?' })) return;
    const r = await prov(() => post('/logger/lever'));
    if (r) { toast(r.melding); visMinLoggbok(); }
  };
  $$('[data-rediger]').forEach(b => b.onclick = async () => { if (await loggSkjema(logger.find(l => l.id === b.dataset.rediger))) visMinLoggbok(); });
  kobleLov($('#innhold'), (fil, verdi) => logger.forEach(l => l.media?.forEach(m => { if (m.fil === fil) { m.utstilling = verdi; m.utstillingAvLaerer = false; } })));
}

function loggSkjema(logg) {
  const ny = !logg;
  const v = logg ? JSON.parse(JSON.stringify(logg)) : { dato: idag(), okt: 'Verksted', timer: '', gjort: '', bra: '', vanskelig: '', neste: '', vurdering: null, kompmal: '', media: [] };
  let laster = 0;
  return new Promise(res => {
    const m = modal(`<h2>${ny ? 'Ny logg' : 'Rediger logg'}</h2>
      <form id="lgskjema" class="lg-skjema">
        <div class="lg-r3">
          <label class="felt"><span>Dato</span><input type="date" name="dato" value="${esc(v.dato)}"></label>
          <div class="felt"><span>Økt</span><div class="lg-seg" id="lg-okt">${['Verksted', 'Teori'].map(o => `<button type="button" data-okt="${o}" class="${v.okt === o ? 'valgt' : ''}">${o}</button>`).join('')}</div></div>
          <label class="felt"><span>Timer</span><input type="number" name="timer" min="0" max="12" step="0.5" inputmode="decimal" value="${esc(v.timer)}"></label>
        </div>
        <label class="felt"><span>Hva gjorde jeg i dag? *</span><textarea name="gjort" placeholder="Skriv kort hva du gjorde, og hvordan">${esc(v.gjort)}</textarea></label>
        <div class="felt"><span>Bilder og video</span>
          <div class="lg-knapper" style="justify-content:flex-start;margin-top:0"><button type="button" class="btn sek" id="lg-bilde">+ Bilde</button><button type="button" class="btn sek" id="lg-video">+ Video</button></div>
          <input type="file" id="lg-bildefil" accept="image/jpeg,image/png,image/webp" multiple hidden><input type="file" id="lg-videofil" accept="video/mp4,video/webm,video/quicktime" hidden>
          <div class="lg-mediarad" id="lg-media"></div><div id="lg-last"></div>
          <div class="smaa">Ta bilder av arbeidet, ikke av personer. Skriv gjerne en kort tekst under hvert bilde eller video. Video kan være maks ${LG_MAKS_VIDEO / 60} minutter.</div>
        </div>
        <div class="av-skille">Refleksjon</div>
        <label class="felt"><span>Hva gikk bra?</span><textarea name="bra">${esc(v.bra)}</textarea></label>
        <div class="lg-r2">
          <label class="felt"><span>Hva var vanskelig?</span><textarea name="vanskelig">${esc(v.vanskelig)}</textarea></label>
          <label class="felt"><span>Hva vil jeg gjøre annerledes?</span><textarea name="neste">${esc(v.neste)}</textarea></label>
        </div>
        <div class="felt"><span>Hvordan synes du det gikk i dag? (1–6) *</span>
          <div class="lg-seg lg-vurd" id="lg-vurd">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-v="${n}">${n}</button>`).join('')}</div>
          <div class="smaa" id="lg-vurdtekst" style="margin-top:6px"></div></div>
        <label class="felt"><span>Kompetansemål jeg jobbet med (valgfritt)</span><select name="kompmal"><option value="">– Ikke valgt –</option>
          ${Object.entries(LG_KOMPMAL).map(([g, l]) => `<optgroup label="${esc(g)}">${l.map(k => `<option value="${esc(k)}" ${k === v.kompmal ? 'selected' : ''}>${esc(storForbokstav(k))}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <div class="laasfeil" id="mfeil"></div>
        <div class="knapper">${ny ? '' : '<button type="button" class="btn fare" data-slett style="margin-right:auto">Slett</button>'}
          <button type="button" class="btn sek" data-avbryt>Avbryt</button>
          <button type="button" class="btn sek" data-utkast>Lagre utkast</button>
          <button type="button" class="btn sek" data-lagre>Lagre logg</button>
          <button class="btn" type="submit" title="Lagrer loggen og sender den til læreren med en gang">Lagre og lever</button></div>
      </form>`, { bred: true });
    const f = $('#lgskjema', m.el), feil = $('#mfeil', m.el);
    const lukk = (verdi) => { m.lukk(); res(verdi); };

    $$('#lg-okt button', m.el).forEach(b => b.onclick = () => { v.okt = b.dataset.okt; $$('#lg-okt button', m.el).forEach(x => x.classList.toggle('valgt', x === b)); });
    const visVurd = () => {
      $('#lg-vurdtekst', m.el).textContent = v.vurdering ? `${v.vurdering} – ${LG_VURDERING[v.vurdering - 1]}` : 'Velg et tall.';
      $$('#lg-vurd button', m.el).forEach(x => { const valgt = +x.dataset.v === +v.vurdering; x.className = valgt ? `valgt st-${LG_VURD_KL[v.vurdering - 1]}` : ''; });
    };
    $$('#lg-vurd button', m.el).forEach(b => b.onclick = () => { v.vurdering = +b.dataset.v; visVurd(); });
    visVurd();

    const tegnMedia = () => {
      $('#lg-media', m.el).innerHTML = v.media.map((x, i) => `<div class="lg-mediaboks"><div class="lg-media">${x.type === 'video'
        ? `<video src="${mediaUrl(x.fil)}" preload="metadata" muted playsinline></video><span class="lg-spill">▶</span>`
        : `<img src="${mediaUrl(x.fil)}" alt="">`}<button type="button" class="lg-fjern" data-i="${i}" title="Fjern">×</button></div>
        <input type="text" class="lg-mtekst" data-t="${i}" placeholder="Kort tekst (valgfritt)" value="${esc(x.navn || '')}" maxlength="200">${lovHtml(x)}</div>`).join('');
      kobleLov($('#lg-media', m.el), (fil, verdi) => { const x = v.media.find(y => y.fil === fil); if (x) { x.utstilling = verdi; x.utstillingAvLaerer = false; } });
      $$('#lg-media [data-i]', m.el).forEach(b => b.onclick = () => { v.media.splice(+b.dataset.i, 1); tegnMedia(); });
      $$('#lg-media [data-t]', m.el).forEach(t => t.oninput = () => { v.media[+t.dataset.t].navn = t.value; });
    };
    tegnMedia();

    const videoLengde = (fil) => new Promise(ok => {
      const vid = document.createElement('video'); vid.preload = 'metadata';
      const url = URL.createObjectURL(fil);
      vid.onloadedmetadata = () => { URL.revokeObjectURL(url); ok(vid.duration); };
      vid.onerror = () => { URL.revokeObjectURL(url); ok(0); };
      vid.src = url;
    });
    const lastOppFiler = async (filer) => {
      for (const fil of filer) {
        feil.textContent = '';
        if (fil.type.startsWith('video/')) {
          const sek = await videoLengde(fil);
          if (sek > LG_MAKS_VIDEO + 1) { feil.textContent = `Videoen er ${Math.round(sek)} sekunder. Den kan være maks ${LG_MAKS_VIDEO / 60} minutter.`; continue; }
        }
        laster++;
        const boks = document.createElement('div'); boks.className = 'w-last';
        boks.innerHTML = `${esc(fil.name)}<progress max="1" value="0"></progress>`;
        $('#lg-last', m.el).appendChild(boks);
        try {
          const r = await lastOpp(await forminskBilde(fil), p => { boks.querySelector('progress').value = p; });
          v.media.push({ fil: r.fil, type: r.type, navn: '', utstilling: !!r.utstilling }); tegnMedia();
        } catch (e) { feil.textContent = `${fil.name}: ${e.message}`; }
        boks.remove(); laster--;
      }
    };
    $('#lg-bilde', m.el).onclick = () => $('#lg-bildefil', m.el).click();
    $('#lg-video', m.el).onclick = () => $('#lg-videofil', m.el).click();
    $('#lg-bildefil', m.el).onchange = e => { lastOppFiler([...e.target.files]); e.target.value = ''; };
    $('#lg-videofil', m.el).onchange = e => { lastOppFiler([...e.target.files]); e.target.value = ''; };

    const lagre = async (status, lever = false) => {
      if (laster) { feil.textContent = 'Vent til opplastingen er ferdig.'; return; }
      const ut = { ...v, dato: f.dato.value || idag(), timer: f.timer.value === '' ? '' : Number(f.timer.value), gjort: f.gjort.value.trim(), bra: f.bra.value.trim(),
        vanskelig: f.vanskelig.value.trim(), neste: f.neste.value.trim(), kompmal: f.kompmal.value, status };
      if (status === 'ferdig') {
        if (!ut.gjort) { feil.textContent = '«Hva gjorde jeg i dag?» må fylles ut.'; f.gjort.focus(); return; }
        if (!ut.vurdering) { feil.textContent = 'Velg hvordan du synes det gikk (1–6).'; return; }
      }
      const r = await prov(() => ny ? post('/logger', ut) : put('/logger/' + logg.id, ut), feil);
      if (!r) return;
      if (lever) {
        const l = await prov(() => post('/logger/lever', { ider: [r.id] }), feil);
        if (!l) { lukk(true); toast('Loggen er lagret, men ble ikke levert. Prøv «Lever til læreren».', true); return; }
        toast('Loggen er lagret og levert til læreren.'); lukk(true); return;
      }
      toast(status === 'utkast' ? 'Utkastet er lagret.' : 'Loggen er lagret. Husk å levere når læreren skal se den.'); lukk(true);
    };
    f.onsubmit = e => { e.preventDefault(); lagre('ferdig', true); };
    $('[data-lagre]', m.el).onclick = () => lagre('ferdig');
    $('[data-utkast]', m.el).onclick = () => lagre('utkast');
    $('[data-avbryt]', m.el).onclick = () => lukk(false);
    const sb = $('[data-slett]', m.el);
    if (sb) sb.onclick = async () => {
      if (!await bekreft('Loggen og bildene i den slettes. Dette kan ikke angres.', { ja: 'Slett', fare: true })) return;
      if (await prov(() => slett('/logger/' + logg.id), feil)) { toast('Loggen er slettet.'); lukk(true); }
    };
  });
}

/* ============ Lærer: Lærerens oversikt ============ */
const ingenKlasserTekst = () => meg.rolle === 'admin' ? 'Ingen grupper ennå. Lag en gruppe under «Klasser og elever».'
  : 'Administratoren har ikke gitt deg tilgang til noen grupper ennå. Be om tilgang, eller lag en ny gruppe under «Klasser og elever».';
async function hentKlasser() { return (await prov(() => hent('/klasser'))) || []; }
/* Klassen læreren har valgt huskes mellom sidene (og til neste gang i samme nettleser) */
function velgKlasse(id) { valgtKlasse = id; try { localStorage.setItem('vektra.klasse', id); } catch {} }
function klasseVelger(alle) {
  const klasser = grupperAv(alle);
  if (!valgtKlasse) { try { valgtKlasse = localStorage.getItem('vektra.klasse') || ''; } catch {} }
  if (!klasser.some(k => k.id === valgtKlasse)) velgKlasse(klasser[0]?.id || '');
  return `<select id="velgklasse" class="klassevelger" title="Velg gruppe">${klasser.map(k => `<option value="${k.id}" ${k.id === valgtKlasse ? 'selected' : ''}>${esc(k.navn)}${k.venter ? ` · ${k.venter} venter` : ''}</option>`).join('')}</select>`;
}
async function visOversikt(elevId) {
  const klasser = await hentKlasser();
  if (!grupperAv(klasser).length) {
    $('#innhold').innerHTML = sidehode('Elevoversikt') + `<div class="tom">${ingenKlasserTekst()}</div>`;
    return;
  }
  const velger = klasseVelger(klasser);
  if (elevId) return visElevLogger(elevId);
  const rader = await prov(() => hent('/oversikt/' + valgtKlasse)) || [];
  const status = (r) => !r.siste ? st('Ingen leverte', 'hoy') : -dagerTil(r.siste) <= 7 ? st(`Siste ${visDato(r.siste)}`, 'ok') : st(`Siste ${visDato(r.siste)}`, 'gul');
  $('#innhold').innerHTML = sidehode('Elevoversikt', 'Hvem har levert logg, og hvem trenger en påminnelse? Klikk på en elev for å lese loggene og gi tilbakemelding.', velger) +
    kort(`Elever i ${esc(klasser.find(k => k.id === valgtKlasse)?.navn || '')}`, rader.length ? `<div class="w-tabell"><table><thead><tr><th>Elev</th><th>Status</th><th>Leverte logger</th><th>Snitt 1–6</th><th>Uten tilbakemelding</th></tr></thead><tbody>
      ${rader.map(r => `<tr class="klikk" data-elev="${r.id}" style="cursor:pointer"><td><div class="w-elevnavn">${elevAvatar(r, 30)}<b>${esc(r.navn)}</b></div>${r.status === 'stengt' ? ' ' + st('Stengt', 'hoy') : ''}</td><td>${status(r)}</td><td>${r.levert}</td>
        <td>${r.snitt ? tall(r.snitt) : '–'}</td><td>${r.utenTilbakemelding ? st(r.utenTilbakemelding, 'pa') : '0'}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="tom">Ingen godkjente elever i gruppa ennå.</div>');
  $('#velgklasse').onchange = e => { velgKlasse(e.target.value); visOversikt(); };
  $$('[data-elev]').forEach(tr => tr.onclick = () => visOversikt(tr.dataset.elev));
}
const dagerTil = (s) => s ? Math.round((new Date(s) - new Date(idag())) / 86400000) : null;

async function visElevLogger(elevId) {
  const logger = await prov(() => hent('/logger?elev=' + encodeURIComponent(elevId))) || [];
  let elever = await prov(() => hent('/elever?klasse=' + encodeURIComponent(valgtKlasse) + (meg.rolle === 'admin' ? '&tidligere=med' : ''))) || [];
  if (!elever.some(e => e.id === elevId)) elever = await prov(() => hent('/elever' + (meg.rolle === 'admin' ? '?tidligere=med' : ''))) || [];
  const elev = elever.find(e => e.id === elevId);
  const erAdmin = meg.rolle === 'admin';
  const navn = elev?.navn || logger[0]?.elevNavn || 'Elev';
  $('#innhold').innerHTML = (elev?.bilde ? `<div class="w-elevtopp">${elevAvatar(elev, 64)}</div>` : '') + sidehode(`Loggbok – ${navn}`, 'Her ser du loggene eleven har levert. Skriv en tilbakemelding og trykk «Lagre tilbakemelding».',
    `<button class="btn sek" id="tilbake">‹ Tilbake</button>${erAdmin && elev ? `<button class="btn fare" id="slettelev">Slett …</button>` : ''}`) +
    (elev?.arkivert ? `<div class="ut-testmodus" style="margin-bottom:14px">Tidligere elev: kontoen er slettet, men loggene er tatt vare på.</div>` : '') +
    (logger.length ? logger.map(l => loggKort(l, { laerer: true, admin: erAdmin })).join('') : '<div class="tom">Eleven har ikke levert noen logger ennå.</div>');
  $('#tilbake').onclick = () => elev?.arkivert ? gaaTil('klasser') : visOversikt();
  const se = $('#slettelev'); if (se) se.onclick = () => slettElevDialog(elev, () => visElevLogger(elevId), () => gaaTil('klasser'));
  $$('[data-slettlogg]').forEach(b => b.onclick = async () => {
    if (!await bekreft('Loggen slettes, med bildene og videoene i den. Er noe av det med i en utstilling, forsvinner det derfra også. Dette kan ikke angres.', { ja: 'Slett loggen', fare: true, tittel: 'Slette loggen?' })) return;
    if (await prov(() => slett('/admin/logger/' + b.dataset.slettlogg))) { toast('Loggen er slettet.'); visElevLogger(elevId); }
  });
  $$('[data-slettmedia]').forEach(b => b.onclick = async (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    if (!await bekreft('Bildet eller videoen slettes fra loggen (og fra utstillinger). Dette kan ikke angres.', { ja: 'Slett', fare: true, tittel: 'Slette?' })) return;
    if (await prov(() => slett('/admin/media/' + encodeURIComponent(b.dataset.slettmedia)))) { toast('Slettet.'); visElevLogger(elevId); }
  });
  $$('[data-lagretilbake]').forEach(b => b.onclick = async () => {
    const id = b.dataset.lagretilbake;
    const r = await prov(() => put(`/logger/${id}/tilbakemelding`, { tekst: $(`[data-tilbake="${id}"]`).value }));
    if (r) toast(r.tilbakemelding ? 'Tilbakemeldingen er lagret. Eleven ser den nå.' : 'Tilbakemeldingen er fjernet.');
  });
}

/* ============ Lærer: Klasser og elever ============ */
// Venstre: grupper (det dere jobber i) og klasser (bare klassekart). Høyre: elevene i det som er valgt.
let koeValg = '', koeMarker = '';
function velgKoe(id) { koeValg = id || ''; try { localStorage.setItem('vektra.koe', koeValg); } catch {} }
const kodeMelding = (kode) => `Hei!\n\nSlik kommer du i gang med VEKTRA:\n\n1. Gå til ${adresse()}\n2. Trykk «Ny elev? Registrer deg med gruppekoden»\n3. Skriv fornavnet ditt, e-posten din og gruppekoden: ${kode}\n4. Velg klassen du går i\n5. Velg et passord (minst 8 tegn)\n\nNår læreren har godkjent deg, kan du logge inn.\n\nHilsen ${meg.navn}`;

async function visKlasser() {
  const alle = await hentKlasser();
  const grupper = grupperAv(alle), klasser = klasserAv(alle);
  const erAdmin = meg.rolle === 'admin';
  if (!koeValg) { try { koeValg = localStorage.getItem('vektra.koe') || ''; } catch {} }
  if (!alle.some(k => k.id === koeValg)) velgKoe((alle.find(k => k.id === valgtKlasse) || grupper[0] || klasser[0])?.id);
  const k = alle.find(x => x.id === koeValg);
  const erGruppe = k && k.type !== 'klasse';
  if (erGruppe) velgKlasse(k.id);   // samme gruppe er valgt i Elevmappe

  const knapper = `<button class="btn sek" id="nyklasse">+ Ny klasse</button><button class="btn" id="nygruppe">+ Ny gruppe</button>`;
  const tekst = 'Grupper er det dere jobber i. Klasser brukes bare i klassekart.';
  if (!alle.length) {
    $('#innhold').innerHTML = sidehode('Klasser og elever', tekst, knapper) + `<div class="tom">${erAdmin ? 'Ingen grupper ennå. Trykk «+ Ny gruppe» for å lage den første, og «+ Ny klasse» for klassene.' : 'Du har ikke tilgang til noen grupper ennå. Be administratoren om tilgang, eller lag en ny gruppe.'}</div>`;
    $('#nygruppe').onclick = () => klasseSkjema(null, 'gruppe');
    $('#nyklasse').onclick = () => klasseSkjema(null, 'klasse');
    return;
  }

  const [elevRader, tidligere] = await Promise.all([
    k ? prov(() => hent('/elever?klasse=' + encodeURIComponent(k.id))) : [],
    erAdmin && erGruppe ? prov(() => hent(`/elever?klasse=${encodeURIComponent(k.id)}&tidligere=1`)) : []]);
  const radene = elevRader || [];
  const venter = erGruppe ? radene.filter(e => e.status === 'venter') : [];
  const elever = radene.filter(e => e.status !== 'venter');

  const listeKnapp = (x) => `<button class="w-listeknapp ${x.id === koeValg ? 'valgt' : ''}" data-koe="${x.id}"><span>${esc(x.navn)}</span>
    <span class="smaa">${x.aktive} ${x.aktive === 1 ? 'elev' : 'elever'}${x.venter && x.type !== 'klasse' ? ` · <b style="color:var(--orange)">${x.venter} venter</b>` : ''}</span></button>`;
  const venstre = `<div class="kort s4 w-koe-liste">
      <div class="kh"><h3>Grupper</h3></div>
      ${grupper.length ? grupper.map(listeKnapp).join('') : '<div class="smaa">Ingen grupper ennå.</div>'}
      <div class="kh" style="margin-top:18px"><h3>Klasser</h3><span class="smaa">bare klassekart</span></div>
      ${klasser.length ? klasser.map(listeKnapp).join('') : '<div class="smaa">Ingen klasser ennå. Lag klassene med «+ Ny klasse», så kan elevene velge dem når de registrerer seg.</div>'}
    </div>`;

  const gruppeValg = (valgt) => `${grupper.some(g => g.id === valgt) ? '' : `<option value="${esc(valgt || '')}" selected>${esc(alle.find(g => g.id === valgt)?.navn || '(annen gruppe)')}</option>`}${grupper.map(g => `<option value="${g.id}" ${g.id === valgt ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}`;
  const klasseValgHtml = (valgt) => `<option value="" ${!valgt ? 'selected' : ''}>Ingen klasse</option>${klasser.map(c => `<option value="${c.id}" ${c.id === valgt ? 'selected' : ''}>${esc(c.navn)}</option>`).join('')}`;
  const navnCelle = (e) => `<div class="w-elevnavn">${elevAvatar(e, 32)}<b>${esc(e.navn)}</b>${e.status === 'stengt' ? ' ' + st('Stengt', 'hoy') : ''}</div>`;

  let hoyre = '';
  if (!k) hoyre = `<div class="kort s8"><div class="tom">Velg en gruppe eller klasse.</div></div>`;
  else if (erGruppe) {
    hoyre = `<div class="kort s8">
      <div class="kh"><h3>Elever i ${esc(k.navn)} (${elever.length})</h3><div class="hoyre"><button class="lenkeknapp" data-endreklasse>Endre navn</button>${erAdmin ? '<button class="lenkeknapp fare" data-slettklasse>Slett gruppe</button>' : ''}</div></div>
      <div class="w-kodelinje">${k.kodeAktiv ? `<span class="smaa">Gruppekode</span><span class="w-kode liten">${esc(k.kode)}</span>
        <button class="btn sek liten" data-kodemelding>Melding til elevene</button>` : st('Gruppekoden er stengt', 'hoy')}
        <button class="btn sek liten" data-nykode>Ny kode</button><button class="btn sek liten" data-kodeav>${k.kodeAktiv ? 'Steng kode' : 'Åpne kode'}</button>
        ${k.skolear ? `<span class="smaa" style="margin-left:auto">Skoleår ${esc(k.skolear)}</span>` : ''}</div>
      ${venter.length ? `<div class="w-venter"><div class="w-venter-tittel">${venter.length === 1 ? '1 elev venter' : venter.length + ' elever venter'} på godkjenning</div>
        ${venter.map(e => `<div class="w-venter-rad"><input type="text" value="${esc(e.navn)}" data-vnavn="${e.id}" maxlength="60" title="Du kan rette navnet før du godkjenner">
          <span class="smaa w-ell">${esc(e.epost)}</span>
          <select class="w-rad-velger" data-vklasse="${e.id}" title="Klassen eleven valgte">${klasseValgHtml(e.stamklasseId)}</select>
          <div class="w-knapper"><button class="lenkeknapp" data-endreelev="${e.id}" title="Endre e-post">E-post</button><button class="btn liten" data-godkjenn="${e.id}">Godkjenn</button><button class="btn fare liten" data-avvis="${e.id}">Avvis</button></div></div>`).join('')}
        <div class="smaa" style="margin-top:6px">Sjekk at du kjenner igjen navnet og e-posten, og at klassen stemmer.</div></div>` : ''}
      ${elever.length ? `<div class="w-tabell"><table class="w-elevtabell"><thead><tr><th>Navn</th><th>E-post</th><th>Gruppe</th><th>Klasse</th><th></th></tr></thead><tbody>
        ${elever.map(e => `<tr data-elevrad="${e.id}"><td>${navnCelle(e)}</td><td class="smaa">${esc(e.epost)}</td>
          <td><select class="w-rad-velger" data-flytt="${e.id}" title="Flytt til en annen gruppe">${gruppeValg(e.klasseId)}</select></td>
          <td><select class="w-rad-velger" data-flyttk="${e.id}" title="Bytt klasse">${klasseValgHtml(e.stamklasseId)}</select></td>
          <td><div class="w-knapper"><button class="lenkeknapp" data-endreelev="${e.id}" title="Endre navn eller e-post">Endre</button><button class="lenkeknapp" data-bilde="${e.id}">${e.bilde ? 'Bytt bilde' : 'Bilde'}</button><button class="lenkeknapp" data-nullstill="${e.id}">Passord</button>
            <button class="lenkeknapp ${e.status === 'aktiv' ? '' : ''}" data-steng="${e.id}" data-status="${e.status}">${e.status === 'aktiv' ? 'Steng' : 'Åpne'}</button>${erAdmin ? `<button class="lenkeknapp fare" data-slettelev="${e.id}">Slett …</button>` : ''}</div></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="tom">Ingen godkjente elever i gruppa ennå. Gi elevene gruppekoden, så registrerer de seg selv.</div>'}
    </div>`;
  } else {
    hoyre = `<div class="kort s8">
      <div class="kh"><h3>Elever i klasse ${esc(k.navn)} (${elever.length})</h3><div class="hoyre"><button class="lenkeknapp" data-endreklasse>Endre navn</button>${erAdmin ? '<button class="lenkeknapp fare" data-slettklasse>Slett klasse</button>' : ''}</div></div>
      <div class="smaa" style="margin:-6px 0 12px">Klassen brukes bare i klassekart. Elevene velger klassen sin når de registrerer seg, og du kan bytte den her.</div>
      ${elever.length ? `<div class="w-tabell"><table class="w-elevtabell"><thead><tr><th>Navn</th><th>Gruppe</th><th>Klasse</th></tr></thead><tbody>
        ${elever.map(e => `<tr data-elevrad="${e.id}"><td>${navnCelle(e)}</td><td>${esc(alle.find(g => g.id === e.klasseId)?.navn || '–')}</td>
          <td><select class="w-rad-velger" data-flyttk="${e.id}" title="Bytt klasse">${klasseValgHtml(e.stamklasseId)}</select></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="tom">Ingen elever har valgt denne klassen ennå.</div>'}
    </div>`;
  }

  const tidligereKort = (tidligere || []).length ? kort(`Tidligere elever i ${esc(k.navn)} <span class="smaa">(bare du ser dette)</span>`, `<div class="w-tabell"><table><thead><tr><th>Navn</th><th>Konto slettet</th><th></th></tr></thead><tbody>
      ${tidligere.map(e => `<tr><td><div class="w-elevnavn">${elevAvatar(e, 30)}<b>${esc(e.navn)}</b></div></td><td>${st('Kontoen er slettet', 'gul')}</td>
        <td><div class="w-knapper"><button class="btn sek liten" data-tlogger="${e.id}">Se logger</button><button class="btn fare liten" data-slettelev="${e.id}">Slett …</button></div></td></tr>`).join('')}
      </tbody></table></div><div class="smaa" style="margin-top:8px">Innholdet du valgte å ta vare på da kontoen ble slettet. Slett det når det ikke trengs lenger.</div>`, 's12') : '';

  $('#innhold').innerHTML = sidehode('Klasser og elever', tekst, knapper) + `<div class="grid">${venstre}${hoyre}${tidligereKort}</div>`;

  if (koeMarker) { const rad = $(`[data-elevrad="${koeMarker}"]`); koeMarker = ''; if (rad) { rad.classList.add('w-marker'); rad.scrollIntoView({ block: 'center' }); } }
  const oppdater = async () => { sokData = null; await tegnMeny(true); visKlasser(); };
  $('#nygruppe').onclick = () => klasseSkjema(null, 'gruppe');
  $('#nyklasse').onclick = () => klasseSkjema(null, 'klasse');
  $$('[data-koe]').forEach(b => b.onclick = () => { velgKoe(b.dataset.koe); visKlasser(); });
  const eb = $('[data-endreklasse]'); if (eb) eb.onclick = () => klasseSkjema(k, k.type);
  const sk = $('[data-slettklasse]');
  if (sk) sk.onclick = async () => {
    if (erGruppe && (radene.length || (tidligere || []).length)) { info('Gruppa har elever', `<p>Flytt elevene til en annen gruppe (eller slett dem) før du sletter <b>${esc(k.navn)}</b>.</p>`); return; }
    if (!await bekreft(erGruppe ? `Gruppa <b>${esc(k.navn)}</b> slettes, med klassekart og makkerpar-regler for den.`
      : `Klassen <b>${esc(k.navn)}</b> slettes, med klassekart og makkerpar-regler for den. Elevene blir stående uten klasse, men beholder gruppa si.`, { ja: 'Slett', fare: true, tittel: erGruppe ? 'Slette gruppa?' : 'Slette klassen?' })) return;
    if (await prov(() => slett('/klasser/' + k.id))) { toast(`${k.navn} er slettet.`); velgKoe(''); oppdater(); }
  };
  $$('[data-bilde]').forEach(b => b.onclick = () => elevbildeDialog(elever.find(e => e.id === b.dataset.bilde), visKlasser));
  $$('[data-slettelev]').forEach(b => b.onclick = () => slettElevDialog([...elever, ...(tidligere || [])].find(e => e.id === b.dataset.slettelev), visKlasser, oppdater));
  $$('[data-tlogger]').forEach(b => b.onclick = () => visElevLogger(b.dataset.tlogger));
  $$('[data-godkjenn]').forEach(b => b.onclick = async () => {
    const id = b.dataset.godkjenn;
    const r = await prov(() => post(`/elever/${id}/godkjenn`, { navn: $(`[data-vnavn="${id}"]`).value, stamklasseId: $(`[data-vklasse="${id}"]`).value }));
    if (r) { toast(`${r.navn} er godkjent og kan logge inn.`); oppdater(); }
  });
  $$('[data-avvis]').forEach(b => b.onclick = async () => {
    if (!await bekreft('Kontoen slettes. Eleven kan registrere seg på nytt med gruppekoden.', { ja: 'Avvis', fare: true })) return;
    if (await prov(() => post(`/elever/${b.dataset.avvis}/avvis`))) { toast('Kontoen er avvist.'); oppdater(); }
  });
  const nk = $('[data-nykode]');
  if (nk) nk.onclick = async () => {
    if (!await bekreft('Den gamle koden slutter å virke. Elever som allerede er registrert, påvirkes ikke.', { ja: 'Lag ny kode', tittel: 'Ny gruppekode?' })) return;
    const r = await prov(() => post(`/klasser/${k.id}/ny-kode`));
    if (r) { info('Ny gruppekode', `<p>Den nye koden for ${esc(r.navn)} er:</p><p class="w-kode">${esc(r.kode)}</p>`, kodeMelding(r.kode)); visKlasser(); }
  };
  const km = $('[data-kodemelding]'); if (km) km.onclick = () => info(`Gruppekode for ${k.navn}`, `<p class="w-kode">${esc(k.kode)}</p>`, kodeMelding(k.kode));
  const ka = $('[data-kodeav]'); if (ka) ka.onclick = async () => { if (await prov(() => patch(`/klasser/${k.id}`, { kodeAktiv: !k.kodeAktiv }))) visKlasser(); };
  $$('[data-flytt]').forEach(s => s.onchange = async () => {
    const g = grupper.find(x => x.id === s.value);
    if (await prov(() => patch(`/elever/${s.dataset.flytt}`, { klasseId: s.value }))) { toast(`Eleven er flyttet til ${g?.navn || 'den nye gruppa'}.`); oppdater(); } else visKlasser();
  });
  $$('[data-flyttk]').forEach(s => s.onchange = async () => {
    const c = klasser.find(x => x.id === s.value);
    if (await prov(() => patch(`/elever/${s.dataset.flyttk}`, { stamklasseId: s.value }))) { toast(c ? `Eleven går nå i ${c.navn}.` : 'Eleven har ingen klasse.'); oppdater(); } else visKlasser();
  });
  $$('[data-steng]').forEach(b => b.onclick = async () => {
    const steng = b.dataset.status === 'aktiv';
    if (steng && !await bekreft('Eleven blir logget ut og kan ikke logge inn før du åpner kontoen igjen. Loggene blir liggende.', { ja: 'Steng', fare: true })) return;
    if (await prov(() => patch(`/elever/${b.dataset.steng}`, { status: steng ? 'stengt' : 'aktiv' }))) visKlasser();
  });
  $$('[data-endreelev]').forEach(b => b.onclick = () => {
    const e = [...elever, ...(venter || [])].find(x => x.id === b.dataset.endreelev); if (!e) return;
    const m = modal(`<h2>Endre elev</h2><p>Eleven logger inn med e-postadressen. Gi eleven beskjed hvis du endrer den.</p><form id="ee">
      <label class="felt"><span>Navn *</span><input type="text" name="navn" value="${esc(e.navn)}" maxlength="60" required></label>
      <label class="felt"><span>E-post *</span><input type="email" name="epost" value="${esc(e.epost)}" maxlength="200" required></label>
      <div class="laasfeil" id="eefeil"></div><div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">Lagre</button></div></form>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    $('#ee', m.el).onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target;
      const r = await prov(() => patch(`/elever/${e.id}`, { navn: f.navn.value, epost: f.epost.value }), $('#eefeil', m.el));
      if (!r) return;
      m.lukk(); sokData = null; toast(r.epost !== e.epost ? `E-posten er endret til ${r.epost}.` : 'Eleven er lagret.'); visKlasser();
    };
  });
  $$('[data-nullstill]').forEach(b => b.onclick = async () => {
    if (!await bekreft('Eleven får et midlertidig passord og må velge et nytt ved neste innlogging.', { ja: 'Lag nytt passord', tittel: 'Nytt passord?' })) return;
    const r = await prov(() => post(`/elever/${b.dataset.nullstill}/nullstill-passord`));
    const e = elever.find(x => x.id === b.dataset.nullstill) || {};
    if (r) info('Midlertidig passord', `<p>Gi eleven dette passordet:</p><p class="w-passord">${esc(r.midlertidigPassord)}</p><p>Eleven må velge et nytt passord ved neste innlogging.</p>`,
      `Hei ${fornavn(e.navn)}!\n\nDu har fått et nytt passord til VEKTRA.\n\nAdresse: ${adresse()}\nE-post: ${e.epost || ''}\nMidlertidig passord: ${r.midlertidigPassord}\n\nDu velger ditt eget passord når du logger inn.\n\nHilsen ${meg.navn}`);
  });
}

function klasseSkjema(k, type = 'gruppe') {
  const erKlasse = type === 'klasse';
  const aar = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const m = modal(`<h2>${k ? (erKlasse ? 'Endre klasse' : 'Endre gruppe') : (erKlasse ? 'Ny klasse' : 'Ny gruppe')}</h2>
    <p>${erKlasse ? 'Klassen brukes bare i klassekart. Elevene velger den selv når de registrerer seg.' : 'En gruppe er det dere jobber i. Elevene registrerer seg med gruppekoden.'}</p><form id="ks">
    <label class="felt"><span>Navn *</span><input type="text" name="navn" value="${esc(k?.navn || '')}" maxlength="60" placeholder="${erKlasse ? 'f.eks. 1BAA' : 'f.eks. Gruppe Thomas'}" required></label>
    <label class="felt"><span>Skoleår</span><input type="text" name="skolear" value="${esc(k?.skolear ?? `${aar}-${String(aar + 1).slice(2)}`)}" maxlength="20"></label>
    <div class="laasfeil" id="ksfeil"></div><div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">${k ? 'Lagre' : erKlasse ? 'Lag klasse' : 'Lag gruppe'}</button></div></form>`);
  $('[data-avbryt]', m.el).onclick = m.lukk;
  $('#ks', m.el).onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const r = await prov(() => k ? patch('/klasser/' + k.id, { navn: f.navn.value, skolear: f.skolear.value }) : post('/klasser', { navn: f.navn.value, skolear: f.skolear.value, type }), $('#ksfeil', m.el));
    if (!r) return;
    m.lukk(); sokData = null; velgKoe(r.id); visKlasser();
    if (!k && !erKlasse) info('Gruppa er laget', `<p>Gi elevene i ${esc(r.navn)} denne gruppekoden. De bruker den når de registrerer seg:</p><p class="w-kode">${esc(r.kode)}</p>`, kodeMelding(r.kode));
  };
}

/* ============ Admin: Lærere ============ */
async function visLaerere() {
  const [liste, klasser] = await Promise.all([prov(() => hent('/laerere')), hentKlasser()]);
  if (!liste) return;
  const kNavn = (id) => klasser.find(k => k.id === id)?.navn || '?';
  const chip = (id) => { const k = klasser.find(x => x.id === id); return `<span class="status ${k?.type === 'klasse' ? 'st-gul' : 'st-ny'}" title="${k?.type === 'klasse' ? 'Klasse (klassekart)' : 'Gruppe'}">${esc(kNavn(id))}</span>`; };
  const klasseCelle = (l) => l.rolle === 'admin' ? `<span class="smaa">Alle grupper og klasser</span>`
    : `<div class="w-chips">${l.klasser.length ? [...l.klasser].sort((a, b) => (klasser.find(x => x.id === a)?.type === 'klasse') - (klasser.find(x => x.id === b)?.type === 'klasse') || kNavn(a).localeCompare(kNavn(b), 'nb')).map(chip).join('') : st('Ingen tilgang', 'gul')}</div>`;
  $('#innhold').innerHTML = sidehode('Lærere', 'Bare administratoren kan lage lærerkontoer. Læreren får et midlertidig passord og må velge sitt eget første gang.',
    `<button class="btn" id="nylaerer">+ Ny lærer</button>`) +
    `<div class="grid">${kort('Lærerkontoer', `<div class="w-tabell"><table><thead><tr><th>Navn</th><th>E-post</th><th>Rolle</th><th>Tilgang</th><th>Status</th><th></th></tr></thead><tbody>
      ${liste.map(l => `<tr><td><b>${esc(l.navn)}</b></td><td>${esc(l.epost)}</td><td>${l.rolle === 'admin' ? 'Administrator' : 'Lærer'}</td>
        <td>${klasseCelle(l)}</td><td>${l.status === 'aktiv' ? st('Aktiv', 'ok') : st('Stengt', 'hoy')}</td>
        <td>${l.rolle === 'laerer' ? `<div class="w-knapper"><button class="btn sek liten" data-klasser="${l.id}">Tilgang (${l.klasser.length})</button><button class="btn fare liten" data-slettlaerer="${l.id}">Slett</button><button class="btn ${l.status === 'aktiv' ? 'fare' : 'sek'} liten" data-steng="${l.id}" data-status="${l.status}">${l.status === 'aktiv' ? 'Steng' : 'Åpne'}</button></div>` : ''}</td></tr>`).join('')}
    </tbody></table></div><div class="smaa" style="margin-top:10px;line-height:1.5">Du som administrator ser alltid alt. En lærer ser bare gruppene og klassene som er huket av for henne, og får selv tilgang til det hun lager. ${st('Gruppe', 'ny')} gir tilgang til elevene, loggene og utstillingen. ${st('Klasse', 'gul')} gir bare klassekart.</div>`)}</div>`;
  $$('[data-slettlaerer]').forEach(b => b.onclick = async () => {
    const l = liste.find(x => x.id === b.dataset.slettlaerer);
    if (!await bekreft(`Kontoen til <b>${esc(l.navn)}</b> slettes, og ${esc(fornavn(l.navn))} logges ut med en gang. Grupper, klasser, elever, tilbakemeldinger og utstillinger blir liggende. Dette kan ikke angres.`, { ja: 'Slett læreren', fare: true, tittel: 'Slette læreren?' })) return;
    if (await prov(() => slett('/laerere/' + l.id))) { toast(`${l.navn} er slettet.`); visLaerere(); }
  });
  $$('[data-klasser]').forEach(b => b.onclick = () => {
    const l = liste.find(x => x.id === b.dataset.klasser);
    const valgt = new Set(l.klasser);
    const boks = (k) => `<label class="w-lov" style="font-size:14px;color:var(--text)"><input type="checkbox" value="${k.id}" ${valgt.has(k.id) ? 'checked' : ''}><span><b>${esc(k.navn)}</b> <span class="smaa">${esc(k.skolear || '')} · ${k.aktive} elever</span></span></label>`;
    const sortert = (l) => [...l].sort((a, b) => a.navn.localeCompare(b.navn, 'nb', { numeric: true }));
    const g = sortert(grupperAv(klasser)), c = sortert(klasserAv(klasser));
    const m = modal(`<h2>Tilgang for ${esc(l.navn)}</h2><p>Huk av det ${esc(fornavn(l.navn))} skal ha tilgang til.</p>
      ${klasser.length ? `<div id="lk">
        <div class="av-skille">Grupper <span class="smaa">– elever, logger, utstilling, klassekart og bilder</span></div><div class="kk-fravaer">${g.map(boks).join('') || '<div class="smaa">Ingen grupper.</div>'}</div>
        <div class="av-skille">Klasser <span class="smaa">– bare klassekart og makkerpar</span></div><div class="kk-fravaer">${c.map(boks).join('') || '<div class="smaa">Ingen klasser.</div>'}</div></div>
        <div class="w-knapper" style="justify-content:flex-start;margin-top:10px"><button type="button" class="btn sek liten" data-alle>Alle</button><button type="button" class="btn sek liten" data-ingen>Ingen</button></div>`
        : '<div class="tom">Ingen grupper eller klasser ennå.</div>'}
      <div class="laasfeil" id="lkfeil"></div><div class="knapper"><button class="btn sek" data-avbryt>Avbryt</button><button class="btn" data-lagre>Lagre</button></div>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    const alle = $('[data-alle]', m.el), ingen = $('[data-ingen]', m.el);
    if (alle) alle.onclick = () => $$('#lk input', m.el).forEach(i => i.checked = true);
    if (ingen) ingen.onclick = () => $$('#lk input', m.el).forEach(i => i.checked = false);
    $('[data-lagre]', m.el).onclick = async () => {
      const ny = $$('#lk input', m.el).filter(i => i.checked).map(i => i.value);
      if (await prov(() => put(`/laerere/${l.id}/klasser`, { klasser: ny }), $('#lkfeil', m.el))) { m.lukk(); toast(`${fornavn(l.navn)} har nå tilgang til ${ny.length === 1 ? '1 gruppe eller klasse' : ny.length + ' grupper og klasser'}.`); visLaerere(); }
    };
  });
  $('#nylaerer').onclick = () => {
    const m = modal(`<h2>Ny lærer</h2><form id="nl"><label class="felt"><span>Navn *</span><input type="text" name="navn" maxlength="60" required></label>
      <label class="felt"><span>E-post *</span><input type="email" name="epost" required></label>
      <div class="laasfeil" id="nlfeil"></div><div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">Lag lærer</button></div></form>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    $('#nl', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const r = await prov(() => post('/laerere', { navn: f.navn.value, epost: f.epost.value }), $('#nlfeil', m.el));
      if (r) { m.lukk(); visLaerere(); info('Læreren er laget', `<p>Gi ${esc(r.bruker.navn)} dette midlertidige passordet:</p><p class="w-passord">${esc(r.midlertidigPassord)}</p><p>Passordet må byttes ved første innlogging. Husk å gi læreren tilgang til grupper og klasser med knappen «Tilgang».</p>`,
        `Hei ${fornavn(r.bruker.navn)}!\n\nDu har fått en lærerkonto i VEKTRA.\n\nAdresse: ${adresse()}\nE-post: ${r.bruker.epost}\nMidlertidig passord: ${r.midlertidigPassord}\n\nDu velger ditt eget passord første gang du logger inn.\n\nHilsen ${meg.navn}`); }
    };
  };
  $$('[data-steng]').forEach(b => b.onclick = async () => {
    if (await prov(() => patch(`/laerere/${b.dataset.steng}`, { status: b.dataset.status === 'aktiv' ? 'stengt' : 'aktiv' }))) visLaerere();
  });
}

/* ============ Slett elev / elevinnhold (bare admin) ============ */
async function slettElevDialog(e, etterDel, etterAlt) {
  const inn = await prov(() => hent(`/admin/elever/${e.id}/innhold`));
  if (!inn) return;
  const tidligere = !!e.arkivert;
  const valg = (navn, tittel, tekst, tom) => `<label class="w-lov sl-valg ${tom ? 'tom' : ''}" style="font-size:14px;color:var(--text)"><input type="checkbox" data-sl="${navn}" ${tom ? 'disabled' : ''}>
    <span><b>${tittel}</b><br><span class="smaa">${tekst}</span></span></label>`;
  const m = modal(`<h2>Slett ${tidligere ? 'innhold fra tidligere elev' : 'elev eller innhold'}: ${esc(e.navn)}</h2>
    <p>Huk av det som skal slettes. Det du ikke huker av, blir tatt vare på.</p>
    <div class="sl-liste">
      ${valg('logger', `Logger (${inn.logger})`, `${inn.leverte} levert · ${inn.bilder} bilder og ${inn.videoer} videoer${inn.bytes ? ` (${storrelse(inn.bytes)})` : ''}. Fjernes også fra utstillinger.`, !inn.logger && !inn.bilder && !inn.videoer)}
      ${valg('elevbilde', 'Elevbildet', inn.elevbilde ? 'Bildet du har lastet opp av eleven.' : 'Eleven har ikke bilde.', !inn.elevbilde)}
      ${valg('avvik', `Avvik (${inn.avvik})`, inn.avvik ? 'Avvik eleven har meldt, med bildene. Gruppa ser dem, så tenk deg om før du sletter.' : 'Eleven har ikke meldt noen avvik.', !inn.avvik)}
      ${valg('risiko', `Risikovurderinger (${inn.risiko})`, inn.risiko ? `Vurderinger eleven har laget.${inn.risikoFelles ? ` ${inn.risikoFelles} av dem er felles og blir liggende for de andre som er med.` : ''}` : 'Eleven har ikke laget noen risikovurderinger.', !inn.risiko)}
      ${tidligere ? '' : valg('konto', 'Kontoen', 'Eleven logges ut og kan ikke logge inn igjen. Beholder du logger, flyttes eleven til «Tidligere elever».', false)}
      <div class="smaa sl-kommer">Verktøyopplæring kommer her når den modulen er flyttet til nettversjonen.</div>
    </div>
    <div class="smaa" style="margin-top:10px;line-height:1.5">Det som slettes, ligger fortsatt i sikkerhetskopiene til de rulleres bort (7 dager på serveren, 90 dager på USB-disken).</div>
    <div class="laasfeil" id="slfeil"></div>
    <div class="knapper"><button class="btn sek" data-avbryt>Avbryt</button><button class="btn fare" data-slett disabled>Slett valgte</button></div>`);
  const knapp = $('[data-slett]', m.el);
  const valgt = () => Object.fromEntries($$('[data-sl]', m.el).map(i => [i.dataset.sl, i.checked]));
  $$('[data-sl]', m.el).forEach(i => i.onchange = () => { knapp.disabled = !Object.values(valgt()).some(Boolean); });
  $('[data-avbryt]', m.el).onclick = m.lukk;
  knapp.onclick = async () => {
    const v = valgt();
    if (tidligere) v.konto = true;   // tidligere elev: blir helt borte når alt er slettet
    const deler = [v.logger && 'loggene', v.elevbilde && 'elevbildet', v.risiko && 'risikovurderingene', v.avvik && 'avvikene', v.konto && !tidligere && 'kontoen'].filter(Boolean);
    m.lukk();
    if (!await bekreft(`Du sletter ${deler.join(', ').replace(/, ([^,]*)$/, ' og $1') || 'det valgte'} for <b>${esc(e.navn)}</b>. Dette kan ikke angres.`, { ja: 'Slett', fare: true, tittel: 'Er du helt sikker?' })) return;
    const r = await prov(() => post(`/admin/elever/${e.id}/slett`, v));
    if (!r) return;
    if (r.slettet.includes('konto')) { toast(`${e.navn} er slettet helt.`); etterAlt?.(); }
    else if (r.slettet.includes('konto-tidligere')) { toast(`Kontoen er slettet. ${e.navn} står under «Tidligere elever» med det som ble tatt vare på.`); etterAlt?.(); }
    else { toast('Det valgte er slettet.'); etterDel?.(); }
  };
}

/* ============ Elevbilde (lærer laster opp, med samtykke) ============ */
// Bildet beskjæres til et kvadrat og gjøres mindre i nettleseren før det sendes (raskere og mindre lagring).
function lagKvadrat(fil, str = 480) {
  return new Promise((ok, nei) => {
    const url = URL.createObjectURL(fil), img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
      c.width = c.height = Math.min(str, s);
      c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? ok(b) : nei(new Error('Kunne ikke lese bildet.')), 'image/jpeg', 0.86);
    };
    img.onerror = () => { URL.revokeObjectURL(url); nei(new Error('Kunne ikke lese bildet. Prøv JPG eller PNG.')); };
    img.src = url;
  });
}
function elevbildeDialog(e, etter) {
  let blob = null;
  const m = modal(`<h2>Bilde av ${esc(e.navn)}</h2>
    <div class="w-bildevalg"><div id="eb-forh">${elevAvatar(e, 120)}</div>
      <div><input type="file" id="eb-fil" accept="image/*" hidden><button type="button" class="btn sek" id="eb-velg">Velg eller ta bilde</button>
        <p class="smaa" style="line-height:1.5;margin:10px 0 0">Bildet beskjæres til et kvadrat. Bare lærere ser det – i klassekart, makkerpar, elevlister og på utskrift. Eleven ser sitt eget bilde under Min konto og kan fjerne det.</p></div></div>
    <label class="w-lov" style="font-size:13.5px;color:var(--text);margin-top:14px"><input type="checkbox" id="eb-ja"><span><b>Eleven har sagt ja</b> til at bildet brukes i VEKTRA. Det lagres at du bekreftet det, og når.</span></label>
    <div class="laasfeil" id="eb-feil"></div>
    <div class="knapper">${e.bilde ? '<button type="button" class="btn fare" id="eb-fjern" style="margin-right:auto">Fjern bildet</button>' : ''}<button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn" id="eb-lagre" disabled>Lagre bildet</button></div>`);
  const feilEl = $('#eb-feil', m.el), lagreBtn = $('#eb-lagre', m.el);
  const oppdaterKnapp = () => { lagreBtn.disabled = !(blob && $('#eb-ja', m.el).checked); };
  $('[data-avbryt]', m.el).onclick = m.lukk;
  $('#eb-velg', m.el).onclick = () => $('#eb-fil', m.el).click();
  $('#eb-ja', m.el).onchange = oppdaterKnapp;
  $('#eb-fil', m.el).onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    feilEl.textContent = '';
    try { blob = await lagKvadrat(f); $('#eb-forh', m.el).innerHTML = `<img class="kk-ava" src="${URL.createObjectURL(blob)}" style="width:120px;height:120px" alt="">`; }
    catch (x) { feilEl.textContent = x.message; blob = null; }
    oppdaterKnapp();
  };
  lagreBtn.onclick = async () => {
    lagreBtn.disabled = true; feilEl.textContent = '';
    try {
      const r = await fetch(`/api/elever/${e.id}/bilde`, { method: 'POST', headers: { 'X-VEKTRA': '1', 'X-Samtykke': 'ja', 'Content-Type': 'image/jpeg' }, body: blob, credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.feil || 'Opplastingen feilet.');
      m.lukk(); toast('Bildet er lagret.'); etter?.();
    } catch (x) { feilEl.textContent = x.message; lagreBtn.disabled = false; }
  };
  const fj = $('#eb-fjern', m.el);
  if (fj) fj.onclick = async () => {
    if (await prov(() => slett(`/elever/${e.id}/bilde`), feilEl)) { m.lukk(); toast('Bildet er fjernet.'); etter?.(); }
  };
}

/* ============ Admin: Oppdateringer ============ */
const tidTekst = (iso) => { if (!iso) return '–'; const d = new Date(iso); return `${visDato(d.toISOString().slice(0, 10))} kl. ${d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' })}`; };
async function visOppdateringer() {
  const r = await prov(() => hent('/admin/oppdatering'));
  if (!r) return;
  const k = r.kjorer, g = r.github, s = r.status;
  const nye = g?.nye || [];
  const oppdatert = g && k && !nye.length;
  const statusHtml = s ? `<div class="smaa" style="margin-top:10px">Siste oppdatering: ${s.status === 'ok' ? st('OK', 'ok') : s.status === 'feil' ? st('Feilet', 'hoy') : st('Pågår', 'pa')} ${esc(s.melding)} · ${tidTekst(s.tid)}</div>` : '';
  $('#innhold').innerHTML = sidehode('Oppdateringer', 'Hent nye versjoner av VEKTRA fra GitHub til serveren. Dataene (kontoer, logger, bilder) blir liggende.',
    `<button class="btn sek" id="sjekk">Sjekk på nytt</button>`) + `<div class="grid">` +
    kort('Versjon på serveren', (k ? `<div class="stor" style="font-size:22px">${esc(k.melding)}</div>
      <div class="smaa" style="margin-top:6px">VEKTRA <b>${esc(r.versjon || '')}</b> · bygg ${esc(k.sha.slice(0, 7))} · lagt ut ${tidTekst(k.dato)}</div>${statusHtml}`
      : `<div class="tom">Ukjent versjon. Kjør installasjonsskriptet på nytt én gang, så vises den her.</div>${statusHtml}`) +
      (r.forrige?.sha ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--line)"><div class="smaa">Forrige versjon: <b>${esc(r.forrige.melding || r.forrige.sha.slice(0, 7))}</b></div>
        <div class="w-knapper" style="justify-content:flex-start;margin-top:8px"><button class="btn sek liten" id="tilbake" ${r.venter ? 'disabled' : ''}>↶ Gå tilbake til forrige versjon</button></div>
        <div class="smaa" style="margin-top:6px">Bruk denne hvis noe ikke virker etter en oppdatering. Dataene blir liggende.</div></div>` : ''), 's6') +
    kort('Nytt på GitHub', r.githubFeil ? `<div class="tom">${esc(r.githubFeil)}</div>`
      : oppdatert ? `<div class="tom">${st('Oppdatert', 'ok')}<br>Serveren har den nyeste versjonen.</div>`
      : `${nye.length ? `<div class="smaa" style="margin-bottom:8px">${nye.length === 1 ? '1 endring' : nye.length + ' endringer'} er klare:</div>
          <table><tbody>${nye.slice(0, 15).map(c => `<tr><td><b>${esc(c.melding)}</b></td><td style="white-space:nowrap">${tidTekst(c.dato)}</td></tr>`).join('')}</tbody></table>
          ${nye.length > 15 ? `<div class="smaa" style="margin-top:6px">… og ${nye.length - 15} til</div>` : ''}`
        : g?.siste ? `<div class="smaa">Nyeste på GitHub: <b>${esc(g.siste.melding)}</b> · ${tidTekst(g.siste.dato)}</div>` : ''}
        <div class="w-knapper" style="justify-content:flex-start;margin-top:14px"><button class="btn" id="oppdater" ${r.venter ? 'disabled' : ''}>${r.venter ? 'Venter på oppdatering …' : 'Oppdater nå'}</button></div>
        <div class="smaa" style="margin-top:8px">VEKTRA starter på nytt. Det tar omtrent 5–10 sekunder, og de som er inne, blir ikke logget ut.</div>`, 's6') + `</div>`;
  $('#sjekk').onclick = () => visOppdateringer();
  const kjor = async (tilbake, knapp) => {
    const spm = tilbake ? ['VEKTRA går tilbake til versjonen før siste oppdatering og starter på nytt. Dataene blir liggende.', 'Gå tilbake', 'Gå tilbake til forrige versjon?']
      : ['VEKTRA henter den nye versjonen og starter på nytt. Det tar noen sekunder.', 'Oppdater nå', 'Oppdatere VEKTRA?'];
    if (!await bekreft(spm[0], { ja: spm[1], tittel: spm[2] })) return;
    if (!await prov(() => post('/admin/oppdatering', { tilbake }))) return;
    knapp.disabled = true; knapp.textContent = tilbake ? 'Går tilbake …' : 'Oppdaterer …';
    const klikk = Date.now() - 5000;   // litt slingringsmonn for klokka på serveren
    for (let i = 0; i < 45; i++) {
      await new Promise(ok => setTimeout(ok, 2000));
      const ny = await hent('/admin/oppdatering').catch(() => null);
      const ferdig = ny && !ny.venter && ny.status && new Date(ny.status.tid).getTime() > klikk && ny.status.status !== 'oppdaterer';
      if (ferdig) {
        if (ny.status?.status === 'feil') { toast(ny.status.melding, true); visOppdateringer(); return; }
        toast(tilbake ? 'VEKTRA er tilbake på forrige versjon. Siden lastes inn på nytt.' : 'VEKTRA er oppdatert. Siden lastes inn på nytt.'); setTimeout(() => location.reload(), 1200); return;
      }
    }
    toast('Det tar lang tid. Sjekk at vakt-tjenesten er installert (kjør installasjonsskriptet på nytt).', true); visOppdateringer();
  };
  const knapp = $('#oppdater');
  if (knapp) knapp.onclick = () => kjor(false, knapp);
  const tb = $('#tilbake');
  if (tb) tb.onclick = () => kjor(true, tb);
}

/* ============ Min konto ============ */
function visKonto() {
  $('#innhold').innerHTML = sidehode('Min konto') + `<div class="grid">` +
    kort('Konto', `<table><tbody><tr><td>Navn</td><td><b>${esc(meg.navn)}</b></td></tr><tr><td>E-post</td><td><b>${esc(meg.epost)}</b></td></tr>
      <tr><td>Rolle</td><td><b>${meg.rolle === 'elev' ? 'Elev' : meg.rolle === 'admin' ? 'Lærer · administrator' : 'Lærer'}</b></td></tr>
      ${minKlasse ? `<tr><td>Gruppe</td><td><b>${esc(minKlasse.navn)}</b></td></tr>` : ''}${meg.rolle === 'elev' ? `<tr><td>Klasse</td><td><b>${esc(minStamklasse?.navn || 'Ikke valgt – spør læreren')}</b></td></tr>` : ''}</tbody></table>
      <div class="w-knapper" style="margin-top:14px;justify-content:flex-start"><button class="btn sek" id="byttpw">Bytt passord</button><button class="btn sek" id="ut2">Logg ut</button></div>`, 's6') +
    (meg.rolle === 'elev' ? kort('Utstilling', `<label class="w-lov" style="font-size:13px"><input type="checkbox" id="utststd" ${meg.utstStandard ? 'checked' : ''}>
      <span>Kryss av «Kan brukes i utstilling» av seg selv på nye bilder og videoer</span></label>
      <p class="smaa" style="line-height:1.6;margin:10px 0 0">Læreren kan vise bilder og videoer fra loggen din i en utstilling, for eksempel på åpen dag. Navnet ditt vises aldri. Du kan alltid ta bort haken på et bilde i loggboka.</p>`, 's6') : '') +
    (meg.rolle === 'elev' && meg.bilde ? kort('Bildet ditt', `<div class="w-elevnavn">${elevAvatar(meg, 72)}<p class="smaa" style="line-height:1.6;margin:0">Læreren har lagt inn dette bildet av deg etter at du sa ja. Bare lærerne ser det, i klassekart og elevlister. Du kan fjerne det når som helst.</p></div>
      <div class="w-knapper" style="justify-content:flex-start;margin-top:12px"><button class="btn fare liten" id="fjernbilde">Fjern bildet mitt</button></div>`, 's6') : '') +
    kort('Om VEKTRA på nett', `<p class="smaa" style="line-height:1.6">Alt du lagrer her, lagres på VEKTRA-serveren. Du trenger ikke installere noe, og du kan bruke PC, Mac, Chromebook, nettbrett eller mobil.${meg.rolle === 'elev' ? ' Glemt passordet? Spør læreren om et nytt.' : ''}</p>`, 's6') + `</div>`;
  $('#byttpw').onclick = () => visByttPassord(false);
  $('#ut2').onclick = loggUt;
  const fb = $('#fjernbilde');
  if (fb) fb.onclick = async () => {
    if (!await bekreft('Bildet slettes fra VEKTRA. Læreren ser bare initialene dine etterpå.', { ja: 'Fjern bildet', fare: true })) return;
    if (await prov(() => slett('/meg/bilde'))) { meg.bilde = null; toast('Bildet er fjernet.'); visKonto(); }
  };
  const std = $('#utststd');
  if (std) std.onchange = async () => {
    const r = await prov(() => patch('/meg', { utstStandard: std.checked }));
    if (r) { meg = r.bruker; toast(std.checked ? 'Nye bilder krysses av for utstilling.' : 'Nye bilder krysses ikke av.'); } else std.checked = !std.checked;
  };
}

/* ============ Start ============ */
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (meg && SIDER[h] && SIDER[h].vis() && h !== aktiv) gaaTil(h); });
startApp();
