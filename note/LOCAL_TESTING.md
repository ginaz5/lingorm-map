# Local Testing Before Netlify Deploy

建議先在本機完整測試，確認沒問題後才 push 到 GitHub。Netlify 只對 production deploy（merge 到 `main`）收 credits，
Deploy Preview 免費，但仍會用到 Functions 運算；規則見下方「省 Netlify credits 的原則」。

Location 資料以已驗證的 CSV 快照隨程式版本部署：由 Notion 匯出 → 驗證 → 更新
`data/locations.csv` → 提交部署；回滾即 `git revert` 該筆 `data/locations.csv` 變更。
指令見 `CLAUDE.md` 的 Location data workflow。

## 目標

- 本機驗證 HTML、Netlify Function、目前選定的 location data source 都正常
- 確認後才 push feature branch、建立 PR，並驗證 Netlify Deploy Preview
- 避免每次小修改都觸發 Netlify deploy

## 前置設定

確認已安裝 Netlify CLI：

```bash
netlify --version
```

如果尚未安裝：

```bash
npm install -g netlify-cli
```

第一次使用需登入並連結站台：

```bash
netlify login
netlify status
```

如果尚未 link：

```bash
netlify link
```

## 本機環境變數

在專案根目錄建立 `.env`，內容可參考 `.env.example`：

```bash
GOOGLE_MAPS_KEY=your_google_maps_key
GOOGLE_MAP_ID=your_google_map_id
HERE_API_KEY=your_here_api_key
DATA_SOURCE=notion
```

注意：

- `.env` 已在 `.gitignore` 中，不要 commit。
- `DATA_SOURCE=notion` 會讀取已提交並驗證的 `data/locations.csv`，是唯一支援的值，也是未設定時的預設值。舊版 `DATA_SOURCE=sheet` 回滾路徑已於 2026-07-21 三狀態 cutover 後停用（`build.sh` 會直接拒絕），不要使用。
- 不要直接用瀏覽器打開 `index.html` 測試，因為那樣測不到 `/api/locations` Netlify Function。

## 每次修改後的本機測試流程

1. 跑靜態型別檢查：

```bash
npm run typecheck
```

預期 TypeScript 以 strict、no-emit `checkJs` 模式完成且沒有錯誤。專案 runtime 仍是 JavaScript，這一步不會產生編譯檔。

2. 跑自動測試：

```bash
node --test tests/*.test.mjs
```

預期結果：

```text
pass 106
fail 0
```

實際測試數量可能會隨新增測試而增加，重點是 `fail 0`。

3. 啟動 Netlify 本機環境：

```bash
netlify dev
```

通常會開在：

```text
http://localhost:8888
```

4. 測試 API：

先確認 Google Maps runtime config：

```text
http://localhost:8888/api/config
```

這個 endpoint 是由 Netlify Function 執行，但回應會提供給前端地圖 SDK，因此在瀏覽器 Network 面板看見 `googleMapsKey`／`hereApiKey` 是預期行為。Browser SDK key 必須設定網站與 API restriction；`NOTION_API_KEY`、`GOOGLE_PLACE_KEY` 等 server-only credential 則絕對不應出現在此回應。

預期：

```json
{"hereApiKey":"...","googleMapsKey":"...","googleMapId":"..."}
```

再確認 location CSV endpoint：

```text
http://localhost:8888/api/locations
```

預期：

- 看到 CSV 內容
- 第一行是所選來源的 app schema。`DATA_SOURCE=notion` 時應為：

```text
"Location Name","Location Name ZH","Thai / Alt Name","Google Maps URL","Category","Notes","Notes ZH","Source URL","Source Tags","Verification Status","Lat","Lng","Icon","Country Code","Destination Key","Type","Slug"
```

如果回傳錯誤 JSON，先執行 `node scripts/validate-location-snapshot.mjs data/locations.csv`。

如果地圖顯示「這個網頁並未正確載入 Google 地圖」，請到 Google Cloud Console 的 Maps API key restriction 加入本機 referrer：

```text
http://localhost:8888/*
```

若你使用不同 port，也要加入對應 port，例如：

```text
http://localhost:8889/*
```

5. 測試網站首頁：

```text
http://localhost:8888
```

檢查：

