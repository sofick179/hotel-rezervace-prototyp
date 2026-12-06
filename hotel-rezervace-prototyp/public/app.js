'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (iso) => iso ? iso.split('-').reverse().join('. ') : '';
const dt = (iso) => iso ? new Date(iso).toLocaleString('cs-CZ') : '';
let CFG = null, KAT = [], DNES = '', KONTAKT = {};
let ROLE = sessionStorage.getItem('role') === 'HOTEL' ? 'HOTEL' : 'HOST';

async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Role': ROLE }, body: body ? JSON.stringify(body) : undefined });
  let data = {}; try { data = await r.json(); } catch { /* prázdná odpověď */ }
  return { ok: r.ok, status: r.status, data };
}
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const stav = (s) => `<span class="stav ${esc(s)}">${esc(s)}</span>`;
const katNazev = (id) => (KAT.find((k) => k.id === id) || {}).nazev || id;
const kroky = (k) => `<ul class="kroky">${(k || []).map((x) => `<li><b>${esc(x.kod)}</b> ${esc(x.text)}</li>`).join('')}</ul>`;

// ---------------------------------------------------------------- režimy a záložky
const TABS = {
  HOST: [['nova', 'Nová rezervace'], ['zmena', 'Změnit nebo zrušit rezervaci'], ['kontakt', 'Kontakty hotelu']],
  HOTEL: [['nova', 'Nová rezervace (recepce)'], ['fronta', 'Fronta oddělení'], ['rezervace', 'Rezervace'], ['emaily', 'E-maily'], ['pokoje', 'Pokoje'], ['sprava', 'Pravidla a demo']],
};
function nastavRezim(role) {
  ROLE = role; sessionStorage.setItem('role', role);
  document.body.classList.toggle('hotel', role === 'HOTEL');
  document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('active', b.dataset.role === role));
  $('#tabs').innerHTML = TABS[role].map(([id, nazev]) => `<button data-tab="${id}">${nazev}${id === 'fronta' ? ' <span id="badge" class="badge" hidden></span>' : ''}</button>`).join('');
  $('#tabs').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => zobraz(b.dataset.tab)));
  $('#vysledek-nova').innerHTML = ''; $('#vysledek-zmena').innerHTML = ''; $('#form-zmena').hidden = true;
  formNova(); if (role === 'HOTEL') stahniBadge();
  zobraz('nova');
}
document.querySelectorAll('#mode button').forEach((b) => b.addEventListener('click', () => nastavRezim(b.dataset.role)));
function zobraz(id) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === id));
  if (id === 'fronta') nactiFrontu();
  if (id === 'rezervace') nactiRezervace();
  if (id === 'emaily') nactiEmaily();
  if (id === 'pokoje') nactiPokoje();
  if (id === 'sprava') nactiCfg();
  if (id === 'kontakt') zobrazKontakt();
}

// ---------------------------------------------------------------- pomocné prvky formuláře
const err = (name) => `<div class="err" data-for="${name}"></div>`;
const inp = (name, label, type = 'text', val = '', extra = '') => `<label>${label}<input name="${name}" type="${type}" value="${esc(val)}" ${extra}>${err(name)}</label>`;
const num = (name, label, val, min, max) => inp(name, label, 'number', val, `min="${min}" max="${max}" step="1" inputmode="numeric" data-int="1"`);
const sel = (name, label, opts, val) => `<label>${label}<select name="${name}">${opts.map(([v, t]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${err(name)}</label>`;
const chk = (name, label) => `<label><input type="checkbox" name="${name}"> ${label}</label>`;
function zobrazChyby(form, pole) {
  form.querySelectorAll('.err[data-for]').forEach((e) => { e.textContent = ''; });
  Object.entries(pole || {}).forEach(([k, v]) => { const e = form.querySelector(`.err[data-for="${k}"]`); if (e) e.textContent = v; });
}
// čísla v polích pro počty nelze zadat záporná ani desetinná (znaky - + e , .)
document.addEventListener('keydown', (e) => { if (e.target.matches && e.target.matches('input[data-int]') && ['-', '+', 'e', 'E', ',', '.'].includes(e.key)) e.preventDefault(); });
document.addEventListener('paste', (e) => { if (e.target.matches && e.target.matches('input[data-int]') && /[^0-9]/.test((e.clipboardData.getData('text') || ''))) e.preventDefault(); });
const kategorieOpts = () => KAT.map((k) => [k.id, `${k.nazev} (max. ${k.kapacita} os. v pokoji)`]);

