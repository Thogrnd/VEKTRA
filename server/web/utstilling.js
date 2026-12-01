/* VEKTRA i nettleseren – Lærer → Utstilling («Se hva vi får til»)
   Bilder og videoer fra elevenes leverte logger, uten navn, samlet til en presentasjon for skolen,
   familie, andre skoler og elever som skal søke. Bare det eleven har gitt lov til, vises.
   Bruker hjelpefunksjonene i web.js. */
'use strict';

const UT_FAG = ['', 'Tømrerarbeid', 'Betong og forskaling', 'Mur og flis', 'Innredning', 'Anlegg', 'Rør og VVS', 'Ventilasjon og blikk', 'HMS', 'Tegning og oppmåling'];
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
const maanedTekst = (dato) => { if (!dato) return ''; const [y, m] = dato.split('-'); return `${MANEDER[+m - 1]} ${y}`; };
const miniatyr = (x, klasse = '') => x.type === 'video'
  ? `<div class="ut-mini ${klasse}"><video src="${mediaUrl(x.fil)}#t=0.5" preload="metadata" muted playsinline></video><span>▶</span></div>`
  : `<div class="ut-mini ${klasse}"><img src="${mediaUrl(x.fil)}" alt="" loading="lazy"></div>`;

/* ---------- Liste over utstillinger ---------- */
async function visUtstillinger() {
  const liste = await prov(() => hent('/utstillinger'));
  if (!liste) return;
  $('#innhold').innerHTML = sidehode('Utstilling', 'Samle bilder og videoer fra elevenes logger i en presentasjon – uten navn – til åpen dag, foreldremøter, andre skoler og elever som skal søke.',
    `<button class="btn" id="nyutst">+ Ny utstilling</button>`) +
    (liste.length ? `<div class="grid">${liste.map(u => `<div class="kort s4"><div style="font-weight:800;font-size:16px">${esc(u.tittel)}</div>
      <div class="smaa" style="margin:4px 0 14px">${u.antall} ${u.antall === 1 ? 'bilde/video' : 'bilder og videoer'} · endret ${visDato(u.endret.slice(0, 10))}</div>
      <div class="w-knapper" style="justify-content:flex-start"><button class="btn liten" data-vis="${u.id}" ${u.antall ? '' : 'disabled'}>▶ Vis</button>
      <button class="btn sek liten" data-red="${u.id}">Rediger</button><button class="btn fare liten" data-slett="${u.id}">Slett</button></div></div>`).join('')}</div>`
      : `<div class="tom">Ingen utstillinger ennå. Trykk «+ Ny utstilling» for å lage den første.</div>`);
  $('#nyutst').onclick = async () => {
    const m = modal(`<h2>Ny utstilling</h2><form id="nu"><label class="felt"><span>Navn (bare for deg) *</span><input type="text" name="tittel" maxlength="100" placeholder="f.eks. Åpen dag 2027" required></label>
      <div class="laasfeil" id="nufeil"></div><div class="knapper"><button type="button" class="btn sek" data-avbryt>Avbryt</button><button class="btn">Lag utstilling</button></div></form>`);
    $('[data-avbryt]', m.el).onclick = m.lukk;
    $('#nu', m.el).onsubmit = async e => {
      e.preventDefault();
      const r = await prov(() => post('/utstillinger', { tittel: e.target.tittel.value }), $('#nufeil', m.el));
      if (r) { m.lukk(); visUtstillingRediger(r.id); }
    };
  };
  $$('[data-red]').forEach(b => b.onclick = () => visUtstillingRediger(b.dataset.red));
  $$('[data-vis]').forEach(b => b.onclick = () => visPresentasjon(b.dataset.vis));
  $$('[data-slett]').forEach(b => b.onclick = async () => {
    if (!await bekreft('Utstillingen slettes. Bildene og videoene blir liggende i elevenes logger.', { ja: 'Slett', fare: true })) return;
    if (await prov(() => slett('/utstillinger/' + b.dataset.slett))) { toast('Utstillingen er slettet.'); visUtstillinger(); }
  });
}