- 地圖正常載入
- 卡片名稱、類別、說明正常顯示，且不顯示審核狀態
- 沒有空白卡片
- 地圖填滿整個視窗；搜尋列與篩選 chip 浮在上方；Google／HERE 的 logo 與條款連結在預設狀態可見（手機開啟時 sheet 在 peek；桌機面板展開或收合時）
- 語言切換正常；選取「餐廳」後切 English 再切回中文，類別值持續為 `Restaurant`，搜尋、標籤、目的地、僅看收藏及結果集合不變；快捷與已套用條件 chip 只翻譯顯示文字，仍可正確取消。
- 篩選順序為「類別／標籤／目的地」；預設選項為「所有標籤／All labels」，中文標籤顯示 LingOrm、JKR 推薦、JKR 應援、留友看，英文維持正式 Type 值
- 標籤旁的資訊按鈕可透過桌機 hover／focus 或點擊開啟分類說明，並能以點擊外部、再次點擊或 Escape 關閉；手機點擊可正常操作
- 標籤可與搜尋、類別、目的地及收藏條件正確交集篩選
- 點 marker 或卡片會在面板開啟地點詳細資訊（不再出現 InfoWindow／InfoBubble），同時顯示類別與 Type badge；「返回清單」或 Escape 回到原本的清單位置。Google Maps 與 HERE 都要確認
- 手機版以 `Bar / Rooftop Club`、`JKR Fan Projects`、`酒吧/天台俱樂部` 等最長篩選文字檢查，320px 與一般手機寬度都不裁切或水平溢出
- 用手指或滑鼠點開地點、返回清單、關閉選單時，都不會出現藍色焦點框；改用鍵盤 Tab 時要有。請用 iPhone Safari 確認，Chrome 看不出差別
- 「附近地點」按鈕浮在地圖右下（手機跟著 sheet 上下移動，sheet 全開時隱藏），桌機不與 Google／HERE 縮放鍵重疊，手機的提示訊息在按鈕上方
- 允許定位後點「附近地點」：放大到看得到最近幾個地點，藍點在圖釘與數字圓點之上；先選「換匯」時改看最近的分店；30 公里內沒有地點時不改縮放，並顯示提示。桌機可在 DevTools 的 Sensors 設定位置
- 左上角選單（抽屜）在 320px、390px 與桌機寬度下，中英文完整顯示；開啟時搜尋列、chip 與定位鍵淡出，抽屜旁不露出半截元件；語言（中文｜English）與主題（淺色｜深色）兩個選項都顯示、目前值反白，點選各選項會直接套用對應值，點目前選項不變；設定即時生效且選單保持開啟，關閉後焦點回到 ☰；粉絲資源、問題回報會先關閉選單再開啟對話框；Escape／點背景可關閉
- 使用說明：用無痕視窗開首頁會自動開啟一次，關閉後重新整理不再出現；以前用過的人（已有 `last_visit_time`、沒有 `guide_seen`）也會看到一次，下次進站才出現「最近更新」；用 `/?place=<slug>` 或含有未收藏地點的 `/?favs=` 連結進站不會被蓋住，下次開首頁才出現；選單「使用說明」可重開。選「想先看什麼」的任一項會直接套用篩選並顯示清單；「想更認識 LingOrm？」開啟粉絲資源，關閉後回到使用說明。320px／390px、中英文、深淺色都要看
- 粉絲資源：分成四類，點一列會展開介紹、作者與網站連結，再點一次收起；展開最下面的項目時會自動捲到看得見。「近期活動行程」直接在新分頁開啟。手機為單欄，桌機為兩欄
- 換匯店預設不在清單與地圖上；選「換匯」、搜尋分店或看我的最愛時才出現，選匯率排序會一併選「換匯」。只有換匯店的目的地仍會列出分店
- 手機 peek 時點「查看清單」或標題列會展開到 half；桌機面板不顯示標題，搜尋列下方直接是地點數
- 目的地可跨國複選，國家 checkbox 能全選／取消子目的地，部分選取時顯示 indeterminate
- 目的地變更立即套用，重新整理後保留，且地圖自動縮放至全部篩選結果
- 手機版 bottom sheet：拖曳把手或標頭可在 peek／half／full 間切換，快速滑動會跳到下一段；half 時在清單上往上滑會展開，full 時清單可捲動，捲到頂後同一次手勢繼續往下拉會收合；慢拖約 70px 即換段；點把手切換 half／full。實機（iOS Safari、Android Chrome）都要測
- 點列表卡片後，即使該地點在 zoom 15 仍落在群聚內，也會出現較大的「已選取」圖釘；返回清單後圖釘消失
- 手機版 320px／390px：點地圖標記或列表卡片後，sheet 升到 half，地點落在 sheet 與搜尋列之間的可見地圖中央；點標記維持原縮放、點卡片縮放到 15。Google Maps 與 HERE 都要確認。回歸測試：`node --test tests/place-focus.test.mjs tests/bottom-sheet.test.mjs`
- 手機開啟地點後單指拖曳地圖：sheet 降到 peek，只顯示一行地點名稱；點把手回到 half（peek→half→full）
- Google 地圖點數字圓點：一開始放大就散開成較小的圓點或圖釘，跟著地圖移動；放大途中不會只剩一顆舊圓點或整片空白
- 深色模式：一般地點 marker／群聚為淺色，與綠標（綠）、橘標（橘）、使用者位置（藍）四者可清楚區分
- 桌機：左側面板可用右緣按鈕收合／展開，收合時地圖全寬；chip 列在搜尋列右側可水平捲動
- 搜尋：手機點搜尋框時 sheet 展開到 full、按 Enter 回到 half；有文字時顯示清除（×）
- 分享：地點資訊的「分享」在手機開啟系統分享面板、桌機複製連結；開啟 `/?place=<slug>` 會直接顯示該地點並保留網址；重新整理保留地點，瀏覽器上一頁／下一頁可往返清單與地點；無效或未發布連結顯示提示並回清單
- 篩選：按「顯示 N 個地點」會關閉篩選對話框並顯示清單；快速篩選排除正在看的地點時，同步關閉資訊與選取圖釘。移除條件 chip 只移除該條件；目的地顯示實際城市名稱。
- 零結果：「清除搜尋與篩選」保留收藏及僅看收藏設定；「瀏覽所有地點」另外取消僅看收藏，但不刪收藏。未收藏時顯示收藏引導。
- 鍵盤：收合桌機面板後 Tab 不進隱藏內容，展開鍵仍可用；手機 Tab 進清單內容會展開；進入地點聚焦標題，返回回到原卡片或清單，且不捲動整個頁面。
- 背景更新：在列表／地點中聚焦收藏或導航，再讓模擬匯率刷新；焦點、捲動與面板高度保持，使用者改篩選／排序才切換畫面。
- 匯率排序：在手機地點頁／peek，以及桌機收合面板中，手動選綠標或橘標的 USD／TWD、或切回一般排序，皆返回清單頂端並顯示面板；背景報價更新不觸發這些畫面切換。
- 返回與收藏：清單→地點 A→地點 B，修改收藏後上一頁／下一頁／重新整理，收藏不會還原成舊值；「返回清單」保留原清單位置，首頁重設不產生導覽迴圈。分享地點不符合既有篩選時會提示，返回清單保留條件。
- 分享載入失敗：帶 `?place=<slug>` 開啟時，模擬 `/api/locations` 失敗；顯示獨立載入錯誤與「重新載入」，手機展開至 half。重試保留網址、搜尋、篩選與收藏；成功後仍可開啟分享地點。只有成功載入快照後，才判斷連結是否為無效／未發布地點。
- 手機清單收藏／導航／Maps 按鈕可點範圍至少 44×44px；英文模式的收藏無障礙名稱也切換成英文。頁面允許使用者自行縮放。
- 快捷篩選列順序為篩選、目的地、換匯、地點標籤、類別；超出寬度時滑到螢幕邊緣，露出被切到的 chip。手機用手指滑、桌機用滑鼠滾輪或觸控板，都能到最後一個 chip；鍵盤 Tab 到看不見的 chip 時會自動捲入畫面。
- 地圖 fallback：開啟東京等曼谷以外地點後，觸發 Google 授權／quota fallback；HERE 應保留該地點與縮放。腳本載入期間改選或取消地點，以最新操作為準。HERE 桌機於 740px／1000px 收合面板後選 marker，面板展開後圖釘仍在可見地圖中央。
- 安裝：Android Chrome「安裝應用程式」與 iOS Safari「加入主畫面」後以全螢幕開啟；已安裝開啟時選單不顯示「加到主畫面」；DevTools → Application → Manifest 無錯誤
- 問題回報可開啟、驗證必填欄位並完成本機 mock 送出
- 列表與地圖只顯示 `Published`

