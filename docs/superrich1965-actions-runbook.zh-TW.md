# SuperRich 1965：Netlify 派工、Actions 取價與手動維運

更新：2026-12-07。橘標自動取價由 Netlify 定時派送 GitHub Actions，保留 `workflow_dispatch` 手動維運。
來源使用 Python／Safari 傳輸，發布到 Netlify Blobs；Netlify 提供只讀 API。

2026-12-07 的即將到期 token 受控重試為本機程式變更，仍待部署與真正來源輪次驗收，
不得以本機 mock 測試推定正式站已採用新行為。

- Netlify 的 `exchange-rates-1965-dispatch` 以 `7,37 1-15 * * *` 派送，UTC 01:07～15:37
  （泰國 08:07～22:37），每天 30 輪。GitHub workflow 已移除 cron，避免依賴其漏跑的 timer。
- Netlify Functions 的 `EXCHANGE_RATES_1965_DISPATCH_ENABLED` 和 GitHub repository variable
  `EXCHANGE_RATES_1965_SCHEDULE_ENABLED` 都必須精確為 `true`。
  派送固定為 `ref=main / action=publish-all-python / target=production / scheduled=true`；job 與 CLI
  再檢查啟用狀態與時段。專用憑證設定見 [Netlify 維運](superrich1965-netlify-runbook.zh-TW.md#定時派送設定)。
- GitHub runner 仍可能排隊，來源也可能失敗；派送成功不等於發布報價成功，報價依原有效期到期。
- 每輪逐店檢查時，當前 UTC 半小時內取得且仍可用的報價會重用。38 家都符合時，整輪為 cache hit、
  零來源請求；延遲跨過半小時邊界時，依實際執行時間重新判斷。
- 每輪依既有快取的缺漏、到期與取得時間安排執行順序，優先補上較久未更新的分店；
  ledger 的逐店結果仍維持正式 mapping 的固定順序。單店反覆失敗不應讓相同的後半分店每輪都未嘗試。
- 舊 Netlify 橘標 Python collector／worker、建置打包與專用控制 CLI 已退役；新的 timer 只派送，不取價。
  公開 API、Blobs 與舊控制資料
  的保留方式見 [Netlify 快取維運](superrich1965-netlify-runbook.zh-TW.md)。

正常維運入口見[文件索引](README.md)，歷史 rollout 與失敗調查見[封存索引](archive/README.md)。

## 身分與執行邊界

- Workflow：`.github/workflows/exchange-rates-1965.yml`，只接受 `workflow_dispatch`，固定 repository 與 main。
  Netlify 使用 `scheduled=true`；一般人工操作省略此參數，預設為 `false`。
- 自動派送以 CLI 實際開始執行的時間為準，允許 UTC 01:00 起、16:00 前
  （泰國 08:00 起、23:00 前）。超出時段時，CLI 在開啟 store 或發出來源請求前回傳
  exit 3（`outside_schedule`），workflow 明確失敗並說明沒有取價。一般人工操作仍可在任何時間執行。
  這是整輪的開始時段；合法開始的工作可在 UTC 16:00 後完成或重試，但仍受同一份整輪預算限制，新輪次為 15 分鐘。
- Environment 沿用 `superrich1965-preview` 名稱；Secret `NETLIFY_AUTH_TOKEN` 與 variable `NETLIFY_SITE_ID` 使用既有專用設定。名稱不代表 PAT 權限只限 Preview 或單一 store。
- `preview-reviewed` 綁定已審閱的 immutable Preview；`production` 使用 `published-main` policy，
  從固定 Netlify site 的 published deploy 核對 ready／main／production 與完整 40 字元 SHA，開啟 store 前固定本輪身分。
- 不使用目前 main 的 HEAD 或 `GITHUB_SHA` 推測網站版本。來源請求與發布前再次核對 published deploy；
  執行中換版便停止，不跟隨新部署。每次部署後不再人工更新 SHA variable。
  舊 `environment-reviewed` policy 仍相容，但只有明確採用它的設定才讀取
  `EXCHANGE_RATES_1965_PRODUCTION_COMMIT`；目前正式設定忽略該 variable。
- 舊 Netlify collector binding 保留 disabled。Actions 仍檢查這份舊控制，若它被啟用便以
  `netlify_collector_active` 零來源略過，避免舊部署同時取價。Source guard、epoch、冷卻、lease、
  unresolved marker 與 operation ledger 延續既有資料。
- Token 只留在記憶體；HTTP 使用 Python／Safari helper，JS 管理 parser、mapping、token 生命週期與逐店發布。本機只保留管理控制工具；舊 `fx:1965:fetch` 完整快照取價 CLI 已退役。

## 排程啟停與網站換版

Netlify 的 dispatcher 以 Functions production 環境變數啟停；GitHub 再以 repository variable 控制自動取價。

```bash
gh variable set EXCHANGE_RATES_1965_SCHEDULE_ENABLED --repo ginaz5/lingorm-map --body true
gh variable set EXCHANGE_RATES_1965_SCHEDULE_ENABLED --repo ginaz5/lingorm-map --body false
```

啟停不需網站部署。已開始的 run 可能繼續執行，需中止來源工作時另用管理工具 source-pause，
並檢查 lease／unresolved 狀態。

網站換版後，核對 Netlify 目前已發布的 ready／main／production deploy 與完整 commit，
執行 production inspect，確認回報的 deploy ID 與 SHA 相符。部署失敗或仍在建置時，
取價仍綁定實際已發布版本，不使用新的 main HEAD。

## 手動取價

1. 核對目前正式 deploy、quote control 與 source guard。確認沒有未結案來源、有效 lease 或尚未結束的冷卻。
2. 核對正式網站的 ready／main／production／實際 SHA。保持既有 quote control 與 source guard 歷史，不重新 bootstrap。
3. 執行 production inspect，確認 target、control、guard 與部署相符；inspect 不取來源或寫入報價。
4. 若 source guard 是 paused，完成停止／冷卻／unresolved 查核後，才以管理工具明確 source-resume。
5. 執行全店發布。每輪完成後核對摘要、逐店結果、公開 cache 與保護狀態，再決定下一輪。

下列 workflow 每次只選一項執行；先完成 inspect：

```bash
gh workflow run exchange-rates-1965.yml --repo ginaz5/lingorm-map --ref main -f action=inspect -f target=production
```

| action | 固定範圍 | 發布 |
| --- | --- | --- |
| inspect | 身分／control／guard | 否，零來源零寫入 |
| publish-all-python | mapping 全部 38 店 | 是 |

分階段上線用的 probe／單店／五店模式已於 2026-10-24 移除。全店發布：

```bash
gh workflow run exchange-rates-1965.yml --repo ginaz5/lingorm-map --ref main -f action=publish-all-python -f target=production
```

不接受任意 URL、Slug、scope、force 或 checkout ref。來源只使用 Python 傳輸。
既有有效 cache hit 可合法略過來源；不得清快取或重標時間製造全新覆蓋。

## 結果與故障處理

核對 requested／published／sourceSucceeded／cacheHit／failed／notAttempted、
sourceValidated 與 replayed，並核對 `retries` 與 `coverage`。只有完成發布的逐店結果及有效 quote 才代表對外可用；
部分成功不能寫成全店成功。cache hit 或歷史 replay 不算新的來源驗收。
公開 API 的方法、控制版本與時間檢查見[匯率資料契約](exchange-rate-contract.zh-TW.md)。

| Exit code | 意義 |
| --- | --- |
| 0 | 要求結果完成或合法 cache hit；另核對 sourceValidated／replayed |
| 1 | 新來源失敗、部分完成、storage／發布／保護狀態失敗 |
| 2 | 參數、身分或 target／憑證設定不符 |
| 3 | `outside_schedule`／paused／cooldown／busy／disabled 等零來源略過 |

串行逐店間隔 2～5 秒，新輪次的整輪應用預算為 15 分鐘，workflow job 維持 20 分鐘。
Token 更新會保留 30 秒安全邊界；已知 token 接近到期時先在無來源 lease 下等待。
每個 HTTP 呼叫維持 25 秒上限。Actions 在每次 token GET（含其 retry）與 rate POST 前，
以最多 8 秒核對部署、control 與 lease；Actions 的 quote request 預算為 100 秒、deadline 為 105 秒，
來源 lease 為 114 秒。這包含最壞 75 秒來源 HTTP 與 24 秒請求前檢查；其他 caller 的 base anonymous profile
仍為 75／80 秒，沒有連帶放寬。
啟動新嘗試前保留 180 秒完整單店路徑及 30 秒收尾，包含 token 到期前最多約 55 秒的準備等待
（原啟動預留 15 秒，再加上 Actions 請求前檢查的 8 秒，以及 token 到期後 2 秒）。
先前設計的 120＋15 秒未完整計入這些準備與每次請求前的檢查，因此不作為實作預算；
不能只因還剩一次 HTTP 的時間便開始取價。
因此新輪次約在開始後 11 分 30 秒停止新增來源嘗試；既有 12 分鐘輪次仍依原 deadline 執行，
不在讀取或重播時補足至 15 分鐘。

整輪剩餘時間不足 210 秒時，可轉入只讀快取收尾：每店保留 30 秒讀取預算及 30 秒結案餘裕。
此路徑使用獨立 reader，不會建立 token、來源或分店 lease，也沒有官網取價 fallback；一旦進入便不再恢復來源工作。
只有同一 control、仍有效且屬於實際讀取當下 UTC 半小時的報價算 cache hit。
缺價、過期、跨半小時或剩餘讀取預算不足時，以 `deadline` 停止；停用、換版、讀取失敗或取消也照常停止。
因此剩餘 14 店若全可重用，能在 24 店新取價後完成為 24 published／14 cacheHit，並保持 sourceValidated=false。
這是有時限的收尾機制，不保證慢讀取仍可全部完成，也不延長報價有效期。

### 單店受控重試

token GET 的 Python 逾時保留同一 quote 內的一次重試；每個 quote 最多 3 次來源 HTTP。
Actions 的逐店協調層每店最多 2 次 quote 嘗試、整輪最多 2 次額外嘗試，接受兩種明確情況：

- Python 在收到 rate headers 前發生已知傳輸逾時。
- token GET 回傳 HTTP 200、值格式合法，但已知有效期低於 30 秒安全餘裕，診斷為
  `near_expiry_token`；該 quote 尚未發出 rate POST。`tokenRemainingSeconds` 必須是 0～30 的整數，
  其中 0 可代表取整後不足一秒、仍未到期的 token；`expired_token` 不符合資格。
  診斷只能包含該 token GET，以及它之前已明確確認為 headers 前 Python 逾時的一次 token GET。

診斷與實際來源 HTTP 次數須一致；任意網路、body、JSON 或其他 HTTP／token 錯誤不能推定為可重試。
來源 HTTP 次數包含 token GET、token retry 與 rate POST，不能只計 quote 次數。
短效 token 在 transport 內仍立即拒絕，不會使用它送出 rate POST 或在同一 session 內立即重抓。

第一次失敗須已完成持久結案、成功釋放來源與分店 lease，且沒有未知結果或取消，才可保留 retry 名額。
第一次結果與 retry 名額先寫入 operation ledger，再等待既有失敗間隔（通常至少 60 秒）加 0～5 秒隨機延遲。
單次 retry 等待最多 120 秒；超過上限或無法保留完整嘗試與收尾預算便停止，不等待較長的 breaker 冷卻。
等待時不持有來源 lease，結束後重新核對 control、原本固定的 deploy／SHA、source epoch、source guard
與剩餘預算，再建立新的 anonymous session。不得解除舊 session 的 failed 狀態來略過保護。

403／429／challenge、其他 HTTP 錯誤、無效或已到期 token、資料驗證失敗、storage／發布失敗、清理不明、取消、
lease 遺失、換版或 control／epoch 變更均不觸發協調層重試。breaker 按失敗嘗試累計；
即使還有 retry 名額，只要已進入冷卻或 paused 就停止。第二次仍失敗時停止本輪，保留已發布與其他原有效報價。
請求前的本地檢查拒絕以 `source_request_denied` 回報並停止，拒絕本身不計入官網失敗或新增 breaker 冷卻；
若前面仍有尚未恢復的來源失敗，照常計數。已知的 HTTP 封鎖及真正的未結案取消仍保留原保護。

ledger 分開保存嘗試歷史與分店最終結果；第一次失敗後由合法快取恢復，不算本輪新的來源驗證。
同一 run 的終止結果只能重播，不再發出來源請求；中途未結案的嘗試也不自動接續。
既有 v1 紀錄只接受原 12 分鐘期限，v2 接受精確的 12 或 15 分鐘期限；原始 deadline 保持不變。
讀取與逾期 running 的收尾須依原格式處理，不重設 guard、epoch 或 breaker。
詳細背景見[重試決策](../note/TECH_DECISIONS.md#2026-12-02橘標單店逾時的受控重試與更新順序)、
[預算修正](../note/TECH_DECISIONS.md#2026-12-04橘標整輪預算與既有-ledger-相容)
與[短效 token 恢復](../note/TECH_DECISIONS.md#2026-12-07橘標首次取得短效-token-的受控重試)。

摘要的 `retries` 分別列出 reserved／sent／recovered／exhausted／budgetSkipped，區分已保留名額、
已發出來源重試、重試恢復、第二次嘗試仍失敗及預算不足；重試命中快取時可 recovered 而 sent 為 0。
`failedAttempts` 保留已恢復的首次失敗次數，與最終失敗分店數分開。`coverage` 列出檢查時間、有效家數／總家數、
即將到期家數與最早到期時間。兩者是不同指標，不能將有效舊價算成此次發布，也不能把首次失敗歷史抹去。

維運須同時核對本輪取價結果與目前有效報價覆蓋：job 失敗時仍可能有有效舊快取，job 成功的 cache hit
也不代表本輪重新查價。另記錄派工至 CLI 開始的延遲、逐店完成時間與到期前剩餘時間。
目前 timer 仍為 07／37 分，報價有效期維持原規則；未以提前 timer 或延長舊價代替 retry 與實際覆蓋驗收。

403／429／challenge 即停止並保留跨 target 冷卻。unknown outcome 不因 lease 過期
自動解鎖；先 source-pause 並檢查 source-status，無法確認時保持 paused。
不刪 guard、換 epoch、清 breaker 或換 runner 來繞過保護。
狀態查核可用專用 shell 的既有 Netlify 憑證；目前 published-main policy 不需額外 SHA 環境變數：

```bash
npm run fx:1965:actions:control -- status --target production
npm run fx:1965:actions:control -- source-status --target production
```

管理工具不自動載入日常 `.env`；憑證不放命令參數或 Git。必要的 source-pause／
source-resume／人工 reconciliation，須先查明實際來源結果與精確 epoch／lease 身分。

## 2026-11-28 切換紀錄

舊 Netlify collector binding 已於 06:23:38Z 停用，GitHub 排程 variable 已設為 `true`。
當時正式部署為 `6b0a725c34842ec653a79eeb`，commit 為 `1dec8e343efb9265961f952191d9490b3b24db59`。
06:31Z 的[手動全店輪次](https://github.com/ginaz5/lingorm-map/actions/runs/46116452588)完成 38／38 店發布，
來源 HTTP 39 次，source guard epoch 延續原值。這份紀錄代表手動輪次結果；自動輪次需以 `event=schedule`
的實際 run 查核。

## 回滾

先將 GitHub 排程 variable 設為 `false`，並停用 Netlify dispatcher，等待執行中的 run 結束並核對 source guard。
若要退回只支援 v1 ledger 的 Actions runner，須先確認 v2 工作已正常結案。v2 工作若被強制中止，
active-job pointer 可能仍指向 v2 running 紀錄；舊 runner 即使等到逾期，也無法驗證並自動回收它。
此時先使用支援 v2 的版本完成 ledger 與 source guard 查核及安全收尾，再回滾；未知來源結果仍依
source-pause／人工 reconciliation 流程處理，不刪除 ledger、guard 或重設 epoch 來繞過保護。
退回只接受 12 分鐘期限的版本時，即使該版本支援 v2，也無法驗證 15 分鐘 ledger。
先以同時支援兩種期限的版本查核並完成執行中工作的安全收尾，再審閱回滾版本的 ledger 相容性；
需要繼續讀取或處理 15 分鐘紀錄時，保留相容 reader。不要改寫既有 deadline 或刪除紀錄來配合舊版。
短效 token 重試沿用 v2 ledger，但 `retryEligible=true` 的資格新增 `near_expiry_token`。
即使舊 reader 已支援 15 分鐘期限，也可能拒絕這類新嘗試紀錄；回滾時須保留同時支援兩種重試資格的 reader，
不要改寫 retry 資格或嘗試歷史來配合舊版。
程式回滾使用經審閱的 Git revert 與 Deploy Preview；若退回 environment-reviewed policy，
先核對實際正式部署並重新設定其 SHA variable，避免再次因舊值阻斷取價。
若要恢復已退役的 Netlify collector，須另行還原並審閱完整 scheduler／worker、打包與控制流程。
舊 binding 維持 disabled。網站回滾不會還原 Blobs 或停止已開始的來源工作。