/* ---------- Rediger én utstilling ---------- */
async function visUtstillingRediger(id) {
  const [u, klasser] = await Promise.all([prov(() => hent('/utstillinger/' + id)), hentKlasser().then(grupperAv)]);
  if (!u) return;
  const d = u.data;
  if (!d.klasser.length && valgtKlasse) d.klasser = [valgtKlasse];
  let innhold = u.innhold, kandidater = [], kanGiLov = false, endret = false;
  const merk = () => { endret = true; const b = $('#utlagre'); if (b) b.textContent = 'Lagre *'; };
  const felt = (sti, etikett, { maks = 200, plass = '', type = 'text' } = {}) => {
    const [a, b] = sti.split('.'); const verdi = b ? d[a][b] : d[a];
    return `<label class="felt"><span>${esc(etikett)}</span><input type="${type}" data-sti="${sti}" value="${esc(verdi)}" maxlength="${maks}" placeholder="${esc(plass)}"></label>`;
  };

  $('#innhold').innerHTML = sidehode(`Utstilling`, '', `<button class="btn sek" id="uttilbake">‹ Alle utstillinger</button><button class="btn sek" id="utlagre">Lagre</button><button class="btn" id="utvis">▶ Vis presentasjon</button>`) +
    `<div class="grid">
    ${kort('Navn', `<label class="felt"><span>Navn på utstillingen (vises bare for lærere)</span><input type="text" id="uttittel" value="${esc(u.tittel)}" maxlength="100"></label>`, 's12')}
    ${kort(`Innhold i utstillingen <span class="status st-ny" id="utantall"></span>`, `<div id="utliste"></div>`, 's12')}
    ${kort('Legg til bilder og video', `<div class="ut-velg">
        <div class="felt"><span>Grupper</span><div class="lg-chips" id="utklasser">${klasser.map(k => `<button type="button" class="lg-chip ${d.klasser.includes(k.id) ? 'valgt' : ''}" data-k="${k.id}">${esc(k.navn)}</button>`).join('')}</div></div>
        <label class="felt"><span>Fra dato</span><input type="date" data-sti="fra" value="${esc(d.fra)}"></label>
        <label class="felt"><span>Til dato</span><input type="date" data-sti="til" value="${esc(d.til)}"></label>
        <div class="felt"><span>&nbsp;</span><button class="btn" id="uthent">Hent bilder og video</button></div></div>
      <div id="utkand"></div>`, 's12')}
    ${kort('Forside', `${felt('forside.liten', 'Liten tekst over overskriften', { maks: 60 })}
      <div class="lg-r2">${felt('forside.overskrift', 'Overskrift (hvit)', { maks: 60 })}${felt('forside.overskrift2', 'Overskrift, linje 2 (farget)', { maks: 60 })}</div>
      <label class="felt"><span>Tekst</span><textarea data-sti="forside.tekst" maxlength="300">${esc(d.forside.tekst)}</textarea></label>
      <div class="felt"><span>Tall på forsiden (la stå tomt for å skjule)</span>${d.forside.tall.map((t, i) => `<div class="lg-r2" style="margin-bottom:6px">
        <input type="text" data-tall="${i}" data-del="tall" value="${esc(t.auto ? '' : t.tall)}" placeholder="${t.auto ? 'Telles automatisk' : 'Tall, f.eks. 12'}" ${t.auto ? 'disabled' : ''} maxlength="12">
        <input type="text" data-tall="${i}" data-del="tekst" value="${esc(t.tekst)}" placeholder="Tekst, f.eks. uker i verkstedet" maxlength="40"></div>`).join('')}</div>`, 's6')}
    ${kort('Sluttside', `${felt('slutt.liten', 'Liten tekst over overskriften', { maks: 60 })}${felt('slutt.overskrift', 'Overskrift', { maks: 60 })}
      ${felt('slutt.tekst', 'Tekst', { maks: 200 })}${felt('slutt.lenke', 'Knapp / lenke (la stå tom for å skjule)', { maks: 80, plass: 'vilbli.no' })}`, 's6')}
    ${kort('Hjørne og avspilling', `<div class="lg-r2">${felt('hjorne.linje1', 'Hjørnet, linje 1', { maks: 80 })}${felt('hjorne.linje2', 'Hjørnet, linje 2', { maks: 80 })}</div>
      <div class="lg-r3"><label class="felt"><span>Sekunder per bilde</span><input type="number" data-sti="sekunder" min="3" max="60" value="${d.sekunder}"></label>
      <label class="w-lov" style="font-size:13px;margin-top:26px"><input type="checkbox" data-bool="gjenta" ${d.gjenta ? 'checked' : ''}><span>Start på nytt når den er ferdig</span></label>
      <label class="w-lov" style="font-size:13px;margin-top:26px"><input type="checkbox" data-bool="lyd" ${d.lyd ? 'checked' : ''}><span>Lyd på videoene</span></label></div>`, 's12')}
    </div>`;

  // tekstfelt → data
  $$('[data-sti]').forEach(el => el.oninput = () => {
    const [a, b] = el.dataset.sti.split('.');
    const v = el.type === 'number' ? Number(el.value) : el.value;
    if (b) d[a][b] = v; else d[a] = v;
    merk();
  });
  $$('[data-tall]').forEach(el => el.oninput = () => { d.forside.tall[+el.dataset.tall][el.dataset.del] = el.value; merk(); });
  $$('[data-bool]').forEach(el => el.onchange = () => { d[el.dataset.bool] = el.checked; merk(); });
  $('#uttittel').oninput = merk;
  $$('#utklasser [data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k; d.klasser = d.klasser.includes(k) ? d.klasser.filter(x => x !== k) : [...d.klasser, k];
    b.classList.toggle('valgt'); merk();
  });

  /* valgt innhold */
  const tegnListe = () => {
    $('#utantall').textContent = innhold.length;
    $('#utliste').innerHTML = innhold.length ? innhold.map((x, i) => `<div class="ut-rad ${x.tillatt ? '' : 'mangler'}">
        ${miniatyr(x)}
        <div class="ut-radtekst"><input type="text" data-tekst="${i}" value="${esc(x.tekst)}" maxlength="200" placeholder="Tekst som vises stort på skjermen">
          <div class="ut-radinfo"><select data-fag="${i}">${UT_FAG.map(f => `<option value="${esc(f)}" ${f === (x.fag || '') ? 'selected' : ''}>${f ? esc(f) : '– Fagområde (valgfritt) –'}</option>`).join('')}</select>
          <span class="smaa">${x.type === 'video' ? 'Video' : 'Bilde'} · ${esc(maanedTekst(x.dato))}</span>
          ${x.tillatt ? (x.avLaerer ? st('Lov gitt av læreren', 'pa') : '') : st('Eleven har ikke gitt lov – vises ikke', 'hoy')}</div></div>
        <div class="ut-radknapper"><button class="btn sek liten" data-opp="${i}" ${i ? '' : 'disabled'} title="Flytt opp">↑</button>
          <button class="btn sek liten" data-ned="${i}" ${i < innhold.length - 1 ? '' : 'disabled'} title="Flytt ned">↓</button>
          <button class="btn fare liten" data-ta="${i}" title="Ta ut av utstillingen">✕</button></div></div>`).join('')
      : '<div class="tom">Ingen bilder eller videoer valgt ennå. Velg grupper under og trykk «Hent bilder og video».</div>';
    $$('[data-tekst]').forEach(el => el.oninput = () => { innhold[+el.dataset.tekst].tekst = el.value; merk(); });
    $$('[data-fag]').forEach(el => el.onchange = () => { innhold[+el.dataset.fag].fag = el.value; merk(); });
    const flytt = (i, j) => { [innhold[i], innhold[j]] = [innhold[j], innhold[i]]; merk(); tegnListe(); };
    $$('[data-opp]').forEach(b => b.onclick = () => flytt(+b.dataset.opp, +b.dataset.opp - 1));
    $$('[data-ned]').forEach(b => b.onclick = () => flytt(+b.dataset.ned, +b.dataset.ned + 1));
    $$('[data-ta]').forEach(b => b.onclick = () => { innhold.splice(+b.dataset.ta, 1); merk(); tegnListe(); tegnKandidater(); });
  };

  /* kandidater fra loggene */
  const med = (fil) => innhold.some(x => x.fil === fil);
  const tegnKandidater = () => {
    const el = $('#utkand');
    if (!kandidater.length) { el.innerHTML = el.dataset.hentet ? '<div class="tom">Fant ingen bilder eller videoer fra leverte logger i valgte grupper og periode.</div>' : ''; return; }
    const utenLov = kandidater.filter(x => !x.tillatt);
    const ledige = kandidater.filter(x => x.tillatt && !med(x.fil));
    el.innerHTML = `<div class="w-knapper" style="justify-content:flex-start;margin:4px 0 12px">
        <button class="btn sek liten" id="utalle" ${ledige.length ? '' : 'disabled'}>Legg til alle med lov (${ledige.length})</button>
        ${kanGiLov && utenLov.length ? `<button class="btn sek liten" id="utgilovalle">Gi lov for alle synlige (${utenLov.length})</button>` : ''}
        <span class="smaa" style="align-self:center">${kandidater.length} funnet · klikk på et bilde for å ta det med eller ut</span></div>
      ${kanGiLov && utenLov.length ? `<div class="ut-testmodus">Testmodus: du ser også bilder eleven ikke har krysset av for. Når du gir lov, lagres det at du gjorde det, og eleven ser «Krysset av av læreren».</div>` : ''}
      <div class="ut-rutenett">${kandidater.map(x => `<div class="ut-flis ${med(x.fil) ? 'med' : ''} ${x.tillatt ? '' : 'mangler'}" data-kand="${esc(x.fil)}">
        ${miniatyr(x)}<div class="ut-flistekst">${esc(x.tekst || 'Uten tekst')}</div>
        <div class="ut-flisbunn">${x.tillatt ? (med(x.fil) ? st('✓ Med', 'ok') : st('+ Legg til', 'ny')) : kanGiLov ? `<button class="btn sek liten" data-gilov="${esc(x.fil)}">Gi lov for eleven</button>` : ''}
          <span class="smaa">${esc(maanedTekst(x.dato))}</span></div></div>`).join('')}</div>`;
    $$('[data-kand]').forEach(f => f.onclick = (e) => {
      if (e.target.closest('[data-gilov]')) return;
      const x = kandidater.find(k => k.fil === f.dataset.kand);
      if (!x.tillatt) { toast(kanGiLov ? 'Eleven har ikke gitt lov. Trykk «Gi lov for eleven» først.' : 'Eleven har ikke gitt lov til dette bildet.', true); return; }
      if (med(x.fil)) innhold = innhold.filter(y => y.fil !== x.fil);
      else innhold.push({ fil: x.fil, type: x.type, tekst: x.tekst, fag: '', dato: x.dato, tillatt: true, avLaerer: x.avLaerer });
      merk(); tegnListe(); tegnKandidater();
    });
    const alle = $('#utalle');
    if (alle) alle.onclick = () => { ledige.forEach(x => innhold.push({ fil: x.fil, type: x.type, tekst: x.tekst, fag: '', dato: x.dato, tillatt: true, avLaerer: x.avLaerer })); merk(); tegnListe(); tegnKandidater(); };
    const giLov = async (filer) => {
      const r = await prov(() => post('/admin/samtykke', { filer }));
      if (!r) return;
      kandidater.forEach(x => { if (filer.includes(x.fil)) { x.tillatt = true; x.avLaerer = true; } });
      innhold.forEach(x => { if (filer.includes(x.fil)) { x.tillatt = true; x.avLaerer = true; } });
      toast(`Lov gitt for ${filer.length === 1 ? 'eleven' : filer.length + ' bilder/videoer'}. Det står at læreren krysset av.`);
      tegnListe(); tegnKandidater();
    };
    $$('[data-gilov]').forEach(b => b.onclick = () => giLov([b.dataset.gilov]));
    const gla = $('#utgilovalle');
    if (gla) gla.onclick = async () => {
      if (!await bekreft(`Du krysser av for ${utenLov.length} bilder/videoer på vegne av elevene (testmodus). Elevene kan ta haken bort igjen.`, { ja: 'Gi lov', tittel: 'Gi lov for alle synlige?' })) return;
      giLov(utenLov.map(x => x.fil));
    };
  };
  const hentKandidater = async () => {
    if (!d.klasser.length) { toast('Velg minst én gruppe.', true); return; }
    const q = new URLSearchParams({ klasser: d.klasser.join(','), fra: d.fra || '', til: d.til || '' });
    const r = await prov(() => hent('/utstilling-kandidater?' + q));
    if (!r) return;
    kandidater = r.kandidater; kanGiLov = r.kanGiLov; $('#utkand').dataset.hentet = '1'; tegnKandidater();
  };
  $('#uthent').onclick = hentKandidater;

  const lagre = async (stille = false) => {
    const r = await prov(() => put('/utstillinger/' + id, { tittel: $('#uttittel').value, data: d, innhold: innhold.map(x => ({ fil: x.fil, tekst: x.tekst, fag: x.fag })) }));
    if (r) { endret = false; $('#utlagre').textContent = 'Lagre'; if (!stille) toast('Utstillingen er lagret.'); }
    return !!r;
  };
  $('#utlagre').onclick = () => lagre();
  $('#utvis').onclick = async () => { if (await lagre(true)) visPresentasjon(id); };
  $('#uttilbake').onclick = async () => {
    if (endret && !await bekreft('Du har endringer som ikke er lagret.', { ja: 'Gå uten å lagre', tittel: 'Gå tilbake?', fare: true })) return;
    visUtstillinger();
  };
  tegnListe();
  if (d.klasser.length) hentKandidater();
}

