// One owner for place navigation and URL-only favorite updates. History replay
// renders the current place/list; it never reloads or persists old favorites.

/** @typedef {Pick<Window, 'location'|'history'|'addEventListener'|'removeEventListener'>} HistoryView */
/** @typedef {{ version: 1, depth: number, place: string|null }} PlaceEntry */
/** @typedef {{ record: (slug: string) => boolean, replaceResults: () => boolean, back: () => boolean, dispose: () => void }} PlaceHistory */

const STATE_KEY = 'lingormPlace';
/** @type {PlaceHistory|null} */
let controller = null;

/** @param {HistoryView} view @param {(params: URLSearchParams) => void} edit */
function editedAddress(view, edit) {
  const params = new URLSearchParams(view.location.search);
  edit(params);
  const query = params.toString();
  return `${query ? `?${query}` : view.location.pathname}${view.location.hash || ''}`;
}

/** @param {unknown} value @returns {PlaceEntry|null} */
function placeEntry(value) {
  if (!value || typeof value !== 'object') return null;
  const entry = /** @type {Record<string, any>} */ (value)[STATE_KEY];
  return entry && entry.version === 1 && Number.isSafeInteger(entry.depth) && entry.depth >= 0 &&
    (entry.place === null || typeof entry.place === 'string') ? entry : null;
}

/** @param {unknown} previous @param {string|null} place @param {number} depth */
function withEntry(previous, place, depth) {
  // Preserve state owned by other features. A primitive state is retained in
  // its own field because the navigation namespace needs an object envelope.
  const base = previous && typeof previous === 'object'
    ? previous : previous == null ? {} : { lingormPreviousState: previous };
  return { ...base, [STATE_KEY]: { version: 1, depth, place } };
}

/**
 * Change only the URL favorite parameter, retaining the current place,
 * unrelated query/hash data, and history entry metadata.
 * @param {Iterable<string>} ids
 * @param {HistoryView} [view]
 */
export function replaceFavoritesUrl(ids, view = window) {
  const values = [...ids];
  const address = editedAddress(view, params => {
    if (values.length) params.set('favs', values.join(','));
    else params.delete('favs');
  });
  view.history.replaceState(view.history.state, '', address);
}

/** @param {string} slug @returns {boolean} whether navigation was recorded */
export function recordPlaceSelection(slug) {
  return controller?.record(slug) ?? false;
}

/** Remove a selection after filtering/reset without travelling through history. */
export function replacePlaceWithResults() {
  return controller?.replaceResults() ?? false;
}

/** @returns {boolean} whether this service handled the return to the list */
export function backToResults() {
  return controller?.back() ?? false;
}

/**
 * Initialize once location data can resolve public slugs. UI callbacks may
 * call the exported bridges: the replay guard prevents duplicate entries.
 * Only initial shared links should emit a location-open analytics event.
 * @param {{
 *   view?: HistoryView,
 *   resolvePlace: (slug: string) => boolean,
 *   onPlace: (slug: string, source: 'initial'|'history') => void,
 *   onResults: () => void,
 *   getFavorites: () => Iterable<string>,
 *   onInvalidPlace?: (slug: string) => void,
 * }} options
 * @returns {PlaceHistory}
 */
export function initPlaceHistory({ view = window, resolvePlace, onPlace, onResults, getFavorites, onInvalidPlace }) {
  controller?.dispose();
  let replaying = false;
  let disposed = false;
  let pendingBack = false;

  /** @param {() => void} action */
  function replay(action) {
    replaying = true;
    try { action(); } finally { replaying = false; }
  }

  /** @param {string|null} slug @param {number} depth @param {boolean} [push] */
  function write(slug, depth, push = false) {
    const address = editedAddress(view, params => {
      if (slug === null) params.delete('place');
      else params.set('place', slug);
    });
    const next = withEntry(view.history.state, slug, depth);
    if (push) view.history.pushState(next, '', address);
    else view.history.replaceState(next, '', address);
  }

  function onPopState() {
    pendingBack = false;
    // Old entries may contain older ?favs values. Use today's favorites in
    // the URL rather than replaying those values into state/localStorage.
    replaceFavoritesUrl(getFavorites(), view);
    const slug = new URLSearchParams(view.location.search).get('place');
    replay(() => {
      if (slug !== null && resolvePlace(slug)) {
        onPlace(slug, 'history');
      } else {
        write(null, 0);
        if (slug !== null) onInvalidPlace?.(slug);
        onResults();
      }
    });
  }

  /** @type {PlaceHistory} */
  const instance = {
    record(slug) {
      if (disposed || replaying || pendingBack || !resolvePlace(slug)) return false;
      const current = new URLSearchParams(view.location.search).get('place');
      if (current === slug) return false;
      const entry = placeEntry(view.history.state);
      const depth = entry && entry.place === current ? entry.depth : 0;
      write(slug, depth + 1, true);
      return true;
    },
    replaceResults() {
      if (disposed || replaying) return false;
      const current = new URLSearchParams(view.location.search).get('place');
      if (current === null) return false;
      write(null, 0);
      return true;
    },
    back() {
      if (disposed || replaying) return false;
      // Native traversal is asynchronous. A double click or held Escape must
      // not queue another go(-depth) and overshoot the local list entry.
      if (pendingBack) return true;
      const current = new URLSearchParams(view.location.search).get('place');
      if (current === null) return false;
      const entry = placeEntry(view.history.state);
      if (entry && entry.place === current && entry.depth > 0) {
        pendingBack = true;
        view.history.go(-entry.depth);
      } else {
        write(null, 0);
        replay(onResults);
      }
      return true;
    },
    dispose() {
      disposed = true;
      view.removeEventListener('popstate', onPopState);
      if (controller === instance) controller = null;
    },
  };
  controller = instance;
  view.addEventListener('popstate', onPopState);

  replaceFavoritesUrl(getFavorites(), view);
  const initialSlug = new URLSearchParams(view.location.search).get('place');
  const entry = placeEntry(view.history.state);
  if (initialSlug !== null && resolvePlace(initialSlug)) {
    // Direct entry needs a local list beneath the place. A reload of an
    // already-owned entry must retain its existing chain without adding one.
    if (!entry || entry.place !== initialSlug || entry.depth === 0) {
      write(null, 0);
      write(initialSlug, 1, true);
    }
    replay(() => onPlace(initialSlug, 'initial'));
  } else {
    write(null, 0);
    if (initialSlug !== null) replay(() => {
      onInvalidPlace?.(initialSlug);
      onResults();
    });
  }
  return instance;
}