## 確認後才部署

確認本機測試都通過後，再 commit：

```bash
npm run typecheck
npm test
python3 -I -B tests/exchange-rates-1965-python-http.test.py
npm run test:browser   # 第一次先執行 npx playwright install chromium
npm run build
git status --short
git add <changed-files>
git commit -m "Describe the change in one imperative sentence"
```

最後才 push feature branch：

```bash
git push -u origin <feature-branch>
```

接著建立 PR，並使用 `.github/pull_request_template.md` 的格式：

1. 等待 CI `test` 與 Netlify Deploy Preview 完成。
2. 有畫面變化時，先用本機 Playwright 截圖檢查手機（390px）與桌機寬度；在 preview URL 重跑 API、地圖、篩選與 favorites 檢查。
3. 確認 preview 正常後才以 squash merge PR，merge 後刪除 feature branch；merge 到 `main` 才會觸發 production deploy。

AI agent 可以自行 commit、push、開 PR；能否自行 merge 依變更類型分級（一般／UI／高風險），
規則見 `AGENTS.md` 的 Git and Deployment。

## 省 Netlify credits 的原則

- 可以多次 local edit、local test、local commit。
- 不要直接 push 到 `main`（`main` ruleset 也會擋）；使用 feature branch + PR Deploy Preview。
- 等本機確認後再 push feature branch。
- Netlify 只對 production deploy 收 credits：每次 merge 到 `main` 並 build 會用掉 15 credits。Deploy Preview 免費，
  只有 preview 期間 Functions 用到的運算照計。要省 credits，就減少 merge 次數，小改動可以併進已開著的 PR。
