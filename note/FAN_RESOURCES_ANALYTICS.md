# 粉絲資源追蹤 / Fan resources tracking

## 定義 / Definition

`fan_resources_open` 在粉絲資源 dialog 成功 `showModal()` 後送出。
選單的「粉絲資源」與使用說明的「想更認識 LingOrm？」共用同一事件，以 `interaction_source` 區分。視窗已開啟時再次呼叫
`open()` 不會重複送出；關閉後重新開啟會再計一次。

`fan_resources_open` is queued after the dialog successfully opens. The side
menu and the guide use the same event and differ in `interaction_source`. Calling `open()` while the dialog
is already open does not emit another event; closing and reopening does.

`fan_resource_click` 在使用者啟動連結時送出，包含一般點擊、鍵盤與滑鼠
中鍵開啟。點開或收起介紹、關閉與右鍵不計入。2026-12-31 起網站和作者連結要先
點開介紹才看得到，和之前的點擊數比較時請留意。這代表點擊外部連結，無法確認
外部網站是否載入成功。既有 GA4 自動外連 `click` 事件可能也會送出，報表
必須篩選此自訂事件，避免混算。

`fan_resource_click` records a link activation (primary/keyboard or middle
click), not a confirmed load on the external website. Opening or closing an
introduction, dismissal, and right clicks do not count. Since 2026-12-31 the website
and author links appear only after opening an introduction, so take care when
comparing with earlier dates. Filter reports to this custom event; GA4 enhanced
measurement may separately record an automatic outbound `click` event.

## GTM event matrix

Target container: `GTM-NVNXGP44`. GA4 measurement ID: `G-31MF79LHFM`.

| Event | Event-only parameters | Shared parameters | Exact trigger | GA4 tag | Test action |
| --- | --- | --- | --- | --- | --- |
| `fan_resources_open` | `interaction_source` | `ui_language` | `CE - fan_resources_open` | `GA4 - fan_resources_open` | Open Fan resources from the side menu and from the guide; close and reopen |
| `fan_resource_click` | `resource_id`, `link_type`, `interaction_source` | `ui_language` | `CE - fan_resource_click` | `GA4 - fan_resource_click` | Open each introduction and activate its website/source links, and the Fanpage schedule; verify nested text/icons and mobile |

| Parameter key | DLV display name | Data Layer Variable Name | Version | Used by this event |
| --- | --- | --- | --- | --- |
| `interaction_source` | `DLV - interaction_source` | `interaction_source` | 2 | Both events |
| `ui_language` | `DLV - ui_language` | `ui_language` | 2 | Both events |
| `resource_id` | `DLV - resource_id` | `resource_id` | 2 | `fan_resource_click` |
| `link_type` | `DLV - link_type` | `link_type` | 2 | `fan_resource_click` |

The click tag reuses `interaction_source` and `ui_language` and contains exactly
four custom parameters. The open tag continues to contain exactly two.

| `resource_id` | Card / 卡片 |
| --- | --- |
| `lingorm_google_maps` | LingOrm Google Maps |
| `lingorm_fanpage` | LingOrm Fanpage |
| `loism` | LOism |
| `lingorm_news` | LingOrmNews |
| `lingorm_pics` | LingOrm Pics |
| `lingorm_music` | LingOrm Music Archive |
| `lingorm_feed_your_mind` | LingOrm · Feed Your Mind |
| `fan_terms` | 飯圈用語整理 / Fan terms explained |

使用說明裡的「看飯圈用語整理」連到同一篇，但不在粉絲資源視窗內，不送 `fan_resource_click`。

The guide's "More fan terms (in Chinese)" link opens the same post but is outside this dialog,
so it does not emit `fan_resource_click`.

`link_type`: `website` (前往網站／地圖清單), `source` (作者來源),
`schedule` (Fanpage 近期行程). `interaction_source` retains the entry point
used to open the dialog; UI language is captured at click time.

