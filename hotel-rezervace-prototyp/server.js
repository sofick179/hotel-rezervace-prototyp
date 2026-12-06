'use strict';
// HTTP server bez závislostí (pouze vestavěné moduly Node.js).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { state, KATEGORIE, reset, now, advance, today, HttpError } = require('./src/state');
const P = require('./src/process');
const S = require('./src/services');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const hostOf = (r) => state.hosts.find((h) => h.id === r.host_id);
function viewRez(r) {
  const holds = state.holds.filter((h) => h.rezervace === r.cislo && h.stav === 'AKTIVNI');
  return { ...r, host: hostOf(r), blokace_do: holds.length ? holds[0].vyprsi_v : null,
    zpravy: state.zpravy.filter((z) => z.rezervace === r.cislo).map((z) => ({ typ: z.typ, stav: z.stav })) };
}
function viewVyj(v) {
  const vek = Math.floor((now() - new Date(v.vytvoreno)) / 60000);
  let rez, zadost = null;
  if (v.typ === 'SKUPINA') rez = state.rez.find((r) => r.cislo === v.odkaz_id);
  else { zadost = state.zadosti.find((z) => z.id === v.odkaz_id); rez = state.rez.find((r) => r.cislo === zadost.rezervace); }
  return { ...v, vek_min: vek, eskalovano: v.stav === 'OTEVRENA' && vek >= state.cfg.eskalace_min, rezervace: viewRez(rez), zadost };
}

const KONTAKT = { nazev: 'Hotel Panorama (ukázková data)', adresa: 'Hlavní 1, 500 03 Hradec Králové', telefon: '+420 123 456 789',
  email: 'recepce@hotel-panorama.example', recepce: 'Recepce je otevřena nepřetržitě', prijezd: 'Příjezd od 14:00', odjezd: 'Odjezd do 11:00' };
const STAV_TEXT = {
  POTVRZENA: 'Rezervace je potvrzena. Potvrzení jsme odeslali na váš e-mail.',
  ZMENENA: 'Rezervace byla změněna.',
  ZRUSENA: 'Rezervace byla zrušena.',
  CEKA_NA_POSOUZENI: 'Žádost jsme přijali. Posuzuje ji naše rezervační oddělení a o výsledku vás budeme informovat e-mailem.',
  NEDOSTUPNA: 'V požadovaném termínu bohužel nemáme volné pokoje.',
  ZAMITNUTA: 'Žádost se nepodařilo potvrdit. Podrobnosti jsme poslali e-mailem.',
};
// Pohled hosta: pouze to, co host smí vidět (žádné interní údaje, kroky procesu, čísla pokojů ani audit).
function viewGuest(r) {
  const h = hostOf(r);
  return { cislo: r.cislo, stav: r.stav, stav_text: STAV_TEXT[r.stav] || r.stav, prijezd: r.prijezd, odjezd: r.odjezd,
    pocet_pokoju: r.pocet_pokoju, pocet_osob: r.pocet_osob, kategorie_id: r.kategorie_id, poznamka_hosta: r.poznamka_hosta,
    alternativy: r.alternativy || [], jmeno: h.jmeno, prijmeni: h.prijmeni, email: h.email, lze_menit: ['POTVRZENA', 'ZMENENA'].includes(r.stav) };
}
// Vstup od hosta: povoleny jen základní pole; kanál je vždy ONLINE; sleva, doklady a interní údaje se zahazují.
function vstupHosta(b) {
  const h = (b && b.host) || {};
  return { kanal: 'ONLINE', prijezd: b.prijezd, odjezd: b.odjezd, pocet_osob: b.pocet_osob, pocet_pokoju: b.pocet_pokoju, kategorie_id: b.kategorie_id,
    poznamka_hosta: b.poznamka_hosta, host: { jmeno: h.jmeno, prijmeni: h.prijmeni, email: h.email, telefon: h.telefon } };
}
const jeHotel = (role) => role === 'HOTEL';

const routes = [];
const add = (method, re, fn, roles = 'HOTEL') => routes.push({ method, re, fn, roles });

add('GET', /^\/api\/config$/, (m, b, q, role) => jeHotel(role)
  ? { config: state.cfg, kategorie: KATEGORIE, cas: now().toISOString(), dnes: today(), kontakt: KONTAKT }
  : { kategorie: KATEGORIE, dnes: today(), kontakt: KONTAKT }, 'ALL');