- 整個 PR 只改 `*.md` 時，在 PR 標題與每個 commit 標題加 `[skip netlify]`，merge 時就會跳過 production deploy。
- PR 只要改到其他檔案，任何 commit 都不要加 `[skip netlify]`。squash 預設會把所有 commit 訊息寫進 `main` 的 commit，
  留下的標記會讓這次 production deploy 被跳過。也不要用 `[skip ci]`，它會一併跳過 GitHub Actions 的 `test` 檢查，merge 前就無法確認 CI 結果。
- PR preview 驗證完成後才 merge；production branch 的更新會觸發 production deploy。

## 換匯功能上線與維運手冊

本節記錄 SuperRich Thailand（綠標）的部署與維運。
兩品牌共用的資料、到期與公開 API 邊界見[匯率資料契約](../docs/exchange-rate-contract.zh-TW.md)。
橘標使用獨立的 [Actions 維運手冊](../docs/superrich1965-actions-runbook.zh-TW.md)
與 [Netlify 快取維運手冊](../docs/superrich1965-netlify-runbook.zh-TW.md)；
早期階段設計與驗收歷程已移至[歷史索引](../docs/archive/README.md)。

### 報價更新時段

- 採泰國時間（`Asia/Bangkok`，UTC+7）：08:00 開始，每 30 分鐘一輪，最後一輪 22:30。
- Netlify 使用 UTC cron `0,30 1-15 * * *`，每天 30 輪；23:00～隔天 08:00 排程不抓取來源。
- 時段只由 cron 控制。Run now 或本機 `netlify functions:invoke` 任何時間都會真的抓取來源（一輪約 27 個請求）並寫入快照，仍受控制旗標與 breaker 冷卻限制；失敗也會計入 breaker。
- 夜間手動抓到的快照同樣在下一個半小時邊界加 35 分鐘到期（例：23:10 抓取 → 下一輪 23:30 → 隔天 00:05 到期），之後回到「暫無報價」。
- 沒有手動觸發時，22:30 的快照在 23:35 到期；夜間顯示「暫無報價」，最佳匯率排序停用，分店與連結仍可使用。
- 前端每 60 秒向本站 API 確認狀態，這些請求不會抓取 SuperRich；08:00 新快照完成後恢復報價。

### 上線前的驗證清單

除了本文件前面「每次修改後的本機測試流程」之外，換匯功能多這幾項：

```bash
node --test tests/exchange-rates-*.test.mjs tests/i18n-ui.test.mjs tests/styles-extraction.test.mjs tests/view-first-ui.test.mjs
node scripts/validate-superrich-mapping.mjs data/superrich-branches.json data/locations.csv
npm run fx:control -- status
```

`fx:control -- status` 在本機／未設定 Netlify 憑證時會失敗是正常的——這
支指令設計上只連正式或已 `netlify link` 的站台儲存；本機驗證的重點是
`node --test` 全過與 mapping 腳本無誤。

到期行為另以有有效報價的頁面驗證：切成離線、讓 API 請求跨過到期時間，
以及切到背景後等到過期再切回。三種情況都應撤下數字與「最佳」標示、
回一般排序；恢復連線且取得新快照後可以再次顯示報價。
`tests/exchange-rates-ui.test.mjs` 以模擬時鐘涵蓋這些情境。

換匯點的顯示以兩品牌 mapping 的聯集與正式發布規則為準：
`data/superrich-branches.json` 與 `data/superrich1965-branches.json` 以外的換匯 Slug
不會出現在清單、搜尋、收藏、計數、目的地選項或地圖上（`isSupportedLocation()`）。
兩個品牌各自讀取控制與報價；一般地點沿用位置發布規則。

### 排程首次啟用（正式環境）

Deploy Preview 與 branch deploy **不會自動排程**，只能手動觸發；即使
`main` 已 merge，正式環境的 Netlify Scheduled Function 要等下一個排定
時間才會第一次自動執行。因此第一次上線要依序做：

