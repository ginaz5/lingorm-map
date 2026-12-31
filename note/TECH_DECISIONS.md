# Lingorm Map — 技術選型紀錄

> 記錄本專案的架構決策與選型理由，方便日後維護或交接。

現行維護入口（2026-12-02）：[文件索引](../docs/README.md)、
[兩品牌匯率契約](../docs/exchange-rate-contract.zh-TW.md)、
[橘標 Netlify 快取維運](../docs/superrich1965-netlify-runbook.zh-TW.md)、
[Actions 排程與維運](../docs/superrich1965-actions-runbook.zh-TW.md)。
橘標目前由 Netlify timer 派送 GitHub Actions 自動取價，並保留 Actions 手動維運。
Netlify 保留只讀橘標 API 與 Blobs，橘標 scheduler／worker、Python 建置打包與專用控制 CLI 已退役。
目前程式的橘標資料管線只保留逐店快取，舊完整快照 API／fallback 與本機取價 CLI 已退役；
綠標仍使用完整快照。
以下有日期的決策保留當時背景；其中「尚未部署／待驗收」不代表目前狀態。

---

## 地圖：Google Maps + HERE Maps 雙 provider

**主要：** Google Maps JS API（`AdvancedMarkerElement` + `colorScheme`）
**備援：** HERE Maps（Google Maps 無法載入時自動切換）

**切換邏輯：**
```
loadMapScript()
  → fetch /api/config
    → 設定讀取失敗 → 記錄 unavailable / failed，停止載入
    → 未設定 Google Maps key 或 map ID → 直接載入 HERE Maps
    → Google 腳本、初始化、授權失敗，12 秒內沒有回應，或出現錯誤遮罩 → 切換到 HERE Maps
```

`state.provider` 記錄目前使用哪個 provider（`'google' | 'here' | null`），所有 marker / popup / 主題切換邏輯都以此判斷。

**Google Maps 選用理由：**

| 考量 | Google Maps JS API | Leaflet + CartoDB |
|------|-------------------|-------------------|
| 視覺品質 | Google 原生，與使用者習慣一致 | 開源 tiles，視覺差異明顯 |
| 深色主題 | `colorScheme: DARK/LIGHT` 原生支援 | CartoDB `dark_all` tiles |
| API Key | 必須，需綁信用卡 | 不需要 |
| 費用 | $200/月免費額度（~28,500 次/月） | 完全免費 |

**Key 安全策略：**

兩個 provider 的瀏覽器 SDK key 都由 Netlify Function `/api/config` 從環境變數讀取，在 runtime 傳給瀏覽器，因此不會 hardcode 在 HTML、commit 進 repository，或 bundle 進 `dist/`。但 Google Maps JS 與 HERE Maps JS 都在瀏覽器執行，key 仍會出現在 DevTools／Network；`/api/config` 不是隱藏 key 的安全邊界。這類 key 必須視為公開識別碼，以網站、API、quota 與監控限制保護。

Google Maps 保護：
1. **Website application restriction**（Cloud Console → Credentials）：僅允許 `https://lingorm-map.netlify.app/*`、實際需要的 Netlify Deploy Preview origin，以及本機開發用的 `http://localhost:8888/*`。
2. **API restriction**：僅允許 Maps JavaScript API 與前端確實使用的 Maps library；不得與 server-side Places／Geocoding 等 web-service key 共用。
3. **Server key 分離**：`GOOGLE_PLACE_KEY` 等 server-only credential 必須使用獨立 key 與限制，且永遠不可由 `/api/config` 回傳。
4. **Quota 與監控**：維持 Maps JS API quota、billing alert 與 usage monitoring；實際門檻依 Cloud Console 的現行設定為準。

HERE Maps 的 browser key 同樣會由 SDK request 暴露；應在 HERE project 設定支援的範圍內套用網站／domain restriction 與用量限制。若需求是讓 credential 真正保密，必須改用 server-rendered static map，或只針對 provider 支援的 web-service API 建立 server proxy；單純改寫 `/api/config` 回應格式無法達成。

