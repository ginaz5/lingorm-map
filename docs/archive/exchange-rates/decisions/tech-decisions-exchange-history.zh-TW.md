# 換匯技術決策歷史

> 封存：2026-12-15 自 `note/TECH_DECISIONS.md` 移出。內容逐字保留，只重寫相對連結。
> 這些決策記錄當時背景，其中「尚未部署／待驗收」不代表目前狀態，也不作為現行需求或維運指令。
> 現行決策見 [TECH_DECISIONS](../../../../note/TECH_DECISIONS.md)，現行維運見 [文件索引](../../../README.md)。

## 橘標上線歷程（2026-10-17～2026-11-28）

目前 38 家橘標仍為 Paused；整合程式不代表發布分店或啟用報價服務。
橘標服務預設 disabled，`EXCHANGE_RATES_1965_FETCH_MODE=local` 時雲端排程
不打來源，由既有本機 CLI 明確發布快照；未設定 FETCH_MODE 的相容預設仍為
`netlify`，但抓取仍受 disabled/control/breaker 限制。本次未更動線上設定。


### 2026-10-17：橘標改採單店手動查詢

以下保留單店與定時更新方案的歷史；現行只讀行為見本節末的退役決定。

使用者確認改為卡片按鈕觸發本站後端單店查詢。新增
`POST /api/exchange-rates-1965-branch`，只接受正式 mapping 的 Slug，由後端
轉換 branchNo／companyCode；前端不直接跨站抓來源。完整契約見
[單店按需查詢計畫](../plans/superrich1965-on-demand-plan.zh-TW.md)。

單店報價使用獨立 Blobs key 與最多 5 分鐘 TTL，不放寬原本完整 38 店 snapshot
驗證。跨 Function 的強一致 ETag lease 控制冷查詢併發；快取命中可直接回傳，
冷請求期間其他訪客取得 busy 與 Retry-After，避免重複來源請求。
單店成功不重設整批 breaker 的升級歷史，失敗與 challenge 則更新同一 breaker。
（2026-10-24 起，發布成功會清除連續失敗計數，見同日「發布成功清除連續失敗計數」。）
新的 `FETCH_MODE=on-demand` 可停掉整批排程；既有 local／netlify 相容行為保留。

前端只在使用者點擊後 POST，不因渲染、切換分頁或到期自動抓來源。到期計時
僅撤下數字並恢復按鈕，查詢狀態與報價在列表及兩種 provider 的 popup 共用。
排序只比較有效報價，不宣稱為完整分店排名。服務停用後，已載入的有效報價
可保留到原 5 分鐘 TTL；下一次查詢觀察到新 controlVersion 會一併撤下其他
卡片的舊版本報價。本次未發布分店、未切換正式環境、未部署。

後續決定：改為後端每半小時派送 Background Function，逐家查詢全部 38 家，
每家完成後隨機等 2～5 秒。排程不在 30 秒內跑整輪，背景工作預算 12 分鐘。
私有 token 與 ETag 認領避免未授權／重複抓取，每店獨立保留成功結果；遇到
失敗冷卻、封鎖、停用或控制版本變更即停止，舊快取不覆寫。

頁面每 60 秒只讀逐店快取，不顯示批次進度；沒有有效報價的卡片才提供單店
補查按鈕。移除五公里前端佇列。橘標單店與綠標共用同一到期計算模組：下一個
半小時邊界加 35 分鐘；後端仍每半小時刷新到期更新的分店，讀快取不延長時間。
舊整批 snapshot／CLI 契約保留，綠標到期行為不變。本次未改正式旗標或部署。

### 2026-10-18：橘標增加 Netlify 瀏覽器傳輸驗證模式

使用者要求維持全 Netlify 執行，新增可選的 `SOURCE_TRANSPORT=browser`。
在現有控制、快取與租約檢查後，於函式內啟動 Chromium、載入官網公開頁面的
JS/session，再使用 same-origin fetch 查 mapping 中的單店。保留 HTTP 預設，
兩支來源函式的 browser 在 invocation 完成時關閉；背景輪次重用同一 session。
不使用本機 Chrome、外部服務、Cookie 匯入、CAPTCHA 解題或 stealth patches。
Cloudflare challenge 仍停止並沿用冷卻，是否改善雲端可用性必須由 Preview 實測。
來源的 browser timeout／lease 及前端等待時間同步調整，報價到期與綠標不變。

### 2026-10-19：橘標增加選用的匿名 API 傳輸