1. 先確認正式環境目前的控制狀態：

   ```bash
   npm run fx:control -- status
   ```

   `control` 為 `null` 代表尚未建立過控制物件，會回退到 `EXCHANGE_RATES_ENABLED`。
   **這個回退值決定要不要做第 2 步**：設為 `false`（或未設定）時服務保持
   disabled，必須人工啟用；設為 `true` 時第一次排程執行會自己以
   `ensureFetchControl()` 建立 enabled 的控制物件並開始發布快照，第 2 步變成
   非必要，第 1 步看到 `enabled: true` 也屬正常。

2. 若回退值是 `false`（或想明確建立一個有版本的控制物件），建立／更新正式的控制旗標：

   ```bash
   npm run fx:control -- enable
   ```

3. **人工觸發第一輪抓取**（不要空等排程；任何時段都能觸發，但夜間快照約 30 分鐘後到期），用 Netlify UI 的「Run now」或：

   ```bash
   netlify functions:invoke exchange-rates-fetch
   ```

4. 確認 API 與前台數字：

   ```text
   https://lingorm-map.netlify.app/api/exchange-rates
   ```

   預期 `enabled: true`、`snapshot` 非 `null`；前台以「換匯」標籤篩選後，26 個
   分店都能看到報價（USD 50、100 同價時合併，異價或缺價時分開；無報價顯示「暫無報價」，不是空白或錯誤畫面）。

5. **再驗證更新時段內接下來兩個排定批次**（每 30 分鐘一次；即等 30～60 分鐘後重
   查一次 API 的 `checkedAt`／`snapshot.completedAt` 有沒有前進），確認
   排程本身、不只是手動觸發那一次，是正常運作的。

只改 `EXCHANGE_RATES_ENABLED` 這個環境變數**不會**讓上面任何一步提前生
效——見下一節。

### 執行期停用 vs. 環境變數：差異與怎麼操作

這是兩層不同的開關，日常操作幾乎都只會用到第一種：

| | 執行期控制旗標 | `EXCHANGE_RATES_ENABLED` 環境變數 |
| --- | --- | --- |
| 怎麼改 | `npm run fx:control -- enable` / `disable --reason <code>` | Netlify 網站設定裡改環境變數 |
| 何時生效 | **立即**（下一次 API 讀取／排程檢查就看到） | **只在下一次部署之後**才生效 |
| 用途 | 日常開關、來源出事故時緊急停用 | 這個站台從一開始要不要有這個功能（沒有控制旗標時的預設回退值） |
| 停用後前台行為 | `enabled:false`；卡片、綠色標記與標籤選項都還在，只是三列報價變成「暫無報價」，篩選與收藏不受影響 | 同左 |

**常見誤區：** 改了 Netlify 環境變數的 `EXCHANGE_RATES_ENABLED` 之後，
以為存檔就生效——實際上要另外觸發一次部署（哪怕程式碼沒改）才會被讀
到新值。日常「先關掉」請一律用 `npm run fx:control -- disable --reason
<code>`，不要改環境變數。

### Circuit breaker 復原

來源回應 403／429 會被視為「來源在限流／封鎖」，立即封鎖並依
6h → 24h → 自動停用逐步升級；連續 3 輪全失敗（非 403／429）則退避 1
小時。**`npm run fx:control -- enable` 只會清除連續失敗計數，不會清除
尚未到期的封鎖期限**（含 `Retry-After`）——這是刻意的：如果來源還在限
流，手動重新啟用又立刻重抓只會再觸發一次封鎖。

排查步驟：

1. `npm run fx:control -- status`，看 `breaker.blockedUntil` 是否還沒
   到。
2. 沒過期：等到期，或找到來源限流的根本原因後再等；不要反覆
   enable/disable 試探。
3. 已過期：下一輪排程（泰國時間 08:00～22:30，每 30 分鐘）會自動恢復抓取，也可以隨時用
   `netlify functions:invoke exchange-rates-fetch` 人工觸發一次確認。
4. 恢復後應該看到 `breaker` 的失敗計數歸零、`snapshot` 更新到最新
   `completedAt`。

### 資料來源故障時，預期會發生什麼（降級檢查清單）

來源故障（逾時、格式錯誤、HTTP 錯誤、封鎖中）時，前台**不應該**看到
任何額外的錯誤畫面、彈窗或空白區塊；逐項確認：

- 「換匯」標籤選項、26 個分店卡片、地圖上的綠色標記／綠色群聚：都還在。
- 三列報價：顯示「暫無報價」（`fx_unavailable`），不是 0、空白或
  crash。
- 免責文字、官網連結、Google Maps 營業時間連結：正常顯示，不受影響。
- 類別／標籤、搜尋、目的地、收藏依交集篩選換匯點；換匯點的類別為空，
  可透過「換匯」標籤選取。
