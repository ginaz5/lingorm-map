import { trackEvent } from '../services/analytics.js';
import { replacePlaceWithResults } from '../services/place-history.js';
import { state } from '../core/state.js';
import { t } from '../core/i18n.js';
import { getEffectiveTheme } from '../ui/ui.js';
import { activateCard, isPublicLocation } from '../ui/render.js';
import { closePlaceDetail } from '../ui/place-detail.js';
import { collapseSheetForMapGesture } from '../ui/bottom-sheet.js';
import { isMobileLayout } from '../ui/layout.js';
import {
  cancelPendingFocus,
  centerMapOn,
  fitPadding,
  flushPendingFocus,
  focusWhenReady,
  getMapInsets,
} from './viewport.js';
import { isExchangeLocation, getExchangeBrand } from '../features/exchange-rates.js';
// MarkerClusterer is loaded lazily to avoid CJS/ESM issues in Node.js test env
/** @type {typeof import('@googlemaps/markerclusterer').MarkerClusterer|null} */
let _MarkerClusterer = null;
async function getMarkerClusterer() {
  if (!_MarkerClusterer) {
    const mod = await import('@googlemaps/markerclusterer');
    _MarkerClusterer = mod.MarkerClusterer || mod.default?.MarkerClusterer;
  }
  return _MarkerClusterer;
}

/** @typedef {'google'|'here'} ActiveMapProvider */
/**
 * @typedef {Object} MapConfig
 * @property {string} [googleMapsKey]
 * @property {string} [googleMapId]
 * @property {string} hereApiKey
 */

/** @param {string} id @returns {HTMLElement} */
function requiredElement(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el;
}

/** @returns {{lat: number, lng: number}[]} */
function collectVisiblePoints() {
  return state.visIdx.flatMap(index => {
    const row = state.data[index];
    if (String(row?.lat ?? '').trim() === '' || String(row?.lng ?? '').trim() === '') {
      return [];
    }

    const lat = Number(row?.lat);
    const lng = Number(row?.lng);
    return Number.isFinite(lat) && Number.isFinite(lng)
      ? [{ lat, lng }]
      : [];
  });
}

/**
 * @param {{lat: number, lng: number}[]} points
 * @returns {{north: number, south: number, east: number, west: number}}
 */
function boundsFromPoints(points) {
  const lats = points.map(point => point.lat);
  const lngs = points.map(point => point.lng);
  return {
    north: Math.max(...lats),
    south: Math.min(...lats),
    east: Math.max(...lngs),
    west: Math.min(...lngs),
  };
}

/**
 * Fit the active map provider to every currently visible location, inside
 * the part of the map not covered by the search bar and results panel.
 * A single result uses a useful place-level zoom; no results preserve the
 * current viewport. Defer until the map is initialized and has a usable size.
 * @returns {boolean} whether the viewport changed
 */
export function fitMapToVisibleLocations() {
  const mapElement = typeof document === 'undefined' ? null : document.getElementById('map');
  if (!state.map || (mapElement && (mapElement.clientWidth === 0 || mapElement.clientHeight === 0))) {
    state.pendingDestinationFit = true;
    return false;
  }

  const points = collectVisiblePoints();
  state.pendingDestinationFit = false;
  if (!points.length) return false;

  if (points.length === 1) {
    centerMapOn(points[0], { zoom: 14 });
    return true;
  }

  const bounds = boundsFromPoints(points);
  const padding = fitPadding(48, getMapInsets());

  if (state.provider === 'google') {
    state.map.fitBounds(bounds, padding);
  } else if (state.provider === 'here') {
    const rect = new H.geo.Rect(
      bounds.north,
      bounds.west,
      bounds.south,
      bounds.east
    );
    state.map.getViewModel().setLookAtData({ bounds: rect, padding }, true);
  }
  return true;
}

/**
 * Approximate the view `fitMapToVisibleLocations` would settle on, usable
 * before a map exists. HERE's `H.Map` constructor only takes a center/zoom
 * pair, not bounds — painting a throwaway Bangkok default when a destination
 * fit is already pending makes the SDK fetch tiles for that view and then
 * cancel them a tick later once the real fit runs, which HERE logs as
 * BaseTileLoader AbortErrors. Seeding construction with this estimate keeps
 * the first paint close enough that little or nothing needs re-fetching; the
 * exact padded fit still runs afterward via `fitMapToVisibleLocations`.
 * @param {number} containerWidth
 * @param {number} containerHeight
 * @returns {{center: {lat: number, lng: number}, zoom: number}|null}
 */
