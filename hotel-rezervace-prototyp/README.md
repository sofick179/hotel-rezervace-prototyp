# Rezervační systém hotelu – prototyp (Ú6)

Jednoduchá webová aplikace (Node.js bez externích závislostí), která realizuje model **TO-BE** z Ú4 a analytické zadání z Ú5:
jeden formulář pro oba kanály, jeden rezervační záznam, triáž, jedna kontrola dostupnosti s blokací pokojů, skupinové
rezervace (souběžné přidělení pokojů a výpočet slevy), fronta výjimek pro rezervační oddělení a změna / zrušení rezervace.

Tým: Sofiia Hatsenko, Hleb Piskun (skupina ZVA 28).

## Spuštění

Požadavky: Node.js 18 nebo novější (`node -v`). Instalace balíčků není potřeba.

```bash
npm start          # nebo: node server.js
```

Aplikace běží na <http://localhost:3000> (jiný port: `PORT=8080 npm start`; ve Windows PowerShell `$env:PORT=8080; npm start`).

Testy (29 automatických testů: akceptační kritéria AC-xx z Ú5, oddělení režimů host / hotel, údaje hosta):

```bash
npm test
```

> GitHub Pages aplikaci nespustí (potřebuje server Node.js). Repozitář proto obsahuje návod ke spuštění a testy.

## Dva režimy (nahoře vpravo „Zobrazit jako“)

| Režim | Co je dostupné |
|---|---|
| **Host (web hotelu)** | Nová rezervace (termín, počet osob a pokojů, kategorie, jméno, příjmení, e-mail, telefon, poznámka), změna nebo zrušení rezervace, kontakty hotelu. Žádná sleva, žádné interní údaje. |
| **Hotel (recepce a oddělení)** | Nová rezervace s plnou evidencí hosta (adresa, státní občanství, datum a místo narození, doklad, vízum, stravování, parkování, postýlka, bezbariérový pokoj, interní poznámka, požadovaná sleva), fronta výjimek, seznam rezervací s auditem, e-maily, pokoje, pravidla a demo nástroje. |

Oddělení režimů je vynuceno i na serveru: požadavky bez hlavičky `X-Role: HOTEL` se berou jako host a rozhraní pro zaměstnance odmítnou (403).
Přihlášení heslem prototyp nemá, režim se volí přepínačem. Počty osob a pokojů nelze zadat záporné ani nulové (formulář i server).

## Záložky

| Záložka | Režim | Vazba na Ú5 / TO-BE |
|---|---|---|
| Nová rezervace | host i hotel (různé formuláře) | UC-01, UC-02; H_tOnl, R1, S1–S11 |
| Změnit nebo zrušit rezervaci | host | UC-05; H_tCh, C0–C5 |
| Kontakty hotelu | host | – |
| Fronta oddělení | hotel | UC-03, UC-04; O1, O2 |
| Rezervace | hotel | FR-21 (kroky procesu, audit) |
| E-maily | hotel | S10, S11, C3, C4 (simulace) |
| Pokoje | hotel | S3 |
| Pravidla a demo | hotel | FR-20 |

## Pravidla (výchozí hodnoty, lze měnit v záložce Pravidla a demo)

- Skupina od **5** pokojů; ruční posouzení při více než **10** pokojích, nenalezeném sousedícím bloku nebo vyšší požadované slevě.
- Sleva skupiny: 5–9 pokojů 5 %, 10–19 pokojů 8 %, 20 a více 10 %.
- Blokace pokojů **15 min** (po vypršení se uvolní); výjimka čekající déle než **30 min** je označena jako eskalovaná.
- Změnu nebo zrušení lze vyřídit automaticky nejpozději **2 dny** před příjezdem u negrupové rezervace (zrušení, snížení počtu pokojů); změna termínu jde vždy do fronty oddělení.

## Ukázkové scénáře

0. V režimu **Host** zkuste vyplnit rezervaci a pak změnu / zrušení; v režimu **Hotel** vyplňte plnou kartu hosta včetně víza a otevřete ji v záložce Rezervace.
1. **Happy path:** Nová rezervace, 1 pokoj Standard, 2 osoby → stav POTVRZENA, kroky S1 → S2 → S3 → Gav → Gtype → S9 → S10, e-mail v záložce E-maily.
2. **Výjimka:** Nová rezervace, 12 pokojů Standard, 20 osob → CEKA_NA_POSOUZENI; ve Frontě oddělení schválit (volitelně upravit slevu) → POTVRZENA.
3. **Nedostupnost:** rezervovat všech 6 pokojů Deluxe a poté další Deluxe → NEDOSTUPNA, e-mail s alternativami.
4. **Vypršení blokace:** výjimka ze scénáře 2, v záložce Pravidla a demo „+ 16 min“, ve Frontě je vidět upozornění; schválení pokoje znovu zablokuje.

## Struktura

```
server.js            HTTP server a REST rozhraní (/api/...)
src/state.js         úložiště v paměti, konfigurace pravidel, čas
src/services.js      automatické kroky SRV-01 až SRV-11 (Service / Business Rule / Send Task)
src/process.js       řízení procesu podle TO-BE (brány, souběh, výjimky, změny)
public/              webové rozhraní (index.html, app.js, style.css)
test/                automatické testy (node:test)
docs/instructions.txt  zadání použité jako vstup pro AI
```

## Známá omezení prototypu

Data jsou jen v paměti (po restartu zmizí), e-maily se pouze simulují, režimy host / hotel se přepínají bez hesla (NFR-03 jen částečně), služby SRV-xx jsou funkce uvnitř serveru
(nejsou samostatná REST rozhraní). Podrobně viz protokol ověření.
