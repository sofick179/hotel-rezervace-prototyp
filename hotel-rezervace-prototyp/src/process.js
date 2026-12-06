'use strict';
// Řízení procesu podle modelu TO-BE (Ú4). Každý krok se zapisuje do rez.kroky (kód prvku modelu).

const S = require('./services');
const { state, now, today, daysBetween, audit, setStav, HttpError } = require('./state');

function krok(rez, kod, text) { rez.kroky.push({ kod, text, cas: now().toISOString() }); }

function dokonci(rez) {
  S.srv08(rez); krok(rez, 'S9', `Rezervace potvrzena, pokoje ${rez.pokoje.join(', ')}`);
  const z = S.srv09(rez, 'POTVRZENI');
  krok(rez, 'S10', z.stav === 'ODESLANO' ? 'Potvrzení odesláno hostovi' : 'Odeslání potvrzení selhalo (3 pokusy)');
}

// Hlavní proces: žádost o rezervaci (oba kanály vstupují stejně – FR-04).
async function zpracujZadost(input) {
  const rez = S.srv01(input); krok(rez, 'S1', 'Údaje zvalidovány, vytvořen rezervační záznam');
  S.srv02(rez); krok(rez, 'S2', `Triáž: ${rez.typ === 'SKUPINA' ? 'skupinová' : 'standardní'} žádost (${rez.pocet_pokoju} pokojů)`);
  const h = S.srv03(rez);
  krok(rez, 'S3', h.dostupne ? `Dostupnost ověřena, pokoje ${h.pokoje.join(', ')} zablokovány do ${h.vyprsi_v.slice(11, 19)} UTC` : 'Dostupnost ověřena: žádné volné pokoje');
  if (!h.dostupne) {
    krok(rez, 'Gav', 'Pokoje dostupné? Ne');
    setStav(rez, 'NEDOSTUPNA', 'Žádné volné pokoje');
    const z = S.srv09(rez, 'NEDOSTUPNOST', { alternativy: h.alternativy });
    krok(rez, 'S11', `Hostovi odeslána informace o nedostupnosti (alternativ: ${h.alternativy.length})`);
    rez.alternativy = h.alternativy;
    return rez;
  }
  krok(rez, 'Gav', 'Pokoje dostupné? Ano');
  if (rez.typ === 'STANDARD') { krok(rez, 'Gtype', 'Typ žádosti: standardní'); dokonci(rez); return rez; }
  krok(rez, 'Gtype', 'Typ žádosti: skupinová'); krok(rez, 'P1', 'Souběh: přidělení sousedících pokojů a výpočet slevy');
  const [adj, sleva] = await Promise.all([Promise.resolve().then(() => S.srv04(rez)), Promise.resolve().then(() => S.srv05(rez))]);
  rez.sleva_procent = sleva;
  krok(rez, 'S6', adj.sousedici ? `Sousedící pokoje: ${adj.pokoje.join(', ')}` : `Sousedící blok nenalezen (pokoje ${adj.pokoje.join(', ')})`);
  krok(rez, 'S7', `Skupinová sleva: ${sleva} %`);
  krok(rez, 'J1', 'Obě větve dokončeny');
  const chk = S.srv06(rez, adj.sousedici, sleva);
  if (!chk.rucni) { krok(rez, 'Gman', 'Nutné ruční posouzení? Ne'); dokonci(rez); return rez; }
  krok(rez, 'Gman', `Nutné ruční posouzení? Ano (${chk.duvod})`);
  rez.duvod_vyjimky = chk.duvod;
  S.srv07('SKUPINA', rez.cislo, chk.duvod);
  setStav(rez, 'CEKA_NA_POSOUZENI', `Výjimka předána oddělení: ${chk.duvod}`);
  krok(rez, 'S8', 'Výjimka předána rezervačnímu oddělení'); krok(rez, 'K1', 'Čeká se na posouzení oddělením');
  return rez;
}

function hledejRezervaci(cislo, email) {
  const rez = state.rez.find((r) => r.cislo === String(cislo || '').trim());
  const host = rez && state.hosts.find((h) => h.id === rez.host_id);
  if (!rez || !host || host.email.toLowerCase() !== String(email || '').trim().toLowerCase())
    throw new HttpError(404, 'Rezervace s tímto číslem a e-mailem nebyla nalezena.');
  return rez;
}