/* ---------- Presentasjonen (fullskjerm) ---------- */
async function visPresentasjon(id) {
  const r = await prov(() => hent(`/utstillinger/${id}/vis`));
  if (!r) return;
  const { data: d, lysbilder } = r;
  if (!lysbilder.length) { toast('Utstillingen har ingen bilder eller videoer som elevene har gitt lov til.', true); return; }
  const bildefiler = lysbilder.filter(x => x.type === 'bilde').map(x => mediaUrl(x.fil));
  const mosaikk = (styrke) => bildefiler.length ? `<div class="ut-mosaikk" style="opacity:${styrke}">${Array.from({ length: 12 }, (_, i) => `<div style="background-image:url('${bildefiler[i % bildefiler.length]}')"></div>`).join('')}</div>` : '';
  const tall = d.forside.tall.map(t => ({ tall: t.auto === 'antall' ? String(lysbilder.length) : t.tall, tekst: t.tekst })).filter(t => t.tall && t.tekst);
  const sider = [
    { type: 'forside' },
    ...lysbilder.map((x, i) => ({ type: x.type, x, nr: i + 1 })),
    { type: 'slutt' }
  ];
  const hjorne = `<div class="ut-hjorne"><div class="l">V</div><div>${esc(d.hjorne.linje1)}<small>${esc(d.hjorne.linje2)}</small></div></div>`;
  const tegnSide = (s) => {
    if (s.type === 'forside') return `${mosaikk(.3)}<div class="ut-skygge" style="height:100%;background:linear-gradient(90deg,rgba(7,8,15,.97) 35%,rgba(7,8,15,.55))"></div>${hjorne}
      <div class="ut-forside">${d.forside.liten ? `<div class="ut-liten">${esc(d.forside.liten)}</div>` : ''}<h1>${esc(d.forside.overskrift)}${d.forside.overskrift2 ? `<br><span>${esc(d.forside.overskrift2)}</span>` : ''}</h1>
      ${d.forside.tekst ? `<p>${esc(d.forside.tekst)}</p>` : ''}${tall.length ? `<div class="ut-tall">${tall.map(t => `<div><b>${esc(t.tall)}</b>${esc(t.tekst)}</div>`).join('')}</div>` : ''}</div>`;
    if (s.type === 'slutt') return `${mosaikk(.18)}<div class="ut-skygge" style="height:100%;background:radial-gradient(ellipse at center,rgba(7,8,15,.92) 30%,rgba(7,8,15,.7))"></div>${hjorne}
      <div class="ut-slutt">${d.slutt.liten ? `<div class="ut-liten">${esc(d.slutt.liten)}</div>` : ''}<h2>${esc(d.slutt.overskrift)}</h2>${d.slutt.tekst ? `<p>${esc(d.slutt.tekst)}</p>` : ''}
      ${d.slutt.lenke ? `<div class="ut-knapp">${esc(d.slutt.lenke)}</div>` : ''}</div>`;
    const x = s.x, url = mediaUrl(x.fil);
    const under = [x.type === 'video' ? 'Video' : '', x.fag, maanedTekst(x.dato)].filter(Boolean).join(' · ');
    const media = x.type === 'video'
      ? `<video class="ut-video" src="${url}" playsinline ${d.lyd ? '' : 'muted'}></video>`
      : `<div class="ut-bg" style="background-image:url('${url}')"></div><div class="ut-bilde" style="background-image:url('${url}')"></div>`;
    return `${media}<div class="ut-skygge"></div>${hjorne}
      <div class="ut-tekst">${x.tekst ? `<div class="t">${esc(x.tekst)}</div>` : ''}${under ? `<div class="u"><span class="merke"></span>${esc(under)}</div>` : ''}</div>
      ${x.type === 'video' ? '<div class="ut-vtid"><div></div></div>' : ''}`;
  };

  const rot = document.createElement('div');
  rot.className = 'ut-pres';
  rot.innerHTML = `<div class="ut-side"></div><div class="ut-teller"><button class="ut-auto" title="Pause eller spill av (P)"></button><span></span><button class="ut-lukk" title="Lukk (Esc)">✕</button></div>
    <button class="ut-pil v" title="Forrige (←)">‹</button><button class="ut-pil h" title="Neste (→)">›</button><div class="ut-fremdrift"><div></div></div>`;
  document.body.appendChild(rot);
  try { await rot.requestFullscreen?.(); } catch {}
  let nr = 0, spiller = true, timer = null, musTimer = null;
  const flate = $('.ut-side', rot);
  const vis = (ny) => {
    clearTimeout(timer);
    nr = (ny + sider.length) % sider.length;
    const s = sider[nr];
    flate.classList.remove('inn'); flate.innerHTML = tegnSide(s);
    requestAnimationFrame(() => flate.classList.add('inn'));
    $('.ut-teller span', rot).textContent = s.nr ? `${s.nr} / ${lysbilder.length}` : '';
    $('.ut-fremdrift div', rot).style.width = `${(nr / (sider.length - 1)) * 100}%`;
    $('.ut-auto', rot).textContent = spiller ? '❚❚ Spiller av' : '▶ Pause';
    // forhåndslast neste bilde
    const neste = sider[(nr + 1) % sider.length];
    if (neste.x?.type === 'bilde') { const im = new Image(); im.src = mediaUrl(neste.x.fil); }
    const video = $('.ut-video', flate);
    if (video) {
      video.onended = () => { if (spiller) videre(); };
      video.ontimeupdate = () => { const b = $('.ut-vtid div', flate); if (b && video.duration) b.style.width = `${(video.currentTime / video.duration) * 100}%`; };
      video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
    } else planlegg();
  };
  const planlegg = () => { clearTimeout(timer); if (spiller) timer = setTimeout(videre, (sider[nr].type === 'forside' || sider[nr].type === 'slutt' ? 1.5 : 1) * d.sekunder * 1000); };
  const videre = () => { if (nr === sider.length - 1 && !d.gjenta) { spiller = false; $('.ut-auto', rot).textContent = '▶ Pause'; return; } vis(nr + 1); };
  const lukk = () => {
    clearTimeout(timer); clearTimeout(musTimer);
    document.removeEventListener('keydown', tast); document.removeEventListener('fullscreenchange', fsEndret);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    rot.remove();
  };
  const fsEndret = () => { if (!document.fullscreenElement && document.body.contains(rot)) lukk(); };
  const veksle = () => { spiller = !spiller; $('.ut-auto', rot).textContent = spiller ? '❚❚ Spiller av' : '▶ Pause'; const v = $('.ut-video', flate); if (v) spiller ? v.play() : v.pause(); else planlegg(); };
  const tast = (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); vis(nr + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); vis(nr - 1); }
    else if (e.key === 'Escape') lukk();
    else if (e.key === 'p' || e.key === 'P') veksle();
    else if (e.key === 'Home') vis(0);
  };
  document.addEventListener('keydown', tast);
  document.addEventListener('fullscreenchange', fsEndret);
  $('.ut-lukk', rot).onclick = lukk;
  $('.ut-auto', rot).onclick = veksle;
  $('.ut-pil.v', rot).onclick = () => vis(nr - 1);
  $('.ut-pil.h', rot).onclick = () => vis(nr + 1);
  // sveip på nettbrett
  let x0 = null;
  rot.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  rot.addEventListener('touchend', e => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) vis(nr + (dx < 0 ? 1 : -1)); x0 = null; });
  // skjul knapper og musepeker når musa står i ro
  rot.addEventListener('mousemove', () => { rot.classList.add('mus'); clearTimeout(musTimer); musTimer = setTimeout(() => rot.classList.remove('mus'), 2500); });
  vis(0);
}

