'use strict';
// Automatické kroky TO-BE procesu (Service Task / Business Rule / Send Task).
// Označení SRV-xx odpovídá analytickému zadání (Ú5), S1..C5 prvkům modelu TO-BE (Ú4).

const { state, KATEGORIE, now, today, addDays, daysBetween, overlap, audit, setStav, HttpError } = require('./state');

const kat = (id) => KATEGORIE.find((k) => k.id === id);
const jeDatum = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

// ---------------------------------------------------------------- pomocné: dostupnost
function aktivniBlokace(h) {
  return h.stav === 'PRIDELENA' || (h.stav === 'AKTIVNI' && new Date(h.vyprsi_v) > now());
}
function jeVolny(room, od, do_, vyjma) {
  return !state.holds.some((h) => h.pokoj === room.cislo && h.rezervace !== vyjma && aktivniBlokace(h) && overlap(h.od, h.do, od, do_));
}
// Najde n pokojů dané kategorie; preferuje souvislý úsek na jednom patře (sousedící pokoje).
function najdiPokoje(kategorie, n, od, do_, vyjma) {
  const pokoje = state.rooms.filter((r) => r.aktivni && r.kategorie_id === kategorie).sort((a, b) => a.cislo - b.cislo);
  const patra = [...new Set(pokoje.map((r) => r.patro))];
  for (const p of patra) {
    const seq = pokoje.filter((r) => r.patro === p);
    for (let i = 0; i + n <= seq.length; i++) {
      const blok = seq.slice(i, i + n);
      if (blok.every((r) => jeVolny(r, od, do_, vyjma))) return { pokoje: blok.map((r) => r.cislo), sousedici: true };
    }
  }
  const volne = pokoje.filter((r) => jeVolny(r, od, do_, vyjma));
  if (volne.length < n) return null;
  const poPatrech = patra.map((p) => volne.filter((r) => r.patro === p)).sort((a, b) => b.length - a.length);
  const vybrane = [];
  for (const skup of poPatrech) for (const r of skup) if (vybrane.length < n) vybrane.push(r.cislo);
  return { pokoje: vybrane.sort((a, b) => a - b), sousedici: n === 1 };
}
function expireHolds() {
  let pocet = 0;
  for (const h of state.holds) {
    if (h.stav === 'AKTIVNI' && new Date(h.vyprsi_v) <= now()) {
      h.stav = 'UVOLNENA'; pocet++;
      const rez = state.rez.find((r) => r.cislo === h.rezervace);
      if (rez) audit(rez, `Blokace pokoje ${h.pokoj} vypršela`, null, null);
    }
  }
  return pocet;
}

// ---------------------------------------------------------------- SRV-01 (S1): validace + vytvoření záznamu
const ANO = (v) => v === true || v === 'true' || v === 'on' || v === 1 || v === '1';
const prazdne = (v) => v === undefined || v === null || String(v).trim() === '';