- 最佳匯率排序：選取換匯標籤或清單包含換匯分店時，沒有可用報價仍保留停用的排序控制，
  提示目前無有效報價並自動退回一般排序；有部分報價時，只停用缺少報價的幣別選項。
- 訪客端每 60 秒仍會照常向 `/api/exchange-rates` 確認一次；沒有因為故
  障就停止確認或需要重新整理頁面才能恢復。

若上面任何一項不成立，先查 `npm run fx:control -- status` 的
`control`／`breaker`／`snapshot` 三個物件，再對照
[匯率資料契約](../docs/exchange-rate-contract.zh-TW.md) 的快取與前端行為；這是故障排查的第一步，不是重新部署。

---

## 常見問題

### API 沒有回傳預期的 location 資料

可能原因：

- `/api/locations` 無法取得 CSV
- CSV headers 不符合 app schema
- `DATA_SOURCE` 沒有被 `netlify dev` 載入，或誤設為已停用的 `sheet`
- `data/locations.csv` 遺失或驗證失敗

先打開：

```text
http://localhost:8888/api/locations
```

確認 API 回傳內容。

### 地圖顯示 Google Maps 載入錯誤

可能原因：

- `/api/config` 沒有回傳 `googleMapsKey` / `googleMapId`
- `.env` 沒有設定 `GOOGLE_MAPS_KEY` 或 `GOOGLE_MAP_ID`
- Google Cloud Console 的 API key HTTP referrer restriction 沒有允許 `http://localhost:8888/*`

先打開：

```text
http://localhost:8888/api/config
```

如果 config 正常，再檢查 Google Cloud Console 的 key restriction。

### 直接開 index.html 看起來正常，可以算通過嗎？

不算。直接開檔案只能測靜態 HTML 和內建資料，不能測 Netlify Function、環境變數、`/api/locations`。


## 橘標整合與維運

橘標 38 家位置已發布，正式報價由 GitHub Actions 使用 Python 傳輸逐店發布至 Netlify Blobs。
Netlify 的 dispatch-only 定時函式以 `7,37 1-15 * * *` 派工，泰國 08:07～22:37 每半小時一輪；
GitHub cron 已移除，手動 workflow 保留。自動派工與實際取價都須在 UTC 01:00 起、16:00 前，
GitHub runner 延遲超出時段以 `outside_schedule` 零來源停止並讓 workflow 明確失敗。
正式 target 每輪核對實際發布部署並固定 deploy ID／SHA，不再人工更新 SHA variable。
公開報價依原有效期到期；舊橘標 Python collector／worker、建置打包與專用控制 CLI 維持退役。

- [Actions 排程與維運](../docs/superrich1965-actions-runbook.zh-TW.md)：自動派工啟停、部署核對、手動取價及故障處理。
- [Netlify 快取維運](../docs/superrich1965-netlify-runbook.zh-TW.md)：專用派工憑證、公開 API、Blobs 與部署驗收。
- [匯率資料契約](../docs/exchange-rate-contract.zh-TW.md)：指定面額、只讀 API、控制版本、到期與排序。
- [歷史文件](../docs/archive/README.md)：已退役的 browser transport、舊環境開關、bootstrap 與實驗驗收。

### 只讀 API 本機驗收

使用 `netlify dev` 與本機 store，先確認不會連到正式控制資料。
頁面每 60 秒 GET `/api/exchange-rates-1965-cache`。卡片已移除單店刷新操作；
既有單店 POST API 仍只讀快取，不會派送工作或向來源取價，可用以下指令驗收：

```bash
curl -sS http://localhost:8888/api/exchange-rates-1965-cache
curl -sS -X POST http://localhost:8888/api/exchange-rates-1965-branch \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:8888' \
  --data '{"slug":"superrich1965-58"}'
```

單店 POST 有效報價回 200；無有效報價回 `503 unavailable`、`Retry-After: 60`；停用時為
`503 disabled`。聚合 cache GET 在停用、缺 control 或沒有有效報價時回 200、`quotes: []`。
兩者缺 control 都不自行建立，不寫 Blobs 或發出來源請求。
橘標只讀逐店 quote，不再從完整 snapshot fallback 補值；公開讀取不延長有效期。
`/api/exchange-rates-1965-runtime` 只提供目前部署身分，供網站換版核對。
舊橘標 `/api/exchange-rates-1965` 與 `fx:1965:fetch` 已從目前程式移除；綠標 snapshot API 繼續使用。

程式驗證使用 mock，不接觸真實來源或正式資料：

```bash
npm run typecheck
npm test
npm run build
netlify functions:build --src netlify/functions --functions /private/tmp/lingorm-functions-build
```