function estimatePendingFitView(containerWidth, containerHeight) {
  const points = collectVisiblePoints();
  if (!points.length) return null;

  if (points.length === 1) {
    return { center: points[0], zoom: 14 };
  }

  const bounds = boundsFromPoints(points);
  const center = {
    lat: (bounds.north + bounds.south) / 2,
    lng: (bounds.east + bounds.west) / 2,
  };
  if (!(containerWidth > 0) || !(containerHeight > 0)) {
    return { center, zoom: 11 };
  }

  // Standard Web Mercator fit-bounds-to-zoom estimate (same approach as
  // Google Maps' getBoundsZoomLevel recipe), not HERE's own fitting
  // algorithm — this only needs to land close, not pixel-exact.
  /** @param {number} lat */
  const latRad = lat => {
    const sin = Math.sin(lat * Math.PI / 180);
    const radians = Math.log((1 + sin) / (1 - sin)) / 2;
    return Math.max(Math.min(radians, Math.PI), -Math.PI) / 2;
  };
  const TILE_SIZE = 256;
  const PADDING_PX = 48;
  const latFraction = (latRad(bounds.north) - latRad(bounds.south)) / Math.PI;
  const lngSpan = bounds.east - bounds.west;
  const lngFraction = (lngSpan < 0 ? lngSpan + 360 : lngSpan) / 360;
  /** @param {number} pixels @param {number} fraction */
  const zoomForDim = (pixels, fraction) => fraction > 0
    ? Math.log2((pixels - PADDING_PX * 2) / TILE_SIZE / fraction)
    : 21;
  const zoom = Math.floor(Math.min(
    zoomForDim(containerWidth, lngFraction),
    zoomForDim(containerHeight, latFraction),
  ));

  return { center, zoom: Math.max(1, Math.min(zoom, 20)) };
}

/**
 * Keep map markers aligned with the indexes selected by render.applyFilters().
 * Google can update its cluster incrementally, while HERE must rebuild its
 * clustering layer because it does not support partial add/remove operations.
 */
export function syncVisibleMarkers() {
  if (!state.map) return;

  const visibleIndexes = new Set(state.visIdx);
  if (state.provider === 'google' && state.markerClusterer) {
    /** @type {any[]} */
    const toAdd = [];
    /** @type {any[]} */
    const toRemove = [];
    const currentMarkers = state.markerClusterer.markers;
    state.markers.forEach((marker, index) => {
      if (!marker) return;
      const visible = visibleIndexes.has(index);
      const isInCluster = currentMarkers.includes(marker);
      if (visible && !isInCluster) toAdd.push(marker);
      else if (!visible && isInCluster) toRemove.push(marker);
    });
    if (toRemove.length) state.markerClusterer.removeMarkers(toRemove);
    if (toAdd.length) state.markerClusterer.addMarkers(toAdd);
  } else if (state.provider === 'here') {
    // A rate refresh or a re-sort shows the same places, so keep the layer.
    if (state.markerClusterer && hereLayerPlaces === visiblePlacesKey()) return;
    void buildMarkers();
  } else {
    state.markers.forEach((marker, index) => {
      if (!marker) return;
      const visible = visibleIndexes.has(index);
      if (state.provider === 'google') {
        marker.map = visible ? state.map : null;
      } else {
        marker.setVisibility(visible);
      }
    });
  }
}

/** Deselect the current place: detail view, highlighted card and marker. */
/** @param {{restoreFocus?: boolean}} [options] */
export function clearActiveLocation(options = {}) {
  cancelPendingFocus();
  hideSelectedMarker();
  state.activeIdx = -1;
  closePlaceDetail(options);
  replacePlaceWithResults();
  document.querySelectorAll('.loc-card').forEach(card => card.classList.remove('active'));
  state.markers.forEach(marker => marker?.__markerContent?.classList.remove('active'));
}

// ═══════════════════════════════════════════════════
// PROVIDER BADGE
// ═══════════════════════════════════════════════════
/** @param {ActiveMapProvider} provider */
export function updateProviderBadge(provider) {
  const dot = document.getElementById('provider-dot');
  const label = document.getElementById('provider-label');
  if (!dot || !label) return;
  if (provider === 'google') {
    dot.style.background = '#4285F4';
    label.textContent = 'Google Maps';
  } else {
    dot.style.background = '#00AFAA';
    label.textContent = 'HERE Maps';
  }
}

