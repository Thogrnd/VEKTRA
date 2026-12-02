/* VEKTRA i nettleseren – Oversikt (forsiden). Første side etter innlogging.
   Lærere: nøkkeltall, «Venter på deg», åpne tiltak per sone, frister, siste risikovurderinger og avvik siste 8 uker.
   Elever: egne oppgaver, egne risikovurderinger, gruppas avvik og loggboka. Alt hentes i én forespørsel. */
'use strict';

let fsGruppe = '';
try { fsGruppe = localStorage.getItem('vektra.fsgruppe') || ''; } catch {}
const FS_IKON = {
  elev: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 4 6"/>',
  prosjekt: '<path d="M3 7h18v13H3z"/><path d="M8 7V4h8v3"/><path d="M3 12h18"/>',
  avvik: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  risiko: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  bok: '<path d="M4 4h11a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 4v16"/>'
};
const hilsen = () => { const h = new Date().getHours(); return h < 10 ? 'God morgen' : h < 17 ? 'God dag' : 'God kveld'; };
const nokkelKort = (tittel, tall, tekst, ikon, kl, farge, mal) => `<div class="kort s3 ${kl}" style="--kc:${farge}"><div class="nokkel" data-mal="${mal}"><div class="ik"><svg viewBox="0 0 24 24">${FS_IKON[ikon]}</svg></div>
  <div><div class="smaa">${tittel}</div><div class="stor">${tall}</div><div class="smaa">${tekst}</div></div></div></div>`;