// ---------------------------------------------------------------- nová rezervace
function formNova() {
  const f = $('#form-nova');
  if (ROLE === 'HOST') {
    $('#nova-nadpis').textContent = 'Rezervace pokoje';
    $('#nova-hint').textContent = 'Vyplňte termín, počet osob a pokojů a své kontaktní údaje. Potvrzení vám pošleme e-mailem.';
    f.className = '';
    f.innerHTML = `<div class="row">${inp('prijezd', 'Příjezd', 'date', addDays(DNES, 7), `min="${DNES}"`)}${inp('odjezd', 'Odjezd', 'date', addDays(DNES, 9), `min="${addDays(DNES, 1)}"`)}</div>
      <div class="row">${num('pocet_osob', 'Počet osob', 2, 1, 100)}${num('pocet_pokoju', 'Počet pokojů', 1, 1, 30)}</div>
      ${sel('kategorie_id', 'Kategorie pokoje', kategorieOpts(), 'STD')}
      <div class="row">${inp('host.jmeno', 'Jméno')}${inp('host.prijmeni', 'Příjmení')}</div>
      ${inp('host.email', 'E-mail', 'email')}${inp('host.telefon', 'Telefon', 'tel')}
      <label>Poznámka k rezervaci (nepovinné)<textarea name="poznamka_hosta" maxlength="500"></textarea>${err('poznamka_hosta')}</label>
      <button class="primary">Odeslat žádost</button>`;
  } else {
    $('#nova-nadpis').textContent = 'Nová rezervace (recepce)';
    $('#nova-hint').textContent = 'Plná evidence hosta: osobní údaje, doklady, vízum a podrobnosti pobytu. Kanál je RECEPCE (telefon, osobně).';
    f.className = 'wide';
    f.innerHTML = `<fieldset><legend>Pobyt</legend>
        <div class="row">${inp('prijezd', 'Příjezd', 'date', addDays(DNES, 7), `min="${DNES}"`)}${inp('odjezd', 'Odjezd', 'date', addDays(DNES, 9), `min="${addDays(DNES, 1)}"`)}${inp('cas_prijezdu', 'Předpokládaný čas příjezdu', 'time')}</div>
        <div class="row">${num('pocet_osob', 'Počet osob', 2, 1, 100)}${num('pocet_pokoju', 'Počet pokojů', 1, 1, 30)}${sel('kategorie_id', 'Kategorie pokoje', kategorieOpts(), 'STD')}</div>
        <div class="row">${sel('stravovani', 'Stravování', [['BEZ', 'Bez stravy'], ['SNIDANE', 'Snídaně'], ['POLOPENZE', 'Polopenze']], 'BEZ')}${inp('pozadovana_sleva', 'Požadovaná sleva % (jen u skupin)', 'number', '', 'min="0" max="100" step="1" data-int="1"')}</div>
        <div class="checks">${chk('parkovani', 'Parkování')}${chk('postylka', 'Dětská postýlka')}${chk('bezbarierovy', 'Bezbariérový pokoj')}</div></fieldset>
      <fieldset><legend>Host – kontakt</legend>
        <div class="row">${inp('host.jmeno', 'Jméno')}${inp('host.prijmeni', 'Příjmení')}</div>
        <div class="row">${inp('host.email', 'E-mail', 'email')}${inp('host.telefon', 'Telefon', 'tel')}</div></fieldset>
      <fieldset><legend>Osobní údaje a doklady</legend>
        <div class="row">${inp('host.datum_narozeni', 'Datum narození', 'date')}${inp('host.misto_narozeni', 'Místo narození')}${inp('host.statni_obcanstvi', 'Státní občanství')}</div>
        <div class="row">${sel('host.doklad_typ', 'Typ dokladu', [['', '–'], ['PAS', 'Cestovní pas'], ['OP', 'Občanský průkaz']], '')}${inp('host.doklad_cislo', 'Číslo dokladu')}</div></fieldset>
      <fieldset><legend>Adresa trvalého bydliště</legend>
        ${inp('host.ulice', 'Ulice a číslo')}<div class="row">${inp('host.mesto', 'Město')}${inp('host.psc', 'PSČ')}${inp('host.zeme', 'Země')}</div></fieldset>
      <fieldset><legend>Vízum</legend>
        <div class="checks">${chk('host.viza_vyzadovana', 'Host potřebuje vízum')}</div>
        <div class="row" id="viza-pole" hidden>${inp('host.viza_cislo', 'Číslo víza')}${inp('host.viza_platnost', 'Platnost víza do', 'date')}</div></fieldset>
      <fieldset><legend>Poznámky</legend>
        <label>Poznámka hosta<textarea name="poznamka_hosta" maxlength="500"></textarea>${err('poznamka_hosta')}</label>
        <label>Interní poznámka (host ji nevidí)<textarea name="interni_poznamka" maxlength="1000"></textarea>${err('interni_poznamka')}</label></fieldset>
      <button class="primary">Odeslat žádost</button>`;
    const v = f.querySelector('[name="host.viza_vyzadovana"]');
    v.addEventListener('change', () => { $('#viza-pole').hidden = !v.checked; });
  }
}
function sestavTelo(fd) {
  const t = {}; const host = {};
  for (const [k, v] of fd.entries()) { if (k.startsWith('host.')) host[k.slice(5)] = v; else t[k] = v; }
  const f = $('#form-nova');
  ['parkovani', 'postylka', 'bezbarierovy'].forEach((n) => { if (f.querySelector(`[name=${n}]`)) t[n] = fd.has(n); });
  if (f.querySelector('[name="host.viza_vyzadovana"]')) host.viza_vyzadovana = fd.has('host.viza_vyzadovana');
  t.host = host; return t;
}
$('#form-nova').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await api('/api/reservations', 'POST', sestavTelo(new FormData(e.target)));
  if (!r.ok) {
    zobrazChyby(e.target, r.data.pole || {});
    $('#vysledek-nova').innerHTML = `<div class="card"><b>Žádost nebyla odeslána.</b><br>${esc(r.data.chyba)} Opravte prosím označená pole.</div>`; return;
  }
  zobrazChyby(e.target, {}); formNova(); if (ROLE === 'HOTEL') stahniBadge();
  $('#vysledek-nova').innerHTML = ROLE === 'HOTEL' ? await vysledekHotel(r.data) : vysledekHost(r.data);
});
function vysledekHost(r) {
  const alt = (r.alternativy || []).map((a) => `<li>${a.typ === 'TERMIN' ? `jiný termín ${fmt(a.prijezd)} – ${fmt(a.odjezd)}` : `jiná kategorie pokoje: ${esc(a.nazev)}`}</li>`).join('');
  return `<div class="card"><h3>Rezervace ${esc(r.cislo)} ${stav(r.stav)}</h3><p>${esc(r.stav_text)}</p>
    <p>Termín: <b>${fmt(r.prijezd)} – ${fmt(r.odjezd)}</b><br>Počet pokojů: ${r.pocet_pokoju} (${esc(katNazev(r.kategorie_id))}) · počet osob: ${r.pocet_osob}</p>
    ${alt ? `<p>Můžeme nabídnout:</p><ul>${alt}</ul>` : ''}<p class="hint">Zprávu posíláme na ${esc(r.email)}. Číslo rezervace si uschovejte pro případnou změnu nebo zrušení.</p></div>`;
}
async function vysledekHotel(r) {
  const zpravy = (await api('/api/messages')).data.filter((z) => z.rezervace === r.cislo);
  const alt = (r.alternativy || []).map((a) => a.typ === 'TERMIN' ? `jiný termín ${fmt(a.prijezd)} – ${fmt(a.odjezd)}` : `jiná kategorie: ${a.nazev}`);
  const info = { POTVRZENA: 'Rezervace byla potvrzena automaticky.', NEDOSTUPNA: 'V požadovaném termínu nejsou volné pokoje.',
    CEKA_NA_POSOUZENI: `Žádost čeká na posouzení rezervačním oddělením (${esc(r.duvod_vyjimky)}). Pokoje jsou zablokovány.` }[r.stav] || '';
  return `<div class="card"><h3>Rezervace ${esc(r.cislo)} ${stav(r.stav)}</h3><p>${info}</p>
    <p>Typ: <b>${r.typ === 'SKUPINA' ? 'skupinová' : 'standardní'}</b> · ${fmt(r.prijezd)} – ${fmt(r.odjezd)} · pokojů ${r.pocet_pokoju} (${esc(katNazev(r.kategorie_id))})
    ${r.pokoje.length ? `<br>Pokoje: <b>${r.pokoje.join(', ')}</b>` : ''}${r.sleva_procent ? `<br>Sleva: <b>${r.sleva_procent} %</b>` : ''}</p>
    ${alt.length ? `<p>Alternativy: ${esc(alt.join('; '))}</p>` : ''}
    <h3>Průběh procesu (kroky modelu TO-BE)</h3>${kroky(r.kroky)}
    ${zpravy.length ? `<h3>Odeslaný e-mail</h3>${zpravy.map((z) => `<b>${esc(z.predmet)}</b> (${esc(z.stav)})<pre>${esc(z.text)}</pre>`).join('')}` : ''}</div>`;
}