function validuj(inp) {
  const e = {};
  if (!inp || typeof inp !== 'object') return { _: 'Neplatná žádost.' };
  const h = inp.host || {};
  if (!['ONLINE', 'RECEPCE'].includes(inp.kanal)) e.kanal = 'Kanál musí být ONLINE nebo RECEPCE.';
  if (!jeDatum(inp.prijezd)) e.prijezd = 'Zadejte platné datum příjezdu.';
  else if (inp.prijezd < today()) e.prijezd = 'Příjezd nesmí být v minulosti.';
  if (!jeDatum(inp.odjezd)) e.odjezd = 'Zadejte platné datum odjezdu.';
  else if (!e.prijezd && inp.odjezd <= inp.prijezd) e.odjezd = 'Odjezd musí být po příjezdu.';
  const np = Number(inp.pocet_pokoju), no = Number(inp.pocet_osob);
  if (!Number.isInteger(np) || np < 1 || np > 30) e.pocet_pokoju = 'Počet pokojů musí být celé číslo 1 až 30.';
  if (!Number.isInteger(no) || no < 1) e.pocet_osob = 'Počet osob musí být celé číslo alespoň 1.';
  const k = kat(inp.kategorie_id);
  if (!k) e.kategorie_id = 'Vyberte kategorii pokoje.';
  if (!e.pocet_pokoju && !e.pocet_osob && k) {
    if (no < np) e.pocet_osob = 'Osob nesmí být méně než pokojů.';
    else if (no > np * k.kapacita) e.pocet_osob = `Kapacita ${np} pokojů kategorie ${k.nazev} je ${np * k.kapacita} osob.`;
  }
  if (!h.jmeno || !String(h.jmeno).trim()) e['host.jmeno'] = 'Zadejte jméno.';
  if (!h.prijmeni || !String(h.prijmeni).trim()) e['host.prijmeni'] = 'Zadejte příjmení.';
  if (!h.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(h.email)) e['host.email'] = 'Zadejte platný e-mail.';
  if (!h.telefon || !/^\+?[0-9 ]{9,15}$/.test(String(h.telefon).trim())) e['host.telefon'] = 'Zadejte telefon (9–15 číslic).';
  if (!prazdne(inp.pozadovana_sleva)) {
    const sl = Number(inp.pozadovana_sleva);
    if (!Number.isFinite(sl) || sl < 0 || sl > 100) e.pozadovana_sleva = 'Sleva musí být 0 až 100 %.';
  }
  // ---- doplňující údaje (vyplňuje recepce; nepovinné, ale pokud jsou zadány, musí být správně)
  if (!prazdne(inp.poznamka_hosta) && String(inp.poznamka_hosta).length > 500) e.poznamka_hosta = 'Poznámka může mít nejvýše 500 znaků.';
  if (!prazdne(inp.interni_poznamka) && String(inp.interni_poznamka).length > 1000) e.interni_poznamka = 'Interní poznámka může mít nejvýše 1000 znaků.';
  if (!prazdne(inp.stravovani) && !['BEZ', 'SNIDANE', 'POLOPENZE'].includes(inp.stravovani)) e.stravovani = 'Neplatné stravování.';
  if (!prazdne(inp.cas_prijezdu) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(inp.cas_prijezdu)) e.cas_prijezdu = 'Čas zadejte jako HH:MM.';
  for (const p of ['ulice', 'mesto', 'zeme', 'statni_obcanstvi', 'misto_narozeni']) if (!prazdne(h[p]) && String(h[p]).length > 100) e['host.' + p] = 'Nejvýše 100 znaků.';
  if (!prazdne(h.psc) && !/^[0-9A-Za-z \-]{3,10}$/.test(String(h.psc))) e['host.psc'] = 'Neplatné PSČ.';
  if (!prazdne(h.datum_narozeni)) {
    if (!jeDatum(h.datum_narozeni) || h.datum_narozeni >= today() || h.datum_narozeni < '1900-01-01') e['host.datum_narozeni'] = 'Zadejte platné datum narození v minulosti.';
  }
  if (!prazdne(h.doklad_cislo) || !prazdne(h.doklad_typ)) {
    if (!['PAS', 'OP'].includes(h.doklad_typ)) e['host.doklad_typ'] = 'Vyberte typ dokladu.';
    if (prazdne(h.doklad_cislo) || !/^[A-Za-z0-9]{5,15}$/.test(String(h.doklad_cislo).trim())) e['host.doklad_cislo'] = 'Číslo dokladu: 5–15 písmen a číslic.';
  }
  if (ANO(h.viza_vyzadovana)) {
    if (prazdne(h.viza_cislo) || !/^[A-Za-z0-9]{5,20}$/.test(String(h.viza_cislo).trim())) e['host.viza_cislo'] = 'Číslo víza: 5–20 písmen a číslic.';
    if (!jeDatum(h.viza_platnost)) e['host.viza_platnost'] = 'Zadejte platnost víza.';
    else if (jeDatum(inp.odjezd) && h.viza_platnost < inp.odjezd) e['host.viza_platnost'] = 'Vízum musí platit po celou dobu pobytu.';
  }
  return e;
}

