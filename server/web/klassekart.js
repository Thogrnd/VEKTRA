/* VEKTRA i nettleseren – Lærer → Klassekart (fanene Klassekart og Makkerpar). Bare for lærere.
   Elevene hentes fra Klasser og elever (godkjente elever i gruppa eller klassen). Rommene er felles for alle lærere. */
'use strict';

const PULTFARGER = [['#83E28E', 'Grønn lys'], ['#47D359', 'Grønn mørk'], ['#A9D3FF', 'Blå lys'], ['#6FAEF5', 'Blå mørk'],
  ['#FFE38C', 'Gul lys'], ['#FFC93D', 'Gul mørk'], ['#D6C4FF', 'Lilla lys'], ['#AE8CF7', 'Lilla mørk']];
const GRUPPEFARGER = ['var(--blue2)', 'var(--green)', 'var(--orange)', 'var(--purple)', 'var(--cyan)', 'var(--pink)', 'var(--yellow)'];
const kk = { mal: '', fane: 'kart', romId: '', oppsettId: '', fravaer: new Set(), fravaerKlasse: '', valgt: null, rediger: false, redModus: 'gang', grupper: null, gruppeStr: 2 };
try { Object.assign(kk, JSON.parse(localStorage.getItem('vektra.kk') || '{}'), { fravaer: new Set(), valgt: null, rediger: false, grupper: null }); } catch {}
const kkHusk = () => { try { localStorage.setItem('vektra.kk', JSON.stringify({ fane: kk.fane, romId: kk.romId, oppsettId: kk.oppsettId, gruppeStr: kk.gruppeStr })); } catch {} };

/* Elevens «ansikt»: bilde når det finnes (bare lærere ser det), ellers initialer */
const kkInitialer = (navn) => { const d = String(navn || '?').trim().split(/\s+/); return (d.length > 1 ? d[0][0] + d[1][0] : d[0].slice(0, 2)).toUpperCase(); };
const elevAvatar = (e, str = 40) => e?.bilde
  ? `<img class="kk-ava" src="${esc(e.bilde)}" alt="" style="width:${str}px;height:${str}px">`
  : `<div class="ini kk-ava" style="width:${str}px;height:${str}px;font-size:${Math.round(str / 3)}px">${esc(kkInitialer(e?.navn))}</div>`;

const celleId = (i, j) => `${i}-${j}`;
const parAv = (r, c) => { const [i, j] = c.split('-').map(Number); return r.par.includes(c) ? c : r.par.includes(celleId(i, j - 1)) ? celleId(i, j - 1) : null; };
const pultCeller = (r) => { const ut = []; for (let i = 0; i < r.rader; i++) for (let j = 0; j < r.kolonner; j++) if (!r.gang.includes(celleId(i, j))) ut.push(celleId(i, j)); return ut; };
// naboer = sitter i samme dobbeltpult eller rett ved siden av hverandre
function naboer(r, a, b) {
  const [i1, j1] = a.split('-').map(Number), [i2, j2] = b.split('-').map(Number);
  return i1 === i2 && Math.abs(j1 - j2) === 1;
}

/* Klassekart kan lages både for en gruppe og for en klasse */
function velgKart(id) { kk.mal = id || ''; try { localStorage.setItem('vektra.kart', kk.mal); } catch {} }
function kartVelger(alle) {
  if (!kk.mal) { try { kk.mal = localStorage.getItem('vektra.kart') || ''; } catch {} }
  if (!alle.some(k => k.id === kk.mal)) velgKart((alle.find(k => k.id === valgtKlasse) || grupperAv(alle)[0] || alle[0])?.id);
  const valg = (l) => l.map(k => `<option value="${k.id}" ${k.id === kk.mal ? 'selected' : ''}>${esc(k.navn)}</option>`).join('');
  const g = grupperAv(alle), c = klasserAv(alle);
  return `<select id="velgklasse" class="klassevelger" title="Velg gruppe eller klasse">${g.length ? `<optgroup label="Grupper">${valg(g)}</optgroup>` : ''}${c.length ? `<optgroup label="Klasser">${valg(c)}</optgroup>` : ''}</select>`;
}

