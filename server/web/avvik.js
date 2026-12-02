/* VEKTRA i nettleseren – Prosjektledelse › Avvik. Samme skjema og liste som Arbeidsmiljø › Avvik i 1.22.
   Avviket hører til gruppa til den som meldte det, og hele gruppa ser det. Den som meldte, retter registreringen
   mens avviket er åpent. Lærerne og den som er ansvarlig for tiltaket, følger opp (status og utført tiltak). */
'use strict';

const A_TYPER = ['HMS-avvik', 'Nestenulykke', 'Personskade', 'Materiell skade', 'Orden og renhold', 'Kvalitetsavvik'];
const A_STATUS = ['Åpen', 'Under arbeid', 'Lukket'];
const A_STATUS_KL = { 'Åpen': 'hoy', 'Under arbeid': 'pa', 'Lukket': 'ok' };
const A_ALVOR = ['Lav', 'Middels', 'Høy'];
const A_ALVOR_KL = { 'Lav': 'gul', 'Middels': 'pa', 'Høy': 'hoy' };
let AV = { avvik: [], mineGrupper: [], personer: {}, steder: [], merkelapper: [] };
let avFilter = 'apne', avGruppe = '', avValgt = new Set();
const avBildeUrl = (fil) => '/api/avvik-bilde/' + encodeURIComponent(fil);
const avPersonNavn = (gruppe, id) => (AV.personer[gruppe] || []).find(p => p.id === id)?.navn || '';

async function avHent() { const r = await prov(() => hent('/avvik')); if (r) AV = r; return !!r; }

/* smultring (som i 1.22): fordeling på status */
function avSmultring(deler, senter, under, tomTekst = 'Ingen avvik ennå.') {
  const tot = deler.reduce((a, d) => a + d.v, 0);
  if (!tot) return `<div class="tom">${tomTekst}</div>`;
  const r = 70, c = 2 * Math.PI * r, gap = deler.filter(d => d.v).length > 1 ? 6 : 0; let off = 0;
  const buer = deler.filter(d => d.v).map(d => {
    const l = d.v / tot * c - gap;
    const s = `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${d.f}" stroke-width="20" stroke-linecap="${gap ? 'round' : 'butt'}" stroke-dasharray="${Math.max(l, 1)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 100 100)" style="filter:drop-shadow(0 0 6px ${d.f})"/>`;
    off += d.v / tot * c; return s;
  }).join('');
  return `<svg viewBox="0 0 200 200" style="width:180px;display:block;margin:0 auto">${buer}
    <text x="100" y="100" text-anchor="middle" fill="currentColor" font-size="28" font-weight="800">${senter}</text>
    <text x="100" y="122" text-anchor="middle" fill="var(--muted)" font-size="11">${esc(under)}</text></svg>
    <div class="legende">${deler.map(d => `<span><i style="background:${d.f}"></i>${esc(d.n)} (${d.v})</span>`).join('')}</div>`;
}