function srv01(inp) {
  const chyby = validuj(inp);
  if (Object.keys(chyby).length) throw new HttpError(422, 'Žádost obsahuje chyby.', chyby);
  const h = inp.host;
  let host = state.hosts.find((x) => x.email.toLowerCase() === h.email.trim().toLowerCase());
  if (!host) {
    host = { id: ++state.seq.host, jmeno: h.jmeno.trim(), prijmeni: h.prijmeni.trim(), email: h.email.trim(), telefon: String(h.telefon).trim() };
    state.hosts.push(host);
  }
  // osobní a doklady (jen kanál RECEPCE; doplní se do existujícího hosta, prázdné hodnoty nic nepřepíší)
  for (const p of ['ulice', 'mesto', 'psc', 'zeme', 'statni_obcanstvi', 'datum_narozeni', 'misto_narozeni', 'doklad_typ', 'doklad_cislo', 'viza_cislo', 'viza_platnost']) {
    if (!prazdne(h[p])) host[p] = String(h[p]).trim();
  }
  if (ANO(h.viza_vyzadovana)) host.viza_vyzadovana = true;
  const cislo = `R-${now().getUTCFullYear()}-${String(++state.seq.rez).padStart(4, '0')}`;
  const rez = {
    cislo, host_id: host.id, kanal: inp.kanal, prijezd: inp.prijezd, odjezd: inp.odjezd,
    pocet_osob: Number(inp.pocet_osob), pocet_pokoju: Number(inp.pocet_pokoju), kategorie_id: inp.kategorie_id,
    typ: null, stav: 'NOVA', sleva_procent: 0, duvod_vyjimky: null, vytvoreno: now().toISOString(), potvrzeno: null,
    pozadovana_sleva: (inp.pozadovana_sleva === undefined || inp.pozadovana_sleva === '' || inp.pozadovana_sleva === null) ? null : Number(inp.pozadovana_sleva),
    stravovani: prazdne(inp.stravovani) ? 'BEZ' : inp.stravovani, cas_prijezdu: prazdne(inp.cas_prijezdu) ? null : inp.cas_prijezdu,
    parkovani: ANO(inp.parkovani), postylka: ANO(inp.postylka), bezbarierovy: ANO(inp.bezbarierovy),
    poznamka_hosta: prazdne(inp.poznamka_hosta) ? null : String(inp.poznamka_hosta).trim(),
    interni_poznamka: prazdne(inp.interni_poznamka) ? null : String(inp.interni_poznamka).trim(),
    pokoje: [], kroky: [],
  };
  state.rez.push(rez);
  audit(rez, 'Rezervační záznam vytvořen', null, 'NOVA', inp.kanal === 'RECEPCE' ? 'RECEPCNI' : 'HOST');
  return rez;
}

// ---------------------------------------------------------------- SRV-02 (S2): triáž
function srv02(rez) {
  rez.typ = rez.pocet_pokoju >= state.cfg.hranice_skupiny ? 'SKUPINA' : 'STANDARD';
  return rez.typ;
}

// ---------------------------------------------------------------- SRV-03 (S3): dostupnost + blokace
function alternativy(rez) {
  const alt = [];
  const delka = daysBetween(rez.prijezd, rez.odjezd);
  for (let posun = 1; posun <= 30 && alt.length < 2; posun++) {
    const od = addDays(rez.prijezd, posun), do_ = addDays(od, delka);
    if (najdiPokoje(rez.kategorie_id, rez.pocet_pokoju, od, do_, rez.cislo)) alt.push({ typ: 'TERMIN', prijezd: od, odjezd: do_ });
  }
  for (const k of KATEGORIE) {
    if (k.id !== rez.kategorie_id && k.kapacita * rez.pocet_pokoju >= rez.pocet_osob &&
        najdiPokoje(k.id, rez.pocet_pokoju, rez.prijezd, rez.odjezd, rez.cislo)) alt.push({ typ: 'KATEGORIE', kategorie_id: k.id, nazev: k.nazev });
  }
  return alt;
}
function srv03(rez) {
  expireHolds();
  const r = najdiPokoje(rez.kategorie_id, rez.pocet_pokoju, rez.prijezd, rez.odjezd, rez.cislo);
  if (!r) return { dostupne: false, pokoje: [], alternativy: alternativy(rez) };
  const vyprsi = new Date(now().getTime() + state.cfg.blokace_min * 60000).toISOString();
  for (const c of r.pokoje) {
    state.holds.push({ id: ++state.seq.hold, rezervace: rez.cislo, pokoj: c, od: rez.prijezd, do: rez.odjezd, vyprsi_v: vyprsi, stav: 'AKTIVNI' });
  }
  setStav(rez, 'BLOKOVANA', `Pokoje ${r.pokoje.join(', ')} zablokovány do ${vyprsi}`);
  return { dostupne: true, pokoje: r.pokoje, sousedici: r.sousedici, vyprsi_v: vyprsi, alternativy: [] };
}

// ---------------------------------------------------------------- SRV-04 (S6): sousedící pokoje z blokace (bez nového dotazu na dostupnost)
function srv04(rez) {
  const drzene = state.holds.filter((h) => h.rezervace === rez.cislo && h.stav === 'AKTIVNI').map((h) => h.pokoj).sort((a, b) => a - b);
  const info = drzene.map((c) => state.rooms.find((r) => r.cislo === c));
  const stejnePatro = info.length > 0 && info.every((r) => r.patro === info[0].patro);
  let souvisle = false;
  if (stejnePatro) {
    const seq = state.rooms.filter((r) => r.kategorie_id === rez.kategorie_id && r.patro === info[0].patro).map((r) => r.cislo).sort((a, b) => a - b);
    const idx = drzene.map((c) => seq.indexOf(c));
    souvisle = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  }
  return { pokoje: drzene, sousedici: stejnePatro && souvisle };
}