// ═══════════════════════════════════════════════════
// MAP THEME
// ═══════════════════════════════════════════════════
export function updateMapTheme() {
  if (!state.map) return;
  const theme = getEffectiveTheme();
  if (state.provider === 'google') {
    if (state.mapTheme !== theme && state.mapConfig) reinitializeGoogleMap(theme);
  } else if (state.provider === 'here' && state.hereLayers) {
    state.map.setBaseLayer(getHereBaseLayer(state.hereLayers, theme));
    state.mapTheme = theme;
  }
}

/** @param {any} layers @param {'light'|'dark'} theme @returns {any} */
export function getHereBaseLayer(layers, theme) {
  const raster = layers?.raster?.normal;
  const vector = layers?.vector?.normal;
  if (theme === 'dark') {
    return raster?.mapnight || vector?.mapnight || raster?.map || vector?.map;
  }
  return raster?.map || vector?.map;
}

/** @param {'light'|'dark'} theme @returns {'LIGHT'|'DARK'} */
export function getGoogleColorScheme(theme) {
  return theme === 'dark' ? 'DARK' : 'LIGHT';
}

/**
 * UI locales supported by the HERE JS API 3.2 `H.ui.UI.createDefault`.
 * The `lg` tile parameter supports many more languages for map labels;
 * this table only governs which locale the default zoom/scale controls use.
 * @type {Record<string, string>}
 */
const HERE_UI_LOCALES = {
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fi: 'fi-FI',
  fr: 'fr-FR',
  it: 'it-IT',
  nl: 'nl-NL',
  pl: 'pl-PL',
  pt: 'pt-PT',
  ru: 'ru-RU',
  tr: 'tr-TR',
  zh: 'zh-CN',
};

/**
 * @param {string} language
 * @returns {{ base: string, region: string|undefined }|null}
 */
function parseBrowserLanguage(language) {
  try {
    const locale = new Intl.Locale(language.trim().replaceAll('_', '-'));
    const base = locale.language.toLowerCase();
    if (!/^[a-z]{2}$/.test(base)) return null;
    return { base, region: locale.region?.toUpperCase() };
  } catch {
    return null;
  }
}

/**
 * Convert the browser's ordered language preferences into the language values
 * supported by HERE map labels and default UI controls.
 *
 * `mapLanguage` comes from the user's top preferred language and is passed to
 * `createDefaultLayers({ lg })` — HERE's tile service supports a broad set of
 * languages here. `uiLocale` is the first language from the preference list
 * that appears in {@link HERE_UI_LOCALES} (a smaller set). The two values may
 * intentionally reference different base languages when the primary language
 * has map-label support but no matching UI locale.
 *
 * @param {readonly string[]} browserLanguages
 * @returns {{ mapLanguage: string, uiLocale: string }}
 */
export function getHereLanguagePreferences(browserLanguages = []) {
  const normalized = browserLanguages
    .filter(language => typeof language === 'string' && language.trim())
    .map(parseBrowserLanguage)
    .filter(language => language !== null);

  const mapLanguage = normalized[0]?.base || 'en';

  for (const { base, region } of normalized) {
    if (base === 'pt' && region === 'BR') {
      return { mapLanguage, uiLocale: 'pt-BR' };
    }
    if (HERE_UI_LOCALES[base]) {
      return { mapLanguage, uiLocale: HERE_UI_LOCALES[base] };
    }
  }

  return { mapLanguage, uiLocale: 'en-US' };
}

// ═══════════════════════════════════════════════════
// MARKERS & CLUSTERING
// ═══════════════════════════════════════════════════
/** @param {string} icon @param {boolean} [isExchange] @param {'green'|'orange'|null} [brand] @returns {HTMLDivElement} */
export function makeMarkerContent(icon, isExchange = false, brand = null) {
  const el = document.createElement('div');
  el.className = `marker-dot${isExchange ? ' is-exchange' : ''}${brand === 'orange' ? ' is-exchange-orange' : ''}`;
  el.textContent = icon || '📍';
  return el;
}

// ═══════════════════════════════════════════════════
// SELECTED PLACE PIN
// ═══════════════════════════════════════════════════
// A selected place can sit inside a cluster even at place zoom (dense
// Bangkok streets), so its own marker may not be drawn. A separate, larger
// pin is drawn for the selected place above clusters on both providers, like
// the selected pin in a maps app. It is not part of clustering.
/** @type {any} */
let selectedMarker = null;
/** @type {ActiveMapProvider|null} */
let selectedMarkerProvider = null;