async function visKlassekart() {
  const klasser = await hentKlasser();
  if (!klasser.length) {
    $('#innhold').innerHTML = sidehode('Klassekart') + `<div class="tom">${ingenKlasserTekst()}</div>`; return;
  }
  kartVelger(klasser);
  const [rom, elever, regler] = await Promise.all([prov(() => hent('/rom')), prov(() => hent('/elever?klasse=' + encodeURIComponent(kk.mal))), prov(() => hent(`/klasser/${kk.mal}/regler`))]);
  if (!rom || !elever || !regler) return;
  const aktive = elever.filter(e => e.status === 'aktiv').sort((a, b) => a.navn.localeCompare(b.navn, 'nb', { numeric: true }));
  if (kk.fravaerKlasse !== kk.mal) { kk.fravaer = new Set(); kk.fravaerKlasse = kk.mal; kk.grupper = null; }
  const S = { klasser, rom, elever: aktive, regler, r: null, o: null, oppsett: [] };
  S.elev = (id) => S.elever.find(e => e.id === id);
  S.r = rom.find(x => x.id === kk.romId) || rom[0] || null;
  if (S.r) {
    kk.romId = S.r.id;
    S.oppsett = await prov(() => hent(`/oppsett?klasse=${kk.mal}&rom=${S.r.id}`)) || [];
    if (!S.oppsett.length) S.oppsett = [await prov(() => post('/oppsett', { klasseId: kk.mal, romId: S.r.id, navn: 'Oppsett 1' }))].filter(Boolean);
    S.o = S.oppsett.find(x => x.id === kk.oppsettId) || S.oppsett[0];
    kk.oppsettId = S.o?.id || '';
    // fjern elever som ikke lenger er i klassen
    if (S.o) for (const [c, e] of Object.entries(S.o.plasser)) if (!S.elev(e)) delete S.o.plasser[c];
  }
  kkHusk();
  kkTegn(S);
}

/* ---------- lagring (litt forsinket, så mange klikk blir én lagring) ---------- */
let kkLagreTimer = null, kkRomTimer = null;
function kkLagreOppsett(S) {
  clearTimeout(kkLagreTimer);
  const o = S.o; if (!o) return;
  kkLagreTimer = setTimeout(async () => {
    const r = await prov(() => put('/oppsett/' + o.id, { plasser: o.plasser, laste: o.laste }));
    const el = $('#kk-lagret'); if (r && el) { el.textContent = 'Lagret'; setTimeout(() => { if (el) el.textContent = ''; }, 1500); }
  }, 500);
}
function kkLagreRom(S) {
  clearTimeout(kkRomTimer);
  const r = S.r;
  kkRomTimer = setTimeout(() => prov(() => put('/rom/' + r.id, { navn: r.navn, data: { rader: r.rader, kolonner: r.kolonner, gang: r.gang, par: r.par, farger: r.farger } })), 500);
}

/* ---------- selve rutenettet (brukes på siden, på tavla og på utskrift) ---------- */
function kkGrid(S, { snu = false, utskrift = false, rediger = false } = {}) {
  const r = S.r, o = S.o;
  const rader = [...Array(r.rader).keys()], kol = [...Array(r.kolonner).keys()];
  if (snu) { rader.reverse(); kol.reverse(); }
  let html = '';
  for (const i of rader) for (const j of kol) {
    const c = celleId(i, j);
    if (r.gang.includes(c)) { html += `<div class="celle gang" data-c="${c}"></div>`; continue; }
    const p = parAv(r, c);
    const venstre = p === c, del = p ? (snu ? (venstre ? ' par-h' : ' par-v') : (venstre ? ' par-v' : ' par-h')) : '';
    const e = o ? S.elev(o.plasser[c]) : null;
    const las = o?.laste.includes(c);
    const valgt = kk.valgt?.type === 'pult' && kk.valgt.c === c ? ' valgt' : '';
    html += `<div class="celle pult${del}${valgt}" style="--pf:${PULTFARGER[r.farger[c] ?? 0][0]}" data-c="${c}" ${!utskrift && !rediger && e ? 'draggable="true"' : ''}>
      ${las && !utskrift ? '<span class="kk-las" title="Fast plass">🔒</span>' : ''}
      ${e ? `${elevAvatar(e, utskrift ? 46 : 40)}<div class="navn">${esc(e.navn)}</div>` : `<span class="ledig">${rediger ? '' : 'Ledig'}</span>`}</div>`;
  }
  const tavle = `<div class="kk-tavle">TAVLE</div>`;
  return `${snu ? '' : tavle}<div class="kk-grid" style="grid-template-columns:repeat(${r.kolonner},minmax(${utskrift ? 60 : 88}px,1fr))">${html}</div>${snu ? tavle : ''}`;
}

