/* VEKTRA i nettleseren – Prosjektledelse › Risikovurderinger. Samme skjema som HMS › Risikovurderinger i 1.22.
   Lagres på serveren. Vurderingen hører til gruppa; de som er med, fyller ut den samme vurderingen og kan levere den.
   Læreren setter Godkjent eller Må forbedres med kommentar. */
'use strict';

const SONER = [
  { id: 'rabygg', navn: 'Råbygg', farge: '#5b8cff', hint: 'Fall fra høyde, klemskader, sagstøv, tunge løft' },
  { id: 'teknisk', navn: 'Teknisk', farge: '#a35cff', hint: 'Strøm, støy, boring i vegg, skjulte rør og kabler' },
  { id: 'vatrom', navn: 'Våtrom', farge: '#3ee08f', hint: 'Kjemikalier, membran og lim, ventilasjon, glatte flater' },
  { id: 'vindu', navn: 'Vindu/fasade', farge: '#ff3d7f', hint: 'Tunge løft, arbeid i høyden, glass, vær og vind' }
];
const R_STATUS_KL = { 'Utkast': 'ny', 'Levert': 'pa', 'Godkjent': 'ok', 'Må forbedres': 'hoy' };
const HR_FORSLAG = ['Verneutstyr', 'Opplæring først', 'Rekkverk', 'Løft to og to', 'God ventilasjon', 'Sperr av området'];
let RI = { vurderinger: [], prosjekter: [], oppgaver: [], personer: {}, mineGrupper: [] };
let hrApne = null, hrFane = 'vurderinger', hrSone = '', hrValgt = new Set(), hrMatriseEtter = false, hrGruppe = '';

const soneNavn = id => (SONER.find(s => s.id === id) || {}).navn || '–';
const rVerdi = r => (+r.s || 0) * (+r.k || 0);
const rKlasse = v => v >= 15 ? 'r-krit' : v >= 10 ? 'r-hoy' : v >= 5 ? 'r-mid' : 'r-lav';
const rTekst = v => v >= 15 ? 'Kritisk' : v >= 10 ? 'Høy' : v >= 5 ? 'Middels' : 'Lav';
const rEtter = r => (+r.s2 && +r.k2) ? r.s2 * r.k2 : null;
const rBoks = (v, tittel = '') => v === null || v === undefined ? '<span class="rverdi r-ingen" title="Ikke vurdert ennå">–</span>' : `<span class="rverdi ${rKlasse(v)}" title="${tittel || rTekst(v)}">${v}</span>`;
const hrBoks = (v, str = '') => `<span class="rverdi ${!v ? 'r-ingen' : rKlasse(v)} ${str}">${v || '–'}</span>`;
const hrRadSone = (r, v) => r.sone || v.sone;
const nyRad = (v, ekstra = {}) => ({ id: 'r' + Math.random().toString(36).slice(2, 10), operasjon: '', fare: '', s: 2, k: 2, tiltak: '', s2: '', k2: '', ansvar: [], utfort: false, sone: v.sone, oppgaveId: '', ...ekstra });
function hrMaks(v) {
  const f = Math.max(0, ...v.rader.map(rVerdi));
  const e = v.rader.map(rEtter);
  return { for: f, etter: e.length && e.every(x => x !== null) ? Math.max(...e) : 0 };
}
function hrMangler(v) {
  const m = [];
  if (!v.tittel.trim()) m.push('Skriv inn arbeidsoppdraget');
  if (!v.rader.length) m.push('Legg inn minst én fare');
  v.rader.forEach((r, i) => {
    if (!r.fare.trim()) m.push(`Fare ${i + 1}: beskriv faren`);
    if (rVerdi(r) >= 10 && !r.tiltak.trim()) m.push(`Fare ${i + 1}: risiko ${rVerdi(r)} trenger tiltak`);
    if (r.tiltak.trim() && rEtter(r) === null) m.push(`Fare ${i + 1}: vurder S og K etter tiltak`);
  });
  return m;
}
const riNavn = (gruppe, id) => (RI.personer[gruppe] || []).find(p => p.id === id)?.navn || '';
const riAnsvarTekst = (v, r) => (r.ansvar || []).map(id => riNavn(v.gruppeId, id) || v.med.find(m => m.id === id)?.navn).filter(Boolean).join(', ');
const riProsjekt = id => RI.prosjekter.find(p => p.id === id);
const riOppgave = id => id ? RI.oppgaver.find(o => o.id === id) : null;
/* Deler radene inn etter oppgavene i prosjektet: [{o, rader}], o = null betyr «uten oppgave» */
function radGrupper(v) {
  const oppg = v.prosjektId ? RI.oppgaver.filter(o => o.prosjektId === v.prosjektId).sort((a, b) => (a.start || a.frist || '9').localeCompare(b.start || b.frist || '9')) : [];
  const gyldig = new Set(oppg.map(o => o.id));
  const gr = oppg.map(o => ({ o, rader: v.rader.filter(r => r.oppgaveId === o.id) })).filter(g => g.rader.length);
  const uten = v.rader.filter(r => !gyldig.has(r.oppgaveId));
  if (uten.length || !gr.length) gr.push({ o: null, rader: uten });
  return { grupper: gr, oppg };
}

async function riHent() {
  const r = await prov(() => hent('/risiko'));
  if (r) RI = r;
  return !!r;
}
/* Åpner en vurdering (brukes også fra oppgavetavla) */
let hrApneNeste = false;
function apneVurdering(id) { hrApne = id; if (aktiv === 'risiko') visRisiko(); else { hrApneNeste = true; gaaTil('risiko'); } }
/* Når siden åpnes fra menyen, vises lista over vurderinger */
function visRisikoSide() { if (!hrApneNeste) hrApne = null; hrApneNeste = false; return visRisiko(); }