/** @param {number} i */
export function showSelectedMarker(i) {
  hideSelectedMarker();
  const row = state.data[i];
  if (!state.map || !row) return false;
  const lat = parseFloat(row.lat), lng = parseFloat(row.lng);
  if (!lat || !lng) return false;
  const el = makeMarkerContent(row.icon, isExchangeLocation(row), getExchangeBrand(row));
  el.classList.add('active', 'is-selected');
  if (state.provider === 'google') {
    selectedMarker = new google.maps.marker.AdvancedMarkerElement({
      map: state.map, position: { lat, lng }, content: el, zIndex: 2000,
    });
  } else if (state.provider === 'here') {
    selectedMarker = new H.map.DomMarker({ lat, lng }, { icon: new H.map.DomIcon(el), zIndex: 2000 });
    state.map.addObject(selectedMarker);
  } else {
    return false;
  }
  selectedMarkerProvider = state.provider;
  return true;
}

export function hideSelectedMarker() {
  if (!selectedMarker) return;
  if (selectedMarkerProvider === 'google') {
    selectedMarker.map = null;
  } else if (selectedMarkerProvider === 'here') {
    try { state.map?.removeObject(selectedMarker); } catch (_) { /* map already replaced */ }
  }
  selectedMarker = null;
  selectedMarkerProvider = null;
}

/** Redraw the pin after a provider (re)initializes with a place still selected. */
function restoreSelectedMarker() {
  if (state.activeIdx >= 0) showSelectedMarker(state.activeIdx);
}

/**
 * Whether every marker in a Google cluster is a currency-exchange location.
 * Reads the class MarkerClusterer's own `markers` list carries (set on
 * `__markerContent` when each marker is created in {@link buildMarkers}), so
 * this stays a pure, easily testable check independent of the Google Maps
 * runtime.
 * @param {readonly {__markerContent?: {classList?: {contains: (cls: string) => boolean}}}[]} markers
 * @returns {boolean}
 */
export function isExchangeOnlyCluster(markers) {
  return markers.length > 0 &&
    markers.every(marker => marker?.__markerContent?.classList?.contains('is-exchange') === true);
}

/** @param {readonly any[]} markers @returns {'green'|'orange'|null} */
export function getExchangeClusterBrand(markers) {
  if (!isExchangeOnlyCluster(markers)) return null;
  const orange = markers.map(marker => marker.__markerContent.classList.contains('is-exchange-orange'));
  return orange.every(Boolean) ? 'orange' : orange.every(value => !value) ? 'green' : null;
}

/**
 * Custom renderer for Google MarkerClusterer.
 * Draws a circle with the cluster count. Clusters containing only one exchange
 * brand use its green or orange color; mixed clusters keep the default style.
 * @param {{ count: number, position: any, markers: any[] }} param0
 * @returns {any}
 */
function clusterRenderer({ count, position, markers }) {
  const size = count >= 100 ? 48 : count >= 10 ? 40 : 32;
  const el = document.createElement('div');
  const brand = getExchangeClusterBrand(markers);
  el.className = `marker-cluster${brand ? ' is-exchange' : ''}${brand === 'orange' ? ' is-exchange-orange' : ''}`;
  el.textContent = String(count);
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  return new google.maps.marker.AdvancedMarkerElement({
    position,
    content: el,
    zIndex: 1000 + count,
  });
}

/**
 * Zoom into a tapped Google cluster and split it as the zoom starts. On its
 * own the clusterer waits for `idle`, after the animation: until then the old
 * circles drift off screen, and the map looks empty and stuck.
 * @param {any} _event @param {any} cluster @param {any} map
 */
function zoomIntoCluster(_event, cluster, map) {
  const clusterer = state.markerClusterer;
  // render() does nothing until the rounded zoom level changes.
  const zoomListener = map.addListener('zoom_changed', () => clusterer?.render());
  google.maps.event.addListenerOnce(map, 'idle', () => zoomListener.remove());
  map.fitBounds(cluster.bounds);
}

/**
 * Brand shared by every leaf data point of a HERE cluster, or null when it is
 * mixed, empty, or holds a non-exchange place. Takes the cluster's
 * `forEachDataPoint` iterator so it can be tested without the HERE runtime.
 * @param {(callback:(dataPoint:{getData:()=>any})=>void)=>void} forEachDataPoint
 * @returns {'green'|'orange'|null}
 */
export function getExchangeDataPointsBrand(forEachDataPoint) {
  let brand = /** @type {'green'|'orange'|null} */ (null);
  let mixed = false;
  forEachDataPoint(point => {
    const data = point.getData();
    const current = data?.isExchange === true ? (data.exchangeBrand === 'orange' ? 'orange' : 'green') : null;
    if (!current || (brand !== null && current !== brand)) mixed = true;
    if (current) brand = current;
  });
  return mixed ? null : brand;
}

/**
 * Custom theme for HERE Maps clustering.
 * Provides consistent visual style with Google clustering.
 * @returns {any}
 */