function kkTegn(S) {
  const r = S.r, o = S.o;
  const romValg = S.rom.map(x => `<option value="${x.id}" ${x.id === r?.id ? 'selected' : ''}>${esc(x.navn)}</option>`).join('');
  const faner = `<div class="kk-faner"><button class="fane ${kk.fane === 'kart' ? 'aktiv' : ''}" data-fane="kart">Klassekart</button><button class="fane ${kk.fane === 'par' ? 'aktiv' : ''}" data-fane="par" style="--fc:var(--pink)">Makkerpar</button></div>`;
  const verktoy = kk.fane === 'kart'
    ? `${kartVelger(S.klasser)}${S.rom.length ? `<select class="klassevelger" id="kk-rom" title="Velg rom">${romValg}</select>` : ''}<button class="btn" id="kk-nyttrom">+ Nytt rom</button>`
    : kartVelger(S.klasser);
  const fravaerAntall = [...kk.fravaer].filter(id => S.elev(id)).length;
  let innhold;
  if (kk.fane === 'par') innhold = kkMakkerparHtml(S, fravaerAntall);
  else if (!r) innhold = `<div class="tom">Ingen rom ennå. Trykk «+ Nytt rom» for å lage klasserommet eller verkstedet.</div>`;
  else {
    const plassert = new Set(Object.values(o?.plasser || {}));
    const utenPlass = S.elever.filter(e => !plassert.has(e.id) && !kk.fravaer.has(e.id));
    const borte = S.elever.filter(e => kk.fravaer.has(e.id));
    innhold = `<div class="kk-verktoy">
        <select id="kk-oppsett" style="width:auto">${S.oppsett.map(x => `<option value="${x.id}" ${x.id === o?.id ? 'selected' : ''}>Oppsett: ${esc(x.navn)}</option>`).join('')}<option value="+">+ Nytt oppsett …</option></select>
        ${kk.rediger ? '' : `<button class="btn" id="kk-tilfeldig">🎲 Tilfeldig plassering</button><button class="btn sek" id="kk-fravaer">Fravær i dag${fravaerAntall ? ` (${fravaerAntall})` : ''}</button>`}
        <button class="btn ${kk.rediger ? '' : 'sek'}" id="kk-rediger">${kk.rediger ? '✓ Ferdig med rommet' : 'Rediger rom'}</button>
        ${kk.rediger ? '' : `<button class="btn sek" id="kk-tavla">Vis på tavla</button><button class="btn sek" id="kk-skriv">Skriv ut</button><button class="btn sek" id="kk-tom">Tøm kartet</button>`}
        <span class="smaa" id="kk-lagret"></span></div>
      ${kk.rediger ? `<div class="kk-red">
          <label class="felt"><span>Navn på rommet</span><input type="text" id="kk-romnavn" value="${esc(r.navn)}" maxlength="60"></label>
          <label class="felt"><span>Rader</span><input type="number" id="kk-rader" min="1" max="15" value="${r.rader}"></label>
          <label class="felt"><span>Pulter i bredden</span><input type="number" id="kk-kol" min="1" max="15" value="${r.kolonner}"></label>
          <div class="felt"><span>Klikk på rutene for å …</span><div class="lg-seg"><button type="button" data-modus="gang" class="${kk.redModus === 'gang' ? 'valgt' : ''}">Pult / gang</button><button type="button" data-modus="par" class="${kk.redModus === 'par' ? 'valgt' : ''}">Dobbeltpult</button></div></div>
          <div class="felt"><span>&nbsp;</span><button class="btn fare" id="kk-slettrom">Slett rommet</button></div></div>
          <div class="smaa" style="margin:-4px 0 12px">${kk.redModus === 'gang' ? 'Klikk på en rute for å gjøre den om til gang (ingen pult) eller tilbake til pult.' : 'Klikk på en pult for å slå den sammen med pulten til høyre, eller dele den igjen.'} Høyreklikk en pult for å velge farge. Rommet er felles for alle lærere.</div>` : ''}
      <div class="kort s12" style="padding:16px"><div class="kk-oppsett">
        ${kk.rediger ? '' : `<div class="kk-liste" id="kk-liste"><h4>Uten plass (${utenPlass.length})</h4>
          ${utenPlass.map(e => `<div class="elevchip ${kk.valgt?.type === 'elev' && kk.valgt.id === e.id ? 'valgt' : ''}" draggable="true" data-elev="${e.id}">${elevAvatar(e, 26)}${esc(e.navn)}</div>`).join('') || '<div class="smaa">Alle har plass.</div>'}
          ${borte.length ? `<h4 style="margin-top:14px">Fravær</h4>${borte.map(e => `<div class="elevchip borte">${elevAvatar(e, 26)}${esc(e.navn)}</div>`).join('')}` : ''}</div>`}
        <div class="kk-flate ${kk.rediger ? 'kk-redigerer' : ''}" id="kk-flate">${kkGrid(S, { rediger: kk.rediger })}</div></div>
        ${kk.rediger ? '' : `<div class="kk-hint">Klikk en elev og så en pult – eller dra. Klikk to pulter etter hverandre for å bytte. Høyreklikk (eller hold inne på nettbrett) en pult for farge, fast plass og fjerne eleven.</div>`}</div>`;
  }
  $('#innhold').innerHTML = sidehode('Klassekart', kk.fane === 'kart' ? 'Dra elevene til pultene, eller trekk tilfeldig. Låste plasser blir stående. Bare lærere ser klassekartet.' : 'Trekk makkerpar eller grupper. Reglene sørger for at noen ikke havner sammen.', verktoy) + faner + innhold;
  kkKoble(S);
}

