# Lingorm Map

Lingorm 曼谷踩點地圖 — An interactive map of Bangkok locations spotted in Lingorm's content. Built as a vanilla JavaScript + Vite static site, deployed on Netlify. TypeScript is used only as a development-time, no-emit `checkJs`/JSDoc checker; the application remains JavaScript.

🌐 **Live:** https://lingorm-map.netlify.app

---

## Features

- Map-first layout in the style of a maps app: full-screen map, floating search bar with one-tap exchange / collection / category chips, a draggable bottom sheet on phones (peek / half / full) and a collapsible side panel on desktop
- Guide card that opens once for everyone: what the map collects, what its symbols and labels mean, four places to start, and a way to Fan Resources; it can be reopened from the side menu
- Interactive map with consistent brand-color emoji category markers
- Card list with search, category, label (stored as `Type`), destination, and favorites filters; the full filter set lives in one Filters sheet
- Country-grouped destination multi-select with persisted choices and automatic map fitting
- Place detail view (replaces the map InfoWindow / InfoBubble popups) with Navigate, Save, Open in Google Maps and Share; `?place=<slug>` links preserve the selected place on reload, with browser Back / Forward navigation
- zh / en bilingual UI with one-click toggle
- Light / dark theme
- Bilingual Fan Resources dialog, grouped by topic, with Abu Chicken Kwong (epoh)’s Google Maps list and source attribution, LingOrm Fanpage, its schedule shortcut, LOism, LingOrmNews, LingOrm Pics, LingOrm Music Archive, LingOrm · Feed Your Mind, and a guide to fan terms
- Low-friction issue reporting via Netlify Forms
- Side menu for home reset, language, theme, the guide, Fan Resources, changelog, issue reporting and Add to Home Screen
- Installable to the home screen through a web app manifest (no service worker, so it stays a normal web app on the same URL and never serves cached location data)
- Google Maps primary; HERE Maps fallback if Google Maps is unavailable
- Analytics via Google Tag Manager (GTM-NVNXGP44) + GA4 (G-31MF79LHFM)
- SuperRich Thailand currency-exchange overlay: 26 branches that appear when the visitor chooses 換匯 / Currency Exchange or searches for them, with USD 50/100 (combined when equal) / TWD buying rates updated every 30 minutes from 08:00 to 22:30 Thailand time and best-rate sorting when quotes are available (rate fetching is gated behind a runtime control flag — see [note/LOCAL_TESTING.md](note/LOCAL_TESTING.md#換匯功能上線與維運手冊))

SuperRich 1965（橘標）沿用同一個「換匯」標籤、卡片與排序選單，提供
USD／TWD 指定面額買入價、橘色 marker／群聚，以及地點資訊面板。
兩品牌的卡片與地點資訊面板採用相同版型：精簡品牌名稱、面額與更新時間；「非即時匯率」聲明與官網連結
只在地點資訊面板顯示，清單卡片保持精簡；
綠標 USD 50、100 同價時合併顯示 USD 50/100，異價或缺價時分開；橘標固定顯示 USD 50/100。
兩品牌 TWD 各自保留指定面額。頁面自動只讀快取，不會向官網取價；
卡片不提供單店刷新按鈕。有效期與綠標相同，排序選單旁統一說明只比較所選品牌
已有有效報價的分店。38 家橘標位置由 Notion 管理；報價由 GitHub Actions
（Python 傳輸，寫入 Netlify Blobs）更新。Netlify 的輕量定時函式以
`7,37 1-15 * * *` 派送 GitHub workflow，泰國 08:07～22:37 每半小時一輪；
不再依賴 GitHub cron。GitHub runner 仍可能排隊或取價失敗，報價依原有效期到期。
`workflow_dispatch` 保留手動維運。
匯率更新時間固定標示泰國時間；每日排程時段只在缺價時與已知狀態一起顯示。換匯情境中無有效報價時，
排序選單保留並說明暫時不可用。地點載入失敗提供保留搜尋與篩選的重試入口；
快捷篩選列可左右滑動（滑鼠用滾輪），清單操作按鈕至少 44×44px，並允許頁面縮放。
兩品牌分店面板在 USD（綠標 USD 100、橘標 USD 50/100）與 TWD 都有有效報價時，
比較帶美金或台幣。未填匯率時會提示「換 USD 1,000，如果每美元成本（含手續費）低於 NT$32.35，帶美金通常較划算。」
綠標兩種面額價格不同或缺 USD 50 報價時，提示會註明「全用百元鈔」。在地點資訊面板按
「試算買美金的成本（含手續費）」開啟對話框（桌機置中、手機底部 sheet），依銀行櫃檯順序填入要換多少美金
（選填，50 的倍數，預設 USD 1,000）、銀行匯率 1 USD = ? TWD（必填）、銀行另收的手續費（選填，NT$），
並即時顯示「你的成本」台幣總額。比較帶這筆美金，與帶同樣台幣總額（含手續費）各換到多少泰銖。
儲存後短暫提示「已儲存在這台裝置，所有分店都用這組數字比較。」（瀏覽器拒絕寫入時改為「只在這次瀏覽有效，重新整理後不會保留。」），面板與清單卡片都顯示同一句結論，例如「帶美金較划算・換 USD 1,000 多 ฿104」；
地點資訊面板另列「你的成本：USD 1,000 = NT$32,200」與修改按鈕；標題旁的 ⓘ 開啟「怎麼算？」，用該分店的
現鈔買入價（標明採用的面額）逐步算出你的成本、兩條路線、差額與分界點。
綠標的 USD 100 與 USD 50 鈔各用各自的買入價，分店沒有 USD 50 報價時直接說明無法比較；「怎麼算？」開著時會隨報價更新、
到期與設定變更一起重算。設定以單一 JSON 紀錄存本機（`localStorage` 鍵 `fx_usd_compare`）；
對話框開著時另一個分頁儲存，只更新還沒動過的欄位。
計算為純前端整數運算，不新增 API。
Netlify 提供派送、橘標只讀 API 與 Blobs；舊 Python collector／worker、建置與專用控制 CLI 已退役。
2026-10-24 的 Netlify 正式驗收保留在[歷史上線紀錄](docs/archive/exchange-rates/releases/superrich1965-netlify-pr18-release-2026-10-24.zh-TW.md)。
每輪取價先驗證實際發布的 ready／main／production 部署，固定該輪 deploy 與 SHA；
網站換版不再需要人工更新 GitHub SHA variable，執行中換版則停止來源工作與發布。
橘標目前只使用逐店快取；舊完整快照 API、輪詢與本機取價 CLI 已退役。綠標仍使用完整快照。

維護入口：[文件索引](docs/README.md)、[匯率資料契約](docs/exchange-rate-contract.zh-TW.md)、
[Netlify 快取維運](docs/superrich1965-netlify-runbook.zh-TW.md)、
[Actions 排程與維運](docs/superrich1965-actions-runbook.zh-TW.md)。

---

## Architecture

The app is a static site with Netlify Functions for map configuration, the location
snapshot, and cached exchange rates. Browser state holds filters and displayed
quotes; Netlify Blobs persist rate controls and quotes. SuperRich Thailand uses its
Netlify collector. SuperRich 1965 is collected by a main-only GitHub Actions workflow
(Python transport, writes Netlify Blobs), dispatched by a Netlify Scheduled Function
at `7,37 1-15 * * *`, with `workflow_dispatch` for manual operations. The dispatcher
uses a dedicated repository-scoped GitHub credential and never contacts the rate source.
Each run pins the verified published main/production deploy and stops if it changes.
Netlify also hosts the orange cache APIs and persistent Blobs; the old Python
background collector and Python build packaging remain retired.
Public orange-rate APIs only read cached data; they never dispatch source work.
The [documentation index](docs/README.md) separates current operations from archived rollout records.

### Boot sequence

On page load, `main.js` kicks off two parallel flows:

1. **Data flow** — `loadLocations()` calls `/api/locations`, which serves the committed Notion export snapshot (`DATA_SOURCE=notion`, the only supported value). The response is tokenised by `data/csv-parser.js`, normalised into a flat array, and stored in `core/state.js`. Once loaded, `rebuild()` triggers `ui/render.js` (card list + filters) and `map/map.js` (place markers).

2. **Map flow** — `loadMapScript()` calls `/api/config` to retrieve the browser SDK configuration, including the Google Maps API key and Map ID. These values are not bundled into `dist/`, but they are visible to browser users because the Google Maps and HERE JavaScript SDKs require them client-side. The app injects the Google Maps JS script; if that fails or the Google configuration is absent, it falls back to the HERE Maps JS API. The selected provider initializes through `initWithGoogle()` or `initWithHere()`, then places markers via `buildMarkers()`.

```mermaid
flowchart TD
    subgraph Browser["Browser"]
        MAIN["main.js\nboot + event wiring"]
        STATE[("core/state.js\nshared state")]
        I18N["core/i18n.js\ntranslations"]
        CSV["data/csv-parser.js\npure CSV functions"]
        RENDER["ui/render.js\ncard list · place detail · filters"]
        MAP["map/map.js\nmap init · markers"]
        COORD["app/app-coordinator.js\nfilter/map · language orchestration"]
        UI["ui/ui.js\ntheme · share · snackbar"]
        PANEL["ui/bottom-sheet.js · side-panel.js\nplace-detail.js · side-menu.js"]
        FORMS["features/forms.js\nissue report · data loading"]
        SUBMIT["services/submit.js\nNetlify Forms POST"]
        FAV["features/favorites.js\nlocal favorites"]
    end

    subgraph Netlify_Fn["Netlify Functions"]
        CFG["/api/config\nreturns Maps key + Map ID"]
        LOC["/api/locations\nselects location snapshot"]
    end

    NOTION[("Notion export\ndata/locations.csv")]
    GMAPS["Google Maps JS API"]
    HERE["HERE Maps JS API\n(fallback)"]
    NFORMS[("Netlify Forms\nsubmission storage")]
    GTM["GTM → GA4\nanalytics"]

    MAIN -->|"boot"| UI
    MAIN -->|"orchestrates interactions"| COORD
    MAIN -->|"boot"| FORMS
    MAIN -->|"boot"| FAV
    MAIN -->|"loadLocations"| LOC
    NOTION -->|"DATA_SOURCE=notion"| LOC
    LOC -->|"raw CSV"| CSV
    CSV -->|"rows"| STATE
    STATE -->|"data"| RENDER
    STATE -->|"data"| MAP
    COORD -->|"filter/list updates"| RENDER
    COORD -->|"marker sync"| MAP
    COORD -->|"results / place panel"| PANEL
    MAP -->|"insets for centring · fit"| PANEL

    MAIN -->|"loadMapScript"| CFG
    CFG -->|"key + mapId"| GMAPS
    GMAPS -->|"success"| MAP
    CFG -->|"fallback"| HERE
    HERE -->|"fallback init"| MAP

    MAIN -->|"opens"| FORMS
    FORMS -->|"doNetlifySubmit"| SUBMIT
    SUBMIT -->|"HTTP POST"| NFORMS

    GTM -.->|"script tag in index.html"| MAIN
    I18N -.->|"imported by all modules"| MAIN
```

**Module import graph** (static dependencies):

```mermaid
graph LR
    MAIN["main.js"]
    STATE[("core/state.js")]
    I18N["core/i18n.js"]
    CSV["data/csv-parser.js"]
    RENDER["ui/render.js"]
    MAP["map/map.js"]
    COORD["app/app-coordinator.js"]
    UI["ui/ui.js"]
    DEST["features/destination-filter.js"]
    COLL["features/collection-info.js"]
    TAX["data/destinations.js"]
    FORMS["features/forms.js"]
    SUBMIT["services/submit.js"]
    FAV["features/favorites.js"]
    WHATS["features/whats-new.js"]
    GUIDE["features/guide.js"]

    MAIN --> STATE & I18N & RENDER & UI & FORMS & MAP & COORD & FAV & DEST & WHATS
    MAIN --> COLL & GUIDE
    COORD --> I18N & RENDER & MAP & DEST & WHATS
    MAP --> STATE & UI & RENDER
    RENDER --> STATE & I18N & UI
    UI --> STATE & I18N
    DEST --> STATE & I18N & TAX
    FORMS --> STATE & I18N & CSV & SUBMIT
    SUBMIT --> I18N
    FAV --> STATE & RENDER & COORD
    WHATS --> I18N
```

### Module responsibilities

| Module | Role |
|--------|------|
| `main.js` | Entry point — boot sequence and all event listener wiring |
| `app/app-coordinator.js` | Application orchestration for filter/map synchronization and language changes |
| `core/state.js` | Single mutable object shared across modules |
| `core/i18n.js` | zh/en translations and the `t()` helper |
| `data/csv-parser.js` | CSV tokeniser + `parseCSV` + `normalizeStatus` (pure functions) |
| `data/destinations.js` | Canonical country and destination taxonomy |
| `data/location-search.js` | Query matching and ranking across names, labels, and notes |
| `data/chinese-variants.js` | Traditional → Simplified table, loaded on the first Chinese search |
| `services/submit.js` | Shared Netlify Forms POST and feedback reset |
| `map/map.js` | Google / HERE map init, marker synchronization, selection clearing, and theme sync |
| `map/viewport.js` | Map insets from the floating UI; centring and fit padding inside the uncovered map area; deferred focus until a provider is ready |
| `map/map-globals.d.ts` | Ambient types for dynamically loaded Google and HERE SDK globals |
| `features/destination-filter.js` | Destination multi-select UI, country grouping, and persisted selection |
| `features/collection-info.js` | Label guide hover, focus, click, and dismissal behavior |
| `features/filter-chips.js` | Chip row that mirrors the filter selects: exchange first, then collections, then categories; a mouse wheel scrolls it sideways |
| `features/filter-sheet.js` | All-filters dialog (bottom sheet on mobile, centered on desktop) and the Filters badge |
| `features/install-app.js` | Add to Home Screen menu entry: browser install prompt when offered, otherwise platform hint |
| `features/favorites.js` | Favorite persistence, toggle behavior, and resolving a `?favs=` link |
| `features/shared-favorites.js` | Banner that offers to add or skip the places in a `?favs=` link |
| `features/forms.js` | Issue report modal, validation, and location-data loading |
| `features/changelog-data.js` | Shared bilingual changelog release data |
| `features/whats-new.js` | Three-item changelog modal preview state and rendering |
| `features/guide.js` | "How to use" dialog: opens once in every browser, reopens from the side menu, and applies the starting filter they pick |
| `changelog-page.js` | Full changelog page rendering, language, and theme controls |
| `ui/render.js` | Card list HTML, place detail content, place selection, and map-independent filter rendering |
| `ui/ui.js` | Theme primitives, snackbar, nearby places around the user, navigation, and place sharing |
| `ui/layout.js` | Shared 700px mobile breakpoint |
| `ui/bottom-sheet.js` | Mobile results sheet: snap points, drag gestures, tapping the header to open the list, CSS geometry variables |
| `ui/side-panel.js` | Desktop side panel collapse |
| `ui/place-detail.js` | Results ↔ place detail view switching inside the panel |
| `ui/side-menu.js` | Navigation drawer dialog |
| `ui/modal-dialog.js` | Backdrop dismissal for the guide, issue report and What's New dialogs |

### Key constraints

- **Keep secrets server-side; restrict browser SDK keys.** `/api/config` reads the map configuration from Netlify environment variables, so credentials are not committed or bundled into `dist/`. The Google Maps and HERE JavaScript SDK keys are nevertheless browser-visible by design and must be treated as public identifiers protected by application restrictions, API restrictions, quotas, and monitoring. Server-only credentials such as `NOTION_API_KEY` and `GOOGLE_PLACE_KEY` must never be returned by this endpoint.
- **HERE as fallback, not primary.** If `GOOGLE_MAPS_KEY` / `GOOGLE_MAP_ID` are absent, the script load fails, or it does not finish within 12 seconds, the app transparently switches to HERE Maps.
- **No framework.** Vanilla JS + Vite — no React/Vue/Angular. DOM updates are string-templated HTML re-renders (card list) or direct marker manipulation (map).

---

## Tech Stack

| Layer | Choice |
|-------|--------|
| Map | Google Maps JS API (`AdvancedMarkerElement`, `colorScheme`) with HERE Maps fallback |
| Data | Notion system of record → committed CSV snapshot (`DATA_SOURCE=notion`, the only supported source; the legacy Google Sheets rollback path is retired) |
| Forms | Netlify Forms (`issue-report`) |
| Analytics | Google Tag Manager (GTM-NVNXGP44) → GA4 (G-31MF79LHFM) |
| Build / check | Vite 6 + TS `checkJs` (no emit), ES modules in `src/` |
| Deploy | Netlify (GitHub auto-deploy) |
| Tests | Node.js built-in `node:test`, plus offline Python transport tests |

---

## Project Structure

```
lingorm-map/
├── index.html              # HTML markup; loads src/main.js as ES module
├── changelog.html          # Full bilingual changelog page
├── 404.html                # Not-found page with a home link
├── styles.css              # CSS custom properties (light/dark theme)
├── src/
│   ├── main.js             # Entry point — wires event listeners, boot sequence
│   ├── changelog-page.js   # Full changelog page entry point
│   ├── app/
│   │   └── app-coordinator.js # Application/use-case orchestration
│   ├── core/
│   │   ├── state.js        # Shared mutable state object
│   │   └── i18n.js         # Translations (zh/en) and t()
│   ├── data/
│   │   ├── destinations.js # Canonical country/destination taxonomy
│   │   ├── location-search.js # Search matching and ranking
│   │   ├── chinese-variants.js # Traditional → Simplified table (loaded on demand)
│   │   ├── csv-parser.js   # CSV tokenizer + parseCSV (pure functions)
│   │   ├── location-categories.js, location-types.js # Category/type labels and filter values
│   │   ├── exchange-rates.js, exchange-rates-1965*.js # SuperRich green/orange source contracts
│   │   ├── exchange-rate-timing.js # Shared quote freshness policy
│   │   └── fx-route-compare.js # USD vs TWD route math (pure)
│   ├── services/
│   │   ├── submit.js       # Shared Netlify Forms submit transport
│   │   ├── analytics.js    # GTM dataLayer events
│   │   └── place-history.js # Place navigation and ?place= URL history
│   ├── map/
│   │   ├── map.js          # Google/HERE integration and marker synchronization
│   │   ├── viewport.js     # Insets, centring and fit padding around floating UI
│   │   └── map-globals.d.ts # Ambient map SDK globals
│   ├── features/
│   │   ├── favorites.js    # Favorite persistence and toggles
│   │   ├── shared-favorites.js # Add-or-skip banner for ?favs= links
│   │   ├── destination-filter.js # Destination multi-select and persistence
│   │   ├── collection-info.js # Label guide interactions
│   │   ├── filter-chips.js # Exchange / collection / category chip row
│   │   ├── filter-sheet.js # All-filters dialog and badge
│   │   ├── home-reset.js   # Header title resets to the default view
│   │   ├── install-app.js  # Add to Home Screen entry
│   │   ├── forms.js        # Issue report modal and location-data loading
│   │   ├── fan-resources.js # Fan Resources dialog
│   │   ├── exchange-rates.js, exchange-rates-1965-branch.js # Rate panels, polling and sorting
│   │   ├── fx-route-compare.js # "Bring USD or TWD?" dialog and saved settings
│   │   ├── changelog-data.js # Shared bilingual release data
│   │   ├── guide.js        # "How to use" dialog, shown once
│   │   └── whats-new.js    # Changelog modal
│   └── ui/
│       ├── render.js       # Card list, place detail content, filter helpers
│       ├── ui.js           # Theme, snackbar, nearby places, navigation, share
│       ├── layout.js       # Mobile breakpoint
│       ├── bottom-sheet.js # Mobile draggable results sheet
│       ├── side-panel.js   # Desktop panel collapse
│       ├── place-detail.js # Place detail view in the panel
│       ├── modal-dialog.js # Backdrop dismissal for the modal dialogs
│       └── side-menu.js    # Navigation drawer
├── public/
│   ├── manifest.webmanifest # Web app manifest (installable, no service worker)
│   └── icons/              # App icons (192/512, maskable, apple-touch-icon)
├── netlify/
│   └── functions/
│       ├── config.mjs      # /api/config — returns Maps key + map ID
│       ├── locations.mjs   # /api/locations — validated Notion snapshot
│       ├── exchange-rates.mjs # /api/exchange-rates — green snapshot
│       ├── exchange-rates-fetch.mjs # Scheduled green collector
│       ├── exchange-rates-1965-branch.mjs, -cache.mjs, -runtime.mjs # Read-only orange APIs
│       ├── exchange-rates-1965-dispatch.mjs # Scheduled dispatcher for the orange Actions workflow
│       └── _shared/        # Shared exchange-rate contracts, storage, breakers and source guards
├── .github/workflows/
│   ├── test.yml            # CI check `test`: typecheck, npm test, Python transport test, browser smoke tests
│   └── exchange-rates-1965.yml # Orange collector (workflow_dispatch, main only)
├── data/
│   ├── locations.csv       # validated formal Notion export snapshot
│   ├── legacy-favorite-ids.json # Favorite ID compatibility guard
│   ├── location-snapshot-policy-v1.json # Snapshot validation policy
│   └── superrich-branches.json, superrich1965-branches.json # Verified branch mappings
├── config/                 # Orange Actions target configuration
├── scripts/
│   ├── export-snapshot.mjs # Notion API → stable site CSV contract
│   ├── validate-*.mjs      # Snapshot, favorite and branch-mapping deploy gates
│   ├── location-verification-*.mjs # Notion ↔ snapshot verification CLI and local UI server
│   └── exchange-rates-*.mjs, exchange-rates-1965-python-http.py # Rate control CLIs, local cache seeding (fx:local) and orange collector
├── tools/location-verification-ui/ # Local review UI for location verification
├── tests/                  # node:test suite plus one offline Python test
├── docs/                   # Current exchange-rate contracts and runbooks (index: docs/README.md); archive/ is history
├── note/                   # TECH_DECISIONS, LOCAL_TESTING, analytics notes, share image source
├── jsconfig.json           # Strict incremental TypeScript checkJs configuration
├── vite.config.js          # Vite build config
├── build.sh                # Netlify pre-build: validates env vars, snapshot and branch mappings
├── netlify.toml            # build command, publish dir, functions dir, /api/* redirect
├── AGENTS.md, CLAUDE.md    # AI agent rules and repository guide
└── TODO.md                 # Open maintenance items
```

---

## Local Development

### Prerequisites

```bash
node --version   # 22.17+ (Node 22), or Node 24+
npm install
netlify --version  # install if missing: npm i -g netlify-cli
netlify login && netlify link
```

### Environment variables

Create `.env` in the project root (not committed — copy from `.env.example`):

```
HERE_API_KEY=your_here_api_key          # required — fallback map provider
GOOGLE_MAPS_KEY=your_google_maps_key    # optional — primary map provider
GOOGLE_MAP_ID=your_google_map_id        # optional — required if using Google Maps
DATA_SOURCE=notion                      # optional — notion is the default and only supported value
NETLIFY_SITE_ID=...                     # optional — admin CLI only (exchange-rate control)
NETLIFY_AUTH_TOKEN=...                  # optional — admin CLIs only; never used by client code
```

`DATA_SOURCE=sheet` (the legacy Google Sheets rollback path) is retired as of
the 2026-07-21 three-status cutover — `normalizeStatus()` no longer maps
legacy `verified`/`needs review` to `Published`, so it would render zero
public locations.

Get a HERE API key at [developer.here.com](https://developer.here.com) → Projects → REST → Create API key (free tier: 250k map transactions/month).

### Run locally

```bash
netlify dev        # http://localhost:8888
```

To test the full exchange-rate UI locally, first run
`npm run fx:local -- seed --source fixture` for all 64 branches with synthetic test rates,
or `npm run fx:local -- seed --source production` to copy complete, still-valid public
production quotes without changing their timestamps. Both write only the Netlify Dev
Blobs sandbox. See [the local cache walkthrough](note/LOCAL_TESTING.md#localhost-完整匯率快取與-pr-28-操作驗收).

This runs Vite + Netlify Functions together. Do **not** open `index.html` directly — the Netlify Functions (`/api/config`, `/api/locations`) won't be available.

### Static type checking

```bash
npm run typecheck
```

The project stays in `.js` files and Vite remains responsible for production output. TypeScript runs only in development with `noEmit`, using strict `checkJs` and JSDoc contracts. The current primary scope is `app/app-coordinator.js`, `core/state.js`, `data/csv-parser.js`, `map/map.js`, and `features/forms.js`; TypeScript also follows their imported module boundaries, where narrow annotations and strict DOM-null fixes may be required. Coverage will expand incrementally rather than through a wholesale TypeScript migration.

### Unit tests

```bash
npm test
```

Expected: all tests pass with 0 failures.

### Browser smoke tests

```bash
npx playwright install chromium   # first run only
npm run test:browser              # builds the site, then tests it at phone and desktop sizes
```

These run the production build in Chromium with every API and map SDK replaced
by a local stand-in, so they need no keys and never contact a real service.

### Pre-deploy verification

```bash
npm run typecheck
npm test
npm run test:browser
npm run build      # outputs to dist/
```

---

## Deploy

Use a feature branch and PR Deploy Preview. After CI (`test`) passes and the
preview is verified, squash-merge the PR into `main` and delete the branch;
Netlify runs `bash build.sh && npm run build` and publishes `dist/`. The `main`
ruleset blocks direct pushes and force-pushes, so every change goes through a PR.

AI agents may commit, push, and open PRs on their own. Whether an agent may also
merge depends on the merge tier of the changed files (general, UI, or high-risk);
see [AGENTS.md § Git and Deployment](AGENTS.md#git-and-deployment). PRs that only
change `*.md` files carry `[skip netlify]` in the title. Netlify charges credits
only for production deploys (15 per merge that builds); Deploy Previews are free
apart from function compute.

Location data ships as a committed snapshot: export from Notion, validate, then
update `data/locations.csv` and deploy. See the Location data workflow commands
in `CLAUDE.md`. Rollback is `git revert` of the `data/locations.csv` change.

Required Netlify environment variables (Dashboard → Site Settings → Environment Variables):

| Variable | Required | Purpose |
|----------|----------|---------|
| `HERE_API_KEY` | ✅ | HERE Maps JS API key (fallback provider) |
| `GOOGLE_MAPS_KEY` | optional | Google Maps JS API key (primary provider) |
| `GOOGLE_MAP_ID` | optional | Map ID for dark mode + AdvancedMarkerElement |
| `DATA_SOURCE` | optional | `notion` (default and only supported value); requires a redeploy when changed |
| `EXCHANGE_RATES_ENABLED` | optional | `true` or `false` (default `false` when unset). Fallback default used only until a runtime control exists in Blobs; requires a redeploy when changed |

If `GOOGLE_MAPS_KEY` / `GOOGLE_MAP_ID` are omitted, the map loads HERE Maps directly. If both Google and HERE keys are present, Google Maps is used as primary with HERE as fallback.

`EXCHANGE_RATES_ENABLED` must be exactly `true` or `false`; any other value makes
`/api/exchange-rates` return `503 invalid_configuration` until a control exists.
With `true`, the first scheduled fetch creates an enabled control on its own and
starts publishing snapshots. Day-to-day on/off is the runtime control flag
(`npm run fx:control -- enable|disable --reason <code>`), which applies
immediately without a redeploy — see
[note/LOCAL_TESTING.md](note/LOCAL_TESTING.md#執行期停用-vs-環境變數差異與怎麼操作).

### Netlify Forms

Enable form detection in Netlify Dashboard → **Forms → Enable form detection**, then redeploy. The only public form is `issue-report`.

### Analytics

GTM is embedded in `index.html` (`<head>` + noscript `<body>`). The application
queues first-party interaction events in `dataLayer`; GTM routes them to GA4.
See [Map analytics](note/MAP_ANALYTICS.md) for the event contract, GTM setup,
verification checklist and reporting definitions.

### Browser map key protection

`/api/config` reads configuration from Netlify environment variables, but its response is requested by the browser. The Google Maps and HERE JavaScript SDK keys therefore remain visible in DevTools and network traffic. Moving the fetch into another function, injecting the values into HTML, or changing the response format would not make these browser SDK keys secret.

Protect the Google Maps browser key with:

1. **Website application restrictions** in Google Cloud Console → Credentials. Allow only the production site, required Netlify Deploy Preview origins, and `http://localhost:8888/*` for local development.
2. **API restrictions** that allow only the Maps JavaScript API and any explicitly required client-side Maps libraries. Do not reuse this key for Places or other server-side web-service calls.
3. **A separate server key** for server-side Google APIs, protected independently and never returned by `/api/config`.
4. **Quota limits, billing alerts, and usage monitoring** appropriate for the project.

Apply the equivalent website/domain restrictions and usage limits to the HERE browser key wherever the HERE project settings support them. An interactive client-rendered map cannot keep its SDK credential secret; a genuinely private key requires a different architecture, such as server-rendered static maps or a server proxy for supported web-service calls.

See [Google Maps Platform security guidance](https://developers.google.com/maps/api-security-best-practices) and [Maps JavaScript API setup](https://developers.google.com/maps/documentation/javascript/get-api-key).

---

## Data Schema

Production uses the committed Notion snapshot at `data/locations.csv`:

```
"Location Name","Location Name ZH","Thai / Alt Name","Google Maps URL",
"Category","Notes","Notes ZH","Source URL","Source Tags","Verification Status",
"Lat","Lng","Icon","Country Code","Destination Key","Type","Slug"
```

The current formal Notion data source has 20 properties: 17 content fields and
the three verification fields `Review Needed`, `Verification Note`, and
`Last Verified`. Verification fields are not exported to the public snapshot.
`Coordinates Approx` and `Branch Group` have been retired from the formal
schema; the parser still accepts `Coordinates Approx` when reading legacy CSV
formats for compatibility. Production does not fetch Google Sheets.

The formal data source accepts exactly three status values: `Published`,
`Paused`, and `Inactive`. Only `Published` locations appear on the public site;
`Paused`, `Inactive`, and all unknown or blank inputs remain hidden. Legacy
status names are accepted only while parsing legacy CSV exports and are
normalized to `Paused` or `Inactive`; they are never emitted by the current
snapshot contract.

Every `Published` row must contain a supported `Country Code` and
`Destination Key` pair. Missing or mismatched geography fails snapshot
validation and therefore blocks the build/deploy path. Paused and inactive
drafts may remain unclassified until they are ready to publish.

The supported countries are Thailand (`TH`), Vietnam (`VN`), Taiwan (`TW`),
Hong Kong (`HK`), Macau (`MO`), Japan (`JP`), the United Arab Emirates (`AE`),
and South Korea (`KR`). Taiwan destinations are `taipei`, `taichung`, `kaohsiung`,
`tainan`, and `hualien`. Hong Kong and Macau use `hong-kong` and `macau` respectively.
Japan supports `tokyo` (東京 / Tokyo), the United Arab Emirates supports `dubai`
(杜拜 / Dubai), and South Korea supports `seoul` (首爾 / Seoul).
Thailand also supports `nakhon-pathom` (佛統府 / Nakhon Pathom), including
Sam Phran. The existing Thailand and Vietnam keys remain stable.

`Type` is exported as public location metadata and accepts `LingOrm`,
`JKR Picks`, `JKR Fan Projects`, `Admin Picks`, or `Currency Exchange`. A blank Type remains
parseable and is surfaced as a warning in the localhost verification UI;
unknown non-empty values fail snapshot validation.

Generate a candidate snapshot from the allowlisted formal data source with:

```bash
npm run locations:export:notion -- --output data/locations.next.csv
node scripts/validate-location-snapshot.mjs data/locations.next.csv
```

Or run the whole export → validate → promote chain in one step:

```bash
npm run locations:refresh
```

`locations:refresh` exports to `data/locations.next.csv`, runs snapshot and
favorite-compatibility validation against that candidate, and only then moves
it over `data/locations.csv`. Every step is chained with `&&`, so a failed
export or validation leaves `data/locations.csv` untouched; the rejected
candidate stays in the gitignored `data/locations.next.csv` for inspection.
Review the promoted snapshot with `git diff data/locations.csv` before
committing.

The exporter reads `NOTION_API_KEY` (the sole Notion credential — see
Environment variables above), verifies the live 20-property schema before
querying rows, and never writes to Notion.

Before promoting a snapshot, run the read-only full reconciliation:

```bash
npm run location:verify -- validate --all
```

It checks the 20-property Notion schema, the minimum/protected-Slug policy,
live row invariants, and the exact 17-column live export against committed
`data/locations.csv`. Expected Notion changes remain visible as per-Slug,
per-field snapshot drift until a newly exported snapshot is reviewed and
promoted.

---

## Map Markers

Markers are 28px brand-color emoji circles. Public status is intentionally not
encoded in marker color. The emoji comes from `row.icon` and falls back to 📍
if missing.

Currency-exchange branches use the union of `data/superrich-branches.json`
and `data/superrich1965-branches.json`. `getExchangeBrand()` identifies each
brand; `makeMarkerContent(icon, isExchange, brand)` adds `.is-exchange`, plus
`.is-exchange-orange` for orange branches. All-green clusters stay green and
all-orange clusters stay orange; mixed brands or ordinary locations use the
default cluster color. The renderers use `getExchangeClusterBrand()` (Google)
and `getExchangeDataPointsBrand()` (HERE) in `src/map/map.js`.

These branches use `Type = Currency Exchange` with a blank Category, so the
label filter is their single exchange-specific filter. Published exchange
rows outside both shipped branch mappings remain hidden from the public UI.

The default view leaves these branches out of both the list and the map, so the
places the map is about come first. `applyFilters()` in `src/ui/render.js` shows
them when the exchange label is selected, during a search, in the favorites
view, while a `?favs=` offer is open, or when the current filters match nothing
else (some destinations only have exchange branches). Choosing a rate sort
selects the exchange label, and leaving that label resets the sort.

---

## Reporting Issues

Use **問題回報 / Report Issue** for incorrect location data, map problems, or
site errors. This is the only public contribution flow.

---

## Running Tests

```bash
npm test                                                     # every tests/*.test.mjs
python3 -I -B tests/exchange-rates-1965-python-http.test.py  # offline Python transport test
npm run test:browser                                         # tests/browser/*.spec.mjs in Chromium
```

The table below lists the core UI, data and function suites; `tests/` also covers
exchange rates, the USD/TWD comparison, location verification and the changelog.

| File | What it covers |
|------|---------------|
| `parsecsv.test.mjs` | CSV tokenizer, parser, status normalizer, source helpers |
| `source-tags.test.mjs` | `renderSources` — Threads handle extraction, platform URL mapping |
| `i18n-ui.test.mjs` | `updateLangUI`, `buildCatFilter`, `rebuildSelect` |
| `ui-events.test.mjs` | No inline handlers in the search bar / side menu; side menu order and dialog hand-off |
| `bottom-sheet.test.mjs` | Sheet snap heights, fling/nearest snapping, handle toggle, header drag, desktop no-op |
| `place-focus.test.mjs` | Marker / card selection opens the place detail and centres it inside the uncovered map area |
| `guide.test.mjs` | Guide opening once, shared links, seen state, starting filters, bilingual copy |
| `exchange-default-visibility.test.mjs` | When exchange branches are listed, and when they are left out |
| `filter-chips.test.mjs` | Chip ordering, de-duplicated labels, select mirroring through `change` events |
| `side-menu.test.mjs` | Drawer focus and backdrop dismissal; install entry; manifest contract |
| `view-first-ui.test.mjs` | Removed UI contracts, status-free rendering, uniform markers |
| `submit.test.mjs` | Netlify local mock, production success, and failure recovery |
| `favorites.test.mjs` | Favorite state persistence and rendering behavior |
| `issue-report.test.mjs` | Issue report form field parity, UI copy |
| `google-maps-loader.test.mjs` | No hardcoded API key placeholders; runtime config fetch |
| `here-map-layer.test.mjs` | HERE Maps base layer selection (dark/light fallback) |
| `no-maplink-ui.test.mjs` | No legacy "Open in Maps" links in HTML |
| `public-notfound.test.mjs` | Public status allowlist shared by list + markers |
| `styles-extraction.test.mjs` | External CSS linked; no inline presentational styles |
| `theme-mode.test.mjs` | Theme toggle supports only light/dark |
| `typecheck-config.test.mjs` | Strict no-emit `checkJs` command, scope, and dependency configuration |
| `config-function.test.mjs` | `/api/config` Netlify Function |
| `locations-function.test.mjs` | `/api/locations` Netlify Function |
| `notion-export-full.test.mjs` | Formal Notion snapshot contract and approved slug-delta reconciliation |
| `notion-export-poc.test.mjs` | Notion snapshot round-trip and exporter serialization |
| `snapshot-validator.test.mjs` | Production snapshot contract, policy, and Slug validation |
