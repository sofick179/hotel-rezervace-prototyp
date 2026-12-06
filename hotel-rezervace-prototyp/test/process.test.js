'use strict';
// Automatické testy podle akceptačních kritérií z Ú5 (AC-xx).
const test = require('node:test');
const assert = require('node:assert/strict');
const { state, reset, advance, today, addDays } = require('../src/state');
const P = require('../src/process');
const S = require('../src/services');

const host = (i = 1) => ({ jmeno: 'Jan', prijmeni: 'Novák', email: `host${i}@example.cz`, telefon: '123456789' });
const zadost = (o = {}) => ({
  kanal: 'ONLINE', prijezd: addDays(today(), 10), odjezd: addDays(today(), 12), pocet_osob: 2, pocet_pokoju: 1,
  kategorie_id: 'STD', host: host(), ...o,
});
const skupina = (n, o = {}) => zadost({ pocet_pokoju: n, pocet_osob: n * 2, ...o });
test.beforeEach(() => reset());

test('AC-01 validace: neúplná žádost nevytvoří záznam', async () => {
  await assert.rejects(P.zpracujZadost(zadost({ host: { ...host(), jmeno: '' } })), (e) => e.status === 422 && 'host.jmeno' in e.details);
  await assert.rejects(P.zpracujZadost(zadost({ odjezd: addDays(today(), 9) })), (e) => e.status === 422 && 'odjezd' in e.details);
  await assert.rejects(P.zpracujZadost(zadost({ pocet_osob: 9 })), (e) => e.status === 422 && 'pocet_osob' in e.details);
  assert.equal(state.rez.length, 0);
});

test('AC-02 jeden záznam a stejná pole pro oba kanály, S1 proběhne jednou', async () => {
  const a = await P.zpracujZadost(zadost({ kanal: 'ONLINE' }));
  const b = await P.zpracujZadost(zadost({ kanal: 'RECEPCE', host: host(2) }));
  assert.equal(state.rez.length, 2);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.equal(a.kroky.filter((k) => k.kod === 'S1').length, 1);
  assert.match(a.cislo, /^R-\d{4}-\d{4}$/);
  assert.notEqual(a.cislo, b.cislo);
});

test('AC-03 triáž: 4 pokoje standardní, 5 skupina, hranice konfigurovatelná', async () => {
  assert.equal((await P.zpracujZadost(skupina(4))).typ, 'STANDARD');
  assert.equal((await P.zpracujZadost(skupina(5, { host: host(2), prijezd: addDays(today(), 30), odjezd: addDays(today(), 31) }))).typ, 'SKUPINA');
  state.cfg.hranice_skupiny = 6;
  assert.equal((await P.zpracujZadost(skupina(5, { host: host(3), prijezd: addDays(today(), 40), odjezd: addDays(today(), 41) }))).typ, 'STANDARD');
});

test('AC-04 blokace pokojů vyprší po blokace_min a pokoje se uvolní', async () => {
  const rez = await P.zpracujZadost(skupina(12));          // výjimka, blokace zůstává
  assert.equal(rez.stav, 'CEKA_NA_POSOUZENI');
  const h = state.holds.filter((x) => x.rezervace === rez.cislo);
  assert.equal(h.length, 12);
  assert.ok(h.every((x) => x.stav === 'AKTIVNI'));
  const trvani = (new Date(h[0].vyprsi_v) - new Date()) / 60000;
  assert.ok(trvani > 14 && trvani <= 15.1, `blokace ${trvani} min`);
  advance(16); S.expireHolds();
  assert.ok(h.every((x) => x.stav === 'UVOLNENA'));
  const dalsi = await P.zpracujZadost(skupina(8, { host: host(2) }));   // pokoje jsou opět volné
  assert.notEqual(dalsi.stav, 'NEDOSTUPNA');
});