// ---------------------------------------------------------------- SRV-05 (S7): skupinová sleva
function srv05(rez) {
  const pravidlo = state.cfg.slevy.find((s) => rez.pocet_pokoju >= s.od && (s.do === null || rez.pocet_pokoju <= s.do));
  return pravidlo ? pravidlo.procent : 0;
}

// ---------------------------------------------------------------- SRV-06 (Gman): je nutné ruční posouzení?
function srv06(rez, sousedici, sleva) {
  const duvody = [];
  if (rez.pocet_pokoju > state.cfg.hranice_rucni) duvody.push(`více než ${state.cfg.hranice_rucni} pokojů`);
  if (!sousedici) duvody.push('nenalezen sousedící blok pokojů');
  if (rez.pozadovana_sleva !== null && rez.pozadovana_sleva > sleva) duvody.push(`požadována vyšší sleva (${rez.pozadovana_sleva} % místo ${sleva} %)`);
  return { rucni: duvody.length > 0, duvod: duvody.join('; ') };
}

// ---------------------------------------------------------------- SRV-07 (S8 / C5): předání výjimky oddělení
function srv07(typ, odkaz, duvod) {
  const v = { id: ++state.seq.vyj, typ, odkaz_id: odkaz, duvod, stav: 'OTEVRENA', rozhodnuti: null, poznamka: null, vytvoreno: now().toISOString(), vyreseno: null };
  state.vyjimky.push(v);
  return v;
}

// ---------------------------------------------------------------- SRV-08 (S9): potvrzení rezervace
function srv08(rez) {
  const drzene = state.holds.filter((h) => h.rezervace === rez.cislo && h.stav === 'AKTIVNI' && new Date(h.vyprsi_v) > now());
  if (drzene.length !== rez.pocet_pokoju) throw new HttpError(409, 'Blokace pokojů vypršela, rezervaci nelze potvrdit.');
  drzene.forEach((h) => { h.stav = 'PRIDELENA'; });
  rez.pokoje = drzene.map((h) => h.pokoj).sort((a, b) => a - b);
  rez.potvrzeno = now().toISOString();
  setStav(rez, 'POTVRZENA', `Rezervace potvrzena, pokoje ${rez.pokoje.join(', ')}`);
}
function uvolniBlokace(rez, stavy) {
  state.holds.forEach((h) => { if (h.rezervace === rez.cislo && stavy.includes(h.stav)) h.stav = 'UVOLNENA'; });
}

// ---------------------------------------------------------------- SRV-09 (S10, S11, C3, C4): odeslání e-mailu
const fmt = (iso) => iso.split('-').reverse().join('. ');
function textZpravy(rez, typ, extra) {
  const host = state.hosts.find((h) => h.id === rez.host_id);
  const osl = `Dobrý den ${host.jmeno} ${host.prijmeni},\n`;
  const termin = `${fmt(rez.prijezd)} – ${fmt(rez.odjezd)}`;
  switch (typ) {
    case 'POTVRZENI':
      return [`Potvrzení rezervace ${rez.cislo}`, `${osl}Vaše rezervace ${rez.cislo} je potvrzena.\nTermín: ${termin}\nPočet pokojů: ${rez.pocet_pokoju} (pokoje ${rez.pokoje.join(', ')})` +
        (rez.sleva_procent ? `\nSkupinová sleva: ${rez.sleva_procent} %` : '')];
    case 'NEDOSTUPNOST': {
      const alt = (extra && extra.alternativy) || [];
      const radky = alt.map((a) => a.typ === 'TERMIN' ? `• jiný termín: ${fmt(a.prijezd)} – ${fmt(a.odjezd)}` : `• jiná kategorie: ${a.nazev}`);
      return [`Rezervace ${rez.cislo} – nedostupnost`, `${osl}v požadovaném termínu (${termin}) bohužel nemáme volné pokoje.\n` +
        (radky.length ? `Nabízíme alternativy:\n${radky.join('\n')}` : 'Alternativní termín ani kategorii se nepodařilo najít.')];
    }
    case 'ZMENA_OK': return [`Rezervace ${rez.cislo} – změna provedena`, `${osl}Vaše žádost o ${extra && extra.typ === 'ZRUSENI' ? 'zrušení' : 'změnu'} rezervace ${rez.cislo} byla vyřízena.`];
    case 'ZMENA_NE': return [`Rezervace ${rez.cislo} – změnu nelze provést`, `${osl}Vaši žádost o změnu rezervace ${rez.cislo} nelze vyřídit.${extra && extra.duvod ? `\nDůvod: ${extra.duvod}` : ''}\nRezervace zůstává beze změny.`];
    case 'ZAMITNUTI': return [`Rezervace ${rez.cislo} – nelze potvrdit`, `${osl}Vaši skupinovou rezervaci ${rez.cislo} se nepodařilo potvrdit.${extra && extra.duvod ? `\nDůvod: ${extra.duvod}` : ''}`];
    default: return ['Zpráva', osl];
  }
}
function srv09(rez, typ, extra) {
  const host = state.hosts.find((h) => h.id === rez.host_id);
  const [predmet, text] = textZpravy(rez, typ, extra);
  let pokusy = 0, ok = false;
  while (pokusy < 3 && !ok) { pokusy++; ok = !state.cfg.simulovat_vypadek_emailu; }
  const z = { id: ++state.seq.zprava, rezervace: rez.cislo, typ, prijemce: host.email, predmet, text, stav: ok ? 'ODESLANO' : 'CHYBA', pokusy, cas: now().toISOString() };
  state.zpravy.push(z);
  if (!ok) audit(rez, `E-mail ${typ} se nepodařilo odeslat (3 pokusy)`, null, null);
  return z;
}