本機已驗證匿名 callback GET 與 external-app 單店 POST 可回有效 USD／TWD
指定面額買入價，增加 `SOURCE_TRANSPORT=anonymous-api`，預設仍是 HTTP。
token 在原有控制、快取、breaker、lease 後 lazy 取得，只留在 invocation
記憶體；背景工作可重用有明確到期提示的 token。callback 與 rate 都計入來源
請求數及共用逾時，私有診斷以 stage 區分，不記錄 token 或任意來源文字。
任一階段的 403／429／challenge 都沿用既有冷卻，不 fallback 或自動重試。
保留原本 mapping、parser、快取與背景間隔；Chromium 未調整。
這是新的可選後端路徑，本機成功不代表已驗證 Netlify 出口或 38 家覆蓋。

### 2026-10-19：先規劃 GitHub Actions 抓取與 Netlify 逐店快取

同日後續 Preview 已確認匿名 token GET 被 403 challenge 擋下，匯率 POST
沒有發出。ThaiCash 的 Actions 有公開單店成功紀錄，使用者同意先修改文件，
規劃將來源請求移至 Actions、Netlify 保留 cache／API／前端。
先做手動單店 probe，再發布至明確 Preview 逐店 cache，最後驗 38 家與排程。
沿用匿名 transport、parser、mapping、共享 control／lease／breaker 與 2～5 秒間隔，
不以換 runner 或新 store 清除已知冷卻，也不將報價 commit 來觸發網站部署。
現有 CLI 的匿名接線／逐店發布、Preview target、probe 不發布與 Netlify 單店
只讀行為皆待實作；`FETCH_MODE=local` 現在只停排程，不能當成單店只讀開關。
首次 workflow_dispatch 仍需 workflow 存在預設分支。實作與驗收條件見
[Actions 計畫](../plans/superrich1965-github-actions-plan.zh-TW.md)。
本次沒有新增 workflow、設定 Secrets、抓來源或更動 runtime／遠端狀態。


### 2026-10-20：退役橘標 Netlify 來源入口與環境開關

使用者要求同步退役不再需要的 functions 與 env。刪除橘標 fetch 排程、refresh
Background Function、Netlify dispatch，以及 Chromium helper、專用測試、套件和
binary 打包設定。移除 `EXCHANGE_RATES_1965_FETCH_MODE` 與
`EXCHANGE_RATES_1965_SOURCE_TRANSPORT` 的程式讀取及範例宣告；上方這兩個
開關與 browser／背景取價的說明均為歷史，不再是本分支的啟用方式。

保留三個公開 API 的路徑與資料契約，單店 POST 改為只讀快取／有效 snapshot
fallback，無資料回 503 unavailable 與 60 秒 Retry-After。公開入口不載入
collector、不初始化 control、不讀 breaker 或取得 lease，也不寫 Blobs。
前端改為「重新整理匯率／Refresh rates」，兩種 cache 請求 timeout 均為 12 秒。
讀取不延長報價有效期；外部抓取器尚未就緒時，舊報價依原時間到期。

`EXCHANGE_RATES_1965_ENABLED`、管理工具的 Netlify credentials 與既有 control／
cache／breaker／gate／lease／job 資料保留。匿名 transport、mapping、parser、
逐店 collector、慢速批次核心和原本完整 snapshot CLI 留給後續整合；
新 Actions runner、Preview target、probe、Secrets 和排程仍待實作。
本次程式變更尚未部署，不以退役清除來源冷卻，綠標流程維持原樣。

兩個退役環境變數已從 Netlify 專案所有 context 移除；CLI 確認需重新部署才會
套用到部署版本。本次未部署，沒有刪除或改寫遠端 control、breaker、快取及憑證。


### 2026-10-20：Actions 實作前調查與計畫補強（尚未實作）

依使用者要求先調查並寫計畫。核對現有逐店／批次核心、SDK 11.0.3、GitHub
官方限制及 ThaiCash 的固定版本成功輸出；它只證明單店部分幣別曾成功，不能
代替本專案 GitHub runner 的 TWD、指定面額、38 家及長期穩定驗收。

計畫建議保留 targetStore 的報價／control 隔離，另以固定 site-wide source guard
保存跨 Preview／production 的來源冷卻與互斥。probe 成功不發布 quote，但必要的
lease／失敗 breaker 要持久化；須補明確 target、控制管理、job 建立、rerun 冪等、
取消與完整 coverage。舊本機 full-snapshot CLI 不直接搬入 Actions。