function makeHereClusterTheme() {
  return {
    getClusterPresentation: (/** @type {any} */ cluster) => {
      const weight = cluster.getWeight();
      const brand = getExchangeDataPointsBrand(cluster.forEachDataPoint.bind(cluster));
      const size = weight >= 100 ? 48 : weight >= 10 ? 40 : 32;
      const el = document.createElement('div');
      el.className = `marker-cluster${brand ? ' is-exchange' : ''}${brand === 'orange' ? ' is-exchange-orange' : ''}`;
      el.textContent = String(weight);
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      const domIcon = new H.map.DomIcon(el);
      const marker = new H.map.DomMarker(cluster.getPosition(), {
        icon: domIcon,
        min: cluster.getMinZoom(),
        max: cluster.getMaxZoom(),
      });
      marker.setData(cluster);
      return marker;
    },
    getNoisePresentation: (/** @type {any} */ noisePoint) => {
      const data = noisePoint.getData();
      const el = makeMarkerContent(data?.icon || '📍', data?.isExchange === true, data?.exchangeBrand);
      if (data?.index === state.activeIdx) el.classList.add('active');
      const domIcon = new H.map.DomIcon(el);
      const marker = new H.map.DomMarker(noisePoint.getPosition(), {
        icon: domIcon,
        min: noisePoint.getMinZoom(),
      });
      marker.__markerContent = el;
      if (data?.index != null) state.markers[data.index] = marker;
      marker.setData(noisePoint.getData());
      return marker;
    },
  };
}

// Only the newest Google build may create a clusterer. Locations and the map
// load independently, so two builds can overlap while the clusterer module is
// still downloading; the older one would leave markers no filter can remove.
let markerBuildId = 0;
/** Visible places the current HERE cluster layer was built from. */
let hereLayerPlaces = '';

/** @returns {string} */
function visiblePlacesKey() {
  return [...state.visIdx].sort((a, b) => a - b).join(',');
}

/**
 * @param {{ markerClustererCtor?: any, loadMarkerClusterer?: () => Promise<any> }} [options]
 *   both only replace the clusterer module in tests
 */
export async function buildMarkers(options = {}) {
  if (!state.map) return;
  const buildId = ++markerBuildId;

  // --- Tear down old clustering & markers ---
  if (state.markerClusterer) {
    if (state.provider === 'google') {
      state.markerClusterer.clearMarkers();
    } else {
      state.map.removeLayer(state.markerClusterer);
    }
    state.markerClusterer = null;
  }
  // Remove leftover individual markers (safety net)
  state.markers.forEach(m => {
    if (!m) return;
    if (state.provider === 'google') m.map = null;
    else {
      try { state.map.removeObject(m); } catch (_) { /* already removed */ }
    }
  });
  state.markers.length = 0;

  // --- Build markers per provider ---
  if (state.provider === 'google') {
    state.data.forEach((row, i) => {
      const lat = parseFloat(row.lat), lng = parseFloat(row.lng);
      if (!isPublicLocation(row)) return;
      if (!lat || !lng) return;
      const el = makeMarkerContent(row.icon, isExchangeLocation(row), getExchangeBrand(row));
      if (state.activeIdx === i) el.classList.add('active');
      // NOTE: do NOT set map here; MarkerClusterer will manage it
      const m = new google.maps.marker.AdvancedMarkerElement({
        position: { lat, lng }, content: el,
      });
      m.__markerContent = el;
      m.addListener('click', () => {
        activateCard(i, { zoomToPlace: false, source: 'map_marker' });
      });
      state.markers[i] = m;
    });

    // Keep every public marker available for later filter changes, but seed
    // the cluster with only the locations visible under the current filters.
    const googleMap = state.map;
    const MCtor = options.markerClustererCtor || await (options.loadMarkerClusterer ?? getMarkerClusterer)();
    // An auth error can hand the map to HERE during the dynamic import, and a
    // newer build may already have replaced these markers.
    if (buildId !== markerBuildId || state.map !== googleMap || state.provider !== 'google') return;
    const visibleIndexes = new Set(state.visIdx);
    const clusterMarkers = state.markers.filter(
      (marker, index) => marker && visibleIndexes.has(index)
    );
    state.markerClusterer = new MCtor({
      map: state.map,
      markers: clusterMarkers,
      renderer: { render: clusterRenderer },
      onClusterClick: zoomIntoCluster,
    });

  } else {
    // HERE Maps clustering via H.clustering.Provider
    /** @type {any[]} */
    const dataPoints = [];
    const visibleIndexes = new Set(state.visIdx);
    state.data.forEach((row, i) => {
      const lat = parseFloat(row.lat), lng = parseFloat(row.lng);
      if (!isPublicLocation(row)) return;
      if (!visibleIndexes.has(i)) return;
      if (!lat || !lng) return;
      dataPoints.push(new H.clustering.DataPoint(lat, lng, null, {
        index: i,
        icon: row.icon,
        isExchange: isExchangeLocation(row),
        exchangeBrand: getExchangeBrand(row),
      }));
    });

    const clusterProvider = new H.clustering.Provider(dataPoints, {
      clusteringOptions: {
        eps: 40,
        minWeight: 2,
      },
      theme: makeHereClusterTheme(),
    });

    // Handle tap on cluster or noise points
    clusterProvider.addEventListener('tap', (/** @type {any} */ evt) => {
      const target = evt.target;
      const data = target.getData();
      if (data && typeof data.getWeight === 'function') {
        // It's a cluster — zoom into its bounds
        const bbox = data.getBoundingBox();
        if (bbox) {
          state.map.getViewModel().setLookAtData({ bounds: bbox }, true);
        }
      } else {
        // It's a noise point (individual marker)
        const pointData = data;
        const i = pointData?.index;
        if (i != null) {
          activateCard(i, { zoomToPlace: false, source: 'map_marker' });
        }
      }
    });

    const clusterLayer = new H.map.layer.ObjectLayer(clusterProvider);
    state.map.addLayer(clusterLayer);
    state.markerClusterer = clusterLayer;
    hereLayerPlaces = visiblePlacesKey();
  }
}

