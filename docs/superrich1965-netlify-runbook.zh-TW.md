# SuperRich 1965：Netlify 快取與部署維運

更新：2026-11-28。橘標來源工作由 GitHub Actions cron 執行，手動取價也使用同一 workflow。
Netlify 保留網站、只讀橘標 API 與 Blobs 儲存。取價、排程啟停及來源故障處理見
[Actions 維運手冊](superrich1965-actions-runbook.zh-TW.md)。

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
3. 更新 GitHub Environment `superrich1965-preview` 的 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT`，
   再執行 production inspect。網站換版與來源取價共用這份明確的 SHA 綁定。
4. 核對後續 Actions 摘要、逐店 quote 與公開 cache。API 的 checkedAt 前進只表示讀取成功，
   報價更新需看 quote 時間及 workflow 的 published／sourceSucceeded／cacheHit。

本機使用 `netlify dev` 與本機 store 驗證 API。打包可使用
`netlify functions:build --src netlify/functions --functions /private/tmp/lingorm-functions-build`。
橘標 Functions 封包已移除 Python runtime 建置下載與 worker 專用 included files。

## 舊 Netlify collector 退役

本次整理移除橘標 Scheduled Function、Python Background Function、專用 Netlify control CLI
及 Python 建置打包。變更隨下一次網站部署生效。2026-11-28 06:23:38Z 已停用的舊 collector binding
保留在 Blobs，Actions 仍會拒絕 `enabled: true` 的舊 binding，回傳 `netlify_collector_active`。
若遇到這個結果，先查核舊部署與控制狀態，保持來源互斥。

既有 quote control、source guard epoch、breaker、冷卻、lease、unresolved marker、operation ledger、
舊 binding 與排程收據均保留。2026-10-24 的部署與收據保留在
[PR #18 歷史驗收](superrich1965-netlify-pr18-release-2026-10-24.zh-TW.md)，不作為目前操作指令。
綠標 Netlify collector 繼續依[綠標維運手冊](../note/LOCAL_TESTING.md#換匯功能上線與維運手冊)執行。

若需恢復舊 collector，先暫停 GitHub cron 並等待來源工作結束，核對 guard 狀態，
再以經審閱的 Git revert 還原完整程式、打包與控制流程，經 Deploy Preview 驗證後發布。
舊 binding 維持 disabled，恢復來源工作需依還原後實際部署重新核對。
網站回滾不會還原 Blobs；緊急停止來源使用 source-pause，撤價使用既有 quote control disable。