// Žádost o změnu nebo zrušení (UC-05).
function zadostOZmenu(inp) {
  const rez = hledejRezervaci(inp.cislo, inp.email);
  if (!['POTVRZENA', 'ZMENENA'].includes(rez.stav)) throw new HttpError(409, `Rezervaci ve stavu ${rez.stav} nelze měnit.`);
  if (!['ZMENA', 'ZRUSENI'].includes(inp.typ)) throw new HttpError(422, 'Žádost obsahuje chyby.', { typ: 'Vyberte změnu nebo zrušení.' });
  const z = { id: state.seq.zadost + 1, rezervace: rez.cislo, typ: inp.typ, novy_prijezd: null, novy_odjezd: null, novy_pocet_pokoju: null, dny_do_prijezdu: null, stav: 'NOVA', vytvoreno: now().toISOString() };
  if (inp.typ === 'ZMENA') {
    const e = {};
    const maTermin = inp.novy_prijezd || inp.novy_odjezd;
    const maPocet = inp.novy_pocet_pokoju !== undefined && inp.novy_pocet_pokoju !== '' && inp.novy_pocet_pokoju !== null;
    if (!maTermin && !maPocet) e._ = 'Zadejte nový termín nebo nový počet pokojů.';
    if (maTermin) {
      const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
      if (!ok(inp.novy_prijezd)) e.novy_prijezd = 'Zadejte nový příjezd.';
      if (!ok(inp.novy_odjezd)) e.novy_odjezd = 'Zadejte nový odjezd.';
      if (!e.novy_prijezd && inp.novy_prijezd < today()) e.novy_prijezd = 'Příjezd nesmí být v minulosti.';
      if (!e.novy_prijezd && !e.novy_odjezd && inp.novy_odjezd <= inp.novy_prijezd) e.novy_odjezd = 'Odjezd musí být po příjezdu.';
      if (!e.novy_prijezd && !e.novy_odjezd) { z.novy_prijezd = inp.novy_prijezd; z.novy_odjezd = inp.novy_odjezd; }
    }
    if (maPocet) {
      const n = Number(inp.novy_pocet_pokoju);
      const k = S.kat(rez.kategorie_id);
      if (!Number.isInteger(n) || n < 1 || n > 30) e.novy_pocet_pokoju = 'Počet pokojů musí být celé číslo 1 až 30.';
      else if (n * k.kapacita < rez.pocet_osob) e.novy_pocet_pokoju = `Pro ${rez.pocet_osob} osob je nutné alespoň ${Math.ceil(rez.pocet_osob / k.kapacita)} pokojů.`;
      else if (n === rez.pocet_pokoju && !maTermin) e.novy_pocet_pokoju = 'Počet pokojů se nemění.';
      else z.novy_pocet_pokoju = n;
    }
    if (Object.keys(e).length) throw new HttpError(422, 'Žádost obsahuje chyby.', e);
  }
  state.seq.zadost++; state.zadosti.push(z);
  audit(rez, `Žádost o ${inp.typ === 'ZRUSENI' ? 'zrušení' : 'změnu'} přijata`, rez.stav, rez.stav, 'HOST');
  krok(rez, 'C0', `Přijata žádost o ${inp.typ === 'ZRUSENI' ? 'zrušení' : 'změnu'}`);
  const v = S.srv10(z, rez); z.auto = v.auto;
  krok(rez, 'C1', `Pravidlo změny: ${v.auto ? 'vyřídit automaticky' : 'výjimka (' + v.duvod + ')'}`);
  if (v.auto) {
    z.stav = 'AUTO'; S.srv11(z, rez); krok(rez, 'C2', inp.typ === 'ZRUSENI' ? 'Rezervace zrušena, pokoje uvolněny' : 'Změna provedena');
    S.srv09(rez, 'ZMENA_OK', { typ: inp.typ }); krok(rez, 'C3', 'Potvrzení změny odesláno');
  } else {
    z.stav = 'CEKA'; S.srv07('ZMENA', z.id, v.duvod); krok(rez, 'C5', 'Výjimka předána rezervačnímu oddělení');
  }
  return { zadost: z, rezervace: rez };
}