本機測試與打包不代替部署驗收；正式驗收須核對 Actions 的實際 run、
operation ledger、38 店有效 quote 與該輪固定的 production deploy／SHA，細節見 Actions 維運手冊。
Dispatcher 的本機／Preview 驗證只確認零派工；使用 mock 測試固定 POST、錯誤處理與時段。
正式定時派工須在合併發布並完成專用 token 設定後，再以實際 Netlify log／Actions run 驗收。
有 snapshot 或 mapping 變更時，另跑位置、收藏相容性與兩品牌 mapping validators。

### localhost 完整匯率快取與 PR #28 操作驗收

先準備 `.env` 地圖設定（見本文「本機環境變數」）。若尚未連結站台，先執行 `netlify link`，
再建立快取，確保工具與 Netlify Dev 使用同一本機 site ID。

終端機 A，在專案根目錄執行：

```bash
npm run fx:local -- seed --source fixture
netlify dev
```

`fixture` 明確代表**模擬匯率，非真實報價**。工具建立全部 26 家綠標 snapshot 與 38 家橘標
branch quotes，以及兩品牌 control，依正式資料契約、目前時間及正常有效期產生測試資料。
使用 SDK 的本機 Blobs server 寫入被 Git 忽略的 `.netlify/blobs-serve`、deploy ID `0`，
與 Netlify Dev 共用快取。只修改本機報價和 control，不修改遠端儲存、source guard 或 breaker。
不載入 `.env`、不需要 Netlify PAT，也不呼叫匯率來源或 Actions。

終端機 B（也可在 Netlify Dev 執行時重新 seed）：

```bash
npm run fx:local -- status
curl -sS http://localhost:8888/api/exchange-rates
curl -sS http://localhost:8888/api/exchange-rates-1965-cache
curl -sS -X POST http://localhost:8888/api/exchange-rates-1965-branch \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:8888' \
  --data '{"slug":"superrich1965-58"}'
```

`status` 透過正式 API reader 查核，預期綠標 `validBranches: 26`、橘標 `validBranches: 38`；
單店 POST 也應讀到同一份快取。`status` 自行啟動短暫的本機 Blobs server，不需要網站先啟動。
shell 若帶有 Blobs runtime context，工具拒絕執行，避免 SDK 選到外部 store。

開啟 <http://localhost:8888>，依序確認：

1. 按「換匯」，64 家卡片均有報價，排序可用；綠標同價 USD 顯示合併面額。
2. 開啟綠標或橘標地點詳細資訊，按「輸入我的美金成本」。
3. 輸入 `32` 並儲存，顯示比較結果且保留原地點；改成 `35`，比較結果隨分店匯率變動。
4. 重新整理後成本仍保留；輸入 `abc` 顯示錯誤、原成本不變；取消也不改成本。
5. 按「清除」移除成本，恢復未輸入成本的比較文字。切英文與深色，並在手機寬度檢查。
6. 以下指令可切換異常情境；重新整理網站或等下一次 60 秒輪詢，報價、比較與排序應依狀態撤下。

```bash
npm run fx:local -- seed --source fixture --state expired
npm run fx:local -- seed --source fixture --state disabled
npm run fx:local -- seed --source fixture --state missing
```

恢復可用報價時重新執行 `npm run fx:local -- seed --source fixture`。測試超過有效期也可重新 seed，
不必清除瀏覽器成本、收藏或重啟網站。

若要改用正式站的**實際快取副本**：

```bash
npm run fx:local -- seed --source production
npm run fx:local -- status
```

工具只 GET 固定正式站的綠標與橘標公開 API，完整驗證後才寫入本機。
更新時間、數字、control version 與有效期保持原值，不把舊價重標成新價。
必須兩品牌全部 64 家均有有效報價；夜間、停用、缺價、過期、網路失敗或跳轉均會拒絕匯入，
不修改既有快取。此時可等正常取價時段再匯入，或明確選擇 `fixture` 測完整 UI。
本流程涵蓋快取寫入、API 讀取與網站操作，不代表實際官網取價或 GitHub 排程已驗收。

### 綠標／橘標 UI 本機驗收

開啟 `/tests/fixtures/orange-branch-query.html`，並排比較綠標與橘標的正式卡片及地點詳細資訊 renderer。