// ---------------------------------------------------------------- SRV-10 (C1): pravidlo automatického vyřízení změny
function srv10(zadost, rez) {
  const dny = daysBetween(today(), rez.prijezd);
  zadost.dny_do_prijezdu = dny;
  const jenSnizeni = zadost.typ === 'ZMENA' && !zadost.novy_prijezd && zadost.novy_pocet_pokoju && zadost.novy_pocet_pokoju < rez.pocet_pokoju;
  const duvody = [];
  if (!(zadost.typ === 'ZRUSENI' || jenSnizeni)) duvody.push('změna termínu nebo navýšení počtu pokojů');
  if (dny < state.cfg.zmena_dny) duvody.push(`méně než ${state.cfg.zmena_dny} dny do příjezdu`);
  if (rez.typ === 'SKUPINA') duvody.push('skupinová rezervace');
  return { auto: duvody.length === 0, duvod: duvody.join('; ') };
}

// ---------------------------------------------------------------- SRV-11 (C2): provedení změny / zrušení
function srv11(zadost, rez) {
  if (zadost.typ === 'ZRUSENI') {
    uvolniBlokace(rez, ['PRIDELENA', 'AKTIVNI']);
    rez.pokoje = [];
    setStav(rez, 'ZRUSENA', 'Rezervace zrušena, pokoje uvolněny');
  } else {
    const novyOd = zadost.novy_prijezd || rez.prijezd, novyDo = zadost.novy_odjezd || rez.odjezd;
    const novyN = zadost.novy_pocet_pokoju || rez.pocet_pokoju;
    const terminZmenen = novyOd !== rez.prijezd || novyDo !== rez.odjezd;
    if (!terminZmenen && novyN <= rez.pocet_pokoju) {
      const ponechat = rez.pokoje.slice(0, novyN);
      state.holds.forEach((h) => { if (h.rezervace === rez.cislo && h.stav === 'PRIDELENA' && !ponechat.includes(h.pokoj)) h.stav = 'UVOLNENA'; });
      rez.pokoje = ponechat;
    } else {
      const r = najdiPokoje(rez.kategorie_id, novyN, novyOd, novyDo, rez.cislo);
      if (!r) throw new HttpError(409, 'Pro nový termín nebo počet pokojů nejsou volné pokoje. Žádost zamítněte.');
      uvolniBlokace(rez, ['PRIDELENA']);
      r.pokoje.forEach((c) => state.holds.push({ id: ++state.seq.hold, rezervace: rez.cislo, pokoj: c, od: novyOd, do: novyDo, vyprsi_v: null, stav: 'PRIDELENA' }));
      rez.pokoje = r.pokoje;
    }
    rez.prijezd = novyOd; rez.odjezd = novyDo; rez.pocet_pokoju = novyN;
    rez.typ = novyN >= state.cfg.hranice_skupiny ? 'SKUPINA' : 'STANDARD';
    setStav(rez, 'ZMENENA', 'Rezervace změněna');
  }
  zadost.stav = 'PROVEDENA';
}

module.exports = { validuj, srv01, srv02, srv03, srv04, srv05, srv06, srv07, srv08, srv09, srv10, srv11, expireHolds, najdiPokoje, uvolniBlokace, kat };