// ═══════════════════════════════════════════════════
// SCRIPT LOADER
// ═══════════════════════════════════════════════════
/** @param {string} src @returns {Promise<void>} */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load script: ${src}`));
    document.head.appendChild(s);
  });
}

async function loadHereScripts() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://js.api.here.com/v3/3.2/mapsjs-ui.css';
  document.head.appendChild(link);
  await loadScript('https://js.api.here.com/v3/3.2/mapsjs-core.js');
  await loadScript('https://js.api.here.com/v3/3.2/mapsjs-service.js');
  await loadScript('https://js.api.here.com/v3/3.2/mapsjs-ui.js');
  await loadScript('https://js.api.here.com/v3/3.2/mapsjs-mapevents.js');
  await loadScript('https://js.api.here.com/v3/3.2/mapsjs-clustering.js');
}

// ═══════════════════════════════════════════════════
// GOOGLE MAPS INIT
// ═══════════════════════════════════════════════════
/**
 * @param {MapConfig} cfg
 * @param {{center?: any, zoom?: number}} [view]
 */
function initWithGoogle(cfg, view = {}) {
  state.provider = 'google';
  state.mapConfig = cfg;
  state.mapTheme = getEffectiveTheme();
  requiredElement('map-loading').classList.add('is-hidden');

  state.map = new google.maps.Map(requiredElement('map'), {
    center: view.center || { lat: 13.82, lng: 100.52 }, zoom: view.zoom ?? 11,
    mapId: cfg.googleMapId,
    colorScheme: getGoogleColorScheme(state.mapTheme),
    backgroundColor: state.mapTheme === 'dark' ? '#111827' : '#e5e7eb',
    ...getGoogleMapUiOptions(isMobileLayout()),
  });
  // Panning the map to look around lowers the mobile sheet out of the way.
  state.map.addListener('dragstart', collapseSheetForMapGesture);

  // Watch for Google quota-exceeded error overlay
  const mapEl = requiredElement('map');
  const observer = new MutationObserver(() => {
    if (mapEl.querySelector('.gm-err-container, .gm-style-pbc')) {
      observer.disconnect();
      state.googleErrorObserver = null;
      fallbackToHere(cfg);
    }
  });
  state.googleErrorObserver = observer;
  observer.observe(mapEl, { childList: true, subtree: true });

  updateProviderBadge('google');
  buildMarkers();
  if (state.pendingDestinationFit) fitMapToVisibleLocations();
  flushPendingFocus();
  restoreSelectedMarker();
}

/**
 * Map chrome for the full-screen layout: one-finger panning (no "use two
 * fingers" overlay), no map-type / Street View / fullscreen buttons competing
 * with the floating UI, zoom buttons only where there is no pinch zoom, and
 * Google's own POI popups off so taps reach LingOrm places.
 * @param {boolean} mobile
 */
export function getGoogleMapUiOptions(mobile) {
  return {
    gestureHandling: 'greedy',
    disableDefaultUI: true,
    zoomControl: !mobile,
    zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_BOTTOM },
    clickableIcons: false,
  };
}

/**
 * Google Maps only accepts colorScheme during construction, so preserve the
 * viewport and rebuild the map when the user changes theme.
 * @param {'light'|'dark'} theme
 */
function reinitializeGoogleMap(theme) {
  if (!state.map || !state.mapConfig) return;
  hideSelectedMarker();
  const center = state.map.getCenter?.() || { lat: 13.82, lng: 100.52 };
  const zoom = state.map.getZoom?.() ?? 11;

  if (state.markerClusterer) {
    state.markerClusterer.clearMarkers();
    state.markerClusterer = null;
  }
  state.markers.forEach(marker => { if (marker) marker.map = null; });
  state.markers.length = 0;
  if (state.userLocationMarker) {
    state.userLocationMarker.map = null;
    state.userLocationMarker = null;
  }
  if (state.googleErrorObserver) {
    state.googleErrorObserver.disconnect();
    state.googleErrorObserver = null;
  }

  state.mapTheme = theme;
  requiredElement('map').innerHTML = '';
  initWithGoogle(state.mapConfig, { center, zoom });
}

// ═══════════════════════════════════════════════════
// HERE MAPS INIT
// ═══════════════════════════════════════════════════
/** @param {string} apiKey */
function initWithHere(apiKey) {
  state.provider = 'here';
  state.mapTheme = getEffectiveTheme();
  const browserLanguages = navigator.languages?.length
    ? navigator.languages
    : [navigator.language];
  const { mapLanguage, uiLocale } = getHereLanguagePreferences(browserLanguages);
  const loadingEl = requiredElement('map-loading');
  const msgEl = document.getElementById('map-loading-msg');
  loadingEl.classList.add('is-hidden');
  if (msgEl) msgEl.textContent = '';

  const platform = new H.service.Platform({ apikey: apiKey });
  // HERE 3.2 uses HARP as its only renderer. The app uses the matching raster
  // day/night pair because some deployments expose a vector night layer that
  // resolves successfully but renders blank tiles.
  const layers = platform.createDefaultLayers({
    engineType: H.Map.EngineType.HARP,
    lg: mapLanguage,
  });
  state.hereLayers = layers;

  const mapEl = requiredElement('map');
  const initialView = state.pendingDestinationFit
    ? estimatePendingFitView(mapEl.clientWidth, mapEl.clientHeight)
    : null;

  state.map = new H.Map(
    mapEl,
    getHereBaseLayer(layers, state.mapTheme),
    {
      engineType: H.Map.EngineType.HARP,
      pixelRatio: window.devicePixelRatio || 1,
      zoom: initialView?.zoom ?? 11,
      center: initialView?.center ?? { lat: 13.82, lng: 100.52 },
    }
  );
  new H.mapevents.Behavior(new H.mapevents.MapEvents(state.map));
  // Panning the map to look around lowers the mobile sheet out of the way.
  state.map.addEventListener('dragstart', collapseSheetForMapGesture);
  state.hereUi = H.ui.UI.createDefault(state.map, layers, uiLocale);
  arrangeHereControls(state.hereUi, isMobileLayout());

  updateProviderBadge('here');
  buildMarkers();
  if (state.pendingDestinationFit) fitMapToVisibleLocations();
  flushPendingFocus();
  restoreSelectedMarker();
}

/**
 * HERE's default controls sit bottom-right, under the mobile bottom sheet.
 * Keep zoom where Google puts it on desktop and drop the controls a phone
 * covers or does not need (pinch zoom, and the floating UI owns the corners).
 * @param {any} ui
 * @param {boolean} mobile
 */
function arrangeHereControls(ui, mobile) {
  const zoom = ui?.getControl?.('zoom');
  const settings = ui?.getControl?.('mapsettings');
  const scale = ui?.getControl?.('scalebar');
  if (mobile) {
    zoom?.setVisibility?.(false);
    settings?.setVisibility?.(false);
    scale?.setVisibility?.(false);
  } else {
    settings?.setVisibility?.(false);
  }
}

// ═══════════════════════════════════════════════════
// FALLBACK: Google → HERE
// ═══════════════════════════════════════════════════
/** @param {MapConfig} cfg @returns {Promise<void>} */
async function fallbackToHere(cfg) {
  const start = performance.now();
  // Before Google creates a map, the original focus (including zoom) is still queued.
  const selected = state.map ? state.data[state.activeIdx] : null;
  const lat = parseFloat(selected?.lat ?? ''), lng = parseFloat(selected?.lng ?? '');
  const selectedPoint = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  const zoom = state.map?.getZoom?.();
  hideSelectedMarker();
  // Tear down Google state
  if (state.markerClusterer) {
    state.markerClusterer.clearMarkers();
    state.markerClusterer = null;
  }
  if (state.googleErrorObserver) {
    state.googleErrorObserver.disconnect();
    state.googleErrorObserver = null;
  }
  state.markers.forEach(m => { if (m) m.map = null; });
  state.markers.length = 0;
  if (state.userLocationMarker) { state.userLocationMarker.map = null; state.userLocationMarker = null; }
  state.map = null;
  state.provider = null;
  // Google may already have consumed a shared-place focus before failing.
  // Requeue it while no map exists so selection changes during SDK loading
  // can replace it, and clearing the selection can cancel it normally.
  if (selectedPoint) focusWhenReady(selectedPoint, Number.isFinite(zoom) ? { zoom } : {});

  // Clear map DOM
  const mapEl = requiredElement('map');
  mapEl.innerHTML = '';

  // Show loading with message (Option B: spinner + 一行小字)
  const loadingEl = requiredElement('map-loading');
  const msgEl = document.getElementById('map-loading-msg');
  if (msgEl) msgEl.textContent = t('map_loading');
  loadingEl.classList.remove('is-hidden');

  try {
    await loadHereScripts();
    initWithHere(cfg.hereApiKey);
    trackMapLoad('here', 'fallback_ready', start);
  } catch (e) {
    trackMapLoad('here', 'fallback_failed', start);
    console.error('HERE Maps fallback failed', e);
    loadingEl.classList.add('is-hidden');
  }
}

// ═══════════════════════════════════════════════════
// ENTRY POINT
// ═══════════════════════════════════════════════════
// Measure SDK initialization, not tile loading or theme-only redraws.
/** @param {'google'|'here'|'unavailable'} provider
 * @param {'ready'|'failed'|'fallback_ready'|'fallback_failed'} result
 * @param {number} start */
function trackMapLoad(provider, result, start) {
  trackEvent('map_load_result', {
    map_provider: provider, result, map_load_ms: Math.round(performance.now() - start),
  });
}

// A blocked or stalled request may never fire `error`, which would leave the
// spinner up forever. Long enough for a slow mobile connection to finish.
export const GOOGLE_LOAD_TIMEOUT_MS = 12_000;

export async function loadMapScript() {
  const start = performance.now();
  /** @type {ActiveMapProvider|'unavailable'} */
  let provider = 'unavailable';
  try {
    const resp = await fetch('/api/config');
    if (!resp.ok) throw new Error(String(resp.status));
    const cfg = /** @type {MapConfig} */ (await resp.json());

    if (cfg.googleMapsKey && cfg.googleMapId) {
      provider = 'google';
      // Before the SDK callback, provider is still null. Settle this attempt
      // once so late script errors or callbacks cannot replace a HERE map.
      let pending = true;
      /** @type {ReturnType<typeof setTimeout>|undefined} */
      let loadTimer;
      const settle = () => {
        pending = false;
        clearTimeout(loadTimer);
      };
      const failGoogle = () => {
        if (!pending || state.provider === 'here') return;
        settle();
        trackMapLoad('google', 'failed', start);
        void fallbackToHere(cfg);
      };
      window.gm_authFailure = () => {
        if (state.provider !== 'google') return failGoogle();
        settle();
        void fallbackToHere(cfg);
      };

      window.initMapCallback = () => {
        if (!pending || state.provider === 'here') return;
        try {
          initWithGoogle(cfg);
          settle();
          trackMapLoad('google', 'ready', start);
        } catch (error) {
          console.error('Google Maps initialization failed', error);
          failGoogle();
        }
      };

      const script = document.createElement('script');
      script.onerror = failGoogle;
      script.async = true;
      script.src = 'https://maps.googleapis.com/maps/api/js?key='
        + encodeURIComponent(cfg.googleMapsKey)
        + '&map_ids=' + encodeURIComponent(cfg.googleMapId)
        + '&libraries=marker&callback=initMapCallback&loading=async';
      document.body.appendChild(script);
      loadTimer = setTimeout(failGoogle, GOOGLE_LOAD_TIMEOUT_MS);
    } else {
      provider = 'here';
      // No Google key — load HERE directly
      await loadHereScripts();
      initWithHere(cfg.hereApiKey);
      trackMapLoad('here', 'ready', start);
    }
  } catch (e) {
    trackMapLoad(provider, 'failed', start);
    console.error('Map config failed', e);
    requiredElement('map-loading').classList.add('is-hidden');
  }
}