/* ---------- lagring: endringer sendes litt forsinket, så mange tastetrykk blir én lagring ---------- */
let riTimer = null, riVenter = null;
function riLagre(v, straks = false) {
  riVenter = v;
  clearTimeout(riTimer);
  const send = async () => {
    const x = riVenter; riVenter = null; if (!x) return;
    const st_ = $('#hr-lagret');
    try {
      const ny = await put('/risiko/' + x.id, { tittel: x.tittel, dato: x.dato, sone: x.sone, prosjektId: x.prosjektId, rader: x.rader });
      x.endret = ny.endret;
      if (st_) { st_.textContent = 'Lagret'; setTimeout(() => { if (st_.isConnected) st_.textContent = ''; }, 1500); }
    } catch (e) { toast(e.message, true); }
  };
  if (straks) return send();
  riTimer = setTimeout(send, 600);
}
async function riLagreNa() { clearTimeout(riTimer); if (riVenter) await riLagre(riVenter, true); }

/* ================= Siden ================= */
async function visRisiko() {
  await riLagreNa();
  if (!await riHent()) return;
  const v = hrApne ? RI.vurderinger.find(x => x.id === hrApne) : null;
  if (v) return hrEditor(v);
  hrApne = null;
  const erL = erLaerer();
  if (erL && hrGruppe && !RI.mineGrupper.some(g => g.id === hrGruppe)) hrGruppe = '';
  const alle = RI.vurderinger.filter(v => !hrGruppe || v.gruppeId === hrGruppe);
  hrValgt = new Set([...hrValgt].filter(id => alle.some(v => v.id === id)));
  const rader = alle.flatMap(v => v.rader.map(r => ({ r, v, sone: hrRadSone(r, v) })));
  const perSone = SONER.map(s => {
    const her = rader.filter(x => x.sone === s.id);
    return { s, antall: her.length, hoy: her.filter(x => rVerdi(x.r) >= 10).length, apne: her.filter(x => x.r.tiltak.trim() && !x.r.utfort).length };
  });
  const gruppeVelger = erL && RI.mineGrupper.length > 1 ? `<select id="hr-gruppe" class="klassevelger" title="Velg gruppe"><option value="">Alle grupper</option>${RI.mineGrupper.map(g => `<option value="${g.id}" ${g.id === hrGruppe ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}</select>` : '';
  $('#innhold').innerHTML = sidehode('Risikovurderinger', erL ? 'Alle risikovurderinger i gruppene dine, delt inn i faresoner. Åpne en levert vurdering for å godkjenne den eller be om forbedring.'
    : 'Vurder farene før dere starter et arbeid. Du ser vurderingene du er med på. Når den er ferdig, trykker dere «Lever».',
    `${gruppeVelger}<button class="btn sek" id="hr-skriv" ${hrValgt.size ? '' : 'disabled'}>Skriv ut valgte (${hrValgt.size})</button><button class="btn" id="hr-ny">+ Ny risikovurdering</button>`) +
    `<div class="grid">
      ${perSone.map(p => `<div class="kort s3 hr-sonekort" data-sone="${p.s.id}" style="--kc:${p.s.farge};cursor:pointer">
        <div class="kh"><h3 style="color:${p.s.farge}">${p.s.navn}</h3></div>
        <div style="display:flex;gap:18px">
          <div><div class="stor" style="font-size:24px">${p.antall}</div><span class="smaa">risikoer</span></div>
          <div><div class="stor" style="font-size:24px;color:${p.hoy ? 'var(--pink)' : 'inherit'}">${p.hoy}</div><span class="smaa">høy risiko</span></div>
          <div><div class="stor" style="font-size:24px">${p.apne}</div><span class="smaa">åpne tiltak</span></div>
        </div></div>`).join('')}
      <div class="kort s12 gul">
        <div class="verktoylinje"><div class="pv-faner" style="padding:0;border:0">
          <button type="button" data-hrfane="vurderinger" class="${hrFane === 'vurderinger' ? 'aktiv' : ''}">Vurderinger (${alle.length})</button>
          <button type="button" data-hrfane="risikoer" class="${hrFane === 'risikoer' ? 'aktiv' : ''}">Alle risikoer (${rader.length})</button></div>
          <span class="spacer"></span>
          ${hrFane === 'risikoer' ? `<button class="btn sek liten" id="hr-skriv-oversikt">Skriv ut oversikten</button>` : ''}
        </div>
        <div id="hr-innhold"></div>
      </div>
    </div>`;
  $('#hr-ny').onclick = hrNy;
  const gv = $('#hr-gruppe'); if (gv) gv.onchange = () => { hrGruppe = gv.value; visRisiko(); };
  $('#hr-skriv').onclick = () => hrSkrivUt(alle.filter(v => hrValgt.has(v.id)));
  $$('[data-hrfane]').forEach(b => b.onclick = () => { hrFane = b.dataset.hrfane; visRisiko(); });
  $$('.hr-sonekort').forEach(k => k.onclick = () => { hrFane = 'risikoer'; hrSone = k.dataset.sone; visRisiko(); });
  const inn = $('#hr-innhold');

  if (hrFane === 'vurderinger') {
    inn.innerHTML = alle.length ? `<div class="w-tabell"><table><thead><tr><th style="width:36px"><input type="checkbox" id="hr-alle" title="Velg alle" ${hrValgt.size === alle.length ? 'checked' : ''}></th>
      <th>Arbeidsoppdrag</th><th>Prosjekt</th><th>Faresoner</th><th>Dato</th><th>Farer</th><th>Høyeste risiko før → etter</th><th>Status</th></tr></thead><tbody>
      ${alle.map(v => { const m = hrMaks(v); const soner = [...new Set(v.rader.map(r => hrRadSone(r, v)))];
        return `<tr class="klikk" data-v="${v.id}" style="cursor:pointer"><td><input type="checkbox" data-velg="${v.id}" ${hrValgt.has(v.id) ? 'checked' : ''}></td>
          <td><b>${esc(v.tittel || 'Uten tittel')}</b><div class="smaa">${v.heleGruppa ? 'Hele gruppa' : esc(v.med.map(x => x.navn).join(', ') || v.eierNavn || '–')}${erL && RI.mineGrupper.length > 1 ? ' · ' + esc(RI.mineGrupper.find(g => g.id === v.gruppeId)?.navn || '') : ''}</div></td>
          <td>${esc(riProsjekt(v.prosjektId)?.navn || '–')}</td>
          <td>${soner.map(s => `<span class="hr-sonemerke" style="--kc:${(SONER.find(x => x.id === s) || {}).farge}">${soneNavn(s)}</span>`).join(' ')}</td>
          <td>${visDato(v.dato)}</td><td>${v.rader.length}</td>
          <td style="white-space:nowrap">${hrBoks(m.for)} → ${hrBoks(m.etter)}</td><td>${st(v.status, R_STATUS_KL[v.status] || 'ny')}</td></tr>`; }).join('')}
    </tbody></table></div>` : `<div class="tom">${erL ? 'Ingen risikovurderinger ennå.' : 'Du er ikke med på noen risikovurderinger ennå. Trykk «+ Ny risikovurdering», eller be en i gruppa legge deg til.'}</div>`;
    const a = $('#hr-alle', inn); if (a) a.onchange = () => { hrValgt = a.checked ? new Set(alle.map(v => v.id)) : new Set(); visRisiko(); };
    $$('[data-velg]', inn).forEach(c => { c.onclick = e => e.stopPropagation(); c.onchange = () => { c.checked ? hrValgt.add(c.dataset.velg) : hrValgt.delete(c.dataset.velg); visRisiko(); }; });
    $$('tr[data-v]', inn).forEach(tr => tr.onclick = () => { hrApne = tr.dataset.v; visRisiko(); });
    return;
  }

  // Alle risikoer, delt inn i faresoner
  const filtrert = rader.filter(x => !hrSone || x.sone === hrSone);
  inn.innerHTML = `<div class="verktoylinje"><div class="pv-faner" style="padding:0;border:0">
      <button type="button" data-hs="" class="${!hrSone ? 'aktiv' : ''}">Alle soner</button>
      ${SONER.map(s => `<button type="button" data-hs="${s.id}" class="${hrSone === s.id ? 'aktiv' : ''}">${s.navn} (${rader.filter(x => x.sone === s.id).length})</button>`).join('')}</div></div>
    ${filtrert.length ? SONER.filter(s => !hrSone || s.id === hrSone).map(s => {
      const her = filtrert.filter(x => x.sone === s.id).sort((a, b) => rVerdi(b.r) - rVerdi(a.r));
      if (!her.length) return '';
      return `<h4 class="hr-sonetittel" style="--kc:${s.farge}">${s.navn} <span class="smaa">${her.length} risikoer</span></h4>
        <div class="w-tabell"><table><thead><tr><th>Risiko før → etter</th><th>Fare</th><th>Arbeidsoperasjon</th><th>Tiltak</th><th>Ansvarlig</th><th>Fra vurdering</th><th style="width:70px">Utført</th></tr></thead><tbody>
        ${her.map(({ r, v }) => `<tr><td style="white-space:nowrap">${hrBoks(rVerdi(r))} → ${hrBoks(rEtter(r))}</td><td><b>${esc(r.fare || '–')}</b></td><td>${esc(r.operasjon || '–')}</td>
          <td>${esc(r.tiltak || '–')}</td><td>${esc(riAnsvarTekst(v, r) || '–')}</td>
          <td><button class="lenkeknapp" data-apne="${v.id}">${esc(v.tittel || 'Uten tittel')}</button>${riOppgave(r.oppgaveId) ? `<div class="smaa">${esc(riOppgave(r.oppgaveId).tittel)}</div>` : ''}</td>
          <td>${r.tiltak.trim() ? `<input type="checkbox" data-utf="${v.id}|${r.id}" ${r.utfort ? 'checked' : ''} ${v.kanEndre ? '' : 'disabled title="Vurderingen er levert"'}>` : ''}</td></tr>`).join('')}
        </tbody></table></div>`;
    }).join('') : '<div class="tom">Ingen risikoer i denne faresonen.</div>'}`;
  $$('[data-hs]', inn).forEach(b => b.onclick = () => { hrSone = b.dataset.hs; visRisiko(); });
  $$('[data-apne]', inn).forEach(b => b.onclick = () => { hrApne = b.dataset.apne; visRisiko(); });
  $$('[data-utf]', inn).forEach(c => c.onchange = async () => {
    const [vid, rid] = c.dataset.utf.split('|'); const v = RI.vurderinger.find(x => x.id === vid);
    v.rader.find(x => x.id === rid).utfort = c.checked; await riLagre(v, true);
  });
  const so = $('#hr-skriv-oversikt'); if (so) so.onclick = () => hrSkrivOversikt(filtrert);
}

async function hrNy() {
  let gruppeId = '';
  if (erLaerer()) {
    if (!RI.mineGrupper.length) { toast('Du har ikke tilgang til noen grupper.', true); return; }
    gruppeId = hrGruppe || RI.mineGrupper[0].id;
    if (!hrGruppe && RI.mineGrupper.length > 1) {
      gruppeId = await new Promise(res => {
        const m = modal(`<h2>Ny risikovurdering</h2><p>Hvilken gruppe er den for? Alle elevene i gruppa ser den og kan fylle den ut.</p>
          <label class="felt"><span>Gruppe</span><select id="hr-ng">${RI.mineGrupper.map(g => `<option value="${g.id}">${esc(g.navn)}</option>`).join('')}</select></label>
          <div class="knapper"><button class="btn sek" data-a>Avbryt</button><button class="btn" data-ok>Lag</button></div>`);
        $('[data-a]', m.el).onclick = () => { m.lukk(); res(''); };
        $('[data-ok]', m.el).onclick = () => { const v = $('#hr-ng', m.el).value; m.lukk(); res(v); };
      });
      if (!gruppeId) return;
    }
  }
  const v = await prov(() => post('/risiko', { gruppeId, dato: idag(), prosjektId: lpFilter && PL.prosjekter.find(p => p.id === lpFilter && (!gruppeId || p.gruppeId === gruppeId)) ? lpFilter : '' }));
  if (v) { hrApne = v.id; visRisiko(); }
}

/* ---------- Skjema (samme kortbaserte oppsett som i 1.22) ---------- */
function hrEditor(v) {
  const kan = v.kanEndre, erL = erLaerer();
  const { grupper, oppg } = radGrupper(v);
  const mangler = hrMangler(v);
  const m = hrMaks(v);
  const utfort = v.rader.filter(r => r.utfort).length;
  const fyltUt = v.rader.length ? v.rader.filter(r => r.fare.trim() && (!r.tiltak.trim() || rEtter(r) !== null) && (rVerdi(r) < 10 || r.tiltak.trim())).length / v.rader.length : 0;
  const omOk = !!v.tittel.trim();
  const fremdrift = Math.round((omOk ? 25 : 0) + fyltUt * 50 + (mangler.length ? 0 : 25));
  const sone = SONER.find(s => s.id === v.sone) || SONER[0];
  const dis = kan ? '' : 'disabled';
  const knapper = (r, felt, etter, navn) => [1, 2, 3, 4, 5].map(n => `<button type="button" class="hr-sk ${+r[felt] === n ? (etter ? 'valgt-etter' : 'valgt') : ''}" data-sk="${r.id}|${felt}|${n}" aria-label="${navn} ${n}" aria-pressed="${+r[felt] === n}" ${dis}>${n}</button>`).join('');
  const steg = [['hr-om', 'Om arbeidet', omOk], ['hr-farer', 'Farer og tiltak', v.rader.length && fyltUt === 1], ['hr-oppsummering', 'Oppsummering', !mangler.length], ['hr-lever', 'Levering', v.status !== 'Utkast']];
  // de som kan være ansvarlige: de som er med, og lærerne
  const ansvarlige = v.heleGruppa ? (RI.personer[v.gruppeId] || []).map(x => ({ id: x.id, navn: x.navn + (x.rolle === 'elev' ? '' : ' (lærer)') }))
    : [...v.med.map(x => ({ id: x.id, navn: x.navn })), ...(RI.personer[v.gruppeId] || []).filter(x => x.rolle !== 'elev').map(x => ({ id: x.id, navn: x.navn + ' (lærer)' }))];
  const gruppeElever = (RI.personer[v.gruppeId] || []).filter(x => x.rolle === 'elev');
  const prosjekterHer = RI.prosjekter.filter(p => p.gruppeId === v.gruppeId);

  const tell = {};
  v.rader.forEach(r => { const s = hrMatriseEtter ? +r.s2 : +r.s, k = hrMatriseEtter ? +r.k2 : +r.k; if (s && k) tell[`${s}-${k}`] = (tell[`${s}-${k}`] || 0) + 1; });
  let matrise = '<div class="matrise"><div class="akse"></div>' + [1, 2, 3, 4, 5].map(k => `<div class="akse">K${k}</div>`).join('');
  for (let s = 5; s >= 1; s--) { matrise += `<div class="akse">S${s}</div>`; for (let k = 1; k <= 5; k++) matrise += `<div class="${rKlasse(s * k)} ${tell[`${s}-${k}`] ? 'hr-treff' : ''}">${tell[`${s}-${k}`] || ''}</div>`; }
  matrise += '</div>';

  const radKort = (r, nr) => {
    const rf = rVerdi(r), re = rEtter(r), rs = hrRadSone(r, v);
    return `<article class="hr-fare" data-rad="${r.id}">
      <header><b>Fare ${nr}</b>
        ${oppg.length ? `<select class="hr-mini" data-f="oppgaveId" aria-label="Oppgave" ${dis}><option value="">Uten oppgave</option>${oppg.map(o => `<option value="${o.id}" ${o.id === r.oppgaveId ? 'selected' : ''}>Oppgave: ${esc(o.tittel)}</option>`).join('')}</select>` : ''}
        <select class="hr-mini" data-f="sone" aria-label="Faresone" style="--kc:${(SONER.find(s => s.id === rs) || {}).farge}" ${dis}>${SONER.map(s => `<option value="${s.id}" ${s.id === rs ? 'selected' : ''}>Faresone: ${s.navn}</option>`).join('')}</select>
        <span class="spacer"></span>
        ${r.tiltak.trim() && re === null ? '<span class="hr-varsel">Mangler vurdering etter tiltak</span>' : ''}
        ${kan ? '<button type="button" class="hr-slett" data-slett-rad aria-label="Fjern faren">✕</button>' : ''}</header>
      <div class="hr-fare-innhold">
        <div class="hr-del">
          <label class="felt"><span>Arbeidsoperasjon</span><input type="text" data-f="operasjon" value="${esc(r.operasjon)}" placeholder="Hva skal gjøres?" maxlength="300" ${dis}></label>
          <label class="felt"><span>Fare / uønsket hendelse</span><textarea data-f="fare" placeholder="Hva kan gå galt?" ${dis}>${esc(r.fare)}</textarea></label>
        </div>
        <div class="hr-del">
          <div class="hr-delhode for">FØR TILTAK</div>
          <div class="hr-vurder"><div>
            <div class="hr-skrad" role="group" aria-label="Sannsynlighet før tiltak"><span>S</span>${knapper(r, 's', false, 'Sannsynlighet')}</div>
            <div class="hr-skrad" role="group" aria-label="Konsekvens før tiltak"><span>K</span>${knapper(r, 'k', false, 'Konsekvens')}</div></div>
            <div class="hr-stor">${hrBoks(rf, 'stor')}<span class="smaa">${rTekst(rf)}</span></div></div>
          <label class="felt" style="margin-top:12px"><span>Tiltak</span><textarea data-f="tiltak" placeholder="Hvordan hindrer vi det?" ${dis}>${esc(r.tiltak)}</textarea></label>
          ${kan ? `<div class="hr-forslag"><span class="smaa">Forslag:</span>${HR_FORSLAG.map(t => `<button type="button" data-forslag="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>` : ''}
        </div>
        <div class="hr-del">
          <div class="hr-delhode etter">ETTER TILTAK</div>
          <div class="hr-vurder"><div>
            <div class="hr-skrad" role="group" aria-label="Sannsynlighet etter tiltak"><span>S</span>${knapper(r, 's2', true, 'Sannsynlighet etter tiltak')}</div>
            <div class="hr-skrad" role="group" aria-label="Konsekvens etter tiltak"><span>K</span>${knapper(r, 'k2', true, 'Konsekvens etter tiltak')}</div></div>
            <div class="hr-stor">${hrBoks(rf)} <span class="smaa">→</span> ${hrBoks(re, 'stor')}</div></div>
          <div class="felt" style="margin-top:12px"><span>Ansvarlig (én eller flere)</span>
            <div class="ri-ansv">${ansvarlige.length ? ansvarlige.map(a => `<button type="button" class="ri-chip ${(r.ansvar || []).includes(a.id) ? 'valgt' : ''}" data-ansv="${a.id}" ${dis}>${esc(a.navn)}</button>`).join('') : '<span class="smaa">Ingen å velge</span>'}</div></div>
          <label class="sjekk" style="border:0"><input type="checkbox" data-utfort ${r.utfort ? 'checked' : ''} ${dis}>Tiltaket er gjennomført</label>
        </div>
      </div></article>`;
  };

  const statusTekst = v.status === 'Levert' ? 'Levert til læreren. Den er låst til læreren har vurdert den.'
    : v.status === 'Godkjent' ? `Godkjent${v.vurdertAv ? ' av ' + esc(v.vurdertAv) : ''}${v.vurdertTid ? ' ' + visDato(v.vurdertTid) : ''}.`
    : v.status === 'Må forbedres' ? 'Læreren ber dere forbedre vurderingen. Rett den og lever på nytt.' : 'Endringer lagres automatisk.';
  $('#innhold').innerHTML = sidehode(v.tittel || 'Ny risikovurdering', `${st(v.status, R_STATUS_KL[v.status] || 'ny')} ${statusTekst} <span class="smaa" id="hr-lagret"></span>`,
    `<button class="btn sek" id="hr-tilbake">← Alle vurderinger</button><button class="btn sek" id="hr-skriv-en">Skriv ut</button>
     ${['Utkast', 'Må forbedres'].includes(v.status) ? `<button class="btn" id="hr-lever-knapp" ${mangler.length ? 'title="Fyll ut det som mangler først"' : ''}>Lever til lærer</button>` : ''}
     ${erL || (v.eierId === meg.id && v.status === 'Utkast') ? '<button class="btn fare" id="hr-slett">Slett</button>' : ''}`) +
    `<div class="hr-oppsett">
      <nav class="hr-steg" aria-label="Steg i risikovurderingen">
        ${steg.map(([id, navn, ok], i) => `<a href="#${id}" data-hopp="${id}" class="${ok ? 'ok' : ''}"><span>${ok ? '✓' : i + 1}</span>${navn}</a>`).join('')}
        <div class="bar" style="margin:12px 12px 4px"><span style="width:${fremdrift}%;background:var(--green)"></span></div>
        <div class="smaa" style="margin:0 12px">${fremdrift} % ferdig</div>
      </nav>
      <div class="hr-hoved">
        <div class="hr-venstre">
          <section id="hr-om" class="kort s12 rosa">
            <div class="kh"><h3>1 · Om arbeidet</h3></div>
            <label class="felt"><span>Arbeidsoppdrag</span><input type="text" data-v="tittel" value="${esc(v.tittel)}" placeholder="F.eks. Montering av vindu i yttervegg" maxlength="200" ${dis}></label>
            <div class="rad">
              <label class="felt"><span>Dato</span><input type="date" data-v="dato" value="${v.dato || ''}" ${dis}></label>
              <label class="felt"><span>Prosjekt</span><select data-v="prosjektId" ${dis}><option value="">Ikke knyttet til prosjekt</option>${prosjekterHer.map(p => `<option value="${p.id}" ${p.id === v.prosjektId ? 'selected' : ''}>${esc(p.navn)}</option>`).join('')}</select></label>
            </div>
            ${v.heleGruppa ? `<div class="felt"><span>Med på vurderingen</span><div class="ri-ansv"><span class="ri-chip valgt">Hele gruppa${esc(RI.mineGrupper.find(g => g.id === v.gruppeId) ? ' – ' + RI.mineGrupper.find(g => g.id === v.gruppeId).navn : '')}</span><span class="smaa">Laget av ${esc(v.eierNavn || 'læreren')}. Alle elevene i gruppa ser og fyller ut denne vurderingen.</span></div></div>` : `<div class="felt"><span>Med på vurderingen (bare elever fra samme gruppe)</span>
              <div class="ri-ansv" id="hr-med">${v.med.map(x => `<span class="ri-chip valgt">${esc(x.navn)}${x.id === v.eierId ? ' <i class="smaa">(laget den)</i>' : ''}${kan && (erL || x.id !== meg.id) ? ` <button type="button" class="ri-x" data-ut="${x.id}" title="Ta ut">×</button>` : ''}</span>`).join('') || '<span class="smaa">Ingen elever ennå.</span>'}
              ${kan ? `<select id="hr-legg-med" class="ri-legg"><option value="">+ Legg til medelev …</option>${gruppeElever.filter(e => !v.med.some(x => x.id === e.id)).map(e => `<option value="${e.id}">${esc(e.navn)}</option>`).join('')}</select>` : ''}</div></div>`}
            <div class="felt"><span>Hovedsone (nye farer får denne faresonen)</span>
              <div class="hr-soner" role="group" aria-label="Velg sone">${SONER.map(s => `<button type="button" data-hovedsone="${s.id}" aria-pressed="${s.id === v.sone}" style="--kc:${s.farge}" class="${s.id === v.sone ? 'valgt' : ''}" ${dis}>${s.navn}</button>`).join('')}</div></div>
            <p class="smaa" style="margin:0">Typiske farer i ${sone.navn.toLowerCase()}: ${sone.hint}.</p>
          </section>

          <section id="hr-farer">
            <div class="hr-seksjonshode"><h3>2 · Farer og tiltak</h3><span class="smaa">Gi S og K fra 1 (svært lav) til 5 (svært høy). Risiko = S × K. Fra 10 og oppover må tiltak være på plass før arbeidet starter.</span></div>
            ${grupper.map(g => (oppg.length && g.o ? `<div class="hr-gruppe">Oppgave: ${esc(g.o.tittel)} <span class="smaa">${esc(riNavn(v.gruppeId, g.o.ansvarlig))}${g.o.start || g.o.frist ? ' · ' + visDato(g.o.start) + ' – ' + visDato(g.o.frist) : ''}</span>
                ${kan ? `<button class="lenkeknapp" data-ny-i="${g.o.id}">+ Fare i denne oppgaven</button>` : ''}</div>` : (oppg.length && g.rader.length ? '<div class="hr-gruppe">Uten oppgave</div>' : ''))
              + g.rader.map(r => radKort(r, v.rader.indexOf(r) + 1)).join('')).join('')}
            ${kan ? `<div class="verktoylinje" style="margin-top:4px"><button type="button" class="btn sek" id="hr-ny-fare">+ Ny fare</button>
              ${(() => { const ledige = oppg.filter(o => !v.rader.some(r => r.oppgaveId === o.id)); return ledige.length ? `<select id="hr-legg-oppg" style="width:auto"><option value="">+ Vurder en oppgave fra prosjektet …</option>${ledige.map(o => `<option value="${o.id}">${esc(o.tittel)}</option>`).join('')}</select>` : ''; })()}</div>` : ''}
          </section>

          <section id="hr-lever" class="kort s12 cyan">
            <div class="kh"><h3>4 · Levering og lærerens vurdering</h3></div>
            ${erL ? `<div class="rad"><label class="felt auto" style="min-width:220px"><span>Status</span><select id="hr-status">${['Utkast', 'Levert', 'Godkjent', 'Må forbedres'].map(s => `<option ${s === v.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
              <label class="felt"><span>Kommentar til elevene</span><textarea id="hr-kommentar" placeholder="Skriv en kort kommentar …">${esc(v.kommentar)}</textarea></label>
              <div class="w-knapper" style="justify-content:flex-start"><button class="btn" id="hr-vurder-lagre">Lagre vurderingen</button>
                <button class="btn sek" data-hurtig="Godkjent">Godkjent</button><button class="btn fare" data-hurtig="Må forbedres">Må forbedres</button></div>
              <p class="smaa" style="margin:10px 0 0">«Må forbedres» åpner vurderingen igjen, så elevene kan rette den og levere på nytt.</p>`
            : `<p class="smaa" style="margin-top:0">${v.status === 'Utkast' ? 'Når alt er fylt ut, trykker en av dere «Lever til lærer». Da låses vurderingen til læreren har sett på den.' : statusTekst}</p>
              ${v.kommentar ? `<div class="lg-tilbake"><div class="smaa">Kommentar fra ${esc(v.vurdertAv || 'læreren')}${v.vurdertTid ? ' · ' + visDato(v.vurdertTid) : ''}</div>${esc(v.kommentar)}</div>` : ''}`}
          </section>
        </div>

        <aside class="hr-hoyre" id="hr-oppsummering">
          <section class="kort s12 lilla">
            <div class="kh"><h3>Risikomatrise</h3><div class="hoyre"><div class="pv-faner" style="padding:0;border:0">
              <button type="button" data-mx="0" class="${hrMatriseEtter ? '' : 'aktiv'}">Før</button><button type="button" data-mx="1" class="${hrMatriseEtter ? 'aktiv' : ''}">Etter</button></div></div></div>
            ${matrise}<p class="smaa" style="margin:8px 0 0">Tallene viser hvor mange farer som ligger i hver rute.</p>
          </section>
          <section class="kort s12 gronn">
            <div class="kh"><h3>3 · Oppsummering</h3></div>
            <div class="hr-tall">
              <div><span class="smaa">Farer</span><b>${v.rader.length}</b></div>
              <div><span class="smaa">Tiltak gjennomført</span><b>${utfort} / ${v.rader.filter(r => r.tiltak.trim()).length}</b></div>
              <div style="grid-column:span 2"><span class="smaa">Høyeste risiko før → etter tiltak</span><div style="display:flex;gap:8px;align-items:center;margin-top:6px">${hrBoks(m.for)} → ${hrBoks(m.etter)}</div></div>
            </div>
            <div class="smaa" style="margin-top:14px;font-weight:700">Før dere kan levere</div>
            ${mangler.length ? `<ul class="hr-mangler">${mangler.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p style="color:var(--green);font-weight:600;margin:8px 0 0">✓ Alt er fylt ut. Dere kan levere.</p>'}
          </section>
        </aside>
      </div>
    </div>`;

  // ----- hendelser -----
  const tegnPaaNytt = () => hrEditor(v);
  $('#hr-tilbake').onclick = async () => { await riLagreNa(); hrApne = null; visRisiko(); };
  $('#hr-skriv-en').onclick = () => hrSkrivUt([v]);
  const sl = $('#hr-slett');
  if (sl) sl.onclick = async () => {
    if (!await bekreft('Risikovurderingen slettes for alle som er med på den. Dette kan ikke angres.', { ja: 'Slett', fare: true, tittel: 'Slette risikovurderingen?' })) return;
    clearTimeout(riTimer); riVenter = null;
    if (await prov(() => slett('/risiko/' + v.id))) { toast('Risikovurderingen er slettet.'); hrApne = null; visRisiko(); }
  };
  const lb = $('#hr-lever-knapp');
  if (lb) lb.onclick = async () => {
    await riLagreNa();
    if (!await bekreft('Vurderingen sendes til læreren og låses til læreren har sett på den.', { ja: 'Lever', tittel: 'Lever til lærer?' })) return;
    const r = await prov(() => post(`/risiko/${v.id}/lever`));
    if (r) { toast('Risikovurderingen er levert til læreren.'); visRisiko(); }
  };
  $$('[data-hopp]').forEach(a => a.onclick = e => { e.preventDefault(); const mal = document.getElementById(a.dataset.hopp); if (mal) mal.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $$('[data-mx]').forEach(b => b.onclick = () => { hrMatriseEtter = b.dataset.mx === '1'; tegnPaaNytt(); });
  if (erL) {
    const lagreVurd = async (status) => {
      const r = await prov(() => put(`/risiko/${v.id}/vurdering`, { status, kommentar: $('#hr-kommentar').value }));
      if (r) { toast(`Vurderingen er satt til «${status}».`); Object.assign(v, r); tegnPaaNytt(); }
    };
    $('#hr-vurder-lagre').onclick = () => lagreVurd($('#hr-status').value);
    $$('[data-hurtig]').forEach(b => b.onclick = () => lagreVurd(b.dataset.hurtig));
  }
  if (!kan) return;

  const tittelOppdater = () => { $('.sidehode h1').textContent = v.tittel || 'Ny risikovurdering'; };
  $$('[data-v]').forEach(i => {
    if (i.tagName === 'SELECT') i.onchange = async () => { v[i.dataset.v] = i.value; await riLagre(v, true); visRisiko(); };
    else if (i.type === 'date') i.onchange = () => { v[i.dataset.v] = i.value; riLagre(v); };
    else i.oninput = () => { v[i.dataset.v] = i.value; riLagre(v); if (i.dataset.v === 'tittel') tittelOppdater(); };
  });
  const settMed = async (ider) => { await riLagreNa(); const r = await prov(() => put(`/risiko/${v.id}/med`, { med: ider })); if (r) { if (!r.med.some(x => x.id === meg.id) && !erL) { hrApne = null; visRisiko(); return; } visRisiko(); } };
  const lm = $('#hr-legg-med'); if (lm) lm.onchange = () => { if (lm.value) settMed([...v.med.map(x => x.id), lm.value]); };
  $$('[data-ut]').forEach(b => b.onclick = async () => {
    const x = v.med.find(m => m.id === b.dataset.ut);
    if (await bekreft(`${esc(x?.navn || 'Eleven')} tas ut av vurderingen og ser den ikke lenger.`, { ja: 'Ta ut', tittel: 'Ta ut av vurderingen?' })) settMed(v.med.map(m => m.id).filter(id => id !== b.dataset.ut));
  });
  $$('[data-hovedsone]').forEach(b => b.onclick = () => { v.sone = b.dataset.hovedsone; riLagre(v); tegnPaaNytt(); });
  $('#hr-ny-fare').onclick = () => { v.rader.push(nyRad(v)); riLagre(v); tegnPaaNytt(); };
  $$('[data-ny-i]').forEach(b => b.onclick = () => { v.rader.push(nyRad(v, { oppgaveId: b.dataset.nyI })); riLagre(v); tegnPaaNytt(); });
  const lo = $('#hr-legg-oppg'); if (lo) lo.onchange = () => { const o = riOppgave(lo.value); if (o) { v.rader.push(nyRad(v, { oppgaveId: o.id, operasjon: o.tittel })); riLagre(v); tegnPaaNytt(); } };

  $$('.hr-fare').forEach(kort => {
    const r = v.rader.find(x => x.id === kort.dataset.rad);
    $$('[data-f]', kort).forEach(i => {
      if (i.tagName === 'SELECT') i.onchange = () => { r[i.dataset.f] = i.value; riLagre(v); tegnPaaNytt(); };
      else i.oninput = () => { r[i.dataset.f] = i.value; riLagre(v); };
    });
    $$('[data-sk]', kort).forEach(b => b.onclick = () => { const [, felt, n] = b.dataset.sk.split('|'); r[felt] = +r[felt] === +n && felt.endsWith('2') ? '' : +n; riLagre(v); tegnPaaNytt(); });
    $$('[data-forslag]', kort).forEach(b => b.onclick = () => { const t = b.dataset.forslag.toLowerCase(); r.tiltak = r.tiltak.trim() ? `${r.tiltak.trim()}, ${t}` : b.dataset.forslag; riLagre(v); tegnPaaNytt(); });
    $$('[data-ansv]', kort).forEach(b => b.onclick = () => { const id = b.dataset.ansv; r.ansvar = (r.ansvar || []).includes(id) ? r.ansvar.filter(x => x !== id) : [...(r.ansvar || []), id]; riLagre(v); b.classList.toggle('valgt'); });
    $('[data-utfort]', kort).onchange = e => { r.utfort = e.target.checked; riLagre(v); tegnPaaNytt(); };
    const sr = $('[data-slett-rad]', kort);
    if (sr) sr.onclick = async () => { if (r.fare.trim() || r.tiltak.trim() ? await bekreft('Fjerne denne faren?', { ja: 'Fjern', fare: true }) : true) { v.rader = v.rader.filter(x => x !== r); riLagre(v); tegnPaaNytt(); } };
  });
}

/* ---------- Utskrift ---------- */
function hrUtskriftEn(v) {
  const prosjekt = riProsjekt(v.prosjektId)?.navn;
  const { grupper, oppg } = radGrupper(v);
  const m = hrMaks(v);
  return `<div class="hr-utskrift">
    <h1>Risikovurdering: ${esc(v.tittel || 'Uten tittel')}</h1>
    <div class="meta">${v.heleGruppa ? 'Hele gruppa' : esc(v.med.map(x => x.navn).join(', ') || v.eierNavn)}${prosjekt ? ' · Prosjekt: ' + esc(prosjekt) : ''} · Hovedsone: ${soneNavn(v.sone)} · ${visDato(v.dato)} · Status: ${esc(v.status)} · Høyeste risiko før → etter: ${m.for || '–'} → ${m.etter || '–'}</div>
    <table class="ri-tab"><thead><tr><th colspan="3"></th><th colspan="3">Før tiltak</th><th></th><th colspan="3">Etter tiltak</th><th colspan="2"></th></tr>
      <tr><th>Faresone</th><th>Arbeidsoperasjon</th><th>Fare / uønsket hendelse</th><th>S</th><th>K</th><th>R</th><th>Tiltak</th><th>S</th><th>K</th><th>R</th><th>Ansvarlig</th><th>Utført</th></tr></thead><tbody>
    ${grupper.map(g => (oppg.length ? `<tr><td colspan="12" style="font-weight:700;background:#eee">${g.o ? 'Oppgave: ' + esc(g.o.tittel) : 'Uten oppgave'}</td></tr>` : '') +
      g.rader.map(r => `<tr><td>${soneNavn(hrRadSone(r, v))}</td><td>${esc(r.operasjon)}</td><td>${esc(r.fare)}</td><td>${r.s}</td><td>${r.k}</td><td>${rBoks(rVerdi(r))}</td>
        <td>${esc(r.tiltak)}</td><td>${r.s2 || '–'}</td><td>${r.k2 || '–'}</td><td>${rBoks(rEtter(r))}</td><td>${esc(riAnsvarTekst(v, r))}</td><td>${r.utfort ? '✓' : ''}</td></tr>`).join('')).join('')}
    </tbody></table>
    ${v.kommentar ? `<p><b>Kommentar fra lærer:</b> ${esc(v.kommentar)}</p>` : ''}
    <p style="margin-top:28px">Signatur elev: ______________________ &nbsp;&nbsp;&nbsp; Signatur lærer: ______________________</p></div>`;
}
function hrSkrivUt(liste) {
  if (!liste.length) return;
  plSkrivUt(liste.map(hrUtskriftEn).join('<div class="sideskift"></div>'));
}
function hrSkrivOversikt(rader) {
  plSkrivUt(`<h1>Oversikt over risikoer${hrSone ? ' – ' + soneNavn(hrSone) : ''}</h1><div class="meta">Skrevet ut ${visDato(idag())} · ${rader.length} risikoer</div>` +
    SONER.filter(s => !hrSone || s.id === hrSone).map(s => {
      const her = rader.filter(x => x.sone === s.id).sort((a, b) => rVerdi(b.r) - rVerdi(a.r));
      if (!her.length) return '';
      return `<h2 style="font-size:15px;margin:16px 0 6px">${s.navn}</h2><table class="ri-tab"><thead><tr><th>R før</th><th>R etter</th><th>Fare</th><th>Arbeidsoperasjon</th><th>Tiltak</th><th>Ansvarlig</th><th>Vurdering</th><th>Utført</th></tr></thead><tbody>
        ${her.map(({ r, v }) => `<tr><td>${rBoks(rVerdi(r))}</td><td>${rBoks(rEtter(r))}</td><td>${esc(r.fare)}</td><td>${esc(r.operasjon)}</td><td>${esc(r.tiltak)}</td><td>${esc(riAnsvarTekst(v, r))}</td><td>${esc(v.tittel)}</td><td>${r.utfort ? '✓' : ''}</td></tr>`).join('')}</tbody></table>`;
    }).join(''));
}