/* ---------- Admin → Innstillinger ---------- */
async function visInnstillinger() {
  const r = await prov(() => hent('/admin/innstillinger'));
  if (!r) return;
  $('#innhold').innerHTML = sidehode('Innstillinger', 'Innstillinger som gjelder hele VEKTRA. Bare administratoren ser denne siden.') + `<div class="grid">` +
    kort('Testmodus for utstilling', `<label class="w-lov" style="font-size:14px;color:var(--text)"><input type="checkbox" id="testmodus" ${r.testmodusSamtykke ? 'checked' : ''}>
      <span><b>Administrator kan gi lov for elever</b></span></label>
      <p class="smaa" style="line-height:1.6;margin:10px 0 0">Når dette er på, ser du også bilder og videoer elevene ikke har krysset av for, og du kan gi lov på deres vegne. Det lagres at du gjorde det, og eleven ser «Krysset av av læreren» og kan ta haken bort.</p>
      <p class="smaa" style="line-height:1.6;margin:8px 0 0;color:var(--orange)">Slå dette av før VEKTRA tas i bruk med ekte elever. Da gjelder bare elevens eget valg.</p>`, 's8') + `</div>`;
  $('#testmodus').onchange = async (e) => {
    const s = await prov(() => api('PUT', '/admin/innstillinger', { testmodusSamtykke: e.target.checked }));
    if (s) toast(s.testmodusSamtykke ? 'Testmodus er på.' : 'Testmodus er av. Bare elevens eget valg gjelder.'); else e.target.checked = !e.target.checked;
  };
}