在 Netlify Dev 有有效報價時，另檢查帶美金或台幣比較：未填前，地點資訊面板顯示
「換 USD 1,000，如果每美元成本（含手續費）低於 NT$X，帶美金通常較划算。」
綠標兩種面額異價或缺 USD 50 報價時，清單和地點資訊都在 USD 1,000 後標明「（全用百元鈔）」。
按「試算買美金的成本（含手續費）」後，對話框標題為「試算買美金的成本」，游標先停在「要換多少美金」，
手續費欄標明「銀行另收的手續費（選填）」，無手續費時可留空。
依序填 `1000`、匯率 `32,1`（逗號小數點也可）、手續費 `100`，下方應顯示
「你的成本：USD 1,000 × 32.1 ＋ 手續費 100 = NT$32,200」。儲存後對話框關閉、地點資訊保持開啟，
畫面下方出現「已儲存在這台裝置，所有分店都用這組數字比較。」（數值沒變時不出現；Safari 開啟「阻擋所有 Cookie」時應改為
「只在這次瀏覽有效，重新整理後不會保留。」），
面板與清單卡片顯示同一句「帶美金／台幣較划算・換 USD 1,000 …多 ฿…」，詳細資訊另列
「你的成本：USD 1,000 = NT$32,200」與「修改」。重開、重新整理後三欄仍為 `1000`、`32.1`、`100`。
美金填 `10` 或 `1020`（非 50 的倍數）、匯率填 `99` 或手續費填 `100.5` 時，儲存應被阻擋並只標示該欄錯誤；美金清空即回到
預設 USD 1,000，手續費清空或填 0 視為沒有，「清除」會移除全部設定。iPhone 尺寸的對話框不需捲動即可看到「儲存」。
按標題旁的 ⓘ 應開啟「怎麼算？」：第一行標明採用的現鈔面額（綠標 USD 100・TWD 100–2,000，
橘標 USD 50/100・TWD 100–1,000）；未填匯率時列出公式與分界點；填入後依序列出在台灣換美金的
你的成本、帶美金與帶同樣台幣可換到的泰銖、相差金額，且相差金額與面板結論相同；最後兩行是分界點算式，
以及「你的每美元成本（含手續費）…，低於／高於 …」；差不多時只列「你的每美元成本（含手續費）…。」，
不與分界點比大小。Escape 或關閉後焦點回到 ⓘ。
美金填 `1050` 時，綠標的帶美金一行應分列 USD 1,000 與 USD 50 各自的買入價；沒有 USD 50 報價的分店改顯示
「這家分店沒有 USD 50 報價，無法比較 USD 1,050」並保留「修改」。「怎麼算？」開著等報價到期，內容應同步改為
「這家分店目前沒有有效報價」。設定只存在單一 `fx_usd_compare` 紀錄。
開兩個分頁：A 開著對話框並改手續費，B 儲存另一組美金與匯率後，A 的美金與匯率應跟著變、手續費保留，
「你的成本」同步更新；A 儲存後紀錄為 B 的美金與匯率加 A 的手續費。
確認兩品牌使用相同資訊順序；清單卡片只到更新時間為止，「非即時匯率…・官網」只在地點資訊面板。
預設 USD 同價時，兩品牌都顯示 USD 50/100 與 TWD 兩列。
橘標品牌名為 SuperRich 1965（橘標），面額不再重複品牌前綴。
卡片與地點詳細資訊均不顯示刷新按鈕、重試時間或重複的排序提示。
排序選單旁僅有一份有效報價範圍提示；換匯情境下所有報價不可用時，保留停用的選單並顯示原因。
匯率更新時間固定以泰國時間顯示並標示時區；有有效報價時不顯示每日排程時段，缺價時依品牌顯示。缺價區分已知停用、
過期與尚無有效報價；未掌握具體原因時，不把排程時間推測成來源故障原因，也不承諾下一輪一定更新成功。

- `lang=en` 測英文，`theme=dark` 測深色模式。
- `usd=split` 測綠標異價；`usd=missing50`、`usd=missing100` 測單一面額缺價。三種情況皆恢復綠標 USD 100／USD 50 分開顯示與排序；缺價幣別停用。預設同價時選單只保留綠標 USD 50/100，`sort=USD_50` 應轉到合併選項，排名不變。
- `state=missing`、`state=loading`、`state=expired` 分別測缺報價、載入中與過期。
- `width=320`、`width=390` 可固定狹窄卡片寬度；另測桌機寬度，檢查面額、數字及底部連結不溢出，「最佳」與載入提示跟隨品牌色。

fixture 使用模擬報價與本機地點資料，不連來源或正式 Blobs；不修改 CSV。

用模擬時鐘檢查背景、離線及 API 請求跨到期後撤價；Google／HERE 與列表均應一致。
橘標 branch／cache API 只讀逐店報價，runtime API 只讀部署身分。來源工作由受已核對正式部署
與 source guard 保護的 Actions 執行；Netlify timer 只派送工作。本機保留 quote control 與 source guard 管理工具，
Netlify collector 專用 CLI 與舊完整快照取價 CLI 已退役。既有 Blobs 控制與來源保護歷史保留。
