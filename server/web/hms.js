/* VEKTRA i nettleseren – Prosjektledelse › HMS-sjekkliste. Samme oppsett som Arbeidsmiljø › HMS-sjekkliste i 1.22.
   Hver gruppe har sin egen sjekkliste; bare lærerne endrer punktene. Elever og lærere gjør kontroller, og hele gruppa
   ser dem. Punkter som ikke er i orden, kan bli avvik med én gang (merket «HMS-kontroll»). */
'use strict';

let HM = { grupper: [], punkter: [], kontroller: [], steder: [], standard: [], kanEndreListe: false };
let hmGruppe = '';
async function hmHent() { const r = await prov(() => hent('/hms')); if (r) HM = r; return !!r; }

async function visHms() {
  if (!await hmHent()) return;
  const erL = HM.kanEndreListe;
  const VG = HM.grupper, MG = HM.minGruppe || '';
  if (!VG.length) {
    $('#innhold').innerHTML = sidehode('HMS-sjekkliste', '') + `<div class="grid">${kort('HMS-sjekkliste', `<div class="tom">${erL ? 'Du har ikke tilgang til noen grupper ennå.' : 'Du er ikke med i noen gruppe ennå. Spør læreren.'}</div>`)}</div>`;
    return;
  }
  // valgt = gruppa øverst ('' = alle). hmGruppe = gruppa man gjør kontroller i: den valgte hvis man kan jobbe der,
  // ellers elevens egen gruppe (eller lærerens eneste) når «Alle grupper» er valgt
  const valgt = plgHent(VG, MG);
  const gNavnFor = id => VG.find(g => g.id === id)?.navn || '';
  hmGruppe = valgt ? ((erL || valgt === MG) ? valgt : '') : (erL ? (VG.length === 1 ? VG[0].id : '') : MG);
  const gNavn = hmGruppe ? gNavnFor(hmGruppe) : '';
  const punkter = HM.punkter.filter(p => p.gruppeId === hmGruppe);
  const kontroller = HM.kontroller.filter(k => !valgt || k.gruppeId === valgt);
  const visGruppe = !valgt && VG.length > 1;
  const velger = plgVelger(VG, MG);
  const sisteOk = kontroller[0] ? `Siste kontroll ${visDato(kontroller[0].dato)}: ${kontroller[0].ok} av ${kontroller[0].totalt} i orden` : 'Ingen kontroller ennå';

  const nyKontroll = !hmGruppe ? `<div class="tom">${valgt ? '🔒 Du kan bare gjøre kontroller i din egen gruppe.' : 'Velg en gruppe øverst for å gjøre en kontroll eller endre sjekklista.'}</div>`
    : punkter.length ? `
    <div class="w-skjema" style="display:grid;grid-template-columns:160px 1fr;gap:10px;margin-bottom:12px">
      <label class="felt"><span>Dato</span><input type="date" id="hm-dato" value="${idag()}"></label>
      <label class="felt"><span>Sted</span><input type="text" id="hm-sted" list="hm-steder" placeholder="F.eks. Verkstedet, byggeplassen" maxlength="100"><datalist id="hm-steder">${HM.steder.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
    </div>
    <div class="smaa" style="margin-bottom:6px">Kryss av det som er i orden:</div>
    <div id="hm-punkter" style="display:flex;flex-direction:column;gap:6px">
      ${punkter.map(p => `<label class="hm-punkt" style="display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:10px;cursor:pointer"><input type="checkbox" data-p="${p.id}" style="width:18px;height:18px"> <span>${esc(p.tekst)}</span></label>`).join('')}
    </div>
    <label class="felt" style="margin-top:10px"><span>Kommentar</span><textarea id="hm-kommentar" rows="2" maxlength="2000" placeholder="Valgfritt"></textarea></label>
    <div style="display:flex;gap:10px;align-items:center;margin-top:10px;flex-wrap:wrap">
      <button class="btn" id="hm-lagre">Lagre kontroll</button>
      <button class="btn sek" id="hm-alle">Alt er i orden</button>
      <span class="smaa" id="hm-telling">0 av ${punkter.length} i orden</span>
    </div>`
    : `<div class="tom">Sjekklista for ${esc(gNavn)} er tom.${erL ? ' Legg inn punkter til høyre, eller bruk standardlista.' : ' Læreren må legge inn punkter først.'}</div>`;

  const andreGrupper = HM.grupper.filter(g => g.id !== hmGruppe && HM.punkter.some(p => p.gruppeId === g.id));
  const listeKort = erL && hmGruppe ? kort('Punkter i sjekklista', `
    <div class="smaa" style="margin-bottom:8px">Gjelder bare ${esc(gNavn)}. Elevene ser punktene når de gjør en kontroll.</div>
    ${punkter.length ? `<div style="display:flex;flex-direction:column;gap:6px">${punkter.map((p, i) => `
      <div style="display:flex;gap:6px;align-items:center"><input type="text" value="${esc(p.tekst)}" data-endre="${p.id}" maxlength="200" style="flex:1">
        <button class="btn sek liten" data-opp="${p.id}" ${i ? '' : 'disabled'} title="Flytt opp">↑</button>
        <button class="btn sek liten" data-ned="${p.id}" ${i < punkter.length - 1 ? '' : 'disabled'} title="Flytt ned">↓</button>
        <button class="btn sek liten" data-fjern="${p.id}" title="Fjern punktet">✕</button></div>`).join('')}</div>`
      : `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px"><button class="btn sek" id="hm-standard">Bruk standardlista (${HM.standard.length} punkter)</button>
         ${andreGrupper.length ? `<select id="hm-kopier" style="width:auto;min-width:0"><option value="">Kopier fra gruppe …</option>${andreGrupper.map(g => `<option value="${g.id}">${esc(g.navn)}</option>`).join('')}</select>` : ''}</div>`}
    <div style="display:flex;gap:8px;margin-top:10px"><input type="text" id="hm-nytt" placeholder="Nytt punkt" maxlength="200" style="flex:1"><button class="btn" id="hm-legg">Legg til</button></div>`, 's5') : '';

  const tidligere = kort('Tidligere kontroller', kontroller.length ? `<div class="w-tabell"><table><thead><tr><th>Dato</th>${visGruppe ? '<th>Gruppe</th>' : ''}<th>Sted</th><th>Resultat</th><th>Mangler</th><th>Utført av</th>${erL ? '<th></th>' : ''}</tr></thead><tbody>
      ${kontroller.map(k => `<tr><td style="white-space:nowrap">${visDato(k.dato)}</td>${visGruppe ? `<td>${esc(gNavnFor(k.gruppeId))}</td>` : ''}<td>${esc(k.sted || '–')}</td>
        <td style="white-space:nowrap">${st(`${k.ok} / ${k.totalt}`, k.ok === k.totalt ? 'ok' : k.ok >= k.totalt / 2 ? 'pa' : 'hoy')}</td>
        <td>${k.mangler.length ? k.mangler.map(m => `<div>• ${esc(m)}</div>`).join('') : '<span class="smaa">Ingen</span>'}
          ${k.kommentar ? `<div class="smaa" style="margin-top:4px">${esc(k.kommentar)}</div>` : ''}
          ${k.avvik.length ? `<div class="w-chips" style="margin-top:4px">${k.avvik.map(a => `<span class="status st-ny klikk" data-avvik="${a.id}" style="cursor:pointer" title="Åpne avviket">${esc(a.kode)}</span>`).join('')}</div>` : ''}</td>
        <td>${esc(k.avNavn || '–')}</td>${erL ? `<td><button class="btn sek liten" data-slettk="${k.id}" title="Slett kontrollen">Slett</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
    : '<div class="tom">Ingen kontroller ennå.</div>', 's12');

  $('#innhold').innerHTML = sidehode('HMS-sjekkliste', `${esc(valgt ? gNavnFor(valgt) : 'Alle grupper')} · ${sisteOk}`,
    `${velger}<button class="btn sek" id="hm-skriv-tom" ${punkter.length ? '' : 'disabled'} title="Tom sjekkliste til å fylle ut på papir">Skriv ut tom liste</button>
     <button class="btn sek" id="hm-skriv" ${kontroller.length ? '' : 'disabled'}>Skriv ut kontrollene</button>`) + plgBanner(VG, MG) +
    `<div class="grid">${kort('Ny kontroll' + (hmGruppe && hmGruppe !== valgt ? ' · ' + esc(gNavn) : ''), nyKontroll, listeKort ? 's7' : 's12')}${listeKort}${tidligere}</div>`;
  koblHms(punkter, kontroller, valgt ? gNavnFor(valgt) : 'Alle grupper');
  plgKobl(visHms); plgKoblBanner(visHms, MG);
}

function koblHms(punkter, kontroller, gNavn) {
  const bokser = () => [...document.querySelectorAll('#hm-punkter input[data-p]')];
  const tell = () => { const t = $('#hm-telling'); if (t) t.textContent = `${bokser().filter(b => b.checked).length} av ${punkter.length} i orden`; };
  bokser().forEach(b => b.onchange = tell);
  const alle = $('#hm-alle'); if (alle) alle.onclick = () => { bokser().forEach(b => b.checked = true); tell(); };
  const lagre = $('#hm-lagre');
  if (lagre) lagre.onclick = async () => {
    const iOrden = bokser().filter(b => b.checked).map(b => b.dataset.p);
    const mangler = punkter.length - iOrden.length;
    let lagAvvik = false;
    if (mangler) lagAvvik = await bekreft(`${mangler} ${mangler === 1 ? 'punkt er' : 'punkter er'} ikke i orden. Vil du melde ${mangler === 1 ? 'det' : 'dem'} som avvik med én gang? Hvert punkt blir et eget avvik merket «HMS-kontroll».`,
      { tittel: 'Melde avvik?', ja: 'Ja, meld avvik', nei: 'Nei, bare lagre' });
    lagre.disabled = true;
    const r = await prov(() => post('/hms/kontroller', { gruppeId: hmGruppe, dato: $('#hm-dato').value || idag(), sted: $('#hm-sted').value, iOrden, kommentar: $('#hm-kommentar').value, lagAvvik }));
    lagre.disabled = false;
    if (!r) return;
    toast(r.avvik.length ? `Kontrollen er lagret, og ${r.avvik.length} avvik er meldt (${r.avvik.join(', ')}).` : 'Kontrollen er lagret.');
    if (r.avvik.length) menyTall = null;
    visHms();
  };
  // punkter (lærer)
  const legg = async (tekster) => { if (await prov(() => post('/hms/punkter', { gruppeId: hmGruppe, tekster }))) visHms(); };
  const ny = $('#hm-nytt'), lb = $('#hm-legg');
  if (lb) { lb.onclick = () => { const t = ny.value.trim(); if (t) legg([t]); }; ny.onkeydown = e => { if (e.key === 'Enter') lb.click(); }; }
  const std = $('#hm-standard'); if (std) std.onclick = () => legg(HM.standard);
  const kop = $('#hm-kopier'); if (kop) kop.onchange = () => { if (kop.value) legg(HM.punkter.filter(p => p.gruppeId === kop.value).map(p => p.tekst)); };
  document.querySelectorAll('[data-endre]').forEach(i => i.onchange = async () => {
    const t = i.value.trim(); if (!t) { i.value = punkter.find(p => p.id === i.dataset.endre)?.tekst || ''; return; }
    if (await prov(() => put('/hms/punkter/' + i.dataset.endre, { tekst: t }))) toast('Punktet er endret.');
  });
  const bytt = async (id, retning) => {
    const i = punkter.findIndex(p => p.id === id), j = i + retning; if (j < 0 || j >= punkter.length) return;
    const rekke = punkter.map(p => p.id); [rekke[i], rekke[j]] = [rekke[j], rekke[i]];
    await prov(async () => { for (let n = 0; n < rekke.length; n++) await put('/hms/punkter/' + rekke[n], { rekkefolge: n + 1 }); });
    visHms();
  };
  document.querySelectorAll('[data-opp]').forEach(b => b.onclick = () => bytt(b.dataset.opp, -1));
  document.querySelectorAll('[data-ned]').forEach(b => b.onclick = () => bytt(b.dataset.ned, 1));
  document.querySelectorAll('[data-fjern]').forEach(b => b.onclick = async () => {
    const p = punkter.find(x => x.id === b.dataset.fjern);
    if (!await bekreft(`Fjerne «${p.tekst}» fra sjekklista? Kontroller som alt er gjort, endres ikke.`, { ja: 'Fjern', fare: true })) return;
    if (await prov(() => slett('/hms/punkter/' + p.id))) visHms();
  });
  document.querySelectorAll('[data-slettk]').forEach(b => b.onclick = async () => {
    if (!await bekreft('Slette kontrollen? Avvik som ble meldt fra den, blir liggende.', { ja: 'Slett', fare: true })) return;
    if (await prov(() => slett('/hms/kontroller/' + b.dataset.slettk))) visHms();
  });
  document.querySelectorAll('[data-avvik]').forEach(s => s.onclick = async () => { gaaTil('avvik'); });
  const sk = $('#hm-skriv'); if (sk) sk.onclick = () => hmSkrivUtKontroller(kontroller, gNavn);
  const skt = $('#hm-skriv-tom'); if (skt) skt.onclick = () => hmSkrivUtTom(punkter, gNavn);
}

function hmSkrivUtTom(punkter, gNavn) {
  plSkrivUt(`<h1>HMS-sjekkliste</h1><div class="meta">${esc(gNavn)}</div>
    <table><tbody><tr><td style="width:50%"><b>Dato:</b></td><td><b>Sted:</b></td></tr><tr><td colspan="2"><b>Utført av:</b></td></tr></tbody></table>
    <table style="margin-top:12px"><thead><tr><th>Punkt</th><th style="width:70px">I orden</th><th style="width:70px">Ikke i orden</th></tr></thead><tbody>
    ${punkter.map(p => `<tr><td>${esc(p.tekst)}</td><td style="text-align:center">☐</td><td style="text-align:center">☐</td></tr>`).join('')}</tbody></table>
    <div style="margin-top:14px"><b>Kommentar:</b><div style="border:1px solid #999;height:90px;margin-top:4px"></div></div>`, { staaende: true });
}
function hmSkrivUtKontroller(kontroller, gNavn) {
  plSkrivUt(`<h1>HMS-kontroller</h1><div class="meta">${esc(gNavn)} · ${kontroller.length} kontroller · skrevet ut ${visDato(idag())}</div>
    <table><thead><tr><th>Dato</th><th>Sted</th><th>Resultat</th><th>Mangler</th><th>Avvik</th><th>Utført av</th></tr></thead><tbody>
    ${kontroller.map(k => `<tr><td>${visDato(k.dato)}</td><td>${esc(k.sted || '–')}</td><td>${k.ok} / ${k.totalt}</td>
      <td>${k.mangler.map(m => esc(m)).join('<br>') || 'Ingen'}${k.kommentar ? `<br><i>${esc(k.kommentar)}</i>` : ''}</td><td>${k.avvik.map(a => esc(a.kode)).join(', ') || '–'}</td><td>${esc(k.avNavn || '–')}</td></tr>`).join('')}</tbody></table>`);
}