/* ---------- Admin → Server: lagring og sikkerhetskopier ---------- */
const storrelse = (b) => { if (!b) return '0 MB'; const gb = b / 1e9; return gb >= 1 ? `${tall(Math.round(gb * 10) / 10)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`; };
const tallTekst = (n) => Number(n || 0).toLocaleString('nb-NO');
function stolpe(disk) {
  const brukt = 1 - disk.ledig / disk.total, pst = Math.round(brukt * 100);
  const farge = disk.ledig / disk.total < 0.1 ? 'var(--pink)' : disk.ledig / disk.total < 0.2 ? 'var(--orange)' : 'var(--green)';
  return `<div class="sv-stolpe"><div style="width:${Math.max(2, pst)}%;background:${farge};box-shadow:0 0 12px ${farge}"></div></div>
    <div class="sv-tall"><span><b>${storrelse(disk.ledig)}</b> ledig</span><span class="smaa">${storrelse(disk.total - disk.ledig)} brukt av ${storrelse(disk.total)} · ${pst} %</span></div>`;
}
const kopiLinje = (navn, k, tom) => `<tr><td>${esc(navn)}</td><td>${!k ? st(tom || 'Ikke tatt ennå', 'gul') : k.status === 'ok' ? st('OK', 'ok') : k.status === 'mangler' ? st('Disk mangler', 'hoy') : st('Feilet', 'hoy')}</td>
  <td>${k ? esc(tidTekst(k.tid)) : '–'}</td><td class="smaa">${k ? esc(k.melding) : ''}</td></tr>`;