Reuse existing matching Version 2 variables. Each production Custom Event
trigger must match its event name exactly with regex disabled. Each GA4 tag
must include only its parameter allowlist, excluding persisted location,
filter, map, or other event data from earlier data-layer events.

`interaction_source`: `side_menu`, `guide` ("想更認識 LingOrm？" in the guide, since
2026-12-31), or `unknown` for an unrecognized/programmatic opener. Data from before
2026-11-30 uses `desktop_header` and `mobile_menu`. `ui_language`: `zh` or `en` at open time.

## 報表 / Reporting

在 GA4「事件」報表篩選 `fan_resources_open`，選擇日期範圍：

- 「總使用者」：該期間觸發事件的去重使用者數。
- 「事件計數」：視窗開啟次數，包含同一使用者重新開啟。

Filter the GA4 Events report to `fan_resources_open` for the chosen date range:
Total users counts distinct users who triggered the event; Event count counts
opens, including repeat opens by the same user. Standard GA4 user identification
applies; this is not an exact count of individual people across all devices.

No custom dimension is required to count this event's users or opens. Register
event-scoped custom dimensions for the parameters only if breakdowns by entry
point or UI language are needed and matching definitions do not already exist.

要查看哪些卡片被點擊，註冊事件範圍 `resource_id` 與 `link_type` 自訂維度。
自由形式探索：列為 `resource_id`、`link_type`，值為「總使用者」與
「事件計數」，篩選 `事件名稱` 完全符合 `fan_resource_click`。只看前往
網站／地圖清單時，再篩選 `link_type` 完全符合 `website`。

Register event-scoped `resource_id` and `link_type` dimensions. The Free form
exploration uses these rows, Total users and Event count values, and the exact
filter `Event name = fan_resource_click`. Add `link_type = website` to count
only main website/Maps links. New definitions are not retroactive and may take
24–48 hours to become available in reports.

已保存的探索：[粉絲資源卡片點擊](https://analytics.google.com/analytics/web/?authuser=2#/analysis/a398439811p542286421/edit/BsfLA2RySvqNsAWqAVx1lw)。
分頁「卡片與連結類型」另篩選 `主機名稱 = lingorm-map.netlify.app`，排除
本機與 Deploy Preview 流量，一次顯示 25 列。`resource_id` 對照上方卡片表。
預設為過去 28 天（不含今天）；上線後請調整所需日期範圍。去重使用者
可能點擊多張卡片，因此不能直接把各列人數相加當作總人數。

The saved exploration filters to the production hostname, shows 25 rows, and
uses the default past-28-days range excluding today. Distinct users can appear
in multiple resource/link rows; summing row-level users overcounts the total.

## 驗證與上線 / Verification and rollout

- Unit tests cover desktop/mobile opens, repeated-open suppression, reopening,
  failed `showModal()`, parameter isolation, and browserless execution.
- Container configuration, all-pages Google tag measurement ID, Tag Assistant
  payloads, and GA4 DebugView must be verified before publishing GTM.
- Frontend deployment and GTM publication are both required before this new
  event can measure live usage. Past dialog opens cannot be reconstructed from
  this event.
- Local/Deploy Preview tests use the production GA4 ID unless the container has
  hostname restrictions or test-traffic filtering. Review hostname when reading
  launch metrics so preview and local traffic do not inflate production counts.

2026-09-28 的 GTM 草稿盤點、Tag Assistant Preview 與 GA4 DebugView 本機測試紀錄已移至
[GTM 盤點封存](../docs/archive/fan-resources-gtm-audit-2026-09-28.md)。該紀錄寫的「GTM 尚未發佈」是當時狀態；
目前是否已發佈以 GTM 版本紀錄為準。

Official references:
[GTM GA4 events](https://support.google.com/tagmanager/answer/13034206),
[GA4 Events report metrics](https://developers.google.com/analytics/devguides/reporting/data/v1/predefined-reports),
[GA4 event-scoped custom dimensions](https://support.google.com/analytics/answer/14240153).