// ---------------------------------------------------------------- změna / zrušení (host)
let nalezena = null;
$('#form-lookup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await api('/api/lookup', 'POST', Object.fromEntries(new FormData(e.target)));
  $('#err-lookup').textContent = r.ok ? '' : r.data.chyba;
  if (!r.ok) { $('#form-zmena').hidden = true; nalezena = null; return; }
  nalezena = r.data; formZmena();
});
function formZmena() {
  const r = nalezena, f = $('#form-zmena'); f.hidden = false;
  f.innerHTML = `<h3>${esc(r.cislo)} ${stav(r.stav)}</h3>
    <p>${fmt(r.prijezd)} – ${fmt(r.odjezd)}, počet pokojů ${r.pocet_pokoju}</p>
    ${r.lze_menit ? `<label>Co chcete udělat<select name="typ"><option value="ZRUSENI">Zrušit rezervaci</option><option value="ZMENA">Změnit rezervaci</option></select></label>
    <div id="pole-zmena" hidden>
      <div class="row">${inp('novy_prijezd', 'Nový příjezd', 'date', '', `min="${DNES}"`)}${inp('novy_odjezd', 'Nový odjezd', 'date', '', `min="${addDays(DNES, 1)}"`)}</div>
      ${num('novy_pocet_pokoju', 'Nový počet pokojů', '', 1, 30)}${err('_')}
    </div><button class="primary">Odeslat žádost</button>` : '<p class="err">Tuto rezervaci již nelze změnit online. Kontaktujte prosím hotel.</p>'}`;
  const s = f.querySelector('[name=typ]');
  if (s) { const z = () => { $('#pole-zmena').hidden = s.value !== 'ZMENA'; }; s.addEventListener('change', z); z(); }
}
$('#form-zmena').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  const lk = Object.fromEntries(new FormData($('#form-lookup')));
  const r = await api('/api/change-requests', 'POST', { cislo: lk.cislo, email: lk.email, typ: fd.typ, novy_prijezd: fd.novy_prijezd, novy_odjezd: fd.novy_odjezd, novy_pocet_pokoju: fd.novy_pocet_pokoju });
  if (!r.ok) { zobrazChyby(e.target, r.data.pole || {}); $('#vysledek-zmena').innerHTML = `<div class="card"><b>${esc(r.data.chyba)}</b></div>`; return; }
  const z = r.data.zadost, rez = r.data.rezervace; nalezena = rez; formZmena();
  $('#vysledek-zmena').innerHTML = `<div class="card"><h3>${z.auto ? 'Žádost byla vyřízena' : 'Žádost jsme přijali'}</h3>
    <p>Rezervace ${esc(rez.cislo)} ${stav(rez.stav)}</p>
    <p>${z.auto ? 'Potvrzení jsme vám poslali e-mailem.' : 'Vaši žádost posoudí naše rezervační oddělení. O výsledku vás budeme informovat e-mailem.'}</p></div>`;
});

