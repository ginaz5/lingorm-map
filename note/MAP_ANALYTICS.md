# 地圖與匯率分析

地圖網頁以 dataLayer 傳送互動。GTM 容器為 `GTM-NVNXGP44`，GA4 資源為
`lingorm-map` (542286421)，評估 ID 為 `G-31MF79LHFM`。
網站部署、GTM 發布和 GA4 報表各自獨立。以下是量測規格，不能據此認定已收到正式流量。

## GTM 事件表

每列均採完全符合事件名稱的自訂事件觸發條件，不用正規表示式。
各 GA4 標籤只傳表列參數，避免資料層保留的值混入下一個動作。
分店共用欄位為 location_id、fx_brand、interaction_source、ui_language。
地圖共用欄位為 map_provider、ui_language。

| 事件 | 專屬參數 | 共用 | 觸發條件 | 標籤 | 測試操作 |
|---|---|---|---|---|---|
| fx_rate_view | 無 | 分店 | CE - fx_rate_view | GA4 - fx_rate_view | 清單或詳情顯示有效報價 |
| fx_rate_unavailable | 無 | 分店 | CE - fx_rate_unavailable | GA4 - fx_rate_unavailable | 已知狀態下無報價 |
| fx_sort_change | fx_brand、fx_denom | ui_language | CE - fx_sort_change | GA4 - fx_sort_change | 主動變更排序或還原 |
| fx_compare_open | 無 | 分店 | CE - fx_compare_open | GA4 - fx_compare_open | 開啟或修改試算 |
| fx_compare_save | 無 | 分店 | CE - fx_compare_save | GA4 - fx_compare_save | 有效送出，含沿用原值與僅本次有效 |
| fx_explanation_open | 無 | 分店 | CE - fx_explanation_open | GA4 - fx_explanation_open | 打開 ⓘ |
| fx_official_click | 無 | 分店 | CE - fx_official_click | GA4 - fx_official_click | 左鍵、鍵盤或中鍵開啟官方連結 |
| sheet_view | sheet_state、interaction_source | 地圖 | CE - sheet_view | GA4 - sheet_view | 拖動手機面板或按把手 |
| home_reset | result_count | 地圖 | CE - home_reset | GA4 - home_reset | 回首頁 |
| map_load_result | map_provider、result、map_load_ms | 無 | CE - map_load_result | GA4 - map_load_result | 初始化、失敗或切換 HERE |
| install_action | result | 無 | CE - install_action | GA4 - install_action | 安裝提示、安裝完成、獨立開啟 |
| issue_report_open | 無 | 無 | CE - issue_report_open | GA4 - issue_report_open | 開啟問題回報 |
| issue_report_submit | 無 | 無 | CE - issue_report_submit | GA4 - issue_report_submit | 成功送出問題回報 |
| filter_apply | filter_type、filter_value、filter_action、selected_count、result_count | 地圖 | CE - filter_apply | GA4 - filter_apply | 選換匯、清除，再選目的地 |

## 參數對照表

| 鍵 | GTM 變數 | 資料層名稱 | 版本 | 使用事件 |
|---|---|---|---|---|
| fx_brand | DLV - fx_brand | fx_brand | 2 | 分店、排序 |
| fx_denom | DLV - fx_denom | fx_denom | 2 | 排序 |
| sheet_state | DLV - sheet_state | sheet_state | 2 | sheet_view |
| map_load_ms | DLV - map_load_ms | map_load_ms | 2 | map_load_result |
| location_id | DLV - location_id | location_id | 2 | 分店 |
| interaction_source | DLV - interaction_source | interaction_source | 2 | 分店、sheet_view |
| ui_language | DLV - ui_language | ui_language | 2 | 分店、排序、面板、首頁、篩選 |
| map_provider | DLV - map_provider | map_provider | 2 | 面板、首頁、篩選、地圖初始化 |
| result | DLV - result | result | 2 | 地圖初始化、安裝、定位 |
| result_count | DLV - result_count | result_count | 2 | 首頁、篩選、搜尋 |
| filter_type | DLV - filter_type | filter_type | 2 | filter_apply |
| filter_value | DLV - filter_value | filter_value | 2 | filter_apply |
| filter_action | DLV - filter_action | filter_action | 2 | filter_apply |
| selected_count | DLV - selected_count | selected_count | 2 | filter_apply |
| event_action | DLV - action | action | 2 | location_action |