function kkKoble(S) {
  const r = S.r, o = S.o;
  $$('[data-fane]').forEach(b => b.onclick = () => { kk.fane = b.dataset.fane; kk.valgt = null; kk.rediger = false; kkHusk(); kkTegn(S); });
  $('#velgklasse').onchange = e => { velgKart(e.target.value); kk.valgt = null; visKlassekart(); };
  const romSel = $('#kk-rom'); if (romSel) romSel.onchange = e => { kk.romId = e.target.value; kk.oppsettId = ''; kk.valgt = null; visKlassekart(); };
  const nyttRom = $('#kk-nyttrom');
  if (nyttRom) nyttRom.onclick = () => {
    const m = modal(`<h2>Nytt rom</h2><form id="nr"><label class="felt"><span>Navn *</span><input type="text" name="navn" maxlength="60" placeholder="f.eks. Klasserom 214 eller Verksted" required></label>
      <div class="lg-r2"><label class="felt"><span>Rader</span><input type="number" name="rader" min="1" max="15" value="5"></label><label class="felt"><span>Pulter i bredden</span><input type="number" name="kol" min="1" max="15" value="6"></label></div>
      <div class="laasfeil" id="nrfeil"></div><div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">Lag rom</button></div></form>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    $('#nr', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const ny = await prov(() => post('/rom', { navn: f.navn.value, rader: +f.rader.value, kolonner: +f.kol.value }), $('#nrfeil', m.el));
      if (ny) { m.lukk(); kk.romId = ny.id; kk.oppsettId = ''; kk.rediger = true; visKlassekart(); }
    };
  };
  if (kk.fane === 'par') return kkKobleMakkerpar(S);
  if (!r) return;

  const tegn = () => kkTegn(S);
  $('#kk-oppsett').onchange = async e => {
    if (e.target.value !== '+') { kk.oppsettId = e.target.value; kk.valgt = null; kkHusk(); return visKlassekart(); }
    e.target.value = o.id;
    const m = modal(`<h2>Nytt oppsett</h2><p>Et oppsett er én plassering av klassen i dette rommet, for eksempel «Vår» eller «Prøve». De andre oppsettene blir liggende.</p>
      <form id="no"><label class="felt"><span>Navn *</span><input type="text" name="navn" maxlength="60" value="Oppsett ${S.oppsett.length + 1}" required></label>
      <label class="w-lov" style="font-size:13px"><input type="checkbox" name="kopi"><span>Start med en kopi av «${esc(o.navn)}»</span></label>
      <div class="laasfeil" id="nofeil"></div><div class="knapper">${S.oppsett.length > 1 ? '<button type="button" class="btn fare" data-slett style="margin-right:auto">Slett «' + esc(o.navn) + '»</button>' : ''}
      <button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">Lag oppsett</button></div></form>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    const sl = $('[data-slett]', m.el);
    if (sl) sl.onclick = async () => { m.lukk(); if (await bekreft(`Oppsettet «${esc(o.navn)}» slettes.`, { ja: 'Slett', fare: true }) && await prov(() => slett('/oppsett/' + o.id))) { kk.oppsettId = ''; visKlassekart(); } };
    $('#no', m.el).onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target;
      const ny = await prov(() => post('/oppsett', { klasseId: kk.mal, romId: r.id, navn: f.navn.value }), $('#nofeil', m.el));
      if (!ny) return;
      if (f.kopi.checked) await prov(() => put('/oppsett/' + ny.id, { plasser: o.plasser, laste: o.laste }));
      m.lukk(); kk.oppsettId = ny.id; kkHusk(); visKlassekart();
    };
  };
  $('#kk-rediger').onclick = () => { kk.rediger = !kk.rediger; kk.valgt = null; tegn(); };

  if (kk.rediger) {
    $('#kk-romnavn').oninput = e => { r.navn = e.target.value || r.navn; kkLagreRom(S); };
    const storrelse = () => {
      r.rader = Math.max(1, Math.min(15, +$('#kk-rader').value || 1)); r.kolonner = Math.max(1, Math.min(15, +$('#kk-kol').value || 1));
      const ok = (c) => { const [i, j] = c.split('-').map(Number); return i < r.rader && j < r.kolonner; };
      r.gang = r.gang.filter(ok); r.par = r.par.filter(c => { const [i, j] = c.split('-').map(Number); return ok(c) && j + 1 < r.kolonner; });
      for (let i = 0; i < r.rader; i++) for (let j = 0; j < r.kolonner; j++) if (r.farger[celleId(i, j)] === undefined) r.farger[celleId(i, j)] = j % 2;
      kkLagreRom(S); $('#kk-flate').innerHTML = kkGrid(S, { rediger: true }); kobleCeller();
    };
    $('#kk-rader').onchange = storrelse; $('#kk-kol').onchange = storrelse;
    $$('[data-modus]').forEach(b => b.onclick = () => { kk.redModus = b.dataset.modus; tegn(); });
    $('#kk-slettrom').onclick = async () => {
      if (!await bekreft(`Rommet «${esc(r.navn)}» og alle klassekart i det slettes for alle klasser.`, { ja: 'Slett rommet', fare: true })) return;
      if (await prov(() => slett('/rom/' + r.id))) { kk.romId = ''; kk.rediger = false; toast('Rommet er slettet.'); visKlassekart(); }
    };
  } else {
    $('#kk-tilfeldig').onclick = () => {
      const res = kkTilfeldig(S);
      kkLagreOppsett(S); tegn();
      if (res.brudd) toast('Klarte ikke å følge alle reglene denne gangen. Trykk en gang til.', true);
      else if (res.forFaa) toast(`Det er ${res.forFaa} flere elever enn ledige pulter. De står under «Uten plass».`, true);
    };
    $('#kk-fravaer').onclick = () => kkFravaerDialog(S, tegn);
    $('#kk-tavla').onclick = () => kkTavle(S);
    $('#kk-skriv').onclick = () => kkSkrivUt(S);
    $('#kk-tom').onclick = async () => {
      if (!await bekreft('Alle elever uten fast plass flyttes ut av kartet.', { ja: 'Tøm', tittel: 'Tømme kartet?' })) return;
      for (const c of Object.keys(o.plasser)) if (!o.laste.includes(c)) delete o.plasser[c];
      kkLagreOppsett(S); tegn();
    };
  }
  kobleCeller();

  function kobleCeller() {
    $$('#kk-flate .celle').forEach(el => {
      const c = el.dataset.c;
      el.onclick = () => kk.rediger ? redigerKlikk(c) : plassKlikk(c);
      el.oncontextmenu = (e) => { if (!el.classList.contains('pult')) return; e.preventDefault(); pultMeny(e.clientX, e.clientY, c); };
      if (!kk.rediger) {
        el.ondragstart = (e) => { if (o.plasser[c]) e.dataTransfer.setData('text/plain', JSON.stringify({ fra: c, elev: o.plasser[c] })); };
        el.ondragover = (e) => { if (el.classList.contains('pult')) { e.preventDefault(); el.classList.add('over'); } };
        el.ondragleave = () => el.classList.remove('over');
        el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); flytt(d.elev, d.fra, c); } catch {} };
      }
    });
    if (kk.rediger) return;
    $$('#kk-liste [data-elev]').forEach(el => {
      el.onclick = (e) => { e.stopPropagation(); kk.valgt = kk.valgt?.type === 'elev' && kk.valgt.id === el.dataset.elev ? null : { type: 'elev', id: el.dataset.elev }; tegn(); };
      el.ondragstart = (e) => e.dataTransfer.setData('text/plain', JSON.stringify({ fra: null, elev: el.dataset.elev }));
    });
    const liste = $('#kk-liste');
    liste.onclick = () => { if (kk.valgt?.type === 'pult') { fjern(kk.valgt.c); kk.valgt = null; tegn(); } };
    liste.ondragover = (e) => { e.preventDefault(); liste.classList.add('over'); };
    liste.ondragleave = () => liste.classList.remove('over');
    liste.ondrop = (e) => { e.preventDefault(); liste.classList.remove('over'); try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); if (d.fra) { fjern(d.fra); tegn(); } } catch {} };
  }
  function fjern(c) { delete o.plasser[c]; o.laste = o.laste.filter(x => x !== c); kkLagreOppsett(S); }
  function flytt(elev, fra, til) {
    if (fra === til) return;
    const der = o.plasser[til];
    if (fra) { if (der) o.plasser[fra] = der; else delete o.plasser[fra]; }
    else { for (const [c, e] of Object.entries(o.plasser)) if (e === elev) delete o.plasser[c]; }
    o.plasser[til] = elev;
    kk.valgt = null; kkLagreOppsett(S); tegn();
  }
  function plassKlikk(c) {
    if (r.gang.includes(c)) return;
    if (kk.valgt?.type === 'elev') return flytt(kk.valgt.id, null, c);
    if (kk.valgt?.type === 'pult') { const fra = kk.valgt.c; kk.valgt = null; if (o.plasser[fra]) return flytt(o.plasser[fra], fra, c); return tegn(); }
    if (o.plasser[c]) { kk.valgt = { type: 'pult', c }; tegn(); }
  }
  function redigerKlikk(c) {
    const [i, j] = c.split('-').map(Number);
    if (kk.redModus === 'gang') {
      if (r.gang.includes(c)) r.gang = r.gang.filter(x => x !== c);
      else { r.gang.push(c); r.par = r.par.filter(x => x !== c && x !== celleId(i, j - 1)); delete o.plasser[c]; o.laste = o.laste.filter(x => x !== c); kkLagreOppsett(S); }
    } else {
      if (r.gang.includes(c)) return;
      const p = parAv(r, c);
      if (p) r.par = r.par.filter(x => x !== p);
      else {
        const h = celleId(i, j + 1);
        if (j + 1 >= r.kolonner || r.gang.includes(h) || parAv(r, h)) { toast('Pulten til høyre mangler eller er allerede i en dobbeltpult.', true); return; }
        r.par.push(c);
      }
    }
    kkLagreRom(S); $('#kk-flate').innerHTML = kkGrid(S, { rediger: true }); kobleCeller();
  }
  function pultMeny(x, y, c) {
    $$('.kk-meny').forEach(m => m.remove());
    const m = document.createElement('div'); m.className = 'kk-meny';
    m.innerHTML = `<div class="smaa" style="margin-bottom:6px">Farge på pulten</div><div class="kk-farger">${PULTFARGER.map((f, i) => `<button data-f="${i}" title="${f[1]}" style="background:${f[0]}" class="${(r.farger[c] ?? 0) === i ? 'valgt' : ''}"></button>`).join('')}</div>
      ${!kk.rediger && o.plasser[c] ? `<button class="kk-mvalg" data-las>${o.laste.includes(c) ? '🔓 Fjern fast plass' : '🔒 Fast plass'}</button><button class="kk-mvalg" data-fjern>↩ Flytt eleven ut</button>` : ''}`;
    document.body.appendChild(m);
    m.style.left = Math.min(x, innerWidth - 220) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 10) + 'px';
    const lukk = () => { m.remove(); document.removeEventListener('mousedown', ute, true); };
    const ute = (e) => { if (!m.contains(e.target)) lukk(); };
    setTimeout(() => document.addEventListener('mousedown', ute, true), 0);
    $$('[data-f]', m).forEach(b => b.onclick = () => { r.farger[c] = +b.dataset.f; kkLagreRom(S); lukk(); $('#kk-flate').innerHTML = kkGrid(S, { rediger: kk.rediger }); kobleCeller(); });
    const las = $('[data-las]', m); if (las) las.onclick = () => { o.laste = o.laste.includes(c) ? o.laste.filter(x => x !== c) : [...o.laste, c]; kkLagreOppsett(S); lukk(); tegn(); };
    const fj = $('[data-fjern]', m); if (fj) fj.onclick = () => { fjern(c); lukk(); tegn(); };
  }
}

