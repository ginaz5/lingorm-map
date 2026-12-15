# SuperRich 1965：Netlify 快取與部署維運

更新：2026-12-01。橘標來源工作由 Netlify 定時派送 GitHub Actions，手動取價也使用同一 workflow。
Netlify 提供輕量 dispatcher、網站、只讀橘標 API 與 Blobs 儲存。取價、排程啟停及來源故障處理見
[Actions 維運手冊](superrich1965-actions-runbook.zh-TW.md)。

## 定時派送設定

`netlify/functions/exchange-rates-1965-dispatch.mjs` 以 `7,37 1-15 * * *` 執行，
泰國 08:07～22:37，每天 30 輪。它只向固定 repository 的 workflow 送一次
`ref=main / action=publish-all-python / target=production / scheduled=true`，不讀寫 Blobs、不取來源。
GitHub workflow 本身沒有 cron。舊 Python collector／worker 維持退役。

正式啟用前：

1. 建立專用 GitHub fine-grained PAT，resource owner 為 `ginaz5`，只選 `lingorm-map`，
   repository permission 只增加 **Actions: read and write**（Metadata read 為必要預設）。
   設定有限有效期並記錄輪替日期；不要使用日常 `gh` 登入 token。
2. 在 Netlify site 的環境變數新增 `EXCHANGE_RATES_1965_GITHUB_TOKEN`，
   標記為 secret，context 只選 **Production**。方案支援 granular scopes 時，scope 只選 **Functions**。
   目前站台方案的 scopes 控制為停用狀態並顯示「Upgrade to unlock」；若不升級，secret 使用
   **Builds／Functions／Runtime**。這會讓正式建置程式也可讀取憑證，必須先取得明確核准，
   不能把它描述成 Functions-only。其他 deploy contexts 保持空白。
   不放入 repo、CLI 參數、前端輸出、Preview 或 log，也不使用 `VITE_` 前綴。
3. 同樣只在 Production 設定 `EXCHANGE_RATES_1965_DISPATCH_ENABLED=true`，並確保 scope 包含 Functions。
   GitHub repository variable `EXCHANGE_RATES_1965_SCHEDULE_ENABLED` 也必須為 `true`。
4. 合併並發布包含 dispatcher 與新版 workflow 的 PR；網站部署完成前不使用新參數派送。
   核對 Netlify Functions 清單出現 Scheduled badge 與下一輪時間。
5. 在 UTC `[01:00,16:00)` 使用正式 dispatcher 的 Run now，確認 log 的
   `outcome=dispatched / httpStatus=204`，再核對對應的 GitHub `workflow_dispatch` run、
   38 店發布結果與公開 cache。至少再核對下一次真正 timer 輪次，人工派送不等於排程驗收。

GitHub Actions:write 亦可管理該 repo 的其他 Actions，故憑證須限定 repository，
並使用 production-only secret。若採用方案預設 scope，正式 build、Functions 與 Runtime 均可讀取，
不得宣稱有 Functions-only 隔離；建置程式須避免把它寫入靜態資產或輸出至 log。
憑證到期或撤銷後輪替，再部署以更新 Function 的環境變數。
此 token 不具有 contents 寫入權，不能修改網站程式；Netlify 取價 PAT 仍只留在 GitHub Environment。

Dispatcher 驗證實際 production site／context、啟用旗標及執行時段；Preview、branch deploy
與本機不派送。Netlify Scheduled Functions 的公開 URL 無法直接觸發，正式手動測試使用
受認證的 Netlify Run now；不要為測試新增公開派工端點。

每輪 HTTP 預算 8 秒，禁止重新導向；不讀上游 response body，也不記錄 token。
HTTP 401／403 為 `authorization_failed`，429 為 `rate_limited`，其他錯誤為 `http_error`；
啟用卻缺少憑證、或明確 HTTP 4xx 拒絕時，以固定錯誤碼讓 Netlify invocation 失敗。
所有失敗寫入 error log；timeout／連線結果不明／5xx 不拋錯或重送，避免已被接受的 POST 重複派工。
排程派送成功仍可能遇到
GitHub runner 排隊或取價失敗，不能以 204 當作匯率已更新。既有 workflow concurrency、
半小時 cache hit、source guard 與 ledger 處理重複工作；報價不延長有效期。
因此不能只看 Netlify invocation 的綠色狀態，還須確認 log 的 outcome、GitHub 發布結果與公開 quote。

