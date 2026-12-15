/* VEKTRA i nettleseren – Prosjektledelse: Prosjekter og Oppgavetavle (Tavle, Gantt og Liste).
   Samme oppsett som «Ledelse av prosjekter» i VEKTRA 1.22. Et prosjekt hører til én gruppe:
   alle elevene i gruppa ser prosjektet og kan endre det og lage oppgaver. Elever kan lese andre gruppers prosjekter (gruppevalget øverst). */
'use strict';

const P_STATUS = ['Planlagt', 'Pågår', 'På vent', 'Ferdig'];
const P_STATUS_KL = { 'Planlagt': 'ny', 'Pågår': 'pa', 'På vent': 'gul', 'Ferdig': 'ok' };
const KOLONNER = [['gjore', 'Å gjøre', 'var(--blue2)'], ['pagar', 'Pågår', 'var(--orange)'], ['ferdig', 'Ferdig', 'var(--green)']];
const KOL_FARGE = { gjore: '#5b8cff', pagar: '#ff8a3d', ferdig: '#3ee08f' };
const P_FARGER = ['#5b8cff', '#a35cff', '#ff3d7f', '#3ee08f', '#ff8a3d', '#33d6ff', '#ffd23d'];
let PL = { prosjekter: [], oppgaver: [], personer: {}, grupper: {}, kanLage: false, mineGrupper: [], risikoMerker: {}, vurderinger: [] };
let lpFilter = '';
let lpVisning = 'tavle';
try { lpVisning = localStorage.getItem('vektra.lpvisning') || 'tavle'; lpFilter = localStorage.getItem('vektra.lpfilter') || ''; } catch {}
const huskLp = () => { try { localStorage.setItem('vektra.lpvisning', lpVisning); localStorage.setItem('vektra.lpfilter', lpFilter); } catch {} };

// Henter alt man kan lese, og viser det som hører til gruppevalget øverst (felles for Prosjektledelse).
// PL.redigerbare = prosjektene man kan jobbe i (elever: bare sin egen gruppe).
async function plHent() {
  const r = await prov(() => hent('/prosjekter')); if (!r) return false;
  PL = r;
  const f = plgFilter(PL.valgGrupper || [], PL.minGruppe || '');
  PL.alleProsjekter = r.prosjekter;
  PL.prosjekter = plSortert(r.prosjekter.filter(p => f(p.gruppeId)));
  const ider = new Set(PL.prosjekter.map(p => p.id));
  PL.oppgaver = r.oppgaver.filter(o => ider.has(o.prosjektId));
  PL.redigerbare = PL.prosjekter.filter(p => p.kanEndre);
  return true;
}
// rekkefølge: gruppe for gruppe (når flere vises), så plassen lærerne har gitt (standard: tall stigende, så a–å)
const plNavnSort = new Intl.Collator('nb', { numeric: true, sensitivity: 'base' });
const plSortert = (liste) => [...liste].sort((a, b) => (a.gruppeId === b.gruppeId ? 0 : plNavnSort.compare(plGruppeNavn(a.gruppeId), plGruppeNavn(b.gruppeId))) || a.rekkefolge - b.rekkefolge);
const plKanEndre = (pid) => !!PL.alleProsjekter?.find(p => p.id === pid)?.kanEndre;
const plLaas = (pid) => plKanEndre(pid) ? '' : '<span class="laast-ikon" title="Andre gruppers prosjekt: bare lese">🔒</span>';
const plVerktoy = (knapper) => plgVelger(PL.valgGrupper || [], PL.minGruppe || '') + knapper;
const plTopp = () => plgBanner(PL.valgGrupper || [], PL.minGruppe || '');
function plKoblTopp(tegn) { plgKobl(tegn); plgKoblBanner(tegn, PL.minGruppe || ''); }

/* ---------- hjelpere (som i 1.22) ---------- */
const prosjektFarge = (p) => P_FARGER[Math.max(0, PL.prosjekter.indexOf(p)) % P_FARGER.length];
const oppgFremdrift = o => o.fremdrift !== undefined && o.fremdrift !== '' && o.fremdrift !== null ? +o.fremdrift : (o.kolonne === 'ferdig' ? 100 : 0);
function prosjektFremdrift(p) {
  const o = PL.oppgaver.filter(x => x.prosjektId === p.id);
  if (!o.length) return p.status === 'Ferdig' ? 100 : 0;
  return Math.round(o.reduce((sum, x) => sum + oppgFremdrift(x), 0) / o.length);
}
/* Holder status og fremdrift i takt: 100 % = ferdig, ferdig = 100 %, over 0 % betyr at oppgaven er i gang */
function synkFremdrift(o, endret) {
  if (endret === 'fremdrift') {
    if (o.fremdrift === 100) o.kolonne = 'ferdig';
    else if (o.fremdrift > 0 && o.kolonne !== 'pagar') o.kolonne = 'pagar';
    else if (o.fremdrift === 0 && o.kolonne === 'ferdig') o.kolonne = 'pagar';
  } else {
    if (o.kolonne === 'ferdig') o.fremdrift = 100;
    else if (o.kolonne === 'gjore' && oppgFremdrift(o) === 100) o.fremdrift = 0;
    else if (o.kolonne === 'pagar' && oppgFremdrift(o) === 100) o.fremdrift = 90;
  }
}
function fristTekst(dato, ferdig) {
  if (!dato) return '–';
  const n = dagerTil(dato);
  if (ferdig) return visDato(dato);
  if (n < 0) return `${visDato(dato)} ${st(`${-n} d over`, 'hoy')}`;
  if (n <= 3) return `${visDato(dato)} ${st(n === 0 ? 'i dag' : `om ${n} d`, 'pa')}`;
  return visDato(dato);
}
const fremdriftBar = (p, f) => `<div style="display:flex;align-items:center;gap:8px;min-width:120px"><div class="bar" style="flex:1"><span style="width:${p}%;background:${f};box-shadow:0 0 8px ${f}"></span></div><span class="smaa">${p}%</span></div>`;
const leggDager = (s, n) => { const t = new Date(s + 'T12:00:00'); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); };
const dagerMellom = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
const oppgStart = o => o.start || o.frist || '';
const oppgSlutt = o => o.frist || o.start || '';
function personNavn(id) {
  if (!id) return '';
  for (const l of Object.values(PL.personer)) { const x = l.find(p => p.id === id); if (x) return x.navn; }
  return '';
}
const plGruppeNavn = (id) => PL.grupper[id] || "–";
/* 🛡 risiko før → etter for en oppgave som er koblet til en risikovurdering (som i 1.22) */
function risikoMerke(o) {
  const m = PL.risikoMerker?.[o.id];
  if (!m) return '';
  if (!m.rader) return `<button class="risikolenke" data-risiko="${o.id}" title="Åpne risikovurderingen">🛡 Ikke vurdert</button>`;
  return `<button class="risikolenke" data-risiko="${o.id}" title="Risiko før → etter tiltak. Klikk for å åpne">🛡 ${rBoks(m.for)} → ${rBoks(m.etter)}</button>`;
}
function koblRisikoMerker(rot) {
  rot.addEventListener('click', e => {
    const b = e.target.closest('[data-risiko]'); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const m = PL.risikoMerker?.[b.dataset.risiko]; if (!m) return;
    if (!m.kanApne) { toast('Bare de som er med på risikovurderingen, kan åpne den.', true); return; }
    apneVurdering(m.risikoId);
  }, true);
}

