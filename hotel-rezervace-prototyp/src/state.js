'use strict';
// Datové úložiště v paměti (prototyp) + konfigurace pravidel + pomocné funkce pro čas.

const KATEGORIE = [
  { id: 'STD', nazev: 'Standard', kapacita: 2 },
  { id: 'DLX', nazev: 'Deluxe', kapacita: 3 },
];

function defaultConfig() {
  return {
    hranice_skupiny: 5,     // od kolika pokojů jde o skupinu (FR-05)
    hranice_rucni: 10,      // nad kolik pokojů je nutné ruční posouzení (FR-11)
    blokace_min: 15,        // doba blokace pokojů v minutách (FR-07)
    zmena_dny: 2,           // lhůta pro automatickou změnu / zrušení ve dnech (FR-17)
    eskalace_min: 30,       // po kolika minutách se výjimka označí jako eskalovaná
    max_sleva_oddeleni: 15, // nejvyšší sleva, kterou může oddělení nastavit
    slevy: [
      { od: 5, do: 9, procent: 5 },
      { od: 10, do: 19, procent: 8 },
      { od: 20, do: null, procent: 10 },
    ],
    simulovat_vypadek_emailu: false,
  };
}

const state = {};

function reset() {
  state.cfg = defaultConfig();
  state.rooms = [];
  // Standard: patra 1-3, po 8 pokojích; Deluxe: 4. patro, 6 pokojů
  for (let p = 1; p <= 3; p++) for (let i = 1; i <= 8; i++)
    state.rooms.push({ id: state.rooms.length + 1, cislo: p * 100 + i, patro: p, kategorie_id: 'STD', aktivni: true });
  for (let i = 1; i <= 6; i++)
    state.rooms.push({ id: state.rooms.length + 1, cislo: 400 + i, patro: 4, kategorie_id: 'DLX', aktivni: true });
  state.hosts = [];
  state.rez = [];
  state.holds = [];
  state.zadosti = [];
  state.vyjimky = [];
  state.zpravy = [];
  state.audit = [];
  state.seq = { rez: 0, hold: 0, host: 0, zadost: 0, vyj: 0, zprava: 0, audit: 0 };
  state.offsetMs = 0;
}
reset();

function now() { return new Date(Date.now() + state.offsetMs); }
function advance(minuty) { state.offsetMs += minuty * 60000; }
function today() { return now().toISOString().slice(0, 10); }
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
function overlap(aOd, aDo, bOd, bDo) { return aOd < bDo && bOd < aDo; }

function audit(rez, udalost, stary, novy, puvodce) {
  state.audit.push({
    id: ++state.seq.audit, rezervace: rez ? rez.cislo : null, cas: now().toISOString(),
    puvodce: puvodce || 'SYSTEM', udalost, stary_stav: stary || null, novy_stav: novy || null,
  });
}
function setStav(rez, novy, udalost, puvodce) {
  const stary = rez.stav; rez.stav = novy; audit(rez, udalost || 'Změna stavu', stary, novy, puvodce);
}

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

module.exports = { state, KATEGORIE, reset, now, advance, today, addDays, daysBetween, overlap, audit, setStav, HttpError };