實作與 mock 先完成，再經 workflow main bootstrap 做單店 probe，之後才驗
Preview 單店／pilot／38 家與正式排程。詳見[計畫](../plans/superrich1965-github-actions-plan.zh-TW.md)
及[調查證據](../research/superrich1965-actions-research-2026-10-20.zh-TW.md)。
本次只改文件，沒有實作、呼叫來源、執行 workflow、設定 Secrets、改遠端或部署。


### 2026-10-20：Actions 本機實作與部署界線

使用者同意 probe 成功前正式網站不變、專用有到期日 PAT／Environment，以及日後
泰國 08:00～22:30 每半小時更新。新增手動 inspect／probe workflow、明確 target
factory／控制 CLI、source guard、job／operation ledger 與 probe／publish 核心；
checked-in target 預設空，workflow 沒有發布或排程入口。

共同 guard 的 unresolvedAttempt 在來源前落盤，已知 403 即使取消或 target control
改變也先持久化冷卻；未知結果不因租約到期解鎖。Probe 成功不寫 quote，失敗仍保留保護。
Rerun 先讀 terminal ledger、保留原失敗結果；設定／storage 錯誤不當成中性 skip。
發布前最後一次 await 後重驗期限，資料損壞與 CAS 競態都停止來源或發布。

Netlify 官方支援最終 main commit 的 `[skip netlify]` 避免該次正式部署；PR title
只處理 Preview，下一個未標記 commit 仍包含所有略過變更。Bootstrap 前後須核對實際
commit／Netlify 狀態，不能把標記當作持續鎖站。見[維運文件](../../../superrich1965-actions-runbook.zh-TW.md)。
本次只做本機程式與 mock；未建立憑證、改遠端、執行來源、發布 workflow、部署或 commit。
以下為 bootstrap 階段歷史：當時正式版只支援 SuperRich Thailand（綠標）。正式快照仍可能包含其他換匯品牌的
資料列（例如已暫停的 SuperRich 1965），因此顯示規則改以「此版本支援的換匯點」
判斷：`Type = Currency Exchange` 的地點必須在綠標 mapping 中才會顯示；
換匯點的 `Category` 留空，以標籤作為單一換匯篩選入口。
由 `isSupportedLocation()` 併入 `isPublicLocation()`，清單、搜尋、收藏、篩選
計數、目的地選項與 Google／HERE marker 共用同一個判斷。刻意不用品牌 Slug 黑名單；
收藏中既有的其他品牌 ID 也不清除，日後支援該品牌時仍可對應。

### 2026-10-21：獨立橘標 Actions bootstrap

使用者要求 PR #8 保持開啟，先獨立準備手動 workflow、collector 依賴與固定 Preview
target，讓 runner 驗收可在前端功能合併前進行。沿用 main-only Environment／執行身分、
共用來源 guard、control／lease／breaker 與既有 probe，不新增來源的公開 Function。
現有前端、CSV、公開入口與綠標排程維持 main 版本。本機準備及 mock 驗證沒有取價或部署；
後續 main bootstrap 須核對最終 `[skip netlify]` 與正式發布基準。詳見
[bootstrap 操作與驗收](../research/superrich1965-actions-bootstrap.zh-TW.md)。

### 2026-10-22：橘標正式上線接線