保留既有 Google 代碼 (Initialization - All Pages)、地點、收藏、搜尋、語言及定位標籤。
[粉絲資源](FAN_RESOURCES_ANALYTICS.md)已有獨立規格。舊 tab_view 不代表手機面板動作。

既有 filter_apply 需
單獨確認參數名稱為 filter_value，值為 {{DLV - filter_value}}。
先以 Tag Assistant 依表操作，逐一比對正確參數和單次觸發，再用 GA4 DebugView 核對。
預覽和本機應使用模擬報價，勿送出真實表單。未經核准不要發布。

## 計數與隱私

- 報價區或缺價提示至少一半進入可視範圍並持續一秒才計。清單與詳情共用每頁每分店每種狀態一次的上限。
  不計背景、對話框遮擋、載入中或尚未取得品牌狀態的缺價。關閉頁面後重設。曝光無法證明使用者讀完。
- fx_brand 為 green、orange 或還原排序的 none。fx_denom 為 USD_100、USD_50、USD_100_50、TWD 或 default。
  只傳分店識別和固定選項，不傳輸入金額、個人匯率、手續費、計算結果、搜尋原文、定位座標或回報內容。
- map_load_ms 以毫秒記錄初始化耗時。ready、failed 包含設定及 SDK 初始化，
  fallback_ready、fallback_failed 從切換 HERE 開始另計。Google 初始化成功後仍可能轉入備援。
  install_action 的 instructions、prompt 代表意圖，installed 限瀏覽器回報，standalone_launch 代表獨立開啟。
  目前網站只有問題回報，沒有獨立新增地點表單。
- 2026-12-30 起，換匯店要選「換匯」、搜尋或看收藏才會列出，因此 fx_rate_view 與 fx_rate_unavailable
  的清單曝光會下降，filter_apply (filter_value=Currency Exchange) 會上升。這是顯示規則改變，
  不代表使用者對匯率的興趣改變；比較前後期時以這天的上線時間分段。
- 從使用說明選擇起點時送出一般的 filter_apply；選匯率排序時自動帶入的「換匯」標籤不另外送出 filter_apply。

## GA4 探索與解讀

正式分析限定主機名稱完全符合 lingorm-map.netlify.app，採過去 28 個完整日。事件計數呈現頻率，
總使用者呈現去重觸及，各分店人數不可直接相加。新定義無法補回歷史資料。

1. 網站總覽依國家、裝置與工作階段來源拆分使用者和工作階段。以同期群比較第 7 天和第 28 天回訪，
   以首次 fx_rate_view 的使用者和全站同期群分開觀察，避免把關聯當成因果。
2. 匯率使用依事件名稱、fx_brand、fx_denom 或 location_id 拆分。漏斗依序為 page_view、
   filter_apply (filter_type=type、filter_value=Currency Exchange、filter_action=set)、
   fx_rate_view、fx_compare_open、fx_compare_save、location_action (location_type=Currency Exchange、
   event_action=directions)。用使用者數，允許間接步驟。另計不經篩選的直接閱讀及試算，
   導航點擊不代表完成換匯，跨分店試算也不保證最後導航到同一分店。
3. 熱門地點依 location_name、destination、location_type 分析 location_open，
   收藏以 favorite_toggle 的 favorite_action=add 計，導航和分享以 location_action 的 event_action 區分。
4. 搜尋成效以 search_complete 和 has_results 區分零結果。篩選以 filter_apply 和 filter_value 分組。
5. 粉絲資源以 fan_resources_open 及 fan_resource_click 分頁，後者依 resource_id 和 link_type 拆分。