// ---------------------------------------------------------------- kontakty (host)
function zobrazKontakt() {
  const k = KONTAKT;
  $('#kontakt-obsah').innerHTML = `<div class="card kontakt"><h3>${esc(k.nazev)}</h3><p>${esc(k.adresa)}</p><p>Telefon: <b>${esc(k.telefon)}</b><br>E-mail: <b>${esc(k.email)}</b></p>
    <p>${esc(k.recepce)}<br>${esc(k.prijezd)}<br>${esc(k.odjezd)}</p></div>`;
}

// ---------------------------------------------------------------- fronta oddělení (hotel)
async function stahniBadge() {
  if (ROLE !== 'HOTEL') return;
  const r = await api('/api/exceptions?stav=OTEVRENA'); if (!r.ok) return;
  const b = $('#badge'); if (!b) return; b.hidden = !r.data.length; b.textContent = r.data.length;
}
async function nactiFrontu() {
  const vse = $('#vyrizene').checked;
  const v = (await api('/api/exceptions' + (vse ? '' : '?stav=OTEVRENA'))).data;
  stahniBadge();
  if (!v.length) { $('#seznam-fronta').innerHTML = '<p class="hint">Fronta je prázdná.</p>'; return; }
  $('#seznam-fronta').innerHTML = v.map((x) => {
    const r = x.rezervace, host = r.host, skup = x.typ === 'SKUPINA';
    return `<div class="card ${x.eskalovano ? 'esk' : ''}" data-id="${x.id}">
      <b>${skup ? 'Skupinová rezervace' : 'Žádost o změnu / zrušení'} ${esc(r.cislo)}</b> ${stav(x.stav === 'OTEVRENA' ? r.stav : x.rozhodnuti)}
      ${x.eskalovano ? '<span class="badge">ESKALOVÁNO</span>' : ''}
      <p>Důvod výjimky: <b>${esc(x.duvod)}</b><br>Čeká ${x.vek_min} min · ${esc(host.jmeno)} ${esc(host.prijmeni)} (${esc(host.email)})</p>
      <p>${fmt(r.prijezd)} – ${fmt(r.odjezd)}, pokojů ${r.pocet_pokoju} (${esc(katNazev(r.kategorie_id))}), pokoje ${r.pokoje.length ? r.pokoje.join(', ') : 'navrženo viz proces'}
      ${skup ? `<br>Navržená sleva: <b>${r.sleva_procent} %</b>${r.pozadovana_sleva !== null ? ` (recepce zadala přání ${r.pozadovana_sleva} %)` : ''}${r.blokace_do ? `<br>Blokace do: ${dt(r.blokace_do)}` : '<br><span class="err">Blokace vypršela – při schválení se pokusí znovu zablokovat.</span>'}` :
      `<br>Požadavek: ${x.zadost.typ === 'ZRUSENI' ? 'zrušení' : `změna ${x.zadost.novy_prijezd ? `termínu na ${fmt(x.zadost.novy_prijezd)} – ${fmt(x.zadost.novy_odjezd)}` : ''} ${x.zadost.novy_pocet_pokoju ? `počtu pokojů na ${x.zadost.novy_pocet_pokoju}` : ''}`}`}</p>
      ${x.stav === 'OTEVRENA' ? `<div class="row">${skup ? '<label>Upravit slevu % (nepovinné)<input name="sleva" type="number" min="0" max="100" step="1" data-int="1"></label>' : ''}<label>Poznámka / důvod zamítnutí<input name="poznamka"></label></div>
      <button class="primary" data-r="SCHVALENO">Schválit</button> <button class="danger" data-r="ZAMITNUTO">Zamítnout</button><div class="err"></div>` :
      `<p>Vyřízeno ${dt(x.vyreseno)}: <b>${esc(x.rozhodnuti)}</b>${x.poznamka ? ' – ' + esc(x.poznamka) : ''}</p>`}
      <details><summary>Průběh procesu</summary>${kroky(r.kroky)}</details></div>`;
  }).join('');
}
$('#vyrizene').addEventListener('change', nactiFrontu);
$('#seznam-fronta').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  const card = b.closest('.card');
  const body = { rozhodnuti: b.dataset.r, poznamka: card.querySelector('[name=poznamka]').value };
  const s = card.querySelector('[name=sleva]'); if (s && s.value !== '') body.sleva_procent = s.value;
  const r = await api(`/api/exceptions/${card.dataset.id}/decision`, 'PUT', body);
  if (!r.ok) { card.querySelector('.err').textContent = r.data.chyba + (r.data.pole ? ' ' + Object.values(r.data.pole).join(' ') : ''); return; }
  nactiFrontu();
});

