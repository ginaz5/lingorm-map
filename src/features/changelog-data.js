/** @typedef {'zh'|'en'} ChangelogLanguage */
/** @typedef {{ zh: string, en: string }} LocalizedText */
/**
 * @typedef {{
 *   id: string,
 *   title: LocalizedText,
 *   description: LocalizedText,
 *   badge: LocalizedText,
 *   publishTime: number,
 *   releaseId?: string
 * }} ChangelogItem
 */
/** @typedef {{ dateKey: string, publishTime: number, items: ChangelogItem[] }} ChangelogDateGroup */

export const CURRENT_CHANGELOG_RELEASE_ID = '2026-12-31-nearby-places';
const FIRST_VISIT_GUIDE_RELEASE_ID = '2026-12-30-first-visit-guide';
const LIST_DRAG_RELEASE_ID = '2026-12-27-list-drag-favorites-and-search';
const USD_TWD_RELEASE_ID = '2026-12-15-usd-twd-compare';
const MAP_FIRST_RELEASE_ID = '2026-11-28-map-first-layout';
const ORANGE_RATES_RELEASE_ID = '2026-10-31-orange-rates-home-and-resources';

/**
 * Shared release history for the What's New preview and the full changelog.
 * Add new entries at the top, assign them to the current release, and use an
 * explicit UTC date for changelog display and ordering.
 * @type {ChangelogItem[]}
 */