使用者選擇完整準備後合併 PR #8。保留 main 的 Python／Safari、五店／全店與來源
保護，正式 target 用 Environment 的 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT` 綁定
經核對的實際 production SHA；網站換版未重新核准便停止。沿用既有 main-only
Environment 專用 PAT，Preview／正式 quote store 隔離，共用 guard 的 epoch、
blockLevel=2 與冷卻歷史不變。每店開始及發布前重新核對正式部署，失配停止。

排程固定泰國 08:00～22:30 每半小時；repository variable 明確 true 才通過 job 與
CLI 兩層 gate，只能全店 production。正式人工取價、API、地圖與排序通過才啟用，
再驗真正定時更新。網站回滾不會回復 Blobs 或停 Actions，須另操作 guard／control。

Preview 已驗五店全新及後續 33 新加 5 cache 的 38 店覆蓋。PR #8 已合併為
`e88e8b90d46194faa9f8ca5179efd89655d7c802`，正式 deploy
`6ad94882c583f63d0a5bc49b` 已 ready 並綁定到 Environment SHA。
正式 inspect、單店新取／發布及五店 4 新取＋1 cache 已通過，production control
獨立建立，不搬 Preview quote。正式全店於刷新邊界後全數 38 店新取並發布，
cacheHit=0、來源 HTTP=39，API／quote 及零讀取副作用通過；正式 Google、中英文及
USD／TWD 排序通過。HERE 的現場隔離驗收與實際 quote 離線到期測試分別記錄，
不將其描述成正式站現場切換 HERE。台灣時間 07:41 已核對排程開關為 true、
guard resumed 且無 lease／未結案來源，原 control／epoch／封鎖歷史不變；
首兩輪預定台灣時間 09:00／09:30，真正定時更新另行驗收。
操作見 [Actions 維運文件](../../../superrich1965-actions-runbook.zh-TW.md)，
實際證據見 [正式上線紀錄](../releases/superrich1965-production-release.zh-TW.md)。

### 2026-10-23：橘標 token 到期前不提早要求更新

實際排程證實 callback GET 可能回傳同一個、僅剩 18 秒有效期的 token，
因此原本在剩 30 秒時更新會讓整輪停止。Actions 改在已知 token 剩餘 ≤45 秒時，
於 target／source lease 起算前先等待到期後 2 秒；45 秒包含原 30 秒安全邊界與
15 秒啟動裕度。快取命中不等待，等待仍受 12 分鐘 job、取消與 ownership 限制，
結束後重驗正式部署，再由原控制、breaker、guard 與 CAS 把關來源工作。
不改 HTTP 失敗重試政策、未知 TTL、冷 session 無效 token 或封鎖處理。

### 2026-10-23：Netlify Python 背景取價與排程切換

Netlify 上的獨立 Python 單店及 38 店實測成功，不能將先前 Node 的 403 概括為
所有 Netlify 傳輸皆失敗。新正式 collector 延用 Python 與既有來源 guard／逐店契約，
以 Scheduled Function 派送 Background Function，維持泰國 08:00～22:30 半小時頻率。
Server-only control 綁定實際 deploy 與 quote control，HMAC 驗證 worker、每 slot CAS
只派送一次；來源及發布前核對目前部署。Python binary 僅在 build 下載並核對固定摘要，
只放入 worker 封包，不進 Git。GitHub cron 移除並保留手動備援，Netlify 啟用時拒絕
GitHub 取價。實際 Preview／正式啟用及定時驗收不得由本機測試推定，見
[Netlify 維運手冊](../../../superrich1965-netlify-runbook.zh-TW.md)。

### 2026-10-23：橘標來源逾時放寬與 token 逾時單次重試

20:30 自動排程在第一個 token callback GET 逾時（`stage=token`、`status=null`、
`challenge=false`、`reason=timeout`）就停止：1 次來源請求、0 店發布，先前報價約
20:05 到期，38 家全部「暫無報價」。19:12 人工首輪也有一次 rate POST 逾時。
同時段的平行實驗 39 次請求全部 200，來源本身可達，判斷為 Netlify 出口的偶發慢連線。

調整兩項，皆不改請求身分（URL、UA、headers、body 不變）：

- **逾時放寬：** 單一 HTTP 呼叫上限 12 秒 → 25 秒（`PYTHON_REQUEST_TIMEOUT_MS`；
  Python helper socket 逾時 30 秒僅作後備）。`ANONYMOUS_SOURCE_PROFILE` 改為
  `requestTimeoutMs 75_000`、`deadlineMs 80_000`（token 25＋token 重試 25＋rate 25）。
  來源 lease 隨 `deadlineMs + 9s` 變為 89 秒。token 到期等待改用獨立常數
  `TOKEN_READY_LEAD_MS = 15_000`，不隨 deadline 放大，避免新 token 被誤判為將到期。
- **token 逾時重試一次：** 只在 token GET 以 Python 層逾時結束（`python_source_timeout`）
  且呼叫端未取消時重試一次。HTTP 回應（403／429／challenge／5xx）、其他網路錯誤、
  rate POST、body 解析失敗、呼叫端取消一律不重試，維持原停止行為。兩次嘗試都計入
  來源請求數與診斷（先 `timeout` 再結果），第二次也逾時時整個 quote 以 failed 計入 guard。
  這是對 10/17 之後「不新增來源 retry」規則的明確例外，範圍僅限 token GET。

代價：最壞情況單店約 75 秒；整輪仍受 12 分鐘預算與失敗即停限制。尚未部署，
需重新部署後依 Netlify 維運手冊重新 bind／enable，並觀察至少兩輪真正的排程收據。

**後續修正（23:00 排程失敗）：** 部署後 23:00 輪次第一店 token 逾時、重試成功並已發布，
但 actions runner 的逐店結果驗證仍限制 `sourceRequestCount <= 2`、診斷最多 2 筆，
3 次請求（token＋token 重試＋rate）被判為 `source_unknown`／`invalid_result`，
整輪停止、其餘 37 店未嘗試。上限改為 `MAX_BRANCH_SOURCE_REQUESTS = 3`，
診斷保留 3 筆；超過 3 仍 fail closed。新增 runner 單元與 Python 端到端整合測試。

### 2026-10-24：橘標重試結果契約修正與正式排程驗收

Token GET 逾時重試成功後，同一店會有 token、重試與 rate 共 3 次來源請求。
PR #18 將 runner 逐店結果與安全診斷上限一併改為 3，避免成功發布後被誤判為
`invalid_result`；超過上限仍拒收。這沒有擴大重試條件，其他來源失敗沿用停止規則。

PR #18 已正式部署，09:30、10:00 兩輪自動排程均新取並發布 38 店，後續追加回查也通過。
正式取價維持 Netlify scheduler／Python background worker，GitHub 沒有 cron、保留手動備援。
具體部署、binding 與逐輪證據見[最新上線紀錄](../releases/superrich1965-netlify-pr18-release-2026-10-24.zh-TW.md)。
舊計畫、bootstrap 與實驗已封存；現行資料邊界整理至[匯率資料契約](../../../exchange-rate-contract.zh-TW.md)。

### 2026-10-24：橘標舊完整快照管線退役

橘標正式取價與公開讀取已使用逐店 quote，保留舊完整快照管線會增加未使用的
輪詢、state、驗證與來源入口。本次移除前端舊完整快照輪詢／state、
`/api/exchange-rates-1965` 端點、單店完整 snapshot fallback，以及本機
`fx:1965:fetch` 取價 CLI；目前的公開報價與 collector 都只讀各 Slug 的逐店 cache。

保留 `/api/exchange-rates-1965-cache`、`/api/exchange-rates-1965-branch`、
供部署綁定核對的 `/api/exchange-rates-1965-runtime`，以及現有管理控制 CLI。
來源工作由 Netlify scheduler／Python background worker 執行，Actions 保留受控手動備援。
既有橘標 snapshot Blobs 不讀取、不搬移、不改寫或刪除；逐店 quote key、控制與有效期不變。
綠標 `/api/exchange-rates` 完整快照與 Notion 位置 CSV snapshot 繼續使用。

這次是目前程式的退役整理，部署仍須另依 runbook 核對、重新綁定與驗收。
過去 release、archive 與 evidence 保留當時的相容契約及驗收結果，不回寫歷史。

### 2026-10-24：橘標發布成功清除連續失敗計數

舊完整快照 runner 退役後，沒有任何路徑會在成功時清除 `consecutiveFailedRuns`；
相隔數小時或數天的 3 次單店失敗，即使中間有大量成功，仍會觸發 1 小時退避，
使所有分店回 429 cooldown。

`queryBranchRates()` 在單店報價實際寫入逐店 cache 後，以 `clearFailedRuns()`
將共用 breaker（`EXCHANGE_KEYS.breaker`）與 source guard breaker 的連續失敗計數歸零：

- 只清 `consecutiveFailedRuns`；`blockLevel`（6h→24h→自動停用升級）與
  `blockedUntil` 原樣保留，連續 challenge 仍會升級。
- 只在發布後執行。快取命中、`publishQuote:false` probe、來源未發出請求都不清除；
  `finishSourceAttempt()` 本身仍不重設任何歷史。
- Source guard 須仍持有該次 lease 才寫入（`clearSourceFailedRuns()`），兩者皆用 CAS。
- 清除為盡力而為：寫入失敗不改變已發布報價的 200 回應，計數維持原值。


### 2026-10-24：橘標移除分階段上線模式

正式取價只走 `publish-all-python`（Netlify worker 與 Actions 手動備援皆然），
但 runner／CLI／workflow 仍保留 PR #10～#12 試跑用的 probe、單店、五店、
pilot 與 Node 傳輸模式，以及 workflow 從未啟用的 GitHub schedule 路徑。
本次只留 `inspect` 與 `publish-all-python`：

- Runner 只接受 `mode: 'publish-all-python'`、`scope: 'all'`，固定 38 店；
  `probe_succeeded` 不再是合法逐店結果。
- Ledger 的 operation identity 仍保留 mode／scope 欄位與原格式，
  既有 `publish-all-python` 紀錄（含 stale job 回收路徑）照常可讀。
- CLI 拒絕任何 schedule 事件（含 inspect），不再讀
  `EXCHANGE_RATES_1965_SCHEDULE_ENABLED`；來源固定為 Python 傳輸。
- `queryBranchRates()` 移除兩個 collector 都不會走的參數與分支：
  `requireExistingControl`、`refreshDue`、`publishQuote`、`enabledDefault`
  改為固定行為（必須已有 control 且版本相符、必須帶 source guard 與
  operation／owner、同一 UTC 半小時內的 quote 才重用、成功即發布、
  缺 control 視為 disabled）。只供舊公開取價入口使用的 `ensureFetchControl()` 一併移除。
  公開唯讀路徑 `readBranchRates()`／`serveBranchCache()` 不受影響。
- 來源保護、lease、breaker、source guard、逐店 cache key 與有效期不變。

若 `exchange-rates-1965/actions/job` 停在一筆舊模式的 running 紀錄，回收時會因
identity 不合而以 `invalid_operation` 停止，需人工檢查。Netlify collector 每輪都以
`publish-all-python` 寫入該 key，因此正常排程下不會遇到；此點依程式行為推斷，
未直接讀取正式 Blobs 確認。

### 2026-11-04：橘標自動取價改由 GitHub Actions 執行以節省 Netlify credits

Netlify credit-based plan 以 10 credits／GB-hour 計 function compute。橘標 background
worker（1 GB）每輪約 245 秒（逐店 2～5 秒間隔佔約一半），每天 30 輪，
約 61 GB-hour／月 ≈ 610 credits／月，遠高於綠標排程（每輪約 8 秒，約 20 credits／月）
與公開快取讀取。Repository 為 public，GitHub-hosted 標準 runner 分鐘數不計費，
且 10/22 Actions Python 傳輸已有正式 38 店成功紀錄。

**觸發方式（2026-11-05 修正）：** 原本只加 GitHub cron。驗證時查到 10/21 23:41Z～
10/23 約 11:00Z 開關為 true、cron `0,30 1-15 * * *` 時，約 50 個預期輪次只建立 4 個
schedule run（延遲 +24、+1、+86、+22 分鐘），報價會在一天大部分時間過期。
因此主要觸發改為外部排程服務（例如 cron-job.org）以 repo-scoped fine-grained PAT
（只有 Actions: Read and write）呼叫 `workflow_dispatch` API；現行 main 已接受此事件，
不需合併或部署即可切換。曾考慮由 Netlify scheduler 改派 GitHub dispatch（約 3 credits／月，
無第三方），但需一次正式部署，目前 credits 不足，列為後續選項。

- GitHub cron `7,37 1-15 * * *` 保留為免費備援；job 與 CLI 兩層都要求 repository variable
  `EXCHANGE_RATES_1965_SCHEDULE_ENABLED` 精確為 `true`。備援輪次逐店檢查時，若 38 家都已有
  當前 UTC 半小時內取得且仍可用的報價，整輪為 cache hit、零來源請求。延遲跨過半小時邊界時，
  仍依實際執行時間判斷快取是否可重用。
- CLI 只接受 schedule 執行 `publish-all-python --target production`；scheduled inspect、
  Preview 與 variable 非 `true` 仍以 `invalid_actions_identity` 在開 store 前拒絕。
  有效的 `schedule` 事件另以 CLI 實際開始執行的時間判斷，僅在 UTC `[01:00, 16:00)`
  （泰國 `[08:00, 23:00)`）執行。超出時段的排程在開啟 store 或發出來源請求前以 exit 3
  （`outside_schedule`）略過。`workflow_dispatch` 仍可在任何時間執行。
- 來源保護、ledger、production SHA 綁定、`netlify_collector_active` 互斥與 concurrency
  不變，外部觸發只決定時間。Netlify scheduler／worker 保留為備援；collector disabled 時
  scheduler 每次只做約 1 秒的檢查，不派送 worker。
- 外部服務持有的 PAT 具備整個 repo 的 Actions 寫入權限，可停用 workflow 或取消 run，影響匯率更新及 CI。
  外洩時須撤銷 PAT、檢查 workflow 和 source guard 狀態，再恢復排程。
  操作與 GitHub 權限文件見 [Actions 維運文件](../../../superrich1965-actions-runbook.zh-TW.md)。
- 每次正式部署後須更新 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT`（與原 Netlify rebind 負擔相同）。