test('AC-05 souběžné žádosti na poslední pokoj: uspěje jedna', async () => {
  await P.zpracujZadost({ ...zadost({ kategorie_id: 'DLX', pocet_pokoju: 5, pocet_osob: 10 }), host: host(9) });   // zbývá 1 deluxe
  const [a, b] = await Promise.all([
    P.zpracujZadost(zadost({ kategorie_id: 'DLX', host: host(1) })),
    P.zpracujZadost(zadost({ kategorie_id: 'DLX', host: host(2) })),
  ]);
  assert.deepEqual([a.stav, b.stav].sort(), ['NEDOSTUPNA', 'POTVRZENA']);
  const obsazene = state.holds.filter((h) => ['AKTIVNI', 'PRIDELENA'].includes(h.stav) && h.pokoj === 406);
  assert.equal(obsazene.length, 1);
});

test('AC-06 nedostupnost: stav NEDOSTUPNA, bez blokace, e-mail s alternativou', async () => {
  await P.zpracujZadost(zadost({ kategorie_id: 'DLX', pocet_pokoju: 6, pocet_osob: 12 }));      // všech 6 deluxe
  const rez = await P.zpracujZadost(zadost({ kategorie_id: 'DLX', host: host(2) }));
  assert.equal(rez.stav, 'NEDOSTUPNA');
  assert.equal(state.holds.filter((h) => h.rezervace === rez.cislo).length, 0);
  const z = state.zpravy.find((x) => x.rezervace === rez.cislo);
  assert.equal(z.typ, 'NEDOSTUPNOST');
  assert.ok(rez.alternativy.length >= 1);
  assert.match(z.text, /Nabízíme alternativy/);
});

test('AC-07 standardní žádost se potvrdí automaticky a odejde e-mail', async () => {
  const t0 = Date.now();
  const rez = await P.zpracujZadost(zadost());
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(rez.stav, 'POTVRZENA');
  assert.deepEqual(rez.kroky.map((k) => k.kod), ['S1', 'S2', 'S3', 'Gav', 'Gtype', 'S9', 'S10']);
  const z = state.zpravy.find((x) => x.rezervace === rez.cislo);
  assert.equal(z.typ, 'POTVRZENI'); assert.equal(z.stav, 'ODESLANO'); assert.ok(z.text.includes(rez.cislo));
});

test('AC-08a skupina 6 pokojů s nalezeným blokem se potvrdí bez člověka, sleva 5 %', async () => {
  const rez = await P.zpracujZadost(skupina(6));
  assert.equal(rez.stav, 'POTVRZENA'); assert.equal(rez.sleva_procent, 5);
  assert.equal(state.vyjimky.length, 0);
  const kody = rez.kroky.map((k) => k.kod);
  assert.ok(kody.includes('P1') && kody.includes('S6') && kody.includes('S7') && kody.includes('J1'));
  const patra = new Set(rez.pokoje.map((c) => Math.floor(c / 100))); assert.equal(patra.size, 1);
});

test('AC-08b skupina 12 pokojů jde jako výjimka s důvodem', async () => {
  const rez = await P.zpracujZadost(skupina(12));
  assert.equal(rez.stav, 'CEKA_NA_POSOUZENI');
  assert.equal(state.vyjimky.length, 1);
  assert.match(state.vyjimky[0].duvod, /více než 10 pokojů/);
});

test('AC-08c skupina bez sousedícího bloku nebo s vyšší slevou jde jako výjimka', async () => {
  const bez = await P.zpracujZadost(skupina(9));                 // 8 pokojů na patře -> blok nelze
  assert.equal(bez.stav, 'CEKA_NA_POSOUZENI'); assert.match(bez.duvod_vyjimky, /sousedící blok/);
  const sleva = await P.zpracujZadost(skupina(6, { host: host(2), pozadovana_sleva: 12 }));
  assert.equal(sleva.stav, 'CEKA_NA_POSOUZENI'); assert.match(sleva.duvod_vyjimky, /vyšší sleva/);
});