// ---------------------------------------------------------------- rezervace, e-maily, pokoje (hotel)
const radek = (k, v) => (v === undefined || v === null || v === '' || v === false) ? '' : `<tr><th>${k}</th><td>${esc(v === true ? 'ano' : v)}</td></tr>`;
async function nactiRezervace() {
  const q = encodeURIComponent($('#hledat').value);
  const v = (await api('/api/reservations?q=' + q)).data;
  $('#seznam-rez').innerHTML = v.length ? `<table><tr><th>Číslo</th><th>Stav</th><th>Host</th><th>Termín</th><th>Pokojů</th><th>Typ</th><th>Kanál</th></tr>${v.map((r) =>
    `<tr class="click" data-c="${esc(r.cislo)}"><td>${esc(r.cislo)}</td><td>${stav(r.stav)}</td><td>${esc(r.host.prijmeni)} ${esc(r.host.jmeno)}</td><td>${fmt(r.prijezd)} – ${fmt(r.odjezd)}</td><td>${r.pocet_pokoju}</td><td>${esc(r.typ)}</td><td>${esc(r.kanal)}</td></tr>`).join('')}</table>` : '<p class="hint">Žádné rezervace.</p>';
}
$('#hledat').addEventListener('input', nactiRezervace);
$('#seznam-rez').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-c]'); if (!tr) return;
  const r = (await api('/api/reservations/' + encodeURIComponent(tr.dataset.c))).data;
  const a = (await api('/api/audit?rezervace=' + encodeURIComponent(r.cislo))).data.reverse();
  const h = r.host;
  $('#detail-rez').innerHTML = `<div class="card"><h3>${esc(r.cislo)} ${stav(r.stav)}</h3>
    <div class="cols"><div><h3>Host</h3><table>${radek('Jméno', h.jmeno + ' ' + h.prijmeni)}${radek('E-mail', h.email)}${radek('Telefon', h.telefon)}${radek('Datum narození', fmt(h.datum_narozeni))}${radek('Místo narození', h.misto_narozeni)}
      ${radek('Státní občanství', h.statni_obcanstvi)}${radek('Doklad', h.doklad_cislo ? (h.doklad_typ === 'PAS' ? 'pas ' : 'OP ') + h.doklad_cislo : '')}${radek('Adresa', [h.ulice, h.psc, h.mesto, h.zeme].filter(Boolean).join(', '))}
      ${radek('Vízum', h.viza_cislo ? h.viza_cislo + ' do ' + fmt(h.viza_platnost) : (h.viza_vyzadovana ? 'vyžadováno' : ''))}</table></div>
    <div><h3>Pobyt</h3><table>${radek('Termín', fmt(r.prijezd) + ' – ' + fmt(r.odjezd))}${radek('Pokoje', r.pokoje.join(', '))}${radek('Sleva', r.sleva_procent ? r.sleva_procent + ' %' : '')}${radek('Stravování', r.stravovani)}
      ${radek('Čas příjezdu', r.cas_prijezdu)}${radek('Parkování', r.parkovani)}${radek('Dětská postýlka', r.postylka)}${radek('Bezbariérový', r.bezbarierovy)}${radek('Poznámka hosta', r.poznamka_hosta)}${radek('Interní poznámka', r.interni_poznamka)}</table></div></div>
    <h3>Kroky procesu</h3>${kroky(r.kroky)}<h3>Audit</h3>
    <table><tr><th>Čas</th><th>Původce</th><th>Událost</th><th>Stav</th></tr>${a.map((x) => `<tr><td>${dt(x.cas)}</td><td>${esc(x.puvodce)}</td><td>${esc(x.udalost)}</td><td>${esc(x.stary_stav || '')} ${x.novy_stav ? '→ ' + esc(x.novy_stav) : ''}</td></tr>`).join('')}</table></div>`;
});
async function nactiEmaily() {
  const v = (await api('/api/messages')).data;
  $('#seznam-emaily').innerHTML = v.length ? v.map((z) => `<div class="card"><b>${esc(z.predmet)}</b> → ${esc(z.prijemce)} · ${esc(z.stav)} (pokusů ${z.pokusy}) · ${dt(z.cas)}<pre>${esc(z.text)}</pre></div>`).join('') : '<p class="hint">Zatím žádné e-maily.</p>';
}
async function nactiPokoje() {
  const v = (await api('/api/rooms')).data;
  $('#seznam-pokoje').innerHTML = `<div class="grid">${v.map((r) => `<div class="room ${r.obsazeni.length ? 'obs' : ''}"><b>${r.cislo}</b> · ${esc(katNazev(r.kategorie_id))}<br>${r.obsazeni.length ? r.obsazeni.map((o) => `${esc(o.rezervace)}<br>${fmt(o.od)}–${fmt(o.do)} (${o.stav === 'AKTIVNI' ? 'blokace' : 'přiděleno'})`).join('<br>') : 'volný'}</div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- pravidla a demo (hotel)
async function nactiCfg() {
  const c = (await api('/api/config')).data; CFG = c.config; $('#cas').textContent = dt(c.cas);
  const n = (k, l) => `<label>${l}<input name="${k}" type="number" min="0" value="${CFG[k]}"></label>`;
  $('#form-cfg').innerHTML = `<h3>Pravidla (konfigurace)</h3>${n('hranice_skupiny', 'Skupina od (pokojů)')}${n('hranice_rucni', 'Ruční posouzení nad (pokojů)')}${n('blokace_min', 'Doba blokace pokojů (min)')}
    ${n('zmena_dny', 'Lhůta pro automatickou změnu / zrušení (dny)')}${n('eskalace_min', 'Eskalace výjimky po (min)')}${n('max_sleva_oddeleni', 'Nejvyšší sleva oddělení (%)')}
    <label class="inline"><input type="checkbox" name="simulovat_vypadek_emailu" ${CFG.simulovat_vypadek_emailu ? 'checked' : ''}> simulovat výpadek e-mailu</label><br>
    <p class="hint">Slevy: ${CFG.slevy.map((s) => `${s.od}${s.do ? '–' + s.do : '+'} pokojů ${s.procent} %`).join(', ')}</p><button class="primary">Uložit</button><div class="err" id="err-cfg"></div>`;
}
$('#form-cfg').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target); const body = Object.fromEntries(fd); body.simulovat_vypadek_emailu = fd.has('simulovat_vypadek_emailu');
  const r = await api('/api/config', 'PUT', body); $('#err-cfg').textContent = r.ok ? 'Uloženo.' : r.data.chyba;
});
document.querySelectorAll('[data-adv]').forEach((b) => b.addEventListener('click', async () => { await api('/api/admin/advance', 'POST', { minuty: b.dataset.adv }); nactiCfg(); stahniBadge(); }));
$('#reset').addEventListener('click', async () => { if (confirm('Opravdu smazat všechna data?')) { await api('/api/admin/reset', 'POST'); location.reload(); } });

// ---------------------------------------------------------------- start
(async () => {
  const c = (await api('/api/config')).data; KAT = c.kategorie; DNES = c.dnes; KONTAKT = c.kontakt;
  nastavRezim(ROLE);
})();