**2026-11-05 遠端唯讀驗證（未部署）：**

- 正式 published deploy `6ae7604dfbc661289706beb5` 為 ready／main／production，commit `0af7448c`。
- Netlify 24 小時 log：`exchange-rates-1965-schedule` 30 輪全部
  `skipped`／`netlify_disabled_or_stale_binding`，沒有派送 worker。worker 目前不耗 compute，
  但也沒有任何來源在更新橘標報價。推斷自 11/01 換版後 binding 已失效（只保留 24 小時 log，未直接確認）。
- Actions `inspect --target production`（run 41987618067，main `0af7448`）：
  `target_metadata_mismatch`，來源請求 0。Netlify API 讀取成功，代表 Environment 的
  `NETLIFY_AUTH_TOKEN` 有效；失配來自 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT` 不是 `0af7448…`。
  須人工更新該 variable 後才能發布。

### 2026-11-28：橘標採用 GitHub cron，退役 Netlify 來源工作

使用者決定使用 GitHub cron 自動取價。Workflow 的 `7,37 1-15 * * *` 排定 UTC
01:07～15:37（泰國 08:07～22:37），repository variable 必須精確為 `true`，排程固定全店 production。
CLI 以實際開始時間檢查 UTC `[01:00, 16:00)`，超出時段以 `outside_schedule` 零來源略過。
`workflow_dispatch` 保留人工 inspect 與全店取價。先前量測的 GitHub cron 延遲／漏跑仍是此方案的限制，
報價維持原到期規則，維運以實際 run 與公開 quote 判斷更新結果。

當日 06:23:38Z 已停用舊 Netlify collector binding，GitHub 排程 variable 已設為 `true`。
當時 production deploy 為 `6b0a725c34842ec653a79eeb`，SHA 為
`1dec8e343efb9265961f952191d9490b3b24db59`，Actions 的 production binding 已核對相符。
06:31Z 的[手動輪次 46116452588](https://github.com/ginaz5/lingorm-map/actions/runs/46116452588)
完成 38 店發布、來源 HTTP 39 次，source guard epoch 沿用原值。自動排程結果另以 schedule run 查核。

本次程式整理移除橘標 Netlify scheduler、Python background worker、專用控制 CLI 與 Python runtime
建置下載／打包，隨下一次網站部署生效。GitHub Actions 使用原本的 Python 傳輸與逐店 collector。
Netlify 保留 cache／branch／runtime 只讀 API 及 Blobs，綠標 Netlify collector 繼續使用。
Quote control、source guard、breaker、冷卻、operation ledger 與舊 binding 均保留。
Actions 繼續檢查舊 binding，若它被啟用便以 `netlify_collector_active` 略過，保護舊部署的來源互斥。

網站換版後仍須核對 published deploy，再更新 GitHub Environment 的 production SHA。
需要恢復已退役程式時，使用經審閱的 Git revert、Deploy Preview 與正式部署流程，
舊 binding 維持 disabled，另依還原後的部署核對來源控制。歷史驗收與封存證據保留原內容。

## 帶美金或台幣比較：已被取代的 2026-12-14 方案

以下三個方案已由 TECH_DECISIONS 中「依銀行櫃檯順序輸入美金、匯率與手續費」取代。

#### 2026-12-14：將台灣買美金的額外費用攤入成本（已由下方「簡化為匯率＋預計金額」取代）

成本對話框增加「另計手續費」選填區，輸入本次換得的美元金額與額外台幣費用合計。
有效成本為 `原本每美元台幣成本 + 額外費用台幣 / 本次換得美元`；已包含在原成本的費用不再填入。
固定費用依本次實際美元金額攤提，清單上的每 NT$10,000 比較是依此含費成本換算的估計，
不把固定費用假設為每 NT$10,000 重收一次，也不代入任何銀行的固定費率。

運算沿用 BigInt，在含費成本換算為 `rateScaledE6` 時四捨五入一次，再交給兩品牌共用的比較函式。
原匯率仍限 20～50；含費結果允許超過 50。費用為空或 0 時沿用舊計算及精度；
有費用時必須提供大於 0 的美元金額。金額上限為十億，最多 6 位小數，拒絕不安全的結果。

`fx_usd_cost` 無額外費用時仍儲存原小數字串；有費用時儲存 version 1 JSON，
只保存原匯率、美元金額、台幣費用三個經驗證的輸入，讀取時重新計算含費成本。
重開對話框顯示原始輸入，避免將費用加第二次；跨分頁同步包含費用明細。
舊版可繼續讀取無費用紀錄；遇到新版費用 JSON 會不採用該設定，不會誤用未含費匯率。

#### 2026-12-14：依本次金額比較，明示採用的現鈔面額（已由下方「簡化為匯率＋預計金額」取代）

固定費用按整批金額攤提後再折算每萬，容易被理解為「另外只換 NT$10,000」的結果。
美元金額改為獨立可見的選填欄位；填入時優先以本次美元 `Q`、原成本 `R`、額外台幣費用 `F`
比較 `Q × USD 買入價` 與 `(Q × R + F) × TWD 買入價`，兩條路線採同一筆台幣總成本，
固定費用只計一次。完整面板列出總成本、美元及等額台幣可換到的泰銖，卡片只顯示本次結論。
無本次金額時保留舊模式，文字明示「折算」，並說明金額改變時須重計費用。

本次總成本與比較以原始輸入的 BigInt 乘積運算，不將已四捨五入的每美元成本乘回金額，
避免大額或 0.1% 邊界的判斷漂移；金額只在顯示時四捨五入。差額取整後不足 1 泰銖時顯示
「不到 ฿1」，不顯示多換 0 泰銖。差距小於 0.1% 時仍顯示差不多。

`fx_usd_cost` 沿用 version 1 JSON，`feeInput` 現在也可保留無費用的本次金額，空白費用正規化為 `0`；
無金額亦無費用時仍為原小數字串。讀取、跨分頁同步及重開對話框都保留本次金額。
面板明示綠標比較 USD 100 與 TWD 100–2,000，橘標比較 USD 50/100 與 TWD 100–1,000。
本項只補充目前契約的面額說明，不推定其他面額可用同一報價。

#### 2026-12-14：簡化為匯率＋預計金額（輸入方式已由下方「依銀行櫃檯順序輸入」取代）

以使用者角度檢視後，前兩項讓流程過於複雜：對話框有匯率、本次美元、額外費用三個欄位與四段說明，
iPhone 尺寸需捲動才看得到「儲存」；面板有「損益兩平／每萬折算／本次金額」三種結果格式，
各自再分含費與不含費文字，該功能字串達 48 組。更關鍵的是時機：「帶美金還是台幣」是在買美金
**之前**決定，當下只知道銀行匯率與打算換多少台幣；「本次換得美元」與「額外費用合計」要買完才知道，
而台灣銀行現鈔賣出價通常已含價差，另設費用欄位反而需要「勿重複加計」的警告。

- 對話框只留兩欄：`1 美元 = 多少台幣`（必填）與 `預計換多少台幣`（選填，預設 NT$10,000）。
  另付手續費由使用者加進匯率，說明附一個例子（換 USD 1,000 付 NT$100 → 加 0.1），不另設欄位。
- 結果只有一種格式：`帶美金／台幣較划算・換 NT$B 多 ฿X`，差距小於 0.1% 為「差不多」。
  清單卡片與地點資訊用同一句；地點資訊另列採用面額（標題旁小字）、使用者匯率與損益兩平點、修改按鈕。
- 預計金額只放大差額，不影響哪邊划算：`X = |usd/cost − twd| × B`，仍用 BigInt 四捨五入一次。
  下限 NT$1,000 確保非「差不多」時差額至少 ฿1；上限 NT$10,000,000。只接受整數，逗號視為千分位。
- `fx_usd_cost` 回到小數字串，預計金額另存 `fx_budget_twd`；兩欄一起驗證，任一無效時都不儲存。
  未發布到正式站的 version 1 JSON 只取原匯率，捨棄費用欄位。
- 移除費用攤提、本次金額比較、對應字串與兩個測試檔；功能字串由 48 組降為 25 組（含對話框本身）。
- 地點資訊的比較標題旁加 ⓘ，開啟「怎麼算？」：以該分店買入價、使用者匯率與金額逐步列出帶台幣、
  帶美金（含換得美元）、相差與損益兩平。面板每次輪詢都會重繪，說明放在獨立的靜態 `<dialog>`，
  開啟時才依 ⓘ 上的分店填入內容。為讓逐步算式加總一致，差額改為兩條路線**各自四捨五入後**相減；
  判斷「哪邊划算／差不多」仍用精確值，四捨五入具單調性，精確差額 ≥ ฿1 時顯示仍 ≥ ฿1。
- 資訊量再精簡：比較標題旁的面額小字移除（上方報價列已列出，面額改由 ⓘ 說明的第一行標明）；
  「你的匯率」不再附損益兩平（未填前結論本身就是損益兩平，填入後在 ⓘ）；成本對話框拿掉標題下的說明
  與預計金額的常駐提示，匯率提示只留「銀行『現金賣出』匯率」，手續費提醒只留在 ⓘ。
  報價面板底部同時精簡：每日排程時段只在無有效報價時與缺價狀態一起顯示；清單卡片不再重複
  「非即時匯率，以櫃檯為準・官網」，這兩項只在地點資訊面板。地點資訊面板從 11 行降為 8 行，
  有報價的清單卡片報價區從 9 行降為 6 行。