參考：[Google Maps Platform security guidance](https://developers.google.com/maps/api-security-best-practices)、[Maps JavaScript API setup](https://developers.google.com/maps/documentation/javascript/get-api-key)。

**Netlify env vars：**

| Variable | Required | 說明 |
|----------|----------|------|
| `HERE_API_KEY` | ✅ | HERE Maps JS API key（fallback，必須） |
| `GOOGLE_MAPS_KEY` | optional | Google Maps JS API key（primary） |
| `GOOGLE_MAP_ID` | optional | Map ID（dark mode + AdvancedMarkerElement） |
| `DATA_SOURCE` | optional | `notion`（唯一支援值，也是預設值）；切換後需重新部署 |

---

## 地圖 Marker：Emoji 圓形 badge

> 本節先前記錄的「依 Verification Status 上色」模型已隨換匯功能改版；
> 目前程式**不再**依審核狀態決定 marker 顏色，一律以下列現行行為為準。

**架構：** `AdvancedMarkerElement` + 自訂 HTML content（28px 圓形 div），由
`src/map/map.js` 的 `makeMarkerContent(icon, isExchange = false, brand = null)` 產生。
`getExchangeBrand(row)` 依正式 mapping 判斷綠標／橘標身分。

- Emoji 取自 `row.icon`（由 `src/data/csv-parser.js` 依 category 自動填入），找不到時 fallback 為 📍。
- 公開狀態刻意不編碼進顏色（`Published` 才會出現在地圖上，篩選已在更上游處理）。
- 換匯分店加入 `.is-exchange`；綠標使用綠色，橘標另加入 `.is-exchange-orange`。
  兩品牌 mapping 的聯集決定支援範圍，前端正規化為 `Type = Currency Exchange`、空白 Category。

**群聚著色：** 全綠標群聚使用綠色，全橘標群聚使用橘色；跨品牌或混有一般地點的群聚使用預設樣式。

- **Google：** renderer 以 `getExchangeClusterBrand(markers)` 檢查各 marker 保存的 `__markerContent` 與品牌 class。
- **HERE：** `cluster.forEachDataPoint(cb)` 走訪葉節點，`getExchangeDataPointsBrand(forEachDataPoint)` 檢查 `getData().isExchange` 與 `exchangeBrand`。
- 品牌判斷不依賴 Google／HERE 全域物件，兩品牌與混合群聚行為由 `tests/exchange-rates-1965-ui.test.mjs` 驗證。

---

## 部署：Netlify

**選用：** Netlify 免費方案，連接 GitHub repo 自動部署

**`netlify.toml` 設定：**

```toml
[build]
  command = "bash build.sh && npm run build"
  publish = "dist"

[functions]
  directory = "netlify/functions"
  node_bundler = "esbuild"

[[redirects]]
  from = "/api/*"
  to = "/.netlify/functions/:splat"
  status = 200
```

`[functions]` 必須明確設定，否則 Netlify 不部署 functions（`/api/*` 會回 404）。
`[[redirects]]` 是因為 Netlify Functions v2 path routing 在部署時不穩定，改用 redirect rule 確保 `/api/config` 和 `/api/locations` 正確路由。

---

## 資料來源：Notion 快照（`DATA_SOURCE=notion` 為唯一支援路徑）

**架構：**
```
Notion（system of record，單一 Locations database）
    ↓  exporter / 驗證
data/locations.csv（隨版本提交）
    ↓  DATA_SOURCE=notion
/api/locations
    ↓  frontend fetch('/api/locations') on page load
前端 CSV parser 解析 → markers + card list
```

**選用理由：**
- Notion 作為可協作的主要資料來源，但 production request 不直接依賴 Notion API
- 已驗證的 CSV 快照會隨程式版本保存，部署與回滾都可重現（回滾＝ git revert `data/locations.csv`）
- 前端不會暴露 Notion 憑證

**限制：**
- Notion 資料更新後，必須重新匯出、驗證、提交快照並部署，網站才會更新
- 目前仍是單向同步，網頁不直接寫回 Notion

**已停用：** 舊版 `DATA_SOURCE=sheet`（Google Sheets 回滾路徑）已於 2026-07-21
三狀態 cutover 後停用——legacy 的 `verified`/`needs review` 狀態一律
normalize 為 `Paused`（非公開），該路徑會顯示 0 筆地點。`build.sh` 現在會
直接拒絕 `DATA_SOURCE=sheet`。

---

## 共編提交：Netlify Forms

**架構：** 使用者填寫表單 → `fetch POST /` → Netlify Forms → Email 通知管理員 → 人工審核後更新 Notion；下一次快照匯出與部署後反映到網站

**公開表單：** `issue-report` 回報地圖問題。新增地點、建議修改及審核狀態 UI 已移除；
正式資料由管理端查證後更新 Notion。

**注意事項：**
- 需在 Netlify Dashboard → Forms 手動開啟 form detection，再重新 deploy
- AJAX 提交必須包含 `form-name` 欄位（已實作於 `src/services/submit.js`）
- `Content-Type: application/x-www-form-urlencoded` + `URLSearchParams` 編碼（已實作）
- 本地開發時 submit 為 mock（`console.info`），不實際送出

---

## 主題系統：CSS Custom Properties

**架構：** `[data-theme="dark" | "light"]` attribute on `<html>` + CSS variables

```css
:root { --bg: #f5f5f7; }
[data-theme="dark"] { --bg: #0f0f1a; }
```

**兩段切換：** `light` ↔ `dark`。未儲存偏好或舊值 `auto` 皆使用 light，不跟隨系統。

Google Maps 主題同步：依新的 colorScheme 重建地圖並保留 viewport。
HERE Maps 主題同步：依 `getHereBaseLayer()` 切換可用的日間／夜間 base layer。

**偏好持久化：** `localStorage.setItem('theme', ...)`

---

## 多語支援：i18n 系統

**架構：**
- 共用 UI 翻譯集中在 `src/core/i18n.js` 的 `T` 物件；更新紀錄另由 `src/features/changelog-data.js` 維護雙語內容
- HTML 元素使用 `data-i18n`, `data-i18n-ph`, `data-i18n-html` 屬性
- `updateLangUI()` 單次 scan 更新全部元素
- 動態渲染內容（卡片、category filter）在語系切換時重新 render

**類別資料：** `src/ui/render.js` 的 `buildCatFilter()` 從公開地點計算類別與數量。
`src/data/csv-parser.js` 的 `CATEGORY_ALIASES`、`ZH_BY_CAT`、`ICON_BY_CAT` 負責類別正規化、中文名稱及 emoji；
前台沒有新增地點類別下拉選單。

目前支援 zh／en。若新增語言，需同步處理語言型別、控制、位置名稱與內容 fallback，
以及列表、popup、類別和更新紀錄的翻譯與回歸測試。

---

## 介面：地圖優先版面（2026-11-04 起，取代手機 Tab 導航）

**背景：** 原本桌機是「左清單 + 右地圖」分割，手機用底部「地圖／清單」Tab 切換，
點地點開 Google InfoWindow／HERE InfoBubble。使用者希望操作像 Google Maps，
同時維持網頁（同一個 Netlify 網址、無需安裝商店 App）。

**決策：**
- **全螢幕地圖 + 浮動控制**：搜尋列（選單鍵、搜尋、清除、收藏）與篩選 chip 列浮在地圖上方；
  原本的 header 按鈕（語言、主題、粉絲資源、更新紀錄、問題回報）移到左側抽屜
  `<dialog class="side-menu">`。
- **同一個 `#panel` 兩種形態**：≤700px 是可拖曳 bottom sheet（peek 112px／half 45%／full 到搜尋列下方，
  `src/ui/bottom-sheet.js`），開啟時為 peek，地圖為主，如同地圖 App 首頁；>700px 是可收合的左側面板（`src/ui/side-panel.js`）。
- **地點詳細面板取代 popup**：選取地點時 panel 從清單切成詳細資訊（`src/ui/place-detail.js`），
  Google 與 HERE 共用同一份 UI；provider 專屬邏輯只剩地圖平移與控制項位置。
- **拖曳地圖時收起 sheet**：使用者開始拖曳地圖（Google／HERE `dragstart`，程式平移不觸發）時，手機 sheet 降到 peek，
  地點頁在 peek 只顯示一行名稱；點把手依 peek→half→full 回升。
- **深色模式 marker 用淺色**：原本深色模式一般 marker 為珊瑚橘 `#ff6b35`，與橘標 `#eb7923` 幾乎同色；改為淺色底深色字，
  與綠標、橘標、使用者位置藍點都能區分。
- **已選取地點圖釘**：密集區在 zoom 15 仍可能被群聚，因此選取地點另畫一個較大的圖釘
  （`showSelectedMarker`，Google `AdvancedMarkerElement`／HERE `DomMarker`，`zIndex` 2000），不參與群聚。
- **地圖 insets**：`src/map/viewport.js` 依「目標」sheet 高度／面板狀態計算被浮動 UI 蓋住的區域，
  置中（Google `panBy`、HERE `screenToGeo` 後 `setCenter`）與 `fitBounds` padding 都對準可見區域。
- **Chip 只是 select 的鏡像**：`#cat-filter`／`#label-filter` 仍是唯一狀態來源；chip 設值後派發 `change`，
  沿用既有篩選與 analytics 路徑。完整篩選集中在 Filters sheet（手機 bottom sheet、桌機置中 dialog）。
- **可安裝但不加 service worker**：只加 `manifest.webmanifest` 與 icon。Chrome 108+（手機）／112+（桌機）
  與 Safari 可從瀏覽器選單安裝並全螢幕開啟；不快取 `/api/locations`，避免舊資料。
  代價是 Chrome 不會觸發 `beforeinstallprompt`（需要 fetch handler），所以選單項目在沒有 prompt 時改顯示操作說明。
- **單一地點連結與返回**：分享與地點切換保留 `?place=<slug>`，由 `src/services/place-history.js` 統一管理導覽與收藏網址更新。直接開啟有效地點建立本站清單基準；重新整理不重複建立；上一頁／下一頁只重播畫面，不重播收藏儲存或地點開啟分析事件。篩選排除選取地點與首頁重設採 replace，不呼叫非同步返回。
- **操作與背景更新分離**：明確的使用者篩選可清除被排除的選取地點；匯率背景更新保留閱讀位置、焦點與 sheet 高度。「顯示結果」在篩選對話框關閉後交接焦點與顯示清單。
- **焦點與可見性同步**：桌機收合內容使用 inert、保留展開鍵；手機鍵盤進入裁切內容時展開 sheet，返回地點清單使用穩定卡片 ID 還原焦點。背景重繪保留對應操作與捲動位置。

**Gesture 實作取捨：**
- sheet 用 `transform` 移動（不改高度），避免拖曳時每幀 layout／地圖 resize。
- 標頭區（grip、結果數、返回列）用 pointer events + `touch-action:none`；
  內容區用 touch events，只有在非 full 狀態、或 full 且已捲到頂往下拉時才接手並 `preventDefault`，
  其餘交給原生捲動（2026-12-27 起，捲到頂後同一次手勢會直接接手，見文末）。非 full 狀態清單 `overflow-y:hidden`，避免原生捲動先搶到手勢。

**Provider 條款與可見性：**
- 地圖不延伸到面板下方：桌機 `#map-wrap` 從面板右側開始（收合時才全寬），
  手機地圖底部停在 peek sheet 上緣，且開啟時 sheet 為 peek，確保 Google／HERE logo 與條款連結在預設狀態可見。
  sheet 拉到 half／full（含開啟地點時的 half）會暫時蓋住，屬已知取捨；若要完全避免，
  需讓地圖容器跟著 sheet 改變高度並補償中心點，代價是每次切換都 resize 地圖。
- Google：`gestureHandling:'greedy'`（單指拖曳）、`disableDefaultUI`、手機不顯示縮放鍵、
  `clickableIcons:false`（避免 Google POI 彈窗搶走點擊）。HERE：手機隱藏預設控制項。

**Analytics 相容性：**
- 地點詳細面板沿用 `interaction_source: 'popup'`，與 InfoWindow 時期的報表可比較。
- 退役 `tab_view`，改為 `sheet_view`（`sheet_state`, `interaction_source: drag|handle`）。
- `fan_resources_open`／`fan_resource_click` 的來源改為 `side_menu`（原 `desktop_header`／`mobile_menu`）。
- 新增 `location_action.action = 'share'` 與 `location_open.interaction_source = 'shared_link'`。

**未採用：**
- 原生 App／Capacitor 包裝：需上架與雙平台維護，使用者需求是「網頁但體驗像 App」。
- Service worker 離線快取：可帶來安裝提示與離線，但要處理快照與匯率的 cache busting，風險大於效益。
- 保留 InfoWindow 並另加 sheet：同一地點兩套 UI，且 InfoWindow 在手機會被 sheet 遮住。

---

## 未來擴充考量

| 需求 | 建議方案 |
|------|----------|
| 每月 >100 筆建議 | 換 Formspree 或加 Supabase 後端 |
| 即時更新 | Server-Sent Events 或 Supabase Realtime |
| 流量超過 quota（>900次/日） | 調高 Cloud Console quota，或升級 Vercel（key 存環境變數） |
| 更多地點（>200 筆） | 考慮虛擬捲動（virtual scroll） |
| 泰文支援 | `src/core/i18n.js` 加 `th` key，lang toggle 加第三段 |

---

## JavaScript 靜態型別檢查：TypeScript checkJs + JSDoc

**決策：** 保留現有 `.js` ES modules 與 Vite runtime/build 流程；TypeScript 只作為開發期靜態檢查器，以 strict、no-emit `checkJs` 搭配 JSDoc 描述應用程式資料契約，不進行整體 `.ts` 遷移。

**目前範圍：**
- 主要檢查 `src/app/app-coordinator.js`、`src/core/state.js`、`src/data/csv-parser.js`、`src/map/map.js`、`src/features/forms.js`
- TypeScript 會沿著上述檔案的 ES module imports 檢查相依邊界；必要時只補窄範圍 JSDoc 或 DOM null safety，不重新設計被匯入模組
- 後續模組依維護需求逐步納入，不要求一次覆蓋全部程式碼

**選用理由：**
- 不改變瀏覽器實際執行的 JavaScript，也不讓 TypeScript 取代 Vite emit production assets
- 先在 CSV 資料、shared state、地圖與表單等高風險邊界取得 strict 檢查效益
- JSDoc contract 可直接貼近既有程式碼，降低大規模副檔名、import 與建置流程遷移成本
- `npm run typecheck` 可在測試與 build 前快速攔截資料 shape、callback、DOM nullable 等問題

**限制：** Google Maps 與 HERE Maps SDK 是執行時動態載入，目前只在 ambient declaration 將其 global boundary 標為 `any`。這代表第三方 SDK 內部 API 不在本階段的嚴格型別保證內；應用程式自行擁有的資料與函式邊界仍以 JSDoc 嚴格檢查。若日後需要更完整 SDK 型別，再個別引入官方或維護良好的 declarations。

**擴充方式：** 每次納入新模組時，同步補足其 public JSDoc contract、imported boundaries 與測試，維持 `npm run typecheck`、完整 node tests、`npm run build` 依序通過後才提交。

---

## 國家／目的地複選篩選

**決策：** 地理篩選採兩層式 `Country Code` → `Destination Key` taxonomy。
目的地代表城市或旅遊目的地，不代表曼谷行政區或街區。篩選器允許跨國複選；
同一層目的地之間使用 OR，並與搜尋、類別、標籤、收藏條件使用 AND。

**互動：**

- 國家 checkbox 全選或取消其所有子目的地；只選部分子項時顯示 indeterminate。
- 變更立即套用，選擇儲存在 `localStorage`，重新載入後還原。
- 每次目的地變更後，Google Maps 與 HERE Maps 都縮放至所有篩選結果；
  單一結果使用地點層級 zoom，零結果維持原視窗。

**資料契約：** taxonomy 集中在 `src/data/destinations.js`。每個 `Published`
地點必須具備受支援且互相匹配的 `Country Code` 與 `Destination Key`；
匯出快照驗證失敗即阻擋 build/deploy。`Paused`／`Inactive` 草稿可暫時未分類。
目前支援 `TH`、`VN`、`TW`、`HK`、`MO`、`JP`、`AE`、`KR`。台灣目的地為 `taipei`、
`taichung`、`kaohsiung`、`tainan`、`hualien`，香港與澳門分別使用
`hong-kong`、`macau`，日本目前支援 `tokyo`（東京 / Tokyo），阿拉伯聯合大公國
支援 `dubai`（杜拜 / Dubai），韓國支援 `seoul`（首爾 / Seoul）。
泰國新增 `nakhon-pathom`（佛統府 / Nakhon Pathom），
涵蓋 Sam Phran；既有泰國與越南 key 保持不變。

---

## 地點標籤篩選

**決策：** 公開網站將正式資料的 `Type` 欄位顯示為「標籤」，以單選下拉
與搜尋、類別、目的地及收藏條件使用 AND。篩選順序固定為
「類別／標籤／目的地」，只顯示目前 `Published` 地點中實際存在的選項。
英文篩選器顯示為 `label`，避免和地點類別混淆；正式資料欄位仍維持
`Type`。篩選器旁的資訊按鈕會在 hover、focus 或點擊時顯示雙語分類說明，
並支援點擊外部或按 Escape 關閉。地圖 popup 則在類別 badge 旁顯示依目前
語言轉換的 Type badge。

**顯示契約：** 儲存與篩選仍使用穩定英文值；語言切換只改變顯示標籤：

| Type | 中文 |
| --- | --- |
| `LingOrm` | LingOrm |
| `JKR Picks` | JKR 推薦 |
| `JKR Fan Projects` | JKR 應援 |
| `Admin Picks` | 留友看 |

---

## 換匯匯率：排程快照 + 執行期控制旗標（而非即時代理）

**決策：** 前端透過本站 API 讀取換匯報價；由獨立的 Netlify 排程 Function
（`exchange-rates-fetch.mjs`，泰國時間
08:00～22:30 每 30 分鐘）向來源抓一次、正規化後寫入 `@netlify/blobs` 快照，前端只打站內
`/api/exchange-rates`（`exchange-rates.mjs`）讀最新快照。現行資料邊界見
[匯率資料契約](../docs/exchange-rate-contract.zh-TW.md)，操作見
[綠標維運](LOCAL_TESTING.md#換匯功能上線與維運手冊)。早期
[實作計畫](../docs/archive/exchange-rates/plans/superrich-exchange-map-plan.zh-TW.md)與
[進度紀錄](../docs/archive/exchange-rates/plans/superrich-exchange-map-progress.zh-TW.md)保留當時設計與驗證；
下方依日期記錄後續調整。

**2026-09-27 時段調整：** 使用者確認以 `Asia/Bangkok` 為準，23:00～08:00
停止來源抓取。UTC cron 為 `0,30 1-15 * * *`，每日 30 輪。當時 Function 與
runner 另外檢查更新時段（已於 2026-09-28 移除，見下段）。到期規則維持
下一個半小時邊界加 90 秒，22:30 的快照在 23:01:30 到期，不延長到隔天。
前端仍每分鐘確認本站 API，08:00 的新快照完成後即可恢復報價。

**2026-09-28 移除程式內時段檢查：** 使用者決定拿掉 Function 與 runner 的
`[08:00, 23:00)` 檢查（含 `isExchangeFetchTime`）。排程與人工觸發（UI
Run now、`netlify functions:invoke`）沒有可靠、文件化的欄位可以區分，因此
只保留 cron 作為唯一時段限制：排程行為不變；人工觸發任何時間都會抓取來源
並寫入快照，仍受控制旗標與 breaker 限制。夜間手動快照沿用同一到期規則
（下一個半小時邊界加 90 秒）。代價：夜間手動觸發會多打一輪來源（約 27 個
請求），失敗也會計入 breaker。

**2026-09-28 到期寬限延長為 35 分鐘：** 使用者反映 90 秒寬限太短，排程稍微
延遲或單輪失敗就立刻顯示「暫無報價」。改為 `SNAPSHOT_GRACE_MS = 35 分鐘`
（約一個更新週期），單一延遲或失敗的一輪不會清空畫面，要等到連續兩輪都
沒有新快照才會過期顯示「暫無報價」。`nextUtcHalfHour` 與排程週期本身不變，
只調整 `expiresAt = nextUpdateAt + 寬限`；22:30 的最後一輪 `expiresAt` 從
23:01:30 延到 23:35。代價：畫面可能多顯示最長 35 分鐘的舊報價。

**為什麼不做即時代理：**

| 考量 | 排程快照（現行） | 每次請求即時代理 |
| --- | --- | --- |
| 對來源的負載 | 固定、可預期（≤ 每 30 分鐘 1 次） | 隨訪客流量線性成長，容易被來源限流或封鎖 |
| 來源故障時的使用者體驗 | 只影響「下一次更新」，舊快照或「暫無報價」照常顯示 | 來源逾時／出錯會直接拖慢或打斷使用者的請求 |
| Netlify Function 執行時間 | 抓取與前端讀取互不影響（各自的 function） | 前端請求必須等來源回應，容易撞到 10 秒執行上限 |

**執行期停用 vs. 環境變數：兩者不是同一層開關。** 這是刻意的分工，
避免「改完環境變數卻沒生效」或「想暫停卻要重新部署」：

- **執行期控制旗標**（`scripts/exchange-rates-control.mjs` → `npm run
  fx:control -- status|enable|disable`）寫入 Blobs 裡的控制物件，**立即生
  效、不需重新部署**。用於日常開關、來源出問題時先緊急停用。
- **`EXCHANGE_RATES_ENABLED` 環境變數**只在控制旗標**尚未存在**時作為
  預設回退；改環境變數之後必須另外觸發一次部署才會被讀到新值。這層只
  用於「這個站台一開始要不要有這個功能」，日常開關一律用控制旗標。

**儲存範圍由 Function 的 `context.deploy.context` 決定。** API 與排程
都把執行期 context 傳入儲存工廠：`production` 使用與管理指令相同的
site-wide store；Preview、branch deploy、本機及缺少 context 時使用
deploy-specific store。不要依賴 `process.env.CONTEXT`，它是建置期變數。

**Circuit breaker 不是「重新啟用就重抓」。** 403／429 會立即封鎖
6h→24h→自動停用；`npm run fx:control -- enable` 只清除連續失敗計數，
**保留尚未到期的 `blockedUntil`**——這樣管理者才不會在來源還在限流時，
因為手動重新啟用而立刻又觸發一次封鎖。封鎖期滿後，下一輪排程（或人工
觸發一次）就會自動恢復抓取；等待期間 API 回 `enabled: true, snapshot:
null`，前端顯示「暫無報價」而不是隱藏整張卡片。

**來源故障時的降級路徑，全部發生在既有 UI 骨架內：** 換匯標籤、分店卡
片、綠色標記、Google Maps／導航連結、收藏都不受影響；只有三列報價本
身在 `enabled:false` 或快照過期時顯示「暫無報價」並回到一般排序。沒有
額外的錯誤畫面或彈窗。

報價到期不受輪詢暫停影響：離線、背景頁面，以及 API
請求尚未完成時，仍保留到期計時；頁面恢復執行時先撤下過期數字，再
安排查詢。自動停用後的 breaker 清理沿用該輪寫入的 ETag，遇到較新的
手動控制變更就放棄清理，避免覆蓋重新啟用後的版本。

**2026-10-17 橘標整合：** 沿用 main 的標籤篩選、filter sheet、popup 置中與粉絲資源
分析事件，新增 SuperRich 1965 的獨立報價 state／輪詢、API、來源抓取及管理工具。
兩品牌共用「換匯」標籤與排序選單；綠標維持三列，橘標顯示 USD 100＋50、
TWD 1,000–100 兩列。單一品牌停用、失敗或到期不會清除另一品牌報價。
單品牌群聚使用該品牌顏色，混合群聚維持預設樣式，Google／HERE 行為一致。

`isSupportedLocation()` 接受兩份已驗證 mapping；未知換匯點仍不公開。
舊橘標快照使用 `Category = Currency Exchange`，CSV parser 在 runtime 將它
轉為空 Category 與 `Type = Currency Exchange`，以沿用 main 的唯一標籤入口。
不修改正式 CSV；未來由 Notion exporter 產生的新資料可直接使用 Type 欄位，
mapping validator 同時接受這兩種表示。所有 `Paused` 狀態與收藏 Slug 保持不變。

**2026-10-17～2026-11-28 的橘標上線歷程已移至[換匯決策歷史](../docs/archive/exchange-rates/decisions/tech-decisions-exchange-history.zh-TW.md#橘標上線歷程2026-10-172026-11-28)，標題與內容不變。** 包含單店查詢、瀏覽器與匿名傳輸、Actions 規劃與 bootstrap、正式上線接線、token 規則、Netlify Python 背景取價、重試契約、舊完整快照與分階段模式退役、GitHub Actions／GitHub cron 切換。現行流程從下方 2026-11-30 起記錄。

### 2026-10-31：兩品牌匯率卡片統一

列表與 Google／HERE popup 共用 `renderExchangeRates()`，以綠標的資訊層級統一呈現。
品牌列使用 SuperRich Thailand（綠標）與 SuperRich 1965（橘標）；面額列移除重複品牌字樣，
綠標保留三列，橘標保留 USD 100＋50、TWD 100–1,000 兩列來源報價。底部共用更新時間、
簡短聲明與官網連結；官網 URL 與無障礙名稱仍依品牌區分。

移除橘標卡片的單店刷新、狀態、重試時間與排序範圍區塊。缺價或過期時沿用原報價列的
「暫無報價」，排序選單旁統一說明只比較所選品牌中有有效報價的分店。
背景快取輪詢、到期撤價、兩品牌排序隔離及來源 collector 行為不變；單店 POST API 仍保留
只讀相容契約，卡片不再呼叫。正式地點名稱、筆記與 Notion／CSV 資料未更動。

### 2026-11-30：Netlify 定時派工與實際正式部署綁定

正式站橘標缺價查核確認兩個獨立問題：GitHub cron 嚴重漏跑，最後一輪還因延遲至
UTC 17:09 而 `outside_schedule` 零取價；網站已換版，但 Environment 的 production SHA
仍停在舊版本。使用者選擇改由 Netlify timer 派送 GitHub 取價，並把修正放入 PR #26。

- Netlify Scheduled Function 每日 `7,37 1-15 * * *` 只送固定 main workflow，
  不執行 Python、不讀寫報價，也不恢復舊 collector。GitHub cron 移除，保留人工派工。
- 專用 fine-grained GitHub token 限此 repository 的 Actions read/write，只放在 Netlify
  Functions／Production secret；不使用日常 gh token。派送與 Actions 分別檢查啟用旗標及
  實際 UTC `[01:00,16:00)`，POST 結果不明不重送；GitHub runner 排隊仍可能造成缺價。
- 正式 target 改為 `published-main`：以固定 Netlify site 的實際 published deploy 驗證
  ready／main／production 與完整 SHA，開啟 store 前固定該輪身分。來源與發布前維持
  同一 deploy／SHA 核對；不依 main HEAD，不跟隨執行中換版，不再人工維護 SHA variable。
  `environment-reviewed` 與 immutable Preview 相容模式保留。
- `outside_schedule` 仍零來源停止，但 workflow 明確失敗，摘要不再把略過當作成功更新。
  既有 source guard、epoch、冷卻、lease、ledger、控制與有效期全部延續。

啟用需先設定專用 token 與兩端旗標，再發布包含 dispatcher／workflow 的版本。
PR Preview 不會派送正式工作；正式 timer 須在合併發布後驗收。操作見兩份現行維運手冊。

### 2026-12-01：派送憑證的 Netlify scope 方案限制

實際設定時確認目前 Netlify 方案無法選取 granular scopes，UI 顯示「Upgrade to unlock」。
Production secret 的可用範圍是 Builds／Functions／Runtime，不能描述為 Functions-only。
維運文件改為優先 Functions-only；方案不支援時，須明確核准較廣的 scope，其他 deploy contexts 保持空白。
以合成 canary 執行乾淨版本的 build.sh 與 Vite build，公開 dist 不含 canary 或 token 變數名稱；
這只驗證目前建置不輸出憑證，不代表建置程式無權讀取它，也不代替 scope 的明確核准。

### 2026-12-02：橘標單店逾時的受控重試與更新順序

02:07Z 的 Actions 輪次在 Seacon Square Srinakarin 分店的 rate POST 等待超過 25 秒，
前 15 店已發布、1 店失敗、22 店未嘗試。來源診斷為 `stage=rate / status=null / reason=timeout`；
逐店函式的 503 是本站合成回應，不能據此判定官網回傳 HTTP 503。
新增單店重試以處理這類偶發逾時，並避免固定執行順序長期阻擋同一批分店。

- 重試放在 Actions 單店協調層，不開啟 generic collector retry。每店最多 2 次 quote、整輪最多
  2 次額外嘗試。每 HTTP 25 秒與整輪 12 分鐘上限維持原值；Actions 的每次來源 HTTP 前檢查
  上限為 8 秒，因此專用 quote request／deadline 改為 100／105 秒、lease 為 114 秒
  （75 秒最壞來源 HTTP＋24 秒三次請求前檢查）。其他 caller 的 base anonymous profile 保持 75／80 秒。
  新嘗試前保留 180 秒完整路徑及 30 秒收尾，涵蓋 token 到期前最多約 55 秒的準備等待；等待後重新判斷。
  實作審查確認原設計的 120＋15 秒低估準備等待與每個 HTTP 的部署／control／lease 檢查，故不沿用該數值。
- 僅接受 rate headers 前的已知 Python 傳輸逾時。第一次失敗先持久結案，確認來源與分店 lease
  都釋放成功，再保存 retry 名額並等待既有保護間隔（通常至少 60 秒）加 0～5 秒隨機延遲。
  單次 retry 等待上限 120 秒；較長冷卻或剩餘預算不足便停止，不為等待 retry 延長整輪工作。
  再次核對原 deploy／SHA、control、source epoch、guard、取消與預算後，才建立新 anonymous session。
  token GET 原有的一次逾時重試保留；最壞每店兩次 quote 合計 6 次 HTTP，全部計入診斷與 ledger。
- HTTP block／challenge、其他 HTTP 錯誤、資料或 token 驗證錯誤、storage／發布／清理失敗、
  unknown outcome、取消、lease 遺失與版本變更均不自動 retry。每次 failed quote 仍累計 breaker；
  有 retry 名額不代表可以解除冷卻。第二次失敗便停止，保留此前有效快取及完整歷史。
- 新版 ledger 分開保存嘗試歷史、來源請求數、retry 名額及分店最終結果；第一次失敗後的 cache hit
  不算本輪來源驗證。第一次結果與 retry reservation 必須寫入成功，才能開始第二次來源工作。
  terminal replay 維持零來源，未結案中斷不自動恢復；v1 的終止結果與過期 running 紀錄仍依原格式處理。
- 優先更新缺漏、到期與較舊的分店快取，執行順序與 ledger 固定 mapping 排列分離。
  公開 quote 的到期、控制版本、只讀 API 與前端契約維持不變。
- timer 維持 `7,37 1-15 * * *`。提前派工僅增加有限緩衝，不能保證排隊、全店取價與 retry 都在舊價到期前完成；
  驗收應核對有效 quote 覆蓋與延遲，不只看 workflow 顏色或派送 API 的 204。
- 自動時段維持整輪開始時檢查 UTC `[01:00,16:00)` 的既有語意。合法開始的工作可於 16:00 後
  完成與重試，仍受原 12 分鐘預算約束；不把開始時段改寫為所有來源 HTTP 的硬截止。

本項為本機實作，尚未部署或進行真實來源 retry 驗收。部署後須以實際 Actions、operation ledger、
source guard 與 38 店公開 quote 核對；本機 mock 不代表正式取價成功。

**部署狀態（2026-12-15 補記）：** 已隨 PR #27 於 2026-12-02 合併到 `main` 並部署。

同次審查補強：ownership 遠端讀取完成後再次檢查單店截止時間；Actions 的 token 準備等待納入
8 秒請求前檢查，`expires_in` 由實際成功的 token HTTP 嘗試起算，避免重試耗時被扣到新 token。
本地請求前檢查拒絕與官網失敗分開分類，停止工作但不因此新增 breaker 失敗或冷卻；
已知封鎖與來源結果不明時仍保留原保護。

後續審查以 24 店各 20 秒及逐店間隔重現：尚餘約 194 秒，尾端 14 店雖全可讀快取，仍因每店一律要求
210 秒完整取價預算而提前失敗。新增獨立的只讀收尾 callback，每店 30 秒讀取及 30 秒結案餘裕，
來源嘗試仍要求原 210 秒。只讀模式不建立 token 或 source／branch lease、不取價或重試來源，
並在等待後重新檢查 control、當前半小時、quote 到期與 ownership；無可重用快取即停止，不自動恢復來源模式。
結果仍依既有 ledger 持久化，cache hit 不算本輪來源驗證，terminal replay 維持零來源。

### 2026-12-02：帶美金或台幣比較（使用者自填美金成本）

分店面板比較「在台灣買美金再到 SuperRich 換泰銖」與「直接帶台幣換泰銖」。
美金路線需要台幣兌美金成本，這個數字由使用者自填（`fx_usd_cost`，只存本機），
不自動抓臺灣銀行牌告：使用者實際成本依銀行、線上換匯優惠與購買時間而不同，
而自動取價會新增外部來源、快取契約與失敗模式。未填時仍顯示損益兩平成本。

- 判斷式：美金路線較划算 ⇔ `USD 買入價 / 成本 > TWD 買入價` ⇔ `成本 < USD / TWD`。
  三個輸入都是 `rateScaledE6` 整數，判斷、損益兩平點（無條件捨去到 0.01）與
  每 NT$10,000 多換泰銖（四捨五入）全用 BigInt，邏輯在 `src/data/fx-route-compare.js`。
- 差距小於 0.1% 顯示「差不多」，此時只標示計算基準、不顯示「低於 NT$X 帶美金就划算」，
  因損益兩平點下方 0.1% 內的成本也判為差不多，兩句會互相矛盾。成本只接受 20～50，避免誤植。
  小數點接受 `.`、單一 `,`（iOS 小數鍵盤依地區只給逗號）、全形與中文輸入法的 `，`、`。`；
  20～50 範圍內逗號不可能是千分位。
- 綠標固定用 USD 100（缺價時不以 USD 50 代替），橘標用 USD 50/100。兩者任一缺價、
  報價過期或停用時不顯示比較，與報價列共用同一有效狀態。
- 成本在獨立的原生 `<dialog>`（桌機置中、手機底部 sheet）輸入，由地點資訊面板的
  「輸入我的美金成本／修改」開啟。最初放在篩選對話框，但成本不是篩選條件：手機需捲到底才看得到，
  按「顯示 N 個地點」關閉時還會清掉正在看的地點。獨立對話框保留地點資訊與捲動位置，
  輸入框是靜態 DOM，報價更新重繪面板不會中斷輸入；儲存後焦點回到重繪後的同一按鈕。
- 儲存（或 Enter）才套用；無效值（含空白）保留對話框與錯誤提示，不改既有成本。關閉、Escape、
  點背景都不變更，清除才移除成本。同值但小數位數不同（31.5／31.50）仍重繪，因面板照輸入顯示。
  其他分頁改動成本時以 `storage` 事件同步並重繪。關閉時若比較區塊已因報價過期消失，焦點回到地點標題。
  對話框附臺灣銀行牌告匯率連結（依介面語言開中文或英文頁），只開新分頁，不取價。
- 清單卡片只顯示一行精簡結論，避免 64 家換匯卡片各多三行；問句、計算基準與按鈕只在地點資訊。
  卡片與地點資訊仍共用同一份報價列、更新時間與聲明，只有這一段比較依版位不同。

2026-12-14 三個已被取代的輸入方案（攤入額外費用、依本次金額明示面額、簡化為匯率＋預計金額）已移至[換匯決策歷史](../docs/archive/exchange-rates/decisions/tech-decisions-exchange-history.zh-TW.md#帶美金或台幣比較已被取代的-2026-12-14-方案)。

#### 2026-12-14：依銀行櫃檯順序輸入美金、匯率與手續費

「預計換多少台幣」與實際流程相反：在銀行是先說要換多少**美金**，銀行依匯率算出台幣，
有手續費再加上去，客人事前不會知道台幣總額。上一版又要求把手續費自行「加進匯率」，
說明裡只剩一句沒有對應欄位的提醒，使用者找不到地方填。

- 對話框依櫃檯順序：`要換多少美金`（選填，預設 USD 1,000，整數 50～1,000,000）、
  `銀行匯率（1 美元 = 多少台幣）`（必填，20～50）、`手續費`（選填，台幣整數 0～100,000，空白或 0 視為沒有）。
  三欄一起驗證、依序回報第一個錯誤欄位，下方即時顯示
  `銀行應收：USD Q × R ＋ 手續費 F = NT$T`，可直接對照銀行報價。
- 比較：帶 Q 美金得 `Q × 美金買入價`；帶同樣的 T 台幣得 `T × 台幣買入價`，T = `round(Q × R) + F`。
  銀行以整數台幣收費，台幣路線用同一筆現金，手續費只算一次，不再攤成每美元成本或折算每萬台幣。
  判斷「差不多」仍用精確值；差額為兩邊四捨五入後的泰銖相減，ⓘ 的逐步算式加總一致。
  下限 USD 50 時，0.1% 之外的差額至少 ฿1。
- 面板與卡片：`帶美金較划算・換 USD 1,000 多 ฿104`（台幣較划算時為「換 USD 1,000 的錢多 ฿…」）；
  地點資訊另列 `USD 1,000 = NT$32,200` 與修改。ⓘ 依序列出銀行應收、帶美金、帶同樣台幣、相差與損益兩平，
  ⓘ 的備註不再提手續費。
- `localStorage`：`fx_usd_amount`、`fx_usd_cost`、`fx_fee_twd`。未發布的 `fx_budget_twd` 不再讀取。

#### 2026-12-14：審查修正（面額、說明時效、損益兩平用語、單一紀錄）

PR #28 審查以 Node 模擬重現四個問題，皆已修正並各補回歸測試：

- **面額**：綠標原本把整筆美金都用 USD 100 買入價計算，但允許輸入 USD 50。以匯率 32、USD 50、
  USD 100／50 買入價 32.90／32.80、TWD 1.0265 為例，原本說美金多 ฿3，實際是台幣多 ฿2。
  美金金額改為 50 的倍數（USD 20 以下的鈔票沒有報價可比）；綠標 100 元鈔用 USD 100 價、剩下的 50 元鈔用
  USD 50 價，橘標兩者同一個 USD 50/100 價。需要 USD 50 但分店沒有報價時，不借用 USD 100 價，
  面板、卡片與說明都改寫「這家分店沒有 USD 50 報價，無法比較 USD 1,050」，並保留修改按鈕。
  混合面額的損益兩平以每美元平均可換泰銖 ÷ 台幣買入價計算。
- **說明時效**：「怎麼算？」原本只在開啟時產生內容，報價到期後仍顯示舊匯率，違反
  [匯率有效期契約](../docs/exchange-rate-contract.zh-TW.md)。開著時改在每次匯率更新、到期、停用、
  設定儲存與跨分頁同步後重算（`refreshRouteExplanation`，由 `handleExchangeChange` 呼叫），
  沒有有效報價時改顯示無法計算。
- **損益兩平用語**：說明原本固定寫「低於此就帶美金」，在差不多（例如 32.29 對 32.30）或有手續費
  （32.1＋NT$100、USD 100，每美元實際 33.10）時與結論矛盾。損益兩平改為中性算式，另列
  「你的每美元成本（含手續費）X，低於／高於 Y，所以帶美金／台幣較划算」，差不多時只說相差不到 0.1%。
  因 0.1% 的差不多區間大於兩邊各自取兩位小數的誤差，顯示的成本與損益兩平大小關係必與結論一致（有測試掃描驗證）。
- **單一紀錄**：三個欄位原本分三次寫入且各自忽略錯誤，部分失敗時重新整理後會變成另一個結論。
  改為單一 `fx_usd_compare` JSON 紀錄（`{v:1, rate, usd, fee}`）一次寫入，失敗時保留上一份完整設定；
  仍可讀取先前未發布版本的分欄鍵，下次儲存時移除。

#### 2026-12-15：第二次審查修正（未填提示、差不多用語、跨分頁對話框）

PR #28 第二次審查重現三個問題，皆已修正並各補回歸測試：

- **未填提示**：未填匯率時面板寫「美金匯率低於 X 就帶美金」，X 是預設 USD 1,000（全為 100 元鈔）、
  不含手續費的損益兩平。以 USD 100／50 買入價 33.20／32.60、TWD 1.02 為例，提示是 32.54，
  但填 USD 50、匯率 32（低於 32.54）時實際是帶台幣多 ฿2；有手續費時同樣會反轉。
  改為中性的「損益兩平約 NT$32.54／美元（USD 100，含手續費）」：標明採用的面額，並說明要和含手續費的
  每美元成本比，不直接給方向。方向只在使用者填入自己的金額、匯率與手續費後才出現。
- **差不多用語**：說明的最後一行原本寫「你的每美元成本 32.58，和 32.54 相差不到 0.1%」，但兩個顯示值
  是各自取兩位小數後的結果，32.58 對 32.54 看起來差 0.12%；結論是用精確值判斷（0.095%）。
  差不多時改只列「你的每美元成本（含手續費）32.58。」，相差不到 0.1% 已在上一行的結果說明。
  帶美金／台幣的情況維持比大小，因 0.1% 的門檻大於顯示值的取整誤差，不會反向。
- **跨分頁對話框**：對話框開著時，另一個分頁儲存只更新背後的面板，對話框欄位仍是舊值，
  按儲存會用舊值蓋掉較新的設定。改為記錄對話框開啟後使用者改過的欄位；`storage` 事件時，
  沒改過的欄位帶入新值，並更新「銀行應收」與「清除」按鈕。儲存時保留使用者輸入的欄位，
  其他欄位用另一個分頁的值。對話框關閉時不更動，下次開啟再讀最新設定。

同一輪審查另提兩項非阻擋建議，也一併修正：

- 未填匯率時「怎麼算？」的損益兩平一行原本附「低於此，帶美金較划算」，改為與面板一致的中性
  「（和含手續費的每美元成本比較）」。
- 每美元成本不一定落在 0.01 上（例如 USD 1,000 × 32.175），原本用浮點數 `toFixed(2)` 顯示成 32.17。
  `formatCents` 改用整數四捨五入（沿用 `formatUsdCost`），顯示 32.18。判斷與差額本來就用 BigInt，不受影響。

#### 2026-12-15：未填提示改為標明金額的白話規則

未填匯率時，清單與面板顯示「換 USD 1,000，如果每美元成本（含手續費）低於 NT$32.35，帶美金通常較划算。」
「怎麼算？」改稱「分界點」（英文維持 Break-even），並列出每美元成本的算法。

- 以「如果」引出比較條件，將「含手續費」放在每美元成本旁。按「試算買美金的成本（含手續費）」後，
  只需填銀行另收的手續費，避免重複計入匯率已含的費用。
- 金額取自同一次比較的 `usdAmount`。同樣 USD 1,000 可以是十張百元鈔或二十張五十元鈔。
  綠標異價或缺 USD 50 報價時，提示註明「全用百元鈔」，即使依 USD 50 排序也能看到計算依據。
- 分界點無條件捨去到 0.01。每美元成本略低於分界點時，兩條路線的差額仍可能不到 0.1%，
  因此提示使用「通常較划算」，填入後仍依實際差額判斷是否「差不多」。
- 「怎麼算？」第一步在未填與填入後都以「你的成本：」開頭，與成本對話框的即時總額同一標籤，
  不會在儲存後改稱「在台灣換 USD …」。標籤原為「銀行應收」（以銀行角度描述），
  改為使用者角度的「你的成本」（英文 Your cost），每美元成本的定義也改寫為「你的成本（含手續費）÷ 美元金額」。
  地點資訊面板儲存後的「USD 1,000 = NT$32,200」也加上同一標籤，成為「你的成本：USD 1,000 = NT$32,200」，
  因此不再是中英文相同的字串。
- 清單卡片沿用與地點資訊同一句（2026-12-14 的規則）。以 Playwright 套 `styles.css` 量卡片寬度（12px、約 300px），
  中文提示由 1 行變 2 行；要縮回 1 行就得拿掉金額或「含手續費」，會回到第二次審查 P2 的問題，因此維持 2 行。
  英文原句為 3 行，改為「For USD 1,000, USD usually wins if each dollar costs under NT$32.35 with fees.」後為 2 行。
- 「試算」容易讓人以為不會保存，但儲存後設定留在本機並套用到所有分店。對話框不加說明
  （2026-12-14 已移除對話框說明；以 Playwright 模擬 iPhone SE（320×568，未含鍵盤）量得底部 sheet 上方仍有 118px，
  空間不是限制，而是維持精簡；未在實機或鍵盤開啟時確認），
  改為設定有變的儲存後以 snackbar 提示「已儲存在這台裝置，所有分店都用這組數字比較。」。
  `initUsdCostDialog` 以 `onSaved` callback 接收提示，模組不依賴 `ui.js`。
  寫入失敗時（例如 Safari「阻擋所有 Cookie」或儲存空間已滿）設定仍套用到這次瀏覽，`saveUsdComparison` 回傳
  `persisted: false`，提示改為「只在這次瀏覽有效，重新整理後不會保留。」，不宣稱已存在這台裝置。

### 2026-12-04：橘標整輪預算與既有 ledger 相容

[14:07Z 輪次](https://github.com/ginaz5/lingorm-map/actions/runs/47350554559)在 36 店成功發布、
0 店來源失敗後，以 `deadline` 留下 2 店未執行。途中 token 準備等待約 53.5 秒；
12 分鐘整輪預算扣除 180 秒單店路徑及 30 秒收尾後，約 8 分 30 秒便停止新增取價。
尾端 2 店只有上一個半小時的有效舊價，不能算本輪 cache hit，因此只讀收尾也無法完成。
這是工作准入預算不足，沒有符合 rate retry 條件的來源逾時。

新建 v2 輪次的預算改為 15 分鐘，保留每次新嘗試的 180＋30 秒餘裕，
使新增來源工作的門檻移至約 11 分 30 秒；workflow job 仍為 20 分鐘。
每 HTTP 25 秒、來源 lease、token 安全邊界、重試次數與所有部署／control／ownership 檢查維持原值。
快取收尾仍只接受當前 UTC 半小時報價，排程與公開 quote 有效期不變。

v1 ledger 僅接受歷史 12 分鐘期限；v2 接受精確的 12 或 15 分鐘期限。
既有紀錄保留原 deadline，running 不接續、逾期未結案維持 unknown outcome，
terminal replay 維持零來源；不因升級而延長舊工作或重新取價。
只接受 12 分鐘期限的舊 runner 無法驗證 15 分鐘 ledger，回滾時須先由相容版本查核與安全收尾，
並保留必要的相容 reader，不改寫 deadline、不刪 ledger 或重設來源保護。

本項仍待部署與實際定時輪次驗收；本機回歸測試不代表正式站已採用新預算。

**部署狀態（2026-12-15 補記）：** 已隨 PR #29 於 2026-12-06 合併到 `main` 並部署。

### 2026-12-07：橘標首次取得短效 token 的受控重試

[09:07Z 輪次](https://github.com/ginaz5/lingorm-map/actions/runs/47786724015)使用已上線的 15 分鐘預算，
但第一店的 token GET 雖回傳 HTTP 200，token 只剩 14 秒有效期，低於 30 秒安全餘裕。
程式以 `near_expiry_token` 拒絕送出 rate POST，留下 1 店失敗、37 店未執行、0 店發布。
既有 token 等待只處理 session 已快取的 token；首次收到短效 token 時會直接結束 session，
而既有協調層 retry 只接受 rate headers 前的 Python 逾時，因此沒有恢復機會。
逐店函式的 503 為本站合成結果，上游實際為 HTTP 200。下一個 09:37Z 輪次已完成 38 店發布。

在既有 Actions 協調層增加短效 token 的明確重試資格：最後一次 token GET 必須為 HTTP 200、
格式合法並診斷為 `near_expiry_token`，已知剩餘秒數為 0～30 的整數，且該 quote 沒有 rate POST。
0 只接受 transport 已判定尚未到期、取整後不足一秒的情況；`expired_token` 仍不重試。
診斷與 HTTP 次數須一致，先前最多只允許一次已知 headers 前 Python token GET 逾時；
403／429／challenge、其他 HTTP／網路／body／JSON／token 驗證錯誤均不得混入資格。

第一次失敗仍先持久結案，確認來源與分店 lease 都釋放成功，才保留 retry 名額；
等待原保護間隔與既有 jitter 後，再核對固定 deploy、control、source epoch、breaker、取消與預算，
並建立新 session。transport 保留 failed 狀態與 30 秒安全邊界，不在持有來源 lease 時立即重抓短效 token。
每店最多 2 次 quote、每輪 2 次額外嘗試、單次等待 120 秒、每 quote 最多 3 次來源 HTTP、
每店兩次 quote 合計 6 次 HTTP 與整輪 15 分鐘預算皆維持原值。

v2 ledger 保留失敗嘗試與 retry 資格；舊紀錄的 `retryEligible=false` 不會被升級後重新授權，
terminal replay 仍為零來源。新短效 token retry 紀錄需要能理解該資格的 reader；
只支援 rate-timeout retry 的舊 reader 即使能讀 15 分鐘期限，也無法驗證這類新紀錄，回滾須保留相容讀取能力。

本項仍待部署與真實來源恢復驗收；本機 mock 不代表正式重試已成功。

**部署狀態（2026-12-15 補記）：** 已隨 PR #30 於 2026-12-07 合併到 `main` 並部署。

### 2026-12-15：橘標 rate 端點改回官網 `/spr/front/exchange-rate/get`

[10:07Z 輪次](https://github.com/ginaz5/lingorm-map/actions/runs/49515014491)起，
token GET 仍回 HTTP 200，但 rate POST `/api/exchange-rate-service/v1/external-app-exchange-rate/get`
對 88、89 兩店都回 404（`application/json`，無 challenge）。09:37Z 同一 commit 才完成 38 店發布，
連續 4 輪經不同 Cloudflare 節點都是 404，判斷為上游移除該路由，不是本站程式或單一分店問題。
404 屬不可重試的 HTTP 錯誤，第一店失敗即停止整輪；第 3 次失敗觸發 1 小時 breaker，
其後輪次以 `cooldown` 略過並顯示綠勾，期間 38 店報價全部過期。

使用者在官網 DevTools 確認頁面改打 `POST /spr/front/exchange-rate/get`：payload 與既有
`filters`（company_code／branch_no）相同，沒有 `Authorization` header；回應 envelope 與
`data.datas[].denom_list[]` 欄位不變，既有 parser 可解析 USD 100-50 與 TWD 1000-100 買入價。

先只換三層 transport 的固定 rate URL（Node 匿名 session、Python wrapper 白名單、Python helper），
保留 token GET 與 Bearer header，維持每店 token＋rate 的來源請求計數、診斷、retry 資格、
ledger 與 runbook 契約。官網本身不送 token，因此 Bearer header 是否被接受只能由正式輪次驗證；
若改後回 400／401，再評估移除 token 階段（會牽動 2026-10-23 與 2026-12-07 的 token 規則）。
路徑同主機但 WAF 規則可能不同，GitHub runner 是否遇到 challenge 也待實測；403／challenge 仍沿用既有冷卻。
Python helper 的 URL 改以字面值固定於測試，避免三層常數只改其一時離線測試仍全數通過。

本項尚未部署；不清除 breaker 或 guard 來提前驗收。

### 2026-12-16 匯率曝光計數與事件參數

清單會一次產生多家分店的報價，也會在排序、切換語言或更新匯率時重繪。
若每次產生 HTML 都算一次曝光，畫面外的分店與重複渲染會高估使用量。
因此使用 IntersectionObserver，報價區或缺價提示至少有一半連續可見一秒才計數。
背景分頁、開啟的對話框與遮罩會中斷計時。沒有可用報價時，須等品牌狀態已知且載入結束才計缺價。

同一次頁面載入期間，清單和詳情共用分店與狀態的去重紀錄。
同店先缺價再取得報價時，`fx_rate_unavailable` 與 `fx_rate_view` 各計一次。
曝光只能說明畫面曾顯示，無法證明使用者讀完或已換匯。

依[地圖與匯率分析規格](MAP_ANALYTICS.md)逐一列出每個事件可傳送的參數，
避免 GTM 沿用上一次互動的欄位。匯率事件只傳已對照的分店代碼、品牌、面額選項、
操作來源及語言中適用的欄位。排除金額、個人匯率、費用、試算結果、搜尋原文、座標與回報內容。

### 2026-12-16：地點快照在 CDN 保留到下一次部署

`/api/locations` 回傳的是隨程式提交的 `data/locations.csv`，內容只會隨部署改變。
原本的 `Cache-Control: public, max-age=60` 讓 Netlify CDN 每個節點約每分鐘重新呼叫一次 function。
成功回應改加 `Netlify-CDN-Cache-Control: public, durable, s-maxage=31536000, must-revalidate`，
由 durable cache 讓各節點共用同一份回應。Netlify 每次部署都會自動讓 function 回應的快取失效，
所以新快照與回滾的部署仍會立即生效。瀏覽器端維持 60 秒加 stale-while-revalidate。
錯誤回應維持 `no-store`，讀取失敗不會被快取。部署後可用回應的 `Cache-Status` header 確認命中。

### 2026-12-24：收藏連結只提供、不覆蓋

網址列一直帶著 `?favs=`，原本開啟這種連結會直接用連結內容覆寫 `localStorage`，
使用者自己的收藏因此消失且無法復原。改為：

- `localStorage.favorites` 永遠是這個瀏覽器自己的清單，只有使用者操作才會改變。
- 連結裡有尚未收藏的公開地點時，先只列出這些地點，由使用者選擇「加入我的最愛」（取聯集）或「略過」。
- 決定前網址保留連結內容，重新整理仍會再次詢問。這段期間點愛心會照常存進自己的收藏。
- 連結內容都已收藏，或都不是公開地點時，不詢問。
- 已儲存的目的地篩選可能把分享的地點全部擋掉，因此決定前只在記憶體中暫停，決定後從 `localStorage` 還原。

未採用自動合併：打開連結不等於想收藏，而且加入後很難分辨哪些是別人的地點。

### 2026-12-24：搜尋比對方式

搜尋字拆成多個詞，每個詞都要出現在名稱、分類、城市、國家、標籤或筆記其中之一；
排序依序為名稱、標籤類欄位、筆記。比對前去除拉丁字母的重音與撇號，
但保留泰文母音與聲調，因為它們同樣是組合字元，去掉會讓不同的字變成相同。
預設標籤「LingOrm」不列入比對，否則搜尋 Ling 或 Orm 會列出大半地圖，蓋過筆記真正提到的地點。

簡繁互通採 OpenCC 的繁轉簡字表（Apache-2.0），取 Big5 常用字共約 1,900 字，兩邊都轉成簡體再比對。
字表 gzip 約 8 KB，輸入中文時才下載；下載失敗時搜尋仍可用，只是簡繁不互通。
未採用只收錄快照現有用字：新增地點時會悄悄漏字，或讓地點更新的 PR 多一道檢查。
簡繁用詞差異（例如芭達雅／芭提雅）不在處理範圍。

### 2026-12-24：Google Maps 載入逾時與瀏覽器測試

`<script>` 的 `error` 事件只涵蓋明確失敗；連線被擋住而沒有回應時，畫面會一直停在載入中。
因此 12 秒內沒有完成初始化就改用 HERE，之後才到的 Google 回呼會被忽略。
門檻太短會讓慢速行動網路的使用者白白切換並多下載一套 SDK，太長則讓受阻的使用者空等。
切換次數可由 `map_load_result`（`google`／`failed`，`map_load_ms` 約 12000）觀察後再調整。

單元測試使用假 DOM，抓不到瀏覽器重新序列化 `innerHTML`、對話框焦點與腳本載入順序這類問題，
因此新增 Playwright 測試（`npm run test:browser`），併入 CI 既有的 `test` 檢查。
測試使用正式 build，所有 API 與地圖 SDK 都是本機替身，不連線正式服務，也不使用正式地點快照。
`@playwright/test` 固定版本，避免瀏覽器版本與執行環境不一致。

### 2026-12-27：手機清單拖曳

使用者回報手機上很難把清單拖小。以真實觸控事件重現後有三個原因：

- **拖把手或標題列完全不動。** 觸控指標一開始由手指碰到的元素自動 capture；`#panel` 接手時，
  該元素發出的 `lostpointercapture` 會冒泡到 `#panel`，被當成拖曳結束。改為只處理 `#panel` 自己失去 capture。
  滑鼠沒有自動 capture，所以桌機模擬看不到這個問題。
- **清單捲過後，拉到頂也不會收合。** 原本在手勢開始時就決定交給捲動，必須放手再拉一次。
  改為捲到頂後由同一次手勢接手。接手後瀏覽器仍可能繼續捲動，因此往回推時暫時鎖住清單；
  清單的 `overscroll-behavior` 改為 `none`，避免回彈和收合同時發生。
- **慢拖要超過半程（約 175px）才換段。** 改為朝拖曳方向超過該段的 20%（約 70px）就換段，
  滑動門檻由 0.45 降為 0.3 px/ms，速度取放手前 100ms 的平均，停住再放手不算滑動。

取捨：把清單快速捲回頂端時，若手指還沒離開就到頂，清單會跟著縮小；這和一般地圖 App 相同。
瀏覽器測試（`tests/browser/sheet-drag.spec.mjs`）使用 Chromium 真實觸控，iOS Safari 仍需實機確認。

### 2026-12-30：第一次使用的說明，以及換匯店預設不顯示

使用者把地圖分享給朋友，朋友不知道網站在做什麼，也看不懂符號與標籤。以正式快照檢查首頁後，主要原因是：
畫面沒有任何一句話說明地圖收錄什麼；220 個公開地點中有 64 個是換匯店，又是唯一有顏色的 marker，
第一眼像換匯地圖；快速篩選最前面是「JKR 推薦」這類粉絲用語；手機的清單只露出一小截，看不出可以打開。

**說明卡（`src/features/guide.js`）**
- 每個瀏覽器自動開啟一次，包含以前就用過地圖的人；關閉後以 `guide_seen` 記錄，之後從選單的「使用說明」重開。
  原本只給新訪客看，但看不懂的朋友多半已經開過網站，反而看不到。
- 一次只跳一個視窗：新訪客看過說明卡後，「最近更新」視為已讀；以前用過的人則留到下次進站再顯示。
- 分享的地點或收藏連結已經說明了要看什麼，因此不蓋上說明卡，下次一般造訪再顯示。
  網址平常就帶著使用者自己的 `?favs=`，所以只有連結含尚未收藏的地點時才算分享。
- 圖示說明直接使用正式的 marker class，樣式改了說明也會跟著改。
- 選「想先看什麼」會清掉其他條件，只套用一個篩選並打開清單。資料還沒載入時先記住，載入後再套用。

**換匯店預設不列出（清單與地圖一致）**
- 選「換匯」標籤、搜尋、看我的最愛，或還沒處理分享的收藏時才列出。
- 目前條件只有換匯店符合時仍會列出：部分目的地只有換匯店，隱藏後會變成空白。
- 匯率排序只對換匯店有意義，因此選排序會一併選「換匯」標籤，離開標籤就還原排序。
  排序會因報價過期自動還原；若以排序本身決定是否顯示，正在看的分店會突然消失。
- 結果數只寫目前列出的數量。寫成「156 / 220」會讓人以為少載入了東西。

**首頁**
- 快速篩選順序為換匯、地點標籤、類別（由多到少）。換匯店預設不顯示，因此放在目的地旁邊，手機不必滑就看得到；
  地點標籤的意思由說明卡解釋。
- 拿掉快速篩選列右側的「更多」箭頭：它蓋住一個 chip，而一般人知道這種列可以滑。改讓整列延伸到螢幕邊緣，
  露出被切到的 chip。滑鼠沒有左右捲動，箭頭原本是唯一的方式，因此滾輪在這一列改為左右捲。
- 點數字圓點時，在放大開始就重算群聚。群聚套件只在地圖停下（`idle`）後重算，這約一秒內舊圓點會飛出畫面，
  看起來像卡住。只在點圓點時提早重算；拖曳、雙指縮放仍等地圖停下，避免連續重建圖釘。
- 手機面板加上標題，在 peek 顯示「查看清單」，點標題列任一處都能打開。桌機維持原樣，不顯示標題。

**未採用：**
- 逐步導覽（一步步指出按鈕）：每一步都要點掉，版面一改就要重做，而且沒有回答「這是什麼網站」。
- 只調整首頁、不加說明卡：圖示和標籤的意思仍然沒有地方說明。
- 把換匯店移到獨立頁面：同一個地點兩套清單與地圖，搜尋和收藏也要各做一次。

### 2026-12-31：附近地點與連結預覽

**附近地點**
- 定位功能一直都在，但不容易發現：2026-11-30 改版（#24）把頁首的「定位」移到地圖右下角，桌機原有的文字也拿掉，只剩圖示。
  按下後也看不出結果：地圖維持原本的縮放，藍點（zIndex 999）又被數字圓點（1000 以上）蓋住。
- 按鈕改為圖示加文字「附近地點」。定位後放大到看得到最近五個地點，最多 zoom 17；藍點放在最上層，且不攔截點擊。
- 只計算目前清單上的地點，因此先選「換匯」再按就是找最近的分店。
- 30 公里內沒有地點時不改縮放，改顯示提示。
- 位置只在瀏覽器裡計算，不傳送也不儲存。

**連結預覽**
- 收到連結的人點開前就要看得出這是什麼，因此預覽改為 1200×630 大圖，加上「LingOrm 踩點地圖」和一句介紹。
- 圖上的地圖是自己畫的，不使用 Google 或 HERE 的圖磚；原始檔是 `note/share-image.html`。圓點數字只是示意，新增地點不必重做。
- 換圖時要換檔名，因為聊天軟體會快取同一個圖片網址。

**粉絲資源入口**
- 原本只有選單第四項，首頁、清單和說明卡都沒有提到。使用說明加上「想更認識 LingOrm？」，因為第一次來的人正好會看到，也最需要。
- 粉絲資源疊在使用說明上面，關閉後回到使用說明，可以接著選起點。
- 選單的圖示從愛心改成書本，避免和「收藏」混淆。
- `interaction_source` 新增 `guide`，可以和選單的開啟次數比較。

**粉絲資源的版面**
- iPhone Safari（可視高度約 664px）原本要滑 3.6 個畫面才看得完，看不出有哪些內容。改成四類的清單、介紹點開才看，約 1.4 個畫面。
- 收起時保留一行副標，因為「LOism」這類名稱看不出內容。介紹、作者和網站連結都在展開後，沒有刪掉任何內容。
- 使用原生 `<details>`，不需要另外處理鍵盤與報讀。展開後捲動到看得見。
- Fanpage 的「近期活動行程」獨立成一列，和新聞放在一起；分析仍記為 `lingorm_fanpage` 的 `schedule`。
  它沒有更多介紹，因此直接是連結，圖示用 ↗ 和展開的 ⌄ 區分。

**未採用：**
- 首頁改成入口頁：內容和說明卡重複，而且每次造訪都要多按一次。
- 粉絲資源放在清單最上面、地點介紹最下面，或做成專屬連結：擁有者只選使用說明。放進快速篩選列則會和篩選混淆。
- 粉絲資源的介紹直接列出、整列連到網站：做過並看過預覽，約 2 個畫面，擁有者選擇點開才看。