// Rozhodnutí oddělení o výjimce (UC-03, UC-04).
function rozhodniVyjimku(id, body) {
  const v = state.vyjimky.find((x) => x.id === Number(id));
  if (!v) throw new HttpError(404, 'Výjimka nenalezena.');
  if (v.stav !== 'OTEVRENA') throw new HttpError(409, 'Výjimka je již vyřízena.');
  if (!['SCHVALENO', 'ZAMITNUTO'].includes(body.rozhodnuti)) throw new HttpError(422, 'Neplatné rozhodnutí.', { rozhodnuti: 'Zvolte schválit nebo zamítnout.' });
  const poznamka = (body.poznamka || '').trim();
  if (body.rozhodnuti === 'ZAMITNUTO' && !poznamka) throw new HttpError(422, 'Chybí důvod zamítnutí.', { poznamka: 'Zadejte důvod zamítnutí.' });
  const puvodce = 'ODDELENI';
  if (v.typ === 'SKUPINA') {
    const rez = state.rez.find((r) => r.cislo === v.odkaz_id);
    if (body.rozhodnuti === 'SCHVALENO') {
      if (body.sleva_procent !== undefined && body.sleva_procent !== '' && body.sleva_procent !== null) {
        const s = Number(body.sleva_procent);
        if (!Number.isFinite(s) || s < 0 || s > state.cfg.max_sleva_oddeleni) throw new HttpError(422, 'Neplatná sleva.', { sleva_procent: `Sleva musí být 0 až ${state.cfg.max_sleva_oddeleni} %.` });
        rez.sleva_procent = s;
      }
      S.expireHolds();
      const drzene = state.holds.filter((h) => h.rezervace === rez.cislo && h.stav === 'AKTIVNI').length;
      if (drzene < rez.pocet_pokoju) {
        S.uvolniBlokace(rez, ['AKTIVNI']);
        const h = S.srv03(rez);
        if (!h.dostupne) throw new HttpError(409, 'Blokace pokojů vypršela a pokoje již nejsou volné. Žádost zamítněte.');
        krok(rez, 'S3', `Blokace vypršela, pokoje znovu zablokovány (${h.pokoje.join(', ')})`);
      }
      krok(rez, 'K1', 'Oddělení schválilo skupinovou rezervaci');
      dokonci(rez);
    } else {
      S.uvolniBlokace(rez, ['AKTIVNI']);
      krok(rez, 'K1', `Oddělení zamítlo: ${poznamka}`);
      setStav(rez, 'ZAMITNUTA', `Zamítnuto oddělením: ${poznamka}`, puvodce);
      S.srv09(rez, 'ZAMITNUTI', { duvod: poznamka });
    }
  } else {
    const z = state.zadosti.find((x) => x.id === v.odkaz_id);
    const rez = state.rez.find((r) => r.cislo === z.rezervace);
    if (body.rozhodnuti === 'SCHVALENO') {
      S.srv11(z, rez); krok(rez, 'K2', 'Oddělení schválilo změnu'); krok(rez, 'C2', 'Změna provedena');
      S.srv09(rez, 'ZMENA_OK', { typ: z.typ }); krok(rez, 'C3', 'Potvrzení změny odesláno');
    } else {
      z.stav = 'ZAMITNUTA'; krok(rez, 'K2', `Oddělení zamítlo: ${poznamka}`);
      audit(rez, `Žádost o změnu zamítnuta: ${poznamka}`, rez.stav, rez.stav, puvodce);
      S.srv09(rez, 'ZMENA_NE', { duvod: poznamka }); krok(rez, 'C4', 'Hostovi odeslána informace o nemožnosti změny');
    }
  }
  v.stav = 'VYRESENA'; v.rozhodnuti = body.rozhodnuti; v.poznamka = poznamka || null; v.vyreseno = now().toISOString();
  return v;
}

module.exports = { zpracujZadost, zadostOZmenu, rozhodniVyjimku, hledejRezervaci };