/* Tilfeldig plassering: faste plasser blir stående, fravær tas ikke med, reglene følges så godt det går.
   Elevene fylles inn fra fremste rad. */
function kkTilfeldig(S) {
  const r = S.r, o = S.o;
  const faste = {}; for (const c of o.laste) if (o.plasser[c] && !kk.fravaer.has(o.plasser[c])) faste[c] = o.plasser[c];
  const fasteElever = new Set(Object.values(faste));
  const ider = S.elever.map(e => e.id).filter(id => !kk.fravaer.has(id) && !fasteElever.has(id));
  const ledige = pultCeller(r).filter(c => !faste[c]);
  const celler = ledige.slice(0, ider.length);
  const regelPar = S.regler.map(x => [x.a, x.b]);
  const brudd = (pl) => { let n = 0; const pos = {}; for (const [c, e] of Object.entries(pl)) pos[e] = c;
    for (const [a, b] of regelPar) if (pos[a] && pos[b] && naboer(r, pos[a], pos[b])) n++; return n; };
  let best = null, bestN = Infinity;
  for (let f = 0; f < 500 && bestN > 0; f++) {
    const b = [...ider]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    const pl = { ...faste }; celler.forEach((c, i) => pl[c] = b[i]);
    const n = brudd(pl); if (n < bestN) { best = pl; bestN = n; }
  }
  o.plasser = best || { ...faste };
  return { brudd: bestN > 0 && regelPar.length ? bestN : 0, forFaa: Math.max(0, ider.length - ledige.length) };
}

