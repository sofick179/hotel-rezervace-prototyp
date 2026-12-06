'use strict';
// Testy rozhraní: oddělení režimu host (web) a hotel (zaměstnanec) + doplňující údaje hosta.
const test = require('node:test');
const assert = require('node:assert/strict');
const server = require('../server');
const { reset, today, addDays } = require('../src/state');

let base;
test.before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
test.after(() => server.close());
test.beforeEach(() => reset());

async function call(role, method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Role': role }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}
const zaklad = (o = {}) => ({
  prijezd: addDays(today(), 10), odjezd: addDays(today(), 12), pocet_osob: 2, pocet_pokoju: 1, kategorie_id: 'STD',
  host: { jmeno: 'Jana', prijmeni: 'Nováková', email: 'jana@example.cz', telefon: '777123456' }, ...o,
});

test('Host nemá přístup k interním rozhraním (403)', async () => {
  for (const [m, p] of [['GET', '/api/exceptions'], ['GET', '/api/messages'], ['GET', '/api/audit'], ['GET', '/api/reservations'],
    ['GET', '/api/rooms'], ['POST', '/api/admin/reset'], ['PUT', '/api/config'], ['PUT', '/api/exceptions/1/decision']]) {
    const r = await call('HOST', m, p, m === 'GET' ? undefined : {});
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  assert.equal((await call('HOTEL', 'GET', '/api/exceptions')).status, 200);
});

test('Host bez hlavičky roli dostane nejnižší oprávnění; konfigurace pravidel se hostovi nezobrazí', async () => {
  const r = await fetch(base + '/api/exceptions'); assert.equal(r.status, 403);
  const c = await call('HOST', 'GET', '/api/config');
  assert.equal(c.status, 200); assert.equal(c.data.config, undefined); assert.ok(c.data.kontakt);
  assert.ok((await call('HOTEL', 'GET', '/api/config')).data.config);
});

test('Host: odpověď bez interních údajů, kanál ONLINE, sleva a doklady se ignorují', async () => {
  const r = await call('HOST', 'POST', '/api/reservations', zaklad({
    kanal: 'RECEPCE', pozadovana_sleva: 50, interni_poznamka: 'tajné', pocet_pokoju: 6, pocet_osob: 6,
    host: { jmeno: 'Jana', prijmeni: 'Nováková', email: 'jana@example.cz', telefon: '777123456', doklad_typ: 'PAS', doklad_cislo: 'AB123456', viza_vyzadovana: true },
    poznamka_hosta: 'Prosím tiché pokoje',
  }));
  assert.equal(r.status, 200);
  for (const k of ['kroky', 'pokoje', 'sleva_procent', 'duvod_vyjimky', 'interni_poznamka', 'host', 'pozadovana_sleva']) assert.equal(r.data[k], undefined, k);
  assert.equal(r.data.stav, 'POTVRZENA'); assert.ok(r.data.stav_text);
  const vnitrni = (await call('HOTEL', 'GET', '/api/reservations')).data[0];
  assert.equal(vnitrni.kanal, 'ONLINE'); assert.equal(vnitrni.pozadovana_sleva, null); assert.equal(vnitrni.interni_poznamka, null);
  assert.equal(vnitrni.host.doklad_cislo, undefined); assert.equal(vnitrni.poznamka_hosta, 'Prosím tiché pokoje');
  assert.equal(vnitrni.sleva_procent, 5);       // sleva jen podle pravidel, ne podle přání hosta
});

test('Host: záporné a nulové počty osob a pokojů se odmítnou', async () => {
  for (const [osob, pokoju, pole] of [[-2, 1, 'pocet_osob'], [2, -1, 'pocet_pokoju'], [0, 1, 'pocet_osob'], [2, 0, 'pocet_pokoju'], [2, 1.5, 'pocet_pokoju']]) {
    const r = await call('HOST', 'POST', '/api/reservations', zaklad({ pocet_osob: osob, pocet_pokoju: pokoju }));
    assert.equal(r.status, 422, `${osob}/${pokoju}`); assert.ok(r.data.pole[pole]);
  }
});

test('Host: vyhledání a změna vrací jen pohled hosta', async () => {
  const v = await call('HOST', 'POST', '/api/reservations', zaklad());
  const l = await call('HOST', 'POST', '/api/lookup', { cislo: v.data.cislo, email: 'jana@example.cz' });
  assert.equal(l.status, 200); assert.equal(l.data.kroky, undefined); assert.equal(l.data.pokoje, undefined); assert.equal(l.data.lze_menit, true);
  const z = await call('HOST', 'POST', '/api/change-requests', { cislo: v.data.cislo, email: 'jana@example.cz', typ: 'ZRUSENI' });
  assert.equal(z.status, 200); assert.equal(z.data.zadost.auto, true); assert.equal(z.data.rezervace.stav, 'ZRUSENA'); assert.equal(z.data.rezervace.kroky, undefined);
  assert.equal((await call('HOST', 'POST', '/api/lookup', { cislo: v.data.cislo, email: 'jina@example.cz' })).status, 404);
});

test('Hotel: uloží všechny údaje hosta, doklady, vízum a podrobnosti pobytu', async () => {
  const r = await call('HOTEL', 'POST', '/api/reservations', zaklad({
    kanal: 'ONLINE', stravovani: 'SNIDANE', cas_prijezdu: '22:30', parkovani: true, postylka: true, bezbarierovy: false,
    interni_poznamka: 'VIP host', poznamka_hosta: 'Alergie na peří',
    host: { jmeno: 'Ivan', prijmeni: 'Petrov', email: 'ivan@example.com', telefon: '+420777111222', ulice: 'Tverskaja 5', mesto: 'Moskva', psc: '125009', zeme: 'Rusko',
      statni_obcanstvi: 'Ruská federace', datum_narozeni: '1985-03-14', misto_narozeni: 'Petrohrad', doklad_typ: 'PAS', doklad_cislo: 'RU1234567',
      viza_vyzadovana: true, viza_cislo: 'CZ998877', viza_platnost: addDays(today(), 60) },
  }));
  assert.equal(r.status, 200); assert.equal(r.data.kanal, 'RECEPCE'); assert.ok(r.data.kroky.length > 0);
  assert.equal(r.data.stravovani, 'SNIDANE'); assert.equal(r.data.parkovani, true); assert.equal(r.data.postylka, true); assert.equal(r.data.interni_poznamka, 'VIP host');
  const h = r.data.host;
  assert.equal(h.statni_obcanstvi, 'Ruská federace'); assert.equal(h.doklad_cislo, 'RU1234567'); assert.equal(h.viza_cislo, 'CZ998877');
  assert.equal(h.datum_narozeni, '1985-03-14'); assert.equal(h.zeme, 'Rusko'); assert.equal(h.viza_vyzadovana, true);
});

test('Hotel: validace dokladů, víza a data narození', async () => {
  const host = { jmeno: 'Ivan', prijmeni: 'Petrov', email: 'ivan@example.com', telefon: '+420777111222' };
  const chyba = async (extra) => (await call('HOTEL', 'POST', '/api/reservations', zaklad({ host: { ...host, ...extra } })));
  let r = await chyba({ viza_vyzadovana: true });
  assert.equal(r.status, 422); assert.ok(r.data.pole['host.viza_cislo'] && r.data.pole['host.viza_platnost']);
  r = await chyba({ viza_vyzadovana: true, viza_cislo: 'CZ998877', viza_platnost: addDays(today(), 11) });      // končí před odjezdem
  assert.equal(r.status, 422); assert.match(r.data.pole['host.viza_platnost'], /po celou dobu pobytu/);
  r = await chyba({ doklad_cislo: 'AB' }); assert.equal(r.status, 422); assert.ok(r.data.pole['host.doklad_cislo'] && r.data.pole['host.doklad_typ']);
  r = await chyba({ datum_narozeni: addDays(today(), 5) }); assert.equal(r.status, 422); assert.ok(r.data.pole['host.datum_narozeni']);
  r = await chyba({ datum_narozeni: '1990-01-01', doklad_typ: 'OP', doklad_cislo: '123456789' }); assert.equal(r.status, 200);
});

test('Hotel: kanál se vždy nastaví na RECEPCE a sleva přání se promítne do ruční kontroly', async () => {
  const r = await call('HOTEL', 'POST', '/api/reservations', zaklad({ pocet_pokoju: 6, pocet_osob: 6, pozadovana_sleva: 12 }));
  assert.equal(r.data.kanal, 'RECEPCE'); assert.equal(r.data.stav, 'CEKA_NA_POSOUZENI'); assert.match(r.data.duvod_vyjimky, /vyšší sleva/);
});
