// ═══════════════════════════════════════════════════
// SHARED MUTABLE STATE
// All modules read/write via this object so ES-module live-binding
// semantics are not needed for reassignable references.
// ═══════════════════════════════════════════════════
/** @typedef {import('../data/csv-parser.js').LocationRow} LocationRow */
/** @typedef {'google'|'here'|null} MapProvider */
/**
 * @typedef {Object} AppState
 * @property {LocationRow[]} data
 * @property {number[]} visIdx
 * @property {number} activeIdx
 * @property {MapProvider} provider
 * @property {any} map
 * @property {any} mapConfig
 * @property {'light'|'dark'} mapTheme
 * @property {MutationObserver|null} googleErrorObserver
 * @property {any} hereUi
 * @property {any} hereLayers
 * @property {any[]} markers
 * @property {any} markerClusterer
 * @property {any} userLocationMarker
 * @property {ReturnType<typeof setTimeout>|null} snackTimer
 * @property {boolean} isLoading
 * @property {boolean} locationsLoaded
 * @property {boolean} locationLoadFailed
 * @property {Set<string>} favorites
 * @property {boolean} favFilterOn
 * @property {Set<string>|null} sharedFavorites
 * @property {Set<string>} selectedDestinations
 * @property {boolean} pendingDestinationFit
 * @property {'default'|'USD_100'|'USD_50'|'TWD'|'USD_1965'|'TWD_1965'} exchangeSort
 * @property {boolean|null} exchangeRatesEnabled
 * @property {string|null} exchangeControlVersion
 * @property {string|null} exchangeRunId
 * @property {Record<string, any>} exchangeRatesBySlug
 * @property {string|null} exchangeCompletedAt
 * @property {number|null} exchangeNextUpdateAtMs
 * @property {number|null} exchangeExpiresAtMs
 * @property {number} exchangeRetryLevel
 * @property {number|null} exchangeLastAttemptAtMs
 * @property {boolean} exchangeUpdateCheckPending
 * @property {boolean} exchangeRatesLoading
 * @property {boolean} exchangeRatesExpired
 * @property {boolean|null} exchange1965Enabled
 * @property {Record<string,import('../features/exchange-rates-1965-branch.js').BranchQueryState>} exchange1965Branches
 * @property {number} exchange1965BranchObservedAtMs
 * @property {string|null} exchange1965BranchControlVersion
 * @property {boolean} exchangeHasUsableSnapshot
 * @property {import('../data/fx-route-compare.js').UsdCost|null} fxUsdCost
 * @property {number|null} fxUsdAmount
 * @property {number|null} fxFeeTwd
 */

/** @type {AppState} */
export const state = {
  // Location data loaded from /api/locations
  data: [],
  // Indices into data[] that pass the current filter
  visIdx: [],
  // Index of the selected place (detail view, highlighted card and marker)
  activeIdx: -1,

  // Active map provider: 'google' | 'here' | null
  provider: null,

  // Shared map object (google.maps.Map or H.Map)
  map: null,
  mapConfig: null,
  mapTheme: 'light',

  // Google Maps-specific
  googleErrorObserver: null,

  // HERE Maps-specific
  hereUi: null,
  hereLayers: null,

  // Sparse array: markers[i] corresponds to data[i]
  markers: [],
  // Google MarkerClusterer or HERE clustering layer
  markerClusterer: null,
  // Blue-dot marker for the user's GPS position
  userLocationMarker: null,

  // Snackbar auto-dismiss timer handle
  snackTimer: null,

  // True until the first location snapshot load attempt completes
  isLoading: true,
  // True once a usable location snapshot has been loaded successfully
  locationsLoaded: false,
  locationLoadFailed: false,

  // Favorites — Set of location id slugs
  favorites: new Set(),
  // Whether the "show favorites only" filter is active
  favFilterOn: false,
  // Location ids from a `?favs=` link that the user has not added or skipped
  // yet. While set, only these places are listed. null means no pending link.
  sharedFavorites: null,

  // Destination filter — empty means every destination.
  selectedDestinations: new Set(),
  // Fit after the map is initialized or visible (saved filters and home reset).
  pendingDestinationFit: false,

  exchangeSort: 'default',
  // null means the public API has not confirmed the service state yet.
  exchangeRatesEnabled: null,
  exchangeControlVersion: null,
  exchangeRunId: null,
  exchangeRatesBySlug: {},
  exchangeCompletedAt: null,
  // Local monotonic-ish deadlines derived from server checkedAt deltas.
  exchangeNextUpdateAtMs: null,
  exchangeExpiresAtMs: null,
  exchangeRetryLevel: 0,
  exchangeLastAttemptAtMs: null,
  exchangeUpdateCheckPending: false,
  exchangeRatesLoading: false,
  exchangeRatesExpired: false,
  exchange1965Enabled: null,
  exchangeHasUsableSnapshot: false,
  exchange1965Branches: {},
  exchange1965BranchControlVersion: null,
  exchange1965BranchObservedAtMs: 0,
  // USD vs TWD comparison, in bank-counter order: USD to buy (null = default
  // USD 1,000), the bank's TWD-per-USD rate, and its extra fee in TWD
  // (null = none). Device-local.
  fxUsdCost: null,
  fxUsdAmount: null,
  fxFeeTwd: null,
};