function kkFravaerDialog(S, etter) {
  const m = modal(`<h2>Fravær i dag</h2><p>Kryss av elevene som ikke er her. De tas ikke med når du trekker plasser eller makkerpar. Gjelder bare til du lukker VEKTRA.</p>
    <div class="kk-fravaer">${S.elever.map(e => `<label class="w-lov" style="font-size:13.5px;color:var(--text)"><input type="checkbox" data-f="${e.id}" ${kk.fravaer.has(e.id) ? 'checked' : ''}>${elevAvatar(e, 24)}<span>${esc(e.navn)}</span></label>`).join('')}</div>
    <div class="knapper"><button class="btn sek" data-ingen>Alle er her</button><button class="btn" data-ok>Ferdig</button></div>`);
  $$('[data-f]', m.el).forEach(b => b.onchange = () => { b.checked ? kk.fravaer.add(b.dataset.f) : kk.fravaer.delete(b.dataset.f); });
  $('[data-ingen]', m.el).onclick = () => { kk.fravaer.clear(); m.lukk(); etter(); };
  $('[data-ok]', m.el).onclick = () => { m.lukk(); etter(); };
}

/* ---------- Vis på tavla og skriv ut ---------- */
function kkOverlay(html, { snuKnapp = false, tegnInnhold } = {}) {
  const rot = document.createElement('div'); rot.className = 'kk-tavlevisning';
  rot.innerHTML = `<div class="kk-tavletopp">${snuKnapp ? '<button class="btn sek" data-snu>⇅ Snu (sett fra kateteret)</button>' : ''}<button class="btn sek" data-lukk>✕ Lukk (Esc)</button></div><div class="kk-tavleinnhold">${html}</div>`;
  document.body.appendChild(rot);
  try { rot.requestFullscreen?.().catch(() => {}); } catch {}
  let snu = false;
  const lukk = () => {
    document.removeEventListener('keydown', tast); document.removeEventListener('fullscreenchange', fs);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    rot.remove();
  };
  const tast = (e) => { if (e.key === 'Escape') lukk(); };
  // i fullskjerm tar nettleseren selv Esc – da lukker vi når fullskjermen avsluttes
  const fs = () => { if (!document.fullscreenElement && document.body.contains(rot)) lukk(); };
  document.addEventListener('keydown', tast);
  document.addEventListener('fullscreenchange', fs);
  $('[data-lukk]', rot).onclick = lukk;
  const sb = $('[data-snu]', rot); if (sb) sb.onclick = () => { snu = !snu; $('.kk-tavleinnhold', rot).innerHTML = tegnInnhold(snu); };
}
function kkTavle(S) {
  const tegn = (snu) => `<h1>${esc(S.klasser.find(k => k.id === kk.mal)?.navn || '')} · ${esc(S.r.navn)}</h1>${kkGrid(S, { snu, utskrift: true })}`;
  kkOverlay(tegn(false), { snuKnapp: true, tegnInnhold: tegn });
}
function kkUtskrift(html) {
  $$('#kk-utskrift').forEach(x => x.remove());
  const u = document.createElement('div'); u.id = 'kk-utskrift'; u.innerHTML = html;
  document.body.appendChild(u); document.body.classList.add('skriver-kk');
  const ferdig = () => { document.body.classList.remove('skriver-kk'); u.remove(); window.removeEventListener('afterprint', ferdig); };
  window.addEventListener('afterprint', ferdig);
  // vent til elevbildene er lastet før utskriften starter
  const bilder = $$('img', u).map(i => i.complete ? null : new Promise(ok => { i.onload = i.onerror = ok; })).filter(Boolean);
  Promise.race([Promise.all(bilder), new Promise(ok => setTimeout(ok, 4000))]).then(() => setTimeout(() => window.print(), 100));
}
function kkSkrivUt(S) {
  const k = S.klasser.find(x => x.id === kk.mal);
  kkUtskrift(`<h1>${esc(k?.navn || '')} · ${esc(S.r.navn)}</h1><div class="smaa">${esc(S.o.navn)} · skrevet ut ${visDato(idag())}</div>${kkGrid(S, { utskrift: true })}`);
}