async function visServer() {
  const r = await prov(() => hent('/admin/server'));
  if (!r) return;
  const v = r.vektra;
  $('#innhold').innerHTML = sidehode('Server', 'Lagringsplass og sikkerhetskopier på VEKTRA-serveren. Sikkerhetskopi tas hver natt kl. 02 – på serverdisken og på USB-disken.',
    `<button class="btn sek" id="svnytt">Oppdater</button>`) + `<div class="grid">` +
    (r.varsler.length ? `<div class="kort s12" style="--kc:var(--pink)"><div style="font-weight:700;margin-bottom:10px">Trenger oppmerksomhet</div>
      ${r.varsler.map(x => `<div class="sv-varsel">${st(x.niva === 'hoy' ? 'Viktig' : 'Obs', x.niva)} ${esc(x.tekst)}</div>`).join('')}</div>` : '') +
    kort('Serverdisken', r.disk ? stolpe(r.disk) : '<div class="tom">Fant ikke disken.</div>', 's6') +
    kort('USB-disk for sikkerhetskopi', r.usb.montert && r.usb.total ? stolpe(r.usb) : `<div style="margin-bottom:10px">${st('Ikke koblet til', 'hoy')}</div>
      <div class="smaa" style="line-height:1.6">Koble USB-disken til serveren. Første gang gjør du den klar med kommandoen under (over SSH). Står disken i og er satt opp, kobles den til av seg selv.</div>
      <pre class="sv-kode">sudo vektra-usb</pre>`, 's6') +
    kort('Dette bruker VEKTRA', `<table><tbody>
      <tr><td>Videoer</td><td><b>${tallTekst(v.videoer.antall)}</b></td><td><b>${storrelse(v.videoer.bytes)}</b></td></tr>
      <tr><td>Bilder</td><td><b>${tallTekst(v.bilder.antall)}</b></td><td><b>${storrelse(v.bilder.bytes)}</b></td></tr>
      <tr><td>Database (kontoer, logger, tekst)</td><td></td><td><b>${storrelse(v.database)}</b></td></tr>
      <tr><td>Nattlige databasekopier i VEKTRA</td><td></td><td><b>${storrelse(v.nattkopier)}</b></td></tr></tbody></table>`, 's6') +
    kort('Plass igjen til omtrent', r.anslag ? `<div class="sv-anslag"><div><b>${tallTekst(r.anslag.videoer)}</b>videoer</div><div><b>${tallTekst(r.anslag.bilder)}</b>bilder</div></div>
      <div class="smaa" style="margin-top:10px;line-height:1.5">${r.anslag.maltVideo ? `Regnet ut fra snittet av videoene som er lastet opp (${storrelse(r.anslag.snittVideo)} per video).` : 'Anslått med 200 MB per video og 4 MB per bilde, til elevene har lastet opp noe.'}</div>` : '', 's6') +
    kort('Sikkerhetskopier', `<div class="w-tabell"><table><thead><tr><th>Hvor</th><th>Status</th><th>Sist tatt</th><th></th></tr></thead><tbody>
      ${kopiLinje('Serverdisken (7 dager)', r.kopi.lokal, 'Tas i natt kl. 02')}${kopiLinje('USB-disken (90 dager)', r.kopi.usb, r.usb.montert ? 'Tas i natt kl. 02' : 'Disk mangler')}
      ${kopiLinje('Database før oppdatering', r.kopi.oppdatering, 'Tas ved neste oppdatering')}</tbody></table></div>
      <div class="smaa" style="margin-top:10px;line-height:1.6">Hver kopi inneholder databasen og alle bilder og videoer. Filer som ikke er endret, deles mellom kopiene, så de tar lite ekstra plass. Vil du ta en kopi med en gang, kjører du <code>sudo vektra-kopi</code> på serveren.</div>`, 's12') +
    `</div>`;
  $('#svnytt').onclick = () => visServer();
}