停用自動工作時先把 GitHub `EXCHANGE_RATES_1965_SCHEDULE_ENABLED=false`，再停用
Netlify dispatcher。前者會阻擋已排隊的自動 run；已開始的來源工作仍須依 Actions 手冊
核對 guard，必要時 source-pause。不要只撤銷 token 後忽略在途工作。

參考：[Netlify Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/)、
[GitHub workflow dispatch 權限](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)。

## 公開 API 與儲存

- `/api/exchange-rates-1965-cache` GET 讀取有效逐店報價。
- `/api/exchange-rates-1965-branch` POST 接受 mapping 中的單店 Slug，保留只讀相容契約。
- `/api/exchange-rates-1965-runtime` GET 讀取目前路由的 site／deploy／context／Node 身分。
- 公開 API 不初始化 control、不寫 Blobs、不取得來源 lease，也不派送來源工作。
- 正式報價使用既有 site-wide quote store，Preview 使用隔離的 deploy store。
  Quote control、breaker、逐店 cache、source guard 與 operation ledger 延續既有資料。

單店 POST 有有效報價時回 200；缺價回 `503 unavailable` 與 `Retry-After: 60`；停用時回
`503 disabled`。聚合 GET 在停用、缺 control 或沒有有效報價時回 200、`quotes: []`。
讀取不延長報價有效期，完整契約見[匯率資料契約](exchange-rate-contract.zh-TW.md)。

## 網站換版

1. 驗證 Deploy Preview 的 runtime 與公開 cache API，確認前端卡片、Google／HERE popup 及到期撤價。
2. 正式發布後，核對 Netlify 目前 published deploy 為 ready／main／production，並記錄完整 commit。
3. 執行 production inspect，確認 target 固定為目前已發布 deploy 的完整 SHA。
   published-main policy 不再依賴人工維護的 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT`。
4. 核對後續 Actions 摘要、逐店 quote 與公開 cache。API 的 checkedAt 前進只表示讀取成功，
   報價更新需看 quote 時間及 workflow 的 published／sourceSucceeded／cacheHit。

本機使用 `netlify dev` 與本機 store 驗證 API。打包可使用
`netlify functions:build --src netlify/functions --functions /private/tmp/lingorm-functions-build`。
橘標 Functions 封包已移除 Python runtime 建置下載與 worker 專用 included files。

## 舊 Netlify collector 退役

2026-11-28 移除舊橘標 Scheduled Function、Python Background Function、專用 Netlify control CLI
及 Python 建置打包。2026-11-30 新增的 dispatcher 只派送 GitHub，不恢復舊取價程式。
2026-11-28 06:23:38Z 已停用的舊 collector binding
保留在 Blobs，Actions 仍會拒絕 `enabled: true` 的舊 binding，回傳 `netlify_collector_active`。
若遇到這個結果，先查核舊部署與控制狀態，保持來源互斥。

既有 quote control、source guard epoch、breaker、冷卻、lease、unresolved marker、operation ledger、
舊 binding 與排程收據均保留。2026-10-24 的部署與收據保留在
[PR #18 歷史驗收](archive/exchange-rates/releases/superrich1965-netlify-pr18-release-2026-10-24.zh-TW.md)，不作為目前操作指令。
綠標 Netlify collector 繼續依[綠標維運手冊](../note/LOCAL_TESTING.md#換匯功能上線與維運手冊)執行。

若需恢復舊 collector，先停用自動派送及 GitHub 自動取價並等待來源工作結束，核對 guard 狀態，
再以經審閱的 Git revert 還原完整程式、打包與控制流程，經 Deploy Preview 驗證後發布。
舊 binding 維持 disabled，恢復來源工作需依還原後實際部署重新核對。
網站回滾不會還原 Blobs；緊急停止來源使用 source-pause，撤價使用既有 quote control disable（`npm run fx:1965:control -- disable --reason <code>`）。