/* ================= Lista ================= */
async function visAvvik() {
  if (!await avHent()) return;
  const erL = erLaerer();
  if (avGruppe && !AV.mineGrupper.some(g => g.id === avGruppe)) avGruppe = '';
  const alle = AV.avvik.filter(a => !avGruppe || a.gruppeId === avGruppe);
  const filtre = { apne: a => a.status !== 'Lukket', lukket: a => a.status === 'Lukket', alle: () => true };
  const liste = alle.filter(filtre[avFilter]).sort((a, b) => (b.dato + b.tid).localeCompare(a.dato + a.tid));
  const tell = s => alle.filter(a => a.status === s).length;
  avValgt = new Set([...avValgt].filter(id => liste.some(a => a.id === id)));
  const flereGrupper = erL && AV.mineGrupper.length > 1;
  const gruppeVelger = flereGrupper ? `<select id="av-gruppe" class="klassevelger" title="Velg gruppe"><option value="">Alle grupper</option>${AV.mineGrupper.map(g => `<option value="${g.id}" ${g.id === avGruppe ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}</select>` : '';
  const filterNavn = { apne: 'Åpne og under arbeid', lukket: 'Lukket', alle: 'Alle' };
  $('#innhold').innerHTML = sidehode('Avvik', `${tell('Åpen')} åpne · ${tell('Under arbeid')} under arbeid · ${tell('Lukket')} lukket${!erL && AV.mineGrupper[0] ? ' · ' + esc(AV.mineGrupper[0].navn) : ''}`,
    `${gruppeVelger}<button class="btn sek" id="av-skriv-liste" ${liste.length ? '' : 'disabled'}>Skriv ut lista</button>
     <button class="btn sek" id="av-skriv" ${avValgt.size ? '' : 'disabled'} title="Hvert avvik på egen side">Skriv ut valgte (${avValgt.size})</button>
     <button class="btn" id="av-nytt">+ Meld avvik</button>`) +
    `<div class="grid">${kort('Avviksmeldinger', `
      <div class="verktoylinje"><select id="av-filter" style="min-width:0;width:auto">${Object.entries(filterNavn).map(([k, n]) => `<option value="${k}" ${avFilter === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <span class="smaa">Hele gruppa ser avvikene. Lærerne og den ansvarlige følger dem opp.</span></div>
      ${liste.length ? `<div class="w-tabell"><table><thead><tr><th style="width:36px"><input type="checkbox" id="av-alle" title="Velg alle" ${avValgt.size && avValgt.size === liste.length ? 'checked' : ''}></th><th>ID</th><th>Inntraff</th><th>Sted</th><th>Avvik</th><th>Alvor</th><th>Ansvarlig</th><th>Frist</th><th>Status</th></tr></thead><tbody>
        ${liste.map(a => `<tr class="klikk" data-a="${a.id}" style="cursor:pointer"><td><input type="checkbox" data-velg="${a.id}" ${avValgt.has(a.id) ? 'checked' : ''}></td>
          <td class="smaa" style="white-space:nowrap">${esc(a.kode)}</td><td style="white-space:nowrap">${visDato(a.dato)}${a.tid ? ` <span class="smaa">${esc(a.tid)}</span>` : ''}</td><td style="white-space:nowrap">${esc(a.sted || '–')}</td>
          <td><b>${esc(a.tittel)}</b>${a.bilder.length ? ` <span class="smaa" title="Vedlegg">📎${a.bilder.length}</span>` : ''}<div class="smaa">${esc(a.type)} · meldt av ${esc(a.meldtAvNavn || '–')}${flereGrupper && !avGruppe ? ' · ' + esc(AV.mineGrupper.find(g => g.id === a.gruppeId)?.navn || '') : ''}</div>
            ${a.merkelapper.length ? `<div class="w-chips" style="margin-top:4px">${a.merkelapper.map(t => `<span class="status st-ny">${esc(t)}</span>`).join('')}</div>` : ''}</td>
          <td>${st(a.alvor, A_ALVOR_KL[a.alvor])}</td><td>${esc(avPersonNavn(a.gruppeId, a.ansvarlig) || '–')}</td>
          <td>${a.frist ? (a.status !== 'Lukket' && dagerTil(a.frist) < 0 ? `${visDato(a.frist)} ${st('over frist', 'hoy')}` : visDato(a.frist)) : '–'}</td>
          <td>${st(a.status, A_STATUS_KL[a.status])}${a.lukket ? `<div class="smaa">${visDato(a.lukket)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="tom">Ingen avvik i denne lista.</div>'}`, 's9 oransje')}
      ${kort('Fordeling', avSmultring(A_STATUS.map((s, i) => ({ n: s, v: tell(s), f: ['#ff3d7f', '#ff8a3d', '#3ee08f'][i] })), alle.length, 'avvik totalt'), 's3 rosa')}
    </div>`;
  $('#av-nytt').onclick = () => redigerAvvik(null);
  const gv = $('#av-gruppe'); if (gv) gv.onchange = () => { avGruppe = gv.value; visAvvik(); };
  $('#av-filter').onchange = e => { avFilter = e.target.value; visAvvik(); };
  $$('tr[data-a]').forEach(tr => tr.onclick = () => redigerAvvik(AV.avvik.find(a => a.id === tr.dataset.a)));
  $$('[data-velg]').forEach(c => { c.onclick = e => e.stopPropagation(); c.onchange = () => { c.checked ? avValgt.add(c.dataset.velg) : avValgt.delete(c.dataset.velg); visAvvik(); }; });
  const va = $('#av-alle'); if (va) va.onchange = () => { avValgt = va.checked ? new Set(liste.map(a => a.id)) : new Set(); visAvvik(); };
  $('#av-skriv').onclick = () => skrivUtAvvik(liste.filter(a => avValgt.has(a.id)));
  $('#av-skriv-liste').onclick = () => skrivUtAvviksliste(liste, filterNavn[avFilter]);
}

/* ================= Skjemaet «Meld nytt avvik» ================= */
async function lastOppAvviksbilde(avvikId, original) {
  const fil = await forminskBilde(original);
  return fetch(`/api/avvik/${avvikId}/bilder`, { method: 'POST', credentials: 'same-origin',
    headers: { 'X-VEKTRA': '1', 'Content-Type': fil.type || 'application/octet-stream', 'X-Filnavn': encodeURIComponent(fil.name || 'bilde') }, body: fil })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.feil || 'Opplastingen feilet.'); return d; });
}

async function redigerAvvik(a, forslag = {}) {
  const ny = !a, erL = erLaerer();
  if (ny && !AV.mineGrupper.length) { toast(erL ? 'Du har ikke tilgang til noen grupper.' : 'Du er ikke med i noen gruppe ennå.', true); return; }
  const v = ny ? { tittel: '', type: 'HMS-avvik', sted: '', alvor: 'Middels', dato: idag(), tid: new Date().toTimeString().slice(0, 5), beskrivelse: '', merkelapper: [], forslag: '',
      ansvarlig: '', frist: '', status: 'Åpen', utfort: '', bilder: [], gruppeId: avGruppe || AV.mineGrupper[0].id, meldtAvNavn: meg.navn, kanRegistrering: true, kanFolgeOpp: erL, kanSlette: false, ...forslag }
    : JSON.parse(JSON.stringify(a));
  const reg = v.kanRegistrering, opp = v.kanFolgeOpp;
  const nyeFiler = [];        // bilder til et nytt avvik lastes opp når det er meldt
  const dR = reg ? '' : 'disabled', dO = opp ? '' : 'disabled';
  const tekst = (n, ett = false) => ett ? `<input name="${n}" value="${esc(v[n])}" maxlength="200" ${dR}>` : `<textarea name="${n}" ${dR}>${esc(v[n])}</textarea>`;
  const personValgA = (gruppe) => [['', '– Ingen –'], ...(AV.personer[gruppe] || []).map(p => [p.id, p.navn + (p.rolle === 'elev' ? '' : ' (lærer)')])];
  const ansvValg = (gruppe, valgt) => personValgA(gruppe).map(([id, n]) => `<option value="${id}" ${id === valgt ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const laast = !reg && !ny ? `<div class="av-info" style="border-color:var(--orange)">${opp ? 'Du kan følge opp avviket under «Oppfølging».' : 'Avviket er meldt og følges opp av læreren og den ansvarlige. Du kan lese det.'}</div>` : '';

  const m = modal(`<div class="av-hode"><h2>${ny ? 'Meld nytt avvik' : 'Avvik'}</h2><span class="smaa">${ny ? 'ID settes når avviket er meldt' : 'ID: ' + esc(v.kode)}</span></div>
    ${ny ? '<div class="av-info">Avviket blir synlig for hele gruppa og lærerne. Fyll inn så mye du vet, resten kan fylles inn senere.</div>' : laast}
    <form id="avskjema" class="av-oppsett">
      <div class="av-faner"><button type="button" class="av-fane valgt" data-fane="reg">Registrering</button>
        <button type="button" class="av-fane" data-fane="vedl">Vedlegg <span id="av-ant"></span></button></div>
      <div class="av-innhold">
        <div data-panel="reg">
          ${ny && erL && AV.mineGrupper.length > 1 ? `<label class="felt"><span>Gruppe</span><select name="gruppeId">${AV.mineGrupper.map(g => `<option value="${g.id}" ${g.id === v.gruppeId ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}</select></label>` : ''}
          <label class="felt"><span>Tittel *</span>${tekst('tittel', true)}</label>
          <div class="av-rad">
            <label class="felt"><span>Type</span><select name="type" ${dR}>${A_TYPER.map(t => `<option ${t === v.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            <label class="felt"><span>Sted</span><input name="sted" list="av-steder" autocomplete="off" value="${esc(v.sted)}" maxlength="100" ${dR}></label>
          </div>
          <div class="felt"><span>Alvorlighetsgrad</span><div class="av-alvor">${A_ALVOR.map(x => `<button type="button" class="av-alv av-${A_ALVOR_KL[x]} ${x === v.alvor ? 'valgt' : ''}" data-alv="${x}" ${dR}>${x}</button>`).join('')}</div></div>
          <div class="av-rad">
            <div class="felt"><span>Inntraff</span><div class="av-rad tett"><input type="date" name="dato" value="${v.dato || ''}" ${dR}><input type="time" name="tid" value="${v.tid || ''}" ${dR}></div></div>
            <div class="felt"><span>Meldt av</span><div style="padding-top:9px">${esc(v.meldtAvNavn || '–')}</div></div>
          </div>
          <label class="felt"><span>Beskrivelse</span>${tekst('beskrivelse')}</label>
          <div class="felt"><span>Merkelapper</span><div class="av-lapper" id="av-lapper"></div></div>
          <label class="felt"><span>Forslag til tiltak</span>${tekst('forslag')}</label>
          <div class="av-rad">
            <label class="felt"><span>Ansvarlig for tiltak</span><select name="ansvarlig" ${dR}>${ansvValg(v.gruppeId, v.ansvarlig)}</select></label>
            <label class="felt"><span>Frist</span><input type="date" name="frist" value="${v.frist || ''}" ${dR}></label>
          </div>
          ${ny ? '' : `<div class="av-skille">Oppfølging ${opp ? '' : '<span class="smaa">– lærerne og den ansvarlige følger opp</span>'}</div>
          <div class="av-rad">
            <label class="felt"><span>Status</span><select name="status" ${dO}>${A_STATUS.map(x => `<option ${x === v.status ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
            <div class="felt"><span>Lukket</span><div class="smaa" style="padding-top:9px">${v.lukket ? visDato(v.lukket) : 'Settes når status blir «Lukket»'}</div></div>
          </div>
          <label class="felt"><span>Utført tiltak</span><textarea name="utfort" ${dO}>${esc(v.utfort)}</textarea></label>`}
        </div>
        <div data-panel="vedl" class="skjult">
          ${reg || opp ? `<div class="av-slipp" id="av-slipp">Dra bilder hit, lim inn med Ctrl+V, eller <button type="button" class="lenkeknapp" id="av-velg">velg bilder</button>
            <input type="file" id="av-fil" accept="image/jpeg,image/png,image/webp" multiple hidden></div>` : ''}
          <div class="av-bilder" id="av-bilder"></div>
        </div>
      </div>
      <datalist id="av-steder">${AV.steder.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="av-lapperliste">${AV.merkelapper.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="laasfeil" id="mfeil"></div>
      <div class="knapper">${!ny && v.kanSlette ? '<button type="button" class="btn fare" data-slett style="margin-right:auto">Slett</button>' : ''}
        ${!ny ? '<button type="button" class="btn sek" data-skriv>Skriv ut</button>' : ''}
        <button type="button" class="btn sek" data-avbryt>${reg || opp ? 'Avbryt' : 'Lukk'}</button>${reg || opp ? `<button class="btn" type="submit">${ny ? 'Meld avvik' : 'Lagre'}</button>` : ''}</div>
    </form>`, { bred: true });
  const f = $('#avskjema', m.el);

  // faner
  $$('.av-fane', m.el).forEach(b => b.onclick = () => {
    $$('.av-fane', m.el).forEach(x => x.classList.toggle('valgt', x === b));
    $$('[data-panel]', m.el).forEach(p => p.classList.toggle('skjult', p.dataset.panel !== b.dataset.fane));
  });
  // gruppe (lærer med flere grupper): bytter lista over ansvarlige
  if (f.gruppeId) f.gruppeId.onchange = () => { v.gruppeId = f.gruppeId.value; f.ansvarlig.innerHTML = ansvValg(v.gruppeId, ''); };
  // alvorlighetsgrad
  if (reg) $$('.av-alv', m.el).forEach(b => b.onclick = () => { v.alvor = b.dataset.alv; $$('.av-alv', m.el).forEach(x => x.classList.toggle('valgt', x === b)); });
  // merkelapper
  const tegnLapper = () => {
    $('#av-lapper', m.el).innerHTML = v.merkelapper.map((t, i) => `<span class="navnchip">${esc(t)}${reg ? `<button type="button" data-i="${i}" title="Fjern">×</button>` : ''}</span>`).join('') +
      (reg ? `<input class="av-nylapp" list="av-lapperliste" placeholder="+ Legg til" autocomplete="off" maxlength="40">` : (v.merkelapper.length ? '' : '<span class="smaa">Ingen</span>'));
    $$('#av-lapper [data-i]', m.el).forEach(b => b.onclick = () => { v.merkelapper.splice(+b.dataset.i, 1); tegnLapper(); });
    const inn = $('.av-nylapp', m.el); if (!inn) return;
    const leggTil = () => { const t = inn.value.trim(); if (t && !v.merkelapper.some(x => x.toLowerCase() === t.toLowerCase())) v.merkelapper.push(t); tegnLapper(); $('.av-nylapp', m.el).focus(); };
    inn.onkeydown = e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); if (inn.value.trim()) leggTil(); } };
    inn.onchange = () => { if (AV.merkelapper.includes(inn.value.trim())) leggTil(); };
  };
  tegnLapper();
  // vedlegg
  const kanBilder = reg || opp;
  const tegnBilder = () => {
    const alle = [...v.bilder.map(b => ({ src: avBildeUrl(b.fil), navn: b.navn, fil: b.fil })), ...nyeFiler.map((x, i) => ({ src: x.url, navn: x.fil.name, ny: i }))];
    $('#av-ant', m.el).textContent = alle.length ? `(${alle.length})` : '';
    $('#av-bilder', m.el).innerHTML = alle.length ? alle.map(b => `<figure><a href="${b.src}" target="_blank" rel="noopener"><img src="${b.src}" alt=""></a><figcaption>${esc(b.navn)}</figcaption>
        ${kanBilder ? `<button type="button" ${b.fil ? `data-fjern="${esc(b.fil)}"` : `data-fjernny="${b.ny}"`} title="Fjern">×</button>` : ''}</figure>`).join('')
      : '<div class="smaa">Ingen vedlegg ennå. Et bilde av det som er feil gjør avviket lettere å følge opp.</div>';
    $$('[data-fjernny]', m.el).forEach(b => b.onclick = () => { nyeFiler.splice(+b.dataset.fjernny, 1); tegnBilder(); });
    $$('[data-fjern]', m.el).forEach(b => b.onclick = async () => {
      if (!await bekreft('Bildet fjernes fra avviket.', { ja: 'Fjern', fare: true, tittel: 'Fjerne bildet?' })) return;
      if (await prov(() => slett(`/avvik/${v.id}/bilder/${encodeURIComponent(b.dataset.fjern)}`))) { v.bilder = v.bilder.filter(x => x.fil !== b.dataset.fjern); a.bilder = v.bilder; tegnBilder(); }
    });
  };
  const leggTilFiler = async filer => {
    const bilder = [...filer].filter(x => ['image/jpeg', 'image/png', 'image/webp'].includes(x.type));
    if (!bilder.length) { toast('Bare bilder (JPG, PNG eller WEBP) kan legges ved.', true); return; }
    for (const fil of bilder) {
      if (fil.size > 15e6) { toast(`${fil.name} er for stort (maks 15 MB).`, true); continue; }
      if (ny) { nyeFiler.push({ fil, url: URL.createObjectURL(fil) }); continue; }
      try { const r = await lastOppAvviksbilde(v.id, fil); v.bilder.push(r); a.bilder = v.bilder; } catch (e) { toast(e.message, true); }
    }
    tegnBilder();
  };
  tegnBilder();
  if (kanBilder) {
    $('#av-velg', m.el).onclick = () => $('#av-fil', m.el).click();
    $('#av-fil', m.el).onchange = e => leggTilFiler(e.target.files);
    const slipp = $('#av-slipp', m.el);
    slipp.ondragover = e => { e.preventDefault(); slipp.classList.add('over'); };
    slipp.ondragleave = () => slipp.classList.remove('over');
    slipp.ondrop = e => { e.preventDefault(); slipp.classList.remove('over'); leggTilFiler(e.dataTransfer.files); };
    m.el.addEventListener('paste', e => { const filer = [...(e.clipboardData?.files || [])]; if (filer.length) { e.preventDefault(); leggTilFiler(filer); } });
  }

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const el = f.elements, ut = {};
    if (reg) {
      Object.assign(ut, { tittel: el.tittel.value.trim(), type: el.type.value, sted: el.sted.value.trim(), alvor: v.alvor, dato: el.dato.value || idag(), tid: el.tid.value,
        beskrivelse: el.beskrivelse.value.trim(), merkelapper: v.merkelapper, forslag: el.forslag.value.trim(), ansvarlig: el.ansvarlig.value, frist: el.frist.value });
      const rest = $('.av-nylapp', m.el)?.value.trim(); if (rest && !ut.merkelapper.includes(rest)) ut.merkelapper.push(rest);
      if (!ut.tittel) { $('#mfeil', m.el).textContent = '«Tittel» må fylles ut.'; $$('.av-fane', m.el)[0].click(); el.tittel.focus(); return; }
    }
    if (!ny && opp) Object.assign(ut, { status: el.status.value, utfort: el.utfort.value.trim() });
    if (ny) ut.gruppeId = v.gruppeId;
    const r = await prov(() => ny ? post('/avvik', ut) : put('/avvik/' + v.id, ut), $('#mfeil', m.el));
    if (!r) return;
    for (const x of nyeFiler) { try { await lastOppAvviksbilde(r.id, x.fil); } catch (e2) { toast(e2.message, true); } }
    m.lukk(); if (ny) toast(`Avvik ${r.kode} er meldt.`); else toast('Avviket er lagret.');
    visAvvik();
  });
  $('[data-avbryt]', m.el).onclick = m.lukk;
  const sk = $('[data-skriv]', m.el); if (sk) sk.onclick = () => skrivUtAvvik([a]);
  const sb = $('[data-slett]', m.el);
  if (sb) sb.onclick = async () => {
    m.lukk();
    if (!await bekreft(`Avvik ${esc(v.kode)} slettes med bildene. Dette kan ikke angres.`, { ja: 'Slett', fare: true, tittel: 'Slette avviket?' })) return;
    if (await prov(() => slett('/avvik/' + v.id))) { toast('Avviket er slettet.'); visAvvik(); }
  };
}

/* ================= Utskrift (som i 1.22) ================= */
function avvikSide(a) {
  const felt = (navn, verdi) => `<tr><th style="width:190px;text-align:left">${navn}</th><td>${verdi || '–'}</td></tr>`;
  const blokk = t => `<div style="white-space:pre-wrap;min-height:40px">${esc(t)}</div>`;
  return `<div class="hr-utskrift"><h1>Avviksmelding ${esc(a.kode)}</h1>
    <div class="meta">Skrevet ut ${visDato(idag())}</div>
    <table class="ri-tab">
      ${felt('Tittel', `<b>${esc(a.tittel)}</b>`)}
      ${felt('Type', esc(a.type))}
      ${felt('Alvorlighetsgrad', esc(a.alvor))}
      ${felt('Sted', esc(a.sted))}
      ${felt('Inntraff', visDato(a.dato) + (a.tid ? ' kl. ' + esc(a.tid) : ''))}
      ${felt('Meldt av', esc(a.meldtAvNavn))}
      ${a.merkelapper.length ? felt('Merkelapper', a.merkelapper.map(esc).join(', ')) : ''}
      ${felt('Beskrivelse', blokk(a.beskrivelse))}
      ${felt('Forslag til tiltak', blokk(a.forslag))}
      ${felt('Ansvarlig for tiltak', esc(avPersonNavn(a.gruppeId, a.ansvarlig)))}
      ${felt('Frist', a.frist ? visDato(a.frist) : '')}
      ${felt('Status', esc(a.status) + (a.lukket ? ' ' + visDato(a.lukket) : ''))}
      ${felt('Utført tiltak', blokk(a.utfort))}
    </table>
    ${a.bilder.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">${a.bilder.map(b => `<img src="${avBildeUrl(b.fil)}" alt="" style="max-width:48%;max-height:240px;object-fit:contain;border:1px solid #ccc">`).join('')}</div>` : ''}
    <p style="margin-top:28px">Signatur: ______________________</p></div>`;
}
function skrivUtAvvik(liste) {
  if (!liste.length) return;
  plSkrivUt(liste.map(avvikSide).join('<div class="sideskift"></div>'));
}
function skrivUtAvviksliste(liste, filterNavn) {
  plSkrivUt(`<h1>Avviksliste</h1><div class="meta">${esc(filterNavn)} · ${liste.length} avvik · skrevet ut ${visDato(idag())}</div>
    <table class="ri-tab"><thead><tr><th>ID</th><th>Inntraff</th><th>Sted</th><th>Tittel</th><th>Type</th><th>Alvor</th><th>Ansvarlig</th><th>Frist</th><th>Status</th></tr></thead><tbody>
    ${liste.map(a => `<tr><td>${esc(a.kode)}</td><td>${visDato(a.dato)}</td><td>${esc(a.sted || '–')}</td><td>${esc(a.tittel)}</td><td>${esc(a.type)}</td><td>${esc(a.alvor)}</td>
      <td>${esc(avPersonNavn(a.gruppeId, a.ansvarlig) || '–')}</td><td>${a.frist ? visDato(a.frist) : '–'}</td><td>${esc(a.status)}${a.lukket ? ' ' + visDato(a.lukket) : ''}</td></tr>`).join('')}
    </tbody></table>`);
}