/* ---------- skjema-dialog (som i 1.22) ---------- */
// felt: [{navn, etikett, type:'text'|'date'|'select'|'textarea', verdi, valg:[[verdi,tekst]], kreves, halv, kvart}]
function plSkjema({ tittel, felt, slett, etter, kunLese }) {
  return new Promise(res => {
    const inn = felt.map(f => {
      const v = f.verdi ?? '';
      let k;
      if (f.type === 'select') k = `<select name="${f.navn}">${f.valg.map(([val, t]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
      else if (f.type === 'textarea') k = `<textarea name="${f.navn}">${esc(v)}</textarea>`;
      else k = `<input type="${f.type || 'text'}" name="${f.navn}" value="${esc(v)}" ${f.type === 'text' || !f.type ? 'maxlength="200"' : ''}>`;
      const bredde = f.kvart ? 'calc(25% - 6px)' : f.halv ? 'calc(50% - 6px)' : '';
      return `<label class="felt pl-felt" style="${bredde ? `display:inline-block;width:${bredde};margin-right:6px;vertical-align:top` : ''}"><span>${esc(f.etikett)}${f.kreves ? ' *' : ''}</span>${k}</label>`;
    }).join('');
    const m = modal(`<h2>${esc(tittel)}${kunLese ? ' <span class="smaa">🔒 bare lese</span>' : ''}</h2><form id="plskjema">${inn}<div class="laasfeil" id="plfeil"></div>
      <div class="knapper">${slett && !kunLese ? '<button type="button" class="btn fare" data-slett style="margin-right:auto">Slett</button>' : ''}
      <button type="button" class="btn sek" data-avbryt>${kunLese ? 'Lukk' : 'Avbryt'}</button>${kunLese ? '' : '<button class="btn" type="submit">Lagre</button>'}</div></form>`, { bred: true });
    const f = $('#plskjema', m.el);
    if (etter && !kunLese) etter(f);
    if (kunLese) f.querySelectorAll('input,select,textarea').forEach(e => { e.disabled = true; });
    f.onsubmit = async e => {
      e.preventDefault();
      const ut = {};
      for (const fe of felt) {
        const val = f.elements[fe.navn].value.trim();
        if (fe.kreves && !val) { $('#plfeil', m.el).textContent = `«${fe.etikett}» må fylles ut.`; f.elements[fe.navn].focus(); return; }
        ut[fe.navn] = val;
      }
      if (kunLese) { m.lukk(); res(null); return; }
      m.lukk(); res(ut);
    };
    $('[data-avbryt]', m.el).onclick = () => { m.lukk(); res(null); };
    const sb = $('[data-slett]', m.el);
    if (sb) sb.onclick = async () => { m.lukk(); if (await bekreft(slett.tekst, { ja: 'Slett', fare: true })) await slett.fn(); res(null); };
  });
}
const personValg = (gruppe) => [['', '– Ingen –'], ...(PL.personer[gruppe] || []).map(p => [p.id, p.navn + (p.rolle === 'elev' ? '' : ' (lærer)')])];
// bytter lista over ansvarlige når gruppe eller prosjekt endres i skjemaet
function koblAnsvarlig(f, velger, gruppeFor) {
  velger.addEventListener('change', () => {
    const gammel = f.ansvarlig.value;
    f.ansvarlig.innerHTML = personValg(gruppeFor(velger.value)).map(([v, t]) => `<option value="${esc(v)}" ${v === gammel ? 'selected' : ''}>${esc(t)}</option>`).join('');
  });
}

async function redigerProsjekt(p) {
  if (!PL.kanLage) return;
  const ny = !p;
  if (ny && !PL.mineGrupper.length) { info('Ingen grupper', '<p>Du må ha tilgang til minst én gruppe for å lage et prosjekt. Grupper lages under Lærer → Klasser og elever.</p>'); return; }
  const gruppe = p?.gruppeId || (PL.mineGrupper.find(g => g.id === plgValg) || PL.mineGrupper.find(g => g.id === valgtKlasse) || PL.mineGrupper[0]).id;
  const r = await plSkjema({
    tittel: ny ? 'Nytt prosjekt' : 'Rediger prosjekt',
    slett: ny || !p.kanSlette ? null : { tekst: `Prosjektet «${esc(p.navn)}» og alle oppgavene i det slettes. Dette kan ikke angres.`, fn: async () => { if (await prov(() => slett('/prosjekter/' + p.id))) { toast('Prosjektet er slettet.'); await plHent(); visSide(); } } },
    felt: [
      { navn: 'navn', etikett: 'Prosjektnavn', verdi: p?.navn, kreves: true },
      { navn: 'gruppeId', etikett: 'Gruppe som har tilgang', type: 'select', valg: (PL.erLaerer ? PL.mineGrupper : PL.mineGrupper.filter(g => g.id === gruppe)).map(g => [g.id, g.navn]), verdi: gruppe, halv: true },
      { navn: 'ansvarlig', etikett: 'Ansvarlig', type: 'select', valg: personValg(gruppe), verdi: p ? p.ansvarlig : meg.id, halv: true },
      { navn: 'start', etikett: 'Start', type: 'date', verdi: p?.start ?? idag(), halv: true },
      { navn: 'frist', etikett: 'Frist', type: 'date', verdi: p?.frist, halv: true },
      { navn: 'status', etikett: 'Status', type: 'select', valg: P_STATUS.map(s => [s, s]), verdi: p?.status ?? 'Planlagt' },
      { navn: 'beskrivelse', etikett: 'Beskrivelse', type: 'textarea', verdi: p?.beskrivelse }
    ],
    etter: (f) => {
      koblAnsvarlig(f, f.gruppeId, (g) => g);
      if (!PL.erLaerer) f.gruppeId.disabled = true;
      const av = p?.avNavn ? `Laget av ${esc(p.avNavn)}${p.avLaerer ? ' (lærer)' : ''}. ` : '';
      f.insertAdjacentHTML('afterbegin', PL.erLaerer
        ? `<p class="smaa" style="margin:-6px 0 12px;line-height:1.5">${av}Alle elevene i gruppa ser prosjektet og kan endre det og lage oppgaver. Flyttes en elev til en annen gruppe, følger tilgangen med, og ansvaret eleven hadde her blir stående tomt til du velger en ny.</p>`
        : `<p class="smaa" style="margin:-6px 0 12px;line-height:1.5">${av}Prosjektet hører til gruppa di. Alle i gruppa og lærerne ser det og kan endre det.${p && !p.kanSlette ? ' Prosjekter læreren har laget, kan bare lærerne slette.' : ''}</p>`);
    }
  });
  if (!r) return;
  if (r.start && r.frist && r.frist < r.start) toast('Fristen kan ikke være før start. Fristen ble satt lik start.', true);
  if (!PL.erLaerer) delete r.gruppeId;
  const ok = await prov(() => ny ? post('/prosjekter', r) : put('/prosjekter/' + p.id, r));
  if (ok) { toast(ny ? 'Prosjektet er laget.' : 'Prosjektet er lagret.'); await plHent(); visSide(); }
}

// vurderinger i samme gruppe som prosjektet (de man kan se)
const risikoValg = (p) => [['', 'Ingen'], ['__ny', '+ Lag ny risikovurdering'], ...(PL.vurderinger || []).filter(v => p && v.gruppeId === p.gruppeId)
  .sort((a, b) => (b.prosjektId === p.id) - (a.prosjektId === p.id)).map(v => [v.id, (v.tittel || 'Uten tittel') + (v.prosjektId === p.id ? ' (dette prosjektet)' : '')])];
async function redigerOppgave(o, kolonne = 'gjore', forslag = {}) {
  const ny = !o;
  const kunLese = !ny && !plKanEndre(o.prosjektId);
  if (ny && !PL.redigerbare.length) { toast(PL.prosjekter.length ? 'Du kan bare lage oppgaver i din egen gruppe. Velg den øverst.' : 'Opprett et prosjekt først.', true); return; }
  const valgbare = kunLese ? PL.alleProsjekter.filter(x => x.id === o.prosjektId) : PL.redigerbare;
  const prosjektId = o?.prosjektId ?? forslag.prosjektId ?? lpFilter;
  const p = valgbare.find(x => x.id === prosjektId) || valgbare[0];
  const gruppeFor = (pid) => PL.prosjekter.find(x => x.id === pid)?.gruppeId;
  const r = await plSkjema({
    tittel: ny ? 'Ny oppgave' : kunLese ? 'Oppgave' : 'Rediger oppgave', kunLese,
    slett: ny ? null : { tekst: `Oppgaven «${esc(o.tittel)}» slettes. Dette kan ikke angres.`, fn: async () => { if (await prov(() => slett('/oppgaver/' + o.id))) { toast('Oppgaven er slettet.'); await plHent(); visSide(); } } },
    felt: [
      { navn: 'tittel', etikett: 'Oppgave', verdi: o?.tittel, kreves: true },
      { navn: 'prosjektId', etikett: 'Prosjekt', type: 'select', valg: valgbare.map(x => [x.id, x.navn]), verdi: p.id },
      { navn: 'ansvarlig', etikett: 'Ansvarlig', type: 'select', valg: personValg(p.gruppeId), verdi: o?.ansvarlig ?? (meg.rolle === 'elev' ? meg.id : '') },
      { navn: 'start', etikett: 'Startdato', type: 'date', verdi: o?.start ?? forslag.start ?? (p.start > idag() ? p.start : idag()), halv: true },
      { navn: 'frist', etikett: 'Sluttdato', type: 'date', verdi: o?.frist ?? forslag.frist ?? '', halv: true },
      { navn: 'kolonne', etikett: 'Status', type: 'select', valg: KOLONNER.map(k => [k[0], k[1]]), verdi: o?.kolonne ?? kolonne, kvart: true },
      { navn: 'fremdrift', etikett: 'Fremdrift', type: 'select', valg: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(n => [n, n + ' %']), verdi: o ? oppgFremdrift(o) : (kolonne === 'ferdig' ? 100 : 0), kvart: true },
      { navn: 'risikoId', etikett: 'Risikovurdering', type: 'select', verdi: o?.risikoId || '', valg: [...risikoValg(p), ...(o?.risikoId && !(PL.vurderinger || []).some(v => v.id === o.risikoId) ? [[o.risikoId, 'En vurdering du ikke er med på']] : [])] },
      { navn: 'beskrivelse', etikett: 'Beskrivelse', type: 'textarea', verdi: o?.beskrivelse }
    ],
    etter: (f) => {
      koblAnsvarlig(f, f.prosjektId, gruppeFor);
      f.prosjektId.addEventListener('change', () => { const np = PL.prosjekter.find(x => x.id === f.prosjektId.value); f.risikoId.innerHTML = risikoValg(np).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(''); });
    }
  });
  if (!r) return;
  if (r.start && r.frist && r.frist < r.start) { toast('Sluttdato kan ikke være før start. Sluttdatoen ble satt lik start.', true); r.frist = r.start; }
  r.fremdrift = +r.fremdrift;
  const nyRisiko = r.risikoId === '__ny'; if (nyRisiko) r.risikoId = '';
  if (!ny && !nyRisiko && r.risikoId === (o.risikoId || '')) delete r.risikoId;   // bare send koblingen hvis den er endret
  // den som ble endret, bestemmer: endret fremdrift -> status følger, endret status -> fremdrift følger
  const forFrem = o ? oppgFremdrift(o) : null, forKol = o ? o.kolonne : null;
  const x = { ...r };
  if (ny ? r.fremdrift !== (r.kolonne === 'ferdig' ? 100 : 0) : r.fremdrift !== forFrem) synkFremdrift(x, 'fremdrift');
  else if (ny || r.kolonne !== forKol) synkFremdrift(x, 'kolonne');
  const ok = await prov(() => ny ? post('/oppgaver', x) : put('/oppgaver/' + o.id, x));
  if (!ok) return;
  if (nyRisiko) {
    const pr2 = PL.prosjekter.find(y => y.id === x.prosjektId);
    const v = await prov(() => post('/risiko', { gruppeId: pr2?.gruppeId, prosjektId: x.prosjektId, tittel: x.tittel, dato: idag() }));
    if (v && await prov(() => put('/oppgaver/' + ok.id, { risikoId: v.id }))) { toast('Risikovurderingen er laget. Fyll inn farene for oppgaven.'); apneVurdering(v.id); return; }
  }
  const pr = PL.prosjekter.find(y => y.id === x.prosjektId);
  if (pr && x.frist && pr.frist && x.frist > pr.frist) toast(`Obs: oppgaven slutter etter prosjektets frist (${visDato(pr.frist)}).`, true);
  await plHent(); visSide();
}

/* ================= Prosjekter ================= */
async function visProsjekter() {
  if (!await plHent()) return;
  const liste = PL.prosjekter;   // allerede sortert (plSortert)
  // piler for lærerne: første/siste regnes innenfor prosjektets egen gruppe
  const iGruppe = p => liste.filter(x => x.gruppeId === p.gruppeId);
  const piler = PL.erLaerer;
  const pil = p => { if (!p.kanEndre) return ''; const g = iGruppe(p), i = g.indexOf(p);
    return `<span class="pl-piler"><button class="lenkeknapp" data-flytt="opp" data-id="${p.id}" ${i ? '' : 'disabled'} title="Flytt opp">▲</button><button class="lenkeknapp" data-flytt="ned" data-id="${p.id}" ${i < g.length - 1 ? '' : 'disabled'} title="Flytt ned">▼</button></span>`; };
  const aktive = PL.prosjekter.filter(p => p.status !== 'Ferdig');
  const tomTekst = PL.kanLage ? 'Ingen prosjekter ennå. Lag det første med «+ Nytt prosjekt».' : 'Du er ikke med i noen gruppe ennå.';
  $('#innhold').innerHTML = sidehode('Prosjekter', `${aktive.length} aktive · ${PL.prosjekter.length - aktive.length} ferdige`, plVerktoy((PL.erLaerer && PL.mineGrupper.length ? '<button class="btn sek" id="importer" title="Lim inn en liste med prosjekter og oppgaver">Importer liste</button>' : '') + (PL.erLaerer && liste.length > 1 ? '<button class="btn sek" id="sorter" title="Sett rekkefølgen tilbake til standard: tall stigende (000, 001 …), så a–å">Sorter etter navn</button>' : '') + (PL.kanLage && (PL.erLaerer || !plgValg || plgValg === PL.minGruppe) ? '<button class="btn" id="nytt">+ Nytt prosjekt</button>' : ''))) + plTopp() +
    `<div class="grid"><div class="kort s12 lilla">${liste.length ? `<div class="w-tabell"><table><thead><tr>${piler ? '<th style="width:44px" title="Rekkefølge"></th>' : ''}<th>Prosjekt</th><th>Gruppe</th><th>Laget av</th><th>Ansvarlig</th><th>Start</th><th>Frist</th><th>Fremdrift</th><th>Status</th><th></th></tr></thead><tbody>
      ${liste.map(p => `<tr class="klikk" data-p="${p.id}" style="cursor:pointer">${piler ? `<td>${pil(p)}</td>` : ''}<td><b><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${prosjektFarge(p)};margin-right:8px"></span>${esc(p.navn)}</b>${plLaas(p.id)}${p.beskrivelse ? `<div class="smaa" style="margin-top:3px">${esc(p.beskrivelse.slice(0, 90))}${p.beskrivelse.length > 90 ? '…' : ''}</div>` : ''}</td>
        <td>${esc(plGruppeNavn(p.gruppeId))}</td><td class="smaa">${esc(p.avNavn || '–')}${p.avLaerer ? ' (lærer)' : ''}</td><td>${esc(personNavn(p.ansvarlig) || '–')}</td><td>${visDato(p.start)}</td><td>${fristTekst(p.frist, p.status === 'Ferdig')}</td>
        <td>${fremdriftBar(prosjektFremdrift(p), prosjektFarge(p))}</td><td>${st(p.status, P_STATUS_KL[p.status])}</td>
        <td><button class="lenkeknapp vis-oppg" data-p="${p.id}">Oppgaver (${PL.oppgaver.filter(o => o.prosjektId === p.id).length})</button></td></tr>`).join('')}
    </tbody></table></div>` : `<div class="tom">${tomTekst}</div>`}</div></div>`;
  plKoblTopp(visProsjekter);
  const n = $('#nytt'); if (n) n.onclick = () => redigerProsjekt(null);
  const im = $('#importer'); if (im) im.onclick = importerListe;
  const so = $('#sorter'); if (so) so.onclick = async () => {
    const hva = plgValg ? `prosjektene i ${plGruppeNavn(plgValg)}` : 'prosjektene i alle gruppene dine';
    if (!await bekreft(`Sortere ${hva} etter navn (tall stigende, så a–å)? Rekkefølgen du har satt med pilene, blir erstattet.`, { ja: 'Sorter' })) return;
    if (await prov(() => post('/prosjekter/sorter', { gruppeId: plgValg || '' }))) { toast('Prosjektene er sortert etter navn.'); visProsjekter(); }
  };
  $$('[data-flytt]').forEach(b => b.onclick = async e => {
    e.stopPropagation();
    if (await prov(() => post(`/prosjekter/${b.dataset.id}/flytt`, { retning: b.dataset.flytt }))) visProsjekter();
  });
  $$('tr[data-p]').forEach(tr => tr.onclick = e => {
    if (e.target.closest('.pl-piler')) return;
    if (e.target.closest('.vis-oppg') || !plKanEndre(tr.dataset.p)) { lpFilter = tr.dataset.p; huskLp(); gaaTil('oppgavetavle'); return; }
    redigerProsjekt(PL.prosjekter.find(p => p.id === tr.dataset.p));
  });
}

/* ================= Oppgavetavle (tavle, Gantt og liste) ================= */
async function visOppgavetavle() {
  if (!await plHent()) return;
  if (lpFilter && !PL.prosjekter.some(p => p.id === lpFilter)) lpFilter = '';
  const oppg = PL.oppgaver.filter(o => !lpFilter || o.prosjektId === lpFilter);
  const vis = [['tavle', 'Tavle'], ['gantt', 'Gantt'], ['liste', 'Liste']];
  $('#innhold').innerHTML = sidehode('Oppgavetavle', lpVisning === 'gantt' ? 'Dra en stolpe for å flytte oppgaven, eller dra i kantene for å endre start og slutt.' : lpVisning === 'tavle' ? 'Dra oppgavene mellom kolonnene. Klikk på en oppgave for å endre den.' : 'Alle oppgaver med datoer, ansvarlig og risiko.', plVerktoy(PL.redigerbare.length ? '<button class="btn" id="ny">+ Oppgave</button>' : '')) + plTopp() +
    `<div class="grid"><div class="kort s12 lilla">
      <div class="verktoylinje"><span class="smaa">Prosjekt</span><select id="filter"><option value="">Alle prosjekter</option>${PL.prosjekter.map(p => `<option value="${p.id}" ${p.id === lpFilter ? 'selected' : ''}>${esc(p.navn)}</option>`).join('')}</select>
        <span class="spacer"></span><div class="pv-faner" style="padding:0;border:0">${vis.map(([v, t]) => `<button type="button" data-vis="${v}" class="${v === lpVisning ? 'aktiv' : ''}">${t}</button>`).join('')}</div></div>
      <div id="lp-innhold"></div></div></div>`;
  const inn = $('#lp-innhold');
  koblRisikoMerker(inn);
  plKoblTopp(visOppgavetavle);
  const nyk = $('#ny'); if (nyk) nyk.onclick = () => redigerOppgave(null, 'gjore', { prosjektId: lpFilter || undefined });
  $('#filter').onchange = e => { lpFilter = e.target.value; huskLp(); visOppgavetavle(); };
  $$('[data-vis]').forEach(b => b.onclick = () => { lpVisning = b.dataset.vis; huskLp(); visOppgavetavle(); });
  if (!PL.prosjekter.length) { inn.innerHTML = `<div class="tom">${PL.kanLage ? 'Ingen prosjekter her ennå. Lag et prosjekt under Prosjekter først.' : 'Ingen prosjekter her ennå.'}</div>`; return; }

  if (lpVisning === 'gantt') {
    gantt(inn, PL.prosjekter.filter(p => !lpFilter || p.id === lpFilter));
    inn.insertAdjacentHTML('afterbegin', '<div class="verktoylinje" style="justify-content:flex-end;margin-top:-6px"><button class="btn sek liten" id="skriv-plan">Skriv ut tidsplan …</button></div>');
    $('#skriv-plan', inn).onclick = () => tidsplanUtskriftValg(lpFilter);
    return;
  }

  if (lpVisning === 'liste') {
    const liste = [...oppg].sort((a, b) => (oppgStart(a) || '9').localeCompare(oppgStart(b) || '9') || plNavnSort.compare(a.tittel, b.tittel));
    inn.innerHTML = liste.length ? `<div class="w-tabell"><table><thead><tr><th>Oppgave</th><th>Prosjekt</th><th>Ansvarlig</th><th>Start</th><th>Slutt</th><th>Dager</th><th>Status</th><th>Fremdrift</th><th>Risiko før → etter</th></tr></thead><tbody>
      ${liste.map(o => { const p = PL.prosjekter.find(x => x.id === o.prosjektId); const kol = KOLONNER.find(k => k[0] === o.kolonne);
        return `<tr class="klikk" data-o="${o.id}" style="cursor:pointer"><td><b>${esc(o.tittel)}</b>${plLaas(o.prosjektId)}</td><td>${esc(p ? p.navn : '–')}</td><td>${esc(personNavn(o.ansvarlig) || '–')}</td><td>${visDato(o.start)}</td>
          <td>${fristTekst(o.frist, o.kolonne === 'ferdig')}</td><td>${o.start && o.frist ? dagerMellom(o.start, o.frist) + 1 : '–'}</td><td>${st(kol ? kol[1] : '', { gjore: 'ny', pagar: 'pa', ferdig: 'ok' }[o.kolonne])}</td><td>${fremdriftBar(oppgFremdrift(o), KOL_FARGE[o.kolonne] || '#5b8cff')}</td><td>${risikoMerke(o) || '<span class="smaa">Ingen</span>'}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="tom">Ingen oppgaver ennå.</div>';
    $$('tr[data-o]', inn).forEach(tr => tr.onclick = () => redigerOppgave(PL.oppgaver.find(o => o.id === tr.dataset.o)));
    leggTilSkrivUt(inn, () => skrivUtOppgaveliste(liste), liste.length);
    return;
  }

  inn.innerHTML = `<div class="kanban">${KOLONNER.map(([k, navn, f]) => {
    const her = oppg.filter(o => o.kolonne === k).sort((a, b) => (oppgSlutt(a) || '9').localeCompare(oppgSlutt(b) || '9') || plNavnSort.compare(a.tittel, b.tittel));
    return `<div class="kol" data-kol="${k}"><h4><span>${navn}</span><span>${her.length}</span></h4>
      ${her.map(o => { const p = PL.prosjekter.find(x => x.id === o.prosjektId); return `<div class="oppg" draggable="${plKanEndre(o.prosjektId)}" data-o="${o.id}" style="--kc:${p ? prosjektFarge(p) : f}">
        ${esc(o.tittel)}${plLaas(o.prosjektId)}<small>${esc(p ? p.navn : '')}${o.ansvarlig ? ' · ' + esc(personNavn(o.ansvarlig)) : ''}</small>
        <small>${o.start || o.frist ? `${visDato(o.start)} – ${fristTekst(o.frist, k === 'ferdig')}` : ''}</small>
        <div class="oppg-frem" title="Fremdrift ${oppgFremdrift(o)} %"><div class="bar"><span style="width:${oppgFremdrift(o)}%;background:${KOL_FARGE[k]}"></span></div><span>${oppgFremdrift(o)} %</span></div>${risikoMerke(o)}</div>`; }).join('')}
      ${PL.redigerbare.length ? `<button class="lenkeknapp ny-her" data-kol="${k}">+ Legg til</button>` : ''}</div>`;
  }).join('')}</div>`;
  leggTilSkrivUt(inn, () => skrivUtTavle(oppg), oppg.length);
  $$('.ny-her', inn).forEach(b => b.onclick = () => redigerOppgave(null, b.dataset.kol, { prosjektId: lpFilter || undefined }));
  $$('.oppg', inn).forEach(k => k.onclick = () => redigerOppgave(PL.oppgaver.find(o => o.id === k.dataset.o)));
  let dras = null;
  inn.addEventListener('dragstart', e => { const k = e.target.closest('.oppg'); if (k && k.getAttribute('draggable') === 'true') { dras = k.dataset.o; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dras); } });
  inn.addEventListener('dragover', e => { const k = e.target.closest('.kol'); if (k && dras) { e.preventDefault(); $$('.kol', inn).forEach(x => x.classList.toggle('over', x === k)); } });
  inn.addEventListener('drop', async e => {
    const k = e.target.closest('.kol'); if (!k || !dras) return; e.preventDefault();
    const o = PL.oppgaver.find(x => x.id === dras); dras = null;
    if (o && plKanEndre(o.prosjektId) && o.kolonne !== k.dataset.kol) {
      const x = { kolonne: k.dataset.kol, fremdrift: oppgFremdrift(o) };
      synkFremdrift(x, 'kolonne');
      await prov(() => put('/oppgaver/' + o.id, x));
    }
    visOppgavetavle();
  });
  inn.addEventListener('dragend', () => $$('.kol', inn).forEach(x => x.classList.remove('over')));
}

/* ================= Gantt-skjema ================= */
/* Tegner prosjekter med oppgavene under. Stolpene kan dras (flytt) eller strekkes i kantene. */
function gantt(el, prosjekter) {
  const rader = [];
  plSortert(prosjekter).forEach(p => {
    rader.push({ type: 'p', p, start: p.start, slutt: p.frist });
    PL.oppgaver.filter(o => o.prosjektId === p.id).sort((a, b) => (oppgStart(a) || '9').localeCompare(oppgStart(b) || '9') || plNavnSort.compare(a.tittel, b.tittel))
      .forEach(o => rader.push({ type: 'o', o, p, start: oppgStart(o), slutt: oppgSlutt(o) }));
  });
  const datoer = rader.flatMap(r => [r.start, r.slutt]).filter(Boolean);
  if (!datoer.length) { el.innerHTML = '<div class="tom">Legg inn start- og sluttdatoer på prosjekter og oppgaver, så vises de her.</div>'; return; }
  datoer.push(idag()); datoer.sort();
  const min = new Date(datoer[0] + 'T12:00:00'); min.setDate(min.getDate() - ((min.getDay() + 6) % 7));
  const maks = new Date(datoer[datoer.length - 1] + 'T12:00:00'); maks.setDate(maks.getDate() + 8 - (maks.getDay() || 7));
  const minS = min.toISOString().slice(0, 10);
  const tot = dagerMellom(minS, maks.toISOString().slice(0, 10));
  const x = s => dagerMellom(minS, s) / tot * 100;
  const uker = []; for (let i = 0; i < tot; i += 7) { const s = leggDager(minS, i); uker.push({ x: i / tot * 100, n: ukenr(new Date(s + 'T12:00:00')), s }); }
  const rutenett = uker.map(u => `<div class="gantt-uke" style="left:${u.x}%"></div>`).join('') + `<div class="gantt-idag" style="left:${x(idag()) + 50 / tot}%" title="I dag"></div>`;
  const legende = `<div class="gantt-legende">
    <span><span class="gantt-farge gantt-farge-prosjekt"></span>Prosjekt (lys del = fremdrift)</span>
    <span><span class="gantt-farge" style="background:${KOL_FARGE.gjore}"></span>Oppgave: å gjøre</span>
    <span><span class="gantt-farge" style="background:${KOL_FARGE.pagar}"></span>Oppgave: pågår</span>
    <span><span class="gantt-farge" style="background:${KOL_FARGE.ferdig}"></span>Oppgave: ferdig</span>
    <span><span class="gantt-farge gantt-farge-idag"></span>I dag</span></div>`;
  el.innerHTML = legende + `<div class="gantt">
    <div class="gantt-rad gantt-topp"><div class="gantt-navn smaa">Prosjekt / oppgave</div><div class="gantt-ansv smaa">Ansvarlig</div><div class="gantt-spor">${uker.map(u => `<div class="gantt-uke" style="left:${u.x}%">Uke ${u.n}<br><span>${visDato(u.s).slice(0, 5)}</span></div>`).join('')}</div></div>
    ${rader.map((r, i) => {
      const f = r.type === 'p' ? '' : KOL_FARGE[r.o.kolonne] || '#5b8cff';
      const pFrem = r.type === 'p' ? prosjektFremdrift(r.p) : 0;
      const navn = r.type === 'p' ? r.p.navn : r.o.tittel;
      const ansv = personNavn(r.type === 'p' ? r.p.ansvarlig : r.o.ansvarlig);
      const kanDra = plKanEndre(r.p.id);
      const stil = `left:${x(r.start)}%;width:${(dagerMellom(r.start, r.slutt) + 1) / tot * 100}%;` +
        (r.type === 'p' ? '' : `background:${f};box-shadow:0 0 8px ${f};opacity:${r.o.kolonne === 'ferdig' ? .55 : 1}`) + (kanDra ? '' : ';cursor:default');
      const bar = r.start && r.slutt ? `<div class="gantt-bar ${r.type === 'p' ? 'gantt-prosjekt' : ''}" data-i="${i}" ${kanDra ? '' : 'data-laast="1"'} style="${stil}"
          title="${esc(navn)}: ${visDato(r.start)} – ${visDato(r.slutt)} (${dagerMellom(r.start, r.slutt) + 1} dager)${r.type === 'p' ? ` · ${pFrem} % ferdig` : ` · ${oppgFremdrift(r.o)} % ferdig`}"><span class="gh v"></span>${r.type === 'p' ? `<span class="gantt-frem" style="width:${pFrem}%"></span><span class="gantt-ptekst">${pFrem} %</span>` : `<span class="gantt-ofrem" style="width:${oppgFremdrift(r.o)}%"></span><span class="gantt-otekst">${esc(ansv)}${r.o.kolonne === 'pagar' ? ' · ' + oppgFremdrift(r.o) + ' %' : ''}</span>`}<span class="gh h"></span></div>` : '<span class="smaa" style="position:absolute;left:8px;top:11px">Mangler datoer – klikk for å legge inn</span>';
      return `<div class="gantt-rad ${r.type === 'p' ? 'gantt-prad' : ''}" data-i="${i}"><div class="gantt-navn" title="${esc(navn)}">${r.type === 'o' ? '<span class="gantt-innrykk"></span>' : ''}${esc(navn)}${r.type === 'p' ? plLaas(r.p.id) : ''} ${r.type === 'o' ? risikoMerke(r.o) : ''}</div>
        <div class="gantt-ansv">${esc(ansv || '–')}</div><div class="gantt-spor">${rutenett}${bar}</div></div>`;
    }).join('')}
  </div>
  <div class="verktoylinje" style="margin-top:12px"><span class="smaa">Klikk på en rad for å endre, og dra stolpene for å flytte datoer.</span>
  ${prosjekter.length === 1 && plKanEndre(prosjekter[0].id) ? `<span class="spacer"></span><button class="btn sek liten" id="g-ny">+ Oppgave i ${esc(prosjekter[0].navn)}</button>` : ''}</div>`;
  const gn = $('#g-ny', el); if (gn) gn.onclick = () => redigerOppgave(null, 'gjore', { prosjektId: prosjekter[0].id });

  // klikk på rad = rediger; dra stolpe = flytt / endre start eller slutt
  let drag = null;
  el.querySelectorAll('.gantt-rad[data-i]').forEach(rad => rad.addEventListener('click', () => {
    if (drag && drag.flyttet) return;
    const r = rader[+rad.dataset.i];
    if (r.type === 'p') { if (plKanEndre(r.p.id)) redigerProsjekt(r.p); } else redigerOppgave(r.o);
  }));
  el.querySelectorAll('.gantt-bar:not([data-laast])').forEach(bar => bar.addEventListener('mousedown', e => {
    e.preventDefault();
    const r = rader[+bar.dataset.i];
    const spor = bar.parentElement.getBoundingClientRect();
    const modus = e.target.classList.contains('v') ? 'v' : e.target.classList.contains('h') ? 'h' : 'flytt';
    drag = { r, bar, modus, x0: e.clientX, perDag: spor.width / tot, dager: 0, flyttet: false, left: parseFloat(bar.style.left), width: parseFloat(bar.style.width) };
    document.body.style.cursor = modus === 'flytt' ? 'grabbing' : 'ew-resize';
  }));
  const flytt = e => {
    if (!drag) return;
    const n = Math.round((e.clientX - drag.x0) / drag.perDag);
    if (n === drag.dager) return;
    drag.dager = n; drag.flyttet = drag.flyttet || n !== 0;
    const pr = 100 / tot, b = drag.bar;
    if (drag.modus === 'flytt') b.style.left = drag.left + n * pr + '%';
    else if (drag.modus === 'h') b.style.width = Math.max(pr, drag.width + n * pr) + '%';
    else { const nn = Math.min(n, Math.round(drag.width / pr) - 1); b.style.left = drag.left + nn * pr + '%'; b.style.width = drag.width - nn * pr + '%'; }
  };
  const slipp = async () => {
    if (!drag) return;
    document.body.style.cursor = '';
    const { r, modus, dager, flyttet } = drag;
    if (flyttet && dager) {
      let s = r.start, f = r.slutt;
      if (modus === 'flytt') { s = leggDager(s, dager); f = leggDager(f, dager); }
      else if (modus === 'h') { f = leggDager(f, dager); if (f < s) f = s; }
      else { s = leggDager(s, dager); if (s > f) s = f; }
      const ok = await prov(() => put(r.type === 'p' ? '/prosjekter/' + r.p.id : '/oppgaver/' + r.o.id, { start: s, frist: f }));
      if (ok) toast(`${r.type === 'p' ? r.p.navn : r.o.tittel}: ${visDato(s)} – ${visDato(f)}`);
      setTimeout(() => { drag = null; visOppgavetavle(); }, 0);
      return;
    }
    drag = null;
  };
  document.addEventListener('mousemove', flytt);
  document.addEventListener('mouseup', slipp);
  // rydd opp lyttere når siden tegnes på nytt
  const obs = new MutationObserver(() => { if (!document.body.contains(el)) { document.removeEventListener('mousemove', flytt); document.removeEventListener('mouseup', slipp); obs.disconnect(); } });
  obs.observe($('#innhold'), { childList: true });
}

/* ================= Utskrift av tidsplan (som i 1.22) ================= */
/* Bare arbeidsdager (mandag–fredag) tas med på tidslinjen – lørdag og søndag hoppes over. */
const mandagFor = (iso) => { const t = new Date(iso + 'T12:00:00'); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const UKEDAG = ['Ma', 'Ti', 'On', 'To', 'Fr'];
function tidsplanUtskriftValg(forvalgtProsjekt) {
  if (!PL.prosjekter.length) { toast('Det finnes ingen prosjekter å skrive ut.', true); return; }
  const datoer = [idag(), leggDager(idag(), 56), ...PL.prosjekter.flatMap(p => [p.start, p.frist]), ...PL.oppgaver.flatMap(o => [o.start, o.frist])].filter(Boolean).sort();
  const uker = []; for (let m = mandagFor(datoer[0]); m <= datoer[datoer.length - 1]; m = leggDager(m, 7)) uker.push(m);
  const ukeTekst = m => `Uke ${ukenr(new Date(m + 'T12:00:00'))} (${visDato(m).slice(0, 5)}–${visDato(leggDager(m, 4)).slice(0, 5)})`;
  const denne = mandagFor(idag());
  const m = modal(`<h2>Skriv ut tidsplan</h2>
    <label class="felt"><span>Uker</span></label>
    <div class="rad" style="margin-top:-8px"><select id="t-fra">${uker.map(u => `<option value="${u}" ${u === denne ? 'selected' : ''}>${ukeTekst(u)}</option>`).join('')}</select>
      <span class="auto smaa">til</span>
      <select id="t-til">${uker.map(u => `<option value="${u}" ${u === leggDager(denne, 21) ? 'selected' : ''}>${ukeTekst(u)}</option>`).join('')}</select></div>
    <div class="verktoylinje" style="margin-top:8px"><button type="button" class="btn sek liten" data-snar="0">Denne uka</button><button type="button" class="btn sek liten" data-snar="1">Neste 2 uker</button><button type="button" class="btn sek liten" data-snar="3">Neste 4 uker</button></div>
    <div class="felt" style="margin-top:6px"><span>Prosjekter</span></div>
    ${PL.prosjekter.map(p => `<label class="sjekk"><input type="checkbox" data-p="${p.id}" ${!forvalgtProsjekt || forvalgtProsjekt === p.id ? 'checked' : ''}>${esc(p.navn)}</label>`).join('')}
    <div class="felt" style="margin-top:12px"><span>Vis</span></div>
    <label class="sjekk"><input type="checkbox" id="t-oppg" checked>Oppgaver under prosjektene</label>
    <label class="sjekk"><input type="checkbox" id="t-ansv" checked>Ansvarlig</label>
    <label class="sjekk"><input type="checkbox" id="t-bare">Bare oppgaver i perioden</label>
    <label class="sjekk"><input type="checkbox" id="t-dager">Dager (ma–fr) i stedet for uker</label>
    <div class="laasfeil" id="t-feil"></div>
    <div class="knapper"><button class="btn sek" id="t-avbryt">Avbryt</button><button class="btn" id="t-ok">Skriv ut</button></div>`);
  const fra = $('#t-fra', m.el), til = $('#t-til', m.el);
  if (!til.value || til.value < fra.value) til.value = uker[Math.min(uker.length - 1, uker.indexOf(fra.value) + 3)];
  const foreslaDager = () => { const n = (new Date(til.value) - new Date(fra.value)) / 604800000 + 1; $('#t-dager', m.el).checked = n <= 2; };
  $$('[data-snar]', m.el).forEach(b => b.onclick = () => { fra.value = denne; til.value = leggDager(denne, 7 * +b.dataset.snar); foreslaDager(); });
  fra.onchange = () => { if (til.value < fra.value) til.value = fra.value; foreslaDager(); };
  til.onchange = () => { if (til.value < fra.value) fra.value = til.value; foreslaDager(); };
  foreslaDager();
  $('#t-avbryt', m.el).onclick = m.lukk;
  $('#t-ok', m.el).onclick = () => {
    const valgt = $$('[data-p]', m.el).filter(c => c.checked).map(c => c.dataset.p);
    if (!valgt.length) { $('#t-feil', m.el).textContent = 'Velg minst ett prosjekt.'; return; }
    const valg = { fra: fra.value, til: til.value, prosjekter: valgt, oppgaver: $('#t-oppg', m.el).checked, ansvarlig: $('#t-ansv', m.el).checked, bare: $('#t-bare', m.el).checked, dager: $('#t-dager', m.el).checked };
    m.lukk();
    skrivUtTidsplan(valg);
  };
}
function skrivUtTidsplan(v) {
  const antUker = Math.round((new Date(v.til) - new Date(v.fra)) / 604800000) + 1;
  const dager = [];
  for (let u = 0; u < antUker; u++) for (let i = 0; i < 5; i++) dager.push(leggDager(v.fra, u * 7 + i));
  const N = dager.length, sluttDato = dager[N - 1];
  const indeks = (iso, erSlutt) => {
    if (iso < v.fra) return erSlutt ? -1 : 0;
    if (iso > sluttDato) return erSlutt ? N - 1 : N;
    let t = iso; const dag = new Date(t + 'T12:00:00').getDay();
    if (dag === 6 || dag === 0) t = erSlutt ? leggDager(t, dag === 6 ? -1 : -2) : leggDager(t, dag === 6 ? 2 : 1);
    const i = dager.indexOf(t);
    return i < 0 ? (erSlutt ? -1 : N) : i;
  };
  const iPerioden = (s, e) => s && e && s <= sluttDato && e >= v.fra;
  const stolpe = (s, e, stil, tekst = '') => {
    if (!iPerioden(s, e)) return '';
    const a = indeks(s, false), b = indeks(e, true);
    if (b < a) return '';
    const kuttV = s < v.fra, kuttH = e > sluttDato;
    return `<div class="tp-bar" style="left:${a / N * 100}%;width:${(b - a + 1) / N * 100}%;${stil};${kuttV ? 'border-top-left-radius:0;border-bottom-left-radius:0;' : ''}${kuttH ? 'border-top-right-radius:0;border-bottom-right-radius:0;' : ''}">${kuttV ? '<span class="tp-pil tp-pil-v"></span>' : ''}<span class="tp-btekst" style="${kuttV ? 'padding-left:12px' : ''}">${tekst}</span>${kuttH ? '<span class="tp-pil tp-pil-h"></span>' : ''}</div>`;
  };
  const idagI = dager.indexOf(idag());
  const dagLinje = idagI >= 0 ? `<div class="tp-idag" style="left:${(idagI + .5) / N * 100}%"></div>` : '';
  const kolonner = v.dager ? dager.map((x, i) => ({ t: `${UKEDAG[i % 5]} ${visDato(x).slice(0, 5)}`, n: 1 }))
    : Array.from({ length: antUker }, (_, u) => ({ t: `Uke ${ukenr(new Date(leggDager(v.fra, u * 7) + 'T12:00:00'))}`, n: 5 }));
  const rutenett = `--rs:${100 / kolonner.length}%`;
  const ansvKol = v.ansvarlig ? 1 : 0;
  const prosjekter = PL.prosjekter.filter(p => v.prosjekter.includes(p.id)).sort((a, b) => (a.start || '9').localeCompare(b.start || '9'));
  let rader = '';
  prosjekter.forEach(p => {
    const frem = prosjektFremdrift(p);
    rader += `<tr class="tp-p"><td>${esc(p.navn)}</td>${ansvKol ? `<td>${esc(personNavn(p.ansvarlig) || '')}</td>` : ''}
      <td class="tp-spor" style="${rutenett}">${stolpe(p.start, p.frist, `background:linear-gradient(90deg,#9a9a9a ${frem}%,#e4e4e4 ${frem}%);border:1px solid #888`, `${frem} %`)}${dagLinje}</td></tr>`;
    if (!v.oppgaver) return;
    PL.oppgaver.filter(o => o.prosjektId === p.id).filter(o => !v.bare || iPerioden(oppgStart(o), oppgSlutt(o)))
      .sort((a, b) => (oppgStart(a) || '9').localeCompare(oppgStart(b) || '9') || plNavnSort.compare(a.tittel, b.tittel))
      .forEach(o => {
        rader += `<tr><td class="tp-inn">${esc(o.tittel)}</td>${ansvKol ? `<td>${esc(personNavn(o.ansvarlig) || '')}</td>` : ''}
          <td class="tp-spor" style="${rutenett}">${stolpe(oppgStart(o), oppgSlutt(o), `background:${KOL_FARGE[o.kolonne] || '#5b8cff'}${o.kolonne === 'ferdig' ? ';opacity:.6' : ''}`, o.kolonne === 'pagar' ? oppgFremdrift(o) + ' %' : '')}${dagLinje}</td></tr>`;
      });
  });
  const fraUke = ukenr(new Date(v.fra + 'T12:00:00')), tilUke = ukenr(new Date(v.til + 'T12:00:00'));
  const tittel = fraUke === tilUke ? `Tidsplan uke ${fraUke}` : `Tidsplan uke ${fraUke}–${tilUke}`;
  plSkrivUt(`<div class="tp">
    <h1>${tittel}</h1>
    <div class="meta">${visDato(v.fra)} – ${visDato(sluttDato)} (mandag–fredag) · ${prosjekter.length} prosjekt${prosjekter.length === 1 ? '' : 'er'} · skrevet ut ${visDato(idag())}</div>
    <div class="tp-legende"><span><i style="background:#e4e4e4;border:1px solid #888"></i>Prosjekt (mørk del = fremdrift)</span><span><i style="background:${KOL_FARGE.gjore}"></i>Å gjøre</span><span><i style="background:${KOL_FARGE.pagar}"></i>Pågår</span><span><i style="background:${KOL_FARGE.ferdig}"></i>Ferdig</span>${idagI >= 0 ? '<span><i style="background:#111;width:2px"></i>I dag</span>' : ''}<span><b style="font-size:10px">▶</b> Fortsetter etter perioden</span></div>
    <table class="tp-tab"><colgroup><col style="width:${ansvKol ? 24 : 30}%">${ansvKol ? '<col style="width:11%">' : ''}<col></colgroup>
      <thead><tr><th>Prosjekt / oppgave</th>${ansvKol ? '<th>Ansvarlig</th>' : ''}<th class="tp-hode"><div class="tp-kol">${kolonner.map(k => `<span style="flex:${k.n}">${k.t}</span>`).join('')}</div></th></tr></thead>
      <tbody>${rader || `<tr><td colspan="${2 + ansvKol}">Ingen oppgaver i perioden.</td></tr>`}</tbody></table>
    <div class="meta" style="margin-top:6px">En pil i enden av en stolpe betyr at prosjektet eller oppgaven fortsetter utenfor perioden (▶ etter, ◀ før). Lørdag og søndag er ikke med.</div></div>`);
}
/* ---------- Utskrift av tavla og lista (følger prosjektvalget) ---------- */
function leggTilSkrivUt(inn, fn, antall) {
  inn.insertAdjacentHTML('afterbegin', `<div class="verktoylinje" style="justify-content:flex-end;margin-top:-6px"><button class="btn sek liten" id="skriv-lp" ${antall ? '' : 'disabled'}>Skriv ut …</button></div>`);
  $('#skriv-lp', inn).onclick = fn;
}
const lpUtvalg = () => lpFilter ? `Prosjekt: ${PL.prosjekter.find(p => p.id === lpFilter)?.navn || ''}` : 'Alle prosjekter';
const utRisiko = (o) => { const m = PL.risikoMerker?.[o.id]; return m && m.rader ? `${rBoks(m.for)} → ${rBoks(m.etter)}` : ''; };
const utFrem = (o) => `<div style="display:flex;align-items:center;gap:6px"><div style="flex:1;height:6px;border:1px solid #999;border-radius:3px;overflow:hidden"><div style="height:100%;width:${oppgFremdrift(o)}%;background:${KOL_FARGE[o.kolonne]};-webkit-print-color-adjust:exact;print-color-adjust:exact"></div></div><span>${oppgFremdrift(o)} %</span></div>`;
function skrivUtTavle(oppg) {
  plSkrivUt(`<h1>Oppgavetavle</h1><div class="meta">${esc(lpUtvalg())} · ${oppg.length} oppgaver · skrevet ut ${visDato(idag())}</div>
    <div class="ut-tavle">${KOLONNER.map(([k, navn]) => {
      const her = oppg.filter(o => o.kolonne === k).sort((a, b) => (oppgSlutt(a) || '9').localeCompare(oppgSlutt(b) || '9') || plNavnSort.compare(a.tittel, b.tittel));
      return `<div class="ut-kol"><div class="ut-kolhode" style="border-color:${KOL_FARGE[k]}">${navn} (${her.length})</div>
        ${her.map(o => { const p = PL.prosjekter.find(x => x.id === o.prosjektId); return `<div class="ut-lapp" style="border-left-color:${p ? prosjektFarge(p) : KOL_FARGE[k]}">
          <b>${esc(o.tittel)}</b><div class="ut-smaa">${esc(p ? p.navn : '')}${o.ansvarlig ? ' · ' + esc(personNavn(o.ansvarlig)) : ''}</div>
          ${o.start || o.frist ? `<div class="ut-smaa">${visDato(o.start)} – ${visDato(o.frist)}</div>` : ''}
          ${utFrem(o)}${utRisiko(o) ? `<div class="ut-smaa" style="margin-top:3px">Risiko ${utRisiko(o)}</div>` : ''}</div>`; }).join('') || '<div class="ut-smaa">Ingen</div>'}</div>`;
    }).join('')}</div>`);
}
function skrivUtOppgaveliste(liste) {
  plSkrivUt(`<h1>Oppgaveliste</h1><div class="meta">${esc(lpUtvalg())} · ${liste.length} oppgaver · skrevet ut ${visDato(idag())}</div>
    <table class="ri-tab"><thead><tr><th>Oppgave</th><th>Prosjekt</th><th>Ansvarlig</th><th>Start</th><th>Slutt</th><th>Dager</th><th>Status</th><th style="width:120px">Fremdrift</th><th>Risiko før → etter</th></tr></thead><tbody>
    ${liste.map(o => { const p = PL.prosjekter.find(x => x.id === o.prosjektId); const kol = KOLONNER.find(k => k[0] === o.kolonne);
      return `<tr><td><b>${esc(o.tittel)}</b></td><td>${esc(p ? p.navn : '–')}</td><td>${esc(personNavn(o.ansvarlig) || '–')}</td><td>${visDato(o.start)}</td><td>${visDato(o.frist)}</td>
        <td>${o.start && o.frist ? dagerMellom(o.start, o.frist) + 1 : '–'}</td><td>${kol ? kol[1] : ''}</td><td>${utFrem(o)}</td><td>${utRisiko(o) || '–'}</td></tr>`; }).join('')}
    </tbody></table>`);
}

/* Utskrift i liggende A4 (bruker samme utskriftsområde som klassekartet) */
function plSkrivUt(html, { staaende = false } = {}) {
  let so = $('#pl-side'); if (!so) { so = document.createElement('style'); so.id = 'pl-side'; document.head.appendChild(so); }
  so.textContent = `@media print{@page{size:A4 ${staaende ? 'portrait' : 'landscape'};margin:10mm}}`;
  window.addEventListener('afterprint', () => { so.textContent = ''; }, { once: true });
  kkUtskrift(html);
}

/* ================= Importer liste (lærere) =================
   «010 – Planlegging og forberedelser»          → nytt prosjekt (teksten som den er)
   «011 [tab] Gjennomgang av prosjekt … [tab] 2 t» → oppgave «011 Gjennomgang av prosjekt …» i prosjektet over
   «Totalt …», overskriftsrader, bildenavn og tomme linjer hoppes over. Timer tas ikke med. */
function lesImportliste(tekstInn) {
  const prosjekter = [], ukjente = [];
  for (const raa of tekstInn.replace(/\r/g, '').split('\n')) {
    const l = raa.replace(/ /g, ' ').trim();
    if (!l || /^totalt\b/i.test(l) || /^nr\.?\s/i.test(l) || /\.(png|jpe?g|gif|webp)$/i.test(l)) continue;
    const pm = l.match(/^(?:fase\s+)?(\d{1,4})\s*[–—-]\s*(.+)$/i);
    if (pm) { prosjekter.push({ navn: `${pm[1]} – ${pm[2].trim()}`, oppgaver: [] }); continue; }
    const om = l.match(/^(\d{1,4})[\t ]+(.+?)(?:[\t ]+\d+(?:[.,]\d+)?\s*(?:t|timer)\.?)?$/i);
    if (om && prosjekter.length) { prosjekter[prosjekter.length - 1].oppgaver.push(`${om[1]} ${om[2].replace(/\t+/g, ' ').trim()}`); continue; }
    ukjente.push(l);
  }
  return { prosjekter, ukjente };
}
function importerListe() {
  const grupper = PL.mineGrupper;
  const forvalg = (grupper.find(g => g.id === plgValg) || grupper[0]).id;
  const m = modal(`<h2>Importer liste</h2>
    <p class="smaa" style="line-height:1.5">Lim inn lista. En linje som «010 – Planlegging» blir et prosjekt, og linjene under den («011 &nbsp;Gjennomgang av … &nbsp;2 t») blir oppgaver i prosjektet. Linjer med «Totalt» hoppes over, og timene tas ikke med.</p>
    <form id="imp">
      <label class="felt"><span>Gruppe</span><select name="gruppe">${grupper.map(g => `<option value="${g.id}" ${g.id === forvalg ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}</select></label>
      <label class="felt"><span>Liste</span><textarea name="liste" rows="10" placeholder="010 – Planlegging og forberedelser&#10;011&#9;Gjennomgang av prosjekt og arbeidstegninger&#9;2 t" style="font-family:monospace;font-size:12px"></textarea></label>
      <div id="imp-forhand" class="smaa" style="margin:6px 0 4px;line-height:1.6">Lim inn lista for å se hva som blir laget.</div>
      <div class="laasfeil" id="imp-feil"></div>
      <div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn" type="submit" disabled>Importer</button></div>
    </form>`, { bred: true });
  const f = $('#imp', m.el), knapp = $('button[type=submit]', f);
  let lest = { prosjekter: [], ukjente: [] };
  const vis = () => {
    lest = lesImportliste(f.liste.value);
    const n = lest.prosjekter.reduce((a, p) => a + p.oppgaver.length, 0);
    $('#imp-forhand', m.el).innerHTML = lest.prosjekter.length
      ? `<b>${lest.prosjekter.length} prosjekter og ${n} oppgaver</b> blir laget i ${esc(grupper.find(g => g.id === f.gruppe.value)?.navn || '')}:
         <div style="max-height:180px;overflow:auto;margin-top:4px">${lest.prosjekter.map(p => `<div>• ${esc(p.navn)} <span class="smaa">(${p.oppgaver.length} oppgaver)</span></div>`).join('')}</div>
         ${lest.ukjente.length ? `<div style="color:var(--orange);margin-top:6px">Disse linjene blir ikke tatt med: ${lest.ukjente.slice(0, 5).map(esc).join(' · ')}${lest.ukjente.length > 5 ? ` … (${lest.ukjente.length} i alt)` : ''}</div>` : ''}`
      : (f.liste.value.trim() ? '<span style="color:var(--orange)">Fant ingen prosjekter. Hvert prosjekt må starte med et nummer og en strek, for eksempel «010 – Planlegging».</span>' : 'Lim inn lista for å se hva som blir laget.');
    knapp.disabled = !lest.prosjekter.length;
  };
  f.liste.oninput = vis; f.gruppe.onchange = vis;
  $('[data-avbryt]', m.el).onclick = m.lukk;
  f.onsubmit = async e => {
    e.preventDefault(); if (!lest.prosjekter.length) return;
    knapp.disabled = true;
    const r = await prov(() => post('/prosjekter/import', { gruppeId: f.gruppe.value, prosjekter: lest.prosjekter }), $('#imp-feil', m.el));
    knapp.disabled = false;
    if (!r) return;
    m.lukk(); plgSett(f.gruppe.value); toast(`${r.prosjekter} prosjekter og ${r.oppgaver} oppgaver er lagt inn.`); visProsjekter();
  };
}