add('PUT', /^\/api\/config$/, (m, body) => {
  const c = state.cfg, e = {};
  for (const k of ['hranice_skupiny', 'hranice_rucni', 'blokace_min', 'zmena_dny', 'eskalace_min', 'max_sleva_oddeleni']) {
    if (body[k] === undefined) continue;
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < 0 || (k === 'hranice_skupiny' && n < 2)) e[k] = 'Neplatná hodnota.'; else c[k] = n;
  }
  if (body.simulovat_vypadek_emailu !== undefined) c.simulovat_vypadek_emailu = !!body.simulovat_vypadek_emailu;
  if (Object.keys(e).length) throw new HttpError(422, 'Neplatná konfigurace.', e);
  return { config: c };
});
add('POST', /^\/api\/reservations$/, async (m, body, q, role) => {
  if (jeHotel(role)) return viewRez(await P.zpracujZadost({ ...body, kanal: 'RECEPCE' }));
  return viewGuest(await P.zpracujZadost(vstupHosta(body)));
}, 'ALL');
add('GET', /^\/api\/reservations$/, (m, b, q) => {
  S.expireHolds();
  const t = (q.get('q') || '').toLowerCase();
  return state.rez.filter((r) => !t || r.cislo.toLowerCase().includes(t) || (hostOf(r).prijmeni + ' ' + hostOf(r).jmeno + ' ' + hostOf(r).email).toLowerCase().includes(t))
    .map(viewRez).reverse();
});
add('GET', /^\/api\/reservations\/([^/]+)$/, (m) => {
  const r = state.rez.find((x) => x.cislo === decodeURIComponent(m[1]));
  if (!r) throw new HttpError(404, 'Rezervace nenalezena.');
  return viewRez(r);
});
add('POST', /^\/api\/lookup$/, (m, body, q, role) => { const r = P.hledejRezervaci(body.cislo, body.email); return jeHotel(role) ? viewRez(r) : viewGuest(r); }, 'ALL');
add('POST', /^\/api\/change-requests$/, (m, body, q, role) => {
  const r = P.zadostOZmenu(body);
  if (jeHotel(role)) return { zadost: r.zadost, rezervace: viewRez(r.rezervace) };
  return { zadost: { auto: r.zadost.auto, stav: r.zadost.stav, typ: r.zadost.typ }, rezervace: viewGuest(r.rezervace) };
}, 'ALL');
add('GET', /^\/api\/exceptions$/, (m, b, q) => {
  S.expireHolds();
  const stav = q.get('stav');
  return state.vyjimky.filter((v) => !stav || v.stav === stav).map(viewVyj)
    .sort((a, b) => (b.eskalovano - a.eskalovano) || (a.vytvoreno < b.vytvoreno ? -1 : 1));
});
add('PUT', /^\/api\/exceptions\/(\d+)\/decision$/, (m, body) => { P.rozhodniVyjimku(m[1], body); return viewVyj(state.vyjimky.find((v) => v.id === Number(m[1]))); });
add('GET', /^\/api\/messages$/, () => [...state.zpravy].reverse());
add('GET', /^\/api\/audit$/, (m, b, q) => [...state.audit].filter((a) => !q.get('rezervace') || a.rezervace === q.get('rezervace')).reverse());
add('GET', /^\/api\/rooms$/, () => { S.expireHolds(); return state.rooms.map((r) => ({ ...r, obsazeni: state.holds.filter((h) => h.pokoj === r.cislo && (h.stav === 'PRIDELENA' || h.stav === 'AKTIVNI')).map((h) => ({ rezervace: h.rezervace, od: h.od, do: h.do, stav: h.stav })) })); });
add('POST', /^\/api\/admin\/reset$/, () => { reset(); return { ok: true }; });
add('POST', /^\/api\/admin\/advance$/, (m, body) => { const n = Number(body.minuty); if (!Number.isFinite(n) || n < 0) throw new HttpError(422, 'Neplatný počet minut.'); advance(n); S.expireHolds(); return { cas: now().toISOString() }; });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e6) reject(new HttpError(413, 'Příliš velký požadavek.')); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { reject(new HttpError(400, 'Neplatný JSON.')); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname.startsWith('/api/')) {
      const role = req.headers['x-role'] === 'HOTEL' ? 'HOTEL' : 'HOST';   // výchozí = host (nejnižší oprávnění)
      for (const r of routes) {
        const m = r.method === req.method && url.pathname.match(r.re);
        if (m) {
          if (r.roles !== 'ALL' && role !== 'HOTEL') throw new HttpError(403, 'Přístup je povolen pouze v režimu hotelu (zaměstnanec).');
          const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
          return send(200, await r.fn(m, body, url.searchParams, role));
        }
      }
      throw new HttpError(404, 'Neznámé API.');
    }
    const file = path.join(PUB, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { chyba: e.message, pole: e.details || null });
    console.error(e); send(500, { chyba: 'Interní chyba serveru.' });
  }
});

setInterval(() => S.expireHolds(), 5000).unref();   // automatické uvolnění vypršelých blokací (FR-07)

if (require.main === module) server.listen(PORT, () => console.log(`Rezervační systém běží na http://localhost:${PORT}`));
module.exports = server;