test('AC-09 oddělení schválí výjimku -> potvrzení, e-mail, audit', async () => {
  const rez = await P.zpracujZadost(skupina(12));
  const v = state.vyjimky[0];
  P.rozhodniVyjimku(v.id, { rozhodnuti: 'SCHVALENO', sleva_procent: 8 });
  assert.equal(rez.stav, 'POTVRZENA'); assert.equal(rez.sleva_procent, 8); assert.equal(v.stav, 'VYRESENA');
  assert.equal(state.zpravy.filter((z) => z.rezervace === rez.cislo && z.typ === 'POTVRZENI').length, 1);
  assert.ok(state.audit.some((a) => a.rezervace === rez.cislo && a.novy_stav === 'POTVRZENA'));
});

test('AC-09 zamítnutí vyžaduje důvod, uvolní pokoje a informuje hosta', async () => {
  const rez = await P.zpracujZadost(skupina(12));
  const v = state.vyjimky[0];
  assert.throws(() => P.rozhodniVyjimku(v.id, { rozhodnuti: 'ZAMITNUTO' }), (e) => e.status === 422);
  P.rozhodniVyjimku(v.id, { rozhodnuti: 'ZAMITNUTO', poznamka: 'Kapacita je vyhrazena pro konferenci' });
  assert.equal(rez.stav, 'ZAMITNUTA');
  assert.ok(state.holds.filter((h) => h.rezervace === rez.cislo).every((h) => h.stav === 'UVOLNENA'));
  assert.equal(state.zpravy.at(-1).typ, 'ZAMITNUTI');
});

test('Vypršelá blokace při schvalování: pokoje se znovu zablokují, jinak 409', async () => {
  const rez = await P.zpracujZadost(skupina(12));
  advance(20);
  P.rozhodniVyjimku(state.vyjimky[0].id, { rozhodnuti: 'SCHVALENO' });
  assert.equal(rez.stav, 'POTVRZENA');
  reset();
  const r2 = await P.zpracujZadost(skupina(12));
  advance(20);
  await P.zpracujZadost(skupina(24, { host: host(2) }));       // jiná žádost obsadí všechny standardní pokoje
  assert.throws(() => P.rozhodniVyjimku(state.vyjimky[0].id, { rozhodnuti: 'SCHVALENO' }), (e) => e.status === 409);
  assert.equal(r2.stav, 'CEKA_NA_POSOUZENI');
});

test('AC-10 zrušení 5 dní před příjezdem se vyřídí automaticky', async () => {
  const rez = await P.zpracujZadost(zadost({ prijezd: addDays(today(), 5), odjezd: addDays(today(), 7) }));
  const r = P.zadostOZmenu({ cislo: rez.cislo, email: host().email, typ: 'ZRUSENI' });
  assert.equal(r.zadost.auto, true); assert.equal(r.zadost.stav, 'PROVEDENA'); assert.equal(rez.stav, 'ZRUSENA');
  assert.ok(state.holds.filter((h) => h.rezervace === rez.cislo).every((h) => h.stav === 'UVOLNENA'));
  assert.equal(state.zpravy.at(-1).typ, 'ZMENA_OK');
});

test('AC-10 zrušení 1 den před příjezdem a změna termínu jdou jako výjimka', async () => {
  const pozdni = await P.zpracujZadost(zadost({ prijezd: addDays(today(), 1), odjezd: addDays(today(), 3) }));
  const a = P.zadostOZmenu({ cislo: pozdni.cislo, email: host().email, typ: 'ZRUSENI' });
  assert.equal(a.zadost.stav, 'CEKA'); assert.equal(pozdni.stav, 'POTVRZENA');
  const druhy = await P.zpracujZadost(zadost({ host: host(2), prijezd: addDays(today(), 20), odjezd: addDays(today(), 22) }));
  const b = P.zadostOZmenu({ cislo: druhy.cislo, email: host(2).email, typ: 'ZMENA', novy_prijezd: addDays(today(), 25), novy_odjezd: addDays(today(), 27) });
  assert.equal(b.zadost.stav, 'CEKA');
  assert.equal(state.vyjimky.filter((v) => v.typ === 'ZMENA' && v.stav === 'OTEVRENA').length, 2);
});

