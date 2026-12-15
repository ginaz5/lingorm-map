# Fan Resources：2026-09-28 GTM 盤點與本機驗證

> 封存：2026-12-15 自 `note/FAN_RESOURCES_ANALYTICS.md` 移入，內容不變。這是當時 GTM 草稿與本機 Preview 的盤點，「尚未發佈／尚未部署」不代表目前狀態。事件定義與報表方式見 [Fan Resources 分析事件](../../note/FAN_RESOURCES_ANALYTICS.md)。

## 2026-09-28 audit status

- Workspace `5`: zero pending changes before editing. Saved draft now contains
  exactly six changes: two triggers, two tags, and two variables.
- Published version `4`: 9 tags, 9 triggers, 21 variables.
- Existing `Lingorm Map Usage` Google tag: `G-31MF79LHFM`, triggered by
  `Initialization - All Pages`.
- Existing `DLV - interaction_source` (ID `11`): exact key
  `interaction_source`, Version 2.
- Existing `DLV - ui_language` (ID `5`): exact key `ui_language`, Version 2.
- Frontend implementation: typecheck, 469 unit tests, build, and diff whitespace
  check passed before committing. Frontend deployment remains pending.
- Saved `CE - fan_resources_open` (ID `43`): exact Custom Event name
  `fan_resources_open`, regex disabled.
- Saved `GA4 - fan_resources_open` (ID `44`): `G-31MF79LHFM`, only
  `interaction_source` and `ui_language`, only the matching trigger. No event
  settings variable or ecommerce data. The existing debug regex trigger remains
  unattached and unchanged.
- Tag Assistant Preview on `http://localhost:8888/`: desktop opening in Chinese,
  desktop reopening in English, and mobile opening at 390 × 844 each produced
  one successful `GA4 - fan_resources_open` tag. Three opens produced three
  events; clicking dialog content and closing did not add opens.
- Preview resolved parameters to `desktop_header` / `zh`, `desktop_header` /
  `en`, and `mobile_menu` / `en` respectively. A preceding `location_open`
  did not add persisted location parameters to the new tag.
- GA4 `lingorm-map` property `542286421` DebugView received all three test
  `fan_resources_open` events. The mobile event was inspected and contained
  `interaction_source=mobile_menu`, `ui_language=en`, plus GA4 automatic
  parameters; no location-specific custom parameters appeared.
- Saved click variables: `DLV - resource_id` (ID `45`) and `DLV - link_type`
  (ID `46`), exact keys, both Version 2.
- Saved `CE - fan_resource_click` (ID `47`): exact name, regex disabled.
  `GA4 - fan_resource_click` (ID `48`): the same measurement ID, only
  `resource_id`, `link_type`, `interaction_source`, and `ui_language`, only
  the matching trigger, no event settings variable or ecommerce data.
- Click Preview: all eleven desktop links (five websites, five sources, one
  schedule) each fired exactly one successful click tag with the correct card
  and link type. A twelfth click on the nested schedule text at 390 × 844
  resolved `lingorm_fanpage`, `schedule`, `mobile_menu`, and `zh`.
- After preceding card clicks, the mobile open tag still sent only its two
  allowlisted parameters. Click values did not leak into the open tag.
- DebugView received twelve `fan_resource_click` events. The mobile click
  contained the four expected custom parameter keys, plus GA4 automatic
  parameters. These are local test events, not production usage.
- GA4 custom definition audit: 18 existing event dimensions and 3 custom
  metrics before changes; no duplicate resource/link definitions. Added only
  event-scoped `resource_id` and `link_type` (20 dimensions total). Existing
  `interaction_source` and `ui_language` definitions were reused.
- Saved and reopened the Free form exploration; verified both row dimensions,
  Total users / Event count, exact event and production-hostname filters, and
  tab name. It currently has no production data; new dimensions may require
  processing time.
- GTM publication and frontend deployment remain pending authorization. This
  tracking is not live yet. DebugView events are local tests, not real
  production users.

程式、GTM 草稿與卡片探索報表已完成，桌機、手機、重新開啟與卡片連結
皆通過 Preview，GA4 DebugView 已收到本機測試事件。尚未發佈 GTM 或部署
程式，因此目前不能用測試資料回答正式站有多少人開啟或點擊哪張卡片。