/* ---------- Makkerpar ---------- */
function kkTrekk(S) {
  const ider = S.elever.map(e => e.id).filter(id => !kk.fravaer.has(id));
  const str = kk.gruppeStr, antall = Math.max(1, Math.floor(ider.length / str));
  const brudd = gr => gr.reduce((n, g) => n + S.regler.filter(x => g.includes(x.a) && g.includes(x.b)).length, 0);
  let best = null, bestN = Infinity;
  for (let f = 0; f < 600 && bestN > 0; f++) {
    const b = [...ider]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    const gr = Array.from({ length: antall }, (_, i) => b.slice(i * str, i * str + str));
    b.slice(antall * str).forEach((id, i) => gr[i % antall].push(id));
    const n = brudd(gr); if (n < bestN) { best = gr; bestN = n; }
  }
  kk.grupper = best || [];
  return bestN;
}
const gruppeNavn = (i) => `${kk.gruppeStr === 2 ? 'Par' : 'Gruppe'} ${i + 1}`;
function kkGrupperHtml(S, stor = false) {
  return `<div class="mp-grupper ${stor ? 'stor' : ''}">${(kk.grupper || []).map((g, i) => `<div class="mp-gruppe" style="--gc:${GRUPPEFARGER[i % GRUPPEFARGER.length]}"><h4>${gruppeNavn(i)}</h4>
    ${g.map(id => S.elev(id)).filter(Boolean).map(e => `<div class="elevchip">${elevAvatar(e, stor ? 40 : 26)}${esc(e.navn)}</div>`).join('')}</div>`).join('')}</div>`;
}
function kkMakkerparHtml(S, fravaerAntall) {
  if (!kk.grupper) kkTrekk(S);
  return `<div class="kk-verktoy"><span class="smaa" style="margin:0">Gruppestørrelse</span>
      <div class="lg-seg" style="width:220px">${[2, 3, 4, 5].map(n => `<button type="button" data-str="${n}" class="${kk.gruppeStr === n ? 'valgt' : ''}">${n}</button>`).join('')}</div>
      <button class="btn" id="mp-trekk">🎲 Trekk på nytt</button><button class="btn sek" id="kk-fravaer">Fravær i dag${fravaerAntall ? ` (${fravaerAntall})` : ''}</button>
      <button class="btn sek" id="mp-tavla">Vis på tavla</button><button class="btn sek" id="mp-skriv">Skriv ut</button></div>
    <div class="grid"><div class="kort s9" style="padding:16px">${S.elever.length ? kkGrupperHtml(S) : '<div class="tom">Ingen godkjente elever her ennå.</div>'}</div>
    <div class="kort s3" style="--kc:var(--pink)"><div style="font-weight:700;margin-bottom:10px">Skal ikke være sammen</div>
      ${S.regler.map(x => `<div class="elevchip" style="cursor:default">${esc(S.elev(x.a)?.navn || '?')} ↔ ${esc(S.elev(x.b)?.navn || '?')}<button class="kk-xregel" data-slettregel="${x.id}" title="Fjern regelen">✕</button></div>`).join('') || '<div class="smaa" style="margin-bottom:8px">Ingen regler ennå.</div>'}
      <div class="kk-nyregel"><select id="mp-a"><option value="">Velg elev</option>${S.elever.map(e => `<option value="${e.id}">${esc(e.navn)}</option>`).join('')}</select>
        <select id="mp-b"><option value="">Velg elev</option>${S.elever.map(e => `<option value="${e.id}">${esc(e.navn)}</option>`).join('')}</select>
        <button class="btn sek liten" id="mp-leggtil">+ Legg til regel</button></div>
      <div class="smaa" style="margin-top:12px;line-height:1.5">Reglene gjelder både makkerpar og tilfeldig plassering i klassekartet (de havner ikke ved siden av hverandre).</div></div></div>`;
}
function kkKobleMakkerpar(S) {
  const tegn = () => kkTegn(S);
  $$('[data-str]').forEach(b => b.onclick = () => { kk.gruppeStr = +b.dataset.str; kkHusk(); const n = kkTrekk(S); tegn(); if (n) toast('Klarte ikke å følge alle reglene denne gangen. Trekk på nytt.', true); });
  $('#mp-trekk').onclick = () => { const n = kkTrekk(S); tegn(); if (n) toast('Klarte ikke å følge alle reglene denne gangen. Trekk på nytt.', true); };
  $('#kk-fravaer').onclick = () => kkFravaerDialog(S, () => { kkTrekk(S); tegn(); });
  $('#mp-tavla').onclick = () => kkOverlay(`<h1>${esc(S.klasser.find(k => k.id === kk.mal)?.navn || '')} · ${kk.gruppeStr === 2 ? 'Makkerpar' : 'Grupper'}</h1>${kkGrupperHtml(S, true)}`);
  $('#mp-skriv').onclick = () => kkUtskrift(`<h1>${esc(S.klasser.find(k => k.id === kk.mal)?.navn || '')} · ${kk.gruppeStr === 2 ? 'Makkerpar' : 'Grupper'}</h1><div class="smaa">Skrevet ut ${visDato(idag())}</div>${kkGrupperHtml(S, true)}`);
  $('#mp-leggtil').onclick = async () => {
    const a = $('#mp-a').value, b = $('#mp-b').value;
    if (!a || !b || a === b) { toast('Velg to forskjellige elever.', true); return; }
    const ny = await prov(() => post(`/klasser/${kk.mal}/regler`, { a, b }));
    if (ny) { S.regler.push(ny); toast('Regelen er lagt til.'); tegn(); }
  };
  $$('[data-slettregel]').forEach(b => b.onclick = async () => {
    if (await prov(() => slett('/regler/' + b.dataset.slettregel))) { S.regler = S.regler.filter(x => x.id !== b.dataset.slettregel); tegn(); }
  });
}
