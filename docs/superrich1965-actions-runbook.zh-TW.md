# SuperRich 1965：GitHub cron 取價與手動維運

更新：2026-11-28。橘標自動取價使用 GitHub Actions cron，保留 `workflow_dispatch` 手動維運。
來源使用 Python／Safari 傳輸，發布到 Netlify Blobs；Netlify 提供只讀 API。

- Cron 為 `7,37 1-15 * * *`，排定 UTC 01:07～15:37（泰國 08:07～22:37），每天 30 輪。
  Repository variable `EXCHANGE_RATES_1965_SCHEDULE_ENABLED` 必須精確為 `true`，job 與 CLI 都會檢查，
  排程固定執行 `publish-all-python --target production`。
- GitHub cron 可能延遲或漏跑。2026-10-22／23 實測此 workflow 約 50 個預期輪次只建立 4 個 run，
  最晚延遲 86 分鐘。使用者於 2026-11-28 選擇採用 GitHub cron；報價仍依原有效期到期。
- 每輪逐店檢查時，當前 UTC 半小時內取得且仍可用的報價會重用。38 家都符合時，整輪為 cache hit、
  零來源請求；延遲跨過半小時邊界時，依實際執行時間重新判斷。
- Netlify 橘標 scheduler／worker、Python 建置打包與專用控制 CLI 已退役。公開 API、Blobs 與舊控制資料
  的保留方式見 [Netlify 快取維運](superrich1965-netlify-runbook.zh-TW.md)。

正常維運入口見[文件索引](README.md)，歷史 rollout 與失敗調查見[封存索引](archive/README.md)。

## 身分與執行邊界

- Workflow：`.github/workflows/exchange-rates-1965.yml`，接受手動 `workflow_dispatch` 與受 variable 控制的 `schedule`，固定 repository 與 main。
- `schedule` 以 CLI 實際開始執行的時間為準，允許 UTC 01:00 起、16:00 前
  （泰國 08:00 起、23:00 前）。超出時段時，CLI 在開啟 store 或發出來源請求前回傳
  exit 3（`outside_schedule`），workflow 摘要會記錄略過原因。`workflow_dispatch` 仍可在任何時間執行。
- Environment 沿用 `superrich1965-preview` 名稱；Secret `NETLIFY_AUTH_TOKEN` 與 variable `NETLIFY_SITE_ID` 使用既有專用設定。名稱不代表 PAT 權限只限 Preview 或單一 store。
- `preview-reviewed` 綁定已審閱的 immutable Preview；`production` 必須符合 site／main／production，並以 Environment variable `EXCHANGE_RATES_1965_PRODUCTION_COMMIT` 綁定目前已核對、實際發布的 40 字元 commit。
- 不從目前 main 自動推導正式網站 SHA。網站換版後先核對 production metadata，再更新 GitHub binding；metadata 不符便停止。
  **每次正式部署後都必須更新此 variable**，否則下一輪以 exit 2（`target_metadata_mismatch`）失敗、不取來源；舊報價依原時間到期。
- 舊 Netlify collector binding 保留 disabled。Actions 仍檢查這份舊控制，若它被啟用便以
  `netlify_collector_active` 零來源略過，避免舊部署同時取價。Source guard、epoch、冷卻、lease、
  unresolved marker 與 operation ledger 延續既有資料。
- Token 只留在記憶體；HTTP 使用 Python／Safari helper，JS 管理 parser、mapping、token 生命週期與逐店發布。本機只保留管理控制工具；舊 `fx:1965:fetch` 完整快照取價 CLI 已退役。

## 排程啟停與網站換版

以 repository variable 啟用或暫停之後的 cron 工作。

```bash
gh variable set EXCHANGE_RATES_1965_SCHEDULE_ENABLED --repo ginaz5/lingorm-map --body true
gh variable set EXCHANGE_RATES_1965_SCHEDULE_ENABLED --repo ginaz5/lingorm-map --body false
```

啟停不需網站部署。已開始的 run 可能繼續執行，需中止來源工作時另用管理工具 source-pause，
並檢查 lease／unresolved 狀態。

網站換版後，核對 Netlify 目前已發布的 ready／main／production deploy 與完整 commit，
更新 Environment `superrich1965-preview` 的 `EXCHANGE_RATES_1965_PRODUCTION_COMMIT`，
再執行 production inspect。綁定以實際發布版本為準；若部署失敗或仍在建置，不以新的 main SHA 取代它。

## 手動取價

1. 核對目前正式 deploy、quote control 與 source guard。確認沒有未結案來源、有效 lease 或尚未結束的冷卻。
2. 核對正式網站的 ready／main／production／實際 SHA，更新 GitHub Environment 的 production binding。保持既有 quote control 與 source guard 歷史，不重新 bootstrap。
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
sourceValidated 與 replayed。只有完成發布的逐店結果及有效 quote 才代表對外可用；
部分成功不能寫成全店成功。cache hit 或歷史 replay 不算新的來源驗收。
公開 API 的方法、控制版本與時間檢查見[匯率資料契約](exchange-rate-contract.zh-TW.md)。

| Exit code | 意義 |
| --- | --- |
| 0 | 要求結果完成或合法 cache hit；另核對 sourceValidated／replayed |
| 1 | 新來源失敗、部分完成、storage／發布／保護狀態失敗 |
| 2 | 參數、身分或 target／憑證設定不符 |
| 3 | `outside_schedule`／paused／cooldown／busy／disabled 等零來源略過 |

串行逐店間隔 2～5 秒，整輪應用預算 12 分鐘、workflow job 20 分鐘。
Token 更新會保留 30 秒安全邊界；已知 token 接近到期時先在無來源 lease 下等待。
token GET 的 Python 逾時可在同一 quote 內重試一次，來源請求與診斷上限為 3；
rate POST、HTTP 錯誤與 challenge 不重試。詳細例外與原因見
[技術決策](../note/TECH_DECISIONS.md#2026-10-23橘標來源逾時放寬與-token-逾時單次重試)。

403／429／challenge 即停止並保留跨 target 冷卻。unknown outcome 不因 lease 過期
自動解鎖；先 source-pause 並檢查 source-status，無法確認時保持 paused。
不刪 guard、換 epoch、清 breaker 或換 runner 來繞過保護。
狀態查核可用專用 shell 的既有憑證；正式 target 另須已核對的 SHA 環境變數：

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

先將排程 variable 設為 `false`，等待執行中的 run 結束並核對 source guard。
程式回滾使用經審閱的 Git revert 與 Deploy Preview，正式發布後重新核對 production SHA 綁定。
若要恢復已退役的 Netlify collector，須另行還原並審閱完整 scheduler／worker、打包與控制流程。
舊 binding 維持 disabled。網站回滾不會還原 Blobs 或停止已開始的來源工作。