test('Snížení počtu pokojů s předstihem se vyřídí automaticky; skupiny vždy ručně', async () => {
  const rez = await P.zpracujZadost(zadost({ prijezd: addDays(today(), 10), odjezd: addDays(today(), 12), pocet_pokoju: 2, pocet_osob: 2 }));
  const r = P.zadostOZmenu({ cislo: rez.cislo, email: host().email, typ: 'ZMENA', novy_pocet_pokoju: 1 });
  assert.equal(r.zadost.auto, true); assert.equal(rez.stav, 'ZMENENA'); assert.equal(rez.pokoje.length, 1);
  const sk = await P.zpracujZadost(skupina(6, { host: host(2) }));
  const s = P.zadostOZmenu({ cislo: sk.cislo, email: host(2).email, typ: 'ZRUSENI' });
  assert.equal(s.zadost.stav, 'CEKA');
});

test('Schválení změny termínu provede změnu; neshodný e-mail nic neprozradí', async () => {
  const rez = await P.zpracujZadost(zadost());
  const r = P.zadostOZmenu({ cislo: rez.cislo, email: host().email, typ: 'ZMENA', novy_prijezd: addDays(today(), 30), novy_odjezd: addDays(today(), 33) });
  P.rozhodniVyjimku(state.vyjimky.find((v) => v.typ === 'ZMENA').id, { rozhodnuti: 'SCHVALENO' });
  assert.equal(rez.stav, 'ZMENENA'); assert.equal(rez.prijezd, addDays(today(), 30)); assert.equal(r.zadost.stav, 'PROVEDENA');
  assert.throws(() => P.zadostOZmenu({ cislo: rez.cislo, email: 'cizi@example.cz', typ: 'ZRUSENI' }), (e) => e.status === 404);
});

test('AC-11 zamítnutí změny: rezervace beze změny, host dostane informaci', async () => {
  const rez = await P.zpracujZadost(zadost({ prijezd: addDays(today(), 1), odjezd: addDays(today(), 3) }));
  P.zadostOZmenu({ cislo: rez.cislo, email: host().email, typ: 'ZRUSENI' });
  P.rozhodniVyjimku(state.vyjimky[0].id, { rozhodnuti: 'ZAMITNUTO', poznamka: 'Pozdní zrušení nelze' });
  assert.equal(rez.stav, 'POTVRZENA');
  assert.equal(state.zpravy.at(-1).typ, 'ZMENA_NE'); assert.match(state.zpravy.at(-1).text, /Pozdní zrušení nelze/);
});

test('AC-12 změna blokace_min se projeví bez změny kódu', async () => {
  state.cfg.blokace_min = 10;
  const rez = await P.zpracujZadost(skupina(12));
  const h = state.holds.find((x) => x.rezervace === rez.cislo);
  const min = (new Date(h.vyprsi_v) - new Date()) / 60000;
  assert.ok(min > 9 && min <= 10.1);
});

test('AC-14 audit obsahuje přechody stavů NOVA -> BLOKOVANA -> POTVRZENA', async () => {
  const rez = await P.zpracujZadost(zadost());
  const prechody = state.audit.filter((a) => a.rezervace === rez.cislo && a.novy_stav).map((a) => a.novy_stav);
  assert.deepEqual(prechody, ['NOVA', 'BLOKOVANA', 'POTVRZENA']);
  assert.ok(rez.potvrzeno && rez.vytvoreno);
});

test('NFR-08 výpadek e-mailu: 3 pokusy a stav CHYBA', async () => {
  state.cfg.simulovat_vypadek_emailu = true;
  const rez = await P.zpracujZadost(zadost());
  const z = state.zpravy.find((x) => x.rezervace === rez.cislo);
  assert.equal(z.stav, 'CHYBA'); assert.equal(z.pokusy, 3); assert.equal(rez.stav, 'POTVRZENA');
});
