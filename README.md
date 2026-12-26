# Paper Trading Bot

A paper trading app with a local dashboard, built with Node.js, TypeScript and React. It follows real market prices, but every order is simulated on your own machine. No real money is involved.

> For learning and simulation only. This is not financial advice.

*Magyar leírás: [lejjebb](#paper-trading-bot--dashboard)*

## Features

- Live crypto prices from Bybit or Binance over WebSocket, or a synthetic feed for quick testing
- Optional daily US stock and ETF data from Alpaca (read-only)
- Separate virtual portfolios for intraday, swing and long-term DCA (dollar-cost averaging) strategies, plus a cash reserve
- Fees, slippage, stop-loss and take-profit in the simulated broker
- SQLite ledger with FIFO lots, so state survives a restart
- React dashboard with price charts, portfolio values, orders and a DCA versus buy-and-hold backtest
- Live execution is blocked on purpose: `--execution=live` stops with an error

## Tech stack

- Backend: Node.js, TypeScript, Fastify, WebSocket, SQLite, Zod, Pino
- Frontend: React, Vite, Lightweight Charts
- Tests: Node.js test runner

## Getting started

You need Node.js 20 or newer and a recent version of pnpm.

```bash
pnpm install
cp .env.example .env
pnpm check        # type check and tests
pnpm build
pnpm start:test   # synthetic data
pnpm start        # live prices, simulated orders
```

The dashboard runs at `http://127.0.0.1:3000`. API keys are only needed for the optional Alpaca data, and they belong in the `.env` file, which Git ignores.

---

# Paper Trading Bot + Dashboard

Moduláris Node.js + TypeScript paper-trading alkalmazás helyi React dashboarddal. Publikus Bybit/Binance kriptoárakat, opcionálisan pedig Alpaca részvény/ETF piaci adatot fogad; minden megbízást helyben, virtuálisan hajt végre.

> Oktatási célú szimulációs szoftver, nem pénzügyi tanács és nem production végrehajtórendszer.

## Biztonsági modell és módok

A piaci adat forrása és a végrehajtás módja külön beállítás:

```powershell
# Gyorsított szintetikus adat + paper végrehajtás
pnpm start:test

# Élő publikus adat + paper végrehajtás
pnpm start

# Ugyanez explicit formában
node dist/index.js --market=live --execution=paper
```

A régi `-test` és `--test` kapcsoló továbbra is használható. A `--execution=live` szándékosan hibával leáll: valós megbízás csak egy később kiválasztott, külön hitelesített brókeradapterrel kerülhet be. A dashboard nem tartalmaz kereskedést indító végpontot vagy gombot.

## Telepítés és indítás

Node.js 20 vagy újabb szükséges. A pnpm a Node Corepack segítségével aktiválható:

```powershell
corepack enable
corepack prepare pnpm@latest --activate
pnpm install
Copy-Item .env.example .env
pnpm check
pnpm build
pnpm start:test
```

Ezután a felület: `http://127.0.0.1:3000`. A bot a böngészőtől független folyamat, tehát a lap bezárásakor is automatikusan kereskedik tovább. A terminálban `Ctrl+C` állítja le szabályosan.

Fejlesztéskor két terminál használható:

```powershell
# backend, gyorsított tesztadat
pnpm dev:test

# React/Vite frontend
pnpm dev:web
```

A Vite felület címe ilyenkor `http://127.0.0.1:5173`; az API-t és WebSocketet a backendhez proxyzza.

## Portfóliók és kis induló tőke

Az alapértelmezett paper tőke 100 USD, nagyjából néhány tízezer forintos nagyságrend. A tőke egymástól elszigetelt keretekre oszlik:

- 10% napon belüli SMA stratégia;
- 15% swing SMA stratégia;
- 50% hosszú távú DCA;
- 25% érintetlen USD/USDT tartalék.

Az arányok a `.env` fájlban állíthatók, összegüknek pontosan 100%-nak kell lennie:

```env
INITIAL_BALANCE_USDT=100
PORTFOLIO_ALLOCATIONS=intraday:10,swing:15,dca:50,reserve:25
```

A stratégiai megbízásméret százalékos, ezért kisebb vagy nagyobb tőkéhez is igazodik. Minden portfólió csak a saját pénzét használhatja.

## DCA korlátok

A DCA alapja havi, időzített vásárlás. Nagyobb esésnél engedhet egy kisebb extra vételt, de nem korlátlan „átlagolást”:

- a DCA keret 10%-a használható egy havi normál vásárlásra;
- legalább 20% készpénznek meg kell maradnia a DCA portfólióban;
- a figyelt eszköz legfeljebb a DCA portfólió 80%-át teheti ki;
- 90 gyertyás csúcshoz képest 15%-os esés aktiválhat 0,5-szeres extra vételt;
- havonta legfeljebb egy extra esési vétel történhet;
- 5 USD alatt nem jön létre megbízás.

A `DCA_TARGET_PROFIT_PERCENT=15` jelenleg figyelt cél, nem automatikus teljes eladás. A hosszú távú magpozíciót a bot nem számolja fel egyetlen küszöb átlépése miatt.

Tesztmódban a havi várakozás helyett a `DCA_TEST_FREQUENCY_CANDLES` gyorsítja az ütemezést. Élő adatnál a `DCA_INTERVAL=1d` napi gyertyáit használja.

## Tartós napló és újraindítás

A `data/trading.db` SQLite adatbázisban tartósan megmarad:

- a készpénz főkönyve;
- minden virtuális teljesülés és díj;
- a vásárlási lotok, maradék mennyiségük és FIFO költségalapjuk;
- a DCA állapota;
- a nyitott pozíciók és függő limit megbízások visszaállításához szükséges adatok;
- a futási munkamenetek napi bontása;
- a portfóliónkénti számlaérték és a chartok előzménye.

A pénzügyi főkönyv és a nyitott lotok nem kerülnek automatikus törlésre. A nagy tömegű piaci és technikai adatok korlátozott ideig maradnak meg: az 1 perces gyertyák alapból 180 napig, az 1 órásak 1095 napig, az események 30 napig, a számlaérték-adatok 365 napig. A frontend egyszerre csak néhány ezer pontot tart memóriában.

A Pino technikai napló a `logs/` mappába kerül, naponta vagy 25 MB-onként rotálódik; alapból legfeljebb 14 napot és összesen 200 MB-ot tart meg.

## Dashboard

A helyi felület mutatja:

- az indítás óta eltelt, a mai és az összes naplózott futásidőt;
- napi futásidő–eredmény táblázatot;
- USD számlaértéket ECB/fallback EUR és HUF átszámítással;
- a négy elkülönített portfólió készpénzét, értékét és eredményét;
- gyertya-, volumen- és SMA chartokat;
- a DCA átlagos bekerülési árát és beállított korlátait;
- nyitott pozíciókat, Stop-Loss/Take-Profit szinteket és virtuális megbízásokat;
- tárolt gyertyákon futó DCA–buy-and-hold backtestet, hozammal és maximális visszaeséssel.

A backtest összehasonlító modell, nem jövőbeli ígéret. Díjat és csúszást számol, de az eredmény az adatminőségtől és a leegyszerűsített feltételezésektől függ.

## Részvények, ETF és S&P 500

Az opcionális Alpaca adapter kizárólag olvasási célú napi amerikai részvény/ETF adatot ad a helyi paper motorhoz. Például az S&P 500 közvetlen indexe helyett a kereskedhető `SPY` ETF figyelhető:

```env
EQUITY_SYMBOLS=SPY,VTI
ALPACA_API_KEY=...
ALPACA_SECRET_KEY=...
EQUITY_POLL_MINUTES=15
```

Kulcs nélkül az adapter kikapcsolva marad, a kriptobot működését nem akadályozza. Az API-kulcsokat a `.env` fájl tartalmazza, amelyet a Git figyelmen kívül hagy. Az adapter nem küld Alpaca-megbízást.

## Fontos konfiguráció

A teljes minta a `.env.example` fájlban található. A legfontosabb összefüggések:

- `STRATEGY_INTERVAL`, `SWING_INTERVAL` és `DCA_INTERVAL` szerepeljen az `INTERVALS` listában;
- a gyors SMA periódus legyen kisebb a lassúnál;
- a portfólióarányok összege 100 legyen;
- a `DISPLAY_CURRENCIES` csak megjelenítést érint, a főkönyv USD-alapú;
- a `DCA_SCHEDULE_DAY` 1–28 közötti nap lehet.

## Fő modulok

- `src/feeds/`: Bybit/Binance WebSocket, history, szintetikus feed és opcionális Alpaca adapter.
- `src/engine/`: long-only PaperBroker és elkülönített PortfolioManager.
- `src/strategies/`: intraday/swing SMA, időalapú DCA és eseményvezérelt futtatás.
- `src/database/`: SQLite history, append-orientált pénzügyi főkönyv, lotok és runtime heartbeat.
- `src/backtest/`: DCA–buy-and-hold összehasonlítás.
- `src/api/`: helyi REST és valós idejű WebSocket dashboard API.
- `web/`: React + Vite + Lightweight Charts frontend ugyanabban a repóban.