export const CHANGELOG = [
  {
    id: 'fix-014',
    title: {
      zh: '找你附近的地點',
      en: 'Find places near you',
    },
    description: {
      zh: '點地圖右下角的「附近地點」，地圖會放大到你周圍，藍點是你的位置。先選「換匯」或其他篩選再點，就只看附近符合的地點。',
      en: 'Tap Near me at the bottom right of the map to zoom in around you. The blue dot is you. Choose Currency Exchange or another filter first to see only the matching places nearby.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-31T00:00:00Z'),
    releaseId: CURRENT_CHANGELOG_RELEASE_ID,
  },
  {
    id: 'feat-031',
    title: {
      zh: '粉絲資源更好找、更好讀',
      en: 'Fan Resources are easier to find and read',
    },
    description: {
      zh: '使用說明新增「想更認識 LingOrm？」，點一下就打開粉絲資源，平常也可以從選單進入。內容改成依用途分類的清單，點開就能看介紹和網站連結。',
      en: 'The guide now has “Want to know LingOrm better?”, which opens Fan Resources; it is also in the menu. The sites are grouped by topic; open one to read about it and visit it.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-12-31T00:00:00Z'),
    releaseId: CURRENT_CHANGELOG_RELEASE_ID,
  },
  {
    id: 'feat-029',
    title: {
      zh: '新增使用說明',
      en: 'New: how to use the map',
    },
    description: {
      zh: '介紹這張地圖收錄什麼、圖示和標籤代表什麼，也可以直接選想看的地點。打開網站時會自動顯示一次，之後從選單的「使用說明」就能重看。粉絲資源也新增了飯圈用語整理。',
      en: 'It explains what is on the map and what the icons and labels mean, and lets you pick where to start. It opens by itself once; find it later under “How to use” in the menu. Fan Resources also links to a guide to fan terms.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-12-30T00:00:00Z'),
    releaseId: FIRST_VISIT_GUIDE_RELEASE_ID,
  },
  {
    id: 'feat-030',
    title: {
      zh: '換匯店改為選了才顯示',
      en: 'Exchange branches show when you choose them',
    },
    description: {
      zh: '地圖一開始只顯示踩點地點。點搜尋列下方的「換匯」，就會顯示綠標和橘標分店；用搜尋或收藏也找得到。',
      en: 'The map now starts with LingOrm places only. Tap Currency Exchange under the search bar to show the green and orange branches. Search and favorites still find them too.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-30T00:00:00Z'),
    releaseId: FIRST_VISIT_GUIDE_RELEASE_ID,
  },
  {
    id: 'fix-013',
    title: {
      zh: '更容易找到換匯和清單',
      en: 'Exchange and the list are easier to find',
    },
    description: {
      zh: '換匯移到目的地旁邊，後面是地點標籤和類別，左右滑動就能看到全部。手機畫面下方多了「查看清單」，點一下就能打開。點地圖上的數字圓點，放大時會馬上散開成各個地點。',
      en: 'Currency Exchange now sits next to Destinations, followed by the labels and categories. Swipe sideways to see them all. On phones, tap View list at the bottom to open the list. Tapping a numbered circle on the map now splits it as the map zooms in.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-30T00:00:00Z'),
    releaseId: FIRST_VISIT_GUIDE_RELEASE_ID,
  },
  {
    id: 'fix-011',
    title: {
      zh: '手機上更容易拖曳清單',
      en: 'The list is easier to drag on phones',
    },
    description: {
      zh: '按住清單上方的把手就能拖曳。清單捲到最上面後繼續往下拉，也會縮小清單，不用拉很遠。',
      en: 'Drag the list by the handle at its top. When you reach the top of the list, keep pulling down to shrink it. A short pull is enough.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-27T00:00:00Z'),
    releaseId: LIST_DRAG_RELEASE_ID,
  },
  {
    id: 'fix-009',
    title: {
      zh: '打開朋友的收藏連結，不會再蓋掉你的收藏',
      en: 'A shared favorites link no longer replaces yours',
    },
    description: {
      zh: '打開別人分享的收藏連結時，會先顯示連結裡的地點，由你決定要加入或略過。加入後，你原本的收藏都會保留。',
      en: 'Opening a favorites link now shows its places first, and you choose to add or skip them. Adding them keeps all of your own favorites.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-27T00:00:00Z'),
    releaseId: LIST_DRAG_RELEASE_ID,
  },
  {
    id: 'fix-010',
    title: {
      zh: '搜尋更容易找到地點',
      en: 'Search finds more places',
    },
    description: {
      zh: '可以用城市、國家或類別搜尋，例如「曼谷 咖啡廳」，字的順序不影響結果。輸入 cafe 也找得到 Café，簡體字也能搜尋。',
      en: 'Search by city, country, or category, such as “Bangkok cafe”, in any word order. Typing “cafe” also finds “Café”, and Simplified Chinese works too.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-27T00:00:00Z'),
    releaseId: LIST_DRAG_RELEASE_ID,
  },
  {
    id: 'fix-012',
    title: {
      zh: '地圖不再一直停在載入中',
      en: 'The map no longer gets stuck loading',
    },
    description: {
      zh: 'Google 地圖太久沒有回應時，會自動改用備用地圖，地點和篩選都能照常使用。',
      en: 'If Google Maps takes too long to respond, a backup map opens instead. Places and filters work as usual.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-12-27T00:00:00Z'),
    releaseId: LIST_DRAG_RELEASE_ID,
  },
  {
    id: 'feat-027',
    title: {
      zh: '帶美金還是台幣？',
      en: 'Bring USD or TWD?',
    },
    description: {
      zh: '綠標、橘標分店會幫你判斷該帶美金還是台幣。填入在台灣買美金的匯率與手續費，就能看到哪一種換到的泰銖較多、多換多少。',
      en: 'Green and orange branches now help you decide whether to bring USD or TWD. Enter what your bank charges for USD, fee included, to see which gets you more baht and by how much.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-12-15T00:00:00Z'),
    releaseId: USD_TWD_RELEASE_ID,
  },
  {
    id: 'feat-028',
    title: {
      zh: '設定一次，每家分店都能比',
      en: 'Set it once for every branch',
    },
    description: {
      zh: '填一次金額與匯率，每家分店都用它比較，地點清單也會直接標出帶哪種較划算。想知道怎麼算，點 ⓘ 就能看完整算式。',
      en: 'Enter your amount and rate once: every branch compares with them, and the place list shows which currency wins at each one. Tap ⓘ to see the full calculation.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-12-15T00:00:00Z'),
    releaseId: USD_TWD_RELEASE_ID,
  },
  {
    id: 'feat-024',
    title: {
      zh: '像地圖 App 一樣瀏覽',
      en: 'Browse like a maps app',
    },
    description: {
      zh: '地圖鋪滿畫面，搜尋與快速篩選隨手可用。手機可上下拖曳地點清單，桌機可收合側邊清單；點選地點就能查看資訊、導航與收藏。',
      en: 'Search and quick filters sit over a full-screen map. Drag the place list up or down on phones, or collapse it on desktop. Tap a place for details, directions, and saving.',
    },
    badge: { zh: '設計', en: 'Design' },
    publishTime: Date.parse('2026-11-28T00:00:00Z'),
    releaseId: MAP_FIRST_RELEASE_ID,
  },
  {
    id: 'feat-025',
    title: {
      zh: '加到主畫面',
      en: 'Add it to your home screen',
    },
    description: {
      zh: '左上角選單的「加到主畫面」會提供安裝提示。依瀏覽器操作加入後，就能從主畫面像 App 一樣開啟地圖。',
      en: 'Choose Add to Home Screen in the top-left menu for installation guidance. Follow your browser’s steps to launch the map from your home screen like an app.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-11-28T00:00:00Z'),
    releaseId: MAP_FIRST_RELEASE_ID,
  },
  {
    id: 'feat-026',
    title: {
      zh: '分享單一地點',
      en: 'Share a place',
    },
    description: {
      zh: '在地點資訊按「分享」，即可使用裝置的分享功能或複製連結。朋友打開連結，就會直接看到這個地點。',
      en: 'Tap Share in a place’s details to use your device’s share menu or copy a link. Opening the link takes your friends straight to that place.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-11-28T00:00:00Z'),
    releaseId: MAP_FIRST_RELEASE_ID,
  },
  {
    id: 'fix-007',
    title: {
      zh: '拖曳地圖時，清單自動收合',
      en: 'More room when you move the map',
    },
    description: {
      zh: '手機上拖曳地圖時，底部清單會自動收合，留出更多地圖空間。已開啟的地點會保留一行名稱，點把手即可展開查看。',
      en: 'On phones, moving the map lowers the list to leave more room for browsing. An open place keeps its name visible; tap the handle to see its details again.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-11-28T00:00:00Z'),
    releaseId: MAP_FIRST_RELEASE_ID,
  },
  {
    id: 'fix-008',
    title: {
      zh: '選單與深色地圖更清楚',
      en: 'Clearer menus and dark-mode markers',
    },
    description: {
      zh: '語言、主題、粉絲資源與更新紀錄集中在左上角選單，目前的語言與主題會反白顯示。深色模式的一般地點改用淺色標記，方便與綠標、橘標換匯分店區分。',
      en: 'Find language, theme, Fan Resources, and the changelog in the top-left menu, with your current language and theme highlighted. Regular places use light markers in dark mode to stand apart from green and orange exchange branches.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-11-28T00:00:00Z'),
    releaseId: MAP_FIRST_RELEASE_ID,
  },
  {
    id: 'feat-020',
    title: {
      zh: '新增橘標分店與匯率',
      en: 'SuperRich 1965 joins the map',
    },
    description: {
      zh: '新增 38 間橘標分店，可比較 USD／TWD 買入匯率。',
      en: 'Browse 38 orange branches and compare USD/TWD buying rates.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-10-31T00:00:00Z'),
    releaseId: ORANGE_RATES_RELEASE_ID,
  },
  {
    id: 'feat-021',
    title: {
      zh: '點標題回到完整地圖',
      en: 'Tap the title to reset the map',
    },
    description: {
      zh: '點頁首「LingOrm Map」清除搜尋與篩選，收藏會保留。',
      en: 'Tap LingOrm Map to clear search and filters. Your favorites stay saved.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-10-31T00:00:00Z'),
    releaseId: ORANGE_RATES_RELEASE_ID,
  },
  {
    id: 'feat-022',
    title: {
      zh: '新增音樂與同人文資源',
      en: 'More music and fan fiction',
    },
    description: {
      zh: '粉絲資源新增 LingOrm Music Archive 與 Feed Your Mind。',
      en: 'Explore LingOrm Music Archive and Feed Your Mind in Fan Resources.',
    },
    badge: { zh: '內容', en: 'Content' },
    publishTime: Date.parse('2026-10-31T00:00:00Z'),
    releaseId: ORANGE_RATES_RELEASE_ID,
  },
  {
    id: 'feat-023',
    title: {
      zh: '新增杜拜與佛統府目的地支援',
      en: 'Destination support for Dubai and Nakhon Pathom',
    },
    description: {
      zh: '新增阿拉伯聯合大公國／杜拜與泰國／佛統府（含 Sam Phran）的目的地分類。這些地區有地點發布後，就能在目的地選單中篩選。',
      en: 'Added destination categories for Dubai in the United Arab Emirates and Nakhon Pathom, including Sam Phran, in Thailand. They appear in the destination filter once locations there are published.',
    },
    badge: { zh: '內容', en: 'Content' },
    publishTime: Date.parse('2026-10-31T00:00:00Z'),
    releaseId: ORANGE_RATES_RELEASE_ID,
  },
  {
    id: 'feat-016',
    title: {
      zh: '手機版新增篩選面板',
      en: 'A new filter sheet on mobile',
    },
    description: {
      zh: '點選搜尋列旁的「篩選」，即可設定類別、標籤與目的地，並查看符合條件的地點數量。已套用的條件會顯示在搜尋列下方，可逐一移除或一次清除。',
      en: 'Tap Filters beside search to choose categories, labels, and destinations and see the matching location count. Active filters appear below search, where you can remove them individually or clear them all.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-09-28T00:00:00Z'),
    releaseId: '2026-09-28-mobile-filters-and-map-updates',
  },
  {
    id: 'feat-017',
    title: {
      zh: '從「換匯」標籤找分店與比較匯率',
      en: 'Find exchange branches with the Currency Exchange label',
    },
    description: {
      zh: 'SuperRich Thailand 分店現在可由「換匯」標籤篩選；有報價時，可依 USD 100／USD 50／TWD 買入匯率排序，清單會標示目前篩選結果中的最佳報價。匯率於泰國時間 08:00～22:30 每半小時排程更新，非即時報價，以櫃檯為準。',
      en: 'Filter SuperRich Thailand branches with the Currency Exchange label. When quotes are available, sort by USD 100, USD 50, or TWD buying rates and see the best quotes among your filtered results. Updates are scheduled every half hour from 08:00 to 22:30 Thailand time; rates are not real-time and counter rates apply.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-09-28T00:00:00Z'),
    releaseId: '2026-09-28-mobile-filters-and-map-updates',
  },
  {
    id: 'feat-018',
    title: {
      zh: '新增JKR資源區',
      en: 'Add JKR resources',
    },
    description: {
      zh: '新增各個強大JKR的網站及中英文介紹，方便找到地圖、行程、文章與照片典藏。',
      en: 'Add links to JKR creators and sources, along with introductions in both Chinese and English, making it easier to find maps, itineraries, articles, and photo archives.',
    },
    badge: { zh: '內容', en: 'Content' },
    publishTime: Date.parse('2026-09-28T00:00:00Z'),
    releaseId: '2026-09-28-mobile-filters-and-map-updates',
  },
  {
    id: 'fix-006',
    title: {
      zh: '手機地圖彈窗置中，地點筆記更好讀',
      en: 'Centered mobile popups and clearer location notes',
    },
    description: {
      zh: '手機上點選標記或清單卡片後，地點彈窗會置中顯示；Google Maps 與 HERE Maps 都支援。筆記保留原有換行，清單卡片則省略空白分隔行，讓兩行摘要顯示更多內容；桌機卡片也能直接點愛心收藏。',
      en: 'Opening a marker or list card centers its popup on mobile in both Google Maps and HERE Maps. Notes keep their line breaks, while list cards omit blank separators to fit more text into the two-line preview. Desktop cards also show a heart for saving favorites.',
    },
    badge: { zh: '改善', en: 'Improvement' },
    publishTime: Date.parse('2026-09-28T00:00:00Z'),
    releaseId: '2026-09-28-mobile-filters-and-map-updates',
  },
  {
    id: 'feat-019',
    title: {
      zh: '新增東京目的地與更多踩點',
      en: 'Tokyo and more locations added',
    },
    description: {
      zh: '目的地篩選新增日本／東京，並收錄更多踩點、更新既有地點的筆記與標籤。春武里與是拉差也加入目的地選項，可依行程縮小搜尋範圍。',
      en: 'The destination filter now includes Japan and Tokyo, along with Chonburi and Si Racha. More locations have been added, with refreshed notes and labels for existing places.',
    },
    badge: { zh: '內容', en: 'Content' },
    publishTime: Date.parse('2026-09-28T00:00:00Z'),
    releaseId: '2026-09-28-mobile-filters-and-map-updates',
  },
  {
    id: 'feat-014',
    title: {
      zh: '新增 SuperRich Thailand 換匯地圖',
      en: 'SuperRich Thailand exchange locations are now on the map',
    },
    description: {
      zh: '地圖上可查看 26 間 SuperRich Thailand 分店；有報價時，還能比較 USD 100／USD 50／TWD 買入匯率並依最佳匯率排序。',
      en: 'Browse 26 SuperRich Thailand branches on the map. When quotes are available, compare USD 100, USD 50, and TWD buying rates and sort by the best rate.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-09-25T00:00:00Z'),
    releaseId: '2026-09-25-exchange-and-resources',
  },
  {
    id: 'feat-015',
    title: {
      zh: '新增粉絲資源入口',
      en: 'Explore LingOrm fan resources',
    },
    description: {
      zh: '從頁首或手機版「更多」開啟粉絲資源，查看 LingOrm Fanpage、行程捷徑、LOism、LingOrmNews 與 LingOrm Pics。',
      en: 'Open Fan Resources from the header or mobile More menu to visit LingOrm Fanpage, its schedule, LOism, LingOrmNews, and LingOrm Pics.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-09-25T00:00:00Z'),
    releaseId: '2026-09-25-exchange-and-resources',
  },
  {
    id: 'fix-005',
    title: {
      zh: '標籤名稱與手機選單更好用',
      en: 'Clearer labels and mobile actions',
    },
    description: {
      zh: '篩選與說明統一使用「標籤」名稱，手機版「更多」選單也調整寬度，避免選項被截斷。',
      en: 'Filters and their guide now use “label” consistently. The mobile More menu also fits its actions without clipping.',
    },
    badge: { zh: '修復', en: 'Fix' },
    publishTime: Date.parse('2026-09-25T00:00:00Z'),
    releaseId: '2026-09-25-exchange-and-resources',
  },
  {
    id: 'fix-004',
    title: {
      zh: '手機版篩選與卡片定位更順手',
      en: 'Smoother mobile filters and card positioning',
    },
    description: {
      zh: '修正目的地下拉選單底部被遮住的問題，最後一個地點現在可完整顯示；點選地點後，對應卡片也會平滑捲動至畫面中央。',
      en: 'The destination menu now stays above the mobile tab bar so every option remains accessible. Selected location cards also scroll smoothly into the center of the screen.',
    },
    badge: { zh: '修復', en: 'Fix' },
    publishTime: Date.parse('2026-08-09T00:00:00Z'),
    releaseId: '2026-08-09-analytics-collections',
  },
  {
    id: 'feat-013',
    title: {
      zh: '標籤分類更清楚',
      en: 'Labels are easier to understand',
    },
    description: {
      zh: '類別與標籤選項現在會顯示地點數量，搜尋與篩選也有一致的 hover 回饋。標籤分類說明在桌機移開游標後會自動收合，手機版則會保持開啟，直到使用者自行關閉。',
      en: 'Category and label options now show location counts with consistent hover feedback across search and filters. The label guide closes when the pointer leaves on desktop, while staying open on touch devices until you dismiss it.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-08-09T00:00:00Z'),
    releaseId: '2026-08-09-analytics-collections',
  },
  {
    id: 'feat-012',
    title: {
      zh: '地圖收錄更多踩點',
      en: 'More locations added to the map',
    },
    description: {
      zh: '新增一批 LingOrm 相關地點與粉絲分享的收藏，並補充既有地點的資訊、座標與分類。',
      en: 'A new batch of LingOrm locations and fan-shared picks has arrived, along with refreshed details, coordinates, and labels.',
    },
    badge: { zh: '內容', en: 'Content' },
    publishTime: Date.parse('2026-08-09T00:00:00Z'),
    releaseId: '2026-08-09-analytics-collections',
  },
  {
    id: 'feat-010',
    title: {
      zh: '篩選新增「標籤」與「目的地」',
      en: 'Filter by label and destination',
    },
    description: {
      zh: '除了類別，現在也能依標籤或目的地縮小範圍。地圖標記與清單會一起更新，選過的目的地也會保留。',
      en: 'Narrow the map by category, label, or destination. Markers and the location list stay in sync, and destination choices are remembered.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'feat-009',
    title: {
      zh: '手機清單新增地點快捷操作',
      en: 'Quick actions on mobile location cards',
    },
    description: {
      zh: '在手機清單可直接收藏、開啟導航或前往 Google Maps；定位按鈕也移到頁首，隨時都能使用。',
      en: 'Mobile location cards now offer favorite, directions, and Google Maps shortcuts. Locate Me also stays within reach in the header.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'fix-003',
    title: {
      zh: '手機版地圖彈窗不再被截斷',
      en: 'Map popups stay fully visible on mobile',
    },
    description: {
      zh: '修正從清單切到地圖時彈窗偏移、內容被切掉的問題，地點數量與更新日期也改為同列顯示。',
      en: 'Fixed popups shifting off-screen after opening a place from the list. Location counts and update dates now share one line as well.',
    },
    badge: { zh: '修復', en: 'Fix' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'feat-008',
    title: {
      zh: '新增完整更新紀錄',
      en: 'A new home for every update',
    },
    description: {
      zh: '新增獨立的更新紀錄頁，可從頁首或新功能視窗查看所有版本內容。',
      en: 'The new changelog page keeps every release in one place, with links from the header and What’s New.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'feat-007',
    title: {
      zh: '搜尋現在也會比對地點筆記',
      en: 'Search now includes location notes',
    },
    description: {
      zh: '除了店名，也能用中英文筆記裡的關鍵字找地點；清單、標記與聚合結果會保持一致。',
      en: 'Search by keywords in Chinese or English location notes, not just place names. Lists, markers, and clusters all show the same results.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'fix-002',
    title: {
      zh: '地圖文字跟著瀏覽器語言',
      en: 'Map labels follow your browser language',
    },
    description: {
      zh: 'Google Maps 與 HERE Maps 會依瀏覽器語言顯示合適的標籤；遇到不支援的語系時，也能正常切換到可用語言。',
      en: 'Google Maps and HERE Maps now use labels that match your browser language, with a safe fallback when a locale is unavailable.',
    },
    badge: { zh: '修復', en: 'Fix' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'feat-006',
    title: {
      zh: '清單顯示資料更新日期',
      en: 'See when location data was updated',
    },
    description: {
      zh: '地點數量旁會顯示資料最後更新日期，查看地圖時更容易確認內容是否為最新版本。',
      en: 'The location count now shows when the map data was last updated, so you can quickly check how current it is.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-30T00:00:00Z'),
    releaseId: '2026-07-30-pr-2',
  },
  {
    id: 'feat-005',
    title: {
      zh: '地圖標記自動聚合',
      en: 'Automatic marker clustering',
    },
    description: {
      zh: '景點過多時，鄰近標記會自動合併為群組數字，縮放地圖即可展開查看個別地點',
      en: 'Nearby markers now combine into numbered clusters when the map is crowded. Zoom in to reveal individual locations.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-07-21T00:00:00Z'),
  },
  {
    id: 'feat-004',
    title: {
      zh: '全新瀏覽體驗，介面更清爽',
      en: 'A cleaner browsing experience',
    },
    description: {
      zh: '地圖頁面大幅簡化，移除多餘操作欄位，讓瀏覽曼谷景點更直覺流暢。彈窗樣式與收藏圖示也同步升級。',
      en: 'The map interface is now simpler and easier to browse, with refreshed popups and favorite icons.',
    },
    badge: { zh: '設計', en: 'Design' },
    publishTime: Date.parse('2026-07-20T00:00:00Z'),
  },
  {
    id: 'fix-001',
    title: {
      zh: '點擊標記不再跳回預設縮放',
      en: 'Marker clicks keep your zoom level',
    },
    description: {
      zh: '修正點擊地圖標記後縮放層級被重設的問題，現在點擊標記會保留目前縮放比例。',
      en: 'Opening a map marker now keeps your current zoom level instead of resetting the map.',
    },
    badge: { zh: '修復', en: 'Fix' },
    publishTime: Date.parse('2026-07-20T00:00:00Z'),
  },
  {
    id: 'feat-002',
    title: {
      zh: '點選愛心為收藏景點 ❤️',
      en: 'Tap the heart to save favorites ❤️',
    },
    description: {
      zh: '點擊愛心即可收藏地點，收藏清單會自動存在裝置上，也可透過網址分享。',
      en: 'Tap the heart to save a location on your device, then share your favorites with a link.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-06-21T00:00:00Z'),
  },
  {
    id: 'feat-001',
    title: {
      zh: '地點彈窗新增「在 Google Maps 開啟」',
      en: 'Open locations in Google Maps',
    },
    description: {
      zh: '點擊地圖標記後，彈窗內新增按鈕可直接在 Google Maps 查看該地點。',
      en: 'Location popups now include a button that opens the place directly in Google Maps.',
    },
    badge: { zh: '功能', en: 'Feature' },
    publishTime: Date.parse('2026-06-19T00:00:00Z'),
  },
];

/**
 * @param {ChangelogItem} item
 * @param {ChangelogLanguage} language
 */
export function localizeChangelogItem(item, language) {
  return {
    ...item,
    title: item.title[language],
    description: item.description[language],
    badge: item.badge[language],
  };
}

/** @param {number} publishTime */
function changelogDateKey(publishTime) {
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).formatToParts(new Date(publishTime));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Group newest-first changelog items by their UTC calendar date.
 * @param {ChangelogItem[]} items
 * @returns {ChangelogDateGroup[]}
 */
export function groupChangelogByDate(items) {
  /** @type {ChangelogDateGroup[]} */
  const groups = [];
  [...items]
    .sort((a, b) => b.publishTime - a.publishTime)
    .forEach(item => {
      const dateKey = changelogDateKey(item.publishTime);
      const currentGroup = groups.at(-1);
      if (currentGroup?.dateKey === dateKey) {
        currentGroup.items.push(item);
        return;
      }
      groups.push({ dateKey, publishTime: item.publishTime, items: [item] });
    });
  return groups;
}

/**
 * @param {number} publishTime
 * @param {ChangelogLanguage} language
 */
export function formatChangelogDate(publishTime, language) {
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-TW' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(publishTime));
}