function fsLinje(tall, etiketter, farge, tall2 = null, farge2 = '') {
  const maks = Math.max(1, ...tall, ...(tall2 || [])), b = 1000, h = 150, n = tall.length;
  const x = i => 40 + i * (b - 80) / (n - 1), y = v => h - 24 - v / maks * (h - 50);
  const linje = (T, f, dy) => `<polyline points="${T.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${f}" stroke-width="2.5" stroke-linejoin="round" style="filter:drop-shadow(0 0 5px ${f})"/>
    ${T.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${f}"/>${v ? `<text x="${x(i)}" y="${y(v) + dy}" text-anchor="middle" font-size="13" fill="${f}">${v}</text>` : ''}`).join('')}`;
  return `<svg viewBox="0 0 ${b} ${h}" style="width:100%;height:auto;max-height:170px;display:block" aria-label="Avvik og HMS-kontroller per uke">
    ${tall2 ? linje(tall2, farge2, 18) : ''}${linje(tall, farge, -8)}
    ${etiketter.map((t, i) => `<text x="${x(i)}" y="${h - 3}" text-anchor="middle" font-size="13" fill="var(--muted)">${t}</text>`).join('')}</svg>`;
}
const fsUkeKort = (r) => { const sum = t => t.reduce((a, b) => a + b, 0), k = r.avvikUker.kontroller || [];
  return kort('Avvik og HMS-kontroller siste 8 uker', `<div style="display:flex;gap:22px;flex-wrap:wrap"><div class="punkt"><i style="background:var(--pink);box-shadow:0 0 8px var(--pink)"></i><b>${sum(r.avvikUker.antall)}</b>&nbsp;avvik meldt</div>
    <div class="punkt"><i style="background:var(--green);box-shadow:0 0 8px var(--green)"></i><b>${sum(k)}</b>&nbsp;HMS-kontroller</div></div>
    ${fsLinje(r.avvikUker.antall, r.avvikUker.uker.map((u, i) => (i === 0 ? 'Uke ' : '') + u), '#ff3d7f', k.length ? k : null, '#3ee08f')}`, 's12 oransje'); };
const fristCelle = (dato) => { const n = dagerTil(dato); return n < 0 ? `${visDato(dato)} ${st(`${-n} d over`, 'hoy')}` : n <= 3 ? `${visDato(dato)} ${st(n === 0 ? 'i dag' : `om ${n} d`, 'pa')}` : visDato(dato); };

async function visForside() {
  const r = await prov(() => hent('/forside' + (erLaerer() && fsGruppe ? '?gruppe=' + encodeURIComponent(fsGruppe) : '')));
  if (!r) return;
  return r.rolle === 'elev' ? forsideElev(r) : forsideLaerer(r);
}

function forsideLaerer(r) {
  const t = r.tall, v = r.venterPaa;
  if (fsGruppe && !r.mineGrupper.some(g => g.id === fsGruppe)) fsGruppe = '';
  const velger = r.mineGrupper.length > 1 ? `<select id="fs-gruppe" class="klassevelger" title="Velg gruppe"><option value="">Alle grupper</option>${r.mineGrupper.map(g => `<option value="${g.id}" ${g.id === fsGruppe ? 'selected' : ''}>${esc(g.navn)}</option>`).join('')}</select>` : '';
  const venterRad = (tekst, n, mal) => `<tr class="klikk" data-mal="${mal}" style="cursor:pointer"><td>${tekst}</td><td style="text-align:right"><b style="color:${n ? 'var(--orange)' : 'var(--muted)'};font-size:16px">${n}</b></td></tr>`;
  const sumVenter = v.elever + v.logger + v.risiko + v.avvik;
  $('#innhold').innerHTML = sidehode(`${hilsen()}, ${fornavn(meg.navn)}!`, 'Status for gruppene, prosjektene, risikoarbeidet og avvikene.', velger) +
    `<div class="grid">
      ${nokkelKort('Elever', t.elever, `${t.grupper} ${t.grupper === 1 ? 'gruppe' : 'grupper'}${t.venter ? ` · <b style="color:var(--orange)">${t.venter} venter</b>` : ''}`, 'elev', 'gronn', 'var(--green)', 'klasser')}
      ${nokkelKort('Aktive prosjekter', t.aktive, t.forsinket ? `<b style="color:var(--pink)">${t.forsinket} forsinket</b>` : 'Ingen forsinket', 'prosjekt', 'lilla', 'var(--purple)', 'prosjekter')}
      ${nokkelKort('Åpne avvik', t.avvik, t.avvikHoy ? `<b style="color:var(--pink)">${t.avvikHoy} med høy alvor</b>` : 'Ingen med høy alvor', 'avvik', 'oransje', 'var(--orange)', 'avvik')}
      ${nokkelKort('Åpne risikotiltak', t.apneTiltak, `${t.tiltak - t.apneTiltak} av ${t.tiltak} gjennomført`, 'risiko', 'rosa', 'var(--pink)', 'risikoer')}
      ${kort(`Venter på deg${sumVenter ? ` <span class="status st-pa">${sumVenter}</span>` : ''}`, `<div class="w-tabell"><table><tbody>
        ${venterRad('Elever som venter på godkjenning', v.elever, 'klasser')}
        ${venterRad('Leverte logger uten tilbakemelding', v.logger, 'oversikt')}
        ${venterRad('Risikovurderinger levert til vurdering', v.risiko, 'risiko')}
        ${venterRad('Avvik der du er ansvarlig', v.avvik, 'avvik')}
      </tbody></table></div><div class="smaa" style="margin-top:8px">Klikk på en linje for å gå rett dit.</div>`, 's7 cyan')}
      ${kort('Åpne tiltak per sone', avSmultring(SONER.map(s => ({ n: s.navn, v: r.perSone[s.id] || 0, f: s.farge })), t.apneTiltak, 'åpne tiltak', 'Ingen åpne risikotiltak. Bra!'), 's5 rosa')}
      ${kort('Kommende frister', r.frister.length ? `<div class="w-tabell"><table><thead><tr><th>Frist</th><th>Hva</th><th>Type</th></tr></thead><tbody>
        ${r.frister.map(f => `<tr class="klikk" data-mal="${f.side}" style="cursor:pointer"><td style="white-space:nowrap">${fristCelle(f.dato)}</td><td><b>${esc(f.t)}</b></td><td>${f.type}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tom">Ingen frister de neste tre ukene.</div>', 's6 bla')}
      ${kort('Siste risikovurderinger', r.vurderinger.length ? `<div class="w-tabell"><table><thead><tr><th>Arbeidsoppdrag</th><th>Risiko</th><th>Status</th></tr></thead><tbody>
        ${r.vurderinger.map(x => `<tr class="klikk" data-v="${x.id}" style="cursor:pointer"><td><b>${esc(x.tittel || 'Uten tittel')}</b><div class="smaa">${esc(x.med)}</div></td>
          <td>${hrBoks(x.maks)}</td><td>${st(x.status, R_STATUS_KL[x.status] || 'ny')}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tom">Ingen risikovurderinger ennå.</div>', 's6 lilla')}
      ${fsUkeKort(r)}
    </div>`;
  const gv = $('#fs-gruppe');
  if (gv) gv.onchange = () => { fsGruppe = gv.value; try { localStorage.setItem('vektra.fsgruppe', fsGruppe); } catch {} visForside(); };
  koblForside();
}

function forsideElev(r) {
  const lb = r.loggbok, tb = lb.sisteTilbakemelding;
  $('#innhold').innerHTML = sidehode(`${hilsen()}, ${fornavn(meg.navn)}!`, r.gruppe ? `Du er med i ${esc(r.gruppe)}.` : 'Du er ikke med i noen gruppe ennå.') +
    `<div class="grid">
      ${nokkelKort('Mine oppgaver', r.oppgaver.length, r.oppgaver.filter(o => o.frist && dagerTil(o.frist) < 0).length ? `<b style="color:var(--pink)">${r.oppgaver.filter(o => o.frist && dagerTil(o.frist) < 0).length} over frist</b>` : 'som ikke er ferdige', 'prosjekt', 'lilla', 'var(--purple)', 'oppgavetavle')}
      ${nokkelKort('Mine risikovurderinger', r.vurderinger.length, r.vurderinger.filter(v => v.status === 'Må forbedres').length ? `<b style="color:var(--pink)">${r.vurderinger.filter(v => v.status === 'Må forbedres').length} må forbedres</b>` : 'som du er med på', 'risiko', 'rosa', 'var(--pink)', 'risiko')}
      ${nokkelKort('Åpne avvik i gruppa', r.avvik.apne, r.avvik.hoy ? `<b style="color:var(--pink)">${r.avvik.hoy} med høy alvor</b>` : 'Ingen med høy alvor', 'avvik', 'oransje', 'var(--orange)', 'avvik')}
      ${nokkelKort('Loggboka', lb.levert, `levert av ${lb.antall} logger`, 'bok', 'gronn', 'var(--green)', 'loggbok')}
      ${kort('Mine oppgaver', r.oppgaver.length ? `<div class="w-tabell"><table><thead><tr><th>Oppgave</th><th>Prosjekt</th><th>Frist</th><th>Fremdrift</th></tr></thead><tbody>
        ${r.oppgaver.map(o => `<tr class="klikk" data-mal="oppgavetavle" style="cursor:pointer"><td><b>${esc(o.tittel)}</b></td><td>${esc(o.prosjekt)}</td><td style="white-space:nowrap">${o.frist ? fristCelle(o.frist) : '–'}</td>
          <td style="min-width:110px"><div class="bar"><span style="width:${o.fremdrift}%;background:${o.kolonne === 'pagar' ? 'var(--orange)' : 'var(--blue2)'}"></span></div><span class="smaa">${o.fremdrift} %</span></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tom">Du er ikke ansvarlig for noen oppgaver nå.</div>', 's7 lilla')}
      ${kort('Siste tilbakemelding på loggen', tb ? `<div class="lg-tilbake" style="margin:0"><div class="smaa">${esc(tb.avNavn || 'Læreren')} · ${visDato(tb.dato)} · logg fra ${visDato(tb.loggDato)}</div>${esc(tb.tekst)}</div>
        <button class="btn sek liten" data-mal="loggbok" style="margin-top:10px">Til loggboka</button>` : '<div class="tom">Ingen tilbakemeldinger ennå.</div>', 's5 gronn')}
      ${kort('Mine risikovurderinger', r.vurderinger.length ? `<div class="w-tabell"><table><thead><tr><th>Arbeidsoppdrag</th><th>Risiko</th><th>Status</th></tr></thead><tbody>
        ${r.vurderinger.map(x => `<tr class="klikk" data-v="${x.id}" style="cursor:pointer"><td><b>${esc(x.tittel || 'Uten tittel')}</b>${x.status === 'Må forbedres' && x.kommentar ? `<div class="smaa" style="color:var(--pink)">${esc(x.kommentar)}</div>` : ''}</td>
          <td>${hrBoks(x.maks)}</td><td>${st(x.status, R_STATUS_KL[x.status] || 'ny')}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tom">Du er ikke med på noen risikovurderinger ennå.</div>', 's7 rosa')}
      ${kort('Avvik du er ansvarlig for', r.avvik.mine.length ? `<div class="w-tabell"><table><tbody>
        ${r.avvik.mine.map(a => `<tr class="klikk" data-mal="avvik" style="cursor:pointer"><td class="smaa">${esc(a.kode)}</td><td><b>${esc(a.tittel)}</b></td><td>${a.frist ? fristCelle(a.frist) : ''}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tom">Ingen avvik der du er ansvarlig.</div>', 's5 oransje')}
    </div>`;
  koblForside();
}

function koblForside() {
  $$('#innhold [data-mal]').forEach(b => b.onclick = () => {
    const mal = b.dataset.mal;
    if (mal === 'risikoer') { hrFane = 'risikoer'; hrSone = ''; return gaaTil('risiko'); }
    if (mal === 'risiko') hrFane = 'vurderinger';
    gaaTil(mal);
  });
  $$('#innhold [data-v]').forEach(tr => tr.onclick = () => apneVurdering(tr.dataset.v));
}
